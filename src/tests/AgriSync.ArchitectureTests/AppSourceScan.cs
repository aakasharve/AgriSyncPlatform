// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Tasks T22 and T23)
using System.Text.RegularExpressions;

namespace AgriSync.ArchitectureTests;

/// <summary>
/// The production code a write path can live in: every <c>.cs</c> file under <c>src/apps</c> and <c>src/AgriSync.Bootstrapper</c>,
/// without tests, without bin/obj, and without migrations (the schema's own history, run once by the deploy, never by a request).
/// Paths are relative to <c>src/</c> with '/' separators.
/// </summary>
internal static class AppSourceScan
{
    private static readonly Lazy<IReadOnlyList<(string Path, string Text)>> All = new(Load);

    public static IReadOnlyList<(string Path, string Text)> Files => All.Value;

    /// <summary>The files in which <paramref name="pattern"/> matches.</summary>
    public static SortedSet<string> FilesMatching(Regex pattern) =>
        new(Files.Where(f => pattern.IsMatch(f.Text)).Select(f => f.Path), StringComparer.Ordinal);

    /// <summary>The files with a C# statement (text between two ';') that matches every one of <paramref name="patterns"/>.</summary>
    public static SortedSet<string> FilesWithStatement(params Regex[] patterns) =>
        new(Files.Where(f => f.Text.Split(';').Any(s => patterns.All(p => p.IsMatch(s)))).Select(f => f.Path), StringComparer.Ordinal);

    /// <summary>Every match of <paramref name="pattern"/>, with the file it is in.</summary>
    public static IReadOnlyList<(string Path, Match Match)> Matches(Regex pattern) =>
        Files.SelectMany(f => pattern.Matches(f.Text).Select(m => (f.Path, m))).ToList();

    private static IReadOnlyList<(string Path, string Text)> Load()
    {
        var src = TestPathHelper.GetSolutionRoot();
        var files = new List<(string, string)>();
        foreach (var root in new[] { Path.Combine(src, "apps"), Path.Combine(src, "AgriSync.Bootstrapper") })
        {
            foreach (var file in Directory.EnumerateFiles(root, "*.cs", SearchOption.AllDirectories))
            {
                var rel = Path.GetRelativePath(src, file).Replace('\\', '/');
                if (rel.Contains("/bin/", StringComparison.OrdinalIgnoreCase)
                    || rel.Contains("/obj/", StringComparison.OrdinalIgnoreCase)
                    || rel.Contains("/Migrations/", StringComparison.Ordinal))
                {
                    continue;
                }

                files.Add((rel, File.ReadAllText(file)));
            }
        }

        if (files.Count < 500)
        {
            throw new InvalidOperationException($"Only {files.Count} source files found under {src}: the scan would prove nothing.");
        }

        return files;
    }
}
