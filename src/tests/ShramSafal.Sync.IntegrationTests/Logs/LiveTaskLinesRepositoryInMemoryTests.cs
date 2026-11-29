// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (lane L2 BIND round 2, review-round1 B1)
using System;
using System.Linq;
using System.Threading.Tasks;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;
using ShramSafal.Infrastructure.Persistence;
using ShramSafal.Infrastructure.Persistence.Repositories;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Logs;

/// <summary>
/// ONE "live task lines" rule, applied by the REAL <see cref="ShramSafalRepository"/> for every reader, run over EF Core's
/// in-memory provider (no database of any kind is opened; the pattern of <c>InputIdentityAssertionRepositoryInMemoryTests</c>).
///
/// <para>The record under test said सल्फर, and a correction restated the same item as मॅन्कोझेब. It stores THREE lines: the
/// first line ("Spray सल्फर", now superseded), the restated line ("Spray मॅन्कोझेब") and a line no content version ever stood for
/// ("Workers: 6", an older phone's own). Every reader must see exactly TWO of them, and never the सल्फर one.</para>
///
/// <para>Reader by reader (review B1's list), each through the repository member it really uses:</para>
/// <list type="bullet">
/// <item>pull DTO, the answers of create / revise / move, an older phone's rebuild, money words (<c>MoneyMention.InRecord</c>
/// reads the DTO): <c>GetDailyLogsChangedSinceAsync</c>, <c>GetDailyLogByIdAsync</c>, <c>GetDailyLogForChangeAsync</c>,
/// <c>GetDailyLogByIdempotencyKeyAsync</c>, then <c>ToDto()</c>;</item>
/// <item>the day score: <c>GetDailyLogsForFarmDateAsync</c>, then <c>DailyLog.LiveTasks</c>;</item>
/// <item>compare (its lines and its whole records): <c>GetExecutedTasksByCropCycleIdAsync</c>,
/// <c>GetDailyLogsWithTasksForFarmByIdsAsync</c>;</item>
/// <item>the schedule's done-lines, the attention board, compliance's health and planned-vs-done:
/// <c>GetExecutedTasksByCropCycleIdAsync</c>;</item>
/// <item>compliance's last-week lines: <c>GetLogTasksForFarmSinceAsync</c>;</item>
/// <item>practice reason and job-card completion: <c>GetDailyLogByIdAsync</c>, then <c>DailyLog.LiveTasks</c> (the job-card
/// handler itself is proven in <c>CompleteJobCardHandlerTests</c>).</item>
/// </list>
/// What this provider cannot show (row security, the SQL Npgsql writes) needs the real-Postgres suites.
/// </summary>
public sealed class LiveTaskLinesRepositoryInMemoryTests
{
    private static readonly DateTime Now = new(2026, 11, 29, 6, 30, 0, DateTimeKind.Utc);
    private static readonly DateOnly WorkDay = new(2026, 11, 29);
    private static readonly FarmId Farm = new(Guid.Parse("b2000000-0000-4000-8000-0000000000a1"));
    private static readonly Guid Plot = Guid.Parse("b2000000-0000-4000-8000-0000000000a2");
    private static readonly Guid Cycle = Guid.Parse("b2000000-0000-4000-8000-0000000000a3");
    private static readonly UserId Maker = new(Guid.Parse("b2000000-0000-4000-8000-000000000001"));
    private static readonly Guid Revised = Guid.Parse("b2000000-0000-4000-8000-0000000000b1");
    private static readonly Guid Untouched = Guid.Parse("b2000000-0000-4000-8000-0000000000b2");

    private const string VersionOne = """{"schema":1,"inputs":[{"id":"in-1","productName":"सल्फर"}]}""";
    private const string VersionTwo = """{"schema":1,"inputs":[{"id":"in-1","productName":"मॅन्कोझेब"}]}""";
    private static readonly string[] LiveOfRevised = ["Spray मॅन्कोझेब", "Workers: 6"];

    [Fact]
    public async Task Every_method_that_returns_a_record_with_its_lines_states_its_live_lines()
    {
        await using var db = await SeededAsync();
        var repo = new ShramSafalRepository(db);

        var byId = (await repo.GetDailyLogByIdAsync(Revised))!;
        byId.Tasks.Should().HaveCount(3, "no line is ever deleted (P3)");
        Live(byId).Should().BeEquivalentTo(LiveOfRevised);
        byId.IsTaskSuperseded(LogTaskProjection.TaskIdFor(Revised, "inputs", "in-1")).Should().BeTrue();
        // What goes down to a phone is mapped from LiveTasks (DtoMappingExtensions is internal; its mapping is proven in
        // BindLedgerToSavedContentTests, which asserts the revise answer and ToDto carry one line).
        byId.LiveTasks.Should().HaveCount(2);

        Live((await repo.GetDailyLogForChangeAsync(Revised))!).Should().BeEquivalentTo(LiveOfRevised);
        Live((await repo.GetDailyLogByIdempotencyKeyAsync("key-revised"))!).Should().BeEquivalentTo(LiveOfRevised);

        var day = await repo.GetDailyLogsForFarmDateAsync((Guid)Farm, WorkDay);
        day.Should().HaveCount(2);
        Live(day.Single(l => l.Id == Revised)).Should().BeEquivalentTo(LiveOfRevised);
        Live(day.Single(l => l.Id == Untouched)).Should().Equal("Irrigation");

        var pulled = await repo.GetDailyLogsChangedSinceAsync([(Guid)Farm], DateTime.UnixEpoch);
        pulled.Single(l => l.Id == Revised).LiveTasks.Should().HaveCount(2);
        pulled.Single(l => l.Id == Untouched).LiveTasks.Should().HaveCount(1);
        (await repo.GetDailyLogsChangedSinceAsync(DateTime.UnixEpoch))
            .Single(l => l.Id == Revised).LiveTasks.Select(t => t.ActivityType).Should().BeEquivalentTo(LiveOfRevised);

        var whole = await repo.GetDailyLogsWithTasksForFarmByIdsAsync(Farm, [Revised, Untouched]);
        Live(whole.Single(l => l.Id == Revised)).Should().BeEquivalentTo(LiveOfRevised);
    }

    [Fact]
    public async Task The_two_methods_that_return_bare_lines_return_live_lines_only()
    {
        await using var db = await SeededAsync();
        var repo = new ShramSafalRepository(db);

        // compare, the schedule's done-lines, the attention board, compliance's health, planned-vs-done
        var executed = await repo.GetExecutedTasksByCropCycleIdAsync(Cycle);
        executed.Select(t => t.ActivityType).Should().BeEquivalentTo("Spray मॅन्कोझेब", "Workers: 6", "Irrigation");
        executed.Should().HaveCount(3, "four lines are stored for the season; the superseded spray is not work the record states");

        // compliance's last-week lines
        var sinceLastWeek = await repo.GetLogTasksForFarmSinceAsync(Farm, WorkDay.AddDays(-7));
        sinceLastWeek.Select(t => t.ActivityType).Should().BeEquivalentTo("Spray मॅन्कोझेब", "Workers: 6", "Irrigation");
        sinceLastWeek.Count(t => t.ActivityType.StartsWith("Spray", StringComparison.Ordinal)).Should().Be(1, "one spray, not two");
    }

    [Fact]
    public async Task A_record_restated_back_to_its_first_words_has_its_first_line_live_again()
    {
        await using var db = await SeededAsync();
        var log = await db.DailyLogs.SingleAsync(l => l.Id == Revised);
        log.NoteContentChanged();
        db.Add(DailyLogContent.Create(Guid.NewGuid(), log, 1, VersionOne, DailyLogContent.OriginRevision, 2, Maker, Now, "req-3", "1.0.18"));
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        var read = (await new ShramSafalRepository(db).GetDailyLogByIdAsync(Revised))!;

        Live(read).Should().BeEquivalentTo("Spray सल्फर", "Workers: 6");
    }

    [Fact]
    public async Task A_content_row_stored_under_another_farm_never_decides_which_lines_are_live()
    {
        // E4: only a row whose farm is its record's own farm counts. Without the foreign v2, the record has one version: no line is superseded.
        await using var db = NewInMemoryDb();
        var log = DailyLog.Create(Revised, Farm, Plot, Cycle, Maker, WorkDay, null, null, Now);
        log.AddTask(LogTaskProjection.TaskIdFor(Revised, "inputs", "in-1"), "Spray सल्फर", null, Now);
        var first = DailyLogContent.Create(Guid.NewGuid(), log, 1, VersionOne, DailyLogContent.OriginCreate, null, Maker, Now, "req-1", "1.0.18");
        log.NoteContentChanged();
        var foreignLog = DailyLog.Create(Guid.NewGuid(), new FarmId(Guid.NewGuid()), Guid.NewGuid(), Guid.NewGuid(), Maker, WorkDay, null, null, Now);
        foreignLog.NoteContentChanged();
        var foreign = DailyLogContent.Create(Guid.NewGuid(), foreignLog, 1, """{"schema":1}""", DailyLogContent.OriginRevision, 1, Maker, Now, "req-x", "1.0.18");
        db.Entry(foreign).Property(nameof(DailyLogContent.DailyLogId)).CurrentValue = Revised;
        db.AddRange(log, first, foreign);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        var read = (await new ShramSafalRepository(db).GetDailyLogByIdAsync(Revised))!;

        Live(read).Should().Equal("Spray सल्फर");
    }

    // ── helpers ──────────────────────────────────────────────────────────────────────────────────────

    private static string[] Live(DailyLog log) => log.LiveTasks.Select(t => t.ActivityType).ToArray();

    private static ShramSafalDbContext NewInMemoryDb() =>
        new(new DbContextOptionsBuilder<ShramSafalDbContext>()
            .UseInMemoryDatabase($"live-task-lines-{Guid.NewGuid()}")
            .Options);

    private static async Task<ShramSafalDbContext> SeededAsync()
    {
        var db = NewInMemoryDb();

        // The revised record: version 1 said सल्फर (its first line), version 2 restates the same item as मॅन्कोझेब (its restated
        // line), and an older phone's own line no content version ever stood for.
        var revised = DailyLog.Create(Revised, Farm, Plot, Cycle, Maker, WorkDay, "key-revised", null, Now);
        revised.AddTask(LogTaskProjection.TaskIdFor(Revised, "inputs", "in-1"), "Spray सल्फर", null, Now);
        revised.AddTask(Guid.NewGuid(), "Workers: 6", null, Now);
        var one = DailyLogContent.Create(Guid.NewGuid(), revised, 1, VersionOne, DailyLogContent.OriginCreate, null, Maker, Now, "req-1", "1.0.18");
        revised.NoteContentChanged();
        revised.AddTask(
            LogTaskProjection.RestatedTaskIdFor(Revised, "inputs", "in-1", "Spray मॅन्कोझेब", null), "Spray मॅन्कोझेब", null, Now.AddHours(1));
        var two = DailyLogContent.Create(Guid.NewGuid(), revised, 1, VersionTwo, DailyLogContent.OriginRevision, 1, Maker, Now.AddHours(1), "req-2", "1.0.18");

        // A record that was never revised: nothing of it is superseded, and it costs no extra read.
        var untouched = DailyLog.Create(Untouched, Farm, Plot, Cycle, Maker, WorkDay, "key-untouched", null, Now);
        untouched.AddTask(LogTaskProjection.TaskIdFor(Untouched, "irrigation", "w-1"), "Irrigation", null, Now);
        var only = DailyLogContent.Create(
            Guid.NewGuid(), untouched, 1, """{"schema":1,"irrigation":[{"id":"w-1"}]}""", DailyLogContent.OriginCreate, null, Maker, Now, "req-u", "1.0.18");

        db.AddRange(revised, one, two, untouched, only);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        return db;
    }
}
