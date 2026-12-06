using System.Text.Json;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.RecordPrivacy;
using ShramSafal.Domain.Tests;

namespace ShramSafal.Domain.Compliance;

public static class ComplianceRuleBook
{
    public static readonly IReadOnlyList<ComplianceRule> Rules = new[]
    {
        new ComplianceRule(
            ComplianceRuleCode.MissedTaskThresholdWeek,
            ComplianceSeverity.NeedsAttention,
            ComplianceSuggestedAction.ScheduleMissingActivity,
            "Three or more tasks missed this week",
            "या आठवड्यात ३ किंवा जास्त कामं राहिली",
            input =>
            {
                // Group planned activities by crop cycle and count tasks that were NOT completed/modified
                var completedOrModifiedIds = input.LogTasksLastWeek
                    .Where(t => t.ExecutionStatus == ExecutionStatus.Completed || t.ExecutionStatus == ExecutionStatus.Modified)
                    .Select(t => t.DailyLogId)
                    .ToHashSet();

                var missedByCycle = input.PlannedActivitiesLastWeek
                    .GroupBy(p => p.CropCycleId)
                    .Select(g =>
                    {
                        var planned = g.Count();
                        var completed = input.LogTasksLastWeek
                            .Where(t => t.ExecutionStatus == ExecutionStatus.Completed || t.ExecutionStatus == ExecutionStatus.Modified)
                            .Count();
                        var missed = Math.Max(0, planned - completed);
                        var plotId = input.Plots.FirstOrDefault(p => input.DailyLogs
                            .Any(d => d.CropCycleId == g.Key && d.PlotId == p.Id))?.Id ?? Guid.Empty;
                        return (CropCycleId: g.Key, PlotId: plotId, Missed: missed);
                    })
                    .Where(x => x.Missed >= 3)
                    .ToList();

                return missedByCycle.Select(x => new ComplianceEvidence(
                    input.FarmId,
                    PlotId: x.PlotId,
                    CropCycleId: x.CropCycleId,
                    PayloadJson: JsonSerializer.Serialize(new { missed = x.Missed }),
                    DescriptionEn: $"{x.Missed} tasks planned for this week were not completed.",
                    DescriptionMr: $"या आठवड्यात नियोजित {x.Missed} कामं पूर्ण झाली नाहीत."
                )).ToArray();
            }),

        new ComplianceRule(
            ComplianceRuleCode.RepeatedSkipsPerActivity,
            ComplianceSeverity.NeedsAttention,
            ComplianceSuggestedAction.OpenStageCompare,
            "Same activity skipped 3+ times",
            "एकच काम ३ वेळा राहिलं",
            input =>
            {
                // spec: plr-d10 lane PRV fix pass 1 (M4) — this signal is one farm-level row every member with the
                // compliance view reads, so it may carry nothing from a record kept from anyone: a task of a log whose
                // audience is not the whole team is not counted (its activity type is the record's content).
                var narrowedLogIds = input.DailyLogs
                    .Where(l => l.Audience != RecordAudience.Team)
                    .Select(l => l.Id)
                    .ToHashSet();
                var skipsByActivity = input.LogTasksLastWeek
                    .Where(t => t.ExecutionStatus == ExecutionStatus.Skipped)
                    .Where(t => !narrowedLogIds.Contains(t.DailyLogId))
                    .GroupBy(t => t.ActivityType, StringComparer.OrdinalIgnoreCase)
                    .Where(g => g.Count() >= 3)
                    .ToList();

                return skipsByActivity.Select(g => new ComplianceEvidence(
                    input.FarmId,
                    PlotId: Guid.Empty,
                    CropCycleId: null,
                    PayloadJson: JsonSerializer.Serialize(new { activityType = g.Key, count = g.Count() }),
                    DescriptionEn: $"'{g.Key}' was skipped {g.Count()} times in the last 7 days.",
                    DescriptionMr: $"'{g.Key}' हे काम गेल्या ७ दिवसांत {g.Count()} वेळा राहिलं."
                )).ToArray();
            }),

        new ComplianceRule(
            ComplianceRuleCode.SkippedTestOverdue,
            ComplianceSeverity.Critical,
            ComplianceSuggestedAction.AssignTest,
            "Test overdue by 7+ days",
            "चाचणी ७ दिवस उशीर",
            input =>
            {
                var cutoff = DateOnly.FromDateTime(input.AsOfUtc.AddDays(-7));
                var stale = input.TestInstances
                    .Where(t => t.Status == TestInstanceStatus.Overdue && t.PlannedDueDate <= cutoff)
                    .ToList();

                return stale.Select(t => new ComplianceEvidence(
                    t.FarmId,
                    t.PlotId,
                    t.CropCycleId,
                    PayloadJson: JsonSerializer.Serialize(new { testInstanceId = t.Id, dueDate = t.PlannedDueDate }),
                    DescriptionEn: $"Test '{t.Id}' has been overdue since {t.PlannedDueDate:yyyy-MM-dd}.",
                    DescriptionMr: $"चाचणी '{t.Id}' ही {t.PlannedDueDate:yyyy-MM-dd} पासून उशीर."
                )).ToArray();
            }),

        new ComplianceRule(
            ComplianceRuleCode.ResidueRiskReported,
            ComplianceSeverity.Critical,
            ComplianceSuggestedAction.ContactAgronomist,
            "Residue level reported high",
            "अवशेष जास्त आढळलं",
            input =>
            {
                var residueHigh = input.TestInstances
                    .Where(t => t.Status == TestInstanceStatus.Reported)
                    .Where(t => t.Results.Any(r => r.ParameterCode == "residue.level" && r.ParameterValue == "high"))
                    .ToList();

                return residueHigh.Select(t => new ComplianceEvidence(
                    t.FarmId, t.PlotId, t.CropCycleId,
                    PayloadJson: JsonSerializer.Serialize(new { testInstanceId = t.Id }),
                    DescriptionEn: "Residue level reported as high on the latest test.",
                    DescriptionMr: "नवीनतम चाचणीत अवशेष जास्त आढळलं."
                )).ToArray();
            }),

        new ComplianceRule(
            ComplianceRuleCode.UnresolvedDisputeAgeHigh,
            ComplianceSeverity.NeedsAttention,
            ComplianceSuggestedAction.ResolveDispute,
            "Dispute open for 3+ days",
            "वाद ३ दिवसांपासून सुरू",
            input => UnresolvedDisputes(input)
                .SelectMany(d =>
                {
                    // spec: plr-d10 register G10 (D-205) - one record, shown on each of its plots (RecordWarningPlaces).
                    var since = DisputedSince(d);
                    var (en, mr) = RecordWarningPlaces.Words(
                        d, $"This daily log has been disputed since {since:yyyy-MM-dd}.", $"हा लॉग {since:yyyy-MM-dd} पासून वादात आहे.");
                    var payload = JsonSerializer.Serialize(new { dailyLogId = d.Id, disputedSince = since });
                    return RecordWarningPlaces.Of(input, d)
                        .Select(place => new ComplianceEvidence(d.FarmId, place.PlotId, place.CropCycleId, payload, en, mr));
                })
                .Concat(DisputesAwaitingAPlot(input))
                .ToArray()),

        new ComplianceRule(
            ComplianceRuleCode.ProtocolBreakInStage,
            ComplianceSeverity.Critical,
            ComplianceSuggestedAction.OpenStageCompare,
            "Stage health Critical for 3+ days",
            "टप्प्यातील आरोग्य गंभीर - ३+ दिवस",
            input =>
            {
                // Handler-coupled rule: Evaluate returns empty; EvaluateComplianceHandler
                // materialises this signal using historical CompareEngine state.
                return Array.Empty<ComplianceEvidence>();
            }),

        // spec: dfes-input-truth-and-mix-check-2026-11-06 (lane IT2, Task 3; founder D-96) - products a reviewed, sourced rule
        // says must never share a tank, given together in one saved record. Acknowledge-only: the stored record is the
        // farmer's own statement and is never changed by this alert (P1, P7). It emits nothing until the founder's agronomist
        // ticks a rule in the rule file (MixRules.Shippable is empty until then).
        new ComplianceRule(
            ComplianceRuleCode.InputMixNeverTogether,
            ComplianceSeverity.Critical,
            ComplianceSuggestedAction.AcknowledgeOnly,
            "Products that must not be mixed were given together",
            "हे मिश्रण चुकीचं आहे",
            input => InputMixRule.Evaluate(input))
    };

    /// <summary>
    /// spec: plr-d10 register G60 (founder D-204; doctrine P4) - an old dispute on a record whose "which plot" is not answered
    /// stands on no plot, and is still a dispute: it is said for the FARM (no plot, the way
    /// <see cref="ComplianceRuleCode.RepeatedSkipsPerActivity"/> reports) until he answers. The farm has one open warning of
    /// this kind; it names one waiting record, a record the whole team may see before a narrowed one, then the oldest dispute.
    /// A seat limited to chosen plots covers no farm-level warning, so it is told nothing.
    /// </summary>
    private static IEnumerable<ComplianceEvidence> DisputesAwaitingAPlot(ComplianceEvaluationInput input) =>
        UnresolvedDisputes(input)
            .Where(d => input.UndecidedPlaceLogIds?.Contains(d.Id) == true)
            .OrderBy(d => d.Audience != RecordAudience.Team)
            .ThenBy(DisputedSince)
            .ThenBy(d => d.Id)
            .Select(d =>
            {
                var since = DisputedSince(d);
                return new ComplianceEvidence(
                    d.FarmId,
                    PlotId: Guid.Empty,
                    CropCycleId: null,
                    PayloadJson: JsonSerializer.Serialize(new { dailyLogId = d.Id, disputedSince = since }),
                    DescriptionEn: $"A record has been disputed since {since:yyyy-MM-dd}. Its plot is not decided yet.",
                    DescriptionMr: $"एक नोंद {since:yyyy-MM-dd} पासून वादात आहे. तिचा प्लॉट अजून ठरलेला नाही.");
            });

    /// <summary>
    /// Every daily log that is Disputed and has stayed disputed past the 3-day
    /// cutoff — regardless of whether a compliance signal can be written for it.
    /// Stated once so the rule and
    /// <see cref="UnresolvedDisputesWithNoRepresentableSignal"/> can never drift
    /// into disagreeing about what "an unresolved dispute" is.
    /// </summary>
    public static IEnumerable<DailyLog> UnresolvedDisputes(ComplianceEvaluationInput input)
    {
        ArgumentNullException.ThrowIfNull(input);

        var cutoff = input.AsOfUtc.AddDays(-3);
        return input.DailyLogs
            .Where(d => d.CurrentVerificationStatus == VerificationStatus.Disputed)
            .Where(d => DisputedSince(d) <= cutoff);
    }

    /// <summary>
    /// spec: plr-d10 lane PRV fix pass 1 (M3) — when the dispute began: the newest Disputed verification event's own time.
    /// Never the record's <c>ModifiedAtUtc</c>, which any later stamp moves (an audience change, a photo, a correction) and
    /// which would reset the warning and print a false "disputed since" day (P4). A disputed log always has that event;
    /// should one ever lack it, the record's stamp is the honest upper bound.
    /// </summary>
    public static DateTime DisputedSince(DailyLog log)
    {
        ArgumentNullException.ThrowIfNull(log);
        return log.VerificationEvents
            .Where(v => v.Status == VerificationStatus.Disputed)
            .Select(v => (DateTime?)v.OccurredAtUtc)
            .Max() ?? log.ModifiedAtUtc;
    }

    /// <summary>
    /// LABOUR_PHASE2 P2.3 — the unresolved disputes this rule book CANNOT turn
    /// into a compliance signal, named out loud instead of vanishing inside a
    /// <c>.Where</c>.
    ///
    /// <para><b>Why they cannot be represented.</b>
    /// <see cref="ComplianceEvidence.PlotId"/> is a non-nullable <c>Guid</c>
    /// because <c>ssf.compliance_signals.plot_id</c> is <c>NOT NULL</c> and is
    /// part of the partial unique index
    /// <c>(farm_id, plot_id, rule_code, crop_cycle_id)</c>
    /// (<c>20260421045922_AddComplianceSignalsTable.cs:21,60</c>). A
    /// <c>Farm</c> scoped log names no plot, and inventing one is a fabrication
    /// this project has already ruled out (founder decision O-1). A record over
    /// several plots names them, and since D-205 its warning stands on each
    /// (<see cref="RecordWarningPlaces"/>), so it is not listed here.</para>
    ///
    /// <para><b>What this method is for.</b> So the gap is observable rather
    /// than silent. <c>EvaluateComplianceHandler</c> calls it and logs what it
    /// could not represent, naming the log ids. <c>P5</c>: a truthful missing
    /// feature beats a fake working one — but only if somebody can see that it
    /// is missing.</para>
    /// </summary>
    public static IReadOnlyList<DailyLog> UnresolvedDisputesWithNoRepresentableSignal(
        ComplianceEvaluationInput input)
        => UnresolvedDisputes(input)
            .Where(d => !d.PlotId.HasValue && !RecordWarningPlaces.IsShared(d))
            .ToList();
}
