// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S4 slice 2, D-205) - one farm and the fakes behind the per-plot context tests
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Ports.External;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.ReferenceData.GetScheduleTemplates;
using ShramSafal.Domain.Crops;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Planning;
using ShramSafal.Domain.Schedules;
using ShramSafal.Domain.Tests.Finance;

namespace ShramSafal.Domain.Tests.Logs;

/// <summary>
/// One farm with three plots (A, B, C), a plot of ANOTHER farm, its owner, and the real <see cref="PlotEntryDerivation"/> over the
/// in-memory repository. What a plot's season and a line's schedule verdict are is whatever a test states on the two fakes.
/// </summary>
internal sealed class PlotEntryWorld
{
    public static readonly Guid FarmId = Guid.Parse("5e000000-0000-4000-8000-0000000000f1");
    public static readonly Guid OtherFarmId = Guid.Parse("5e000000-0000-4000-8000-0000000000f2");
    public static readonly Guid PlotA = Guid.Parse("5e000000-0000-4000-8000-0000000000a1");
    public static readonly Guid PlotB = Guid.Parse("5e000000-0000-4000-8000-0000000000a2");
    public static readonly Guid PlotC = Guid.Parse("5e000000-0000-4000-8000-0000000000a3");
    public static readonly Guid ForeignPlot = Guid.Parse("5e000000-0000-4000-8000-0000000000b1");
    public static readonly Guid Owner = Guid.Parse("5e000000-0000-4000-8000-000000000001");
    public static readonly DateOnly Day = new(2026, 12, 4);
    public static readonly DateTime Start = new(2026, 12, 4, 6, 0, 0, DateTimeKind.Utc);

    public PlotEntryWorld()
    {
        Repo.AddFarm(Farm.Create(FarmId, "Patil Farm", Owner, Start.AddYears(-1)));
        foreach (var (id, name) in new[] { (PlotA, "A"), (PlotB, "B"), (PlotC, "C") })
        {
            Repo.AddPlot(Plot.Create(id, FarmId, name, 1m, Start.AddYears(-1)));
        }

        Repo.AddPlot(Plot.Create(ForeignPlot, OtherFarmId, "X", 1m, Start.AddYears(-1)));
        Repo.SetMembership(FarmId, Owner, AppRole.PrimaryOwner);
    }

    public InMemoryShramSafalRepository Repo { get; } = new();

    public FakeSeasons Seasons { get; } = new();

    public FakeCompliance Compliance { get; } = new();

    public StepClock Clock { get; } = new(Start.AddHours(1));

    public PlotEntryDerivation Derivation =>
        new(Repo, Seasons, Compliance, new RandomIds(), Clock, NullLogger<PlotEntryDerivation>.Instance);

    public CropCycle Cycle(Guid plot, string crop, DateOnly start, DateOnly? end = null, string stage = "Vegetative", Guid? farm = null)
    {
        var cycle = CropCycle.Create(Guid.NewGuid(), new FarmId(farm ?? FarmId), plot, crop, stage, start, end, Start.AddYears(-1));
        Repo.AddCropCycle(cycle);
        return cycle;
    }

    /// <summary>The season <paramref name="cycle"/> followed a main schedule counting from <paramref name="dayZero"/> (stated, for any day).</summary>
    public Guid Follows(CropCycle cycle, DateOnly dayZero, string? stage = null, string source = "schedule")
    {
        var template = Guid.NewGuid();
        var followed = ScheduleSubscription.Adopt(
            Guid.NewGuid(), cycle.FarmId, cycle.PlotId, cycle.Id, "grape", new ScheduleTemplateId(template), "v1", Start.AddYears(-1),
            dayZero);
        Seasons.ByCycle[cycle.Id] = new PlotSeason(cycle.CropName, dayZero, source, template, _ => stage, cycle.Id, followed);
        return template;
    }

    /// <summary>The REAL derivation over the REAL season reader and schedule engine: what a followed schedule says is what the rows state.</summary>
    public PlotEntryDerivation RealDerivation => Real(Compliance);

    /// <summary><see cref="RealDerivation"/> with the REAL compliance engine too: what the rows' verdicts say is what it judges.</summary>
    public PlotEntryDerivation RealJudgement => Real(new ScheduleComplianceService(Repo));

    private PlotEntryDerivation Real(IScheduleComplianceService compliance)
    {
        var templates = new GetScheduleTemplatesHandler(Repo);
        var requirement = new ScheduleRequirement(
            Repo, Quiet.Of<ISubscriptionReader>(), templates, Clock, Quiet.Of<IOwnScheduleStore>(), Options.Create(new PilotOptions()));
        return new PlotEntryDerivation(
            Repo, new PlotSeasonReader(requirement), compliance, new RandomIds(), Clock, NullLogger<PlotEntryDerivation>.Instance);
    }

    /// <summary>The owner's own schedule with STORED days: one stage named <paramref name="stage"/>, days 0 to 59.</summary>
    public ScheduleTemplate Library(string stage)
    {
        var work = new ScheduleTaskContent(
            "w1", "फवारणी", ScheduleTaskKind.Work, ScheduleTaskTiming.OnDays(3), ScheduleBasis.Experience, StageIndex: 0);
        var template = ScheduleTemplate.FreezeOwn(
            Guid.NewGuid(), null, stage + " वेळापत्रक", "grape", new UserId(Owner), new UserId(Owner), Start.AddYears(-1),
            [new OwnScheduleStage(stage, 0, 59)], [work], out var problem)
            ?? throw new InvalidOperationException(problem!.Message);
        Repo.Templates.Add(template);
        return template;
    }

    /// <summary>The season <paramref name="cycle"/> took up <paramref name="template"/> on <paramref name="adoptedOn"/> (India day).</summary>
    public ScheduleSubscription Takes(
        CropCycle cycle, ScheduleTemplate template, DateOnly adoptedOn, DateOnly? dayZero = null,
        ScheduleOrigin origin = ScheduleOrigin.Outside, short slot = 1)
    {
        var subscription = ScheduleSubscription.Adopt(
            Guid.NewGuid(), new FarmId(FarmId), cycle.PlotId, cycle.Id, "द्राक्ष", new ScheduleTemplateId(template.Id), "v1",
            Noon(adoptedOn), dayZero, origin, checkStateAtAdopt: null, slot);
        Repo.Subscriptions.Add(subscription);
        return subscription;
    }

    /// <summary>
    /// A switch on <paramref name="on"/>, as the server records it: <paramref name="from"/> ends Migrated and a new row is taken in its
    /// place. The same schedule with another day 0 is how the phone sends a corrected day 0; a missing day 0 keeps the old one.
    /// </summary>
    public ScheduleSubscription Switches(ScheduleSubscription from, DateOnly on, DateOnly? dayZero = null, ScheduleTemplate? to = null)
    {
        var next = ScheduleSubscription.Adopt(
            Guid.NewGuid(), from.FarmId, from.PlotId, from.CropCycleId, from.CropKey,
            to is null ? from.ScheduleTemplateId : new ScheduleTemplateId(to.Id), "v1", Noon(on), dayZero ?? from.ReferenceDate,
            from.Origin, checkStateAtAdopt: null, from.Slot, dayZeroCarried: dayZero is null);
        from.Migrate(next.SubscriptionId, ScheduleMigrationReason.Other, Noon(on));
        Repo.Subscriptions.Add(next);
        return next;
    }

    /// <summary>06:30 UTC of a day: the same day in India.</summary>
    public static DateTime Noon(DateOnly day) => day.ToDateTime(new TimeOnly(6, 30), DateTimeKind.Utc);

    public DailyLog Shared(params Guid[] plots) => SharedOn(Day, plots);

    public DailyLog SharedOn(DateOnly day, params Guid[] plots)
    {
        var log = DailyLog.CreateForMultiPlot(
            Guid.NewGuid(), new FarmId(FarmId), plots, new UserId(Owner), day, null, null, Start);
        Repo.AddLog(log);
        return log;
    }

    public List<DailyLogPlotEntry> Rows(DailyLog log) =>
        Repo.PlotEntries.Where(e => e.DailyLogId == log.Id).OrderBy(e => e.PlotId).ToList();

    public DailyLogPlotEntry Row(DailyLog log, Guid plot) => Rows(log).Single(e => e.PlotId == plot);

    internal sealed class RandomIds : IIdGenerator
    {
        public Guid New() => Guid.NewGuid();
    }

    internal sealed class StepClock(DateTime start) : IClock
    {
        public DateTime UtcNow { get; private set; } = start;

        public void Tick() => UtcNow = UtcNow.AddMinutes(1);
    }

    /// <summary>What a test states about each crop SEASON, whatever the day asked; a season nothing is stated about knows its crop only.</summary>
    internal sealed class FakeSeasons : IPlotSeasonsByDate, IPlotSeasonBook
    {
        private (Guid Farm, Guid Owner) _opened;

        public Dictionary<Guid, PlotSeason> ByCycle { get; } = [];

        public List<(Guid Farm, Guid Plot, Guid Owner)> Asked { get; } = [];

        public Exception? Fail { get; set; }

        public Task<IPlotSeasonBook> OpenAsync(Guid farmId, Guid ownerUserId, CancellationToken ct = default)
        {
            _opened = (farmId, ownerUserId);
            return Fail is { } fail ? Task.FromException<IPlotSeasonBook>(fail) : Task.FromResult<IPlotSeasonBook>(this);
        }

        public PlotSeason On(CropCycle season, DateOnly day)
        {
            Asked.Add((_opened.Farm, season.PlotId, _opened.Owner));
            return ByCycle.GetValueOrDefault(season.Id) ?? PlotSeason.None with { Crop = season.CropName, CropCycleId = season.Id };
        }
    }

    internal sealed class FakeCompliance : IScheduleComplianceService
    {
        public Func<ScheduleComplianceQuery, ComplianceResult> Answer { get; set; } = _ => ComplianceResult.Unscheduled();

        public List<ScheduleComplianceQuery> Asked { get; } = [];

        public Task<ComplianceResult> EvaluateAsync(ScheduleComplianceQuery query, CancellationToken ct = default)
        {
            Asked.Add(query);
            return Task.FromResult(Answer(query));
        }
    }

    /// <summary>Records what the doors asked to have worked out: one record, a season's records, or the farm's.</summary>
    internal sealed class RecordingPlotEntries : IPlotEntryDerivation
    {
        public List<Guid> Asked { get; } = [];

        public List<(Guid Farm, Guid Plot, DateOnly From, DateOnly? To)> SeasonsAsked { get; } = [];

        public List<(Guid Farm, Guid Plot)> PlotsAsked => SeasonsAsked.Select(s => (s.Farm, s.Plot)).ToList();

        public List<(Guid Farm, DateOnly? From, DateOnly? To)> Rebuilt { get; } = [];

        /// <summary>What a rebuild answers: the records it could not write, <c>null</c> = it could not list them.</summary>
        public int? NotWritten { get; set; } = 0;

        /// <summary>Run at the moment a door asks, so a test can see what was saved by then.</summary>
        public Action? OnAsked { get; set; }

        public Task<bool> DeriveForLogAsync(Guid dailyLogId, CancellationToken ct = default)
        {
            Asked.Add(dailyLogId);
            OnAsked?.Invoke();
            return Task.FromResult(true);
        }

        public Task<bool> DeriveForSeasonAsync(Guid farmId, CropCycle season)
        {
            SeasonsAsked.Add((farmId, season.PlotId, season.StartDate, season.EndDate));
            OnAsked?.Invoke();
            return Task.FromResult(true);
        }

        public Task<int?> RebuildFarmAsync(Guid farmId, DateOnly? from, DateOnly? to, CancellationToken ct = default)
        {
            Rebuilt.Add((farmId, from, to));
            OnAsked?.Invoke();
            return Task.FromResult(NotWritten);
        }
    }
}
