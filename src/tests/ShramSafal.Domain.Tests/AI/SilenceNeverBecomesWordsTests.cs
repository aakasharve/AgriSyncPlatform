// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S7) - after a long silence, speech-to-text came back with a
// sentence the farmer never said. The server's rule: silence is never sent to speech-to-text, soft speech always is, the
// recording itself is never changed, and a recording with nothing heard is answered "nothing heard".
//
// No AI is called. ffmpeg is replaced by a transcoder that hands over PCM the test made; Sarvam is replaced at the HTTP
// edge by a fake that behaves like the failure seen: given a long silent stretch, it "hears" a sentence in it.
using System.Collections.Concurrent;
using System.Net;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Application;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Ports.External;
using ShramSafal.Application.Ports.Privacy;
using ShramSafal.Application.UseCases.AI.ParseVoiceInput;
using ShramSafal.Domain.AI;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Privacy.Pii;
using ShramSafal.Domain.Tests.Analytics;
using ShramSafal.Domain.Tests.Logs;
using ShramSafal.Infrastructure.AI;
using ShramSafal.Infrastructure.AI.DomainKnowledge;
using ShramSafal.Infrastructure.Audio;
using ShramSafal.Infrastructure.Integrations.Sarvam;
using ShramSafal.Infrastructure.Persistence;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class SilenceNeverBecomesWordsTests
{
    private const int Rate = AudioSplitter.SampleRate;

    private const string Said = "आज पाणी दिलं";
    private const string Invented = "आणि पाच मजूर होते";

    private const string NothingAudible = "nothing_audible";

    // =====================================================================================================
    // A recording with nothing to hear
    // =====================================================================================================

    [Theory]
    [InlineData(0)]  // digital silence (a muted or gated microphone)
    [InlineData(60)] // faint hiss, about -59 dBFS
    public async Task A_recording_with_nothing_audible_is_never_sent_to_speech_to_text(int hiss)
    {
        var rig = new Rig(Sound(20, hiss));

        var result = await rig.TranscribeAsync();

        Assert.Empty(rig.Stt.Sent);
        Assert.False(result.IsSuccess);
        Assert.Null(result.Transcript);
        Assert.Equal(NothingAudible, result.FailureCode);
    }

    [Fact]
    public async Task A_few_clicks_in_silence_are_not_speech()
    {
        var pcm = Sound(15, 60);
        foreach (var at in new[] { 1.0, 3.0, 5.0, 7.0, 9.0, 11.0 })
        {
            Sound(0.02, 9000).CopyTo(pcm, (int)(at * Rate)); // one 20 ms frame each
        }

        var rig = new Rig(pcm);

        var result = await rig.TranscribeAsync();

        Assert.Empty(rig.Stt.Sent);
        Assert.Equal(NothingAudible, result.FailureCode);
    }

    [Fact]
    public async Task A_long_recording_that_is_silent_throughout_is_never_sent()
    {
        var rig = new Rig(Sound(70, 60));

        var result = await rig.TranscribeAsync();

        Assert.Empty(rig.Stt.Sent);
        Assert.Equal(NothingAudible, result.FailureCode);
    }

    // =====================================================================================================
    // Speech with silence around it
    // =====================================================================================================

    [Fact]
    public async Task A_long_silence_after_speech_never_reaches_speech_to_text_and_the_recording_is_not_changed()
    {
        var speech = Sound(4, 6000);
        var rig = new Rig(Concat(speech, Sound(20, 60)));
        var before = rig.Recording.ToArray();

        var result = await rig.TranscribeAsync();

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(Said, result.Transcript);
        var sent = Assert.Single(rig.Stt.Sent);
        Assert.InRange(sent.Length / (double)Rate, 4.9, 5.1); // the speech and 1 s of the silence beside it
        AssertContains(sent, speech);
        Assert.Equal(before, rig.Recording); // the evidence is exactly what he sent
    }

    [Fact]
    public async Task Silence_before_and_between_is_shortened_and_every_word_is_still_sent_in_order()
    {
        var first = Sound(3, 6000, seed: 41);
        var soft = Sound(2, 300, seed: 42); // about -45 dBFS: soft speech
        var rig = new Rig(Concat(Sound(8, 60), first, Sound(12, 60), soft));

        var result = await rig.TranscribeAsync();

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(Said, result.Transcript);
        var sent = Assert.Single(rig.Stt.Sent);
        Assert.InRange(sent.Length / (double)Rate, 7.9, 8.2); // 1 + 3 + 1 + 1 + 2
        var firstAt = IndexOf(sent, first);
        var softAt = IndexOf(sent, soft);
        Assert.True(firstAt >= 0, "the first words were not sent whole");
        Assert.True(softAt > firstAt, "the soft words were not sent whole, after the first");
    }

    [Theory]
    [InlineData(230)] // about -48 dBFS
    [InlineData(600)] // about -39 dBFS
    public async Task Soft_speech_is_sent_as_the_original_bytes(int amplitude)
    {
        var rig = new Rig(Sound(10, amplitude));

        var result = await rig.TranscribeAsync();

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(Said, result.Transcript);
        Assert.Equal(rig.Recording, Assert.Single(rig.Stt.SentBytes));
    }

    [Fact]
    public async Task Ordinary_pauses_are_left_alone_and_the_original_bytes_are_sent()
    {
        var rig = new Rig(Concat(Sound(5, 6000), Sound(4, 60), Sound(5, 6000), Sound(4, 60)));

        var result = await rig.TranscribeAsync();

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(rig.Recording, Assert.Single(rig.Stt.SentBytes));
    }

    [Fact]
    public async Task One_short_soft_word_inside_a_long_silence_is_kept()
    {
        var word = Sound(0.3, 300, seed: 43);
        var rig = new Rig(Concat(Sound(12, 60), word, Sound(12, 60)));

        var result = await rig.TranscribeAsync();

        Assert.True(result.IsSuccess, result.Error);
        var sent = Assert.Single(rig.Stt.Sent);
        AssertContains(sent, word);
        Assert.InRange(sent.Length / (double)Rate, 2.2, 2.4);
    }

    [Fact]
    public async Task In_a_long_recording_the_silent_pieces_are_never_sent()
    {
        var rig = new Rig(Concat(Sound(20, 6000, seed: 51), Sound(50, 60), Sound(20, 6000, seed: 52)));

        var result = await rig.TranscribeAsync();

        Assert.True(result.IsSuccess, result.Error);
        Assert.DoesNotContain(Invented, result.Transcript, StringComparison.Ordinal);
        Assert.All(rig.Stt.Sent, sent => Assert.True(LongestSilenceSeconds(sent) < 5, $"{LongestSilenceSeconds(sent):0.0} s of silence was sent"));
        Assert.InRange(rig.Stt.Sent.Sum(s => s.Length) / (double)Rate, 40, 45);
    }

    [Fact]
    public async Task A_long_recording_that_ends_in_silence_sends_only_the_part_with_words()
    {
        var speech = Sound(10, 6000);
        var rig = new Rig(Concat(speech, Sound(50, 60)));

        var result = await rig.TranscribeAsync();

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(Said, result.Transcript);
        var sent = Assert.Single(rig.Stt.Sent);
        AssertContains(sent, speech);
        Assert.InRange(sent.Length / (double)Rate, 10.9, 11.1);
    }

    [Fact]
    public async Task Audio_that_cannot_be_decoded_goes_as_before()
    {
        var stt = new SilenceHearingStt();
        var client = Client(stt, new AudioSplitter(new BrokenTranscoder(), NullLogger<AudioSplitter>.Instance));
        byte[] recording = [1, 2, 3, 4];

        var result = await client.TranscribeAsync(new MemoryStream(recording), "audio/webm", "mr-IN", CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(recording, Assert.Single(stt.SentBytes));
    }

    // =====================================================================================================
    // Never stricter than the phone: what it calls heard (speechPresence.ts) the server does not call silence
    // =====================================================================================================

    [Fact]
    public async Task Faint_speech_the_phone_calls_heard_is_not_called_silence()
    {
        var faint = Sound(2, 120, seed: 61); // about -53 dBFS: under -50, well above this room's own background
        var rig = new Rig(Concat(Sound(4, 10), faint, Sound(4, 10)));

        var result = await rig.TranscribeAsync();

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(rig.Recording, Assert.Single(rig.Stt.SentBytes));
    }

    [Fact]
    public async Task Faint_words_between_loud_ones_are_not_cut_out_as_a_long_silence()
    {
        var rig = new Rig(Concat(Sound(3, 6000), Sound(3, 10), Sound(3, 120, seed: 62), Sound(3, 10), Sound(3, 6000)));

        var result = await rig.TranscribeAsync();

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(rig.Recording, Assert.Single(rig.Stt.SentBytes));
    }

    [Fact]
    public async Task Faint_steady_noise_with_nothing_standing_above_it_is_still_silence()
    {
        var rig = new Rig(Sound(10, 120));

        var result = await rig.TranscribeAsync();

        Assert.Empty(rig.Stt.Sent);
        Assert.Equal(NothingAudible, result.FailureCode);
    }

    [Fact]
    public async Task Single_faint_blips_in_silence_are_still_silence()
    {
        var pcm = Sound(20, 10);
        for (var at = 1; at < 20; at += 2)
        {
            Sound(0.02, 120, seed: 63).CopyTo(pcm, at * Rate);
        }

        var rig = new Rig(pcm);

        var result = await rig.TranscribeAsync();

        Assert.Empty(rig.Stt.Sent);
        Assert.Equal(NothingAudible, result.FailureCode);
    }

    [Fact]
    public async Task A_faint_live_words_phrase_that_stands_above_its_background_is_asked()
    {
        var stt = new SilenceHearingStt();
        var options = SttOptions();
        options.LiveWordsEnabled = true;
        var client = new SarvamSttClient(Options.Create(options), new StaticHttpClientFactory(new HttpClient(stt)), NullLogger<SarvamSttClient>.Instance);
        var transcriber = new SarvamLiveWordsTranscriber(client, new LiveWordsGate(Options.Create(options)), Options.Create(options), NullLogger<SarvamLiveWordsTranscriber>.Instance);

        var heard = await transcriber.TranscribeAsync(AudioSplitter.ToWav(Concat(Sound(1, 10), Sound(1, 120), Sound(1, 10)), Rate), "mr-IN", CancellationToken.None);

        Assert.Equal(LiveWordsOutcome.Words, heard.Outcome);
        Assert.Single(stt.Sent);
    }

    // =====================================================================================================
    // Where it is borderline, SEND (review B3): faint speech is judged against what is around it
    // =====================================================================================================

    [Fact]
    public async Task Speech_only_a_little_above_steady_noise_is_sent()
    {
        // Noise at a 16-bit RMS of about 58, speech frames at about 82 (+3 dB).
        var words = Enumerable.Range(0, 10).SelectMany(i => Concat(Sound(0.2, 142, seed: 70 + i), Sound(0.1, 100, seed: 90 + i))).ToArray();
        var rig = new Rig(Concat(Sound(3, 100), words, Sound(3, 100, seed: 22)));

        var result = await rig.TranscribeAsync();

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(rig.Recording, Assert.Single(rig.Stt.SentBytes));
    }

    [Fact]
    public async Task One_very_short_faint_word_in_noise_is_sent()
    {
        var rig = new Rig(Concat(Sound(3, 100), Sound(0.12, 142, seed: 71), Sound(3, 100, seed: 22)));

        var result = await rig.TranscribeAsync();

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(rig.Recording, Assert.Single(rig.Stt.SentBytes));
    }

    [Theory]
    [InlineData(18)] // a short clip: the murmur would be cut out of the copy sent
    [InlineData(60)] // a long one, sent in pieces
    public async Task A_murmur_after_loud_noise_is_judged_against_its_own_surroundings_and_sent(int pumpSeconds)
    {
        var murmur = Murmur(8);
        var rig = new Rig(Concat(Sound(pumpSeconds, 1732), murmur)); // a pump at an RMS of about 1000, then RMS 60 to 100

        var result = await rig.TranscribeAsync();

        Assert.True(result.IsSuccess, result.Error);
        Assert.InRange(rig.Stt.Sent.Sum(s => s.Length) / (double)Rate, pumpSeconds + 7.9, pumpSeconds + 8.1); // nothing left out
        Assert.Contains(rig.Stt.Sent, sent => IndexOf(sent, murmur[^(2 * Rate)..]) >= 0);
    }

    [Theory]
    [InlineData(20, 40)]
    [InlineData(20, 70)]
    [InlineData(20, 85)]
    [InlineData(70, 70)]
    public async Task Steady_room_hiss_sends_nothing(int seconds, int rms)
    {
        var rig = new Rig(Hiss(seconds, rms));

        var result = await rig.TranscribeAsync();

        Assert.Empty(rig.Stt.Sent);
        Assert.Equal(NothingAudible, result.FailureCode);
    }

    // =====================================================================================================
    // A decode that comes out short proves nothing (review B4, R1, R5)
    // =====================================================================================================

    [Theory]
    [InlineData(20, 3)]       // only 3 silent seconds came out: that is not "nothing audible"
    [InlineData(20, 19.4)]    // R5: a short recording may miss half a second and no more
    [InlineData(28, 26.5)]
    public async Task A_short_recording_whose_decode_comes_out_short_goes_as_it_is(double saysSeconds, double cameOutSeconds)
    {
        var (recording, stt, result) = await OnlyPartCameOutAsync(saysSeconds, Sound(cameOutSeconds, 60));

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(recording, Assert.Single(stt.SentBytes));
    }

    [Theory]
    [InlineData(20, 19.6)]
    [InlineData(70, 69.2)] // R5: a long recording may miss a second (its stated length drifts more over minutes)
    public async Task A_decode_a_fraction_short_is_still_listened_to(double saysSeconds, double cameOutSeconds)
    {
        var (_, stt, result) = await OnlyPartCameOutAsync(saysSeconds, Sound(cameOutSeconds, 60));

        Assert.Empty(stt.Sent);
        Assert.Equal(NothingAudible, result.FailureCode);
    }

    // R1: speech-to-text takes 30 s at most, so "send the original" would stop a long recording from ever being
    // transcribed. What came out goes in pieces, as before the silence rule.
    [Fact]
    public async Task A_long_recording_whose_decode_comes_out_short_is_still_cut_into_pieces_with_nothing_left_out()
    {
        var cameOut = Concat(Sound(10, 6000), Sound(30, 60)); // 40 s of the 70

        var (_, stt, result) = await OnlyPartCameOutAsync(70, cameOut, heard => Words(heard.Max() > 1000 ? Said : string.Empty));

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(Said, result.Transcript);
        Assert.Equal(2, stt.Sent.Count);
        Assert.Equal(cameOut, Concat(stt.Sent.ToArray())); // every sample that came out, the long silence too
    }

    [Theory]
    [InlineData(70, 40)]
    [InlineData(70, 68.5)] // R5: more than a second missing from a long recording
    public async Task A_long_recording_whose_decode_comes_out_short_is_never_answered_nothing_heard(double saysSeconds, double cameOutSeconds)
    {
        var (_, stt, result) = await OnlyPartCameOutAsync(saysSeconds, Sound(cameOutSeconds, 60), _ => Words(string.Empty));

        Assert.False(result.IsSuccess);
        Assert.Equal(TranscribeFailureCodes.PartFailed, result.FailureCode);
        Assert.Equal(cameOutSeconds, stt.Sent.Sum(s => s.Length) / (double)Rate, 3);
    }

    // As before the silence rule: when no more than 28 s came out there is nothing to cut, so the original goes and is
    // refused. A failure to try again, never a success that is missing most of what he said.
    [Theory]
    [InlineData(40, 6000)]
    [InlineData(70, 60)]
    public async Task A_long_recording_of_which_only_a_little_came_out_stays_a_failure(int saysSeconds, int startAmplitude)
    {
        var (recording, stt, result) = await OnlyPartCameOutAsync(saysSeconds, Concat(Sound(3, startAmplitude), Sound(10, 60)));

        Assert.False(result.IsSuccess);
        Assert.Null(result.Transcript);
        Assert.NotEqual(NothingAudible, result.FailureCode);
        Assert.Equal(recording, Assert.Single(stt.SentBytes));
    }

    // =====================================================================================================
    // What the file sent to speech-to-text is called (the phone's shortened copies are WAV)
    // =====================================================================================================

    [Theory]
    [InlineData("audio/wav", "audio.wav", "audio/wav")]
    [InlineData("audio/x-wav", "audio.wav", "audio/x-wav")]
    [InlineData("audio/webm;codecs=opus", "audio.webm", "audio/webm")]
    [InlineData("audio/mp4", "audio.m4a", "audio/mp4")]
    [InlineData("audio/ogg;codecs=opus", "audio.ogg", "audio/ogg")]
    [InlineData("audio/mpeg", "audio.mp3", "audio/mpeg")]
    [InlineData("audio/aac", "audio.aac", "audio/aac")]
    [InlineData("audio/flac", "audio.flac", "audio/flac")]
    public async Task A_recording_sent_as_it_is_is_named_after_its_own_type(string mimeType, string fileName, string contentType)
    {
        var rig = new Rig(Sound(10, 6000));

        var result = await rig.TranscribeAsync(mimeType);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal((fileName, contentType), Assert.Single(rig.Stt.Files));
        Assert.Equal(rig.Recording, Assert.Single(rig.Stt.SentBytes));
    }

    [Fact]
    public async Task What_the_server_cuts_itself_is_sent_as_a_wav_whatever_arrived()
    {
        var shortened = new Rig(Concat(Sound(4, 6000), Sound(20, 60)));
        var inPieces = new Rig(Sound(60, 6000));

        await shortened.TranscribeAsync("audio/webm;codecs=opus");
        await inPieces.TranscribeAsync("audio/webm;codecs=opus");

        Assert.Equal(("audio.wav", "audio/wav"), Assert.Single(shortened.Stt.Files));
        Assert.True(inPieces.Stt.Files.Count > 1);
        Assert.All(inPieces.Stt.Files, file => Assert.Equal(("audio.wav", "audio/wav"), file));
    }

    // =====================================================================================================
    // Speech-to-text hears no words in audio that does have sound: a failure to try again, never "nothing heard"
    // =====================================================================================================

    private const string EmptyAnswer = """{"transcript":"","language_code":"mr-IN"}""";

    [Fact]
    public async Task Audible_sound_in_which_speech_to_text_hears_no_words_is_an_ordinary_failure()
    {
        var rig = new Rig(Sound(10, 6000), answer: _ => EmptyAnswer);

        var result = await rig.TranscribeAsync();

        Assert.Single(rig.Stt.Sent);
        Assert.False(result.IsSuccess);
        Assert.Null(result.FailureCode);
        Assert.Contains("did not return a transcript", result.Error, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_long_recording_with_sound_and_no_words_is_a_failure_too()
    {
        var rig = new Rig(Sound(70, 6000), answer: _ => EmptyAnswer);

        var result = await rig.TranscribeAsync();

        Assert.False(result.IsSuccess);
        Assert.Equal(TranscribeFailureCodes.PartFailed, result.FailureCode);
    }

    [Fact]
    public async Task One_empty_answer_about_audible_sound_is_never_stored_so_the_same_recording_is_heard_next_time()
    {
        var answers = 0;
        var speech = new Rig(Sound(10, 6000), answer: _ => Interlocked.Increment(ref answers) == 1
            ? EmptyAnswer
            : JsonSerializer.Serialize(new { transcript = Said, language_code = "mr-IN" }));
        var transcriber = new VsTranscriber(async (_, _, _) =>
        {
            var heard = await speech.TranscribeAsync(); // the real client's own answer, carried as the port carries it
            return new TranscribeResult
            {
                Success = heard.IsSuccess,
                Transcript = heard.Transcript,
                Error = heard.Error,
                FailureCode = heard.FailureCode,
                Pieces = heard.Pieces,
                ProviderModelVersion = "saaras:test",
            };
        });
        var rig = VsRig.Create(transcriber: transcriber);

        var first = await rig.RunAsync("one-empty-answer");

        var job = await rig.JobAsync(first.JobId);
        Assert.False(first.Result.Success);
        Assert.True(first.Result.Retryable);
        Assert.False(first.Result.NothingHeard);
        Assert.Equal(AiJobStatus.Failed, job.Status);
        Assert.Null(job.NormalizedResultJson);

        var again = await rig.RunAsync("one-empty-answer");

        Assert.True(again.Result.Success, again.Result.Error);
        Assert.Equal(2, transcriber.Calls);
        Assert.Equal(Said, again.Result.TranscriptCodemix);
    }

    [Fact]
    public async Task An_answer_without_a_transcript_field_is_still_an_ordinary_failure()
    {
        var rig = new Rig(Sound(10, 6000), answer: _ => """{"language_code":"mr-IN"}""");

        var result = await rig.TranscribeAsync();

        Assert.False(result.IsSuccess);
        Assert.Null(result.FailureCode);
    }

    // =====================================================================================================
    // The answer the phone gets
    // =====================================================================================================

    [Fact]
    public async Task Nothing_audible_is_a_finished_parse_with_nothing_in_it_and_the_recording_kept()
    {
        var transcriber = new VsTranscriber((_, _, _) => Task.FromResult(new TranscribeResult { Success = false, FailureCode = NothingAudible, Error = "nothing" }));
        var rig = VsRig.Create(transcriber: transcriber);

        var answer = await rig.RunAsync("nothing-heard");
        var job = await rig.JobAsync(answer.JobId);

        Assert.True(answer.Result.Success, answer.Result.Error);
        Assert.False(answer.Result.Retryable);
        AssertNothingHeard(answer.Result.NormalizedJson!);
        Assert.Equal(0, rig.Sarvam.VoiceCalls); // nothing to sort
        Assert.Equal(0, rig.Gemini.VoiceCalls);
        Assert.Equal(AiJobStatus.Succeeded, job.Status);
        Assert.Empty(job.Attempts);            // no provider is recorded as having sorted anything
        Assert.Null(job.TranscriptProvider);   // and no transcript is claimed
        Assert.Null(job.TranscriptCodemix);
        // The recording itself is stored exactly as it arrived (the content-addressed hash of the bytes he sent).
        Assert.Equal(ShramSafal.Domain.Storage.RawBlobRef.FromBytes([1, 2, 3, 4], "audio/webm").Sha256, job.RawInputRef);

        var again = await rig.RunAsync("nothing-heard");

        Assert.True(again.Result.Success);
        AssertNothingHeard(again.Result.NormalizedJson!);
        Assert.Equal(1, transcriber.Calls); // the same recording sent again is answered from the job
    }

    [Fact]
    public async Task Silence_is_not_handed_to_another_provider_either()
    {
        var transcriber = new VsTranscriber((_, _, _) => Task.FromResult(new TranscribeResult { Success = false, FailureCode = NothingAudible, Error = "nothing" }));
        var rig = VsRig.Create(transcriber: transcriber, geminiTakesVoice: true);

        var answer = await rig.RunAsync("nothing-audible-two-providers");

        Assert.True(answer.Result.Success, answer.Result.Error);
        AssertNothingHeard(answer.Result.NormalizedJson!);
        Assert.Equal(0, rig.Sarvam.VoiceCalls);
        Assert.Equal(0, rig.Gemini.VoiceCalls);
    }

    [Fact]
    public async Task No_words_in_audible_sound_may_still_go_to_the_fallback_as_before()
    {
        var transcriber = new VsTranscriber((_, _, _) => Task.FromResult(new TranscribeResult { Success = false, Error = "Sarvam STT did not return a transcript.", Pieces = 1 }));
        var rig = VsRig.Create(
            transcriber: transcriber,
            geminiTakesVoice: true,
            sarvam: new VsProvider(AiProviderType.Sarvam, answer: (_, _) => Task.FromResult(VsProvider.Failed("Sarvam STT did not return a transcript."))));

        var answer = await rig.RunAsync("no-words-two-providers");

        Assert.True(answer.Result.Success, answer.Result.Error);
        Assert.False(answer.Result.NothingHeard);
        Assert.True(rig.Gemini.VoiceCalls >= 1);
    }

    // =====================================================================================================
    // The transcript backfill must not circle on them (review B7)
    // =====================================================================================================

    [Fact]
    public void The_transcript_backfill_does_not_take_a_stored_nothing_heard_answer()
    {
        var options = new DbContextOptionsBuilder<ShramSafalDbContext>()
            .UseNpgsql("Host=never-connected.invalid;Database=never_opened;Username=nobody") // only the SQL text is read
            .Options;
        using var db = new ShramSafalDbContext(options);

        var sql = TranscriptBackfillWorker.Candidates(db.AiJobs).Take(5).ToQueryString();

        Assert.Contains("@>", sql, StringComparison.Ordinal);
        Assert.Contains("IRRELEVANT_INPUT", sql, StringComparison.Ordinal);
        using var stored = JsonDocument.Parse(NothingHeardAnswer.Json);
        Assert.Equal("IRRELEVANT_INPUT", stored.RootElement.GetProperty("dayOutcome").GetString());
        Assert.Equal(string.Empty, stored.RootElement.GetProperty("fullTranscript").GetString());
    }

    [Fact]
    public async Task The_parse_answer_is_untouched_even_when_it_was_a_correction_of_a_saved_entry()
    {
        var transcriber = new VsTranscriber((_, _, _) => Task.FromResult(new TranscribeResult { Success = false, FailureCode = NothingAudible, Error = "nothing" }));
        var rig = VsRig.Create(transcriber: transcriber);
        var world = ParseWorld.Create(rig);
        const string context = """{"correctionOf":{"inputs":[{"id":"a","productName":"Ethrel","quantity":350,"unit":"ml"}],"plannedTasks":[{"title":"फवारणी"}]}}""";

        var result = await world.Handler.HandleAsync(world.AudioCommand(context));

        Assert.True(result.IsSuccess, result.IsSuccess ? null : result.Error.Description);
        AssertNothingHeard(result.Value!.ParsedLog.GetRawText());
        Assert.Equal(0m, result.Value.Confidence);
        var invocation = Assert.Single(world.Analytics.Events);
        using var props = JsonDocument.Parse(invocation.PropsJson);
        Assert.Equal("success", props.RootElement.GetProperty("outcome").GetString());
        Assert.Equal("nothing_heard", props.RootElement.GetProperty("validationOutcome").GetString());
    }

    [Fact]
    public async Task The_one_call_provider_path_also_answers_nothing_heard_and_sorts_nothing()
    {
        var chatCalls = 0;
        var options = Options.Create(SttOptions());
        var factory = new StaticHttpClientFactory(new HttpClient(new StubHttpMessageHandler(_ =>
        {
            Interlocked.Increment(ref chatCalls);
            return new HttpResponseMessage(HttpStatusCode.InternalServerError) { Content = new StringContent("{}") };
        })));
        var stt = new SilenceHearingStt();
        var provider = new SarvamAiProvider(
            Client(stt, new AudioSplitter(new SamplesTranscoder(Sound(20, 0)), NullLogger<AudioSplitter>.Instance)),
            new SarvamChatClient(options, factory, NullLogger<SarvamChatClient>.Instance),
            new SarvamVisionClient(options, factory, NullLogger<SarvamVisionClient>.Instance),
            options,
            new AiResponseNormalizer(),
            NullLogger<SarvamAiProvider>.Instance);

        var result = await provider.ParseVoiceAsync(new MemoryStream([1, 2, 3, 4]), "audio/webm", "mr-IN", "system", CancellationToken.None);

        Assert.True(result.Success, result.Error);
        AssertNothingHeard(result.NormalizedJson!);
        Assert.Empty(stt.Sent);
        Assert.Equal(0, chatCalls);
    }

    [Fact]
    public async Task A_silent_live_words_phrase_is_quiet_without_asking_speech_to_text()
    {
        var stt = new SilenceHearingStt();
        var options = SttOptions();
        options.LiveWordsEnabled = true;
        var client = new SarvamSttClient(Options.Create(options), new StaticHttpClientFactory(new HttpClient(stt)), NullLogger<SarvamSttClient>.Instance);
        var transcriber = new SarvamLiveWordsTranscriber(client, new LiveWordsGate(Options.Create(options)), Options.Create(options), NullLogger<SarvamLiveWordsTranscriber>.Instance);

        var quiet = await transcriber.TranscribeAsync(AudioSplitter.ToWav(Sound(3, 60), Rate), "mr-IN", CancellationToken.None);
        Assert.Equal(LiveWordsOutcome.Quiet, quiet.Outcome);
        Assert.Empty(stt.Sent);

        var heard = await transcriber.TranscribeAsync(AudioSplitter.ToWav(Sound(3, 300), Rate), "mr-IN", CancellationToken.None);
        Assert.Equal(LiveWordsOutcome.Words, heard.Outcome);
        Assert.Single(stt.Sent);
    }

    // =====================================================================================================
    // helpers
    // =====================================================================================================

    /// <summary>The keys the released phone's strict response schema accepts, and nothing in the buckets.</summary>
    private static void AssertNothingHeard(string parsedLogJson)
    {
        using var document = JsonDocument.Parse(parsedLogJson);
        var root = document.RootElement;
        Assert.Equal(
            new[] { "activityExpenses", "cropActivities", "dayOutcome", "fullTranscript", "inputs", "irrigation", "labour", "machinery", "missingSegments", "summary" },
            root.EnumerateObject().Select(p => p.Name).Order(StringComparer.Ordinal).ToArray());
        Assert.Equal("IRRELEVANT_INPUT", root.GetProperty("dayOutcome").GetString());
        Assert.Equal(string.Empty, root.GetProperty("fullTranscript").GetString());
        Assert.Equal("काही ऐकू आलं नाही.", root.GetProperty("summary").GetString());
        foreach (var bucket in new[] { "cropActivities", "irrigation", "labour", "inputs", "machinery", "activityExpenses", "missingSegments" })
        {
            Assert.Equal(0, root.GetProperty(bucket).GetArrayLength());
        }
    }

    private static short[] Sound(double seconds, int amplitude, int seed = 21)
    {
        var random = new Random(seed);
        var pcm = new short[(int)Math.Round(seconds * Rate)];
        if (amplitude == 0)
        {
            return pcm;
        }

        for (var i = 0; i < pcm.Length; i++)
        {
            pcm[i] = (short)random.Next(-amplitude, amplitude);
        }

        return pcm;
    }

    private static short[] Concat(params short[][] parts) => parts.SelectMany(p => p).ToArray();

    /// <summary>Faint talk: every 100 ms at its own level, a 16-bit RMS between 60 and 96 (all of it under -50 dBFS).</summary>
    private static short[] Murmur(int seconds)
    {
        var level = new Random(81);
        return Enumerable.Range(0, seconds * 10).SelectMany(i => Sound(0.1, (int)(level.Next(60, 97) * Math.Sqrt(3)), seed: 200 + i)).ToArray();
    }

    /// <summary>Steady Gaussian noise of the given 16-bit RMS.</summary>
    private static short[] Hiss(int seconds, int rms)
    {
        var random = new Random(83);
        var pcm = new short[seconds * Rate];
        for (var i = 0; i < pcm.Length; i++)
        {
            pcm[i] = (short)Math.Round(rms * Math.Sqrt(-2 * Math.Log(1 - random.NextDouble())) * Math.Cos(2 * Math.PI * random.NextDouble()));
        }

        return pcm;
    }

    private static int IndexOf(short[] haystack, short[] needle) => haystack.AsSpan().IndexOf(needle.AsSpan());

    private static void AssertContains(short[] sent, short[] speech) =>
        Assert.True(IndexOf(sent, speech) >= 0, "his speech was not sent whole");

    /// <summary>The longest run of 20 ms frames at or below -50 dBFS.</summary>
    private static double LongestSilenceSeconds(short[] pcm)
    {
        const int frame = Rate / 50;
        var ceiling = 32768 * Math.Pow(10, -50.0 / 20);
        int run = 0, longest = 0;
        for (var start = 0; start + frame <= pcm.Length; start += frame)
        {
            double sum = 0;
            for (var i = start; i < start + frame; i++)
            {
                sum += (double)pcm[i] * pcm[i];
            }

            run = Math.Sqrt(sum / frame) <= ceiling ? run + 1 : 0;
            longest = Math.Max(longest, run);
        }

        return longest * frame / (double)Rate;
    }

    private static SarvamOptions SttOptions() => new()
    {
        ApiSubscriptionKey = "k-test",
        SttEndpoint = "https://unit.test/stt",
        ChatEndpoint = "https://unit.test/chat",
        SttModel = "saaras:test",
        TimeoutSeconds = 10,
        SttMaxParallelPieces = 1,
    };

    private static SarvamSttClient Client(HttpMessageHandler stt, AudioSplitter splitter) => new(
        Options.Create(SttOptions()),
        new StaticHttpClientFactory(new HttpClient(stt)),
        NullLogger<SarvamSttClient>.Instance,
        splitter);

    /// <summary>A recording that says it is this long, of which only these samples come out of the decoder.</summary>
    private static async Task<(byte[] Recording, SilenceHearingStt Stt, SarvamSttResult Result)> OnlyPartCameOutAsync(
        double saysSeconds, short[] cameOut, Func<short[], string>? answer = null)
    {
        var recording = AudioSplitter.ToWav(Sound(saysSeconds, 6000), Rate);
        var stt = new SilenceHearingStt(answer);
        var client = Client(stt, new AudioSplitter(new SamplesTranscoder(cameOut), NullLogger<AudioSplitter>.Instance));

        var result = await client.TranscribeAsync(new MemoryStream(recording), "audio/wav", "mr-IN", CancellationToken.None);

        return (recording, stt, result);
    }

    private static string Words(string transcript) => JsonSerializer.Serialize(new { transcript, language_code = "mr-IN" });

    /// <summary>One recording (a WAV of the given samples), the real splitter and client, and the fake Sarvam.</summary>
    private sealed class Rig
    {
        public Rig(short[] pcm, Func<short[], string>? answer = null)
        {
            Recording = AudioSplitter.ToWav(pcm, Rate);
            Stt = new SilenceHearingStt(answer);
            Client = SilenceNeverBecomesWordsTests.Client(Stt, new AudioSplitter(new SamplesTranscoder(pcm), NullLogger<AudioSplitter>.Instance));
        }

        public byte[] Recording { get; }

        public SilenceHearingStt Stt { get; }

        private SarvamSttClient Client { get; }

        public Task<SarvamSttResult> TranscribeAsync(string mimeType = "audio/wav") =>
            Client.TranscribeAsync(new MemoryStream(Recording), mimeType, "mr-IN", CancellationToken.None);
    }

    /// <summary>Sarvam, faked at the HTTP edge. Like the real service it refuses a file over 30 s. By default: words for
    /// sound, and an INVENTED sentence for any long silence.</summary>
    private sealed class SilenceHearingStt(Func<short[], string>? answer = null) : HttpMessageHandler
    {
        private readonly ConcurrentQueue<byte[]> _sent = new();
        private readonly ConcurrentQueue<(string FileName, string ContentType)> _files = new();

        public IReadOnlyList<byte[]> SentBytes => _sent.ToList();

        /// <summary>What each file was called and typed as, on the wire.</summary>
        public IReadOnlyList<(string FileName, string ContentType)> Files => _files.ToList();

        public IReadOnlyList<short[]> Sent => _sent.Select(Samples).ToList();

        private static short[] Samples(byte[] file) =>
            file.Length > 44 && Encoding.ASCII.GetString(file, 0, 4) == "RIFF"
                ? MemoryMarshal.Cast<byte, short>(file.AsSpan(44)).ToArray()
                : [];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var file = ((MultipartFormDataContent)request.Content!).First(p => p.Headers.ContentDisposition?.Name?.Trim('"') == "file");
            var bytes = await file.ReadAsByteArrayAsync(cancellationToken);
            _sent.Enqueue(bytes);
            _files.Enqueue((file.Headers.ContentDisposition!.FileName!.Trim('"'), file.Headers.ContentType!.ToString()));
            if (AudioDurationProbe.TryRead(bytes) is { TotalSeconds: > 30 })
            {
                return new HttpResponseMessage(HttpStatusCode.BadRequest)
                {
                    Content = new StringContent("""{"error":{"message":"Audio is longer than 30 seconds."}}""", Encoding.UTF8, "application/json"),
                };
            }

            var samples = Samples(bytes);
            var body = answer?.Invoke(samples)
                ?? JsonSerializer.Serialize(new { transcript = LongestSilenceSeconds(samples) >= 5 ? $"{Said} {Invented}" : Said, language_code = "mr-IN" });
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        }
    }

    private sealed class SamplesTranscoder(short[] pcm) : IAudioTranscoder
    {
        public async IAsyncEnumerable<ReadOnlyMemory<byte>> ToPcm16kMonoAsync(
            Stream sourceAudio,
            string sourceMimeType,
            int targetSampleRateHz = 16000,
            [EnumeratorCancellation] CancellationToken ct = default)
        {
            await Task.CompletedTask;
            yield return MemoryMarshal.AsBytes(pcm.AsSpan()).ToArray();
        }
    }

    private sealed class BrokenTranscoder : IAudioTranscoder
    {
        public async IAsyncEnumerable<ReadOnlyMemory<byte>> ToPcm16kMonoAsync(
            Stream sourceAudio,
            string sourceMimeType,
            int targetSampleRateHz = 16000,
            [EnumeratorCancellation] CancellationToken ct = default)
        {
            await Task.CompletedTask;
            throw new InvalidOperationException("ffmpeg transcode failed (exit 1): invalid data");
#pragma warning disable CS0162 // an iterator needs a yield
            yield break;
#pragma warning restore CS0162
        }
    }
}

/// <summary>The parse handler over the scripted orchestrator rig: one farm, one member, nothing else.</summary>
internal sealed record ParseWorld(
    ParseVoiceInputHandler Handler, CapturingAnalyticsWriter Analytics, Guid FarmId, Guid UserId, InMemoryShramSafalRepository Repository)
{
    public static ParseWorld Create(VsRig rig)
    {
        var farmId = Guid.NewGuid();
        var userId = Guid.NewGuid();
        var now = new DateTime(2026, 12, 4, 9, 0, 0, DateTimeKind.Utc);
        var repository = new InMemoryShramSafalRepository();
        repository.AddFarm(Farm.Create(farmId, "शेत", userId, now));
        repository.SetMembership(farmId, userId, AppRole.PrimaryOwner);
        var analytics = new CapturingAnalyticsWriter();
        var handler = new ParseVoiceInputHandler(
            repository,
            rig.Orchestrator,
            rig.Jobs,
            new AiPromptBuilder(),
            new AllowEveryParse(),
            analytics,
            new At(now),
            new NoPiiExpected(),
            null!, // IConsentEnforcer: not read by this handler
            new ConfigurationBuilder().Build(),
            new DomainKnowledgePipelineAdapter());
        return new ParseWorld(handler, analytics, farmId, userId, repository);
    }

    public ParseVoiceInputCommand AudioCommand(string? contextJson = null) => new(
        UserId, FarmId, null, null, null, Convert.ToBase64String([1, 2, 3, 4]), "audio/webm", Guid.NewGuid().ToString("N"),
        contextJson, 4000, 5000, null, null);

    public ParseVoiceInputCommand TextCommand(string text) => new(
        UserId, FarmId, null, null, text, null, null, Guid.NewGuid().ToString("N"),
        null, null, null, null, null);

    private sealed class AllowEveryParse : IEntitlementPolicy
    {
        public Task<EntitlementDecision> EvaluateAsync(UserId userId, FarmId farmId, PaidFeature feature, CancellationToken ct = default)
            => Task.FromResult(new EntitlementDecision(true, EntitlementReason.Allowed, null));
    }

    private sealed class At(DateTime utcNow) : IClock
    {
        public DateTime UtcNow { get; } = utcNow;
    }

    private sealed class NoPiiExpected : IThirdPartyPiiDetector
    {
        public Task<PiiDetection> DetectAsync(Guid transcriptId, string text, CancellationToken ct) =>
            Task.FromResult(PiiDetection.Clean());

        public Task<bool> IsClean(Guid transcriptId, CancellationToken ct) => Task.FromResult(true);
    }
}
