// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A2; doctrine: the first pilot users are lifetime, their data is never erased)
using System.Reflection;
using System.Text.RegularExpressions;
using FluentAssertions;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.EntityFrameworkCore.Migrations.Operations;
using Xunit;

namespace AgriSync.ArchitectureTests;

/// <summary>
/// <b>Pilot data must never be erased.</b> From the pilot on, a migration may add and widen, but it may not drop a table or a column, delete
/// rows, or truncate. This test reads the <c>Up()</c> of every EF migration NEWER than the last one each context had when the pilot
/// started (<see cref="LastMigrationBeforeThePilot"/>) and fails on any of:
/// <c>DropTable</c>, <c>DropColumn</c>, <c>DeleteData</c>, or a <c>migrationBuilder.Sql</c> that contains <c>DELETE FROM</c>, <c>TRUNCATE</c>,
/// <c>DROP TABLE</c> or <c>DROP COLUMN</c> (case-insensitive). The ONE exception is a migration id written in
/// <c>MigrationDestroyAllowlist.txt</c> (checked in, empty today), and an entry there needs the FOUNDER's approval.
///
/// <para>Only <c>Up()</c> is read. A <c>Down()</c> that drops what its <c>Up()</c> made is a rollback, not an erasure of pilot data, and the migrations
/// that make a table refuse to roll back while it holds rows. Privilege statements (<c>GRANT</c>/<c>REVOKE</c>, whose lists name
/// <c>TRUNCATE</c> and <c>DELETE</c> as privileges) are not scanned; they cannot remove data.</para>
/// </summary>
public sealed class LaterMigrationsMustNotDestroyDataTests
{
    /// <summary>
    /// The newest migration of each context at the start of the pilot (commit 7cb728cde, 2026-12-10). Everything with a larger id is "later".
    /// A context that is not listed has no migration from before the pilot, so ALL of its migrations are checked.
    /// </summary>
    internal static readonly IReadOnlyDictionary<string, string> LastMigrationBeforeThePilot = new Dictionary<string, string>(StringComparer.Ordinal)
    {
        ["UserDbContext"] = "20261127041000_AddPersonIdentityProfile",
        ["ShramSafalDbContext"] = "20261207094705_AddPlotBoundaries",
        ["AccountsDbContext"] = "20261027040015_AddAccessExtensions",
    };

    private const string AllowlistFileName = "MigrationDestroyAllowlist.txt";

    // ── the guard ────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public void LaterMigrationsMustNotDestroyData()
    {
        var allowed = ReadAllowlist();
        var violations = new List<string>();

        foreach (var migration in DiscoverMigrations().Where(m => IsLater(m) && !allowed.Contains(m.Id)))
        {
            var found = MigrationDestructionScanner.FindDestruction(migration.UpOperations());
            violations.AddRange(found.Select(f => $"  {migration.Context} / {migration.Id}: {f}"));
        }

        violations.Should().BeEmpty(
            "PILOT DATA MUST NEVER BE ERASED. A migration that comes after the pilot started may not drop a table or column, delete rows or truncate "
            + "(the first users are lifetime users and their data is never erased). An exception needs the FOUNDER's approval: only then add the migration id to "
            + $"src/tests/AgriSync.ArchitectureTests/{AllowlistFileName}, with the approval recorded next to it. Found:\n" + string.Join("\n", violations));
    }

    // ── the guard is itself guarded ──────────────────────────────────────────────────────────────

    [Fact]
    public void Every_baseline_names_a_real_migration_so_a_typo_cannot_switch_the_guard_off()
    {
        var all = DiscoverMigrations().ToList();

        foreach (var (context, id) in LastMigrationBeforeThePilot)
        {
            all.Should().Contain(m => m.Context == context && m.Id == id, $"the baseline of {context} must be a migration that exists");
        }
    }

    [Fact]
    public void Every_context_that_has_migrations_is_in_the_scan()
    {
        var contexts = DiscoverMigrations().Select(m => m.Context).Distinct().ToList();

        contexts.Should().Contain(["UserDbContext", "ShramSafalDbContext", "AccountsDbContext"]);
        DiscoverMigrations().Count(IsLater).Should().BeGreaterThan(0, "AddPilotCodes (lane A1) is later than the baseline, so the scan always reads at least one migration");
    }

    [Fact]
    public void The_allowlist_is_checked_in_and_every_entry_names_a_later_migration()
    {
        var path = AllowlistPath();
        File.Exists(path).Should().BeTrue($"{AllowlistFileName} must be checked in (empty is a valid state)");

        var later = DiscoverMigrations().Where(IsLater).Select(m => m.Id).ToHashSet(StringComparer.Ordinal);
        foreach (var entry in ReadAllowlist())
        {
            later.Should().Contain(entry,
                $"allowlist entry '{entry}' must be the id of an existing migration that is newer than the pilot baseline; "
                + "an entry for a migration that does not exist (yet) would pre-approve destruction by name");
        }
    }

    // ── the scanner, on hand-made operations ─────────────────────────────────────────────────────

    [Fact]
    public void The_scanner_flags_every_kind_of_destruction()
    {
        var operations = new MigrationOperation[]
        {
            new DropTableOperation { Name = "farms" },
            new DropColumnOperation { Table = "farms", Name = "area" },
            new DeleteDataOperation { Table = "farms", KeyColumns = ["id"], KeyValues = new object?[,] { { 1 } } },
        };

        MigrationDestructionScanner.FindDestruction(operations).Should().HaveCount(3);
    }

    [Theory]
    [InlineData("DELETE FROM public.farms")]
    [InlineData("delete from public.farms where id = 1")]
    [InlineData("DELETE   \n  FROM public.farms")]
    [InlineData("TRUNCATE public.farms")]
    [InlineData("truncate table public.farms")]
    [InlineData("DROP TABLE public.farms")]
    [InlineData("drop table if exists public.farms")]
    [InlineData("ALTER TABLE public.farms DROP COLUMN area")]
    [InlineData("alter table public.farms drop   column if exists area")]
    [InlineData("DO $$ BEGIN IF true THEN DELETE FROM public.farms; END IF; END $$;")]
    [InlineData("GRANT SELECT ON public.t TO agrisync_app; DELETE FROM public.farms;")]
    public void The_scanner_flags_destructive_sql_in_any_case_and_spacing(string sql)
    {
        MigrationDestructionScanner.FindDestruction([new SqlOperation { Sql = sql }]).Should().ContainSingle(sql);
    }

    [Theory]
    [InlineData("GRANT SELECT, UPDATE ON public.pilot_codes TO agrisync_app;")]
    [InlineData("REVOKE INSERT, DELETE, TRUNCATE ON public.pilot_codes FROM agrisync_app;")]
    [InlineData("DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agrisync_app') THEN GRANT SELECT ON public.t TO agrisync_app; REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.t FROM agrisync_app; END IF; END $$;")]
    [InlineData("ALTER TABLE public.t ADD CONSTRAINT ck CHECK (a > 0);")]
    [InlineData("CREATE INDEX ix ON public.t (a);")]
    [InlineData("UPDATE public.t SET a = 1 WHERE a IS NULL;")]
    [InlineData("INSERT INTO public.t (a) VALUES (1);")]
    [InlineData("ALTER TABLE public.t DROP CONSTRAINT ck_old;")]
    [InlineData("DROP INDEX IF EXISTS public.ix_old;")]
    public void The_scanner_lets_additive_sql_and_privilege_statements_through(string sql)
    {
        MigrationDestructionScanner.FindDestruction([new SqlOperation { Sql = sql }]).Should().BeEmpty();
    }

    [Fact]
    public void The_scanner_lets_additive_operations_through()
    {
        var operations = new MigrationOperation[]
        {
            new CreateTableOperation { Name = "pilot_codes" },
            new AddColumnOperation { Table = "farms", Name = "stated_area_acres", ClrType = typeof(decimal), IsNullable = true },
            new CreateIndexOperation { Name = "ix", Table = "farms", Columns = ["id"] },
        };

        MigrationDestructionScanner.FindDestruction(operations).Should().BeEmpty();
    }

    // ── plumbing ─────────────────────────────────────────────────────────────────────────────────

    private static bool IsLater(DiscoveredMigration migration) =>
        !LastMigrationBeforeThePilot.TryGetValue(migration.Context, out var last)
        || string.CompareOrdinal(migration.Id, last) > 0;

    private static string AllowlistPath() =>
        Path.Combine(TestPathHelper.GetSolutionRoot(), "tests", "AgriSync.ArchitectureTests", AllowlistFileName);

    /// <summary>One id per line; blank lines and lines starting with '#' are comments.</summary>
    private static HashSet<string> ReadAllowlist()
    {
        var path = AllowlistPath();
        if (!File.Exists(path))
        {
            return new HashSet<string>(StringComparer.Ordinal);
        }

        return File.ReadAllLines(path)
            .Select(l => l.Trim())
            .Where(l => l.Length > 0 && !l.StartsWith('#'))
            .ToHashSet(StringComparer.Ordinal);
    }

    private static IEnumerable<DiscoveredMigration> DiscoverMigrations()
    {
        foreach (var dll in Directory.EnumerateFiles(AppContext.BaseDirectory, "*.Infrastructure.dll"))
        {
            Assembly assembly;
            try
            {
                assembly = Assembly.Load(AssemblyName.GetAssemblyName(dll));
            }
            catch (BadImageFormatException)
            {
                continue;
            }

            Type[] types;
            try
            {
                types = assembly.GetTypes();
            }
            catch (ReflectionTypeLoadException ex)
            {
                types = ex.Types.Where(t => t is not null).ToArray()!;
            }

            foreach (var type in types)
            {
                if (type.IsAbstract || !type.IsSubclassOf(typeof(Migration)))
                {
                    continue;
                }

                var id = type.GetCustomAttribute<MigrationAttribute>()?.Id;
                var context = type.GetCustomAttribute<DbContextAttribute>()?.ContextType.Name;
                if (id is null || context is null)
                {
                    continue;
                }

                yield return new DiscoveredMigration(context, id, type);
            }
        }
    }

    private sealed record DiscoveredMigration(string Context, string Id, Type Type)
    {
        /// <summary>The operations <c>Up()</c> records, read the way EF reads them (no database involved).</summary>
        public IReadOnlyList<MigrationOperation> UpOperations()
        {
            var migration = (Migration)Activator.CreateInstance(Type)!;
            migration.ActiveProvider = "Npgsql.EntityFrameworkCore.PostgreSQL";
            return migration.UpOperations;
        }
    }
}

/// <summary>What counts as destroying data in the operations of one migration's <c>Up()</c>.</summary>
internal static partial class MigrationDestructionScanner
{
    // GRANT and REVOKE statements are removed before the text is read: their privilege lists name TRUNCATE and DELETE, which are not actions.
    [GeneratedRegex(@"\b(?:GRANT|REVOKE)\b[^;]*;?", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex PrivilegeStatement();

    [GeneratedRegex(@"\bDELETE\s+FROM\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex DeleteFrom();

    [GeneratedRegex(@"\bTRUNCATE\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex Truncate();

    [GeneratedRegex(@"\bDROP\s+TABLE\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex DropTable();

    [GeneratedRegex(@"\bDROP\s+COLUMN\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex DropColumn();

    public static IReadOnlyList<string> FindDestruction(IEnumerable<MigrationOperation> operations)
    {
        var found = new List<string>();
        foreach (var operation in operations)
        {
            switch (operation)
            {
                case DropTableOperation drop:
                    found.Add($"DropTable({drop.Schema}.{drop.Name})");
                    break;
                case DropColumnOperation drop:
                    found.Add($"DropColumn({drop.Table}.{drop.Name})");
                    break;
                case DeleteDataOperation delete:
                    found.Add($"DeleteData({delete.Table})");
                    break;
                case SqlOperation sql:
                    var text = PrivilegeStatement().Replace(sql.Sql, " ");
                    foreach (var (name, pattern) in new[]
                             {
                                 ("DELETE FROM", DeleteFrom()), ("TRUNCATE", Truncate()), ("DROP TABLE", DropTable()), ("DROP COLUMN", DropColumn()),
                             })
                    {
                        if (pattern.IsMatch(text))
                        {
                            found.Add($"Sql contains {name}: {Abbreviate(sql.Sql)}");
                        }
                    }

                    break;
            }
        }

        return found;
    }

    private static string Abbreviate(string sql)
    {
        var flat = Regex.Replace(sql, @"\s+", " ").Trim();
        return flat.Length <= 120 ? flat : flat[..120] + "...";
    }
}
