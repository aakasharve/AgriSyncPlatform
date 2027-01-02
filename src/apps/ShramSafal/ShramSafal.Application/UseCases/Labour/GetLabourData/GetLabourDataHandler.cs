using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Application;
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Roles;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Dfes;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Labour;
using ShramSafal.Domain.Finance;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Work;

namespace ShramSafal.Application.UseCases.Labour.GetLabourData;

/// <summary>
/// Task 1.2 (spec: 2026-07-13-labour-attendance-approval-design) — assembles
/// the Option-3 wage-book <see cref="LabourDataDto"/> read-model from
/// EXISTING engines. No new tables; no writes.
///
/// <para>
/// <b>MONEY-CONSISTENCY INVARIANT (binding — founder's #1 concern).</b>
/// <c>Paid</c> (per worker and in <c>Dashboard.Money</c>) is sourced from the
/// EXACT SAME rows and correction resolution <c>GetFinanceSummaryHandler</c>
/// uses: <c>sum(CostEntry.Amount WHERE CategoryId IN ("labour_payout",
/// "labour_misc"))</c> — Decision 3a (2026-07-19): दिलं = ALL labour money
/// paid out, not only job-card settlements — with the latest
/// <see cref="ShramSafal.Domain.Finance.FinanceCorrection.CorrectedAmount"/>
/// applied when present. This guarantees the labour page's "दिलं" figure
/// equals the finance page's "Labour" total for the same farm — never
/// re-derived. Per-PERSON <c>Paid</c> stays attribution-only (labour_misc has
/// no JobCard link, so it can never be attributed to a specific worker); the
/// unattributable slice is added to <c>Dashboard.Money.Paid</c> only — see
/// step 6 below. <c>CostEntry.Amount</c> / <c>FinanceCorrection.CorrectedAmount</c>
/// are already 2dp at domain construction, so the <c>decimal.Round</c> calls in
/// this handler (including the per-entry one) are a defensive no-op, not a
/// source of truth — <c>GetFinanceSummaryHandler</c> itself only rounds the
/// per-category group sum and the grand total, never per-entry, so "mirrors
/// finance" here refers to the ROWS and correction resolution, not the
/// rounding step.
/// </para>
/// <para>
/// <b>TASK 9 (spec: 2026-08-28-labour-v2-release-1) — THE TIME WINDOW.</b>
/// Until now exactly ONE of the five dashboard tiles was period-scoped
/// (<c>ManDays</c>, hard-coded to the current week); <c>Wages</c>, <c>Logs</c>,
/// <c>Pending</c> and the recorded/owed pair were lifetime figures rendered
/// under a "या आठवड्यात" ("this week") heading. Four of the five numbers were
/// therefore false against their own label. <see cref="GetLabourDataQuery.Window"/>
/// now selects one of <see cref="LabourTimeWindow"/>'s four ranges. As of R15
/// (Task 13) EXACTLY THREE figures move with it — <c>ManDays</c>,
/// <c>Wages</c> and <c>Logs</c> — and nothing else does. Omitting the window
/// means आजपर्यंत (all time), the founder-chosen default, which is what lets a
/// client that predates the parameter keep working. Note the one deliberate
/// consequence: <c>ManDays</c> under the DEFAULT window is now all-time rather
/// than this-week — it stopped being the odd one out.
/// </para>
/// <para>
/// <b>R15 (ruling, Task 13, spec: 2026-08-28-labour-v2-release-1) — THE MONEY
/// CARD IS A POSITION CARD, ALL-TIME THROUGHOUT.</b> R13 below was right that
/// <c>Owed</c> is a balance, but it was applied at the wrong GRANULARITY:
/// <c>Owed</c> alone left the window while <c>Recorded</c> and <c>Paid</c> —
/// the other two terms of the SAME card — stayed windowed. That card draws ONE
/// stacked bar whose entire grammar is the identity <c>काम झालं = दिलं + उचल +
/// बाकी</c>, so the mix drew incommensurable quantities as parts of one whole:
/// on the release fixture under आज the header read ₹1,000 above a bar of ₹100
/// + ₹13,500. Every member of <see cref="LabourMoneyDto"/> is therefore now
/// computed from the ALL-TIME §2b/§3b dictionaries and the identity holds by
/// construction. The same reasoning applies ONE LEVEL DOWN: per-person
/// <c>RecordedWages</c>/<c>Paid</c> are the two terms a worker's बाकी/देय is
/// struck from, so they are a settlement position too and are also all-time.
/// The <c>Wages</c> tile (दिलं for the period) is what remains windowed, and
/// it is still the figure that must reconcile with the finance page for the
/// same window.
/// </para>
/// <para>
/// <b><c>Pending</c> is NEVER window-scoped</b> (founder ruling, Task 9). It is
/// an approval INBOX — work still waiting on the owner — not a statistic. A
/// time filter that hid a log awaiting his approval would not be a narrower
/// view, it would be a lost obligation. It is computed from the UNFILTERED
/// log set whatever window is in force, and so is the <c>Review</c> list it
/// summarises. Do not "fix" this to match the other tiles.
/// </para>
/// <para>
/// <b><c>Owed</c>/<c>Money.Owed</c> is ALSO NEVER window-scoped</b> (R13
/// ruling, Task 10, spec: 2026-08-28-labour-v2-release-1 — corrects Task 9,
/// which windowed it). बाकी देणं ("still to give") reads to a farmer as an
/// OUTSTANDING POSITION — what he currently owes — not "of this window's
/// work, how much is unpaid". Windowing it made those two different
/// questions share identical words: a farmer who owes ₹5,000 overall but has
/// paid off everything billed today would have seen बाकी देणं ₹0 under आज,
/// which is the app lying to him about money he owes. <c>Owed</c> is
/// therefore always <c>RecordedWages − Paid − Advance</c> computed from
/// ALL-TIME inputs (<c>recordedWagesByWorkerAllTime</c> /
/// <c>paidByWorkerAllTime</c> in §2b/§3b below). R15 (Task 13) — this
/// paragraph used to end "never the windowed figures that drive the
/// <c>Recorded</c>/<c>Wages</c> tiles, those two ARE flows". Half of that was
/// the defect: <c>Recorded</c> is not a flow, it is the HEADER this balance is
/// struck against, and the two had to share a basis. <c>Wages</c> is the flow,
/// and it is now the only windowed money figure on the screen.
/// </para>
/// <para>
/// <b>The window is IST-anchored</b> via <see cref="FarmLocalDay"/>. The old
/// week boundary came off <c>clock.UtcNow.Date</c>, which is a day behind the
/// farmer's between 00:00 and 05:30 IST — and early morning is when farm work
/// happens, so this was not a rare edge. The analytics side hit the identical
/// defect and fixed it the same way (<c>20260817150453_WvfdWeekBoundaryToIst</c>).
/// One rule, one owner: the single <c>FarmLocalDay.From(clock.UtcNow)</c> call
/// below is the only timezone arithmetic in this read-model — every column the
/// window is compared against is already a farm-local <c>DateOnly</c>.
/// </para>
/// <para>
/// <c>RecordedWages</c> ("काम झालं") is a DISTINCT number: the sum of
/// <see cref="JobCard.EstimatedTotal"/> for the worker's cards in
/// {Completed, VerifiedForPayout, PaidOut}. <c>Advance</c> ("उचल") is 0 until
/// Stage 4 (<c>LabourAdvance</c>). <c>Owed</c> ("बाकी") is always DERIVED as
/// <c>RecordedWages − Paid − Advance</c> — never stored. Now that <c>Paid</c>
/// can include farm-wide labour_misc spend with no matching JobCard,
/// <c>Owed</c> CAN legitimately go negative (paid more than what job cards
/// have recorded) — that is a correct, honest number, not a bug; the client
/// is responsible for presenting a negative Owed honestly rather than
/// mislabeling it as an "उचल" advance (see labourMock.ts netBalance). R13
/// (Task 10) + R15 (Task 13) — the <c>RecordedWages</c>/<c>Paid</c> this
/// subtraction uses are the ALL-TIME dictionaries (§2b/§3b), and so are the
/// values a person's row and the money card display, so the subtraction and
/// the figures shown beside it are now on one basis. The only windowed money
/// figure left on the screen is the <c>Wages</c> tile.
/// </para>
/// <para>
/// <see cref="LabourAssignment.TotalCost"/> / <see cref="LabourAssignment.WagePerPerson"/>
/// are NEVER used for any wage-book figure (NO-MULTIPLY voice-stated estimate,
/// null→0 — a different number by design). LabourAssignment here is
/// DESCRIPTIVE only (count/shift/task/names) and an interim man-days source
/// for the Dashboard until the Stage 5 attendance ledger lands.
/// </para>
/// </summary>
public sealed class GetLabourDataHandler(IShramSafalRepository repository, IClock clock)
    : IHandler<GetLabourDataQuery, LabourDataDto>
{
    private static readonly string[] AvatarTones = ["or", "em", "bl", "vi", "rs", "am"];

    /// <summary>
    /// Task 20 - joins the several plots (or several tasks) one log can carry.
    /// A middle dot, not a comma: it is the separator the labour screens
    /// already read as "and also", and it carries no language.
    /// </summary>
    private const string SeparatorMiddot = " · ";

    public async Task<Result<LabourDataDto>> HandleAsync(GetLabourDataQuery query, CancellationToken ct = default)
    {
        if (query.FarmId.IsEmpty || query.CallerUserId.IsEmpty)
        {
            return Result.Failure<LabourDataDto>(ShramSafalErrors.InvalidCommand);
        }

        // ── 0. The requested time window (Task 9), resolved in the FARMER'S
        //       timezone. This is the only place an instant becomes a date in
        //       this handler; everything downstream compares farm-local
        //       DateOnly columns (DailyLog.LogDate, CostEntry.EntryDate,
        //       JobCard.PlannedDate) against it. An unrecognised value is
        //       REJECTED rather than quietly widened to all-time — answering a
        //       question the caller did not ask, under a heading that says
        //       otherwise, is the defect this task exists to remove (same
        //       stance as GetFinanceSummaryHandler.NormalizeGroupBy).
        var farmLocalToday = FarmLocalDay.From(clock.UtcNow);
        // PLR-D10 I23 — the optional anchor picks a past week / month (founder D-16).
        var window = LabourTimeWindow.TryParseAnchor(query.Anchor, out var anchor)
            ? LabourTimeWindow.Resolve(query.Window, farmLocalToday, anchor)
            : null;
        if (window is null)
        {
            return Result.Failure<LabourDataDto>(ShramSafalErrors.InvalidCommand);
        }

        var callerRole = await repository.GetUserRoleForFarmAsync(query.FarmId.Value, query.CallerUserId.Value, ct);
        if (callerRole is null)
        {
            return Result.Failure<LabourDataDto>(ShramSafalErrors.Forbidden);
        }
        var resolvedCallerRole = callerRole.Value;

        // spec: 2026-08-25-prod-cutover-waves — founder ruling 2026-08-27. The review
        // inbox (§8) lists logs by asking the FSM what this caller may do next. Asked
        // on role alone it would hide a Confirmed log from the very member the owner
        // GRANTED approval authority to — the button would not merely be disabled, the
        // row would not exist. Same flag the decision path reads, one place.
        //
        // lane 2b (founder D-26 / D-44) — the seat's AUTHORITIES at this moment, read once: confirm
        // records (the review inbox and its buttons), take हजेरी (labour edits, the crew).
        // lane MU-3 (founder D-22 / D-26) — and the VIEW: the wage book (every rupee) only to a seat that
        // sees wages, or the primary account holder; never by the सहमालक label alone.
        var callerAccess = await repository.GetFarmAccessForUserAsync(query.FarmId.Value, query.CallerUserId.Value, ct);
        var readAtUtc = clock.UtcNow;
        var hasConfirmAuthority = FarmAccessPolicy.Holds(callerAccess, FarmAuthority.ConfirmRecords, readAtUtc);
        var holdsTakeAttendance = FarmAccessPolicy.Holds(callerAccess, FarmAuthority.TakeAttendance, readAtUtc);
        var seesWages = FarmReadScope.Of(query.FarmId.Value, callerAccess, readAtUtc)?.SeeWages == true;
        // spec: plr-d10 lane MU-4 fix pass 1 (H2, M1) — the seat's read scope: own work (the कामगार label OR the स्वतःचं
        // काम scope, ONE rule) picks the own-row view below, and chosen plots narrow the page's plot work and money.
        var callerReadScope = FarmReadScope.Of(query.FarmId.Value, callerAccess, readAtUtc);
        // spec: plr-d10 lane MU-1 (founder D-70 option 2, F124) — day wages: a seat on chosen plots sees none (the page's
        // day-wage figure, a crew's stated amount, the words that name money); the wage book (job-card money) stays.
        var seesDayWages = callerReadScope?.SeeDayWages == true;
        // The place rule, read once for this page (records, job cards' payouts): the same visibility every door asks.
        var recordVisibility = await RecordVisibility.ForFarmAsync(repository, query.FarmId.Value, query.CallerUserId.Value, readAtUtc, ct);

        // ── 1. Memberships → labour People (Worker / Mukadam only — owners
        //       and other roles are not "labour"). ──────────────────────────
        var memberships = await repository.GetFarmMembershipsAsync(query.FarmId, ct);
        var labourMemberships = memberships
            .Where(m => m.Status == MembershipStatus.Active
                && (m.Role == AppRole.Mukadam || m.Role == AppRole.Worker))
            .ToList();

        // ── 2. JobCards for the farm → per-worker RecordedWages (काम झालं). ──
        // Read farm-scoped and UNFILTERED. Task 9 additionally grouped these
        // by `window.Contains(jc.PlannedDate)` to drive a windowed काम झालं;
        // R15 (Task 13) deleted that grouping outright rather than leaving it
        // computed-and-unread. काम झालं is one term of a settlement position —
        // both farm-wide (`Money.Recorded`) and per person — and every term of
        // a position is all-time, so §2b below is now the ONLY grouping this
        // handler makes of job cards. Nothing on the screen asks "how much
        // work was recorded in this window" any more; the windowed money
        // question that remains is `Wages` (दिलं for the period), which comes
        // off CostEntry rows in §3, not off job cards.
        //
        // Filtered/grouped HERE rather than in SQL — unlike the two reads
        // below — because GetJobCardsForFarmAsync is shared with
        // GetJobCardsForFarmHandler; this feature does not get to re-shape
        // another use case's port.
        // lane MU-4 fix pass 1 (M1; orchestrator call 3, D-70) — job cards and their payouts are PLOT work: a seat on
        // chosen plots counts only his plots' cards here (what each person did, owed and was paid on them).
        var jobCards = (await repository.GetJobCardsForFarmAsync(query.FarmId, statusFilter: null, ct))
            .Where(j => callerReadScope?.PlotIds is null || callerReadScope.CoversPlot(j.PlotId))
            .ToList();

        // ── 2b. Per-worker काम झालं, ALL TIME — R13 (ruling, Task 10) for the
        //       balance, widened to the whole card by R15 (ruling, Task 13).
        //       `Owed` is a BALANCE ("what do I currently owe") and
        //       `Recorded`/per-person `RecordedWages` are the header that
        //       balance is struck against, so none of them may be derived from
        //       a windowed slice — see the class doc above.
        //
        //       PlannedDate (the day the work was FOR) is still the only
        //       farm-local calendar date the aggregate carries; it no longer
        //       has anything to be compared against here, but keep it in mind
        //       before ever re-introducing a windowed job-card figure:
        //       CompletedAtUtc/CreatedAtUtc are UTC instants recording when a
        //       STATUS changed, and keying a farmer-facing period off them
        //       would both re-introduce IST skew and credit last week's work
        //       to whenever someone got round to marking it done.
        var recordedWagesByWorkerAllTime = jobCards
            .Where(jc => jc.AssignedWorkerUserId is not null
                && jc.Status is JobCardStatus.Completed or JobCardStatus.VerifiedForPayout or JobCardStatus.PaidOut)
            .GroupBy(jc => jc.AssignedWorkerUserId!.Value.Value)
            .ToDictionary(
                g => g.Key,
                g => decimal.Round(g.Sum(jc => jc.EstimatedTotal.Amount), 2, MidpointRounding.AwayFromZero));

        // Task 1 (spec: 2026-08-28-labour-v2-release-1, P4) / R6 polarity —
        // whether ANY job-card evidence exists on this farm at all. Production
        // holds ZERO job cards, so this dictionary is always empty there; that
        // is an ABSENCE of evidence, not evidence of zero, and must not be
        // conflated with "nobody earned anything". Gates the per-person and
        // farm-wide काम झालं/बाकी figures below: null, never a fabricated ₹0,
        // whenever it is false. R15 (Task 13) — asked of the WHOLE farm
        // history, which is now the only basis any of those figures uses.
        //
        // Note the shape this differs from — ManDays below, where a logged day
        // with no labour on it IS a real zero — because a JobCard has no "the
        // day was recorded and it held no job card" counterpart: nothing else
        // in the model asserts a day had no work worth recording.
        var hasJobCardEvidenceAllTime = recordedWagesByWorkerAllTime.Count > 0;

        // ── 3. Labour CostEntries — labour_payout + labour_misc (finance-consistent Paid — दिलं). ──
        // Decision 3a (2026-07-19): दिलं = ALL labour money paid out, not just
        // job-card settlements — labour_misc (generic voice/manual labour
        // spend, no JobCard link) is included alongside labour_payout so this
        // reconciles with the finance page's "Labour" bucket (same two
        // categories the frontend's mapCategory() collapses into one).
        // Mirrors GetFinanceSummaryHandler's ROWS and latest-correction
        // resolution — that's what keeps this page and the finance page
        // agreeing. It does NOT mirror that handler's rounding: values are
        // already 2dp at domain construction (CostEntry.Amount /
        // FinanceCorrection.CorrectedAmount), so the decimal.Round calls
        // below are a defensive no-op. GetFinanceSummaryHandler itself only
        // rounds its group sum + grand total, never per-entry.
        //
        // Task 9 — दिलं is now scoped to the window by CostEntry.EntryDate,
        // which is the SAME date column GetFinanceSummaryHandler's own
        // fromDate/toDate filter uses. That is what keeps the money-consistency
        // invariant true per PERIOD and not merely per lifetime: labour "दिलं"
        // for a window equals the finance page's "Labour" bucket for the same
        // window. It is also why an empty window reports ₹0 rather than "—":
        // finance sums an empty range to 0, and two screens showing the same
        // rows must not contradict each other about whether the answer is
        // knowable. Unlike a daily log, a payment made through the app cannot
        // exist without leaving a row here — within the ledger the app owns, no
        // row IS no payment.
        // lane MU-4 fix pass 1 (M1) — a payout on another plot (or the farm's, not his) is not his to add up.
        var payoutRows = (await repository.GetLabourPayoutCostEntriesWithJobCardAsync(
                query.FarmId, window.FromDate, window.ToDateInclusive, ct))
            .Where(r => !recordVisibility.IsOutOfPlace(Domain.RecordPrivacy.RecordKinds.CostEntry, r.CostEntry.Id))
            // spec: plr-d10 lane MU-1 fix round 1 (D-70 option 2; review HIGH-1) - a crew's total stored as a labour_misc
            // entry is the day wage times the headcount: a seat on chosen plots that holds see wages adds none of it up
            // (the मजुरी tile, Money.Paid); job-card payouts (labour_payout) stay.
            .Where(r => !DayWageMoney.HiddenFrom(callerReadScope, r.CostEntry, query.CallerUserId.Value))
            .ToList();
        var latestCorrections = BuildLatestCorrections(
            await repository.GetCorrectionsForEntriesAsync(payoutRows.Select(r => r.CostEntry.Id), ct));

        // Farm-wide money paid that CANNOT be attributed to a specific person
        // (labour_misc has no JobCard link, so AssignedWorkerUserId is always
        // null for it — a job-card-settled payout whose worker has since LEFT
        // the farm is a DIFFERENT case, handled below by the `people`-only
        // rollup, not here). Real money paid out either way — decision 3a
        // requires it in the farm-wide दिलं total even with no person to
        // attach it to; per-person Paid stays untouched (residual: per-person
        // attribution stays partial until job cards are in real use).
        var (paidByWorker, unattributedPaid) = AggregatePayouts(payoutRows, latestCorrections);

        // ── 3b. The SAME payout aggregation, unwindowed — R13 (ruling, Task
        //       10), widened by R15 (ruling, Task 13). `Owed`'s other input
        //       (`Paid`) must be all-time for the identical reason §2b's
        //       `RecordedWages` is: a balance answers "what do I currently
        //       owe", and mixing a windowed numerator with an all-time
        //       denominator (or the reverse) manufactures a figure no evidence
        //       supports. Under R15 this pass also feeds the money card's own
        //       दिलं (`Money.Paid`) and every per-person `Paid`, because those
        //       sit beside a बाकी struck from them and must share its basis.
        //       `payoutRows`/`paidByWorker` above stay windowed and drive the
        //       ONE money figure that is still a flow: the `Wages` tile.
        //
        //       When the requested window IS आजपर्यंत already, `window.FromDate`/
        //       `ToDateInclusive` are both null and re-querying would return
        //       the IDENTICAL rows fetched above — reuse them rather than
        //       hitting Postgres twice for one request.
        List<(CostEntry CostEntry, Guid? AssignedWorkerUserId)> payoutRowsAllTime;
        Dictionary<Guid, FinanceCorrection> latestCorrectionsAllTime;
        if (window.FromDate is null && window.ToDateInclusive is null)
        {
            payoutRowsAllTime = payoutRows;
            latestCorrectionsAllTime = latestCorrections;
        }
        else
        {
            payoutRowsAllTime = (await repository.GetLabourPayoutCostEntriesWithJobCardAsync(query.FarmId, null, null, ct))
                .Where(r => !recordVisibility.IsOutOfPlace(Domain.RecordPrivacy.RecordKinds.CostEntry, r.CostEntry.Id))
                .Where(r => !DayWageMoney.HiddenFrom(callerReadScope, r.CostEntry, query.CallerUserId.Value))
                .ToList();
            latestCorrectionsAllTime = BuildLatestCorrections(
                await repository.GetCorrectionsForEntriesAsync(payoutRowsAllTime.Select(r => r.CostEntry.Id), ct));
        }
        var (paidByWorkerAllTime, unattributedPaidAllTime) = AggregatePayouts(payoutRowsAllTime, latestCorrectionsAllTime);

        // ── 4. Display names (cross-context, safe — mirrors sync-pull operators). ──
        // Task 9 — this read stays UNFILTERED on purpose. It feeds three
        // different things with two different scoping rules, and collapsing
        // them into one windowed query would silently window the wrong ones:
        //   * `farmLogs`   — the review inbox (§8) and its Pending count, which
        //                    the founder ruled must NEVER be time-filtered, plus
        //                    the operator display names those rows need.
        //   * `windowLogs` — the `Logs` tile, and the "did we hear anything
        //                    about these days at all" test the man-days rule
        //                    turns on (§7).
        // spec: plr-d10 lane PRV (founder D-26; fix pass 1, H1) — everything this page builds from RECORDS counts only the
        // records he may see: the review inbox, the Logs tile, the man-days, the money AND the हजेरी ledger's work words,
        // उक्ते dots and crew rows. Only the attendance marks themselves (who was there, day / night, hours) are not
        // narrowed: हजेरी is shared farm-day truth, and a record's privacy never hides it (orchestrator call 1).
        var everyFarmLog = await repository.GetDailyLogsByFarmAsync(query.FarmId, ct);
        var farmLogs = everyFarmLog.Where(l => recordVisibility.MaySeeLog(l.Id)).ToList();
        // lane PRV fix pass 2 (D-69) — records he may see whose OWN money is kept from him: on this page their amounts are
        // withheld (and their words when they name money), exactly as for a seat without see money; their work still counts.
        var moneyHiddenLogIds = await RecordMoneyAccess.LogsWithHiddenMoneyAsync(repository, farmLogs, recordVisibility, ct);
        var windowLogs = farmLogs.Where(l => window.Contains(l.LogDate)).ToList();

        var reviewOperatorIds = new List<Guid>();
        reviewOperatorIds.AddRange(farmLogs.Select(l => l.OperatorUserId.Value));
        // plr-d10 register G27 - and whoever confirmed, approved or doubted a record, so the checking list can name him.
        reviewOperatorIds.AddRange(farmLogs.SelectMany(l => l.DeliberateDecisions()).Select(v => v.VerifiedByUserId.Value));

        var operatorIds = labourMemberships.Select(m => m.UserId.Value)
            .Concat(reviewOperatorIds)
            .Distinct()
            .ToList();
        var operators = await repository.GetOperatorsByIdsAsync(operatorIds, ct);
        var displayNameByUserId = operators.ToDictionary(o => o.UserId, o => o.DisplayName);
        // plr-d10 register G27 (P4) - only a Marathi name the person saved himself; no row here means none is held.
        var marathiNameByUserId = operators
            .Where(o => !string.IsNullOrWhiteSpace(o.NameMr))
            .ToDictionary(o => o.UserId, o => o.NameMr!);

        // ── 5. Assemble People (Option-3 wage-book fields per person). ──────
        var people = new List<LabourPersonDto>();
        var seenPersonIds = new HashSet<string>();
        var toneIndex = 0;

        foreach (var membership in labourMemberships)
        {
            var workerId = membership.UserId.Value;
            var personId = workerId.ToString();
            if (!seenPersonIds.Add(personId))
            {
                continue; // defends the "People ids are unique" wire-contract invariant.
            }

            // Task 1 (P4) — null when THIS worker carries no job-card evidence
            // (no Completed/VerifiedForPayout/PaidOut card), never a fabricated
            // ₹0. `TryGetValue` in place of `GetValueOrDefault`: the latter
            // silently substitutes decimal's default (0m) for "not found",
            // which is exactly the conflation this task removes.
            //
            // R15 (Task 13) — read from the ALL-TIME dictionaries. These two
            // numbers are not this window's flows; they are the two terms the
            // client subtracts to state this worker's बाकी/देय next to his name
            // (`labour.types.ts` netBalance), and a balance is true as of now.
            // Windowed, they made the same defect the money card had, one level
            // down: a man still owed ₹8,000 read as owed nothing under आज. It
            // was unreachable only because leaving आढावा resets the window
            // (Task 12) — persisting the window would have armed it, so it is
            // fixed at the source rather than left as a landmine.
            var recordedWages = recordedWagesByWorkerAllTime.TryGetValue(workerId, out var recordedWagesValue)
                ? recordedWagesValue
                : (decimal?)null;
            var paid = paidByWorkerAllTime.GetValueOrDefault(workerId);
            const decimal advance = 0m; // Stage 4 (LabourAdvance) — not yet built.

            // spec: plr-d10 (test app register G67; P4) - a person with no name held is sent with NO name: the server puts
            // neither an English stand-in nor a piece of his id where a name goes. The phone says so in his language.
            var displayName = displayNameByUserId.GetValueOrDefault(workerId) is { } held && !string.IsNullOrWhiteSpace(held)
                ? held
                : string.Empty;
            var role = membership.Role == AppRole.Mukadam ? "mukadam" : "worker";
            // Task 9 — both ends read in the FARMER's timezone. Mixing a UTC
            // day-boundary into a figure a farmer reads as "days on my farm" is
            // the same defect as the UTC week; one rule (FarmLocalDay), applied
            // to both sides of the subtraction.
            var daysActive = Math.Max(
                0, farmLocalToday.DayNumber - FarmLocalDay.From(membership.GrantedAtUtc).DayNumber);

            people.Add(new LabourPersonDto(
                Id: personId,
                Name: displayName,
                Initial: displayName.Length > 0 ? displayName[..1] : "?",
                Tone: AvatarTones[toneIndex++ % AvatarTones.Length],
                Role: role,
                Verified: true, // sourced from an app FarmMembership — an app-registered worker.
                Temporary: false,
                TaskScope: null,
                AppointedById: null,
                RecordedWages: recordedWages,
                Paid: paid,
                Advance: advance,
                TodayStatus: null, // Stage 5 attendance ledger.
                DaysThisWeek: null, // Stage 5 attendance ledger.
                MemberIds: null,
                Trust: null, // Reliability scoring is a separate read-model (WorkerProfile), not this task.
                Access: "review", // trust-graduation not yet built — every worker defaults to owner-review.
                DaysActive: daysActive,
                CleanRecord: null,
                NameMr: marathiNameByUserId.GetValueOrDefault(workerId)));
        }

        // ── 6. Dashboard rollups — SAME population as the People rows below,
        //       PLUS farm-wide unattributed labour spend (Decision 3a). ──────
        // Every rollup here is summed over the ACTIVE ROSTER — `people` (the
        // list assembled in step 5) or the `activeWorkerIds` that produced it —
        // never over a raw by-worker dictionary. Those dictionaries can hold a
        // worker who was paid and then suspended/exited; summing one directly
        // would let a paid total include money for someone the recorded total
        // no longer counts, driving Owed negative even though every row shown
        // on screen reconciles. A paid-then-departed worker's historical pay is
        // out of Stage-1 scope (a former-workers view is a later stage).
        //
        // The paid totals are DIFFERENT in one respect: each adds its own
        // `unattributed…` slice — labour_misc entries (and any orphaned
        // labour_payout with no JobCard link) that were never attributable to
        // an active person still ARE real money the farmer paid out, and
        // Decision 3a requires दिलं to equal ALL labour money paid, matching
        // the finance page. Per-person Paid stays attribution-only; only these
        // farm-wide totals absorb the unattributed slice.
        //
        // R15 (Task 13) — `totalPaid` here is the WINDOWED figure and it now
        // has exactly ONE consumer left: the `Wages` (मजुरी) tile. It is
        // summed straight from the windowed §3 dictionary rather than from
        // `people.Sum(p => p.Paid)`, because a person's `Paid` is all-time as
        // of R15 and summing it would silently turn the one remaining windowed
        // money figure all-time too. `activeWorkerIds` is the same population
        // `people` was built from, so the roster rule above still holds.
        var activeWorkerIds = labourMemberships.Select(m => m.UserId.Value).Distinct().ToList();
        var totalPaid = decimal.Round(
            activeWorkerIds.Sum(id => paidByWorker.GetValueOrDefault(id)) + unattributedPaid,
            2, MidpointRounding.AwayFromZero);
        // (`p.Advance` is nullable ONLY for the D-H8 view projection applied at
        // the single Result.Success site; HERE, pre-projection, it is the
        // builder's own 0m constant from §4 above — this is not a
        // coalesce-a-withheld-figure-to-zero, which stays forbidden.)
        var totalAdvance = decimal.Round(people.Sum(p => p.Advance ?? 0m), 2, MidpointRounding.AwayFromZero);

        // THE MONEY CARD, in full — R13 (ruling, Task 10) for `Owed`, widened
        // to all four of its figures by R15 (ruling, Task 13). Every one of
        // them is a POSITION as of now, so all three inputs come from the
        // ALL-TIME §2b/§3b dictionaries, restricted to the SAME active roster
        // the windowed `totalPaid` above uses — a paid-then-departed worker's
        // historical pay must not drag the balance negative, on any basis.
        //
        // Deriving all four here, from one basis, is what makes the card's own
        // identity — काम झालं = दिलं + उचल + बाकी — true BY CONSTRUCTION rather
        // than by coincidence. Task 9 computed `Recorded`/`Paid` from the
        // window and `Owed` from all time, and the bar drawn from that mix put
        // ₹100 + ₹13,500 inside a ₹1,000 header. If a future task ever needs a
        // windowed काम झालं again, it must be a SEPARATE field with its own
        // label — not these.
        //
        // `totalAdvance` needs no all-time counterpart: Advance is hard-coded
        // 0m for everyone regardless of window (Stage 4 — LabourAdvance — is
        // not built yet), so it already IS the all-time figure.
        //
        // `totalRecordedAllTime`/`totalOwed` are `null` exactly when
        // `hasJobCardEvidenceAllTime` is false — never a fabricated ₹0, and
        // never a balance derived from an unknown. Do NOT gate this on "every
        // person's RecordedWages happens to be null": an active roster with
        // zero members would then vacuously read as "unknown" even when real
        // evidence exists elsewhere (e.g. for a departed worker), which is a
        // different and legitimate `0m` case.
        var totalRecordedAllTime = hasJobCardEvidenceAllTime
            ? decimal.Round(
                activeWorkerIds.Sum(id => recordedWagesByWorkerAllTime.GetValueOrDefault(id)),
                2, MidpointRounding.AwayFromZero)
            : (decimal?)null;
        var totalPaidAllTime = decimal.Round(
            activeWorkerIds.Sum(id => paidByWorkerAllTime.GetValueOrDefault(id)) + unattributedPaidAllTime,
            2, MidpointRounding.AwayFromZero);
        var totalOwed = totalRecordedAllTime is null
            ? (decimal?)null
            : decimal.Round(totalRecordedAllTime.Value - totalPaidAllTime - totalAdvance, 2, MidpointRounding.AwayFromZero);

        // ── 7. Man-days for the WINDOW (interim, from LabourAssignment.WorkerCount
        //       — NO-MULTIPLY descriptive only). ─────────────────────────────
        // Task 9 — the week is no longer computed here at all: the window
        // (§0) owns both bounds, IST-anchored, and this read simply asks for
        // the assignments whose parent log falls inside it. The upper bound is
        // new — the old query was `LogDate >= weekStart` with nothing on the
        // other side, so a day dated ahead of today counted inside "this week".
        var windowAssignments = (await repository.GetLabourAssignmentsForFarmInWindowAsync(
                query.FarmId, window.FromDate, window.ToDateInclusive, ct))
            .Where(a => recordVisibility.MaySeeLog(a.DailyLogId))
            .ToList();

        // Task 6 (spec: 2026-08-28-labour-v2-release-1, P4) — LabourHeadcount.Resolve
        // now returns null for an assignment whose headcount was never stated
        // at all ("we were not told", not "nobody came"). LINQ's own
        // Sum(IEnumerable<int?>) would silently treat that identically to a
        // real 0 — it returns 0 for an all-null (or empty) sequence, never
        // null — which is exactly the fabrication this task removes, just
        // moved from JS `null + n` into LINQ instead of out of it. So it is
        // deliberately not used here.
        //
        // Fix round 1/5 — THREE cases, not two, mirroring Task 1's `hasJobCardEvidence`
        // ruling (R6) correctly instead of inverting it. Task 9 narrows "this
        // week" to "the window" throughout; the rule itself is untouched:
        //   1. NO daily log at all inside the window (`windowLogs`, from the
        //      unfiltered §4 read) — we have no record of those days whatsoever.
        //      Silence is not a statement: UNKNOWN, same polarity as R6.
        //   2. Logs exist inside the window, but NONE of them carries a
        //      LabourAssignment — the farmer told us about those days and none
        //      involved hired labour. That IS a real fact: a genuine 0.
        //   3. Logs carry labour, but no assignment in it ever stated a headcount —
        //      UNKNOWN (unchanged from the first pass at this task).
        // "Assignment contributes nothing to the sum" (not a fabricated 0) still
        // holds inside case 3's mixed sub-case: a known figure among unknowns is
        // never poisoned to null, and an unknown one never drags a known sum down.
        var hasLogsInWindow = windowLogs.Count > 0;
        var resolvedHeadcounts = windowAssignments
            .Select(a => LabourHeadcount.Resolve(a.WorkerCount, a.MaleCount, a.FemaleCount))
            .ToList();
        var manDays = !hasLogsInWindow
            ? (decimal?)null                                          // case 1: no record of the window at all.
            : resolvedHeadcounts.Count == 0
                ? 0m                                                  // case 2: logged days, none involved labour.
                : resolvedHeadcounts.All(h => h is null)
                    ? (decimal?)null                                  // case 3: labour logged, headcount never stated.
                    : (decimal?)resolvedHeadcounts.Sum(h => h ?? 0);   // real evidence — sum the known ones.

        // ── 8. Review — Draft/Confirmed logs still awaiting the owner. ─────
        // Task 9, FOUNDER RULING — this reads `farmLogs`, the UNFILTERED set,
        // and must keep doing so under every window. The review inbox is an
        // obligation, not a statistic: a day still waiting on the owner's
        // approval does not stop waiting because he switched the dashboard to
        // "आज". Narrowing it would not show him less, it would hide work he
        // owes an answer on, with no signal that anything was hidden. The
        // `Pending` count below is the same list's size for the same reason —
        // if one were windowed and the other not, the tile and the list under
        // it would disagree on one screen.
        //
        // Task 20 (spec: 2026-08-28-labour-v2-release-1) - ordered newest-first
        // by LogDate, the date the card itself SHOWS. It was ModifiedAtUtc,
        // which is when a row was last touched: a three-week-old day re-synced
        // this morning sorted above yesterday's, so the visible date column ran
        // in no order the farmer could see. ModifiedAtUtc stays as the
        // tiebreak, so two logs for the same day still order deterministically.
        var reviewLogs = farmLogs
            .Where(l => l.CurrentVerificationStatus is VerificationStatus.Draft or VerificationStatus.Confirmed
                && VerificationStateMachine.GetAvailableTransitions(
                    l.CurrentVerificationStatus, resolvedCallerRole, hasConfirmAuthority).Length > 0)
            .OrderByDescending(l => l.LogDate)
            .ThenByDescending(l => l.ModifiedAtUtc)
            .ToList();

        // -- 8a. Task 20 - THE FACTS THE APPROVAL CARD IS JUDGED ON. ---------
        // Every review row used to ship a hard-coded
        // `new LabourPointsDto(null, null, null, null, [])`. The client renders
        // points faithfully, so a mukadam's eight-worker cane-cutting day with
        // a stated total reached the owner as a coloured circle, a name and a
        // relative date - nothing to judge. An owner with a backlog then taps
        // the bulk-approve button and approves work he never saw, after which
        // the record says he checked it. That is worse than having no approval
        // step at all, so the facts are resolved here.
        //
        // The review list reads the UNFILTERED `farmLogs` under every window
        // (founder ruling, above), so its engagements must be read unfiltered
        // too: asking the windowed set would blank the points of every card
        // outside the current window while still showing the card, which is the
        // same defect wearing a different mask. When the window IS alltime the
        // §7 read already returned exactly this set - reuse it rather than
        // hitting Postgres twice for one request (same reasoning as §3b).
        var allAssignments = window.FromDate is null && window.ToDateInclusive is null
            ? windowAssignments
            : (await repository.GetLabourAssignmentsForFarmInWindowAsync(query.FarmId, null, null, ct))
                .Where(a => recordVisibility.MaySeeLog(a.DailyLogId))
                .ToList();
        var assignmentsByLogId = allAssignments
            .GroupBy(a => a.DailyLogId)
            .ToDictionary(g => g.Key, g => g.ToList());

        // plr-d10 register G25 (D-204) - the records (of the queue and of today) whose "which plot" is not answered: the plot
        // they are kept on is never named as where the work was.
        var plotUndecided = await OpenPlaceRecords.AmongAsync(
            repository, reviewLogs.Concat(farmLogs.Where(l => l.LogDate == farmLocalToday)), ct);

        // Plot NAMES, and only when some row in the queue actually names a plot
        // - a farm whose logs are all farm-wide has nothing to resolve and
        // should not pay for a query to learn that.
        var plotNameById = reviewLogs.Any(l => l.PlotIds.Count > 0)
            ? (await repository.GetPlotsByFarmIdAsync(query.FarmId.Value, ct))
                .ToDictionary(p => p.Id, p => p.Name)
            : [];

        // spec: dfes-input-truth-and-mix-check-2026-11-06 (lane IT3, Task 3a; founder D-95) - the products each card names, from
        // the record's LATEST stored content, the library's match and the newest answers. Read once for the queue and only
        // for the records whose words this reader may hear (the speaker, the primary account holder, a holder of the confirm-
        // records authority - the same rule as the original voice and his words in the pull); the others keep a blank list.
        // Checking never blocks मंजूर: nothing here is read by the confirm path.
        var wordsLogs = reviewLogs
            .Where(l => l.OperatorUserId.Value == query.CallerUserId.Value
                || resolvedCallerRole == AppRole.PrimaryOwner
                || hasConfirmAuthority)
            .ToList();
        var judgedProducts = await ProductIdentityReader.JudgeAsync(repository, wordsLogs, ct);

        // spec: r18-build-plan-2026-12-31 (W6.3b) - the opened note's "who said it, with his role" and "his own words". The role is the
        // recorder's labour seat on this farm (the people list's own words, §1); an owner holds none, so his notes carry no role. The words
        // are the record's `fullTranscript` as its latest stored content keeps it, for the readers above who may also hear money words
        // (the speaker, or a seat with see wages: his words can state a named worker's pay, D-67). Never rebuilt from the parts.
        var labourRoleByUserId = labourMemberships
            .GroupBy(m => m.UserId.Value)
            .ToDictionary(g => g.Key, g => g.Any(m => m.Role == AppRole.Mukadam) ? "mukadam" : "worker");
        var spokenLogIds = wordsLogs
            .Where(l => l.OperatorUserId.Value == query.CallerUserId.Value || Services.MoneyMention.HearsMoneyWords(callerReadScope))
            .Select(l => l.Id)
            .ToList();
        var spokenTextByLogId = spokenLogIds.Count == 0
            ? new Dictionary<Guid, string>()
            : (await repository.GetCurrentDailyLogContentsAsync(spokenLogIds, ct))
                .Where(c => c.FarmId == query.FarmId) // E4
                .Select(c => (c.DailyLogId, Text: SpokenTextOf(c.DocumentJson)))
                .Where(c => c.Text is not null)
                .GroupBy(c => c.DailyLogId)
                .ToDictionary(g => g.Key, g => g.First().Text!);

        var review = reviewLogs
            .Select(l =>
            {
                var who = displayNameByUserId.GetValueOrDefault(l.OperatorUserId.Value, "Worker");
                var engagements = assignmentsByLogId.GetValueOrDefault(l.Id) ?? [];
                var moneyKept = moneyHiddenLogIds.Contains(l.Id); // D-69

                // Headcount - the SAME rule §7 applies to man-days, one log
                // wide: a known figure among unknowns is never poisoned to null,
                // and an unknown one never counts as a 0. A log carrying no
                // engagement at all (a spraying log, say) is UNKNOWN, not zero -
                // "nobody worked" is a claim nothing in the record makes.
                var headcounts = engagements
                    .Select(a => LabourHeadcount.Resolve(a.WorkerCount, a.MaleCount, a.FemaleCount))
                    .ToList();
                var count = headcounts.All(h => h is null)
                    ? (int?)null
                    : headcounts.Sum(h => h ?? 0);

                // Shift is reported ONLY when the whole log agrees on one. Two
                // gangs on different shifts have no single shift, and naming the
                // first would state one gang's shift as the day's.
                var shifts = engagements
                    .Where(a => a.Shift is not null)
                    .Select(a => a.Shift!.Value)
                    .Distinct()
                    .ToList();
                var shift = shifts.Count == 1
                    ? shifts[0].ToString().ToLowerInvariant() // the wire union the client's SHIFT_LABEL is keyed by
                    : null;

                var tasks = engagements
                    .Select(a => a.Task)
                    .Where(t => !string.IsNullOrWhiteSpace(t))
                    .Where(t => !moneyKept || !Services.MoneyMention.InText(t))
                    .Select(t => t!.Trim())
                    .Distinct()
                    .ToList();

                // MONEY - stated totals only. NO-MULTIPLY: WagePerPerson times a
                // headcount is a number the farmer never said, and this is the
                // screen where he commits money. Null when nothing stated a
                // cost - never a fabricated 0, which reads as "this costs you
                // nothing".
                var statedCosts = engagements
                    .Where(a => a.TotalCost is not null)
                    .Select(a => a.TotalCost!.Value)
                    .ToList();

                var names = engagements
                    .SelectMany(a => a.ToDto([]).WorkerNames)
                    .Where(n => !string.IsNullOrWhiteSpace(n))
                    .Distinct()
                    .ToList();

                // WHERE. Only plots this farm still lists are named; an
                // unresolvable id contributes nothing rather than a placeholder.
                // `PlotScope` is what keeps "the farmer said the whole farm" (a
                // stated fact) distinguishable from "we cannot name the plot"
                // (an absence) - the client renders the two differently.
                var plotNames = (plotUndecided.Contains(l.Id) ? Enumerable.Empty<Guid>() : l.PlotIds)
                    .Select(id => plotNameById.GetValueOrDefault(id))
                    .Where(n => !string.IsNullOrWhiteSpace(n))
                    .ToList();

                return new LabourReviewItemDto(
                    Id: l.Id.ToString(),
                    Who: who,
                    Initial: who.Length > 0 ? who[..1] : "?",
                    Tone: AvatarTones[0],
                    Detail: l.LogDate.ToString("yyyy-MM-dd"),
                    Status: l.CurrentVerificationStatus.ToString(),
                    Points: new LabourPointsDto(
                        Count: count,
                        Shift: shift,
                        Task: tasks.Count > 0 ? string.Join(SeparatorMiddot, tasks) : null,
                        Amount: !moneyKept && statedCosts.Count > 0 ? statedCosts.Sum() : null,
                        Names: names),
                    Plot: plotNames.Count > 0 ? string.Join(SeparatorMiddot, plotNames) : null,
                    PlotScope: l.Scope.ToString(),
                    Version: l.ContentVersion,
                    HasRecording: l.VoiceClipId is not null,
                    Products: judgedProducts.TryGetValue(l.Id, out var judged) ? ReviewProducts.Of(judged) : null,
                    UncheckedProductCount: judgedProducts.TryGetValue(l.Id, out var judgedForCount)
                        ? ReviewProducts.UncheckedCount(judgedForCount)
                        : null,
                    WhoMr: marathiNameByUserId.GetValueOrDefault(l.OperatorUserId.Value),
                    Decisions: ReviewDecisionsOf(l, displayNameByUserId, marathiNameByUserId),
                    WhoRole: labourRoleByUserId.GetValueOrDefault(l.OperatorUserId.Value),
                    SpokenText: spokenTextByLogId.GetValueOrDefault(l.Id));
            })
            .ToList();

        // Task 9 — the window's START date, or empty when the window is
        // unbounded (आजपर्यंत has no first day). The field is still named
        // `WeekLabel` on the wire and that name is now too narrow — renaming it
        // is a client-visible contract change and out of this server-side
        // task's scope. It is safe either way: the client suppresses any label
        // that is not a readable range (`features/labour/weekLabel.ts`,
        // `isReadableWeekRange`), and a bare ISO date and an empty string are
        // both suppressed. This never invents a label.
        var weekLabel = window.FromDate is { } windowStart ? $"{windowStart:yyyy-MM-dd}" : string.Empty;

        // Both boundaries of the window that produced every figure below.
        // Empty means unbounded at that end, which the client renders as no
        // range at all rather than inventing one.
        var windowFrom = weekLabel;
        var windowTo = window.ToDateInclusive is { } windowEnd ? $"{windowEnd:yyyy-MM-dd}" : string.Empty;

        var dashboard = new LabourDashboardDto(
            WeekLabel: weekLabel,
            WindowFrom: windowFrom,
            WindowTo: windowTo,
            Insight: string.Empty,
            ManDays: manDays,
            ManDaysTrend: 0,
            Wages: totalPaid,
            Advances: totalAdvance,
            Owed: totalOwed,
            // Task 9 — `Logs` counts records INSIDE the window and is a genuine
            // 0 when there are none. It is not a quantity estimated from
            // evidence (the way मजूर-दिवस is); it IS the evidence count, and
            // the absence of a row is exactly observable. "How many days did I
            // log this week" has an honest answer of zero.
            Logs: windowLogs.Count,
            // ...and `Pending` deliberately does NOT move with the window. See §8.
            Pending: reviewLogs.Count,
            Plots: [],
            // R15 (Task 13) — all four all-time, from §2b/§3b. `Recorded` and
            // `Paid` used to be the windowed `totalRecorded`/`totalPaid` here
            // while `Owed` was already all-time; that mix is the defect. The
            // windowed `totalPaid` is still reported, once, as `Wages` above.
            Money: new LabourMoneyDto(totalRecordedAllTime, totalPaidAllTime, totalAdvance, totalOwed));

        // STAGE 5, superseded (Phase 4) — the हजेरी वही reads attendance MARKS.
        // Engagements contribute exactly two stated facts (उक्ते dot, crew
        // counts) via the work-row join; names on engagements are no longer
        // presence. All three reads are windowed; the work-row read is NOT
        // farm-scoped by itself (PERMISSIVE user policy — see the port's own
        // remarks), so the E4 both-sides filter is applied here.
        var attendanceMarks = await repository.GetAttendanceMarksForFarmInWindowAsync(
            query.FarmId, window.FromDate, window.ToDateInclusive, ct);
        var farmOperators = await repository.GetFieldOperatorsForFarmAsync(query.FarmId, ct);
        var windowLogDateById = windowLogs.ToDictionary(l => l.Id, l => l.LogDate);
        var windowWorkRows = (await repository.GetFieldOperatorWorkRowsForAssignmentsAsync(
                windowAssignments.Select(a => a.Id).ToList(), ct))
            .Where(r => r.FarmId == query.FarmId)
            .ToList();
        // lane PRV fix pass 3 (item 5) — a cell's work words that name money: only to a seat that hears money words
        // (see wages, D-67), and never from a record whose own money is kept from him (D-69). The build itself takes no
        // permission input (its signature is pinned), so the words are taken out of the finished register.
        var ledger = WithoutMoneyWords(
            BuildHajeriLedger(
                weekLabel, window, farmLocalToday, attendanceMarks, farmOperators,
                windowWorkRows, windowAssignments, windowLogDateById),
            windowAssignments
                .Where(a => !(seesDayWages && !moneyHiddenLogIds.Contains(a.DailyLogId)))
                .Select(a => a.Task?.Trim())
                .Where(t => !string.IsNullOrWhiteSpace(t) && Services.MoneyMention.InText(t))
                .Select(t => t!)
                .ToHashSet());

        // Who has actually been ATTACHED to one of today’s engagements. An
        // attach is a deliberate human act (POST .../field-operators/{id}/attach
        // -> FieldOperatorWorkRow), which is exactly what an attendance row is
        // meant to record. Read per assignment because that is the read the
        // port exposes, and TODAY only, so the loop is over a handful of rows
        // rather than the farm’s history.
        var todaysLogIdSet = farmLogs
            .Where(l => l.LogDate == farmLocalToday)
            .Select(l => l.Id)
            .ToHashSet();
        var todaysWorkRows = new List<FieldOperatorWorkRow>();
        foreach (var assignment in allAssignments.Where(a => todaysLogIdSet.Contains(a.DailyLogId)))
        {
            todaysWorkRows.AddRange(
                await repository.GetFieldOperatorWorkRowsForAssignmentAsync(assignment.Id, ct));
        }

        var attendance = BuildAttendanceDraft(
            farmLogs, allAssignments, plotNameById, farmLocalToday, todaysWorkRows, plotUndecided);

        var home = BuildLabourHome(allAssignments, todaysLogIdSet);
        if (moneyHiddenLogIds.Count > 0)
        {
            // D-69 — the stated money of records whose own money is kept from him is not in his sums (the people are).
            var moneyHome = BuildLabourHome(
                allAssignments.Where(a => !moneyHiddenLogIds.Contains(a.DailyLogId)).ToList(), todaysLogIdSet);
            home = home with { RojandariStated = moneyHome.RojandariStated, UkteAgreed = moneyHome.UkteAgreed };
        }

        var topLevelIds = people.Select(p => p.Id).ToList();

        // lane PRV fix pass 3 (M-B) — the days this reader must rule (the owner's flag, derived here: the server is the truth).
        var daysToRule = await DaysToRuleAsync(
            query.FarmId.Value, recordVisibility, holdsTakeAttendance || FarmAccessPolicy.IsPrimaryAccountHolder(callerAccess), ct);
        var built = new LabourDataDto(
            topLevelIds, people, dashboard, ledger, review, attendance, View: "owner", Home: home, DaysToRule: daysToRule);
        // A plain own-row caller (Worker etc. with NO explicit labour-management
        // grant) is narrowed to his own row: other people's identities and the
        // logs of others are crew data. A GRANTED member keeps the review inbox
        // and people he needs to act on the grant (money stays withheld either
        // way, as before).
        // lane MU-4 fix pass 1 (H2) — own work is own work whatever the label: a seat on स्वतःचं काम (a मुकादम or सहमालक
        // label too) reads the own-row view, exactly as the कामगार label does (a हजेरी grant keeps the inbox, MU-3).
        var registerView = callerReadScope?.OwnRecordsOnly == true
            ? LabourRegisterView.OwnRow
            : ResolveRegisterView(resolvedCallerRole, seesWages);
        var narrowToCaller = registerView == LabourRegisterView.OwnRow && !holdsTakeAttendance && !hasConfirmAuthority;
        var ownReviewIds = narrowToCaller
            ? reviewLogs
                .Where(l => l.OperatorUserId == query.CallerUserId)
                .Select(l => l.Id.ToString())
                .ToHashSet()
            : null;
        var projected = ApplyRegisterView(
            built,
            registerView,
            narrowToCaller ? query.CallerUserId.Value.ToString() : null,
            ownReviewIds,
            narrowToCaller,
            // WRITE authority, not read visibility: the SAME rule LabourManagementGate
            // .IsAllowedAsync applies on every governed write (owner-tier by role,
            // everyone else - a Mukadam included - only on a live explicit grant).
            canManageLabour: holdsTakeAttendance,
            // spec: plr-d10 (I27; founder D-44) — confirming is the primary owner's, or the
            // grant's; a co-owner's role alone no longer carries it.
            canConfirm: OwnerConfirmationAuthority.MayConfirm(
                resolvedCallerRole, hasConfirmAuthority),
            // lane MU-3 fix 1 (F4): crew totals to a seat that sees money (a कामगार narrowed to his row never).
            seesMoney: !narrowToCaller && registerView != LabourRegisterView.OwnRow
                && FarmReadScope.Of(query.FarmId.Value, callerAccess, readAtUtc)?.SeeMoney == true,
            // lane MU-1 (D-70 option 2, F124): no day wages for a seat on chosen plots.
            seesDayWages: seesDayWages);

        // plr-d10 register G27 - MU-3's naming rule on the approvals too: a seat on own records, or one narrowed to its own
        // row, is sent no other person's name (that he is another person, and when, still goes, as on the pull).
        if (callerReadScope?.OwnRecordsOnly == true || narrowToCaller)
        {
            projected = WithoutOtherDeciderNames(projected, query.CallerUserId.Value);
        }

        // spec: plr-d10 lane MU-4 fix pass 2 (M1 label) — his money figures are his plots' only: said, never left to guess.
        return Result.Success(projected with { ScopedToPlots = callerReadScope is { PlotIds: not null, IsPrimaryAccountHolder: false } });
    }

    // spec: r18-build-plan-2026-12-31 (W6.3b) - the words a stored content document keeps (`fullTranscript`), exactly as kept; null when
    // it keeps none, keeps only blanks, or cannot be read (never a guess, never rebuilt from the parts).
    private static string? SpokenTextOf(string documentJson)
    {
        try
        {
            using var document = System.Text.Json.JsonDocument.Parse(documentJson);
            return document.RootElement.ValueKind == System.Text.Json.JsonValueKind.Object
                && document.RootElement.TryGetProperty("fullTranscript", out var words)
                && words.ValueKind == System.Text.Json.JsonValueKind.String
                && words.GetString() is { } text && !string.IsNullOrWhiteSpace(text)
                ? text.Trim()
                : null;
        }
        catch (System.Text.Json.JsonException)
        {
            // Not silent: no words are shown (never a guess), and the trace says the stored document was unreadable.
            System.Diagnostics.Activity.Current?.AddEvent(new System.Diagnostics.ActivityEvent("labour.review_spoken_text_unreadable"));
            return null;
        }
    }

    // spec: plr-d10 (test app register G27) - the acts of people on one record, for its card; null when there are none.
    private static IReadOnlyList<LabourReviewDecisionDto>? ReviewDecisionsOf(
        DailyLog log, IReadOnlyDictionary<Guid, string> names, IReadOnlyDictionary<Guid, string> marathiNames)
    {
        var decisions = log.DeliberateDecisions()
            .Select(v => new LabourReviewDecisionDto(
                Status: v.Status.ToString(),
                ByUserId: v.VerifiedByUserId.Value,
                ByRecorder: v.VerifiedByUserId == log.OperatorUserId,
                AtUtc: v.OccurredAtUtc,
                ByName: names.GetValueOrDefault(v.VerifiedByUserId.Value),
                ByNameMr: marathiNames.GetValueOrDefault(v.VerifiedByUserId.Value),
                LogVersion: v.ConfirmedLogVersion,
                ReviewBasis: v.ReviewBasis))
            .ToList();
        return decisions.Count > 0 ? decisions : null;
    }

    private static LabourDataDto WithoutOtherDeciderNames(LabourDataDto dto, Guid callerUserId) =>
        dto with
        {
            Review = dto.Review
                .Select(card => card.Decisions is null
                    ? card
                    : card with
                    {
                        Decisions = card.Decisions
                            .Select(d => d.ByUserId == callerUserId ? d : d with { ByName = null, ByNameMr = null })
                            .ToList(),
                    })
                .ToList(),
        };

    /// <summary>
    /// lane PRV fix pass 3 (M-B) — from the server's own flags (<c>RecordAttendanceMarkHandler</c>): per mark, open while its
    /// newest flag is newer than its newest ruling; shown only to a reader who may take हजेरी (or the holder) and may see
    /// EVERY record any open flag of that day names. Nothing for anyone else — no flag, no count.
    /// </summary>
    /// <summary>PRV REVIEW-4 N-4 (CTO ruling, reversible): how far back the owner's "days to rule" look.</summary>
    internal const int DaysToRuleWindowDays = 90;

    /// <summary>PRV REVIEW-4 N-4: the most flag / ruling rows one read takes.</summary>
    internal const int DaysToRuleMaxRows = 5000;

    private async Task<IReadOnlyList<LabourDayToRuleDto>> DaysToRuleAsync(
        Guid farmId, RecordVisibility visibility, bool mayRule, CancellationToken ct)
    {
        if (!mayRule)
        {
            return [];
        }

        // spec: plr-d10 lane MU-1 (PRV REVIEW-4 N-4) - BOUNDED: only the last DaysToRuleWindowDays days of flags and rulings
        // are read (newest first, DaysToRuleMaxRows at most). A flag older than the window is no longer offered - the ledger
        // stays complete (append-only), the screen simply does not derive state from an unbounded read of it.
        var rows = await repository.GetAuditEventsForFarmByActionsAsync(
            farmId,
            [
                UseCases.Labour.RecordAttendanceMark.RecordAttendanceMarkHandler.RestrictedDisagreementAction,
                UseCases.Labour.RecordAttendanceMark.RecordAttendanceMarkHandler.DayRuledAction,
            ],
            clock.UtcNow.AddDays(-DaysToRuleWindowDays),
            DaysToRuleMaxRows,
            ct);
        var days = new List<LabourDayToRuleDto>();
        foreach (var mark in rows.GroupBy(r => r.EntityId))
        {
            var lastRuled = mark.Where(r => r.Action == UseCases.Labour.RecordAttendanceMark.RecordAttendanceMarkHandler.DayRuledAction)
                .Select(r => (DateTime?)r.OccurredAtUtc).Max();
            var open = mark
                .Where(r => r.Action == UseCases.Labour.RecordAttendanceMark.RecordAttendanceMarkHandler.RestrictedDisagreementAction
                            && (lastRuled is null || r.OccurredAtUtc > lastRuled))
                .Select(r => ParseDayFlag(r.Payload))
                .ToList();
            if (open.Count == 0 || open.Any(f => f is null))
            {
                continue; // nothing open, or a flag that cannot be read: never a guessed day
            }

            var first = open[0]!;
            if (open.SelectMany(f => f!.LogIds).All(visibility.MaySeeLog))
            {
                days.Add(new LabourDayToRuleDto(first.FieldOperatorId, first.WorkDate));
            }
        }

        return days.DistinctBy(d => (d.FieldOperatorId, d.WorkDate)).ToList();
    }

    private sealed record DayFlag(Guid FieldOperatorId, DateOnly WorkDate, IReadOnlyList<Guid> LogIds);

    private static DayFlag? ParseDayFlag(string payload)
    {
        try
        {
            using var document = System.Text.Json.JsonDocument.Parse(payload);
            var root = document.RootElement;
            if (!root.TryGetProperty("fieldOperatorId", out var op) || !op.TryGetGuid(out var operatorId)
                || !root.TryGetProperty("workDate", out var wd) || !DateOnly.TryParse(wd.GetString(), System.Globalization.CultureInfo.InvariantCulture, out var workDate)
                || !root.TryGetProperty("disagreeingDailyLogIds", out var ids) || ids.ValueKind != System.Text.Json.JsonValueKind.Array)
            {
                return null;
            }

            return new DayFlag(operatorId, workDate, ids.EnumerateArray().Where(e => e.TryGetGuid(out _)).Select(e => e.GetGuid()).ToList());
        }
        catch (System.Text.Json.JsonException ex)
        {
            // Never a guessed day: an unreadable flag is not offered, and the trace says so.
            System.Diagnostics.Activity.Current?.AddEvent(new System.Diagnostics.ActivityEvent(
                "labour.day_to_rule.flag_unreadable",
                tags: new System.Diagnostics.ActivityTagsCollection { { "exception.type", ex.GetType().Name } }));
            return null;
        }
    }

    /// <summary>Latest <see cref="FinanceCorrection"/> per <c>CostEntryId</c>, by <c>CorrectedAtUtc</c>.</summary>
    private static Dictionary<Guid, FinanceCorrection> BuildLatestCorrections(IEnumerable<FinanceCorrection> corrections)
        => corrections
            .GroupBy(c => c.CostEntryId)
            .ToDictionary(g => g.Key, g => g.OrderByDescending(c => c.CorrectedAtUtc).First());

    /// <summary>
    /// §3's payout-aggregation loop, factored out so the WINDOWED pass (feeds
    /// <c>Wages</c>/<c>Money.Paid</c>/per-person <c>Paid</c> — genuine flows)
    /// and the ALL-TIME pass added by R13/Task 10 (feeds <c>Owed</c>'s balance
    /// — see §3b) share one implementation instead of two that could silently
    /// drift apart. Same rounding shape either way: per-entry rounding is a
    /// defensive no-op (amounts are already 2dp at domain construction — see
    /// the MONEY-CONSISTENCY INVARIANT above), and each running sum is rounded
    /// once at the end, not per-addition.
    /// </summary>
    private static (Dictionary<Guid, decimal> ByWorker, decimal Unattributed) AggregatePayouts(
        IEnumerable<(CostEntry CostEntry, Guid? AssignedWorkerUserId)> rows,
        IReadOnlyDictionary<Guid, FinanceCorrection> latestCorrections)
    {
        var byWorker = new Dictionary<Guid, decimal>();
        decimal unattributed = 0m;
        foreach (var (entry, assignedWorkerUserId) in rows)
        {
            var hasCorrection = latestCorrections.TryGetValue(entry.Id, out var latestCorrection);
            var effectiveAmount = decimal.Round(
                hasCorrection ? latestCorrection!.CorrectedAmount : entry.Amount,
                2, MidpointRounding.AwayFromZero);

            if (assignedWorkerUserId is not { } workerId)
            {
                unattributed += effectiveAmount; // orphaned payout (no linked JobCard/worker) — not attributable to a person.
                continue;
            }

            byWorker[workerId] = byWorker.GetValueOrDefault(workerId) + effectiveAmount;
        }

        unattributed = decimal.Round(unattributed, 2, MidpointRounding.AwayFromZero);
        foreach (var workerId in byWorker.Keys.ToList())
        {
            byWorker[workerId] = decimal.Round(byWorker[workerId], 2, MidpointRounding.AwayFromZero);
        }

        return (byWorker, unattributed);
    }

    /// <summary>
    /// THE रोजंदारी / उक्ते काम DISCRIMINATOR — one predicate, every reader.
    ///
    /// <para><b>Founder's corrected economic model (closure direction, 2026-09-03):</b>
    /// "रोजंदारी and उक्ते काम describe the BASIS on which the farmer is obligated
    /// to pay for that work. They do not describe worker identity, worker
    /// frequency, or whether names were captured." So the only question this
    /// predicate may ask is <i>is this engagement governed by a KNOWN उक्ते
    /// agreement?</i> — no known agreement means ordinary day-rate work.</para>
    ///
    /// <para><see cref="LabourAssignment.EngagementType"/> is that fact.
    /// It is the field whose whole job is "how labour was engaged", it is NOT
    /// NULL on every row, it carries a <see cref="LabourEngagementType.Contract"/>
    /// member, and both write paths already set it —
    /// <c>LabourAssignmentFactory.MapLabourEngagement</c> from the voice
    /// <c>engagementType</c>/legacy <c>type</c> and from the manual entry's own
    /// wire field. That map is TOTAL and falls back to
    /// <see cref="LabourEngagementType.Hired"/>, which lands unrecognised input on
    /// the day-rate side — exactly the founder's safe direction ("no KNOWN
    /// agreement → रोजंदारी"), never a contract nobody stated.</para>
    ///
    /// <para><see cref="LabourAssignment.ContractUnit"/> stays as a SECOND
    /// signal, not the first: its own definition is "unit a contract rate is
    /// quoted in", so a stated unit is evidence of the same agreement, and every
    /// row already written with a unit keeps the meaning it was read with. But
    /// it is not sufficient alone, and that was the defect this predicate
    /// replaces: a whole-job fixed price ("ठरलं १५,००० ला") has no measurement
    /// unit at all, so <c>ContractUnit is not null</c> silently filed real उक्ते
    /// work — and its agreed money — under रोजंदारी.</para>
    ///
    /// <para><b>What deliberately does NOT decide this.</b>
    /// <see cref="LabourAssignment.TotalCost"/>: day-rate work states totals too
    /// ("६ जण, ३०० रुपये रोज"), so reading a total as an agreement would sweep
    /// most of रोजंदारी into उक्ते.
    /// <see cref="LabourAssignment.EngagedThroughFieldOperatorId"/>: the founder's
    /// own bullet — "Mukadam involvement ≠ automatically contract"; the crew link
    /// records through WHOM, never on what BASIS.
    /// Worker names and headcount: "unnamed ≠ unknown payment model", and a
    /// headcount never by itself produces rupees.</para>
    /// </summary>
    private static bool IsUkte(LabourAssignment assignment)
        => assignment.EngagementType == LabourEngagementType.Contract
            || assignment.ContractUnit is not null;

    /// <summary>See <see cref="LabourHomeDto"/> — the two money truths and the आज कामावर counts.</summary>
    internal static LabourHomeDto BuildLabourHome(
        IReadOnlyList<LabourAssignment> allAssignments,
        IReadOnlySet<Guid> todaysLogIds)
    {
        static decimal? SumStated(IEnumerable<LabourAssignment> source)
        {
            var stated = source
                .Where(a => a.TotalCost is not null)
                .Select(a => a.TotalCost!.Value)
                .ToList();
            return stated.Count == 0
                ? null // nothing stated — blank, never ₹0
                : decimal.Round(stated.Sum(), 2, MidpointRounding.AwayFromZero);
        }

        static int? SumKnownHeadcounts(IEnumerable<LabourAssignment> source)
        {
            var known = source
                .Select(a => LabourHeadcount.Resolve(a.WorkerCount, a.MaleCount, a.FemaleCount))
                .Where(h => h is not null)
                .Select(h => h!.Value)
                .ToList();
            return known.Count == 0 ? null : known.Sum();
        }

        var todays = allAssignments.Where(a => todaysLogIds.Contains(a.DailyLogId)).ToList();

        return new LabourHomeDto(
            RojandariStated: SumStated(allAssignments.Where(a => !IsUkte(a))),
            UkteAgreed: SumStated(allAssignments.Where(IsUkte)),
            OnFarmToday: SumKnownHeadcounts(todays),
            RojandariToday: SumKnownHeadcounts(todays.Where(a => !IsUkte(a))),
            UkteToday: SumKnownHeadcounts(todays.Where(IsUkte)));
    }

    /// <summary>
    /// STAGE 5, superseded — the हजेरी वही now reads ATTENDANCE MARKS (Phase 4,
    /// Labour V2 R1), not names on engagements. A cell is a RULING somebody
    /// made about a person on a farm-day; a person merely NAMED on a work
    /// engagement has said nothing about attendance and gets no cell (being
    /// named is not being marked — the same line BuildAttendanceDraft draws).
    ///
    /// <para><b>The page is always drawn</b> (correction 5): a bounded window
    /// enumerates every one of its days; an unbounded (आजपर्यंत) window shows
    /// every date that carries any fact, and when nothing does, the current
    /// farm-local week — day columns with every cell blank. The build takes no
    /// anchor, no headcount and no permission-to-capture as input, and that is
    /// pinned on its signature by BuildHajeriLedgerTests.</para>
    ///
    /// <para><b>What engagements still contribute</b> — exactly two stated
    /// facts, joined via work rows, never presence: the उक्ते dot (a person-day
    /// work row points at an engagement <see cref="IsUkte"/> calls उक्ते) and the
    /// crew aggregate rows (engagements engaged-through a Labour Mukadam,
    /// per-day stated counts). Nothing here sums a mark, multiplies anything,
    /// or reads AttendanceMark.Value (which is [Obsolete]).</para>
    /// </summary>
    /// <summary>
    /// lane PRV fix pass 3 (item 5) — the register with every work phrase in <paramref name="withheld"/> taken out of its
    /// cells (each is a phrase that names money, from a crew whose words this reader may not read); a cell left with no
    /// work says none.
    /// </summary>
    internal static LabourLedgerDto WithoutMoneyWords(LabourLedgerDto ledger, IReadOnlySet<string> withheld)
    {
        if (withheld.Count == 0)
        {
            return ledger;
        }

        return ledger with
        {
            Rows = ledger.Rows.Select(row => row with
            {
                Cells = row.Cells.Select(cell => cell?.Work is null
                    ? cell
                    : cell with
                    {
                        Work = WithoutPhrases(cell.Work, withheld) is { Length: > 0 } kept ? kept : null,
                    }).ToList(),
            }).ToList(),
        };
    }

    /// <summary>
    /// spec: plr-d10 lane MU-1 (PRV REVIEW-4 N-1) - <paramref name="work"/> (phrases joined by " · ") with every whole phrase in
    /// <paramref name="withheld"/> taken out. A phrase is removed only where it stands on the joins (start or " · " before it,
    /// end or " · " after it), so a spoken task that itself holds " · " is removed whole, never in two fragments with one
    /// surviving (the old split-on-" · " left the money fragment of such a task).
    /// </summary>
    internal static string WithoutPhrases(string work, IReadOnlySet<string> withheld)
    {
        var result = work;
        foreach (var phrase in withheld.Where(p => p.Length > 0).OrderByDescending(p => p.Length))
        {
            var from = 0;
            while (from <= result.Length - phrase.Length)
            {
                var at = result.IndexOf(phrase, from, StringComparison.Ordinal);
                if (at < 0)
                {
                    break;
                }

                var end = at + phrase.Length;
                var startsOnJoin = at == 0 || result.AsSpan(0, at).EndsWith(SeparatorMiddot, StringComparison.Ordinal);
                var endsOnJoin = end == result.Length || result.AsSpan(end).StartsWith(SeparatorMiddot, StringComparison.Ordinal);
                if (!startsOnJoin || !endsOnJoin)
                {
                    from = at + 1;
                    continue;
                }

                if (end < result.Length)
                {
                    end += SeparatorMiddot.Length; // the join after it goes with it
                }
                else if (at > 0)
                {
                    at -= SeparatorMiddot.Length; // it was last: the join before it goes
                }

                result = result.Remove(at, end - at);
                from = Math.Max(0, at);
            }
        }

        return result;
    }

    internal static LabourLedgerDto BuildHajeriLedger(
        string weekLabel,
        LabourTimeWindow window,
        DateOnly farmLocalToday,
        IReadOnlyList<AttendanceMark> marks,
        IReadOnlyList<FieldOperator> operators,
        IReadOnlyList<FieldOperatorWorkRow> workRows,
        IReadOnlyList<LabourAssignment> windowAssignments,
        IReadOnlyDictionary<Guid, DateOnly> logDateByLogId)
    {
        // ── 1. Day columns. Bounded window → every day of it, drawn whether or
        //       not anything happened. Unbounded → every date carrying a fact;
        //       none at all → the current farm-local week, blank. ─────────────
        List<DateOnly> days;
        if (window.FromDate is { } from && window.ToDateInclusive is { } to)
        {
            days = [];
            for (var d = from; d <= to; d = d.AddDays(1))
            {
                days.Add(d);
            }
        }
        else
        {
            days = marks.Select(m => m.WorkDate)
                .Concat(logDateByLogId.Values)
                .Distinct()
                .OrderBy(d => d)
                .ToList();
            if (days.Count == 0)
            {
                // Monday-anchored, same arithmetic as LabourTimeWindow.StartOfWeek.
                var monday = farmLocalToday.AddDays(-(((int)farmLocalToday.DayOfWeek + 6) % 7));
                days = Enumerable.Range(0, 7).Select(offset => monday.AddDays(offset)).ToList();
            }
        }

        var dayIndex = days
            .Select((date, index) => (date, index))
            .ToDictionary(pair => pair.date, pair => pair.index);

        var nameByOperatorId = operators.ToDictionary(o => o.Id, o => o.DisplayName);
        var assignmentById = windowAssignments.ToDictionary(a => a.Id);
        var workRowsByPersonDay = workRows
            .Where(r => dayIndex.ContainsKey(r.WorkDate))
            .GroupBy(r => (r.FieldOperatorId, r.WorkDate))
            .ToDictionary(g => g.Key, g => g.ToList());

        // ── 2. One row per marked person; one cell per mark. ────────────────
        var cellsByOperator = new Dictionary<Guid, LabourLedgerCellDto?[]>();
        foreach (var mark in marks)
        {
            if (!dayIndex.TryGetValue(mark.WorkDate, out var index))
            {
                continue; // a mark outside the drawn days (unbounded edge) has no column
            }

            if (!cellsByOperator.TryGetValue(mark.FieldOperatorId, out var cells))
            {
                cells = new LabourLedgerCellDto?[days.Count];
                cellsByOperator[mark.FieldOperatorId] = cells;
            }

            var contextRows = workRowsByPersonDay.TryGetValue(
                (mark.FieldOperatorId, mark.WorkDate), out var personDayRows)
                ? personDayRows
                : new List<FieldOperatorWorkRow>();
            var contextAssignments = contextRows
                .Select(r => assignmentById.GetValueOrDefault(r.LabourAssignmentId))
                .Where(a => a is not null)
                .Select(a => a!)
                .ToList();
            var tasks = contextAssignments
                .Select(a => a.Task)
                .Where(t => !string.IsNullOrWhiteSpace(t))
                .Select(t => t!.Trim())
                .Distinct()
                .ToList();

            // `Ukte` below uses the SAME predicate the money cards use (IsUkte),
            // so the dot on a हजेरी cell and the उक्ते money card can never
            // disagree about what उक्ते means. A whole-job fixed price quotes no
            // rate per anything, so the old `ContractUnit is not null` test
            // dropped the dot on exactly the engagements the farmer is surest of.
            cells[index] = new LabourLedgerCellDto(
                Day: mark.Day switch
                {
                    DayMark.Full => "full",
                    DayMark.Half => "half",
                    DayMark.Absent => "absent",
                    _ => null, // Unmarked: the day half was never ruled on
                },
                Night: mark.Night switch
                {
                    NightMark.Worked => "worked",
                    NightMark.NotWorked => "notworked",
                    _ => null,
                },
                Hours: mark.HoursWorked,        // as stated — never converted to day fractions
                ExtraHours: mark.ExtraHours,    // as stated
                Ukte: contextAssignments.Any(IsUkte),
                Work: tasks.Count == 0 ? null : string.Join(SeparatorMiddot, tasks));
        }

        var rows = cellsByOperator
            .Select(pair =>
            {
                // The operator row should always resolve (marks are written against
                // this farm's operators); the attach-time snapshot is the honest
                // fallback for a rename/erasure race — never an invented name.
                var name = nameByOperatorId.TryGetValue(pair.Key, out var displayName)
                    ? displayName
                    : workRows.FirstOrDefault(r => r.FieldOperatorId == pair.Key)?.DisplayNameAtAttach ?? string.Empty;
                return new LabourLedgerRowDto(
                    PersonId: $"op:{pair.Key:N}",
                    FieldOperatorId: pair.Key,
                    Name: name,
                    Initial: FirstLetterOf(name),
                    Tone: ToneFor(name),
                    Cells: pair.Value);
            })
            .OrderBy(row => row.Name, StringComparer.Ordinal)
            .ToList();

        // ── 3. Crew aggregate rows — engagements engaged THROUGH a Labour
        //       Mukadam (final direction §3). Stated counts only: known figures
        //       sum, an unstated engagement poisons nothing, all-unknown is
        //       null → the client draws a blank violet cell, never a 0. ───────
        var crewRows = windowAssignments
            .Where(a => a.EngagedThroughFieldOperatorId is not null
                && logDateByLogId.TryGetValue(a.DailyLogId, out var d)
                && dayIndex.ContainsKey(d))
            .GroupBy(a => a.EngagedThroughFieldOperatorId!.Value)
            .Select(group =>
            {
                var counts = new int?[days.Count];
                foreach (var byDay in group.GroupBy(a => logDateByLogId[a.DailyLogId]))
                {
                    var stated = byDay
                        .Select(a => LabourHeadcount.Resolve(a.WorkerCount, a.MaleCount, a.FemaleCount))
                        .Where(h => h is not null)
                        .Select(h => h!.Value)
                        .ToList();
                    counts[dayIndex[byDay.Key]] = stated.Count == 0 ? null : stated.Sum();
                }

                var throughName = nameByOperatorId.GetValueOrDefault(group.Key, string.Empty);
                return new LabourLedgerCrewRowDto(group.Key, throughName, counts);
            })
            .OrderBy(crew => crew.ThroughName, StringComparer.Ordinal)
            .ToList();

        return new LabourLedgerDto(
            WeekLabel: weekLabel,
            Days: days.Select(date => date.ToString("yyyy-MM-dd")).ToList(),
            Rows: rows,
            CrewRows: crewRows);
    }

    /// <summary>
    /// First visible character of a spoken name, for the avatar. Uses a text
    /// element, not an index: Devanagari letters carry combining matras, and
    /// slicing one UTF-16 unit off "कांतीलाल" yields a broken glyph.
    /// </summary>
    /// <summary>
    /// D-H8: which of the three register views this caller gets. Resolved on
    /// the SAME role the handler already authorises with (:174-178) — the
    /// boundary Phase 0 documented. Owner tier = the whole book; Mukadam =
    /// attendance without a money roster (D-H9's per-confirmation disclosure
    /// is a later confirmation feature — until it exists he sees no money at
    /// all); everything else = own-row (empty until an account↔FieldOperator
    /// link exists — FieldOperator carries no user member, verified).
    ///
    /// <para><b>lane MU-3 (founder D-22 / D-26): the wage book follows SEE WAGES, never the label.</b>
    /// A कामगार label narrows to his own row whatever he holds (a label may narrow, never widen). Any
    /// other seat that sees wages (the primary account holder always) reads the owner's book; a सहमालक
    /// / कुटुंब or मुकादम seat without it reads the crew register — attendance, no money. Take हजेरी /
    /// confirm records widen what a member may DO (and keep his review inbox and people), never his
    /// view.</para>
    /// </summary>
    internal static LabourRegisterView ResolveRegisterView(AppRole role, bool seesWages) => role switch
    {
        AppRole.PrimaryOwner => LabourRegisterView.OwnerBook,
        AppRole.Worker => LabourRegisterView.OwnRow,
        _ when seesWages => LabourRegisterView.OwnerBook,
        AppRole.SecondaryOwner or AppRole.Mukadam => LabourRegisterView.CrewAttendance,
        _ => LabourRegisterView.OwnRow,
    };

    /// <summary>
    /// Projects one built response into the caller's view. Money members go
    /// ABSENT (null) for non-owner views — blank is not zero, and a withheld
    /// figure must be indistinguishable from "nothing stated" to its reader
    /// rather than fabricated as ₹0. Attendance stays: "An attendance register
    /// is safe to show anyone on the farm. A wage book is not." (D-H8.)
    /// </summary>
    internal static LabourDataDto ApplyRegisterView(
        LabourDataDto dto,
        LabourRegisterView view,
        string? ownPersonId = null,
        IReadOnlySet<string>? ownReviewIds = null,
        bool narrowToCaller = false,
        bool? canManageLabour = null,
        bool? canConfirm = null,
        bool seesMoney = false,
        bool seesDayWages = true)
    {
        if (view == LabourRegisterView.OwnerBook)
        {
            // Pending is the size of the list the caller receives - by
            // construction the same number the handler already counted (one
            // review card per pending log), restated here so the two can never
            // drift. It is never windowed: the inbox is an obligation.
            return dto with
            {
                View = "owner",
                Dashboard = dto.Dashboard with { Pending = dto.Review.Count },
                // spec: plr-d10 lane MU-1 (founder D-70 option 2, F124) - a seat on CHOSEN plots reads the wage book (job-card
                // money on his plots) but no DAY wages: the day-wage figure on the home card, a crew's stated amount and the
                // task words that name money are taken out (blank, never ₹0). Job-card money (उक्ते) and the people's
                // job-card pay stay.
                Home = seesDayWages ? dto.Home : dto.Home with { RojandariStated = null },
                Review = seesDayWages
                    ? dto.Review
                    : dto.Review.Select(r => r with
                    {
                        Points = r.Points with
                        {
                            Amount = null,
                            Task = Services.MoneyMention.InText(r.Points.Task) ? null : r.Points.Task,
                        },
                    }).ToList(),
                // lane MU-3 fix 1 (F6) — reading the wage book (see wages) is not writing labour (take हजेरी):
                // the handler's answer, never assumed. Only a direct caller with nothing to hand gets the old true.
                CanManageLabour = canManageLabour ?? true,
                // plr-d10 I27: a co-owner reads the whole book but does not confirm by role.
                CanConfirm = canConfirm,
            };
        }

        // narrowToCaller (own-row callers without a grant): only the caller's own
        // People row survives, and the review inbox keeps only logs he made.
        // Fails closed — a null id/set narrows to nothing, never to everything.
        var people = dto.People
            .Where(p => !narrowToCaller || (ownPersonId is not null && p.Id == ownPersonId))
            .Select(p => p with { RecordedWages = null, Paid = null, Advance = null })
            .ToList();
        // N1: every id list that points INTO People is narrowed with it, so no
        // reference in the response can name a person who is not in it (the hub
        // dereferences topLevelIds into people). Un-narrowed views keep their
        // lists exactly as built.
        var keptIds = people.Select(p => p.Id).ToHashSet();
        var topLevelIds = narrowToCaller
            ? dto.TopLevelIds.Where(keptIds.Contains).ToList()
            : dto.TopLevelIds;
        if (narrowToCaller)
        {
            people = people
                .Select(p => p with
                {
                    MemberIds = p.MemberIds?.Where(keptIds.Contains).ToList(),
                    AppointedById = p.AppointedById is not null && keptIds.Contains(p.AppointedById)
                        ? p.AppointedById
                        : null,
                })
                .ToList();
        }

        // lane MU-3 fix 1 (F4) — a crew's amount and the farm-wide totals are MONEY (see money); a named
        // person's pay (the People rows above, the ledger's per-person rows) is a WAGE and stays withheld here.
        var review = dto.Review
            .Where(r => !narrowToCaller || (ownReviewIds is not null && ownReviewIds.Contains(r.Id)))
            // F3 (D-66; fix 2 N4 = D-67) — this view is a seat WITHOUT see wages: a crew's task words that themselves
            // name money are withheld whole, never cut; the crew's amount is money (see money).
            .Select(r => r with
            {
                Points = r.Points with
                {
                    Amount = seesMoney ? r.Points.Amount : null,
                    Task = Services.MoneyMention.InText(r.Points.Task) ? null : r.Points.Task,
                },
            })
            .ToList();
        // The badge must agree with the list under it, for every role: pending
        // is the number of cards THIS caller receives. For owner, secondary
        // owner, Mukadam and a granted member that is the farm's whole inbox
        // (unchanged); for a no-grant Worker it is his own.
        var dashboard = seesMoney
            ? dto.Dashboard with { Pending = review.Count }
            : dto.Dashboard with
            {
                Wages = null,
                Advances = null,
                Owed = null,
                Money = null,
                Pending = review.Count,
            };
        var ledger = view == LabourRegisterView.OwnRow
            ? dto.Ledger with { Rows = [], CrewRows = [] }
            : dto.Ledger;
        // D6 home cards: money withheld for non-owners; the आज कामावर
        // headcounts survive (attendance is safe for anyone — D-H8).
        var home = seesMoney ? dto.Home : dto.Home with { RojandariStated = null, UkteAgreed = null };

        return dto with
        {
            // Journey fix 3 (P3): the same decision that narrows the register above,
            // told to the client so it does not offer what the server will refuse.
            // `canManageLabour` (when the handler supplies it) is the WRITE authority:
            // an un-granted Mukadam reads the crew register but is refused every write,
            // so he gets false. The `!narrowToCaller` fallback is only for direct
            // callers of this pure function that have no role/grant to hand.
            CanManageLabour = canManageLabour ?? !narrowToCaller,
            // plr-d10 I27: the owner's-confirmation authority, as the handler resolved it.
            CanConfirm = canConfirm,
            View = view == LabourRegisterView.CrewAttendance ? "crew" : "own",
            TopLevelIds = topLevelIds,
            People = people,
            Dashboard = dashboard,
            Review = review,
            // Attendance rows name FIELD OPERATORS (other people's presence today);
            // a narrowed caller is not permitted to see them.
            Attendance = narrowToCaller ? dto.Attendance with { Rows = [] } : dto.Attendance,
            Ledger = ledger,
            Home = home,
        };
    }

    private static string FirstLetterOf(string name)
    {
        var trimmed = name.Trim();
        if (trimmed.Length == 0)
        {
            return string.Empty;
        }

        var enumerator = System.Globalization.StringInfo.GetTextElementEnumerator(trimmed);
        return enumerator.MoveNext() ? (string)enumerator.Current : trimmed[..1];
    }

    /// <summary>
    /// Avatar tint, chosen deterministically from the name so the same person
    /// keeps the same colour across days and requests. Cosmetic only — it encodes
    /// no fact about the worker.
    /// </summary>
    private static string ToneFor(string name)
    {
        string[] tones = ["em", "or", "bl", "am", "vi"];
        var hash = 0;
        foreach (var ch in name)
        {
            hash = unchecked((hash * 31) + ch);
        }

        return tones[Math.Abs(hash % tones.Length)];
    }

    /// <summary>
    /// STAGE 5 — today's attendance draft, no longer hardcoded to an empty plot
    /// and a zero headcount.
    ///
    /// <para><b>Headcount follows the same four cases as मजूर-दिवस</b>, using the
    /// SAME resolver (<c>LabourHeadcount.Resolve</c>) so the two can never
    /// disagree about what a crew size was: no log today at all is <c>null</c>;
    /// a logged day with no labour on it is a genuine <c>0</c>; labour with
    /// nobody saying how many is <c>null</c>, never 0; otherwise the sum of the
    /// counts actually stated.</para>
    ///
    /// <para><b>Rows stays empty, and that is the correct answer rather than an
    /// unfinished one.</b> A row exists only where the farmer deliberately
    /// tapped present/half/absent, and no save path carries those taps yet.
    /// Deriving rows from spoken NAMES would be the tempting shortcut and the
    /// wrong one: being named as present is not the same act as being marked,
    /// and filling the register with marks he never made is how a screen starts
    /// asserting things on his behalf. The names are already visible in the
    /// हजेरी वही, which is a record of what was said, not of what was ruled.</para>
    /// </summary>
    // internal for the same reason BuildHajeriLedger is: the four headcount
    // cases (and the rule that Rows stays empty) are the value here, and they
    // are pinned directly rather than through a handler round-trip.
    internal static LabourAttendanceDraftDto BuildAttendanceDraft(
        IReadOnlyList<DailyLog> farmLogs,
        IReadOnlyList<LabourAssignment> allAssignments,
        IReadOnlyDictionary<Guid, string> plotNameById,
        DateOnly farmLocalToday,
        IReadOnlyList<FieldOperatorWorkRow> todaysWorkRows,
        // plr-d10 register G25 - the records whose "which plot" is not answered.
        IReadOnlySet<Guid>? plotUndecided = null)
    {
        var todaysLogs = farmLogs.Where(l => l.LogDate == farmLocalToday).ToList();
        if (todaysLogs.Count == 0)
        {
            // Nothing logged today. NOT a zero headcount — nobody has said
            // anything about today yet, and 0 would claim they had.
            return new LabourAttendanceDraftDto(string.Empty, null, [], string.Empty);
        }

        var todaysLogIds = todaysLogs.Select(l => l.Id).ToHashSet();
        var todaysAssignments = allAssignments
            .Where(a => todaysLogIds.Contains(a.DailyLogId))
            .ToList();

        var resolved = todaysAssignments
            .Select(a => LabourHeadcount.Resolve(a.WorkerCount, a.MaleCount, a.FemaleCount))
            .ToList();

        var headcount = resolved.Count == 0
            ? 0                                        // logged today, no labour on it — a real zero.
            : resolved.All(h => h is null)
                ? (int?)null                           // labour today, headcount never stated.
                : resolved.Sum(h => h ?? 0);           // sum only what was actually stated.

        // The plot only when today speaks with ONE voice. Two plots worked today
        // is not one plot to name, and picking the first would put a plot on the
        // screen the farmer never singled out.
        var todaysPlotIds = todaysLogs.SelectMany(l => l.PlotIds).Distinct().ToList();
        // plr-d10 register G25 - nor when any of today's records has its place undecided: today does not yet speak with one.
        var plot = todaysPlotIds.Count == 1 && !todaysLogs.Any(l => plotUndecided?.Contains(l.Id) == true)
            ? plotNameById.GetValueOrDefault(todaysPlotIds[0], string.Empty)
            : string.Empty;

        // One row per operator ATTACHED to today’s work, deduplicated: the same
        // person on two engagements today is one person present, not two.
        //
        // Status is "present" and only "present" ON THIS DRAFT. A work row
        // records that someone DID the work; it carries no half-day and no
        // absence. (Half-days and absences DO exist now — ssf.attendance_marks
        // records them and the register reads them — but this preview-only
        // capture draft deliberately does not consult the mark plane; it
        // summarises work rows alone.) Emitting "absent" for anyone unattached
        // would be the fabrication this whole screen guards against — an
        // unattached worker has no row at all, which is how "not yet said" is
        // expressed here (see LabourAttendanceRowDto).
        var rows = todaysWorkRows
            .Select(r => r.FieldOperatorId)
            .Distinct()
            .OrderBy(id => id)
            .Select(id => new LabourAttendanceRowDto(id.ToString(), "present"))
            .ToList();

        // Exactly one engagement today, or none named. See the DTO member.
        var soleAssignmentId = todaysAssignments.Count == 1
            ? todaysAssignments[0].Id.ToString()
            : string.Empty;

        return new LabourAttendanceDraftDto(plot, headcount, rows, soleAssignmentId);
    }
}

/// <summary>D-H8's three views. Internal — the wire carries the string form on <see cref="LabourDataDto.View"/>.</summary>
internal enum LabourRegisterView
{
    OwnerBook = 0,
    CrewAttendance = 1,
    OwnRow = 2,
}
