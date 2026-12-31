// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T20)
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Metadata;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Infrastructure.Persistence;
using User.Infrastructure.Persistence;
using Xunit;

namespace AgriSync.ArchitectureTests;

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2 T20). Every part of the app a research event can name has the saved rows that
/// prove a use, or a "not measured yet" reason; "no part" has none. Each named table and column is looked up in the EF model the
/// server runs with (the ShramSafal and User contexts, built without a database), never in a list copied into this test, and the
/// migration each column names is a migration file of that context that names the table and the column.
/// </summary>
public sealed class PilotPartSourcesTests
{
    [Fact]
    public void Every_part_has_a_source_or_a_reason()
    {
        var parts = Enum.GetValues<PilotAppPart>().Where(p => p != PilotAppPart.None).ToList();
        PilotPartSources.All.Select(s => s.Part).Should().BeEquivalentTo(parts, "every part but 'none' is listed");
        PilotPartSources.All.Select(s => s.Part).Should().OnlyHaveUniqueItems();

        foreach (var sourcing in PilotPartSources.All)
        {
            (sourcing.Sources.Count > 0 || !string.IsNullOrWhiteSpace(sourcing.NotMeasuredReason))
                .Should().BeTrue($"{sourcing.Part} has the rows that prove a use, or says why it is not measured yet");
            if (sourcing.NotMeasuredReason is { } reason)
            {
                reason.Should().MatchRegex("^[a-z][a-z_]*$", $"{sourcing.Part}: a reason is a stable code");
            }

            foreach (var source in sourcing.Sources)
            {
                source.Table.Should().MatchRegex(@"^(ssf|public)\.[a-z_]+$", $"{sourcing.Part}: schema and table");
                source.Columns.Should().NotBeEmpty($"{sourcing.Part}: {source.Table} names the columns its rule reads");
                source.Proves.Should().NotBeNullOrWhiteSpace($"{sourcing.Part}: {source.Table} says what a row proves");
            }

            PilotPartSources.For(sourcing.Part).Should().BeSameAs(sourcing);
        }
    }

    [Fact]
    public void Worker_parts_fit_only_farms_with_workers()
    {
        PilotAppPart[] workerParts = [PilotAppPart.Attendance, PilotAppPart.LabourPayment, PilotAppPart.WorkerInvite];
        PilotPartSources.All.Where(s => s.NeedsWorkers).Select(s => s.Part).Should().BeEquivalentTo(workerParts,
            "attendance, labour payment and worker invite are the parts that need workers (plan v2 §5)");

        foreach (var part in Enum.GetValues<PilotAppPart>())
        {
            var (none, one, many) = (PilotPartSources.FitsFarm(part, 0), PilotPartSources.FitsFarm(part, 1), PilotPartSources.FitsFarm(part, 12));
            if (part == PilotAppPart.None)
            {
                (none, one, many).Should().Be((false, false, false), "'no part' fits no farm");
            }
            else if (workerParts.Contains(part))
            {
                (none, one, many).Should().Be((false, true, true), $"{part} fits only farms with at least one worker");
            }
            else
            {
                (none, one, many).Should().Be((true, true, true), $"{part} fits every pilot farm");
            }
        }

        FluentActions.Invoking(() => PilotPartSources.FitsFarm(PilotAppPart.Attendance, -1))
            .Should().Throw<ArgumentOutOfRangeException>("a farm never has fewer than no workers");
    }

    [Fact]
    public void None_part_has_no_source()
    {
        PilotPartSources.For(PilotAppPart.None).Should().BeNull("an event about no part of the app proves no use of one");
        PilotPartSources.All.Should().NotContain(s => s.Part == PilotAppPart.None);
    }

    [Fact]
    public void Every_named_source_exists_in_the_model()
    {
        var checkedColumns = 0;
        foreach (var source in PilotPartSources.All.SelectMany(s => s.Sources))
        {
            var (schema, table) = Split(source.Table);
            var (model, migrations) = schema == "public" ? (UserModel.Value, UserMigrations) : (ShramSafalModel.Value, ShramSafalMigrations);

            var columns = ColumnsOf(model, schema, table);
            columns.Should().NotBeEmpty($"{source.Table} is a table of the EF model");

            foreach (var column in source.Columns)
            {
                columns.Should().Contain(column.Name, $"{source.Table}.{column.Name} is a column of the EF model");

                var file = Path.Combine(migrations, column.Migration + ".cs");
                File.Exists(file).Should().BeTrue($"{source.Table}.{column.Name}: the migration {column.Migration} exists");
                var text = File.ReadAllText(file);
                text.Should().Contain(table, $"{column.Migration} names the table {table}");
                text.Should().MatchRegex($@"\b{column.Name}\b", $"{column.Migration} names the column {column.Name}");
                checkedColumns++;
            }
        }

        checkedColumns.Should().BeGreaterThan(20, "the sources were checked, not skipped");
    }

    private static readonly Lazy<IModel> ShramSafalModel = new(() =>
    {
        // Never connected to: only the model is built.
        using var db = new ShramSafalDbContext(
            new DbContextOptionsBuilder<ShramSafalDbContext>().UseNpgsql("Host=localhost;Database=never_opened").Options);
        return db.GetService<IDesignTimeModel>().Model;
    });

    private static readonly Lazy<IModel> UserModel = new(() =>
    {
        using var db = new UserDbContext(
            new DbContextOptionsBuilder<UserDbContext>().UseNpgsql("Host=localhost;Database=never_opened").Options);
        return db.GetService<IDesignTimeModel>().Model;
    });

    private static string ShramSafalMigrations =>
        Path.Combine(TestPathHelper.GetAppsRoot(), "ShramSafal", "ShramSafal.Infrastructure", "Persistence", "Migrations");

    private static string UserMigrations =>
        Path.Combine(TestPathHelper.GetAppsRoot(), "User", "User.Infrastructure", "Persistence", "Migrations");

    private static (string Schema, string Table) Split(string qualified)
    {
        var dot = qualified.IndexOf('.');
        return (qualified[..dot], qualified[(dot + 1)..]);
    }

    /// <summary>Every column the model maps onto the table, its owned parts (such as provenance) included.</summary>
    private static HashSet<string> ColumnsOf(IModel model, string schema, string table)
    {
        var store = StoreObjectIdentifier.Table(table, schema);
        return model.GetEntityTypes()
            .Where(e => e.GetTableName() == table && (e.GetSchema() ?? "public") == schema)
            .SelectMany(e => e.GetProperties())
            .Select(p => p.GetColumnName(store))
            .OfType<string>()
            .ToHashSet(StringComparer.Ordinal);
    }
}
