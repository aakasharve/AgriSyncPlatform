using Xunit;

namespace AgriSync.ArchitectureTests;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S4 slice 2; founder D-205): the data-export job must write the per-plot rows
/// of the records a person made, and its erasure disposition must be written down beside the sibling tables.
/// Source scan, like <see cref="ExportManifestLogPracticeReasonsTests"/>: no database needed.
/// </summary>
public sealed class ExportManifestPlotEntriesTests
{
    [Fact]
    public void ExportWorker_writes_the_per_plot_rows_of_the_persons_own_records()
    {
        var src = Source("ExportWorker.cs");
        Assert.Contains("daily_log_plot_entries.json", src);
        Assert.Contains("db.DailyLogPlotEntries", src);
        // Only records HE made, and only a row of its record's own farm.
        Assert.Contains("log.OperatorUserId == userKey && entry.FarmId == log.FarmId", src);
    }

    [Fact]
    public void ErasureWorker_states_what_it_does_with_the_per_plot_rows()
    {
        Assert.Contains("ssf.daily_log_plot_entries", Source("ErasureWorker.cs"));
    }

    private static string Source(string fileName)
    {
        var dir = AppContext.BaseDirectory;
        while (dir is not null && !File.Exists(PathIn(dir, fileName)))
        {
            dir = Path.GetDirectoryName(dir);
        }

        Assert.NotNull(dir);
        return File.ReadAllText(PathIn(dir!, fileName));
    }

    private static string PathIn(string root, string fileName) =>
        Path.Combine(root, "src", "apps", "ShramSafal", "ShramSafal.Infrastructure", "Privacy", fileName);
}
