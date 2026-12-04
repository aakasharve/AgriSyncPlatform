namespace ShramSafal.Domain.Experiments;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0c) - the words of शेतीतील प्रयोग as the server keeps them. Each value maps 1:1 to a
// wire value of sync-contract/schemas/payloads/_fis.zod.ts (camelCase there).

/// <summary>Idea (कल्पना, before confirm) → Running (सुरू आहे, version 1 locked) → Done (पूर्ण झाला) | Stopped (थांबवला). Never backwards.</summary>
public enum ExperimentStatus { Idea, Running, Done, Stopped }

/// <summary>The farmer always chooses: सुरुवातीची नोंद · फरक दिसतो · फरक नाही · कमी झालं · अनपेक्षित बदल · अजून सांगता येत नाही.</summary>
public enum Outcome { Base, Up, Same, Down, Odd, Maybe }

/// <summary>How the idea was told.</summary>
public enum IdeaMode { Voice, Typed }

/// <summary>How the closing words were told.</summary>
public enum InputMode { Voice, Typed }

/// <summary>आता करणार (now) or सुरू केलाय (started already).</summary>
public enum StartKind { Now, Started }

/// <summary>पूर्ण (done) or थांबवला (stopped).</summary>
public enum CloseKind { Done, Stopped }

/// <summary>How an observation was told; a photo-only observation may have no words.</summary>
public enum SaidMode { Voice, Typed, PhotoOnly }

/// <summary>
/// Who an observation came from: the person on the plot (Farmer), or a synced work log fed by the server (WorkLog, D-209b; never reviewed at record).
/// Named apart from <c>ShramSafal.Domain.Farms.ObservationSource</c> (the daily-log child's Voice/Manual) so a file can import both namespaces.
/// </summary>
public enum ExperimentObservationSource { Farmer, WorkLog }

/// <summary>The farmer's review of an unreviewed observation: हो, ठेवा (keep) or हे या प्रयोगाचं नाही (notThis).</summary>
public enum ReviewDecision { Keep, NotThis }

/// <summary>What the work-log feed found in one log for one experiment: an observation, or nothing relevant (the link alone marks the log as fed).</summary>
public enum FeedOutcome { Observation, Nothing }

/// <summary>Who asked a question: Sathi, or the fixed bank (fis-question-bank.json).</summary>
public enum QuestionSource { Sathi, Bank }

/// <summary>How an answer was given: माहीत नाही = Unknown, सोडा = Skip, आधीच्या उत्तरातून = Auto.</summary>
public enum AnswerMode { Voice, Typed, Chip, Unknown, Skip, Auto }

/// <summary>Why a version exists: the confirm (version 1), a plan change, or one more objective.</summary>
public enum ExperimentVersionKind { Confirm, PlanChange, Objective }

/// <summary>
/// The stamp on every Sathi text row: the prompt version, the 64-char content hash (<c>AiPromptLineage.ComputeFullContentHash</c>) and the model id.
/// </summary>
public sealed record AiStamp(string PromptVersion, string PromptHash, string Model)
{
    /// <summary>The first rule this stamp breaks, or null.</summary>
    public string? Problem()
    {
        if (string.IsNullOrWhiteSpace(PromptVersion) || PromptVersion.Length > 120)
        {
            return "AiStampPromptVersion";
        }

        if (PromptHash is null || PromptHash.Length != 64 || !PromptHash.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f'))
        {
            return "AiStampPromptHash";
        }

        if (string.IsNullOrWhiteSpace(Model) || Model.Length > 120)
        {
            return "AiStampModel";
        }

        return null;
    }
}
