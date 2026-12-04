using ShramSafal.Domain.AI;

namespace ShramSafal.Application.UseCases.Logs.CreateDailyLog;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot KPI sheet §4 item 6; audit gap G6) — how a new record came
/// to be, as the <c>log.created</c> event's trigger. Read from what the SERVER can see. A flag the phone sets proves
/// nothing alone (it marks typed notes saved by themselves with the same "auto saved from voice" flag as recordings),
/// and what cannot be told is <see cref="Unknown"/>, never a guess (doctrine P4).
/// </summary>
internal static class LogCreatedTrigger
{
    /// <summary>The transcript stamp of the one-time backfill worker. It copies <c>fullTranscript</c> into the transcript
    /// columns of old jobs, typed ones included, so it says nothing about what came in.</summary>
    private const string BackfillTranscriptStamp = "Gemini";

    /// <summary>His own parse job shows a recording: speech-to-text ran on it, or the recording's length came with it.</summary>
    public const string Voice = "voice";

    /// <summary>His own parse job carries the server's note that the input was typed words, and no recording is named.
    /// Known gap: a spoken note the phone sends again as text after a clarification question reads so too when it names
    /// no clip, because nothing in that request tells it from typing.</summary>
    public const string Text = "text";

    /// <summary>No parse and no recording is claimed, and the record carries the day he entered by hand.</summary>
    public const string Manual = "manual";

    public const string Unknown = "unknown";

    /// <param name="ownedSourceJob">The parse job the command names, ONLY when it was proven to belong to this farm.</param>
    public static string Of(CreateDailyLogCommand command, AiJob? ownedSourceJob)
    {
        if (command.SourceAiJobId is { } claimed && claimed != Guid.Empty)
        {
            if (ownedSourceJob is not { OperationType: AiOperationType.VoiceToStructuredLog } job)
            {
                return Unknown;
            }

            var recordingLengthCame = job.InputRawDurationMs > 0 || job.InputSpeechDurationMs > 0;
            if (job.WasTypedInput())
            {
                // The server's own note is read first: a transcript can be stamped on a typed job later. Typed words that
                // also name a recording, or its length, contradict each other.
                return recordingLengthCame || command.VoiceClipId is not null ? Unknown : Text;
            }

            var heardBySpeechToText = job.TranscriptProvider is { } by
                && !string.Equals(by, BackfillTranscriptStamp, StringComparison.OrdinalIgnoreCase);

            return heardBySpeechToText || recordingLengthCame ? Voice : Unknown;
        }

        if (command.VoiceClipId is not null || command.AutoSavedFromVoice)
        {
            return Unknown; // voice is claimed and there is nothing the server can check it against
        }

        return command.ManualDraft is not null ? Manual : Unknown;
    }
}
