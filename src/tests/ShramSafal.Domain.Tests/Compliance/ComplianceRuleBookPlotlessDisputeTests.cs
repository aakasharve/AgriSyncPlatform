using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using ShramSafal.Domain.Compliance;
using ShramSafal.Domain.Logs;
using Xunit;

namespace ShramSafal.Domain.Tests.Compliance;

/// <summary>
/// LABOUR_PHASE2 P2.3 — the one record a compliance warning CANNOT represent,
/// and the guard that keeps its limitation visible.
///
/// <para><c>ComplianceEvidence.PlotId</c> is a non-nullable <c>Guid</c> because
/// <c>ssf.compliance_signals.plot_id</c> is <c>NOT NULL</c> and part of the
/// open-signal unique index. A <c>Farm</c> log names no plot; inventing one is a
/// fabrication founder decision O-1 closed. So the rule skips it — and
/// <see cref="ComplianceRuleBook.UnresolvedDisputesWithNoRepresentableSignal"/>
/// exists so the skip is a named, countable fact rather than an accidental
/// silence (<c>P5</c>).</para>
///
/// <para>A record over several plots names them, and since founder D-205 it is
/// shown on each: its warning is raised on each of its plots, once, saying it is
/// one record (test app register G10). A record whose plot is not decided
/// (G25, D-204) raises none on any plot until he answers; its old dispute is
/// said once for the farm, on no plot (G60).</para>
/// </summary>
public sealed class ComplianceRuleBookPlotlessDisputeTests
{
    private static readonly FarmId TestFarmId = new(Guid.Parse("22222222-2222-2222-2222-222222222222"));
    private static readonly DateTime AsOf = new(2026, 6, 20, 0, 0, 0, DateTimeKind.Utc);

    [Fact]
    public void a_stale_dispute_on_a_farm_scoped_log_is_reported_as_unrepresentable()
    {
        var farmLog = MakeStaleDispute(DailyLog.CreateForFarm(
            Guid.NewGuid(), TestFarmId, UserId.New(),
            DateOnly.FromDateTime(AsOf.AddDays(-5)), null, null, AsOf.AddDays(-5)));

        var input = new ComplianceEvaluationInput(TestFarmId, AsOf, [], [], [farmLog], [], []);

        ComplianceRuleBook.UnresolvedDisputesWithNoRepresentableSignal(input)
            .Should().ContainSingle().Which.Id.Should().Be(farmLog.Id);
    }

    [Fact]
    public void a_stale_dispute_on_a_multi_plot_log_is_raised_on_each_of_its_plots_once()
    {
        var (first, second, season) = (Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid());
        var multiLog = MakeStaleDispute(DailyLog.CreateForMultiPlot(
            Guid.NewGuid(), TestFarmId, [first, second], UserId.New(),
            DateOnly.FromDateTime(AsOf.AddDays(-5)), null, null, AsOf.AddDays(-5)));
        var input = new ComplianceEvaluationInput(
            TestFarmId, AsOf, [], [], [multiLog], [], [],
            SharedRecordSeasons: new Dictionary<(Guid DailyLogId, Guid PlotId), Guid> { [(multiLog.Id, first)] = season });

        var evidence = ComplianceRuleBook.Rules
            .Single(r => r.RuleCode == ComplianceRuleCode.UnresolvedDisputeAgeHigh)
            .Evaluate(input);

        evidence.Select(e => (e.PlotId, e.CropCycleId)).Should().BeEquivalentTo(
            new (Guid, Guid?)[] { (first, season), (second, null) });
        evidence.Should().OnlyContain(e => e.PayloadJson.Contains(multiLog.Id.ToString()));
        evidence.Should().OnlyContain(e => e.DescriptionEn.Contains("This is one record covering several plots."));
        ComplianceRuleBook.UnresolvedDisputesWithNoRepresentableSignal(input).Should().BeEmpty();
    }

    [Fact]
    public void a_dispute_on_a_record_whose_plot_is_not_decided_is_raised_on_no_plot()
    {
        var plotLog = MakeStaleDispute(DailyLog.Create(
            Guid.NewGuid(), TestFarmId, Guid.NewGuid(), Guid.NewGuid(), UserId.New(),
            DateOnly.FromDateTime(AsOf.AddDays(-5)), null, null, AsOf.AddDays(-5)));
        var input = new ComplianceEvaluationInput(
            TestFarmId, AsOf, [], [], [plotLog], [], [], UndecidedPlaceLogIds: new HashSet<Guid> { plotLog.Id });

        // G60: said once for the farm; never on the plot the record is only kept on.
        ComplianceRuleBook.Rules.Single(r => r.RuleCode == ComplianceRuleCode.UnresolvedDisputeAgeHigh)
            .Evaluate(input).Should().ContainSingle().Which.PlotId.Should().Be(Guid.Empty);
        ComplianceRuleBook.UnresolvedDisputesWithNoRepresentableSignal(input)
            .Should().BeEmpty("it is waiting for his answer, not impossible to represent");
    }

    [Fact]
    public void a_plot_scoped_dispute_is_NOT_reported_as_unrepresentable()
    {
        var plotLog = MakeStaleDispute(DailyLog.Create(
            Guid.NewGuid(), TestFarmId, Guid.NewGuid(), Guid.NewGuid(), UserId.New(),
            DateOnly.FromDateTime(AsOf.AddDays(-5)), null, null, AsOf.AddDays(-5)));

        var input = new ComplianceEvaluationInput(TestFarmId, AsOf, [], [], [plotLog], [], []);

        ComplianceRuleBook.UnresolvedDisputesWithNoRepresentableSignal(input).Should().BeEmpty();
    }

    [Fact]
    public void the_rule_still_raises_evidence_for_the_plot_scoped_dispute_only()
    {
        var plotLog = MakeStaleDispute(DailyLog.Create(
            Guid.NewGuid(), TestFarmId, Guid.NewGuid(), Guid.NewGuid(), UserId.New(),
            DateOnly.FromDateTime(AsOf.AddDays(-5)), null, null, AsOf.AddDays(-5)));
        var farmLog = MakeStaleDispute(DailyLog.CreateForFarm(
            Guid.NewGuid(), TestFarmId, UserId.New(),
            DateOnly.FromDateTime(AsOf.AddDays(-5)), null, null, AsOf.AddDays(-5)));

        var input = new ComplianceEvaluationInput(TestFarmId, AsOf, [], [], [plotLog, farmLog], [], []);
        var rule = ComplianceRuleBook.Rules.Single(
            r => r.RuleCode == ComplianceRuleCode.UnresolvedDisputeAgeHigh);

        var evidence = rule.Evaluate(input);

        // One signal, for the log that has a plot. No sentinel plot id anywhere.
        evidence.Should().ContainSingle();
        evidence.Single().PlotId.Should().Be(plotLog.PlotId!.Value);
        evidence.Should().NotContain(e => e.PlotId == Guid.Empty);

        // And the farm-scoped one is accounted for rather than lost.
        ComplianceRuleBook.UnresolvedDisputesWithNoRepresentableSignal(input)
            .Should().ContainSingle().Which.Id.Should().Be(farmLog.Id);
    }

    [Fact]
    public void a_dispute_that_is_still_inside_the_cutoff_is_not_reported()
    {
        var farmLog = DailyLog.CreateForFarm(
            Guid.NewGuid(), TestFarmId, UserId.New(),
            DateOnly.FromDateTime(AsOf.AddDays(-1)), null, null, AsOf.AddDays(-1));
        farmLog.Verify(Guid.NewGuid(), VerificationStatus.Confirmed, null, AppRole.Mukadam,
            UserId.New(), AsOf.AddDays(-1));
        farmLog.Verify(Guid.NewGuid(), VerificationStatus.Disputed, "wrong data", AppRole.PrimaryOwner,
            UserId.New(), AsOf.AddHours(-1));

        var input = new ComplianceEvaluationInput(TestFarmId, AsOf, [], [], [farmLog], [], []);

        // Same 3-day cutoff as the rule — the two share one definition on
        // purpose, so they cannot drift into disagreeing.
        ComplianceRuleBook.UnresolvedDisputesWithNoRepresentableSignal(input).Should().BeEmpty();
    }

    private static DailyLog MakeStaleDispute(DailyLog log)
    {
        log.Verify(Guid.NewGuid(), VerificationStatus.Confirmed, null, AppRole.Mukadam,
            UserId.New(), AsOf.AddDays(-5));
        log.Verify(Guid.NewGuid(), VerificationStatus.Disputed, "wrong data", AppRole.PrimaryOwner,
            UserId.New(), AsOf.AddDays(-4));
        return log;
    }
}
