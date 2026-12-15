// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T15)
//
// The Today list: items come only from the alert rules (Trust broken, Farmer stuck), farms with 8 to 10 days of real use and no
// visit since, follow-ups due and research checks due; an item with no action row has no owner; taking, closing or dropping it adds
// a row and nothing is changed. Counted at Thursday 17 Dec 2026, 12:00 India time. Made-up ids only.

using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using FluentAssertions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Application.UseCases.Admin.PilotTeamRecords;
using ShramSafal.Domain.ControlRoom;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

public sealed class PilotTodayTests
{
    private static readonly DateTime Now = Ist(12, 17, 12);
    private static readonly DateOnly Today = new(2026, 12, 17);
    private static readonly Guid A = G("fa01");
    private static readonly Guid B = G("fb01");
    private static readonly Guid Staff = G("5a01");
    private static readonly Guid StaffUser = G("5a02");

    private static readonly PilotFarm FarmA = new(A, G("0a01"), G("ac01"), new DateOnly(2026, 12, 1));
    private static readonly PilotFarm FarmB = new(B, G("0b01"), G("ac02"), new DateOnly(2026, 12, 15));
    private static readonly IReadOnlyList<PilotFarm> Farms = [FarmA, FarmB];

    private static readonly ControlRoomPerson Sunita = Person(G("9e01"), "+919800000001", "Sunita", StaffUser);

    /// <summary>The founder's sign-in user: the Platform Owner seat, never a person row.</summary>
    private static readonly Guid FounderUser = G("f0a1");

    // ---- Farms ready for a visit ------------------------------------------------------------------------------------------

    [Fact]
    public void Visit_item_from_day_8_to_10_only()
    {
        foreach (var (days, listed) in new[] { (7, false), (8, true), (9, true), (10, true), (11, false) })
        {
            var records = UsedDays(A, days);
            var result = PilotToday.Items(Inputs(records: records));
            result.Items.Any(i => i.Kind == PilotTodayKind.ReadyForVisit && i.FarmId == A)
                .Should().Be(listed, $"{days} days actually used at the saved level");
            result.Counts.Single(c => c.Kind == PilotTodayKind.ReadyForVisit).Count.Should().Be(listed ? 1 : 0);
        }
    }

    [Fact]
    public void Visit_counts_only_saved_real_days_by_phone_day()
    {
        var records = UsedDays(A, 7).ToList();
        records.Add(Rec(A, new DateOnly(2026, 12, 16), practice: true));
        records.Add(Rec(A, new DateOnly(2026, 12, 15), saved: false));
        records.Add(Rec(A, new DateOnly(2026, 11, 30)));

        PilotToday.VisitFarms(Farms, records, [], Today)
            .Should().BeEmpty("a practice record, a record with no work line and a day before the start day are not days of real use");
    }

    [Fact]
    public void Visit_event_clears_the_visit_item()
    {
        var records = UsedDays(A, 9);
        var eighth = records.Select(r => r.PhoneDay).Distinct().Order().ElementAt(7);

        PilotToday.VisitFarms(Farms, records, [Event(A, eighth.AddDays(-1), PilotEventKind.Visit)], Today)
            .Should().Equal([A], "a visit before the 8th day of use does not count");
        PilotToday.VisitFarms(Farms, records, [Event(A, eighth, PilotEventKind.Visit)], Today)
            .Should().BeEmpty("a visit on or after the day the 8th was reached clears the item");
        PilotToday.VisitFarms(Farms, records, [Event(A, eighth, PilotEventKind.Call)], Today)
            .Should().Equal([A], "a call is not a visit");

        var visit = Event(A, eighth, PilotEventKind.Visit);
        var correctedToCall = Event(A, eighth, PilotEventKind.Call, replaces: visit.Id);
        PilotToday.VisitFarms(Farms, records, [visit, correctedToCall], Today)
            .Should().Equal([A], "a visit corrected into a call no longer counts");
    }

    // ---- Follow-ups due ---------------------------------------------------------------------------------------------------

    [Fact]
    public void Follow_up_due_today_is_listed()
    {
        var dueToday = Event(A, Today.AddDays(-2), PilotEventKind.Call, followUpDue: Today, followUpOwner: StaffUser);
        var dueTomorrow = Event(A, Today.AddDays(-2), PilotEventKind.Call, followUpDue: Today.AddDays(1), followUpOwner: StaffUser);
        var overdue = Event(B, Today.AddDays(-2), PilotEventKind.Call, followUpDue: Today.AddDays(-1));

        var result = PilotToday.Items(Inputs(events: [dueToday, dueTomorrow, overdue]));

        var followUps = result.Items.Where(i => i.Kind == PilotTodayKind.FollowUpDue).ToList();
        followUps.Select(i => i.ResearchEventId).Should().Equal([overdue.Id, dueToday.Id], "due on or before today, earliest first");
        var today = followUps.Single(i => i.ResearchEventId == dueToday.Id);
        today.OwnerPersonId.Should().Be(Sunita.Id, "the follow-up's owner is a person of the team");
        today.Due.Should().Be(Today);
        today.FarmId.Should().Be(A);
        today.Status.Should().Be("open");
        followUps.Single(i => i.ResearchEventId == overdue.Id).OwnerPersonId.Should().BeNull("no owner yet");
        result.Counts.Single(c => c.Kind == PilotTodayKind.FollowUpDue).Count.Should().Be(2);
    }

    [Fact]
    public void A_replaced_event_raises_no_follow_up()
    {
        var first = Event(A, Today.AddDays(-2), PilotEventKind.Call, followUpDue: Today);
        var correction = Event(A, Today.AddDays(-2), PilotEventKind.Call, replaces: first.Id);

        PilotToday.Items(Inputs(events: [first, correction])).Items.Should().NotContain(i => i.Kind == PilotTodayKind.FollowUpDue);
    }

    [Fact]
    public async Task Done_item_leaves_the_list_and_stays_in_history()
    {
        var followUp = Event(A, Today.AddDays(-1), PilotEventKind.Call, followUpDue: Today, followUpOwner: StaffUser);
        var store = new MemoryActionStore(A);
        var handler = Handler(store, followUp);
        var key = PilotToday.Key(PilotToday.FollowUpSource, followUp.Id);

        var take = await handler.HandleAsync(new AddPilotActionCommand(StaffUser, key, A, Sunita.Id, Today, "open", null));
        take.IsSuccess.Should().BeTrue();
        var taken = PilotToday.Items(Inputs(events: [followUp], actions: store.Rows)).Items.Single(i => i.ItemKey == key);
        taken.OwnerPersonId.Should().Be(Sunita.Id);
        taken.LatestActionId.Should().Be(take.Value!.ActionId);

        var done = await handler.HandleAsync(new AddPilotActionCommand(StaffUser, key, A, Sunita.Id, Today, "done", "Called; he records again."));
        done.IsSuccess.Should().BeTrue();

        PilotToday.Items(Inputs(events: [followUp], actions: store.Rows)).Items.Should().NotContain(i => i.ItemKey == key);
        store.Rows.Should().HaveCount(2, "closing adds a row; the row that took it stays");
        store.Rows[1].ReplacesActionId.Should().Be(store.Rows[0].Id, "the history is one line");
        store.Rows[0].Status.Should().Be(PilotActionStatus.Open, "nothing is changed");
        store.Rows[1].Resolution.Should().Be("Called; he records again.");
        PilotToday.Items(Inputs(Now.AddDays(3), events: [followUp], actions: store.Rows)).Items
            .Should().NotContain(i => i.ItemKey == key, "a follow-up, once done, stays done");
    }

    // ---- Research checks due ----------------------------------------------------------------------------------------------

    [Fact]
    public void Missing_profile_by_day_3_is_a_check_due()
    {
        // FarmB started 15 Dec: 17 Dec is its pilot day 3. FarmA has a profile.
        var result = PilotToday.Items(Inputs(profiles: new HashSet<Guid> { A }, releases: []));
        var check = result.Items.Single(i => i.Kind == PilotTodayKind.ResearchCheckDue);
        check.FarmId.Should().Be(B);
        check.Source.Should().Be(PilotToday.ProfileCheckSource);
        check.Due.Should().Be(new DateOnly(2026, 12, 17));

        var dayTwo = PilotToday.Items(Inputs(Ist(12, 16, 12), profiles: new HashSet<Guid> { A }, releases: []));
        dayTwo.Items.Should().NotContain(i => i.Kind == PilotTodayKind.ResearchCheckDue, "pilot day 2 is not yet day 3");
        PilotToday.Items(Inputs(profiles: new HashSet<Guid> { A, B }, releases: []))
            .Items.Should().NotContain(i => i.Kind == PilotTodayKind.ResearchCheckDue);

        // T17: the item clears once a starting profile is entered for farm B (the team's own row, through the real rule).
        var profileA = Profile(A, Ist(12, 15, 10), yes: true);
        var before = PilotToday.Items(Inputs(profiles: PilotFarmProfile.FarmsWithProfile([profileA], Now), releases: []));
        before.Items.Should().ContainSingle(i => i.Kind == PilotTodayKind.ResearchCheckDue).Which.FarmId.Should().Be(B);
        before.Counts.Single(c => c.Kind == PilotTodayKind.ResearchCheckDue).Count.Should().Be(1);

        var profileB = Profile(B, Ist(12, 17, 11), yes: true);
        var after = PilotToday.Items(Inputs(profiles: PilotFarmProfile.FarmsWithProfile([profileA, profileB], Now), releases: []));
        after.Items.Should().NotContain(i => i.Kind == PilotTodayKind.ResearchCheckDue, "farm B's profile was entered");
        after.Counts.Single(c => c.Kind == PilotTodayKind.ResearchCheckDue).Count.Should().Be(0, "both parts are known: a real zero");

        // A recorded no clears it too (the farmer was asked); a profile entered after the count does not.
        var no = Profile(B, Ist(12, 17, 11), yes: false);
        PilotToday.Items(Inputs(profiles: PilotFarmProfile.FarmsWithProfile([profileA, no], Now), releases: []))
            .Items.Should().NotContain(i => i.Kind == PilotTodayKind.ResearchCheckDue);
        var later = Profile(B, Ist(12, 17, 13), yes: true);
        PilotToday.Items(Inputs(profiles: PilotFarmProfile.FarmsWithProfile([profileA, later], Now), releases: []))
            .Items.Should().ContainSingle(i => i.Kind == PilotTodayKind.ResearchCheckDue);
    }

    [Fact]
    public void A_part_not_known_raises_nothing_and_the_count_says_which()
    {
        // Starting profiles known, the voice check after a release not yet: B's profile item is listed, the count says why it is not whole.
        var profilesOnly = PilotToday.Items(Inputs(profiles: new HashSet<Guid> { A }) with { ReleasesReason = "example_release_reason" });
        profilesOnly.Items.Should().ContainSingle(i => i.Kind == PilotTodayKind.ResearchCheckDue).Which.Source.Should().Be(PilotToday.ProfileCheckSource);
        var count = profilesOnly.Counts.Single(c => c.Kind == PilotTodayKind.ResearchCheckDue);
        count.Count.Should().BeNull("a count that leaves a part out is not printed");
        count.NotMeasuredReason.Should().Be("example_release_reason");

        // The profiles could not be read: no profile item, the count says so.
        var unread = PilotToday.Items(Inputs(releases: []) with { StartingProfilesReason = "example_profiles_reason" });
        unread.Items.Should().NotContain(i => i.Kind == PilotTodayKind.ResearchCheckDue);
        unread.Counts.Single(c => c.Kind == PilotTodayKind.ResearchCheckDue).NotMeasuredReason.Should().Be("example_profiles_reason");
    }

    [Fact]
    public void A_release_without_a_voice_check_is_a_check_due()
    {
        var release = new PilotReleaseNeedingCheck(G("ee01"), "1.0.18-test", new DateOnly(2026, 12, 14));
        var result = PilotToday.Items(Inputs(profiles: new HashSet<Guid> { A, B }, releases: [release]));

        var check = result.Items.Single(i => i.Kind == PilotTodayKind.ResearchCheckDue);
        check.Source.Should().Be(PilotToday.VoiceCheckSource);
        check.FarmId.Should().BeNull();
        check.ItemKey.Should().Be(PilotToday.Key(PilotToday.VoiceCheckSource, release.ChangeId));
        // T14 (15 Dec): the item names its release and is due 2 days after the day it reached farmers.
        check.ReleaseName.Should().Be("1.0.18-test");
        check.Due.Should().Be(new DateOnly(2026, 12, 16));
    }

    /// <summary>
    /// T14 (15 Dec): every Today item has a due date, of every kind and in every state: an alert (on a farm and about the whole system)
    /// the India day it is counted, an alert open again after it was closed on an earlier day the same, a visit the day the 8th day of
    /// real use was reached, a follow-up its own date, a missing starting profile pilot day 3, a release's voice check 2 days after it
    /// reached farmers, and an item someone has taken the due date they gave it.
    /// </summary>
    [Fact]
    public void Every_today_item_has_a_due_date()
    {
        var reopened = Alert(PilotAlerts.FailedTwiceKey, PilotAlerts.FarmerStuck, B);
        var reopenedKey = PilotToday.Key(PilotAlerts.FailedTwiceKey, B);
        var reopenedTake = Action(reopenedKey, B, PilotActionStatus.Open, null, Ist(12, 15, 9));
        var reopenedDone = Action(reopenedKey, B, PilotActionStatus.Done, "Example: helped.", Ist(12, 15, 10), reopenedTake.Id);

        var taken = Alert(PilotAlerts.CrashKey, PilotAlerts.FarmerStuck, A);
        var takenKey = PilotToday.Key(PilotAlerts.CrashKey, A);
        var takenDue = new DateOnly(2026, 12, 19);
        var takenRow = PilotAction.Record(
            Guid.NewGuid(), new PilotActionDraft(takenKey, A, Sunita.Id, takenDue, PilotActionStatus.Open, null), Ist(12, 17, 9), StaffUser, null);

        var alerts = new[]
        {
            Alert(PilotAlerts.DoubleMoneyKey, PilotAlerts.TrustBroken, A),
            PilotAlerts.EventsNotRecorded(new PilotEventStoreState(new DateOnly(2026, 12, 1), false, false, [])),
            reopened,
            taken,
        };
        var followUp = Event(A, Today.AddDays(-3), PilotEventKind.Call, followUpDue: Today.AddDays(-1));
        var release = new PilotReleaseNeedingCheck(G("ee03"), "typed entry", new DateOnly(2026, 12, 12));

        var result = PilotToday.Items(Inputs(
            alerts: alerts, records: UsedDays(A, 9), events: [followUp], actions: [reopenedTake, reopenedDone, takenRow],
            profiles: new HashSet<Guid> { A }, releases: [release]));

        result.Items.Select(i => i.Kind).Distinct().Should().BeEquivalentTo(Enum.GetValues<PilotTodayKind>(), "every kind is raised here");
        result.Items.Should().OnlyContain(i => i.Due != default, "every item has a due date");

        DateOnly DueOf(string key) => result.Items.Single(i => i.ItemKey == key).Due;
        DueOf(PilotToday.Key(PilotAlerts.DoubleMoneyKey, A)).Should().Be(Today, "an alert is cleared the same day");
        DueOf(PilotToday.Key(PilotAlerts.EventsNotRecordedKey, null)).Should().Be(Today, "an alert about the whole system too");
        DueOf(reopenedKey).Should().Be(Today, "an alert open again is due the day it is open again");
        DueOf(takenKey).Should().Be(takenDue, "a taken item keeps the due date its owner gave it");
        DueOf(PilotToday.Key(PilotToday.VisitSource, A)).Should().Be(FarmA.StartDay.AddDays(PilotToday.VisitFromDays - 1),
            "a visit is due from the day the 8th day of real use was reached");
        DueOf(PilotToday.Key(PilotToday.FollowUpSource, followUp.Id)).Should().Be(Today.AddDays(-1), "a follow-up keeps its own date");
        DueOf(PilotToday.Key(PilotToday.ProfileCheckSource, B)).Should().Be(FarmB.StartDay.AddDays(PilotToday.ProfileDueByPilotDay - 1));
        DueOf(PilotToday.Key(PilotToday.VoiceCheckSource, release.ChangeId)).Should().Be(new DateOnly(2026, 12, 14));
        result.Items.Where(i => i.Source != PilotToday.VoiceCheckSource).Should().OnlyContain(i => i.ReleaseName == null);
    }

    [Fact]
    public void Checks_that_cannot_be_entered_yet_say_so_never_zero()
    {
        var count = PilotToday.Items(Inputs()).Counts.Single(c => c.Kind == PilotTodayKind.ResearchCheckDue);
        count.Count.Should().BeNull();
        count.NotMeasuredReason.Should().Be(PilotToday.ChecksNotRecordedYet);
    }

    // ---- Alerts -----------------------------------------------------------------------------------------------------------

    [Fact]
    public void Urgent_problems_and_farmers_to_contact_come_from_the_first_two_alert_rows_only()
    {
        var alerts = new[]
        {
            Alert(PilotAlerts.DoubleMoneyKey, PilotAlerts.TrustBroken, A),
            Alert(PilotAlerts.SignInFailedKey, PilotAlerts.FarmerStuck, A, B),
            Alert(PilotAlerts.Quiet3Key, PilotAlerts.Friction, B),
            PilotAlerts.EventsNotRecorded(new PilotEventStoreState(new DateOnly(2026, 12, 1), false, false, [])),
            PilotAlerts.LostOnPhone(),
        };

        var result = PilotToday.Items(Inputs(alerts: alerts));

        result.Items.Where(i => i.Kind == PilotTodayKind.UrgentProblem).Select(i => (i.Source, i.FarmId)).Should().Equal(
            (PilotAlerts.DoubleMoneyKey, (Guid?)A), (PilotAlerts.EventsNotRecordedKey, (Guid?)null));
        result.Items.Where(i => i.Kind == PilotTodayKind.FarmerToContact).Select(i => i.FarmId).Should().Equal(A, B);
        result.Items.Should().NotContain(i => i.Source == PilotAlerts.Quiet3Key, "Friction alerts are not Today items");
        result.Items.Should().NotContain(i => i.Source == PilotAlerts.LostOnPhoneKey, "a not-measured alert is not open");
        result.Items.Should().OnlyContain(i => i.OwnerPersonId == null && i.LatestActionId == null, "no owner yet");
    }

    [Fact]
    public void An_alert_closed_on_an_earlier_day_comes_back_while_it_is_still_open()
    {
        var alert = Alert(PilotAlerts.SignInFailedKey, PilotAlerts.FarmerStuck, A);
        var key = PilotToday.Key(PilotAlerts.SignInFailedKey, A);
        var take = Action(key, A, PilotActionStatus.Open, null, Ist(12, 16, 9));
        var done = Action(key, A, PilotActionStatus.Done, "Helped him sign in.", Ist(12, 16, 10), take.Id);

        PilotToday.Items(Inputs(Ist(12, 16, 18), alerts: [alert], actions: [take, done])).Items
            .Should().NotContain(i => i.ItemKey == key, "closed today");
        var back = PilotToday.Items(Inputs(alerts: [alert], actions: [take, done])).Items.Single(i => i.ItemKey == key);
        back.OwnerPersonId.Should().BeNull("a new day, the alert is still open: nobody has it yet");
        back.LatestActionId.Should().Be(done.Id, "taking it again continues the same history");
    }

    [Fact]
    public void An_owner_who_left_the_team_shows_as_no_owner()
    {
        var alert = Alert(PilotAlerts.SignInFailedKey, PilotAlerts.FarmerStuck, A);
        var key = PilotToday.Key(PilotAlerts.SignInFailedKey, A);
        var take = Action(key, A, PilotActionStatus.Open, null, Ist(12, 17, 9), owner: G("9e99"));

        PilotToday.Items(Inputs(alerts: [alert], actions: [take])).Items.Single().OwnerPersonId.Should().BeNull();
    }

    [Fact]
    public void Item_keys_read_back()
    {
        PilotToday.TryParseKey(PilotToday.Key(PilotAlerts.SignInFailedKey, A), out var source, out var farm).Should().BeTrue();
        (source, farm).Should().Be((PilotAlerts.SignInFailedKey, (Guid?)A));
        PilotToday.TryParseKey(PilotToday.Key(PilotAlerts.EventsNotRecordedKey, null), out _, out farm).Should().BeTrue();
        farm.Should().BeNull();
        PilotToday.TryParseKey(PilotToday.Key(PilotToday.FollowUpSource, G("ee02")), out source, out farm).Should().BeTrue();
        (source, farm).Should().Be((PilotToday.FollowUpSource, (Guid?)null));

        PilotToday.TryParseKey("visit/all", out _, out _).Should().BeFalse("a visit always names its farm");
        PilotToday.TryParseKey("alert.quiet4/" + A, out _, out _).Should().BeFalse();
        PilotToday.TryParseKey("anything", out _, out _).Should().BeFalse();
    }

    // ---- Actions ----------------------------------------------------------------------------------------------------------

    [Fact]
    public async Task Action_needs_owner_and_due_date()
    {
        var store = new MemoryActionStore(A);
        var handler = Handler(store);
        var key = PilotToday.Key(PilotToday.VisitSource, A);

        var noOwner = await handler.HandleAsync(new AddPilotActionCommand(StaffUser, key, A, Guid.Empty, Today, "open", null));
        noOwner.Error.Code.Should().Be(PilotAction.OwnerRequired);
        noOwner.Error.Description.Should().Be("Every item needs an owner.");

        var noDue = await handler.HandleAsync(new AddPilotActionCommand(StaffUser, key, A, Sunita.Id, null, "open", null));
        noDue.Error.Code.Should().Be(PilotAction.DueRequired);
        noDue.Error.Description.Should().Be("Every item needs a due date.");

        var notOnTeam = await handler.HandleAsync(new AddPilotActionCommand(StaffUser, key, A, G("9e99"), Today, "open", null));
        notOnTeam.Error.Code.Should().Be(AddPilotActionHandler.OwnerNotOnTeam);

        var closeWithoutWords = await handler.HandleAsync(new AddPilotActionCommand(StaffUser, key, A, Sunita.Id, Today, "done", " "));
        closeWithoutWords.Error.Code.Should().Be(PilotAction.ResolutionRequired);

        store.Rows.Should().BeEmpty("a refused action writes nothing");
        store.FarmChecks.Should().Be(0, "a refusal is decided before any cross-farm read");
    }

    [Fact]
    public async Task An_item_key_must_match_its_farm_and_be_one_the_list_raises()
    {
        var store = new MemoryActionStore(A, B);
        var handler = Handler(store);

        (await handler.HandleAsync(new AddPilotActionCommand(StaffUser, PilotToday.Key(PilotToday.VisitSource, A), B, Sunita.Id, Today, "open", null)))
            .Error.Code.Should().Be(AddPilotActionHandler.ItemFarmMismatch);
        (await handler.HandleAsync(new AddPilotActionCommand(StaffUser, "call/" + A, A, Sunita.Id, Today, "open", null)))
            .Error.Code.Should().Be(AddPilotActionHandler.ItemUnknown);
        (await handler.HandleAsync(new AddPilotActionCommand(StaffUser, PilotToday.Key(PilotAlerts.EventsNotRecordedKey, null), A, Sunita.Id, Today, "open", null)))
            .Error.Code.Should().Be(AddPilotActionHandler.ItemFarmMismatch, "an item about the whole system has no farm");
        (await handler.HandleAsync(new AddPilotActionCommand(StaffUser, PilotToday.Key(PilotToday.VisitSource, A), A, Sunita.Id, Today, "closed", null)))
            .Error.Code.Should().Be(AddPilotActionHandler.WordUnknown);
        store.Rows.Should().BeEmpty();
    }

    [Fact]
    public async Task A_second_take_follows_the_first_and_never_forks()
    {
        var store = new MemoryActionStore(A);
        var handler = Handler(store);
        var key = PilotToday.Key(PilotAlerts.EventsNotRecordedKey, null);

        var first = await handler.HandleAsync(new AddPilotActionCommand(StaffUser, key, null, Sunita.Id, Today, "open", null));
        var second = await handler.HandleAsync(new AddPilotActionCommand(StaffUser, key, null, Sunita.Id, Today.AddDays(1), "done", "Asked the orchestrator."));

        first.IsSuccess.Should().BeTrue();
        second.IsSuccess.Should().BeTrue();
        second.Value!.ReplacesActionId.Should().Be(first.Value!.ActionId);
        store.FarmChecks.Should().Be(0, "an item without a farm reads no farm");

        store.RaceNext = true;
        var raced = await handler.HandleAsync(new AddPilotActionCommand(StaffUser, key, null, Sunita.Id, Today, "open", null));
        raced.Error.Kind.Should().Be(ErrorKind.Conflict);
        raced.Error.Code.Should().Be(AddPilotActionHandler.ItemChanged);
    }

    // ---- The founder can Take (the CTO's decision of 15 Dec) ---------------------------------------------------------------

    [Fact]
    public void An_action_has_exactly_one_kind_of_owner()
    {
        var key = PilotToday.Key(PilotToday.VisitSource, A);
        PilotAction.Refusal(new PilotActionDraft(key, A, Sunita.Id, Today, PilotActionStatus.Open, null)).Should().BeNull("a team person");
        PilotAction.Refusal(new PilotActionDraft(key, A, null, Today, PilotActionStatus.Open, null, OwnerIsFounder: true))
            .Should().BeNull("the founder, with no person id");
        PilotAction.Refusal(new PilotActionDraft(key, A, Sunita.Id, Today, PilotActionStatus.Open, null, OwnerIsFounder: true))
            .Should().Be(PilotAction.OwnerTwoKinds, "never both kinds");
        PilotAction.Refusal(new PilotActionDraft(key, A, Guid.Empty, Today, PilotActionStatus.Open, null, OwnerIsFounder: true))
            .Should().Be(PilotAction.OwnerTwoKinds, "the founder's row names no person id at all, not even an empty one");
        PilotAction.Refusal(new PilotActionDraft(key, A, null, Today, PilotActionStatus.Open, null))
            .Should().Be(PilotAction.OwnerRequired, "never neither");
        PilotAction.Refusal(new PilotActionDraft(key, A, Guid.Empty, Today, PilotActionStatus.Open, null))
            .Should().Be(PilotAction.OwnerRequired);

        var founderRow = PilotAction.Record(
            Guid.NewGuid(), new PilotActionDraft(key, A, null, Today, PilotActionStatus.Open, null, OwnerIsFounder: true), Now, FounderUser, null);
        (founderRow.OwnerIsFounder, founderRow.OwnerPersonId).Should().Be((true, (Guid?)null));
        var personRow = PilotAction.Record(
            Guid.NewGuid(), new PilotActionDraft(key, A, Sunita.Id, Today, PilotActionStatus.Open, null), Now, StaffUser, null);
        (personRow.OwnerIsFounder, personRow.OwnerPersonId).Should().Be((false, (Guid?)Sunita.Id));
        FluentActions.Invoking(() => PilotAction.Record(Guid.NewGuid(),
                new PilotActionDraft(key, A, Sunita.Id, Today, PilotActionStatus.Open, null, OwnerIsFounder: true), Now, FounderUser, null))
            .Should().Throw<InvalidOperationException>();
    }

    [Fact]
    public async Task The_founder_takes_and_closes_an_item_as_the_founder()
    {
        var store = new MemoryActionStore(A);
        var handler = Handler(store, FounderUser);
        var key = PilotToday.Key(PilotToday.VisitSource, A);

        var take = await handler.HandleAsync(new AddPilotActionCommand(FounderUser, key, A, null, Today, "open", null, OwnerIsFounder: true));
        take.IsSuccess.Should().BeTrue(take.IsSuccess ? string.Empty : take.Error.Description);
        (take.Value!.OwnerIsFounder, take.Value.OwnerPersonId).Should().Be((true, (Guid?)null));

        var item = PilotToday.Items(Inputs(records: UsedDays(A, 8), actions: store.Rows)).Items.Single(i => i.ItemKey == key);
        (item.OwnerIsFounder, item.OwnerPersonId, item.LatestActionId).Should().Be((true, (Guid?)null, (Guid?)take.Value.ActionId));

        var done = await handler.HandleAsync(new AddPilotActionCommand(FounderUser, key, A, null, Today, "done", "Visited.", OwnerIsFounder: true));
        done.IsSuccess.Should().BeTrue();
        store.Rows.Select(r => (r.OwnerIsFounder, r.OwnerPersonId)).Should().Equal([(true, null), (true, null)],
            "Done keeps the founder as the owner");
        PilotToday.Items(Inputs(records: UsedDays(A, 8), actions: store.Rows)).Items.Should().NotContain(i => i.ItemKey == key);
    }

    [Fact]
    public async Task A_team_person_cannot_make_the_founder_the_owner_and_is_told_in_plain_words()
    {
        var store = new MemoryActionStore(A);
        var handler = Handler(store, FounderUser);
        var key = PilotToday.Key(PilotToday.VisitSource, A);

        var refused = await handler.HandleAsync(new AddPilotActionCommand(StaffUser, key, A, null, Today, "open", null, OwnerIsFounder: true));
        refused.Error.Code.Should().Be(AddPilotActionHandler.OwnerNotFounder);
        refused.Error.Kind.Should().Be(ErrorKind.Validation);
        refused.Error.Description.Should().Be("Only the founder can take an item for the founder. Take it as yourself instead.");

        var droppedAsFounder = await handler.HandleAsync(
            new AddPilotActionCommand(StaffUser, key, A, null, Today, "dropped", "Not ours.", OwnerIsFounder: true));
        droppedAsFounder.Error.Code.Should().Be(AddPilotActionHandler.OwnerNotFounder, "an item nobody has is never closed as the founder's");

        var both = await handler.HandleAsync(new AddPilotActionCommand(FounderUser, key, A, Sunita.Id, Today, "open", null, OwnerIsFounder: true));
        both.Error.Code.Should().Be(PilotAction.OwnerTwoKinds);
        both.Error.Description.Should().Be("An item has one owner: a person of the team or the founder, not both.");

        var seatGivenUp = await Handler(store).HandleAsync(new AddPilotActionCommand(FounderUser, key, A, null, Today, "open", null, OwnerIsFounder: true));
        seatGivenUp.Error.Code.Should().Be(AddPilotActionHandler.OwnerNotFounder, "with nobody in the Owner seat there is no founder to own it");

        store.Rows.Should().BeEmpty("a refused step writes nothing");
        store.FarmChecks.Should().Be(0, "every refusal is decided before the farm's audited read");
    }

    [Fact]
    public async Task A_team_person_closing_an_item_the_founder_has_keeps_the_founder()
    {
        var store = new MemoryActionStore(A);
        var key = PilotToday.Key(PilotToday.VisitSource, A);
        (await Handler(store, FounderUser)
            .HandleAsync(new AddPilotActionCommand(FounderUser, key, A, null, Today, "open", null, OwnerIsFounder: true))).IsSuccess.Should().BeTrue();

        var done = await Handler(store, FounderUser)
            .HandleAsync(new AddPilotActionCommand(StaffUser, key, A, null, Today, "done", "Called them.", OwnerIsFounder: true));

        done.IsSuccess.Should().BeTrue(done.IsSuccess ? string.Empty : done.Error.Description);
        store.Rows.Last().OwnerIsFounder.Should().BeTrue();
        store.Rows.Last().EnteredByUserId.Should().Be(StaffUser);
    }

    [Fact]
    public void An_item_the_founder_has_shows_no_owner_once_nobody_holds_the_owner_seat()
    {
        var key = PilotToday.Key(PilotToday.VisitSource, A);
        var taken = PilotAction.Record(
            Guid.NewGuid(), new PilotActionDraft(key, A, null, Today, PilotActionStatus.Open, null, OwnerIsFounder: true), Now, FounderUser, null);

        PilotToday.Items(Inputs(records: UsedDays(A, 8), actions: [taken])).Items.Single(i => i.ItemKey == key).OwnerIsFounder
            .Should().BeTrue();
        var noSeat = Inputs(records: UsedDays(A, 8), actions: [taken]) with { FounderHoldsSeat = false };
        var item = PilotToday.Items(noSeat).Items.Single(i => i.ItemKey == key);
        (item.OwnerIsFounder, item.OwnerPersonId).Should().Be((false, (Guid?)null), "as an owner who left the team shows as no owner");
    }

    // ---- No double posts: a step that repeats where the item stands is refused ---------------------------------------------

    [Fact]
    public async Task A_second_tap_that_repeats_where_the_item_stands_is_refused()
    {
        var store = new MemoryActionStore(A);
        var handler = Handler(store, FounderUser);
        var visit = PilotToday.Key(PilotToday.VisitSource, A);

        (await handler.HandleAsync(new AddPilotActionCommand(StaffUser, visit, A, Sunita.Id, Today, "open", null))).IsSuccess.Should().BeTrue();
        var takeAgain = await handler.HandleAsync(new AddPilotActionCommand(StaffUser, visit, A, Sunita.Id, Today, "open", null));
        takeAgain.Error.Kind.Should().Be(ErrorKind.Conflict);
        takeAgain.Error.Code.Should().Be(AddPilotActionHandler.NoChange);
        takeAgain.Error.Description.Should().Be(
            "This item already stands like this, so nothing was saved. The list now shows it as it is.");

        (await handler.HandleAsync(new AddPilotActionCommand(StaffUser, visit, A, Sunita.Id, Today, "done", "Visited."))).IsSuccess.Should().BeTrue();
        (await handler.HandleAsync(new AddPilotActionCommand(StaffUser, visit, A, Sunita.Id, Today, "done", "Visited.")))
            .Error.Code.Should().Be(AddPilotActionHandler.NoChange, "done twice");
        (await handler.HandleAsync(new AddPilotActionCommand(StaffUser, visit, A, Sunita.Id, Today, "dropped", "Not needed.")))
            .Error.Code.Should().Be(AddPilotActionHandler.NoChange, "a done item is not dropped after it");
        store.Rows.Should().HaveCount(2, "each repeat writes nothing");

        var profile = PilotToday.Key(PilotToday.ProfileCheckSource, A);
        (await handler.HandleAsync(new AddPilotActionCommand(FounderUser, profile, A, null, Today, "open", null, OwnerIsFounder: true)))
            .IsSuccess.Should().BeTrue();
        (await handler.HandleAsync(new AddPilotActionCommand(FounderUser, profile, A, null, Today, "open", null, OwnerIsFounder: true)))
            .Error.Code.Should().Be(AddPilotActionHandler.NoChange, "the founder's Take twice");
        (await handler.HandleAsync(new AddPilotActionCommand(StaffUser, profile, A, Sunita.Id, Today, "open", null)))
            .IsSuccess.Should().BeTrue("another owner is a change, not a repeat");
        store.FarmChecks.Should().Be(4, "a repeat is refused before the farm's audited read");
    }

    [Fact]
    public async Task An_alert_closed_on_an_earlier_day_and_back_today_can_be_closed_again()
    {
        var store = new MemoryActionStore(A);
        var key = PilotToday.Key(PilotAlerts.EventsNotRecordedKey, null);
        var yesterday = HandlerAt(store, Now.AddDays(-1));
        (await yesterday.HandleAsync(new AddPilotActionCommand(StaffUser, key, null, Sunita.Id, Today.AddDays(-1), "open", null))).IsSuccess.Should().BeTrue();
        (await yesterday.HandleAsync(new AddPilotActionCommand(StaffUser, key, null, Sunita.Id, Today.AddDays(-1), "done", "Fixed."))).IsSuccess.Should().BeTrue();
        (await yesterday.HandleAsync(new AddPilotActionCommand(StaffUser, key, null, Sunita.Id, Today.AddDays(-1), "dropped", "Again.")))
            .Error.Code.Should().Be(AddPilotActionHandler.NoChange, "the same day it is still closed");

        var dropped = await Handler(store).HandleAsync(new AddPilotActionCommand(StaffUser, key, null, Sunita.Id, Today, "dropped", "Seen again; not ours."));
        dropped.IsSuccess.Should().BeTrue("the alert is back on today's list, so closing it again is a change");
        PilotToday.ClosedItemComesBack(PilotToday.Key(PilotToday.VisitSource, A), Now.AddDays(-2), Now).Should().BeFalse("only an alert comes back");
    }

    // ---- helpers ----------------------------------------------------------------------------------------------------------

    private static AddPilotActionHandler Handler(MemoryActionStore store, params PilotResearchEvent[] events) =>
        new(store, new PeopleStore(Sunita), new EventStore(events), new FixedClock(Now));

    /// <summary>A handler whose Platform Owner seat is held by <paramref name="founder"/>.</summary>
    private static AddPilotActionHandler Handler(MemoryActionStore store, Guid founder) =>
        new(store, new PeopleStore(Sunita) { Founders = [founder] }, new EventStore(), new FixedClock(Now));

    /// <summary>A handler counting at <paramref name="at"/> (nobody in the Owner seat).</summary>
    private static AddPilotActionHandler HandlerAt(MemoryActionStore store, DateTime at) =>
        new(store, new PeopleStore(Sunita), new EventStore(), new FixedClock(at));

    private static PilotFarmProfile Profile(Guid farm, DateTime enteredAtUtc, bool yes) =>
        PilotFarmProfile.Record(Guid.NewGuid(),
            new PilotFarmProfileDraft(farm, PilotResearchEvent.IstDay(enteredAtUtc), yes,
                yes ? PilotFarmProfileAnswers.None with { MainCropAndStage = "Example: grapes" } : PilotFarmProfileAnswers.None),
            enteredAtUtc, StaffUser, null);

    private static PilotTodayInputs Inputs(
        DateTime? at = null,
        IReadOnlyList<PilotAlert>? alerts = null,
        IReadOnlyList<PilotRecord>? records = null,
        IReadOnlyList<PilotResearchEvent>? events = null,
        IReadOnlyList<PilotAction>? actions = null,
        IReadOnlySet<Guid>? profiles = null,
        IReadOnlyList<PilotReleaseNeedingCheck>? releases = null) =>
        new(Farms, at ?? Now, alerts ?? [], records ?? [], 0, events ?? [], actions ?? [], [Sunita], profiles, releases);

    /// <summary>One saved real record on each of the first <paramref name="days"/> India days from the start day.</summary>
    private static IReadOnlyList<PilotRecord> UsedDays(Guid farm, int days)
    {
        var start = Farms.Single(f => f.FarmId == farm).StartDay;
        return Enumerable.Range(0, days).SelectMany(d => new[] { Rec(farm, start.AddDays(d)), Rec(farm, start.AddDays(d)) }).ToList();
    }

    private static PilotRecord Rec(Guid farm, DateOnly phoneDay, bool practice = false, bool saved = true)
    {
        var receipt = Ist(phoneDay.Month, phoneDay.Day, 19);
        return new PilotRecord(farm, Guid.NewGuid(), phoneDay, receipt, phoneDay, PilotPhoneTimeSource.Phone, null, receipt,
            Tried: true, Saved: saved, ConfirmedSelf: false, ConfirmedOther: false, Practice: practice, NoFarmWork: false, null);
    }

    private static PilotResearchEvent Event(
        Guid farm, DateOnly day, PilotEventKind kind, DateOnly? followUpDue = null, Guid? followUpOwner = null, Guid? replaces = null) =>
        PilotResearchEvent.Record(
            Guid.NewGuid(),
            new PilotResearchEventDraft(farm, day, kind, null, PilotAppPart.None, null, PilotEventReason.NotEstablished, null,
                PilotHelped.NotSeen, "Example: made-up event.", followUpDue is null ? null : "Example: call again.")
            {
                FollowUpDue = followUpDue,
                FollowUpOwnerUserId = followUpOwner,
            },
            Ist(day.Month, day.Day, 20),
            Staff,
            replaces);

    private static PilotAlert Alert(string key, string row, params Guid[] farms) =>
        new(key, row, PilotAlertShows.Counted, farms, null, false, 0, null, new Dictionary<string, string>());

    private static PilotAction Action(
        string key, Guid? farm, PilotActionStatus status, string? resolution, DateTime at, Guid? replaces = null, Guid? owner = null) =>
        PilotAction.Record(Guid.NewGuid(), new PilotActionDraft(key, farm, owner ?? Sunita.Id, Today, status, resolution), at, StaffUser, replaces);

    private static ControlRoomPerson Person(Guid id, string phone, string name, Guid userId)
    {
        var person = ControlRoomPerson.Add(id, phone, name, ControlRoomRole.FieldOperator, [ControlRoomTicks.MyVisits], Staff, Ist(12, 1, 9));
        person.BindTo(userId, G("5e01"), Ist(12, 1, 10));
        return person;
    }

    /// <summary>A UTC instant at the given India wall-clock time in 2026.</summary>
    private static DateTime Ist(int month, int day, int hour) =>
        new DateTime(2026, month, day, hour, 0, 0, DateTimeKind.Utc).AddMinutes(-330);

    private static Guid G(string tail) => Guid.Parse("7015" + tail.PadLeft(28, '0'));

    private sealed class FixedClock(DateTime now) : IClock
    {
        public DateTime UtcNow => now;
    }

    /// <summary>The append-only store in memory: one first row per item, one follower per row, nothing ever changed.</summary>
    private sealed class MemoryActionStore(params Guid[] farms) : IPilotActionStore
    {
        public List<PilotAction> Rows { get; } = [];

        public int FarmChecks { get; private set; }

        public bool RaceNext { get; set; }

        public Task<bool> FarmExistsAsync(Guid farmId, Guid adminUserId, CancellationToken ct)
        {
            FarmChecks++;
            return Task.FromResult(farms.Contains(farmId));
        }

        public Task<PilotAction?> LatestForItemAsync(string itemKey, CancellationToken ct) =>
            Task.FromResult(PilotToday.Latest(Rows).TryGetValue(itemKey, out var a) ? a : null);

        public Task<bool> TryAddAsync(PilotAction action, CancellationToken ct)
        {
            if (RaceNext)
            {
                RaceNext = false;
                return Task.FromResult(false);
            }

            var fork = action.ReplacesActionId is { } r
                ? Rows.Any(x => x.ReplacesActionId == r)
                : Rows.Any(x => x.ItemKey == action.ItemKey && x.ReplacesActionId is null);
            if (fork)
            {
                return Task.FromResult(false);
            }

            Rows.Add(action);
            return Task.FromResult(true);
        }

        public Task<IReadOnlyList<PilotAction>> ListAsync(CancellationToken ct) => Task.FromResult<IReadOnlyList<PilotAction>>(Rows);
    }

    private sealed class PeopleStore(params ControlRoomPerson[] people) : IControlRoomStore
    {
        public Task<ControlRoomPerson?> GetAsync(Guid personId, CancellationToken ct) =>
            Task.FromResult(people.FirstOrDefault(p => p.Id == personId));

        public Task<IReadOnlyList<ControlRoomPerson>> ListActiveAsync(CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<ControlRoomPerson>>(people.Where(p => p.IsActive).ToList());

        public Task<ControlRoomPerson?> FindActiveByUserAsync(Guid userId, CancellationToken ct) => throw new NotSupportedException();
        public Task<ControlRoomPerson?> FindActiveByPhoneAsync(string phoneE164, CancellationToken ct) => throw new NotSupportedException();
        public Task<Guid> PlatformOrganizationIdAsync(CancellationToken ct) => throw new NotSupportedException();
        /// <summary>Who holds the Platform Owner seat (the founder); nobody unless a test says so.</summary>
        public Guid[] Founders { get; init; } = [];

        public Task<IReadOnlyList<Guid>> PlatformOwnerUserIdsAsync(CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<Guid>>(Founders);
        public Task<ShramSafal.Domain.Organizations.OrganizationMembership?> ActivePlatformSeatOfAsync(Guid userId, CancellationToken ct) => throw new NotSupportedException();
        public void Add(ControlRoomPerson person) => throw new NotSupportedException();
        public void AddSeat(ShramSafal.Domain.Organizations.OrganizationMembership seat) => throw new NotSupportedException();
        public void Record(ControlRoomHistoryEntry entry) => throw new NotSupportedException();
        public Task SaveChangesAsync(CancellationToken ct) => throw new NotSupportedException();
    }

    private sealed class EventStore(params PilotResearchEvent[] events) : IPilotResearchEventStore
    {
        public Task<PilotResearchEvent?> FindAsync(Guid eventId, CancellationToken ct) =>
            Task.FromResult(events.FirstOrDefault(e => e.Id == eventId));

        public Task<PilotFarmCheck> CheckFarmAsync(Guid farmId, Guid? recordId, Guid adminUserId, CancellationToken ct) => throw new NotSupportedException();
        public Task<bool> IsReplacedAsync(Guid eventId, CancellationToken ct) => throw new NotSupportedException();
        public Task<bool> TryAddAsync(PilotResearchEvent researchEvent, CancellationToken ct) => throw new NotSupportedException();
        public Task<IReadOnlyList<PilotResearchEvent>> ListForFarmsAsync(IReadOnlyCollection<Guid> farmIds, DateOnly fromDay, CancellationToken ct) => throw new NotSupportedException();
        public Task<int?> RedactWordsAsync(Guid eventId, Guid adminUserId, DateTime nowUtc, CancellationToken ct) => throw new NotSupportedException();
    }
}
