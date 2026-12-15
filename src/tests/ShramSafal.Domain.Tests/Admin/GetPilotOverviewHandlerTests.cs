// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T10)
//
// The Pilot Overview through its handler, every reader a fake. Two pilot farms: A started Tuesday 2026-12-01 (eligible for last
// week, 16 days in), B started Thursday 2026-12-10 (inside last week: shown apart, never averaged in). Counted Thursday
// 2026-12-17 12:00 India time; last week is Monday 2026-12-07 to Sunday 2026-12-13. Made-up GUIDs, phones and words only.

using System.Data.Common;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

public sealed class GetPilotOverviewHandlerTests
{
    private static readonly Guid A = G("f00a");
    private static readonly Guid B = G("f00b");
    private static readonly Guid OwnerA = G("0a01");
    private static readonly Guid OwnerB = G("0b01");
    private static readonly Guid TestAccount = G("7e57");
    private static readonly Guid Staff = G("5a01");
    private static readonly Guid Admin = G("ad01");
    private static readonly DateOnly StartA = new(2026, 12, 1);
    private static readonly DateOnly StartB = new(2026, 12, 10);
    private static readonly DateTime Now = Ist(new DateOnly(2026, 12, 17), 12);
    private static readonly Guid VoiceA = G("a1a1");
    private static readonly Guid VoiceB = G("b1b1");
    private static readonly Guid TueA = G("1002");

    // ── the review focus and the four named tests ───────────────────────────

    [Fact]
    public async Task A_missing_reason_never_prints_zero()
    {
        // The analytics connection has no grant on public.otp_challenges: the alert rows cannot be read at all.
        var world = new World { AlertRowsFail = true };
        var page = await world.RunAsync();

        foreach (var key in new[] { PilotAlerts.DoubleMoneyKey, PilotAlerts.SignInFailedKey, PilotAlerts.CrashKey, PilotAlerts.SlowVoiceKey })
        {
            var alert = AlertOf(page, key);
            alert.Count.Should().BeNull($"{key} could not be read");
            alert.On.Should().BeNull();
            alert.NotMeasuredReason.Should().Be(PilotOverview.AlertRowsNotReadable);
        }

        Line(Tile(page, 9), "usualWaitSeconds").Should().Be(PilotLine.NotMeasured("usualWaitSeconds", PilotOverview.AlertRowsNotReadable));
        Tile(page, 1).Count.Should().Be(2, "the rest of the page is still counted");
        page.Main.Strict.Should().NotBeNull();

        // Every box of the page: a count or a reason, never neither.
        EveryBoxHasACountOrAReason(page);

        // The pilot farms themselves cannot be read: no box prints a number, and none is a zero.
        var blind = await new World { PilotRowsFail = true }.RunAsync();
        EveryBoxHasACountOrAReason(blind);
        blind.Main.Strict.Should().BeNull();
        blind.Main.NotMeasuredReason.Should().Be(PilotOverview.PilotRowsNotReadable);
        blind.Tiles.Should().OnlyContain(t => t.Count == null && t.NotMeasuredReason != null);
        blind.Today.Counts.Should().OnlyContain(c => c.Count == null && c.NotMeasuredReason == PilotOverview.PilotRowsNotReadable);
        blind.AlertRows.SelectMany(r => r.Alerts).Should().OnlyContain(a => a.Count == null);
    }

    [Fact]
    public async Task Every_failed_read_names_its_own_part()
    {
        var page = await new World { WorkFails = true, EventsFail = true, ActionsFail = true, StoreFails = true }.RunAsync();

        EveryBoxHasACountOrAReason(page);
        page.Main.NotMeasuredReason.Should().Be(PilotOverview.WorkRowsNotReadable);
        Tile(page, 2).NotMeasuredReason.Should().Be(PilotOverview.WorkRowsNotReadable);
        Tile(page, 7).NotMeasuredReason.Should().Be(PilotOverview.ResearchEventsNotReadable);
        page.Today.NotMeasuredReason.Should().Be(PilotOverview.ActionsNotReadable);
        AlertOf(page, PilotAlerts.EventsNotRecordedKey).NotMeasuredReason.Should().Be(
            PilotOverview.EventStoreNotReadable, "an unread catalogue is not \"events are not recorded\"");
        AlertOf(page, PilotAlerts.CrashKey).NotMeasuredReason.Should().Be(PilotOverview.EventStoreNotReadable);
        AlertOf(page, PilotAlerts.NoFirstRecordKey).NotMeasuredReason.Should().Be(PilotOverview.WorkRowsNotReadable);
        AlertOf(page, PilotAlerts.NeededHelpKey).NotMeasuredReason.Should().Be(PilotOverview.ResearchEventsNotReadable);
    }

    [Fact]
    public async Task A_failure_that_is_not_the_databases_is_not_hidden()
    {
        var world = new World { WorkThrows = new InvalidOperationException("a fault in the code") };

        var act = () => world.RunAsync();

        await act.Should().ThrowAsync<InvalidOperationException>();
    }

    [Fact]
    public async Task Tiles_8_11_show_reasons_never_numbers()
    {
        var page = await new World().RunAsync();

        Tile(page, 8).Should().BeEquivalentTo(new { Count = (int?)null, Of = (int?)null, NotMeasuredReason = PilotOverview.VoiceChecksNotEntered });
        Tile(page, 11).Should().BeEquivalentTo(new { Count = (int?)null, Of = (int?)null, NotMeasuredReason = PilotOverview.NoPaymentsInPilot });
        Tile(page, 12).Should().BeEquivalentTo(new { Count = (int?)null, Of = (int?)null, NotMeasuredReason = PilotOverview.CostsNotEntered });

        var blind = await new World { PilotRowsFail = true }.RunAsync();
        Tile(blind, 8).NotMeasuredReason.Should().Be(PilotOverview.VoiceChecksNotEntered, "its own reason, whatever the rows say");
        Tile(blind, 11).NotMeasuredReason.Should().Be(PilotOverview.NoPaymentsInPilot);
    }

    /// <summary>
    /// T18: tile 8 says its reason until the first voice check is entered (never 0), then counts the checks with every key detail
    /// right of the checks still counted, whatever the pilot farms' rows say; a voice check list the database refuses says so.
    /// </summary>
    [Fact]
    public async Task Tile_8_reason_until_first_check()
    {
        PilotVoiceCheck Check(DateTime at, PilotVoiceDetail amount = PilotVoiceDetail.Right, PilotVoiceMiss? miss = null, Guid? replaces = null) =>
            PilotVoiceCheck.Record(
                Guid.NewGuid(),
                PilotVoiceCheckTests.Draft(amount: amount, miss: miss, on: new DateOnly(2026, 12, 10)),
                at, Staff, replaces);

        var none = await new World().RunAsync();
        Tile(none, 8).Should().BeEquivalentTo(new { Count = (int?)null, Of = (int?)null, NotMeasuredReason = PilotOverview.VoiceChecksNotEntered });

        var later = await new World { VoiceChecks = [Check(Now.AddMinutes(1))] }.RunAsync();
        Tile(later, 8).NotMeasuredReason.Should().Be(PilotOverview.VoiceChecksNotEntered, "a check entered after the counting instant is not yet there");

        var right = Check(Now.AddDays(-2));
        var wrong = Check(Now.AddDays(-2), PilotVoiceDetail.Wrong, PilotVoiceMiss.HeardWrong);
        var corrected = Check(Now.AddDays(-3), PilotVoiceDetail.Wrong, PilotVoiceMiss.Added);
        var correction = Check(Now.AddDays(-1), replaces: corrected.Id);
        var counted = await new World { VoiceChecks = [right, wrong, corrected, correction] }.RunAsync();
        var tile = Tile(counted, 8);
        tile.Should().BeEquivalentTo(new { Count = (int?)2, Of = (int?)3, NotMeasuredReason = (string?)null },
            "the right check and the correction are right; the wrong one is not; the corrected row is left out");
        tile.Lines.Should().BeEquivalentTo(new[]
        {
            PilotLine.Counted("checked", 3), PilotLine.Counted("heardWrong", 1), PilotLine.Counted("understoodWrong", 0),
            PilotLine.Counted("added", 0), PilotLine.Counted("missing", 0),
        }, o => o.WithStrictOrdering());

        var blind = await new World { PilotRowsFail = true, VoiceChecks = [right] }.RunAsync();
        Tile(blind, 8).Should().BeEquivalentTo(new { Count = (int?)1, Of = (int?)1, NotMeasuredReason = (string?)null },
            "the checks name no farm: counted whatever the pilot farms' rows say");

        var unreadable = await new World { VoiceChecksFail = true }.RunAsync();
        Tile(unreadable, 8).Should().BeEquivalentTo(new { Count = (int?)null, Of = (int?)null, NotMeasuredReason = PilotOverview.VoiceChecksNotReadable });
        Tile(unreadable, 1).NotMeasuredReason.Should().BeNull("one refused read never takes the rest of the page down");
    }

    [Fact]
    public async Task No_pilot_farm_yet_says_so()
    {
        var page = await new World { NoCodesRedeemed = true }.RunAsync();

        Tile(page, 1).Count.Should().Be(0, "no farm joined with a code: a real 0");
        Tile(page, 1).NotMeasuredReason.Should().BeNull();
        foreach (var number in new[] { 2, 3, 4, 5, 6, 7, 9, 10 })
        {
            Tile(page, number).Should().BeEquivalentTo(
                new { Count = (int?)null, NotMeasuredReason = PilotOverview.NoPilotFarmYet }, $"tile {number}");
        }

        page.Main.Strict.Should().BeNull();
        page.Main.NotMeasuredReason.Should().Be(PilotOverview.NoPilotFarmYet);
        EveryBoxHasACountOrAReason(page);
    }

    [Fact]
    public async Task No_test_account_listed_reads_nothing_and_says_why()
    {
        var world = new World { NoneListed = true };
        var page = await world.RunAsync();

        world.PilotRowsReads.Should().Be(0, "nothing is read before the team's own phones can be told apart");
        Tile(page, 1).NotMeasuredReason.Should().Be(PilotCohort.NoTestAccountsListed);
        page.Main.NotMeasuredReason.Should().Be(PilotCohort.NoTestAccountsListed);
        EveryBoxHasACountOrAReason(page);
    }

    [Fact]
    public async Task Events_alert_blanks_event_fed_boxes()
    {
        var page = await new World { NoCurrentMonthPart = true }.RunAsync();

        AlertOf(page, PilotAlerts.EventsNotRecordedKey).On.Should().BeTrue();
        Line(Tile(page, 4), "tried").Should().Be(PilotLine.NotMeasured("tried", PilotEventStore.EventsNotRecorded));
        Line(Tile(page, 6), "openedPastInformation").Should().Be(
            PilotLine.NotMeasured("openedPastInformation", PilotEventStore.EventsNotRecorded));
        AlertOf(page, PilotAlerts.CrashKey).Should().BeEquivalentTo(new { Count = (int?)null, NotMeasuredReason = PilotEventStore.EventsNotRecorded });
        AlertOf(page, PilotAlerts.RefusedWaitingKey).NotMeasuredReason.Should().Be(PilotEventStore.EventsNotRecorded);

        // The boxes that do not come from app events still count.
        Line(Tile(page, 4), "daysUsed").Value.Should().Be(2m);
        Tile(page, 9).Count.Should().Be(1);
    }

    [Fact]
    public async Task Manual_numbers_show_farms_assessed()
    {
        var page = await new World().RunAsync();

        Tile(page, 3).Assessed.Should().Be(1, "farm A was checked last week");
        Tile(page, 6).Assessed.Should().Be(1);
        Line(Tile(page, 6), "usedForDecision").Should().Be(PilotLine.Counted("usedForDecision", 1, 1));
        Line(Tile(page, 6), "replacedNotebook").Should().Be(
            PilotLine.NotMeasured("replacedNotebook", PilotOverview.NoFarmAssessed), "no answer is never a no");
        Tile(page, 7).Assessed.Should().Be(2);

        var none = await new World { NoResearch = true }.RunAsync();
        Tile(none, 7).Should().BeEquivalentTo(new { Count = (int?)null, Assessed = (int?)0, NotMeasuredReason = PilotOverview.NoFarmAssessed });
    }

    // ── one test per tile: its count, or its reason ─────────────────────────

    [Fact]
    public async Task Tile_1_pilot_farms()
    {
        var tile = Tile(await new World().RunAsync(), 1);

        tile.Count.Should().Be(2);
        Line(tile, "newThisWeek").Value.Should().Be(0);
        Line(tile, "leftOutAsTest").Value.Should().Be(1, "the test account's farm is left out, and counted as left out");
        Line(tile, "codesCancelled").Value.Should().Be(1);
    }

    [Fact]
    public async Task Tile_2_first_confirmed_work()
    {
        var tile = Tile(await new World().RunAsync(), 2);

        tile.Should().BeEquivalentTo(new { Count = (int?)1, Of = (int?)2, NotMeasuredReason = (string?)null },
            "A confirmed work on day 1; B's only record is on day 6");
    }

    [Fact]
    public async Task Tile_3_used_it_on_their_own()
    {
        var tile = Tile(await new World().RunAsync(), 3);

        tile.Count.Should().Be(1, "A has a day we know");
        tile.Of.Should().Be(1, "B started inside the week: shown apart, never averaged in");
        Line(tile, "onlySeem").Value.Should().Be(0);
    }

    [Fact]
    public async Task Tile_4_days_with_real_work()
    {
        var tile = Tile(await new World().RunAsync(), 4);

        tile.NotMeasuredReason.Should().BeNull();
        Line(tile, "daysUsed").Should().Be(PilotLine.Counted("daysUsed", 2m, 1));
        Line(tile, "workDaysRecorded").Should().Be(PilotLine.Counted("workDaysRecorded", 2m, 1));
        Line(tile, "confirmed").Value.Should().Be(2m);
    }

    [Fact]
    public async Task Tile_5_came_back_in_weeks_2_and_3()
    {
        var tile = Tile(await new World().RunAsync(), 5);

        Line(tile, "week2").Should().Be(PilotLine.Counted("week2", 1, 1), "A is 16 days in and confirmed work on days 8 to 14");
        Line(tile, "week3").Should().Be(PilotLine.NotMeasured("week3", PilotOverview.NoFarmOldEnough));
    }

    [Fact]
    public async Task Tile_6_benefiting_from_their_records()
    {
        var tile = Tile(await new World().RunAsync(), 6);

        Line(tile, "openedPastInformation").Should().Be(PilotLine.Counted("openedPastInformation", 1, 2));
    }

    [Fact]
    public async Task Tile_7_work_found_in_the_app()
    {
        var tile = Tile(await new World().RunAsync(), 7);

        tile.Should().BeEquivalentTo(new { Count = (int?)5, Of = (int?)6, Assessed = (int?)2 });
        Line(tile, "seen").Should().Be(PilotLine.Counted("seen", 2, 2));
        Line(tile, "told").Should().Be(PilotLine.Counted("told", 3, 4));
    }

    [Fact]
    public async Task Tile_8_voice_got_details_right()
    {
        Tile(await new World().RunAsync(), 8).NotMeasuredReason.Should().Be(PilotOverview.VoiceChecksNotEntered);
    }

    [Fact]
    public async Task Tile_9_voice_turned_into_records()
    {
        var tile = Tile(await new World().RunAsync(), 9);

        tile.Should().BeEquivalentTo(new { Count = (int?)1, Of = (int?)2 }, "A's recording became a confirmed record, B's failed");
        Line(tile, "failed").Value.Should().Be(1);
        Line(tile, "usualWaitSeconds").Value.Should().Be(26m, "the middle of 12 and 40 seconds");
        Line(tile, "correctedLater").NotMeasuredReason.Should().Be(PilotOverview.NotCountedYet);
    }

    [Fact]
    public async Task Tile_10_farms_needing_help()
    {
        var page = await new World().RunAsync();
        var tile = Tile(page, 10);

        tile.Should().BeEquivalentTo(new { Count = (int?)1, Of = (int?)2 }, "B's sign-in code failed and nothing came after it");
        page.Today.Items.Should().ContainSingle(i => i.ItemKey == PilotToday.Key(PilotAlerts.SignInFailedKey, B) && i.Kind == "farmerToContact");
    }

    [Fact]
    public async Task Tile_11_farms_paying_us()
    {
        Tile(await new World().RunAsync(), 11).NotMeasuredReason.Should().Be(PilotOverview.NoPaymentsInPilot);
    }

    [Fact]
    public async Task Tile_12_cost_per_pilot_farm()
    {
        Tile(await new World().RunAsync(), 12).NotMeasuredReason.Should().Be(PilotOverview.CostsNotEntered);
    }

    [Fact]
    public async Task Tile_12_counts_the_months_costs_once_entered()
    {
        var page = await new World
        {
            Costs =
            [
                Cost(PilotCostKind.Technology, 3000), Cost(PilotCostKind.TeamTime, 4000), Cost(PilotCostKind.VisitsAndTravel, 1000),
                Cost(PilotCostKind.TeamTime, 12000, research: true),
            ],
            PlotRows = [new PilotPlotRow(A, G("9a01"), 2.5m), new PilotPlotRow(B, G("9b01"), 1.5m)],
        }.RunAsync();

        var tile = Tile(page, 12);
        tile.Count.Should().Be(4000, "8,000 rupees over the 2 pilot farms (the test account's farm is left out)");
        tile.NotMeasuredReason.Should().BeNull();
        Line(tile, PilotCosts.PerActiveFarm).Value.Should().Be(4000, "A and B both used the app in December");
        Line(tile, PilotCosts.PerActiveAcre).Value.Should().Be(2000, "8,000 rupees over 4 acres");
        Line(tile, PilotCosts.ResearchCosts).Value.Should().Be(12000, "kept apart");
        EveryBoxHasACountOrAReason(page);

        Tile(await new World { CostsFail = true }.RunAsync(), 12).NotMeasuredReason.Should().Be(PilotOverview.CostsNotReadable);
        var plotsUnread = Tile(await new World { Costs = [Cost(PilotCostKind.Technology, 3000)], PlotsFail = true }.RunAsync(), 12);
        plotsUnread.Count.Should().Be(1500, "the rest of the tile is still counted");
        Line(plotsUnread, PilotCosts.PerActiveAcre).NotMeasuredReason.Should().Be(PilotOverview.PlotsNotReadable);
    }

    private static PilotMonthlyCost Cost(PilotCostKind kind, long rupees, bool research = false) =>
        PilotMonthlyCost.Record(
            Guid.NewGuid(),
            new PilotMonthlyCostDraft(new DateOnly(2026, 12, 1), kind, rupees, research, null),
            Ist(new DateOnly(2026, 12, 16), 9),
            Staff,
            null);

    [Fact]
    public async Task The_page_holds_the_main_number_12_tiles_and_alert_rows_of_5_4_4()
    {
        var page = await new World().RunAsync();

        page.Tiles.Select(t => t.Number).Should().Equal(Enumerable.Range(1, 12));
        page.Tiles.Select(t => t.Key).Should().Equal(PilotOverview.TileKeys);
        page.AlertRows.Select(r => (r.Row, r.Alerts.Count)).Should().Equal(
            (PilotAlerts.TrustBroken, 5), (PilotAlerts.FarmerStuck, 4), (PilotAlerts.Friction, 4));
        page.Main.WeekStart.Should().Be(new DateOnly(2026, 12, 7));
        page.Main.EligibleFarms.Should().Be(1);
        page.Main.Strict.Should().Be(1m, "one we-know day over one eligible farm");
        page.SettledAtUtc.Should().Be(Ist(new DateOnly(2026, 12, 16), 0));
        page.Main.Settled.Should().BeTrue();
        page.Today.Counts.Select(c => c.Kind).Should().Equal("urgentProblem", "farmerToContact", "readyForVisit", "followUpDue", "researchCheckDue");
        page.Today.Counts.Single(c => c.Kind == "researchCheckDue").Should().BeEquivalentTo(
            new { Count = (int?)2, NotMeasuredReason = (string?)null },
            "both parts are counted: two farms without a starting profile (T17), and no release in the change log yet (T19)");
        EveryBoxHasACountOrAReason(page);
    }

    [Fact]
    public async Task An_item_the_founder_took_carries_the_founder_and_the_name_the_people_page_gives_them()
    {
        var key = PilotToday.Key(PilotToday.ProfileCheckSource, B);
        var founderUser = Guid.Parse("7015f0a1-0000-4000-8000-000000000001");
        var taken = PilotAction.Record(Guid.NewGuid(),
            new PilotActionDraft(key, B, null, StartB.AddDays(2), PilotActionStatus.Open, null, OwnerIsFounder: true), Now.AddHours(-1), founderUser, null);

        var page = await new World { ActionRows = [taken], FounderUser = founderUser, FounderName = "Example: Founder name" }.RunAsync();
        var item = page.Today.Items.Single(i => i.ItemKey == key);
        (item.OwnerIsFounder, item.OwnerPersonId, item.OwnerName).Should().Be((true, (Guid?)null, "Example: Founder name"));
        page.Today.Items.Where(i => i.ItemKey != key).Should().OnlyContain(i => !i.OwnerIsFounder);

        var seatGivenUp = await new World { ActionRows = [taken] }.RunAsync();
        var left = seatGivenUp.Today.Items.Single(i => i.ItemKey == key);
        (left.OwnerIsFounder, left.OwnerName).Should().Be((false, (string?)null), "nobody holds the Owner seat now: no owner, as for a person who left");
    }

    [Fact]
    public async Task A_pilot_farm_without_a_starting_profile_by_day_3_is_a_research_check_until_one_is_entered()
    {
        // A (day 17) and B (day 8) are both past pilot day 3; neither has a profile.
        var none = await new World().RunAsync();
        none.Today.Items.Where(i => i.Kind == "researchCheckDue").Select(i => (i.ItemKey, i.FarmId)).Should().BeEquivalentTo(new[]
        {
            (PilotToday.Key(PilotToday.ProfileCheckSource, A), (Guid?)A), (PilotToday.Key(PilotToday.ProfileCheckSource, B), (Guid?)B),
        });
        none.Today.Items.Single(i => i.ItemKey == PilotToday.Key(PilotToday.ProfileCheckSource, B)).Due.Should().Be(StartB.AddDays(2));

        // A's profile is entered (B's is a recorded no: he was asked): both items clear.
        var entered = await new World
        {
            Profiles =
            [
                Profile(A, yes: true),
                Profile(B, yes: false),
            ],
        }.RunAsync();
        entered.Today.Items.Should().NotContain(i => i.Kind == "researchCheckDue");

        // The profiles could not be read: no profile item, and the count says so instead of a zero.
        var unread = await new World { ProfilesFail = true }.RunAsync();
        unread.Today.Items.Should().NotContain(i => i.Kind == "researchCheckDue");
        var count = unread.Today.Counts.Single(c => c.Kind == "researchCheckDue");
        count.Count.Should().BeNull();
        count.NotMeasuredReason.Should().Be(PilotOverview.StartingProfilesNotReadable);
        EveryBoxHasACountOrAReason(unread);
    }

    /// <summary>
    /// T19: a release that changed the voice model, the sorting model or the prompt version is a research check (naming no farm) until
    /// a voice check is made on or after the day it reached farmers; a change log or voice check list the database refuses says which,
    /// never a zero.
    /// </summary>
    [Fact]
    public async Task A_release_that_changed_the_voice_is_a_research_check_until_a_voice_check_clears_it()
    {
        var release = PilotChange.Record(
            Guid.NewGuid(),
            new PilotChangeDraft(
                PilotChangeSource.Manifest,
                PilotReleaseFields.None with
                {
                    AppVersion = "1.0.18-test",
                    VoiceModel = "server-config",
                    SortingModel = "server-config",
                    PromptVersion = "server-config",
                },
                new DateOnly(2026, 12, 14), null, null, null),
            Ist(new DateOnly(2026, 12, 14), 9),
            Staff,
            null);
        var key = PilotToday.Key(PilotToday.VoiceCheckSource, release.Id);
        PilotVoiceCheck Check(DateOnly on) =>
            PilotVoiceCheck.Record(Guid.NewGuid(), PilotVoiceCheckTests.Draft(on: on), Ist(new DateOnly(2026, 12, 16), 10), Staff, null);

        var due = await new World { Changes = [release] }.RunAsync();
        var item = due.Today.Items.Should().ContainSingle(i => i.Source == PilotToday.VoiceCheckSource).Subject;
        (item.ItemKey, item.Kind, item.FarmId).Should().Be((key, "researchCheckDue", (Guid?)null));
        // T14 (15 Dec): it names its release and is due 2 days after the day the release reached farmers.
        item.ReleaseName.Should().Be("1.0.18-test");
        item.Due.Should().Be(new DateOnly(2026, 12, 16));
        due.Today.Items.Where(i => i.Source != PilotToday.VoiceCheckSource).Should().OnlyContain(i => i.ReleaseName == null);
        due.Today.Counts.Single(c => c.Kind == "researchCheckDue").Count.Should().Be(3, "two farms without a starting profile and one release");

        // A typed change with no app version is named as one, and while the day it reached farmers is not known its check counts from
        // the India day it was entered (11 Dec 23:00 India time is still 11 Dec), plus 2 days.
        var typed = PilotChange.Record(
            Guid.NewGuid(),
            new PilotChangeDraft(PilotChangeSource.Typed, PilotReleaseFields.None with { PromptVersion = "example-prompt-2" }, null,
                "Example: fewer misheard words.", null, null),
            Ist(new DateOnly(2026, 12, 11), 23),
            Staff,
            null);
        var typedItem = (await new World { Changes = [typed] }.RunAsync()).Today.Items
            .Should().ContainSingle(i => i.Source == PilotToday.VoiceCheckSource).Subject;
        typedItem.ReleaseName.Should().Be("typed entry");
        typedItem.Due.Should().Be(new DateOnly(2026, 12, 13));

        var before = await new World { Changes = [release], VoiceChecks = [Check(new DateOnly(2026, 12, 13))] }.RunAsync();
        before.Today.Items.Should().Contain(i => i.ItemKey == key, "a check from before the release reached farmers does not clear it");

        var cleared = await new World { Changes = [release], VoiceChecks = [Check(new DateOnly(2026, 12, 15))] }.RunAsync();
        cleared.Today.Items.Should().NotContain(i => i.Source == PilotToday.VoiceCheckSource, "a voice check since the release clears it");
        cleared.Today.Counts.Single(c => c.Kind == "researchCheckDue").Count.Should().Be(2);

        // An unread list raises none of its items (the profile part still lists its own) and the count says why, never a number.
        var noLog = await new World { ChangesFail = true }.RunAsync();
        noLog.Today.Items.Where(i => i.Kind == "researchCheckDue").Select(i => i.Source).Should().Equal(
            PilotToday.ProfileCheckSource, PilotToday.ProfileCheckSource);
        noLog.Today.Counts.Single(c => c.Kind == "researchCheckDue").Should().BeEquivalentTo(
            new { Count = (int?)null, NotMeasuredReason = PilotOverview.ChangeLogNotReadable });
        EveryBoxHasACountOrAReason(noLog);

        var noChecks = await new World { Changes = [release], VoiceChecksFail = true }.RunAsync();
        noChecks.Today.Items.Should().NotContain(i => i.Source == PilotToday.VoiceCheckSource);
        noChecks.Today.Counts.Single(c => c.Kind == "researchCheckDue").NotMeasuredReason.Should().Be(PilotOverview.VoiceChecksNotReadable);
    }

    private static PilotFarmProfile Profile(Guid farm, bool yes) =>
        PilotFarmProfile.Record(
            Guid.NewGuid(),
            new PilotFarmProfileDraft(farm, new DateOnly(2026, 12, 16), yes,
                yes ? PilotFarmProfileAnswers.None with { MainCropAndStage = "Example: grapes, flowering" } : PilotFarmProfileAnswers.None),
            Ist(new DateOnly(2026, 12, 16), 9),
            Staff,
            null);

    [Fact]
    public async Task A_seat_that_is_not_the_platforms_reads_nothing()
    {
        var world = new World();
        var r = await world.Handler().HandleAsync(new GetPilotOverviewQuery(Admin, IsPlatformSeat: false));

        r.IsSuccess.Should().BeFalse();
        r.Error.Code.Should().Be(GetPilotCohortHandler.PlatformOnlyCode);
        world.PilotRowsReads.Should().Be(0);
    }

    // ── helpers ─────────────────────────────────────────────────────────────

    private static void EveryBoxHasACountOrAReason(PilotOverviewDto page)
    {
        (page.Main.Strict is not null ^ page.Main.NotMeasuredReason is not null).Should().BeTrue("main: a number or a reason");
        foreach (var tile in page.Tiles)
        {
            // A tile drawn as lines (4, 5, 6) may say why line by line.
            var shows = tile.Count is not null || tile.Lines.Any(l => l.Value is not null);
            var everyLineSaysWhy = tile.Lines.Count > 0 && tile.Lines.All(l => l.NotMeasuredReason is not null);
            (shows || tile.NotMeasuredReason is not null || everyLineSaysWhy).Should().BeTrue($"tile {tile.Number}: a count or a reason");
            if (tile.NotMeasuredReason is not null)
            {
                tile.Count.Should().BeNull($"tile {tile.Number} says why, so it prints no number");
            }

            foreach (var line in tile.Lines)
            {
                (line.Value is not null ^ line.NotMeasuredReason is not null).Should().BeTrue($"tile {tile.Number} line {line.Key}");
            }
        }

        foreach (var alert in page.AlertRows.SelectMany(r => r.Alerts))
        {
            if (alert.On is null)
            {
                alert.Count.Should().BeNull(alert.Key);
                alert.NotMeasuredReason.Should().NotBeNullOrWhiteSpace(alert.Key);
            }
        }

        foreach (var count in page.Today.Counts)
        {
            (count.Count is not null ^ count.NotMeasuredReason is not null).Should().BeTrue($"today {count.Kind}");
        }
    }

    private static PilotTileDto Tile(PilotOverviewDto page, int number) => page.Tiles.Single(t => t.Number == number);

    private static PilotLine Line(PilotTileDto tile, string key) => tile.Lines.Single(l => l.Key == key);

    private static PilotAlertDto AlertOf(PilotOverviewDto page, string key) =>
        page.AlertRows.SelectMany(r => r.Alerts).Single(a => a.Key == key);

    private static DateTime Ist(DateOnly day, int hour, int minute = 0) =>
        DateTime.SpecifyKind(day.ToDateTime(new TimeOnly(hour, minute)) - TimeSpan.FromMinutes(330), DateTimeKind.Utc);

    private static Guid G(string tail) => Guid.Parse($"7e100000-0000-4000-8000-{tail.PadLeft(12, '0')}");

    private static PilotLogRow Row(Guid farm, Guid owner, Guid id, DateOnly day, int hour, Guid? voiceJob = null)
    {
        var phone = Ist(day, hour);
        var receipt = phone.AddMinutes(1);
        return new PilotLogRow(farm, id, owner, day, receipt, phone, 1, null, null, voiceJob,
            [new PilotCheckRow(VerificationStatus.Confirmed, DailyLog.SelfAttestationReason, owner, receipt)]);
    }

    private static PilotResearchEvent Event(
        Guid farm, DateOnly day, PilotEvidence evidence, PilotUseAnswers? use = null, Guid? record = null, bool? decision = null) =>
        PilotResearchEvent.Record(
            Guid.NewGuid(),
            new PilotResearchEventDraft(farm, day, PilotEventKind.WatchedUse, use, PilotAppPart.VoiceDiary, null,
                PilotEventReason.NotEstablished, PilotOutcome.ObservationOnly, PilotHelped.NotSeen, "Example: made-up answer.", null)
            {
                RecordId = record,
                Evidence = evidence,
                UsedForDecision = decision,
            },
            Ist(day, 23),
            Staff,
            null);

    /// <summary>The rows every fake hands over, and which read fails.</summary>
    private sealed class World
    {
        /// <summary>The Today action rows (none unless a test says so).</summary>
        public IReadOnlyList<PilotAction> ActionRows { get; init; } = [];

        /// <summary>Who holds the Platform Owner seat (nobody unless a test says so), and the account's display name.</summary>
        public Guid? FounderUser { get; init; }

        public string? FounderName { get; init; }

        public bool PilotRowsFail { get; init; }
        public bool AlertRowsFail { get; init; }
        public bool WorkFails { get; init; }
        public Exception? WorkThrows { get; init; }
        public bool EventsFail { get; init; }
        public bool ActionsFail { get; init; }
        public bool StoreFails { get; init; }
        public bool NoCurrentMonthPart { get; init; }
        public bool NoCodesRedeemed { get; init; }
        public bool NoneListed { get; init; }
        public bool NoResearch { get; init; }
        public int PilotRowsReads { get; private set; }
        public bool CostsFail { get; init; }
        public bool PlotsFail { get; init; }
        public IReadOnlyList<PilotMonthlyCost> Costs { get; init; } = [];
        public IReadOnlyList<PilotPlotRow> PlotRows { get; init; } = [];
        public bool ProfilesFail { get; init; }
        public IReadOnlyList<PilotFarmProfile> Profiles { get; init; } = [];
        public bool VoiceChecksFail { get; init; }
        public IReadOnlyList<PilotVoiceCheck> VoiceChecks { get; init; } = [];
        public bool ChangesFail { get; init; }
        public IReadOnlyList<PilotChange> Changes { get; init; } = [];

        private PilotPlotRows Plots() => new(PlotRows, new HashSet<Guid>());

        public GetPilotOverviewHandler Handler() => new(
            new Fake<PilotRows>(this, () => PilotRowsFail, Rows, () => PilotRowsReads++),
            PilotExclusions.From(
                NoneListed ? CompanyMisExclusions.None : new CompanyMisExclusions(new HashSet<Guid> { TestAccount }), Array.Empty<string?>()),
            new Fake<IReadOnlyList<PilotEventPart>>(this, () => StoreFails, Parts),
            new Fake<PilotWorkRows>(this, () => WorkFails, Work) { Throws = WorkThrows },
            new Fake<PilotAlertRows>(this, () => AlertRowsFail, Alerts),
            new Fake<PilotRefusedRows>(this, () => false, () => new PilotRefusedRows([], new HashSet<string>(), null)),
            new Events(this),
            new Actions(this),
            new People(this),
            new FounderAccounts(this),
            new CostStore(this),
            new Fake<PilotPlotRows>(this, () => PlotsFail, Plots),
            new ProfileStore(this),
            new VoiceCheckStore(this),
            new ChangeStore(this),
            new Clock(),
            NullLogger<GetPilotOverviewHandler>.Instance);

        public async Task<PilotOverviewDto> RunAsync()
        {
            var r = await Handler().HandleAsync(new GetPilotOverviewQuery(Admin, IsPlatformSeat: true));
            r.IsSuccess.Should().BeTrue();
            return r.Value!;
        }

        private PilotRows Rows()
        {
            var testFarm = G("f07e");
            var codes = NoCodesRedeemed
                ? new List<PilotCodeRow> { new(PilotCodeState.Issued, "pilot-2026-12-01", null, null) }
                :
                [
                    new(PilotCodeState.Redeemed, "pilot-2026-12-01", OwnerA, Ist(StartA, 9)),
                    new(PilotCodeState.Redeemed, "pilot-2026-12-01", OwnerB, Ist(StartB, 9)),
                    new(PilotCodeState.Redeemed, "pilot-2026-12-01", TestAccount, Ist(StartA, 9)),
                    new(PilotCodeState.Revoked, "pilot-2026-12-01", null, null),
                ];
            return new PilotRows(codes, new PilotFarmKeys(
            [
                new PilotFarmRow(A, OwnerA, G("ac0a"), Ist(StartA, 8), [new PilotMemberRow(OwnerA, AppRole.PrimaryOwner, MembershipStatus.Active)]),
                new PilotFarmRow(B, OwnerB, G("ac0b"), Ist(StartB, 8), [new PilotMemberRow(OwnerB, AppRole.PrimaryOwner, MembershipStatus.Active)]),
                new PilotFarmRow(testFarm, TestAccount, G("ac07"), Ist(StartA, 8),
                    [new PilotMemberRow(TestAccount, AppRole.PrimaryOwner, MembershipStatus.Active)]),
            ], 0, false));
        }

        private IReadOnlyList<PilotEventPart> Parts() => NoCurrentMonthPart
            ? []
            : [new PilotEventPart("events_2026_12", "FOR VALUES FROM ('2026-12-01') TO ('2027-01-01')",
                new DateTime(2026, 12, 1, 0, 0, 0, DateTimeKind.Utc), new DateTime(2027, 1, 1, 0, 0, 0, DateTimeKind.Utc))];

        private PilotWorkRows Work() => new(
            [
                Row(A, OwnerA, G("1001"), StartA, 18),                       // day 1: first confirmed work
                Row(A, OwnerA, TueA, new DateOnly(2026, 12, 8), 19),         // last week, pilot day 8
                Row(A, OwnerA, G("1003"), new DateOnly(2026, 12, 9), 19),
                Row(A, OwnerA, G("1004"), new DateOnly(2026, 12, 15), 10, VoiceA),
                Row(B, OwnerB, G("1005"), new DateOnly(2026, 12, 15), 18),  // B's day 6
            ],
            [
                new PilotVoiceRow(VoiceA, A, OwnerA, Ist(new DateOnly(2026, 12, 15), 10), Failed: false),
                new PilotVoiceRow(VoiceB, B, OwnerB, Ist(new DateOnly(2026, 12, 15), 11), Failed: true),
                new PilotVoiceRow(G("c1c1"), B, OwnerB, Ist(new DateOnly(2026, 12, 17), 11), Failed: true), // under a day old
            ],
            [
                new PilotAppEventRow(A, OwnerA, PilotWorkLevels.SummaryViewedEvent, Ist(new DateOnly(2026, 12, 16), 9), new DateOnly(2026, 12, 15)),
            ],
            0);

        private PilotAlertRows Alerts() => new(
            [],
            [
                new PilotVoiceTiming(VoiceA, A, OwnerA, Ist(new DateOnly(2026, 12, 15), 10), Ist(new DateOnly(2026, 12, 15), 10).AddSeconds(12)),
                new PilotVoiceTiming(VoiceB, B, OwnerB, Ist(new DateOnly(2026, 12, 15), 11), Ist(new DateOnly(2026, 12, 15), 11).AddSeconds(40)),
            ],
            [new PilotSignInCode(OwnerB, Ist(new DateOnly(2026, 12, 16), 9), PilotAlerts.FarmerAppPurpose, PilotAlerts.CodeExpired)],
            [],
            0,
            new HashSet<Guid>());

        public IReadOnlyList<PilotResearchEvent> ResearchEvents() => NoResearch
            ? []
            :
            [
                Event(A, new DateOnly(2026, 12, 8), PilotEvidence.Observed,
                    new PilotUseAnswers(new DateOnly(2026, 12, 8), PilotTrigger.TheyDid, PilotAssistance.Alone, null, null), record: TueA),
                Event(A, new DateOnly(2026, 12, 16), PilotEvidence.Observed,
                    new PilotUseAnswers(new DateOnly(2026, 12, 16), PilotTrigger.TheyDid, PilotAssistance.Alone, 2, 2), decision: true),
                Event(B, new DateOnly(2026, 12, 15), PilotEvidence.FarmerReport,
                    new PilotUseAnswers(new DateOnly(2026, 12, 15), PilotTrigger.TheyDid, PilotAssistance.Alone, 4, 3)),
            ];

        public bool Fails(Func<bool> fails) => fails();
    }

    private sealed class FakeDbException(string message) : DbException(message);

    private sealed class Fake<T>(World world, Func<bool> fails, Func<T> rows, Action? onRead = null) :
        IPilotRowsReader, IPilotEventStoreReader, IPilotWorkRowsReader, IPilotAlertRowsReader, IPilotRefusedUploadsReader, IPilotPlotsReader
    {
        public Exception? Throws { get; init; }

        private Task<TOut> Read<TOut>()
        {
            onRead?.Invoke();
            if (Throws is not null) throw Throws;
            if (world.Fails(fails)) throw new FakeDbException("Example: permission denied for this table.");
            return Task.FromResult((TOut)(object)rows()!);
        }

        public Task<PilotRows> ReadAsync(Guid adminUserId, CancellationToken ct = default) => Read<PilotRows>();
        public Task<PilotRows> ReadForFarmAsync(Guid adminUserId, Guid farmId, CancellationToken ct = default) =>
            throw new NotSupportedException("The overview reads every pilot farm, never one.");
        public Task<IReadOnlyList<PilotEventPart>> ReadPartsAsync(CancellationToken ct = default) => Read<IReadOnlyList<PilotEventPart>>();

        Task<PilotWorkRows> IPilotWorkRowsReader.ReadAsync(IReadOnlyList<PilotFarm> farms, DateTime sinceUtc, DateTime countedAtUtc, CancellationToken ct) =>
            Read<PilotWorkRows>();

        Task<PilotAlertRows> IPilotAlertRowsReader.ReadAsync(IReadOnlyList<PilotFarm> farms, DateTime sinceUtc, DateTime countedAtUtc, CancellationToken ct) =>
            Read<PilotAlertRows>();

        public Task<PilotRefusedRows> ReadAsync(DateTime sinceUtc, DateTime countedAtUtc, CancellationToken ct = default) => Read<PilotRefusedRows>();

        Task<PilotPlotRows> IPilotPlotsReader.ReadAsync(IReadOnlyList<PilotFarm> farms, DateTime countedAtUtc, CancellationToken ct) =>
            Read<PilotPlotRows>();
    }

    private sealed class Events(World world) : IPilotResearchEventStore
    {
        public Task<IReadOnlyList<PilotResearchEvent>> ListForFarmsAsync(IReadOnlyCollection<Guid> farmIds, DateOnly fromDay, CancellationToken ct) =>
            world.EventsFail
                ? throw new FakeDbException("Example: connection lost.")
                : Task.FromResult<IReadOnlyList<PilotResearchEvent>>(world.ResearchEvents().Where(e => farmIds.Contains(e.FarmId)).ToList());

        public Task<PilotFarmCheck> CheckFarmAsync(Guid farmId, Guid? recordId, Guid adminUserId, CancellationToken ct) => throw new NotSupportedException();
        public Task<PilotResearchEvent?> FindAsync(Guid eventId, CancellationToken ct) => throw new NotSupportedException();
        public Task<bool> IsReplacedAsync(Guid eventId, CancellationToken ct) => throw new NotSupportedException();
        public Task<bool> TryAddAsync(PilotResearchEvent researchEvent, CancellationToken ct) => throw new NotSupportedException();
        public Task<int?> RedactWordsAsync(Guid eventId, Guid adminUserId, DateTime nowUtc, CancellationToken ct) => throw new NotSupportedException();
    }

    private sealed class Actions(World world) : IPilotActionStore
    {
        public Task<IReadOnlyList<PilotAction>> ListAsync(CancellationToken ct) =>
            world.ActionsFail ? throw new FakeDbException("Example: connection lost.") : Task.FromResult(world.ActionRows);

        public Task<bool> FarmExistsAsync(Guid farmId, Guid adminUserId, CancellationToken ct) => throw new NotSupportedException();
        public Task<PilotAction?> LatestForItemAsync(string itemKey, CancellationToken ct) => throw new NotSupportedException();
        public Task<bool> TryAddAsync(PilotAction action, CancellationToken ct) => throw new NotSupportedException();
    }

    private sealed class FounderAccounts(World world) : IControlRoomPhoneDirectory
    {
        public Task<ControlRoomAccount?> FindByUserAsync(Guid userId, CancellationToken ct) =>
            Task.FromResult(userId == world.FounderUser && world.FounderName is { } name ? new ControlRoomAccount(userId, "9800000000", name) : null);
        public Task<ControlRoomAccount?> FindByPhoneAsync(string tenDigits, CancellationToken ct) => throw new NotSupportedException();
    }

    private sealed class People(World world) : IControlRoomStore
    {
        public Task<IReadOnlyList<ControlRoomPerson>> ListActiveAsync(CancellationToken ct) => Task.FromResult<IReadOnlyList<ControlRoomPerson>>([]);
        public Task<ControlRoomPerson?> GetAsync(Guid personId, CancellationToken ct) => throw new NotSupportedException();
        public Task<ControlRoomPerson?> FindActiveByUserAsync(Guid userId, CancellationToken ct) => throw new NotSupportedException();
        public Task<ControlRoomPerson?> FindActiveByPhoneAsync(string phoneE164, CancellationToken ct) => throw new NotSupportedException();
        public Task<Guid> PlatformOrganizationIdAsync(CancellationToken ct) => throw new NotSupportedException();
        public Task<IReadOnlyList<Guid>> PlatformOwnerUserIdsAsync(CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<Guid>>(world.FounderUser is { } f ? [f] : []);
        public Task<ShramSafal.Domain.Organizations.OrganizationMembership?> ActivePlatformSeatOfAsync(Guid userId, CancellationToken ct) => throw new NotSupportedException();
        public void Add(ControlRoomPerson person) => throw new NotSupportedException();
        public void AddSeat(ShramSafal.Domain.Organizations.OrganizationMembership seat) => throw new NotSupportedException();
        public void Record(ControlRoomHistoryEntry entry) => throw new NotSupportedException();
        public Task SaveChangesAsync(CancellationToken ct) => throw new NotSupportedException();
    }

    private sealed class CostStore(World world) : IPilotMonthlyCostStore
    {
        public Task<IReadOnlyList<PilotMonthlyCost>> ListAsync(CancellationToken ct) =>
            world.CostsFail ? throw new FakeDbException("Example: connection lost.") : Task.FromResult(world.Costs);

        public Task<PilotMonthlyCost?> FindAsync(Guid costId, CancellationToken ct) => throw new NotSupportedException();
        public Task<bool> IsReplacedAsync(Guid costId, CancellationToken ct) => throw new NotSupportedException();
        public Task<bool> TryAddAsync(PilotMonthlyCost cost, CancellationToken ct) => throw new NotSupportedException();
    }

    private sealed class ProfileStore(World world) : IPilotFarmProfileStore
    {
        public Task<IReadOnlyList<PilotFarmProfile>> ListForFarmsAsync(IReadOnlyCollection<Guid> farmIds, CancellationToken ct) =>
            world.ProfilesFail
                ? throw new FakeDbException("Example: connection lost.")
                : Task.FromResult<IReadOnlyList<PilotFarmProfile>>(world.Profiles.Where(p => farmIds.Contains(p.FarmId)).ToList());

        public Task<PilotFarmProfile?> FindAsync(Guid profileId, CancellationToken ct) => throw new NotSupportedException();
        public Task<bool> IsReplacedAsync(Guid profileId, CancellationToken ct) => throw new NotSupportedException();
        public Task<bool> FarmHasProfileAsync(Guid farmId, CancellationToken ct) => throw new NotSupportedException();
        public Task<bool> TryAddAsync(PilotFarmProfile profile, CancellationToken ct) => throw new NotSupportedException();
    }

    private sealed class VoiceCheckStore(World world) : IPilotVoiceCheckStore
    {
        public Task<IReadOnlyList<PilotVoiceCheck>> ListAsync(CancellationToken ct) =>
            world.VoiceChecksFail
                ? throw new FakeDbException("Example: connection lost.")
                : Task.FromResult(world.VoiceChecks);

        public Task<PilotVoiceCheck?> FindAsync(Guid checkId, CancellationToken ct) => throw new NotSupportedException();
        public Task<bool> IsReplacedAsync(Guid checkId, CancellationToken ct) => throw new NotSupportedException();
        public Task<bool> TryAddAsync(PilotVoiceCheck check, CancellationToken ct) => throw new NotSupportedException();
    }

    private sealed class ChangeStore(World world) : IPilotChangeStore
    {
        public Task<IReadOnlyList<PilotChange>> ListAsync(CancellationToken ct) =>
            world.ChangesFail
                ? throw new FakeDbException("Example: connection lost.")
                : Task.FromResult(world.Changes);

        public Task<PilotChange?> FindAsync(Guid changeId, CancellationToken ct) => throw new NotSupportedException();
        public Task<bool> IsReplacedAsync(Guid changeId, CancellationToken ct) => throw new NotSupportedException();
        public Task<bool> TryAddAsync(PilotChange change, CancellationToken ct) => throw new NotSupportedException();
    }

    private sealed class Clock : IClock
    {
        public DateTime UtcNow => Now;
    }
}
