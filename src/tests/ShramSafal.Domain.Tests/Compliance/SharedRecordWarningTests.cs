// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G10 and G25; founder D-205, D-204; doctrine P4, P7) - a
// warning about ONE record over several plots is raised on each of its plots, once each; a record whose plot is not decided
// raises none
using System.Text.Json;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Application.UseCases.Compliance.EvaluateCompliance;
using ShramSafal.Domain.Compliance;
using ShramSafal.Domain.Crops;
using ShramSafal.Domain.Inputs;
using ShramSafal.Domain.Logs;
using Xunit;

namespace ShramSafal.Domain.Tests.Compliance;

public sealed class SharedRecordWarningTests
{
    private static readonly FarmId Farm = new(Guid.Parse("d5000000-0000-4000-8000-000000000001"));
    private static readonly UserId Speaker = new(Guid.Parse("d5000000-0000-4000-8000-000000000002"));
    private static readonly UserId Owner = new(Guid.Parse("d5000000-0000-4000-8000-000000000003"));
    private static readonly Guid A = Guid.Parse("d5000000-0000-4000-8000-0000000000a1");
    private static readonly Guid B = Guid.Parse("d5000000-0000-4000-8000-0000000000a2");
    private static readonly DateTime Now = new(2026, 11, 8, 6, 30, 0, DateTimeKind.Utc);
    private static readonly DateOnly Today = new(2026, 11, 8);

    private static readonly LocalizedText Why = new("कॅल्शियम आणि फॉस्फेट एकत्र टाकल्यावर साका बनतो", "calcium and phosphate form a precipitate");

    private static readonly MixRule Reviewed = new(
        "T-R1", "never", new RuleSelector("calcium-source", null), new RuleSelector("phosphate-source", null),
        Why, Why, new LocalizedText("वेगळं द्या", "give them separately"),
        [new RuleSource("UF/IFAS EDIS HS1202 (test)", "UF/IFAS", "https://example.org/edis", "2026-11-06")],
        "test-fixture", "2026-11-06", [MixVerdict.Fertigation, MixVerdict.Spray]);

    private const string WrongMix = """{"schema":1,"inputs":[{"id":"e1","method":"Drip","mix":[{"id":"m0","productName":"calcium nitrate"},{"id":"m1","productName":"19:19:19","npkGrade":"19:19:19"}]}]}""";

    [Fact]
    public async Task A_wrong_mix_on_a_record_over_two_plots_is_raised_on_each_once_with_that_plots_season()
    {
        var farm = new World();
        var seasonA = farm.Season(A, Today.AddDays(-20));
        var log = farm.Shared(Today, WrongMix);

        var first = await farm.EvaluateAsync();
        var again = await farm.EvaluateAsync();

        first.Opened.Should().Be(2);
        again.Opened.Should().Be(0, "evaluating again never raises it a second time");
        again.Refreshed.Should().Be(2);
        farm.Signals.All.Should().HaveCount(2);
        var onA = farm.Signals.All.Single(s => s.PlotId == A);
        var onB = farm.Signals.All.Single(s => s.PlotId == B);
        onA.CropCycleId.Should().Be(seasonA.Id, "the one season of that plot covering the record's day");
        onB.CropCycleId.Should().BeNull("no season of plot B covered the day: unknown, never another plot's");
        foreach (var (signal, other) in new[] { (onA, B), (onB, A) })
        {
            using var payload = JsonDocument.Parse(signal.PayloadJson);
            payload.RootElement.GetProperty("logId").GetGuid().Should().Be(log.Id, "both name the ONE record");
            payload.RootElement.GetProperty("sharedPlotId").GetGuid().Should().Be(signal.PlotId);
            signal.PayloadJson.Should().NotContain(other.ToString(), "a plot's warning does not name the record's other plots");
            signal.DescriptionEn.Should().Contain("This is one record covering several plots.");
            signal.DescriptionMr.Should().Contain("ही अनेक प्लॉटची एकच नोंद आहे.");
        }
    }

    [Fact]
    public async Task Pahila_on_one_plot_does_not_take_the_warning_off_the_other()
    {
        var farm = new World();
        farm.Shared(Today, WrongMix);
        await farm.EvaluateAsync();
        var onA = farm.Signals.All.Single(s => s.PlotId == A);
        onA.Acknowledge(Owner, Now.AddMinutes(5));

        var next = await farm.EvaluateAsync();

        next.Opened.Should().Be(0, "what he acknowledged on plot A does not come back");
        next.AutoResolved.Should().Be(0, "the mix still stands on plot B");
        farm.Signals.All.Single(s => s.PlotId == B).IsOpen.Should().BeTrue();
        farm.Signals.All.Should().HaveCount(2);
    }

    [Fact]
    public async Task A_one_plot_record_and_a_shared_one_on_the_same_plot_and_season_are_one_open_warning()
    {
        var farm = new World();
        var seasonA = farm.Season(A, Today.AddDays(-20));
        farm.Shared(Today.AddDays(-1), WrongMix);
        farm.OnePlot(A, seasonA.Id, Today, WrongMix);

        await farm.EvaluateAsync();

        farm.Signals.All.Should().HaveCount(2, "one open warning per plot, rule and season");
        farm.Signals.All.Select(s => s.PlotId).Should().BeEquivalentTo([A, B]);
    }

    [Fact]
    public async Task An_old_dispute_on_a_record_over_two_plots_is_raised_on_each_once()
    {
        var farm = new World();
        var log = farm.Shared(Today.AddDays(-5), document: null);
        Dispute(log);

        var first = await farm.EvaluateAsync();
        var again = await farm.EvaluateAsync();

        first.Opened.Should().Be(2);
        again.Opened.Should().Be(0);
        farm.Signals.All.Should().HaveCount(2);
        farm.Signals.All.Should().OnlyContain(s => s.RuleCode == ComplianceRuleCode.UnresolvedDisputeAgeHigh);
        farm.Signals.All.Select(s => s.PlotId).Should().BeEquivalentTo([A, B]);
        farm.Signals.All.Should().OnlyContain(s => s.PayloadJson.Contains(log.Id.ToString()));
        farm.Signals.All.Should().OnlyContain(s => s.DescriptionMr.Contains("ही अनेक प्लॉटची एकच नोंद आहे."));
    }

    [Fact]
    public async Task A_record_whose_plot_is_not_decided_raises_nothing_on_a_plot_until_he_answers()
    {
        var farm = new World();
        var open = "{\"schema\":1,\"inputs\":[{\"id\":\"e1\",\"method\":\"Drip\",\"placeKind\":\"otherPlace\",\"placeAnchor\":[\"" + A
            + "\"],\"mix\":[{\"id\":\"m0\",\"productName\":\"calcium nitrate\"},{\"id\":\"m1\",\"productName\":\"19:19:19\",\"npkGrade\":\"19:19:19\"}]}]}";
        var log = farm.OnePlot(A, farm.Season(A, Today.AddDays(-20)).Id, Today.AddDays(-5), open);
        Dispute(log);

        // Register G60: the old dispute is still said, for the farm; the plot picked on screen is only where the record is kept.
        (await farm.EvaluateAsync()).Opened.Should().Be(1);
        var waiting = farm.Signals.All.Single();
        waiting.RuleCode.Should().Be(ComplianceRuleCode.UnresolvedDisputeAgeHigh);
        waiting.PlotId.Should().Be(Guid.Empty);
        waiting.CropCycleId.Should().BeNull();

        farm.Revise(log, open.Replace("\"placeAnchor\"", "\"placeAnswered\":true,\"placeAnchor\""));
        var answered = await farm.EvaluateAsync();

        answered.Opened.Should().Be(2, "the wrong mix and the old dispute, on the plot he confirmed");
        answered.AutoResolved.Should().Be(1, "nothing waits for a plot any more");
        waiting.IsOpen.Should().BeFalse();
        farm.Signals.All.Where(s => s.IsOpen).Should().HaveCount(2).And.OnlyContain(s => s.PlotId == A);
    }

    [Fact]
    public async Task A_disputed_record_whose_plots_are_not_decided_is_one_warning_for_the_farm_naming_no_plot()
    {
        var farm = new World();
        var log = farm.Shared(Today.AddDays(-5), OpenOverBoth);
        Dispute(log);

        var first = await farm.EvaluateAsync();
        var again = await farm.EvaluateAsync();

        first.Opened.Should().Be(1);
        again.Opened.Should().Be(0, "evaluating again never raises it a second time");
        again.Refreshed.Should().Be(1);
        var signal = farm.Signals.All.Single();
        signal.PlotId.Should().Be(Guid.Empty);
        signal.CropCycleId.Should().BeNull();
        signal.PayloadJson.Should().Contain(log.Id.ToString())
            .And.NotContain(A.ToString()).And.NotContain(B.ToString());
        signal.DescriptionEn.Should().Contain("has been disputed since 2026-11-04").And.Contain("plot is not decided yet")
            .And.NotContain("several plots");
        signal.DescriptionMr.Should().Contain("2026-11-04 पासून वादात आहे").And.Contain("प्लॉट अजून ठरलेला नाही");
    }

    [Fact]
    public async Task The_farm_warning_always_names_a_record_that_is_still_waiting_for_its_plot()
    {
        var farm = new World();
        var one = farm.Shared(Today.AddDays(-6), OpenOverBoth);
        var two = farm.Shared(Today.AddDays(-5), OpenOverBoth);
        Dispute(one);
        Dispute(two);
        await farm.EvaluateAsync();
        var waiting = farm.Signals.All.Single(s => s.PlotId == Guid.Empty);
        var named = waiting.PayloadJson.Contains(one.Id.ToString()) ? one : two;
        var other = named == one ? two : one;

        farm.Revise(named, OpenOverBoth.Replace("\"placeAnchor\"", "\"placeAnswered\":true,\"placeAnchor\""));
        await farm.EvaluateAsync();

        waiting.IsOpen.Should().BeTrue("the other record still waits");
        waiting.PayloadJson.Should().Contain(other.Id.ToString()).And.NotContain(named.Id.ToString());
        farm.Signals.All.Where(s => s.IsOpen && s.PlotId != Guid.Empty).Select(s => s.PlotId).Should().BeEquivalentTo([A, B]);
    }

    [Fact]
    public async Task Pahila_on_a_one_plot_record_stands_on_that_plot_when_the_record_moves_onto_two()
    {
        var farm = new World();
        var seasonA = farm.Season(A, Today.AddDays(-20));
        var log = farm.OnePlot(A, seasonA.Id, Today, WrongMix);
        await farm.EvaluateAsync();
        var onA = farm.Signals.All.Single();
        onA.Acknowledge(Owner, Now.AddMinutes(5));

        log.MoveTo(DailyLogScope.MultiPlot, [A, B], null, null, Today, Now.AddMinutes(10));
        var moved = await farm.EvaluateAsync();

        moved.Opened.Should().Be(1, "plot B was never acknowledged");
        farm.Signals.All.Should().HaveCount(2);
        farm.Signals.All.Single(s => s.IsOpen).PlotId.Should().Be(B);
    }

    [Fact]
    public async Task Pahila_on_a_plot_of_a_shared_record_stands_when_the_record_moves_onto_that_plot_alone()
    {
        var farm = new World();
        var seasonA = farm.Season(A, Today.AddDays(-20));
        var log = farm.Shared(Today, WrongMix);
        await farm.EvaluateAsync();
        farm.Signals.All.Single(s => s.PlotId == A).Acknowledge(Owner, Now.AddMinutes(5));

        log.MoveTo(DailyLogScope.Plot, [A], A, seasonA.Id, Today, Now.AddMinutes(10));
        var moved = await farm.EvaluateAsync();

        moved.Opened.Should().Be(0);
        farm.Signals.All.Where(s => s.IsOpen).Should().BeEmpty("A was acknowledged and B is no longer on the record");
    }

    private static string OpenOverBoth =>
        "{\"schema\":1,\"cropActivities\":[{\"id\":\"a1\",\"placeKind\":\"unclear\",\"placeAnchor\":[\"" + A + "\",\"" + B + "\"]}]}";

    private static void Dispute(DailyLog log)
    {
        log.Verify(Guid.NewGuid(), VerificationStatus.Confirmed, null, AppRole.Mukadam, Speaker, Now.AddDays(-5));
        log.Verify(Guid.NewGuid(), VerificationStatus.Disputed, "wrong data", AppRole.PrimaryOwner, Owner, Now.AddDays(-4));
    }

    private sealed class World : IClock
    {
        private readonly InputMixEvaluationTests.EvalFake _repo = new();

        public InputMixEvaluationTests.InMemorySignals Signals { get; } = new();

        public DateTime UtcNow => Now;

        public CropCycle Season(Guid plot, DateOnly start)
        {
            var cycle = CropCycle.Create(Guid.NewGuid(), Farm, plot, "द्राक्ष", "Vegetative", start, null, Now.AddDays(-30));
            _repo.Cycles.Add(cycle);
            return cycle;
        }

        public DailyLog Shared(DateOnly day, string? document) =>
            Keep(DailyLog.CreateForMultiPlot(Guid.NewGuid(), Farm, [A, B], Speaker, day, null, null, Now.AddHours(-2)), document);

        public DailyLog OnePlot(Guid plot, Guid cycle, DateOnly day, string? document) =>
            Keep(DailyLog.Create(Guid.NewGuid(), Farm, plot, cycle, Speaker, day, null, null, Now.AddHours(-2)), document);

        public void Revise(DailyLog log, string document)
        {
            var from = log.ContentVersion;
            log.NoteContentChanged();
            _repo.Put(log, DailyLogContent.Create(
                Guid.NewGuid(), log, 1, document, DailyLogContent.OriginRevision, from, Speaker, Now.AddHours(-1), null, null));
        }

        public async Task<EvaluateComplianceResult> EvaluateAsync()
        {
            var handler = new EvaluateComplianceHandler(
                _repo, Signals, new InputMixEvaluationTests.EmptyTestInstances(), this,
                NullLogger<EvaluateComplianceHandler>.Instance, [Reviewed]);
            var result = await handler.HandleAsync(new EvaluateComplianceCommand(Farm));
            result.IsSuccess.Should().BeTrue();
            return result.Value!;
        }

        private DailyLog Keep(DailyLog log, string? document)
        {
            if (document is null)
            {
                _repo.Add(log);
            }
            else
            {
                _repo.Put(log, DailyLogContent.Create(
                    Guid.NewGuid(), log, 1, document, DailyLogContent.OriginCreate, null, Speaker, Now.AddHours(-1), null, null));
            }

            return log;
        }
    }
}
