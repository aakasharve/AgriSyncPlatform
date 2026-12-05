// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S4 slice 2; founder D-205; CTO ruling 5 Dec)
//
// The same suite, continued: what changes the per-plot rows after the record is saved. Real Postgres as agrisync_app, real host, real push,
// real pull. Each door must leave the rows true for the RECORD'S DATE, move the record's clock only when a row changed, and keep the record.
//   F  a revision reworks each plot's checked lines; a move between two sets of plots keeps rows for the new set only;
//   G  a seat narrowed to chosen plots receives only those plots' entries, its own record included;
//   H  every door that gives a plot a season or changes what a season follows works the season's shared records out again:
//      create_crop_cycle, adopt, a corrected day 0 (migrate), abandon, complete, own-schedule make-main, item save and removal, and the
//      owner's input-use rebuild. None of them gives a work line a verdict: they keep the ones given when the record was saved;
//   I  what a plot followed on a record's day is read from when the farmer DECIDED, not from when it reached the server;
//   J  a day nothing covered is judged as a one-plot save would judge it, and a day 0 a switch only copied is not one said later.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Threading.Tasks;
using FluentAssertions;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Logs;

public sealed partial class DailyLogPlotEntryRealPostgresTests
{
    // ── arrangement ─────────────────────────────────────────────────────────────────────────────────

    private static object Spoken(string itemId, string title) =>
        new { schema = 1, cropActivities = new object[] { new { id = itemId, title } } };

    /// <summary>A record of today over these plots, saved by <paramref name="actor"/> with one work line in its content.</summary>
    private async Task<Guid> SaveOverAsync(string requestId, Guid actor, params Guid[] plots)
    {
        var logId = Guid.NewGuid();
        await PushAppliedAsync(actor, "create_daily_log", requestId, new Dictionary<string, object?>
        {
            ["dailyLogId"] = logId,
            ["farmId"] = FarmA,
            ["scope"] = "MultiPlot",
            ["plotIds"] = plots,
            ["operatorUserId"] = actor,
            ["logDate"] = TodayIst().ToString("yyyy-MM-dd"),
            ["content"] = Spoken("a1", "Paste"),
        });
        return logId;
    }

    private async Task<Dictionary<string, object?>> EntryOfAsync(Guid log, Guid plot) =>
        (await EntriesOfAsync(log)).Single(r => (Guid)r["plot_id"]! == plot);

    private async Task<DateTime> ClockOfAsync(Guid log) =>
        (DateTime)(await SuperRowsAsync("SELECT modified_at_utc FROM ssf.daily_logs WHERE \"Id\" = @log", ("log", log)))
            .Single()["modified_at_utc"]!;

    /// <summary>What a failed write leaves behind: the record is there, its rows are not.</summary>
    private Task ForgetRowsAsync(Guid log) =>
        ExecOnSuperuserAsync("DELETE FROM ssf.daily_log_plot_entries WHERE daily_log_id = @log", ("log", log));

    private static List<Guid> CheckedLines(Dictionary<string, object?> row) =>
        JsonDocument.Parse((string)row["checks"]!).RootElement.EnumerateArray().Select(c => c.GetProperty("taskId").GetGuid()).ToList();

    private async Task<(JsonElement Record, List<JsonElement> Entries)> PulledByAsync(Guid user, Guid log)
    {
        var (_, root) = await PullAsync(user);
        var sent = ArrayOf(root, "dailyLogs").Single(l => l.GetProperty("id").GetGuid() == log);
        var entries = sent.TryGetProperty("plotEntries", out var held) ? held.EnumerateArray().ToList() : [];
        return (sent, entries);
    }

    private static List<Guid> PlotsNamed(IEnumerable<JsonElement> entries) =>
        entries.Select(e => e.GetProperty("plotId").GetGuid()).ToList();

    private static List<Guid> PlotIdsOf(JsonElement record) =>
        record.GetProperty("plotIds").EnumerateArray().Select(p => p.GetGuid()).ToList();

    private Task PaidAsync() => SetStandingAsync(AccountA, Owner, Active, DateTime.UtcNow.AddDays(-100), DateTime.UtcNow.AddDays(200));

    private Task OwnScheduleOnAsync() => ExecOnSuperuserAsync("""
        INSERT INTO ssf.feature_flags (id, flag_name, enabled, cohort_pattern, description, modified_at_utc, modified_by)
        VALUES (gen_random_uuid(), 'schedule_mechanism', TRUE, @cohort, 's4s2 test row', NOW(), 'test')
        ON CONFLICT (flag_name) DO UPDATE SET enabled = TRUE, cohort_pattern = EXCLUDED.cohort_pattern, modified_at_utc = NOW();
        """, ("cohort", FarmA.ToString()));

    private Task SaveOwnWorkAsync(Guid plot, Guid cycle, string key, int fromDay) =>
        PushOkAsync(Owner, "ownschedule.item.save", $"ple-own-save-{Guid.NewGuid():N}", new Dictionary<string, object?>
        {
            ["farmId"] = FarmA,
            ["plotId"] = plot,
            ["cropCycleId"] = cycle,
            ["task"] = new Dictionary<string, object?>
            {
                ["taskKey"] = key,
                ["name"] = "वेली बांधणी " + key,
                ["kind"] = "work",
                ["timing"] = new Dictionary<string, object?> { ["timer"] = "day", ["fromDay"] = fromDay },
                ["basis"] = "experience",
                ["stageIndex"] = 0,
            },
        });

    // ── F  the record changes ───────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task ARevisionOfASharedRecord_ReworksEachPlotsCheckedLines()
    {
        await AssertAppRoleIsNotVacuousAsync();
        var plots = await SeedTwoPlotsAsync();
        var log = await SaveOverAsync("ple-f", Owner, plots.Followed, plots.Bare);
        var first = CheckedLines(await EntryOfAsync(log, plots.Followed)).Should().ContainSingle("else the revision proves nothing").Subject;

        await PushAppliedAsync(Owner, "revise_log_content", "ple-f-revise", new Dictionary<string, object?>
        {
            ["dailyLogId"] = log,
            ["baseVersion"] = 1,
            ["content"] = Spoken("a1", "खुरपणी"),
            ["reason"] = "चुकीचा शब्द",
            ["revisedAtUtc"] = DateTime.UtcNow.ToString("O"),
        });

        var followed = await EntryOfAsync(log, plots.Followed);
        followed["day_of_season"].Should().Be(2);
        followed["stage_name"].Should().Be("Post Pruning");
        var now = CheckedLines(followed).Should().ContainSingle("only the live line is checked").Subject;
        now.Should().NotBe(first, "the revised words are a new line; the old one is history (P3)");
        var bare = await EntryOfAsync(log, plots.Bare);
        bare["day_of_season"].Should().BeNull();
        CheckedLines(bare).Should().Equal(now);

        var (record, entries) = await PulledByAsync(Owner, log);
        record.GetProperty("tasks").EnumerateArray().Select(t => t.GetProperty("id").GetGuid()).Should().Equal(now);
        PlotsNamed(entries).Should().BeEquivalentTo(new[] { plots.Followed, plots.Bare });
        entries.SelectMany(e => e.GetProperty("scheduleChecks").EnumerateArray()).Select(c => c.GetProperty("taskId").GetGuid())
            .Should().OnlyContain(id => id == now);
    }

    [Fact]
    public async Task MovedFromTwoPlotsToTwoOthers_RowsStandForTheNewPlotsOnly()
    {
        await AssertAppRoleIsNotVacuousAsync();
        var plots = await SeedTwoPlotsAsync();
        var (third, thirdCycle) = await SeedSeasonStartingAsync("Grapes", TodayIst().AddDays(-10));
        var log = await SaveOverAsync("ple-f2", Owner, plots.Followed, plots.Bare);
        (await EntriesOfAsync(log)).Should().HaveCount(2);

        await PushAppliedAsync(Owner, "move_daily_log", "ple-f2-move", new Dictionary<string, object?>
        {
            ["dailyLogId"] = log,
            ["baseVersion"] = 1,
            ["revisedAtUtc"] = DateTime.UtcNow.ToString("O"),
            ["newPlotIds"] = new[] { plots.Followed, third },
        });

        (await EntriesOfAsync(log)).Select(r => (Guid)r["plot_id"]!).Should().BeEquivalentTo(new[] { plots.Followed, third });
        (await EntryOfAsync(log, plots.Followed))["day_of_season"].Should().Be(2);
        var added = await EntryOfAsync(log, third);
        added["crop_cycle_id"].Should().Be(thirdCycle);
        added["day_of_season"].Should().BeNull("it follows no schedule (P4)");
        var (record, entries) = await PulledByAsync(Owner, log);
        PlotsNamed(entries).Should().BeEquivalentTo(PlotIdsOf(record)).And.BeEquivalentTo(new[] { plots.Followed, third });
    }

    // ── G  a narrowed seat ──────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task ASeatNarrowedToChosenPlots_ReceivesOnlyThosePlotsEntries_ItsOwnRecordToo()
    {
        await AssertAppRoleIsNotVacuousAsync();
        var plots = await SeedTwoPlotsAsync();
        var his = await SaveOverAsync("ple-g-mukadam", Mukadam, plots.Followed, plots.Bare);
        var owners = await SaveOverAsync("ple-g-owner", Owner, plots.Followed, plots.Bare);

        var (_, before) = await PulledByAsync(Mukadam, his);
        PlotsNamed(before).Should().BeEquivalentTo(new[] { plots.Followed, plots.Bare }, "while he covers every plot (else the narrowing proves nothing)");
        before.Single(e => e.GetProperty("plotId").GetGuid() == plots.Followed).GetProperty("dayOfSeason").GetInt32().Should().Be(2);

        var (status, body) = await SendJsonAsync(
            HttpMethod.Put, $"/shramsafal/farms/{FarmA}/memberships/{Mukadam}/plot-scope", Owner,
            new { plotScope = "ChosenPlots", plotIds = new[] { plots.Bare } });
        status.Should().Be(HttpStatusCode.OK, body);

        var (ownRecord, ownEntries) = await PulledByAsync(Mukadam, his);
        PlotIdsOf(ownRecord).Should().BeEquivalentTo(new[] { plots.Followed, plots.Bare }, "what he himself said stays as he said it");
        PlotsNamed(ownEntries).Should().Equal(new[] { plots.Bare }, "but a plot he no longer covers tells him nothing of its season");

        var (otherRecord, otherEntries) = await PulledByAsync(Mukadam, owners);
        PlotIdsOf(otherRecord).Should().Equal(plots.Bare);
        PlotsNamed(otherEntries).Should().Equal(plots.Bare);

        var (_, ownerSees) = await PulledByAsync(Owner, his);
        PlotsNamed(ownerSees).Should().BeEquivalentTo(new[] { plots.Followed, plots.Bare });
    }

    // ── H  a season or a followed schedule changes ──────────────────────────────────────────────────

    [Fact]
    public async Task ANewCropSeasonOnAPlot_WorksItsSharedRecordsOutAgain()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await PaidAsync();
        var plots = await SeedTwoPlotsAsync();
        var empty = Guid.NewGuid();
        await ExecOnSuperuserAsync("""
            INSERT INTO ssf.plots ("Id", farm_id, name, area_in_acres, created_at_utc, modified_at_utc)
            VALUES (@plot, @farm, 'S4s2 रिकामा प्लॉट', 1.0, NOW(), NOW())
            """, ("plot", empty), ("farm", FarmA));
        var log = await SaveOverAsync("ple-h1", Owner, plots.Followed, empty);
        (await EntryOfAsync(log, empty))["crop_cycle_id"].Should().BeNull("no season yet");
        var clock = await ClockOfAsync(log);

        var cycle = Guid.NewGuid();
        await PushAppliedAsync(Owner, "create_crop_cycle", "ple-h1-season", new Dictionary<string, object?>
        {
            ["cropCycleId"] = cycle,
            ["farmId"] = FarmA,
            ["plotId"] = empty,
            ["cropName"] = "Grapes",
            ["stage"] = "Vegetative",
            ["startDate"] = TodayIst().AddDays(-3).ToString("yyyy-MM-dd"),
        });

        var now = await EntryOfAsync(log, empty);
        now["crop_cycle_id"].Should().Be(cycle);
        now["crop_name"].Should().Be("Grapes");
        now["day_of_season"].Should().BeNull();
        now["checks"].Should().BeNull("a season made later judges nothing");
        (await ClockOfAsync(log)).Should().BeAfter(clock, "so phones read the record again");
    }

    [Fact]
    public async Task AdoptingASchedule_GivesTheEarlierSharedRecordThatPlotsDay()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await PaidAsync();
        var plots = await SeedTwoPlotsAsync();
        var log = await SaveOverAsync("ple-h2", Owner, plots.Followed, plots.Bare);
        var saved = await EntryOfAsync(log, plots.Bare);
        saved["day_of_season"].Should().BeNull();
        var judged = (string)saved["checks"]!;
        judged.Should().Contain("Unscheduled", "nothing was followed there when he saved it");
        var clock = await ClockOfAsync(log);

        await PushAdoptAsync(Owner, plots.Bare, plots.BareCycle, plots.Template, TodayIst().AddDays(-4).ToString("yyyy-MM-dd"));

        var now = await EntryOfAsync(log, plots.Bare);
        now["day_of_season"].Should().Be(4);
        now["day_zero_source"].Should().Be("schedule");
        now["schedule_template_id"].Should().Be(plots.Template);
        now["stage_name"].Should().Be("Post Pruning");
        ((string)now["checks"]!).Should().Be(judged, "adopting afterwards judges nothing again");
        (await ClockOfAsync(log)).Should().BeAfter(clock);
    }

    [Fact]
    public async Task ACorrectedDayZero_ReplacesTheDayOnTheSharedRecord()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await PaidAsync();
        var plots = await SeedTwoPlotsAsync();
        var log = await SaveOverAsync("ple-h3", Owner, plots.Followed, plots.Bare);
        (await EntryOfAsync(log, plots.Followed))["day_of_season"].Should().Be(2);
        var clock = await ClockOfAsync(log);
        var corrected = TodayIst().AddDays(-8);

        await PushOkAsync(Owner, "migrate_schedule", "ple-h3-correct", new Dictionary<string, object?>
        {
            ["farmId"] = FarmA,
            ["plotId"] = plots.Followed,
            ["cropCycleId"] = plots.FollowedCycle,
            ["newScheduleTemplateId"] = plots.Template,
            ["reason"] = "Other",
            ["actorUserId"] = Owner,
            ["referenceDate"] = corrected.ToString("yyyy-MM-dd"),
        });

        var now = await EntryOfAsync(log, plots.Followed);
        now["day_zero_date"].Should().Be(corrected);
        now["day_of_season"].Should().Be(8);
        (await ClockOfAsync(log)).Should().BeAfter(clock);
    }

    [Theory]
    [InlineData("abandon")]
    [InlineData("complete")]
    public async Task LeavingTheSchedule_TakesNothingFromTheSharedRecord_AndAnOwedRowStillReadsTheDay(string door)
    {
        await AssertAppRoleIsNotVacuousAsync();
        await PaidAsync();
        var plots = await SeedTwoPlotsAsync();
        var kept = await SaveSharedAsync($"ple-h4-{door}-kept", plots);
        await AddLineAsync($"ple-h4-{door}-line", kept);
        var owed = await SaveOverAsync($"ple-h4-{door}-owed", Owner, plots.Followed, plots.Bare);
        await ForgetRowsAsync(owed);
        var before = (string)(await EntryOfAsync(kept, plots.Followed))["checks"]!;
        before.Should().Contain("OnTime");
        var clock = await ClockOfAsync(kept);

        if (door == "abandon")
        {
            await PushOkAsync(Owner, "abandon_schedule", "ple-h4-abandon", new Dictionary<string, object?>
            {
                ["farmId"] = FarmA,
                ["plotId"] = plots.Followed,
                ["cropCycleId"] = plots.FollowedCycle,
                ["actorUserId"] = Owner,
            });
        }
        else
        {
            var (status, body) = await SendJsonAsync(
                HttpMethod.Post, $"/shramsafal/plots/{plots.Followed}/cycles/{plots.FollowedCycle}/schedule/complete", Owner,
                new { farmId = FarmA });
            status.Should().Be(HttpStatusCode.OK, body);
        }

        var row = await EntryOfAsync(kept, plots.Followed);
        row["day_of_season"].Should().Be(2, "the record's day was inside the schedule");
        row["stage_name"].Should().Be("Post Pruning");
        ((string)row["checks"]!).Should().Be(before, "the verdict stands as it was judged");
        (await ClockOfAsync(kept)).Should().Be(clock, "no row of it changed");

        var written = await EntryOfAsync(owed, plots.Followed);
        written["day_of_season"].Should().Be(2, "the door worked the plot's records out again, for their own date");
        written["stage_name"].Should().Be("Post Pruning");
        written["checks"].Should().BeNull("nobody judged this record: a door never gives a verdict, so it is unknown");

        var (_, entries) = await PulledByAsync(Owner, kept);
        var sent = entries.Single(e => e.GetProperty("plotId").GetGuid() == plots.Followed);
        sent.GetProperty("dayOfSeason").GetInt32().Should().Be(2);
        sent.GetProperty("scheduleChecks").EnumerateArray().Single().GetProperty("outcome").GetString().Should().Be("OnTime");
    }

    [Fact]
    public async Task MakingHisOwnScheduleMain_AndALaterWorkOfIt_WorkTheSharedRecordOutAgain()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await PaidAsync();
        await OwnScheduleOnAsync();
        var plots = await SeedTwoPlotsAsync();
        var (own, ownCycle) = await SeedSeasonStartingAsync("grape", TodayIst().AddDays(-5));
        var log = await SaveOverAsync("ple-h6", Owner, plots.Followed, own);
        (await EntryOfAsync(log, own))["day_of_season"].Should().BeNull();
        await SaveOwnWorkAsync(own, ownCycle, "tie", 3);
        var clock = await ClockOfAsync(log);

        await PushOkAsync(Owner, "ownschedule.make_main", "ple-h6-main", new Dictionary<string, object?>
        {
            ["farmId"] = FarmA,
            ["plotId"] = own,
            ["cropCycleId"] = ownCycle,
            ["name"] = "माझे वेळापत्रक",
            ["stageLine"] = new[]
            {
                new Dictionary<string, object?> { ["name"] = "आधी", ["startDay"] = 0, ["endDay"] = 12 },
                new Dictionary<string, object?> { ["name"] = "वाढ", ["startDay"] = 13, ["endDay"] = 40 },
            },
        });

        var made = await EntryOfAsync(log, own);
        ((string)made["checks"]!).Should().Contain("Unscheduled", "judged when he saved it, with nothing followed there");
        made["day_of_season"].Should().Be(5);
        made["day_zero_source"].Should().Be("crop-cycle-start", "his own schedule states no date of its own");
        made["stage_name"].Should().Be("आधी");
        var version = made["schedule_template_id"].Should().NotBeNull().And.Subject;
        var afterMain = await ClockOfAsync(log);
        afterMain.Should().BeAfter(clock);

        await SaveOwnWorkAsync(own, ownCycle, "thin", 4);

        var second = (await EntryOfAsync(log, own))["schedule_template_id"];
        second.Should().NotBe(version, "his place moved to the new version");
        var afterSave = await ClockOfAsync(log);
        afterSave.Should().BeAfter(afterMain);

        await PushOkAsync(Owner, "ownschedule.item.remove", "ple-h6-remove", new Dictionary<string, object?>
        {
            ["farmId"] = FarmA,
            ["plotId"] = own,
            ["cropCycleId"] = ownCycle,
            ["taskKey"] = "thin",
        });

        (await EntryOfAsync(log, own))["schedule_template_id"].Should().NotBe(second, "taking a work out moved his place again");
        (await ClockOfAsync(log)).Should().BeAfter(afterSave);
        (await EntryOfAsync(log, plots.Followed))["day_of_season"].Should().Be(2, "the other plot is as it was");
    }

    [Fact]
    public async Task TheOwnersInputUseRebuild_WritesTheRowsAFailedWriteLeftOwed_AndASecondRunMovesNothing()
    {
        await AssertAppRoleIsNotVacuousAsync();
        var plots = await SeedTwoPlotsAsync();
        var log = await SaveOverAsync("ple-h7", Owner, plots.Followed, plots.Bare);
        await ForgetRowsAsync(log);
        var clock = await ClockOfAsync(log);

        var (status, body) = await SendJsonAsync(HttpMethod.Post, $"/shramsafal/farms/{FarmA}/input-use/rebuild", Owner, null);
        status.Should().Be(HttpStatusCode.OK, body);

        JsonDocument.Parse(body).RootElement.GetProperty("plotContextNotWritten").GetInt32().Should().Be(0);
        (await EntriesOfAsync(log)).Should().HaveCount(2);
        var rebuilt = await EntryOfAsync(log, plots.Followed);
        rebuilt["day_of_season"].Should().Be(2);
        rebuilt["checks"].Should().BeNull("the rebuild gives no verdict");
        var written = await ClockOfAsync(log);
        written.Should().BeAfter(clock);

        (await SendJsonAsync(HttpMethod.Post, $"/shramsafal/farms/{FarmA}/input-use/rebuild", Owner, null)).Status.Should().Be(HttpStatusCode.OK);
        (await ClockOfAsync(log)).Should().Be(written, "rows already saying the truth are left alone");
    }

    // ── I  the farmer's own time of a choice ────────────────────────────────────────────────────────

    [Fact]
    public async Task AScheduleDecidedBeforeTheRecordsDay_CoversIt_ThoughItReachedTheServerLater()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await PaidAsync();
        var plots = await SeedTwoPlotsAsync();
        var log = Guid.NewGuid();
        await PushAppliedAsync(Owner, "create_daily_log", "ple-i", new Dictionary<string, object?>
        {
            ["dailyLogId"] = log,
            ["farmId"] = FarmA,
            ["scope"] = "MultiPlot",
            ["plotIds"] = new[] { plots.Followed, plots.Bare },
            ["operatorUserId"] = Owner,
            ["logDate"] = TodayIst().AddDays(-1).ToString("yyyy-MM-dd"),
            ["content"] = Spoken("a1", "Paste"),
        });
        (await EntryOfAsync(log, plots.Bare))["schedule_template_id"].Should().BeNull("nothing followed there yet");
        var decided = DateTime.UtcNow.AddDays(-3);

        var subscription = Guid.NewGuid();
        await PushOkAsync(Owner, "adopt_schedule", "ple-i-adopt", new Dictionary<string, object?>
        {
            ["farmId"] = FarmA,
            ["plotId"] = plots.Bare,
            ["cropCycleId"] = plots.BareCycle,
            ["scheduleTemplateId"] = plots.Template,
            ["subscriptionId"] = subscription,
            ["actorUserId"] = Owner,
            ["referenceDate"] = TodayIst().AddDays(-4).ToString("yyyy-MM-dd"),
            ["decidedAtUtc"] = decided.ToString("O"),
        });

        var stored = (await SuperRowsAsync(
            "SELECT adopted_at_utc, adoption_decided_at_utc FROM ssf.schedule_subscriptions WHERE id = @id", ("id", subscription))).Single();
        ((DateTime)stored["adoption_decided_at_utc"]!).Should().BeCloseTo(decided, TimeSpan.FromSeconds(1));
        ((DateTime)stored["adopted_at_utc"]!).Should().BeAfter(decided.AddDays(2), "the server's own time stays its own");
        var now = await EntryOfAsync(log, plots.Bare);
        now["schedule_template_id"].Should().Be(plots.Template);
        now["day_of_season"].Should().Be(3);
        now["day_zero_source"].Should().Be("schedule");
        now["stage_name"].Should().Be("Post Pruning");
    }

    [Fact]
    public async Task ADayZeroStatedAfterTheRecordsDay_GivesTheDayAlone_AndSaysSo()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await PaidAsync();
        var plots = await SeedTwoPlotsAsync();
        var log = Guid.NewGuid();
        await PushAppliedAsync(Owner, "create_daily_log", "ple-i2", new Dictionary<string, object?>
        {
            ["dailyLogId"] = log,
            ["farmId"] = FarmA,
            ["scope"] = "MultiPlot",
            ["plotIds"] = new[] { plots.Followed, plots.Bare },
            ["operatorUserId"] = Owner,
            ["logDate"] = TodayIst().AddDays(-1).ToString("yyyy-MM-dd"),
            ["content"] = Spoken("a1", "Paste"),
        });

        await PushAdoptAsync(Owner, plots.Bare, plots.BareCycle, plots.Template, TodayIst().AddDays(-4).ToString("yyyy-MM-dd"));

        var now = await EntryOfAsync(log, plots.Bare);
        now["day_of_season"].Should().Be(3);
        now["day_zero_source"].Should().Be("stated-later", "the database accepts the value");
        now["schedule_template_id"].Should().BeNull("that schedule did not cover the record's day");
        now["stage_name"].Should().BeNull();
    }

    // ── J  which day 0, and which judge (CTO ruling 5 Dec) ──────────────────────────────────────────

    private async Task<Guid> SaveYesterdayAsync(string requestId, params Guid[] plots)
    {
        var log = Guid.NewGuid();
        await PushAppliedAsync(Owner, "create_daily_log", requestId, new Dictionary<string, object?>
        {
            ["dailyLogId"] = log,
            ["farmId"] = FarmA,
            ["scope"] = "MultiPlot",
            ["plotIds"] = plots,
            ["operatorUserId"] = Owner,
            ["logDate"] = TodayIst().AddDays(-1).ToString("yyyy-MM-dd"),
            ["content"] = Spoken("a1", "Paste"),
        });
        return log;
    }

    [Fact]
    public async Task WithNothingFollowedOnTheRecordsDay_APersonsSaveIsJudgedAgainstWhatThePlotFollowsNow()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await PaidAsync();
        var plots = await SeedTwoPlotsAsync();
        var subscription = await PushAdoptAsync(Owner, plots.Bare, plots.BareCycle, plots.Template, TodayIst().AddDays(-3).ToString("yyyy-MM-dd"));
        var log = await SaveYesterdayAsync("ple-j1", plots.Followed, plots.Bare);
        var line = await AddLineAsync("ple-j1-line", log);

        var bare = await EntryOfAsync(log, plots.Bare);
        bare["schedule_template_id"].Should().BeNull("nothing was followed there on the record's day");
        bare["stage_name"].Should().BeNull();
        bare["day_of_season"].Should().Be(2);
        bare["day_zero_source"].Should().Be("stated-later");
        var check = JsonDocument.Parse((string)bare["checks"]!).RootElement.EnumerateArray()
            .Single(c => c.GetProperty("taskId").GetGuid() == line);
        check.GetProperty("outcome").GetString().Should().Be("OnTime", "as saving it for that plot alone would judge it today");
        check.GetProperty("scheduleSubscriptionId").GetGuid().Should().Be(subscription);
    }

    [Fact]
    public async Task ASwitchThatNamesNoDayZero_CopiesIt_AndTheEarlierRecordIsNotToldItWasSaidLater()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await PaidAsync();
        var plots = await SeedTwoPlotsAsync();
        var log = await SaveYesterdayAsync("ple-j2", plots.Followed, plots.Bare);
        await ForgetRowsAsync(log); // so what is read below is what the switch wrote
        var next = await CheckedInstitutionAsync("Grapes - Second University Schedule");

        await PushOkAsync(Owner, "migrate_schedule", "ple-j2-switch", new Dictionary<string, object?>
        {
            ["farmId"] = FarmA,
            ["plotId"] = plots.Followed,
            ["cropCycleId"] = plots.FollowedCycle,
            ["newScheduleTemplateId"] = next.Id,
            ["reason"] = "Other",
            ["actorUserId"] = Owner,
        });

        var held = (await SuperRowsAsync(
            "SELECT day_zero_is_statement, reference_date FROM ssf.schedule_subscriptions WHERE plot_id = @plot AND state = 0",
            ("plot", plots.Followed))).Single();
        held["day_zero_is_statement"].Should().Be(false, "the switch copied it");
        held["reference_date"].Should().Be(plots.DayZero);
        var row = await EntryOfAsync(log, plots.Followed);
        row["schedule_template_id"].Should().Be(plots.Template, "the one followed on that day");
        row["day_zero_date"].Should().Be(plots.DayZero);
        row["day_of_season"].Should().Be(1);
        row["day_zero_source"].Should().Be("schedule", "nothing was said after the record's day");
    }
}
