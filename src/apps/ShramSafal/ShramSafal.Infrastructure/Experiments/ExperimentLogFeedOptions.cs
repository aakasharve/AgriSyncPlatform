namespace ShramSafal.Infrastructure.Experiments;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task F1)

/// <summary>Settings of <see cref="ExperimentLogFeedWorker"/> (<c>ShramSafal:ExperimentLogFeed</c>). The section is optional: these are the defaults.</summary>
public sealed class ExperimentLogFeedOptions
{
    public const string SectionName = "ShramSafal:ExperimentLogFeed";

    /// <summary>The kill-switch. On by default: a pass does nothing when no running experiment has a new log.</summary>
    public bool Enabled { get; set; } = true;

    /// <summary>The pause between passes (at least 30). The first pass waits one pause after start-up.</summary>
    public int IntervalSeconds { get; set; } = 120;

    /// <summary>How long a log must have been left unchanged before it is read, so the task rows that follow it have arrived.</summary>
    public int SettleSeconds { get; set; } = 180;

    /// <summary>The most logs one pass offers to प्रयोग साथी.</summary>
    public int BatchSize { get; set; } = 20;
}
