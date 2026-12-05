using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Schedules.MigrateSchedule;
using ShramSafal.Domain.Attachments;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Crops;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Finance;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Planning;
using ShramSafal.Domain.Schedules;
using Xunit;

namespace ShramSafal.Domain.Tests.Schedules;

/// <summary>
/// Phase 3 MIS — MigrateScheduleHandler covers invariant I-15 and (lane L8b-3, "3 + 1", replacing I-14) the places rule:
///   - Happy path: prev → Migrated, new → Active, migration event recorded,
///     all domain writes before the single SaveChanges boundary.
///   - No active subscription → failure (nothing to migrate).
///   - Sequential migrations of one followed schedule: each call migrates the currently
///     Active subscription and the system always has exactly one Active row
///     for (plot, cropKey, cycle) afterwards.
///   - Lost race: if prev was already Migrated by another actor before this
///     handler's Active lookup ran, we fail cleanly with no SaveChanges and
///     no analytics emitted. DB-level enforcement for truly simultaneous
///     writes is the partial unique index on (plot_id, crop_id, crop_cycle_id)
///     WHERE state = 'Active', validated by Infrastructure integration tests.
/// </summary>
public sealed class MigrateScheduleHandlerTests
{
    private static readonly FarmId FarmIdVal = new(Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"));
    private static readonly Guid PlotIdVal = Guid.Parse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
    private static readonly Guid CycleIdVal = Guid.Parse("cccccccc-cccc-cccc-cccc-cccccccccccc");
    private static readonly Guid ActorIdVal = Guid.Parse("dddddddd-dddd-dddd-dddd-dddddddddddd");
    private static readonly DateTime Now = new(2026, 4, 19, 12, 0, 0, DateTimeKind.Utc);

    [Fact]
    public async Task HandleAsync_HappyPath_MigratesAtomically()
    {
        var repo = BuildRepoWithBasics();
        var prevTemplate = BuildPublishedTemplate("grapes", "v1");
        var newTemplate = BuildPublishedTemplate("grapes", "v2");
        repo.Templates[prevTemplate.TemplateId] = prevTemplate;
        repo.Templates[newTemplate.TemplateId] = newTemplate;

        var prev = ScheduleSubscription.Adopt(
            Guid.Parse("eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee"),
            FarmIdVal, PlotIdVal, CycleIdVal, "grapes",
            prevTemplate.TemplateId, prevTemplate.VersionTag, Now.AddDays(-10));
        repo.Subscriptions.Add(prev);

        var analytics = new CapturingAnalyticsWriter();
        var handler = CreateHandler(repo, analytics,
            newSubIdSeed: Guid.Parse("ffffffff-ffff-ffff-ffff-ffffffffffff"),
            migrationIdSeed: Guid.Parse("11111111-2222-3333-4444-555555555555"));

        var result = await handler.HandleAsync(new MigrateScheduleCommand(
            FarmId: FarmIdVal.Value,
            PlotId: PlotIdVal,
            CropCycleId: CycleIdVal,
            NewScheduleTemplateId: newTemplate.Id,
            Reason: ScheduleMigrationReason.BetterFit,
            ActorUserId: ActorIdVal,
            ReasonText: "Moving to v2 after weather shift"));

        Assert.True(result.IsSuccess);
        Assert.Equal("Active", result.Value.State);
        Assert.Equal(newTemplate.Id, result.Value.ScheduleTemplateId);
        Assert.Equal(prev.Id, result.Value.MigratedFromSubscriptionId);

        // Prev transitioned to Migrated in-memory.
        Assert.Equal(ScheduleSubscriptionState.Migrated, prev.State);
        Assert.Equal(ScheduleMigrationReason.BetterFit, prev.MigrationReason);
        Assert.NotNull(prev.MigratedToSubscriptionId);
        Assert.Equal(result.Value.Id, prev.MigratedToSubscriptionId!.Value.Value);

        // Two subscriptions now exist (prev Migrated + new Active).
        Assert.Equal(2, repo.Subscriptions.Count);
        Assert.Single(repo.MigrationEvents);
        Assert.Equal(prev.Id, repo.MigrationEvents[0].PrevSubscriptionId.Value);
        Assert.Equal(result.Value.Id, repo.MigrationEvents[0].NewSubscriptionId.Value);

        // Audit + single SaveChanges commit.
        Assert.Single(repo.AuditEvents);
        Assert.Equal("Migrated", repo.AuditEvents[0].Action);
        Assert.Equal(1, repo.SaveCalls);

        // Analytics emitted after the tx.
        Assert.Single(analytics.Events);
        Assert.Equal(AnalyticsEventType.ScheduleMigrated, analytics.Events[0].EventType);
    }

    [Fact]
    public async Task HandleAsync_NoActiveSubscription_ReturnsSubscriptionNotFound()
    {
        var repo = BuildRepoWithBasics();
        var newTemplate = BuildPublishedTemplate("grapes", "v2");
        repo.Templates[newTemplate.TemplateId] = newTemplate;

        var handler = CreateHandler(repo, new CapturingAnalyticsWriter());

        var result = await handler.HandleAsync(new MigrateScheduleCommand(
            FarmId: FarmIdVal.Value,
            PlotId: PlotIdVal,
            CropCycleId: CycleIdVal,
            NewScheduleTemplateId: newTemplate.Id,
            Reason: ScheduleMigrationReason.BetterFit,
            ActorUserId: ActorIdVal));

        Assert.True(result.IsFailure);
        Assert.Equal(ShramSafalErrors.ScheduleSubscriptionNotFound, result.Error);
        Assert.Empty(repo.MigrationEvents);
        Assert.Equal(0, repo.SaveCalls);
    }

    [Fact]
    public async Task HandleAsync_NewTemplateOfAnotherAccount_ReturnsTemplateNotFound()
    {
        var repo = BuildRepoWithBasics();
        var prevTemplate = BuildPublishedTemplate("grapes", "v1");
        var newTemplate = BuildTemplate("grapes", "v2", publish: false);
        repo.Templates[prevTemplate.TemplateId] = prevTemplate;
        repo.Templates[newTemplate.TemplateId] = newTemplate;

        var prev = ScheduleSubscription.Adopt(
            Guid.NewGuid(), FarmIdVal, PlotIdVal, CycleIdVal, "grapes",
            prevTemplate.TemplateId, prevTemplate.VersionTag, Now.AddDays(-5));
        repo.Subscriptions.Add(prev);

        var handler = CreateHandler(repo, new CapturingAnalyticsWriter());

        var result = await handler.HandleAsync(new MigrateScheduleCommand(
            FarmId: FarmIdVal.Value,
            PlotId: PlotIdVal,
            CropCycleId: CycleIdVal,
            NewScheduleTemplateId: newTemplate.Id,
            Reason: ScheduleMigrationReason.BetterFit,
            ActorUserId: ActorIdVal));

        Assert.True(result.IsFailure);
        Assert.Equal(ShramSafalErrors.ScheduleTemplateNotFound, result.Error);
        Assert.Equal(ScheduleSubscriptionState.Active, prev.State); // Unchanged.
        Assert.Empty(repo.MigrationEvents);
        Assert.Equal(0, repo.SaveCalls);
    }

    [Fact]
    public async Task HandleAsync_NewTemplateCropMismatch_ReturnsCropMismatch()
    {
        var repo = BuildRepoWithBasics();
        var prevTemplate = BuildPublishedTemplate("grapes", "v1");
        var newTemplate = BuildPublishedTemplate("onion", "v1");
        repo.Templates[prevTemplate.TemplateId] = prevTemplate;
        repo.Templates[newTemplate.TemplateId] = newTemplate;

        var prev = ScheduleSubscription.Adopt(
            Guid.NewGuid(), FarmIdVal, PlotIdVal, CycleIdVal, "grapes",
            prevTemplate.TemplateId, prevTemplate.VersionTag, Now.AddDays(-5));
        repo.Subscriptions.Add(prev);

        var handler = CreateHandler(repo, new CapturingAnalyticsWriter());

        var result = await handler.HandleAsync(new MigrateScheduleCommand(
            FarmId: FarmIdVal.Value,
            PlotId: PlotIdVal,
            CropCycleId: CycleIdVal,
            NewScheduleTemplateId: newTemplate.Id,
            Reason: ScheduleMigrationReason.SwitchedCropVariety,
            ActorUserId: ActorIdVal));

        Assert.True(result.IsFailure);
        Assert.Equal(ShramSafalErrors.ScheduleTemplateCropMismatch, result.Error);
        Assert.Equal(ScheduleSubscriptionState.Active, prev.State);
        Assert.Equal(0, repo.SaveCalls);
    }

    [Fact]
    public async Task HandleAsync_SequentialMigrations_PreserveI14()
    {
        // Two consecutive migrations on the same (plot, cropKey, cycle).
        // After each migration the system must still have exactly one Active
        // subscription (I-14). The second migration targets yet another
        // published template and must migrate the *newly active* subscription
        // produced by the first call, not the original prev (which is now
        // Migrated). This proves the handler re-fetches Active fresh each
        // call and never stamps two Active rows for the same key.
        //
        // True simultaneous writes (both handlers loading prev before either
        // commits) are defended by the DB partial unique index on
        // (plot_id, crop_id, crop_cycle_id) WHERE state = 'Active' — that
        // layer is validated by the Infrastructure integration tests, not
        // here.
        var repo = BuildRepoWithBasics();
        var prevTemplate = BuildPublishedTemplate("grapes", "v1");
        var midTemplate = BuildPublishedTemplate("grapes", "v2");
        var newTemplate = BuildPublishedTemplate("grapes", "v3");
        repo.Templates[prevTemplate.TemplateId] = prevTemplate;
        repo.Templates[midTemplate.TemplateId] = midTemplate;
        repo.Templates[newTemplate.TemplateId] = newTemplate;

        var prev = ScheduleSubscription.Adopt(
            Guid.NewGuid(), FarmIdVal, PlotIdVal, CycleIdVal, "grapes",
            prevTemplate.TemplateId, prevTemplate.VersionTag, Now.AddDays(-10));
        repo.Subscriptions.Add(prev);

        var handler = CreateHandler(repo, new CapturingAnalyticsWriter());

        var first = await handler.HandleAsync(new MigrateScheduleCommand(
            FarmId: FarmIdVal.Value,
            PlotId: PlotIdVal,
            CropCycleId: CycleIdVal,
            NewScheduleTemplateId: midTemplate.Id,
            Reason: ScheduleMigrationReason.BetterFit,
            ActorUserId: ActorIdVal));

        var second = await handler.HandleAsync(new MigrateScheduleCommand(
            FarmId: FarmIdVal.Value,
            PlotId: PlotIdVal,
            CropCycleId: CycleIdVal,
            NewScheduleTemplateId: newTemplate.Id,
            Reason: ScheduleMigrationReason.SwitchedCropVariety,
            ActorUserId: ActorIdVal));

        Assert.True(first.IsSuccess);
        Assert.True(second.IsSuccess);

        // Exactly one Active subscription on the key (one schedule was followed all along).
        var activeSubs = repo.Subscriptions
            .Where(s => s.PlotId == PlotIdVal && s.CropKey == "grapes" && s.CropCycleId == CycleIdVal)
            .Where(s => s.State == ScheduleSubscriptionState.Active)
            .ToList();
        Assert.Single(activeSubs);
        Assert.Equal(newTemplate.Id, activeSubs[0].ScheduleTemplateId.Value);

        // Three subscriptions total (v1 Migrated, v2 Migrated, v3 Active) and
        // two migration events recorded.
        Assert.Equal(3, repo.Subscriptions.Count);
        Assert.Equal(2, repo.MigrationEvents.Count);
        Assert.Equal(2, repo.Subscriptions.Count(s => s.State == ScheduleSubscriptionState.Migrated));
    }

    [Fact]
    public async Task HandleAsync_PrevAlreadyMigratedByAnotherActor_ReturnsSubscriptionNotFound()
    {
        // Simulates the "losing side" of a concurrent migration race: operator A
        // already committed prev → Migrated before operator B's handler got to
        // the Active-lookup step. B must find no Active subscription and fail
        // cleanly with ScheduleSubscriptionNotFound (no SaveChanges, no
        // analytics). I-14 never breaks because B never creates a second
        // Active row.
        var repo = BuildRepoWithBasics();
        var newTemplate = BuildPublishedTemplate("grapes", "v2");
        repo.Templates[newTemplate.TemplateId] = newTemplate;

        // prev was Adopted then already Migrated (by a prior committed tx).
        var prev = ScheduleSubscription.Adopt(
            Guid.NewGuid(), FarmIdVal, PlotIdVal, CycleIdVal, "grapes",
            new ScheduleTemplateId(Guid.NewGuid()), "v1", Now.AddDays(-10));
        prev.Migrate(new ScheduleSubscriptionId(Guid.NewGuid()), ScheduleMigrationReason.BetterFit, Now.AddMinutes(-1));
        repo.Subscriptions.Add(prev);

        var analytics = new CapturingAnalyticsWriter();
        var handler = CreateHandler(repo, analytics);

        var result = await handler.HandleAsync(new MigrateScheduleCommand(
            FarmId: FarmIdVal.Value,
            PlotId: PlotIdVal,
            CropCycleId: CycleIdVal,
            NewScheduleTemplateId: newTemplate.Id,
            Reason: ScheduleMigrationReason.BetterFit,
            ActorUserId: ActorIdVal));

        Assert.True(result.IsFailure);
        Assert.Equal(ShramSafalErrors.ScheduleSubscriptionNotFound, result.Error);
        Assert.Equal(0, repo.SaveCalls);
        Assert.Empty(analytics.Events);
    }

    // ---------- Helpers ----------

    private static FakeMigrateRepo BuildRepoWithBasics()
    {
        var repo = new FakeMigrateRepo();
        var farm = Farm.Create(FarmIdVal, "Patil Farm", new UserId(ActorIdVal), Now.AddDays(-20));
        repo.Farms[FarmIdVal.Value] = farm;
        var plot = Plot.Create(PlotIdVal, FarmIdVal, "North Block", 2.5m, Now.AddDays(-20));
        repo.Plots[plot.Id] = plot;
        var cycle = CropCycle.Create(
            CycleIdVal, FarmIdVal, plot.Id, cropName: "Grapes", stage: "flowering",
            startDate: new DateOnly(2026, 3, 1), endDate: null, createdAtUtc: Now.AddDays(-15));
        repo.CropCycles[cycle.Id] = cycle;
        repo.FarmMembers.Add((FarmIdVal.Value, ActorIdVal));
        return repo;
    }

    // ------- lane L8b-3 (founder D-74, "3 + 1"): which one is switched, and where the new row sits -------

    private static ScheduleSubscription FollowingAt(LibraryTemplate template, short slot, ScheduleOrigin origin = ScheduleOrigin.Outside) =>
        ScheduleSubscription.Adopt(
            Guid.NewGuid(), FarmIdVal, PlotIdVal, CycleIdVal, "grapes", template.TemplateId, template.VersionTag,
            Now.AddDays(-10 + slot), null, origin, ScheduleCheckState.NotChecked, slot);

    private static MigrateScheduleCommand SwitchTo(LibraryTemplate to, Guid? from) => new(
        FarmId: FarmIdVal.Value,
        PlotId: PlotIdVal,
        CropCycleId: CycleIdVal,
        NewScheduleTemplateId: to.Id,
        Reason: ScheduleMigrationReason.BetterFit,
        ActorUserId: ActorIdVal,
        FromSubscriptionId: from);

    private static (FakeMigrateRepo Repo, List<ScheduleSubscription> Followed, List<LibraryTemplate> Templates) TwoFollowed()
    {
        var repo = BuildRepoWithBasics();
        var templates = new List<LibraryTemplate>();
        var followed = new List<ScheduleSubscription>();
        for (short slot = 1; slot <= 2; slot++)
        {
            var t = BuildPublishedTemplate("grapes", $"v{slot}");
            repo.Templates[t.TemplateId] = t;
            templates.Add(t);
            var sub = FollowingAt(t, slot);
            repo.Subscriptions.Add(sub);
            followed.Add(sub);
        }

        var target = BuildPublishedTemplate("grapes", "v9");
        repo.Templates[target.TemplateId] = target;
        templates.Add(target);
        return (repo, followed, templates);
    }

    [Fact]
    public async Task Migrate_with_fromSubscriptionId_switches_that_row_only_and_keeps_its_place()
    {
        var (repo, followed, templates) = TwoFollowed();

        var result = await CreateHandler(repo, new CapturingAnalyticsWriter()).HandleAsync(SwitchTo(templates[2], followed[1].Id));

        Assert.True(result.IsSuccess, result.IsFailure ? result.Error.Code : null);
        Assert.Equal(ScheduleSubscriptionState.Migrated, followed[1].State);
        Assert.Equal(ScheduleSubscriptionState.Active, followed[0].State);
        Assert.Equal((short?)2, result.Value.Slot);
        Assert.Equal(2, repo.Subscriptions.Count(s => s.State == ScheduleSubscriptionState.Active));
    }

    [Fact]
    public async Task Migrate_without_an_id_and_several_active_is_ScheduleChoiceNeeded_and_nothing_changes()
    {
        var (repo, followed, templates) = TwoFollowed();

        var result = await CreateHandler(repo, new CapturingAnalyticsWriter()).HandleAsync(SwitchTo(templates[2], null));

        Assert.Equal(ShramSafalErrors.ScheduleChoiceNeeded, result.Error);
        Assert.All(followed, s => Assert.Equal(ScheduleSubscriptionState.Active, s.State));
        Assert.Equal(0, repo.SaveCalls);
        Assert.Empty(repo.MigrationEvents);
    }

    [Fact]
    public async Task Migrate_naming_a_row_that_is_not_active_here_is_ScheduleChangedElsewhere()
    {
        var (repo, followed, templates) = TwoFollowed();

        var result = await CreateHandler(repo, new CapturingAnalyticsWriter()).HandleAsync(SwitchTo(templates[2], Guid.NewGuid()));

        Assert.Equal(ShramSafalErrors.ScheduleChangedElsewhere, result.Error);
        Assert.All(followed, s => Assert.Equal(ScheduleSubscriptionState.Active, s.State));
        Assert.Equal(0, repo.SaveCalls);
    }

    [Fact]
    public async Task Migrate_to_a_schedule_already_followed_in_another_place_is_ScheduleAlreadyAdopted()
    {
        var (repo, followed, templates) = TwoFollowed();

        var result = await CreateHandler(repo, new CapturingAnalyticsWriter()).HandleAsync(SwitchTo(templates[1], followed[0].Id));

        Assert.Equal(ShramSafalErrors.ScheduleAlreadyAdopted, result.Error);
        Assert.Equal(ScheduleSubscriptionState.Active, followed[0].State);
        Assert.Equal(0, repo.SaveCalls);
    }

    [Fact]
    public async Task Migrate_when_the_place_is_lost_to_a_rival_at_save_is_ScheduleChangedElsewhere()
    {
        var (repo, followed, templates) = TwoFollowed();
        repo.PlaceTakenOnSave = true;

        var result = await CreateHandler(repo, new CapturingAnalyticsWriter()).HandleAsync(SwitchTo(templates[2], followed[0].Id));

        Assert.Equal(ShramSafalErrors.ScheduleChangedElsewhere, result.Error);
    }


    // ------- spec: plr-d10 (register S4 slice 2, D-205): the plot's records over several plots are worked out again -------

    [Fact]
    public async Task Switching_works_the_plots_shared_records_out_again_after_the_save_and_a_lost_switch_does_not()
    {
        var (repo, followed, templates) = TwoFollowed();
        var savesWhenAsked = -1;
        var asked = new ShramSafal.Domain.Tests.Logs.PlotEntryWorld.RecordingPlotEntries { OnAsked = () => savesWhenAsked = repo.SaveCalls };
        var handler = new MigrateScheduleHandler(
            repo, new SequentialIdGenerator(), new FixedClock(Now), new AllowEntitlementPolicy(), new CapturingAnalyticsWriter(), asked);

        var switched = await handler.HandleAsync(SwitchTo(templates[2], followed[0].Id));

        Assert.True(switched.IsSuccess, switched.IsFailure ? switched.Error.Code : null);
        Assert.Equal([(FarmIdVal.Value, PlotIdVal)], asked.PlotsAsked);
        Assert.Equal(1, savesWhenAsked);

        var (rivalRepo, rivalFollowed, rivalTemplates) = TwoFollowed();
        rivalRepo.PlaceTakenOnSave = true;
        var untouched = new ShramSafal.Domain.Tests.Logs.PlotEntryWorld.RecordingPlotEntries();
        var lost = await new MigrateScheduleHandler(
                rivalRepo, new SequentialIdGenerator(), new FixedClock(Now), new AllowEntitlementPolicy(), new CapturingAnalyticsWriter(),
                untouched)
            .HandleAsync(SwitchTo(rivalTemplates[2], rivalFollowed[0].Id));

        Assert.Equal(ShramSafalErrors.ScheduleChangedElsewhere, lost.Error);
        Assert.Empty(untouched.PlotsAsked);
    }

    // spec: plr-d10 register S4 slice 2 (CTO ruling 5 Dec, R006 and R007)
    [Fact]
    public async Task Switching_keeps_the_farmers_decision_time_on_both_rows_and_works_the_records_out_last()
    {
        var (repo, followed, templates) = TwoFollowed();
        var analytics = new CapturingAnalyticsWriter();
        var eventsWhenAsked = -1;
        using var caller = new CancellationTokenSource();
        var asked = new ShramSafal.Domain.Tests.Logs.PlotEntryWorld.RecordingPlotEntries();
        asked.OnAsked = () => { eventsWhenAsked = analytics.Events.Count; caller.Cancel(); };
        var handler = new MigrateScheduleHandler(
            repo, new SequentialIdGenerator(), new FixedClock(Now), new AllowEntitlementPolicy(), analytics, asked);

        var switched = await handler.HandleAsync(SwitchTo(templates[2], followed[0].Id) with { DecidedAtUtc = Now.AddDays(-2) }, caller.Token);

        Assert.True(switched.IsSuccess, switched.IsFailure ? switched.Error.Code : null);
        Assert.Equal(Now.AddDays(-2), followed[0].StateDecidedAtUtc);
        Assert.Equal(Now.AddDays(-2), repo.Subscriptions.Single(s => s.Id == switched.Value.Id).AdoptionDecidedAtUtc);
        Assert.Equal(1, eventsWhenAsked);
    }

    // A switch "decided" before the row it replaces was taken up contradicts itself: neither row keeps it, so the two never overlap.
    [Fact]
    public async Task A_switch_decided_before_the_replaced_row_was_taken_up_leaves_both_rows_on_the_servers_time()
    {
        var (repo, followed, templates) = TwoFollowed();

        var switched = await CreateHandler(repo, new CapturingAnalyticsWriter())
            .HandleAsync(SwitchTo(templates[2], followed[0].Id) with { DecidedAtUtc = Now.AddDays(-20) });

        Assert.True(switched.IsSuccess, switched.IsFailure ? switched.Error.Code : null);
        Assert.Null(followed[0].StateDecidedAtUtc);
        Assert.Null(repo.Subscriptions.Single(s => s.Id == switched.Value.Id).AdoptionDecidedAtUtc);
    }

    // CTO ruling 5 Dec: a switch that names no day 0 carries the old one over - a copy, not something the farmer said.
    [Theory]
    [InlineData(null, "2026-03-05", false)]
    [InlineData("2026-03-20", "2026-03-20", true)]
    [InlineData("2026-03-05", "2026-03-05", true)] // naming the same day again is still naming it
    public async Task A_switch_states_a_day_zero_only_when_it_names_one(string? named, string stored, bool states)
    {
        var repo = BuildRepoWithBasics();
        var old = BuildPublishedTemplate("grapes", "v1");
        var next = BuildPublishedTemplate("grapes", "v2");
        repo.Templates[old.TemplateId] = old;
        repo.Templates[next.TemplateId] = next;
        var prev = ScheduleSubscription.Adopt(
            Guid.NewGuid(), FarmIdVal, PlotIdVal, CycleIdVal, "grapes", old.TemplateId, old.VersionTag, Now.AddDays(-9),
            Day("2026-03-05"), ScheduleOrigin.Outside, ScheduleCheckState.NotChecked, 1);
        repo.Subscriptions.Add(prev);

        var switched = await CreateHandler(repo, new CapturingAnalyticsWriter())
            .HandleAsync(SwitchTo(next, prev.Id) with { ReferenceDate = named is null ? null : Day(named) });

        Assert.True(switched.IsSuccess, switched.IsFailure ? switched.Error.Code : null);
        var row = repo.Subscriptions.Single(s => s.Id == switched.Value.Id);
        Assert.Equal(Day(stored), row.ReferenceDate);
        Assert.Equal(states, row.StatesItsDayZero);
    }

    private static DateOnly Day(string iso) => DateOnly.ParseExact(iso, "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);

    private static LibraryTemplate BuildPublishedTemplate(string cropKey, string versionTag) =>
        BuildTemplate(cropKey, versionTag, publish: true);

    private static LibraryTemplate BuildTemplate(string cropKey, string versionTag, bool publish) =>
        BuildLibraryTemplate(cropKey, versionTag, publish);

    /// <summary>lane L8b-1 — a library schedule ROW (ssf.schedule_templates) as the handlers now adopt it.</summary>
    private sealed record LibraryTemplate(ScheduleTemplate Row, string VersionTag)
    {
        public Guid Id => Row.Id;
        public ScheduleTemplateId TemplateId => new(Row.Id);
    }

    /// <summary>
    /// A library row named the way the library reads its crop ("grapes - v1" → Grapes). <paramref name="publish"/> false:
    /// another account's PRIVATE schedule (the library has no "unpublished" — it lists every row; what a caller may not
    /// adopt is a schedule he may not see).
    /// </summary>
    private static LibraryTemplate BuildLibraryTemplate(string cropKey, string versionTag, bool publish)
    {
        var row = ScheduleTemplate.Create(
            Guid.NewGuid(), $"{cropKey} - {versionTag}", "flowering", Now.AddDays(-30),
            createdByUserId: publish ? null : new UserId(Guid.Parse("99999999-9999-9999-9999-999999999999")),
            tenantScope: publish ? TenantScope.Public : TenantScope.Private);
        row.AddActivity(Guid.NewGuid(), "fertigation", 10);
        return new LibraryTemplate(row, versionTag);
    }

    private static MigrateScheduleHandler CreateHandler(
        FakeMigrateRepo repo,
        IAnalyticsWriter analytics,
        Guid? newSubIdSeed = null,
        Guid? migrationIdSeed = null)
    {
        var seeds = new List<Guid>();
        if (newSubIdSeed.HasValue) seeds.Add(newSubIdSeed.Value);
        if (migrationIdSeed.HasValue) seeds.Add(migrationIdSeed.Value);
        var ids = new SequentialIdGenerator(seeds.ToArray());
        var clock = new FixedClock(Now);
        return new MigrateScheduleHandler(repo, ids, clock, new AllowEntitlementPolicy(), analytics);
    }

    private sealed class FixedClock(DateTime now) : IClock
    {
        public DateTime UtcNow { get; } = now;
    }

    private sealed class SequentialIdGenerator(params Guid[] ids) : IIdGenerator
    {
        private readonly Queue<Guid> _queue = new(ids);
        public Guid New() => _queue.Count == 0 ? Guid.NewGuid() : _queue.Dequeue();
    }

    private sealed class AllowEntitlementPolicy : IEntitlementPolicy
    {
        public Task<EntitlementDecision> EvaluateAsync(
            UserId userId, FarmId farmId, PaidFeature feature, CancellationToken ct = default) =>
            Task.FromResult(new EntitlementDecision(true, EntitlementReason.Allowed, null));
    }

    private sealed class CapturingAnalyticsWriter : IAnalyticsWriter
    {
        public List<AnalyticsEvent> Events { get; } = new();

        public Task EmitAsync(AnalyticsEvent analyticsEvent, CancellationToken cancellationToken = default)
        {
            Events.Add(analyticsEvent);
            return Task.CompletedTask;
        }

        public Task EmitManyAsync(IEnumerable<AnalyticsEvent> events, CancellationToken cancellationToken = default)
        {
            Events.AddRange(events);
            return Task.CompletedTask;
        }
    }

    private sealed class FakeMigrateRepo : IShramSafalRepository
    {
        public Dictionary<Guid, Farm> Farms { get; } = new();
        public Dictionary<Guid, Plot> Plots { get; } = new();
        public Dictionary<Guid, CropCycle> CropCycles { get; } = new();
        public Dictionary<ScheduleTemplateId, LibraryTemplate> Templates { get; } = new();
        public List<ScheduleSubscription> Subscriptions { get; } = new();
        public List<ScheduleMigrationEvent> MigrationEvents { get; } = new();
        public List<AuditEvent> AuditEvents { get; } = new();
        public HashSet<(Guid farmId, Guid userId)> FarmMembers { get; } = new();
        public int SaveCalls { get; private set; }

        // lane L8b-3 - the database refuses the save because a rival took the place.
        public bool PlaceTakenOnSave { get; set; }

        public Task<ScheduleSubscriptionSave> TrySaveScheduleSubscriptionAsync(CancellationToken ct = default)
        {
            if (PlaceTakenOnSave)
            {
                return Task.FromResult(ScheduleSubscriptionSave.PlaceTaken);
            }

            SaveCalls++;
            return Task.FromResult(ScheduleSubscriptionSave.Saved);
        }

        public Task<Farm?> GetFarmByIdAsync(Guid farmId, CancellationToken ct = default) =>
            Task.FromResult(Farms.TryGetValue(farmId, out var f) ? f : null);

        public Task<Plot?> GetPlotByIdAsync(Guid plotId, CancellationToken ct = default) =>
            Task.FromResult(Plots.TryGetValue(plotId, out var p) ? p : null);

        public Task<CropCycle?> GetCropCycleByIdAsync(Guid cropCycleId, CancellationToken ct = default) =>
            Task.FromResult(CropCycles.TryGetValue(cropCycleId, out var c) ? c : null);

        public Task<bool> IsUserMemberOfFarmAsync(Guid farmId, Guid userId, CancellationToken ct = default) =>
            Task.FromResult(FarmMembers.Contains((farmId, userId)));

        // lane L8b-1 — the compliance model is not the library: a handler that still read it would fail here.
        public Task<CropScheduleTemplate?> GetCropScheduleTemplateByIdAsync(
            ScheduleTemplateId templateId, CancellationToken ct = default) =>
            throw new NotSupportedException("adoption reads the library (ScheduleLibrary), never crop_schedule_templates");

        public Task<List<ScheduleTemplate>> GetScheduleTemplatesAsync(CancellationToken ct = default) =>
            Task.FromResult(Templates.Values.Select(t => t.Row).ToList());

        public Task<List<Guid>> GetFarmIdsForUserAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult(FarmMembers.Where(m => m.userId == userId).Select(m => m.farmId).ToList());

        // spec: plr-d10 lane L8b-3 - every Active subscription of the plot-season (the single read it replaces relied on I-14), by place.
        public Task<List<ScheduleSubscription>> GetActiveScheduleSubscriptionsAsync(
            Guid plotId, Guid cropCycleId, CancellationToken ct = default) =>
            Task.FromResult(Subscriptions
                .Where(s => s.PlotId == plotId && s.CropCycleId == cropCycleId && s.State == ScheduleSubscriptionState.Active)
                .OrderBy(s => s.Slot is null).ThenBy(s => s.Slot).ThenBy(s => s.AdoptedAtUtc).ThenBy(s => s.Id)
                .ToList());

        public Task AddScheduleSubscriptionAsync(ScheduleSubscription subscription, CancellationToken ct = default)
        {
            Subscriptions.Add(subscription);
            return Task.CompletedTask;
        }

        public Task AddScheduleMigrationEventAsync(ScheduleMigrationEvent migrationEvent, CancellationToken ct = default)
        {
            MigrationEvents.Add(migrationEvent);
            return Task.CompletedTask;
        }

        public Task AddAuditEventAsync(AuditEvent auditEvent, CancellationToken ct = default)
        {
            AuditEvents.Add(auditEvent);
            return Task.CompletedTask;
        }

        public Task SaveChangesAsync(CancellationToken ct = default)
        {
            SaveCalls++;
            return Task.CompletedTask;
        }

        // --- Unused — throw if accidentally called. ---
        public Task AddFarmAsync(Farm farm, CancellationToken ct = default) => throw new NotSupportedException();
        public Task AddFarmMembershipAsync(FarmMembership membership, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<FarmMembership?> GetFarmMembershipAsync(Guid farmId, Guid userId, CancellationToken ct = default) => throw new NotSupportedException();
        // lane L8b-1 — the schedule doors ask ScheduleChangeGate (founder D-73: the primary owner, or a PlanWork seat).
        public AppRole? Role { get; set; } = AppRole.PrimaryOwner;
        public Task<AppRole?> GetUserRoleForFarmAsync(Guid farmId, Guid userId, CancellationToken ct = default) => Task.FromResult(Role);
        public Task<bool> IsUserOwnerOfFarmAsync(Guid farmId, Guid userId, CancellationToken ct = default) => throw new NotSupportedException();
        public Task AddPlotAsync(Plot plot, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<List<Plot>> GetPlotsByFarmIdAsync(Guid farmId, CancellationToken ct = default) => throw new NotSupportedException();
        public Task AddCropCycleAsync(CropCycle cropCycle, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<List<CropCycle>> GetCropCyclesByPlotIdAsync(Guid plotId, CancellationToken ct = default) => throw new NotSupportedException();
        public Task AddDailyLogAsync(DailyLog log, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<DailyLog?> GetDailyLogByIdAsync(Guid dailyLogId, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<DailyLog?> GetDailyLogByIdempotencyKeyAsync(string idempotencyKey, CancellationToken ct = default) => throw new NotSupportedException();
        public Task AddCostEntryAsync(CostEntry costEntry, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<CostEntry?> GetCostEntryByIdAsync(Guid costEntryId, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<List<CostEntry>> GetCostEntriesByIdsAsync(IEnumerable<Guid> costEntryIds, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<List<CostEntry>> GetCostEntriesForDuplicateCheck(FarmId farmId, Guid? plotId, string category, DateTime since, CancellationToken ct = default) => throw new NotSupportedException();
        public Task AddFinanceCorrectionAsync(FinanceCorrection correction, CancellationToken ct = default) => throw new NotSupportedException();
        public Task AddDayLedgerAsync(DayLedger dayLedger, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<DayLedger?> GetDayLedgerByIdAsync(Guid dayLedgerId, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<DayLedger?> GetDayLedgerBySourceCostEntryIdAsync(Guid costEntryId, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<List<DayLedger>> GetDayLedgersForFarm(Guid farmId, DateOnly from, DateOnly to, CancellationToken ct = default) => throw new NotSupportedException();
        public Task AddAttachmentAsync(Attachment attachment, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<Attachment?> GetAttachmentByIdAsync(Guid attachmentId, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<List<Attachment>> GetAttachmentsForEntityAsync(Guid entityId, string entityType, CancellationToken ct = default) => throw new NotSupportedException();
        public Task AddPriceConfigAsync(PriceConfig config, CancellationToken ct = default) => throw new NotSupportedException();
        public Task AddScheduleTemplateAsync(ScheduleTemplate template, CancellationToken ct = default) => throw new NotSupportedException();
        public Task AddPlannedActivitiesAsync(IEnumerable<PlannedActivity> plannedActivities, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<PlannedActivity?> GetPlannedActivityByIdAsync(Guid id, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<List<PlannedActivity>> GetPlannedActivitiesByCropCycleIdAsync(Guid cropCycleId, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<List<LogTask>> GetExecutedTasksByCropCycleIdAsync(Guid cropCycleId, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<List<CostEntry>> GetCostEntriesAsync(DateOnly? fromDate, DateOnly? toDate, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<List<FinanceCorrection>> GetCorrectionsForEntriesAsync(IEnumerable<Guid> costEntryIds, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<List<Farm>> GetFarmsChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<List<Plot>> GetPlotsChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<List<CropCycle>> GetCropCyclesChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<List<DailyLog>> GetDailyLogsChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<List<CostEntry>> GetCostEntriesChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<List<FinanceCorrection>> GetFinanceCorrectionsChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<List<DayLedger>> GetDayLedgersChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<List<PriceConfig>> GetPriceConfigsChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<List<PlannedActivity>> GetPlannedActivitiesChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<List<Attachment>> GetAttachmentsChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<List<AuditEvent>> GetAuditEventsChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<List<AuditEvent>> GetAuditEventsForEntityAsync(Guid entityId, string entityType, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<List<AuditEvent>> GetAuditEventsForFarmAsync(Guid farmId, DateOnly from, DateOnly to, int limit, int offset, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<IReadOnlyList<SyncOperatorDto>> GetOperatorsByIdsAsync(IEnumerable<Guid> userIds, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<int> CountActivePrimaryOwnersAsync(Guid farmId, CancellationToken ct = default) => throw new NotSupportedException();
        public Task AddCropScheduleTemplateAsync(CropScheduleTemplate template, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<List<CropScheduleTemplate>> GetCropScheduleTemplatesForCropAsync(string cropKey, string? regionCode, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<ScheduleSubscription?> GetScheduleSubscriptionByIdAsync(ScheduleSubscriptionId subscriptionId, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<ScheduleTemplate?> GetScheduleTemplateByIdAsync(Guid templateId, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<bool> HasActiveOwnerMembershipAsync(Guid userId, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<List<ScheduleTemplate>> GetScheduleLineageAsync(Guid rootTemplateId, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<int> GetDisputedLogCountForPlotAsync(Guid plotId, CancellationToken ct = default) => throw new NotSupportedException();

        // Sub-plan 03 Task 5 (T-IGH-03-PORT-COMPLETE-MIGRATION):
        // required interface members; no-op in this test stub.
        public Task AddFarmBoundaryAsync(ShramSafal.Domain.Farms.FarmBoundary boundary, CancellationToken ct = default) => Task.CompletedTask;
        public Task AddJobCardAsync(ShramSafal.Domain.Work.JobCard jobCard, CancellationToken ct = default) => Task.CompletedTask;
        public Task AddTranscriptAsync(ShramSafal.Domain.AI.Transcript transcript, CancellationToken ct = default) => Task.CompletedTask;
    }
}
