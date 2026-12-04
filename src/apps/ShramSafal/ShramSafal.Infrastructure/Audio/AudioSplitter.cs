using System.Buffers.Binary;
using System.Runtime.InteropServices;
using Microsoft.Extensions.Logging;
using ShramSafal.Application.Ports.External;

namespace ShramSafal.Infrastructure.Audio;

/// <summary>
/// PLR lane V-1 (register F67) — decides what of a recording goes to Sarvam's speech-to-text REST call, and cuts a long
/// one into pieces the call can take.
///
/// <para>
/// Sarvam's REST speech-to-text accepts at most 30 s of audio per request
/// (https://docs.sarvam.ai/api/speech-to-text/faq.md). Both server voice paths send the clip through
/// <c>SarvamSttClient</c>, so the decision lives there and this class only makes it:
/// </para>
/// <list type="bullet">
///   <item>EVERY clip is decoded once with the existing ffmpeg transcoder (<see cref="IAudioTranscoder"/>) to 16 kHz
///   mono 16-bit PCM and listened to;</item>
///   <item>spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S7: after a long silence speech-to-text came back
///   with a sentence the farmer never said) — SILENCE IS NEVER SENT. A clip with nothing audible is not sent at all; a
///   silent stretch of <see cref="LongSilenceSeconds"/> or more is left out of what is sent, keeping
///   <see cref="SilenceKeptSeconds"/> of it beside the sound on each side. A 20 ms frame above
///   <see cref="QuietCeilingDbfs"/> is sound, however soft; below it, a faint frame still is when it stands a little
///   above its own surroundings (<see cref="FaintFloorRms"/>, <see cref="AboveBackground"/>);</item>
///   <item>up to <see cref="SplitAboveSeconds"/> it is NOT split — with nothing to leave out, the caller sends the
///   original bytes exactly as before (also when the clip cannot be decoded);</item>
///   <item>when the decode comes out clearly shorter than the recording says it is (<see cref="ShortDecodeSeconds"/>,
///   <see cref="LongShortDecodeSeconds"/>) nothing is left out and nothing is called silent: with no more than
///   <see cref="SplitAboveSeconds"/> out the original goes unchanged, with more out it goes in pieces, whole;</item>
///   <item>longer, it is cut into <c>ceil(length / 22 s)</c> pieces of at most <see cref="MaxPieceSeconds"/>,
///   each cut at the QUIETEST point (200 ms smoothed frame energy) within 3 s of the even split;</item>
///   <item>the pieces are consecutive slices of the same PCM — no gap, no overlap — each wrapped as a WAV (without its
///   long silences); a piece with nothing audible in it is marked and never sent.</item>
/// </list>
/// The original audio blob is not touched (the retained voice clip is the uploaded bytes, kept by the caller): what is
/// left out is left out of the copy made for speech-to-text only.
/// </summary>
internal sealed class AudioSplitter
{
    public const int SampleRate = 16000;

    /// <summary>Up to this length a clip goes as it is (Sarvam's limit is 30 s; 2 s of headroom).</summary>
    public const double SplitAboveSeconds = 28;

    /// <summary>No piece is longer than this.</summary>
    public const double MaxPieceSeconds = 25;

    /// <summary>The even split aims at pieces of about this length, leaving room to move each cut to a pause.</summary>
    internal const double TargetPieceSeconds = 22;

    /// <summary>A cut may move this far either side of the even split to find the quietest point.</summary>
    internal const double SearchHalfWindowSeconds = 3;

    /// <summary>No piece is shorter than this (never a sliver Sarvam would hear as nothing).</summary>
    internal const double MinPieceSeconds = 5;

    /// <summary>Longest clip the server will split (the phone stops at 10 minutes; headroom for an old build).</summary>
    public const double MaxSplitSeconds = 15 * 60;

    /// <summary>20 ms analysis frames.</summary>
    internal const int FrameSamples = SampleRate / 50;

    /// <summary>The energy used to find a pause is smoothed over 10 frames (200 ms), so a cut never lands in the
    /// short closure inside a word.</summary>
    internal const int SmoothingFrames = 10;

    /// <summary>
    /// Review B004 — a piece is a PAUSE only when it is near-silent in absolute terms: its loud frames (95th
    /// percentile, 20 ms RMS) stay at or below -50 dBFS. Never relative to the clip's loudest speech, which would let
    /// soft speech beside loud speech count as a pause and its empty transcript pass as "nothing said".
    /// </summary>
    internal const double QuietCeilingDbfs = -50;

    /// <summary><see cref="QuietCeilingDbfs"/> as a 16-bit RMS value (about 104).</summary>
    internal static readonly double QuietCeilingRms = 32768 * Math.Pow(10, QuietCeilingDbfs / 20);

    /// <summary>A silent stretch at least this long is left out of what speech-to-text is sent. Shorter pauses are
    /// ordinary speech and go as they are.</summary>
    internal const double LongSilenceSeconds = 5;

    /// <summary>How much of a long silence stays beside the sound on each side, so no word starts or ends at a cut.</summary>
    internal const double SilenceKeptSeconds = 1;

    /// <summary>Something to hear is this many consecutive 20 ms frames above the quiet ceiling (60 ms: shorter than any
    /// syllable, longer than a click) ...</summary>
    internal const int MinSoundRunFrames = 3;

    /// <summary>... or this many such frames anywhere in the clip or piece (200 ms in all).</summary>
    internal const int MinSoundFramesInAll = 10;

    /// <summary>
    /// Faint sound, under <see cref="QuietCeilingDbfs"/> (review B3: where it is borderline, send). A frame may still be
    /// sound when it is at least this loud (a 16-bit RMS of about 49, -56.5 dBFS: the phone's own floor, in its
    /// <c>speechPresence.ts</c>) ...
    /// </summary>
    internal const double FaintFloorRms = 32768 * 0.0015;

    /// <summary>
    /// ... and stands this far (+2 dB) above its background. The background is the 10th percentile of the frames from
    /// <see cref="AroundFrames"/> before this second to as many after it, or of the whole recording where that is lower:
    /// faint talk after a loud stretch is measured against its own surroundings. Steady faint noise is its own
    /// background, so it stays silence. The phone asks +4 dB over the whole recording, so the server is never the
    /// stricter of the two.
    /// </summary>
    internal const double AboveBackground = 1.25;

    private const double BackgroundPercentile = 0.10;

    /// <summary>5 s of 20 ms frames.</summary>
    internal const int AroundFrames = 250;

    /// <summary>The background is worked out once for each second.</summary>
    private const int BackgroundStepFrames = 50;

    /// <summary>Faint sound is something to hear when this many such frames (100 ms; the phone asks 160 ms) fall within
    /// <see cref="HeardWindowFrames"/> (one second).</summary>
    internal const int FaintHeardFrames = 5;

    internal const int HeardWindowFrames = 50;

    /// <summary>A faint frame ends a silent stretch only when this many audible frames lie within
    /// <see cref="NearHalfFrames"/> (half a second) either side of it, itself counted: one blip does not.</summary>
    internal const int FaintNearFrames = 3;

    internal const int NearHalfFrames = 25;

    /// <summary>A decode is CLEARLY SHORTER than the recording when it misses more than this many seconds of one whose
    /// container says it is at most <see cref="SplitAboveSeconds"/> long (a false alarm only sends the original whole) ...
    /// </summary>
    internal const double ShortDecodeSeconds = 0.5;

    /// <summary>... or more than this many of a longer one: a length read from timestamps drifts more over minutes, and a
    /// false alarm there turns the silence rule off.</summary>
    internal const double LongShortDecodeSeconds = 1;

    /// <summary>Decodes running at once on this server (production has 2 vCPU).</summary>
    internal const int MaxConcurrentDecodes = 2;

    private readonly IAudioTranscoder _transcoder;
    private readonly ILogger<AudioSplitter> _logger;
    private readonly SemaphoreSlim _decodeGate = new(MaxConcurrentDecodes, MaxConcurrentDecodes);

    public AudioSplitter(IAudioTranscoder transcoder, ILogger<AudioSplitter> logger)
    {
        _transcoder = transcoder ?? throw new ArgumentNullException(nameof(transcoder));
        _logger = logger ?? throw new ArgumentNullException(nameof(logger));
    }

    /// <summary>
    /// Decides how the clip goes to speech-to-text. <see cref="AudioSplit.Unsplit"/>: send the original bytes as
    /// today. <see cref="AudioSplit.Silent"/>: nothing audible, send nothing. <see cref="AudioSplit.TooLong"/>: longer
    /// than <see cref="MaxSplitSeconds"/>. <see cref="AudioSplit.SpeechWav"/>: a short clip, send this copy without its
    /// long silences. Otherwise the pieces.
    /// </summary>
    public async Task<AudioSplit> SplitAsync(byte[] audio, string mimeType, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(audio);

        byte[] pcmBytes;
        try
        {
            await _decodeGate.WaitAsync(ct).ConfigureAwait(false);
            try
            {
                pcmBytes = await DecodeAsync(audio, mimeType, ct).ConfigureAwait(false);
            }
            finally
            {
                _decodeGate.Release();
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (ClipTooLongException)
        {
            return AudioSplit.TooLong;
        }
        catch (Exception ex)
        {
            // Not decodable here: the clip goes exactly as it did before this lane, and Sarvam answers for it.
            _logger.LogWarning(ex, "AudioSplitter: could not decode the clip (mime={Mime}); sending it unsplit.", mimeType);
            return AudioSplit.Unsplit;
        }

        var pcm = MemoryMarshal.Cast<byte, short>(pcmBytes.AsSpan(0, pcmBytes.Length & ~1));
        if (pcm.Length == 0)
        {
            // Nothing at all came out of the decoder: a decode that did not work, never proof that he said nothing.
            _logger.LogWarning("AudioSplitter: the decoder gave no samples (mime={Mime}); sending the clip unsplit.", mimeType);
            return AudioSplit.Unsplit;
        }

        // Review B4: a decoder can "succeed" with only the first part of a recording. What did not come out proves
        // nothing, so the silence rule is off: nothing is left out and nothing is ever called "nothing audible".
        var decodedSeconds = pcm.Length / (double)SampleRate;
        if (AudioDurationProbe.TryRead(audio)?.TotalSeconds is { } stated
            && stated - decodedSeconds > (stated <= SplitAboveSeconds ? ShortDecodeSeconds : LongShortDecodeSeconds))
        {
            _logger.LogWarning(
                "AudioSplitter: only {Decoded:0.0} s of {Stated:0.0} s came out of the decoder (mime={Mime}); nothing is left out.",
                decodedSeconds,
                stated,
                mimeType);

            // R1: with no more than 28 s out there is nothing to cut and the original goes, untouched (a long one is then
            // refused by speech-to-text: a failure, never a success missing most of it). With more out, it goes in
            // pieces as it did before the silence rule, because the original is too long for one request.
            return pcm.Length <= SplitAboveSeconds * SampleRate
                ? AudioSplit.Unsplit
                : InPieces(pcm, FrameRms(pcm), heard: null, leftOut: []);
        }

        var frameRms = FrameRms(pcm);
        var heard = Listen(frameRms);
        if (!HasSomethingToHear(heard, 0, frameRms.Length))
        {
            return Silent(pcm.Length);
        }

        var leftOut = LongSilences(heard.Sound, pcm.Length);
        if (pcm.Length <= SplitAboveSeconds * SampleRate)
        {
            if (leftOut.Count == 0)
            {
                return AudioSplit.Unsplit;
            }

            var speech = Without(pcm, 0, pcm.Length, leftOut);
            _logger.LogInformation(
                "AudioSplitter: {Seconds:0.0} s with long silence; sending {Sent:0.0} s of it.",
                pcm.Length / (double)SampleRate,
                speech.Length / (double)SampleRate);
            return new AudioSplit([], pcm.Length) { SpeechWav = ToWav(speech, SampleRate) };
        }

        return InPieces(pcm, frameRms, heard, leftOut);
    }

    /// <summary>
    /// A recording over <see cref="SplitAboveSeconds"/>, cut into pieces. With <paramref name="heard"/> null the silence
    /// rule is off: no piece is silent and every sample is sent (<paramref name="leftOut"/> is then empty).
    /// </summary>
    private AudioSplit InPieces(ReadOnlySpan<short> pcm, double[] frameRms, HeardFrames? heard, List<(int Start, int End)> leftOut)
    {
        var ranges = PlanPieces(pcm, SampleRate);
        var pieces = new List<AudioPiece>(ranges.Count);
        for (var i = 0; i < ranges.Count; i++)
        {
            var (start, end) = ranges[i];
            var firstFrame = start / FrameSamples;
            var endFrame = (end + FrameSamples - 1) / FrameSamples;
            var pieceLoud = Percentile95(frameRms, firstFrame, endFrame);
            var silent = heard is not null && !HasSomethingToHear(heard, firstFrame, endFrame);
            var wav = silent
                ? ToWav(pcm.Slice(start, end - start), SampleRate)
                : ToWav(Without(pcm, start, end, leftOut), SampleRate);
            pieces.Add(new AudioPiece(i, start, end, wav, IsQuiet(pieceLoud)) { IsSilent = silent });
        }

        if (pieces.TrueForAll(p => p.IsSilent))
        {
            return Silent(pcm.Length);
        }

        _logger.LogInformation(
            "AudioSplitter: {Seconds:0.0} s split into {Count} pieces ({Lengths}); {Silent} silent, not sent.",
            pcm.Length / (double)SampleRate,
            pieces.Count,
            string.Join(", ", pieces.Select(p => p.Seconds.ToString("0.0", System.Globalization.CultureInfo.InvariantCulture))),
            pieces.Count(p => p.IsSilent));

        return new AudioSplit(pieces, pcm.Length);
    }

    private AudioSplit Silent(int totalSamples)
    {
        _logger.LogInformation("AudioSplitter: {Seconds:0.0} s with nothing audible; nothing is sent to speech-to-text.", totalSamples / (double)SampleRate);
        return AudioSplit.Silent;
    }

    /// <summary>
    /// Is there anything to hear in these 16 kHz samples? The same rule as a whole clip's: a run of
    /// <see cref="MinSoundRunFrames"/> frames above <see cref="QuietCeilingDbfs"/>, or
    /// <see cref="MinSoundFramesInAll"/> of them anywhere, or <see cref="FaintHeardFrames"/> audible frames (faint ones
    /// counted) within one second. A few single clicks or blips in silence are none of these.
    /// </summary>
    internal static bool HasSomethingToHear(ReadOnlySpan<short> pcm)
    {
        var rms = FrameRms(pcm);
        return HasSomethingToHear(Listen(rms), 0, rms.Length);
    }

    /// <summary>A recording's 20 ms frames as the rule hears them.</summary>
    /// <param name="Loud">Above <see cref="QuietCeilingDbfs"/>.</param>
    /// <param name="Audible">Loud, or faint but above its background (<see cref="AboveBackground"/>).</param>
    /// <param name="Sound">Ends a silent stretch: loud, or audible with other audible frames near it.</param>
    private sealed record HeardFrames(bool[] Loud, bool[] Audible, bool[] Sound);

    private static HeardFrames Listen(double[] rms)
    {
        var loud = Array.ConvertAll(rms, value => !IsQuiet(value));
        var audible = new bool[rms.Length];
        var ofAll = Percentile(rms, 0, rms.Length, BackgroundPercentile);
        for (var from = 0; from < rms.Length; from += BackgroundStepFrames)
        {
            var around = Percentile(rms, from - AroundFrames, from + BackgroundStepFrames + AroundFrames, BackgroundPercentile);
            var faintest = Math.Max(FaintFloorRms, Math.Min(ofAll, around) * AboveBackground);
            for (var f = from; f < Math.Min(rms.Length, from + BackgroundStepFrames); f++)
            {
                audible[f] = loud[f] || rms[f] >= faintest;
            }
        }

        var before = new int[rms.Length + 1];
        for (var f = 0; f < rms.Length; f++)
        {
            before[f + 1] = before[f] + (audible[f] ? 1 : 0);
        }

        var sound = new bool[rms.Length];
        for (var f = 0; f < rms.Length; f++)
        {
            var near = before[Math.Min(rms.Length, f + NearHalfFrames + 1)] - before[Math.Max(0, f - NearHalfFrames)];
            sound[f] = loud[f] || (audible[f] && near >= FaintNearFrames);
        }

        return new HeardFrames(loud, audible, sound);
    }

    private static bool HasSomethingToHear(HeardFrames heard, int from, int to)
    {
        var run = 0;
        var inAll = 0;
        var inWindow = 0;
        for (var f = from; f < Math.Min(to, heard.Loud.Length); f++)
        {
            run = heard.Loud[f] ? run + 1 : 0;
            inAll += heard.Loud[f] ? 1 : 0;
            inWindow += heard.Audible[f] ? 1 : 0;
            if (f - HeardWindowFrames >= from && heard.Audible[f - HeardWindowFrames])
            {
                inWindow--;
            }

            if (run >= MinSoundRunFrames || inAll >= MinSoundFramesInAll || inWindow >= FaintHeardFrames)
            {
                return true;
            }
        }

        return false;
    }

    /// <summary>The sample ranges left out of what is sent: the inside of every silent stretch of at least
    /// <see cref="LongSilenceSeconds"/> (a single frame with sound ends a stretch), in order.</summary>
    private static List<(int Start, int End)> LongSilences(bool[] sound, int totalSamples)
    {
        const int longFrames = (int)(LongSilenceSeconds * SampleRate / FrameSamples);
        const int keptFrames = (int)(SilenceKeptSeconds * SampleRate / FrameSamples);
        var leftOut = new List<(int, int)>();
        var f = 0;
        while (f < sound.Length)
        {
            if (sound[f])
            {
                f++;
                continue;
            }

            var from = f;
            while (f < sound.Length && !sound[f])
            {
                f++;
            }

            if (f - from < longFrames)
            {
                continue;
            }

            // Nothing is kept beside an edge of the clip: there is no word there to protect.
            var cutFrom = from == 0 ? 0 : (from + keptFrames) * FrameSamples;
            var cutTo = f == sound.Length ? totalSamples : (f - keptFrames) * FrameSamples;
            leftOut.Add((cutFrom, cutTo));
        }

        return leftOut;
    }

    /// <summary>The samples of [start, end) without the ranges left out. Every sample kept is the decoded one, in order.</summary>
    private static short[] Without(ReadOnlySpan<short> pcm, int start, int end, List<(int Start, int End)> leftOut)
    {
        var kept = new short[end - start];
        var length = 0;
        var position = start;
        foreach (var (from, to) in leftOut)
        {
            if (to <= position || from >= end)
            {
                continue;
            }

            if (from > position)
            {
                pcm[position..from].CopyTo(kept.AsSpan(length));
                length += from - position;
            }

            position = Math.Min(to, end);
        }

        if (position < end)
        {
            pcm[position..end].CopyTo(kept.AsSpan(length));
            length += end - position;
        }

        return length == kept.Length ? kept : kept[..length];
    }

    /// <summary>
    /// Where to cut, as consecutive [start, end) sample ranges covering the whole clip. Pure: the rule a test reads.
    /// </summary>
    internal static IReadOnlyList<(int Start, int End)> PlanPieces(ReadOnlySpan<short> pcm, int sampleRate)
    {
        var total = pcm.Length;
        if (total <= SplitAboveSeconds * sampleRate)
        {
            return [(0, total)];
        }

        var maxPiece = (int)(MaxPieceSeconds * sampleRate);
        var minPiece = (int)(MinPieceSeconds * sampleRate);
        var halfWindow = (int)(SearchHalfWindowSeconds * sampleRate);
        var frame = sampleRate / 50;
        var count = (int)Math.Ceiling(total / (TargetPieceSeconds * sampleRate));

        var smoothed = SmoothedFrameEnergy(pcm, frame);
        var ranges = new List<(int, int)>(count);
        var previous = 0;
        for (var k = 1; k < count; k++)
        {
            var ideal = (int)((long)k * total / count);
            var low = Math.Max(Math.Max(ideal - halfWindow, previous + minPiece), total - ((count - k) * maxPiece));
            var high = Math.Min(Math.Min(ideal + halfWindow, previous + maxPiece), total - minPiece);
            if (high < low)
            {
                // Cannot happen with the constants above (pieces aim at 22 s, so each window keeps at least 3 s of
                // room); kept so a future constant change can never produce a piece over the limit.
                high = low = Math.Min(previous + maxPiece, total);
            }

            var cut = QuietestCut(smoothed, frame, low, high, ideal);
            ranges.Add((previous, cut));
            previous = cut;
        }

        ranges.Add((previous, total));
        return ranges;
    }

    /// <summary>The frame boundary in [low, high] with the least smoothed energy; a tie goes to the one nearest the
    /// even split.</summary>
    private static int QuietestCut(double[] smoothed, int frame, int low, int high, int ideal)
    {
        var best = Math.Clamp(ideal, low, high);
        var bestEnergy = double.MaxValue;
        var bestDistance = long.MaxValue;
        var firstFrame = (low + frame - 1) / frame;
        for (var f = firstFrame; (long)f * frame <= high && f < smoothed.Length; f++)
        {
            var position = f * frame;
            var energy = smoothed[f];
            var distance = Math.Abs((long)position - ideal);
            if (energy < bestEnergy || (energy == bestEnergy && distance < bestDistance))
            {
                best = position;
                bestEnergy = energy;
                bestDistance = distance;
            }
        }

        return best;
    }

    /// <summary>Sum of squares per 20 ms frame, smoothed over <see cref="SmoothingFrames"/> frames centred on each.</summary>
    private static double[] SmoothedFrameEnergy(ReadOnlySpan<short> pcm, int frame)
    {
        var frames = (pcm.Length + frame - 1) / frame;
        var energy = new double[frames];
        for (var f = 0; f < frames; f++)
        {
            var start = f * frame;
            var end = Math.Min(start + frame, pcm.Length);
            double sum = 0;
            for (var i = start; i < end; i++)
            {
                sum += (double)pcm[i] * pcm[i];
            }

            energy[f] = sum;
        }

        var prefix = new double[frames + 1];
        for (var f = 0; f < frames; f++)
        {
            prefix[f + 1] = prefix[f] + energy[f];
        }

        var smoothed = new double[frames];
        var half = SmoothingFrames / 2;
        for (var f = 0; f < frames; f++)
        {
            var from = Math.Max(0, f - half);
            var to = Math.Min(frames, f + half);
            smoothed[f] = prefix[to] - prefix[from];
        }

        return smoothed;
    }

    /// <summary>Near-silence in absolute terms (B004): the piece's loud frames at or below <see cref="QuietCeilingDbfs"/>.</summary>
    internal static bool IsQuiet(double loudFrameRms) => loudFrameRms <= QuietCeilingRms;

    private static double[] FrameRms(ReadOnlySpan<short> pcm)
    {
        var frames = (pcm.Length + FrameSamples - 1) / FrameSamples;
        var rms = new double[frames];
        for (var f = 0; f < frames; f++)
        {
            var start = f * FrameSamples;
            var end = Math.Min(start + FrameSamples, pcm.Length);
            double sum = 0;
            for (var i = start; i < end; i++)
            {
                sum += (double)pcm[i] * pcm[i];
            }

            rms[f] = Math.Sqrt(sum / Math.Max(1, end - start));
        }

        return rms;
    }

    private static double Percentile95(double[] values, int from, int to) => Percentile(values, from, to, 0.95);

    private static double Percentile(double[] values, int from, int to, double share)
    {
        from = Math.Clamp(from, 0, values.Length);
        to = Math.Clamp(to, from, values.Length);
        if (to <= from)
        {
            return 0;
        }

        var slice = values[from..to];
        Array.Sort(slice);
        return slice[(int)Math.Floor(share * (slice.Length - 1))];
    }

    /// <summary>A 16-bit mono PCM WAV (44-byte header) around the samples.</summary>
    internal static byte[] ToWav(ReadOnlySpan<short> samples, int sampleRate)
    {
        var dataBytes = samples.Length * sizeof(short);
        var wav = new byte[44 + dataBytes];
        var span = wav.AsSpan();
        "RIFF"u8.CopyTo(span);
        BinaryPrimitives.WriteInt32LittleEndian(span[4..], 36 + dataBytes);
        "WAVE"u8.CopyTo(span[8..]);
        "fmt "u8.CopyTo(span[12..]);
        BinaryPrimitives.WriteInt32LittleEndian(span[16..], 16);
        BinaryPrimitives.WriteInt16LittleEndian(span[20..], 1); // PCM
        BinaryPrimitives.WriteInt16LittleEndian(span[22..], 1); // mono
        BinaryPrimitives.WriteInt32LittleEndian(span[24..], sampleRate);
        BinaryPrimitives.WriteInt32LittleEndian(span[28..], sampleRate * sizeof(short));
        BinaryPrimitives.WriteInt16LittleEndian(span[32..], sizeof(short));
        BinaryPrimitives.WriteInt16LittleEndian(span[34..], 16);
        "data"u8.CopyTo(span[36..]);
        BinaryPrimitives.WriteInt32LittleEndian(span[40..], dataBytes);
        if (BitConverter.IsLittleEndian)
        {
            MemoryMarshal.AsBytes(samples).CopyTo(span[44..]);
        }
        else
        {
            for (var i = 0; i < samples.Length; i++)
            {
                BinaryPrimitives.WriteInt16LittleEndian(span[(44 + (i * 2))..], samples[i]);
            }
        }

        return wav;
    }

    private async Task<byte[]> DecodeAsync(byte[] audio, string mimeType, CancellationToken ct)
    {
        var maxBytes = (long)(MaxSplitSeconds * SampleRate * sizeof(short));
        await using var source = new MemoryStream(audio, writable: false);
        await using var pcm = new MemoryStream();
        await foreach (var chunk in _transcoder.ToPcm16kMonoAsync(source, mimeType, SampleRate, ct).ConfigureAwait(false))
        {
            if (pcm.Length + chunk.Length > maxBytes)
            {
                throw new ClipTooLongException();
            }

            await pcm.WriteAsync(chunk, ct).ConfigureAwait(false);
        }

        return pcm.ToArray();
    }

    private sealed class ClipTooLongException : Exception
    {
    }
}

/// <summary>One piece of a split clip: samples [<see cref="StartSample"/>, <see cref="EndSample"/>) of the recording;
/// <see cref="Wav"/> is what is sent for them (without long silences).</summary>
/// <param name="IsQuiet">Near-silent in absolute terms (loud frames at or below -50 dBFS): a pause. An empty transcript
/// is then a pause heard correctly, not a failure.</param>
internal sealed record AudioPiece(int Index, int StartSample, int EndSample, byte[] Wav, bool IsQuiet)
{
    /// <summary>Nothing audible in it at all: it is never sent to speech-to-text and adds no words.</summary>
    public bool IsSilent { get; init; }

    public double Seconds => (EndSample - StartSample) / (double)AudioSplitter.SampleRate;
}

/// <summary>The splitter's answer: no split (send the original), nothing audible (send nothing), too long, a short clip
/// without its long silences, or the pieces in order.</summary>
internal sealed record AudioSplit(IReadOnlyList<AudioPiece> Pieces, int TotalSamples, bool IsTooLong = false)
{
    public static readonly AudioSplit Unsplit = new([], 0);
    public static readonly AudioSplit TooLong = new([], 0, IsTooLong: true);
    public static readonly AudioSplit Silent = new([], 0) { IsSilent = true };

    public bool IsSilent { get; init; }

    /// <summary>A short clip with its long silences left out, to send INSTEAD of the original bytes; null otherwise.</summary>
    public byte[]? SpeechWav { get; init; }

    public bool IsSplit => Pieces.Count > 1;
}
