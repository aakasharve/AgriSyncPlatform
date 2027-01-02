using System.Text.Json;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Application;
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Ids;
using Microsoft.Extensions.Logging;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Application.UseCases.Logs.CreateDailyLog;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Logs;

namespace ShramSafal.Application.UseCases.Logs.ReviseLogContent;

/// <summary>
/// spec: plr-d10-redesign-real-integration-2026-10-25 (lane F1) — an edit to what Sathi understood
/// reaches the server, instead of living on one phone (doctrine P10).
///
/// <list type="bullet">
/// <item><b>Who may.</b> The person who recorded the log, or anyone the ONE labour permission
/// system allows (<see cref="LabourManagementGate"/>: owner tier by role, जबाबदारी grant holders).
/// No second permission system. Anyone else: Forbidden, nothing written. The person who recorded a TALK
/// changes it only within its 24 hours (Part 03 B5, <see cref="LogEditGate"/>); everyone else stays open.
/// spec: plr-d10 register S5 (D-206) — one exception, nothing wider: a CONFIRM-ONLY revision (it only adds expense lines carrying a
/// rate-list confirmation mark, <see cref="RateConfirmRevision"/>) from a person who holds ReviewMoney is not stopped by the window
/// nor by the maker / labour-permission rule, and is stored as the current version plus those lines. A mark added or changed by
/// anyone else is refused whole (<c>ShramSafal.RateConfirm.Conflict</c>).</item>
/// <item><b>Never at the हजेरी door (review N12).</b> A record saved there holds labour only
/// (B002): its details are refused with a three-segment <c>.InvalidCommand</c>, so the phone parks
/// the queued edit where the farmer sees it instead of dropping it.</item>
/// <item><b>History, never mutation (P3).</b> A change is a NEW row at the next record version;
/// the earlier row stays exactly as it was. An identical document writes nothing and moves no
/// version (the "only if something actually moved" rule of <c>CorrectLabourHandler</c>).</item>
/// <item><b>His words survive an edit by someone who could not see them (review S1).</b> A member
/// who may not hear the words (<see cref="RecordWordsGate"/>) was sent the document without them,
/// so their absence from his edit is not a deletion: they are carried onto the new version.</item>
/// <item><b>A stale base is kept, never dropped.</b> When the editor saw an older version than the
/// record now has, the edit is still appended (both versions are kept) and the audit row says so:
/// a queued edit is the farmer's own intent and is never silently lost (P10).</item>
/// <item><b>A lost race is re-applied on top (review N1).</b> When another edit takes the same
/// record version first, the server re-reads the record and appends this edit after it — the
/// phone's retry budget is not spent on a race it did not cause.</item>
/// <item><b>It re-opens a confirmed day (lane L6).</b> What the record says changed, so a
/// confirmation that covered the old version no longer covers it: an <c>Edit</c> marker takes it
/// back to Draft. When the editor is the log's own creator and his server-derived role may confirm
/// his own saves, the day is re-confirmed at the NEW version (the <c>AddLogTaskHandler</c> rule);
/// everyone else's edit waits in the owner's inbox. Naming people stays on the labour route and
/// re-opens nothing (P7).</item>
/// <item><b>Task lines.</b> Old phones and every server reader of <c>LogTask</c> get a line for
/// each item that is NEW in this version (<see cref="TaskLines"/>), each with its <c>TaskAdded</c>
/// audit row. No line is deleted: there is no delete path (P3).</item>
/// <item><b>Its money follows (lane OF-M, F89).</b> A changed price corrects the line's money, a removed one corrects
/// it to nothing, a newly priced line gets money under its derived id on the record's place and day — or the answer
/// says why it could not (<see cref="EditMoney"/>). The answer names exactly that money
/// (<see cref="ReviseLogContentResultDto"/>); the phone writes only it.</item>
/// </list>
/// </summary>
public sealed class ReviseLogContentHandler(
    IShramSafalRepository repository,
    IIdGenerator idGenerator,
    IClock clock,
    IEntitlementPolicy entitlementPolicy,
    IScheduleComplianceService complianceService,
    ILogger<ReviseLogContentHandler> logger,
    IDailyRichnessDerivationService dailyRichnessDerivation,
    // The money consequence, exactly as AddLogTaskHandler: a log that leaves Verified must
    // withdraw a payout authorisation granted on the strength of it. Optional for direct tests.
    Work.Handlers.OnLogVerifiedAutoVerifyJobCard? logVerificationChanged = null,
    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (lane L2 BIND, audit D4) — re-derives the record's typed rows from its new
    // version. Optional for direct tests; without it the typed rows stay as first derived, exactly as before this lane.
    ILedgerDerivationService? ledgerDerivation = null,
    // spec: plr-d10 (register S4 slice 2; founder D-205) - the per-plot context of a record over several plots follows the new version.
    Services.IPlotEntryDerivation? plotEntries = null)
    : IHandler<ReviseLogContentCommand, ReviseLogContentResultDto>
{
    /// <summary>How many times a revision that lost the race for its version is re-applied on top.</summary>
    internal const int MaxAttempts = 3;

    public async Task<Result<ReviseLogContentResultDto>> HandleAsync(ReviseLogContentCommand command, CancellationToken ct = default)
    {
        if (command.DailyLogId == Guid.Empty || command.ActorUserId == Guid.Empty || command.BaseVersion < 1)
        {
            return Result.Failure<ReviseLogContentResultDto>(ShramSafalErrors.InvalidCommand);
        }

        // The document is checked BEFORE anything is read for writing, so a refusal stages nothing.
        if (Problem(command.ContentJson) is { } problem)
        {
            logger.LogWarning("revise_log_content for {LogId} refused: {Problem}", command.DailyLogId, problem);
            return Result.Failure<ReviseLogContentResultDto>(ShramSafalErrors.LogContentInvalid);
        }

        for (var attempt = 1; ; attempt++)
        {
            var outcome = await ReviseAsync(command, ct);
            if (outcome is not null)
            {
                return outcome;
            }

            if (attempt >= MaxAttempts)
            {
                logger.LogWarning(
                    "revise_log_content for {LogId} lost the race for its version {Attempts} times; refused as a conflict.",
                    command.DailyLogId, attempt);
                return Result.Failure<ReviseLogContentResultDto>(ShramSafalErrors.LogContentVersionConflict);
            }

            logger.LogInformation(
                "revise_log_content for {LogId}: another edit took the version first; re-applying on top (attempt {Attempt}).",
                command.DailyLogId, attempt + 1);
        }
    }

    /// <summary>The structural refusal reason for a document, or null when it is acceptable.</summary>
    private string? Problem(string contentJson)
    {
        try
        {
            using var parsed = JsonDocument.Parse(contentJson);
            return LogContentDocument.Validate(parsed.RootElement);
        }
        catch (JsonException ex)
        {
            logger.LogWarning(ex, "revise_log_content: the content document is not JSON.");
            return "content is not JSON.";
        }
    }

    /// <summary>One attempt. <c>null</c> = another edit took this version first; try again on top.</summary>
    private async Task<Result<ReviseLogContentResultDto>?> ReviseAsync(ReviseLogContentCommand command, CancellationToken ct)
    {
        // lane L4b (L6 review S7) — held for this change and re-read after the hold: a confirmation committing while
        // this edit is made is seen by the re-open below (D-46 §4), never left standing over the new version.
        var log = await repository.GetDailyLogForChangeAsync(command.DailyLogId, ct);
        if (log is null)
        {
            return Result.Failure<ReviseLogContentResultDto>(ShramSafalErrors.DailyLogNotFound);
        }

        // E4 — the farm is the LOG's farm, read here; nothing in the payload names one.
        var farmId = (Guid)log.FarmId;
        var now = clock.UtcNow;
        var isCreator = command.ActorUserId == log.OperatorUserId.Value;

        // spec: plr-d10 register S5 (D-206) — read before the gate (reads only): does this revision add or change a rate-list
        // confirmation mark, and is it CONFIRM-ONLY (its only change is new marked expense lines; RateConfirmRevision)?
        var current = await repository.GetCurrentDailyLogContentAsync(log.Id, ct);
        var rateConfirm = RateConfirmRevision.Read(current?.DocumentJson, command.ContentJson);

        // Who may: the ONE rule for changing a saved record, shared with move_daily_log (lane OF-S).
        // S5: a confirm-only revision that this rule refuses ONLY for its rule 3 (maker or the labour permission system) or its
        // talk window is held, not refused yet: it is let through if the sender holds ReviewMoney (CheckMarksAsync below) and the
        // revision stays confirm-only on the document that would be stored. Nothing wider; every other refusal stands as before.
        var gateRefusal = await LogEditGate.CheckAsync(repository, entitlementPolicy, log, command.ActorUserId, now, ct);
        Error? heldForConfirm = null;
        if (gateRefusal is not null
            && rateConfirm.MayBeExempt
            && current is not null
            && await LogEditGate.CheckAsync(repository, entitlementPolicy, log, command.ActorUserId, now, ct, rateConfirmOnly: true) is null)
        {
            heldForConfirm = gateRefusal;
            gateRefusal = null;
        }

        if (gateRefusal is { } refusal)
        {
            if (refusal.Code == ShramSafalErrors.LabourDoorLogContent.Code)
            {
                logger.LogWarning(
                    "revise_log_content for {LogId} refused: the record was saved at the labour door (B002).", log.Id);
            }
            else if (refusal.Code == ShramSafalErrors.LogEditWindowClosed.Code)
            {
                // Part 03 B5 — said, never silent (E9): the speaker's change arrived after the talk's window closed.
                logger.LogInformation(
                    "revise_log_content for {LogId} refused: the speaker's change arrived after the talk's window closed at {EditableUntil:o}.",
                    log.Id, log.EditableUntilUtc);
            }

            return Result.Failure<ReviseLogContentResultDto>(refusal);
        }

        // spec: plr-d10 register S5 (D-206) — a mark the revision sends new or altered is asked for at once (refused WHOLE, before
        // anything is read for the edit): only a person who may change marks (RateConfirmRevision.MayChangeMarksAsync). The full
        // check (marks touched or removed, the mark against the record and the rate list) runs on the document that would be
        // stored, below.
        // Review round 2 (item 1, D-206): a mark on a line the stored version already holds WITH a mark is not asked here: for a sender
        // who may not change marks it is settled below on the stored line (kept, or refused only for a deliberate change of a confirm).
        var storedMarkedLines = RateConfirmRevision.MarkedLineIds(current?.DocumentJson);
        var mayChangeMarks = (rateConfirm.IntroducesMarks || heldForConfirm is not null || storedMarkedLines.Count > 0)
            && await RateConfirmRevision.MayChangeMarksAsync(repository, log, command.ActorUserId, now, ct);
        if (!mayChangeMarks && rateConfirm.Introduced.Any(m => !storedMarkedLines.Contains(m.LineId)))
        {
            logger.LogWarning(
                "revise_log_content for {LogId} refused: it adds or changes a rate-list confirmation mark, and the sender may not ({Code}).",
                log.Id, ShramSafalErrors.RateConfirmNotAllowed.Code);
            return Result.Failure<ReviseLogContentResultDto>(ShramSafalErrors.RateConfirmNotAllowed);
        }

        // S5 — the exemption is a mark changer's alone (a repeat of a landed confirm introduces no mark, so it is asked here too).
        if (heldForConfirm is not null && !mayChangeMarks)
        {
            return Result.Failure<ReviseLogContentResultDto>(heldForConfirm);
        }

        // Authority and the words rule read the role from the DATABASE, never from command.ActorRole.
        var actorRole = await repository.GetUserRoleForFarmAsync(farmId, command.ActorUserId, ct);

        // spec: plr-d10 pilot lane PERM (founder 27 Nov "kinds of work he may record") — an item the stored version does not hold is NEW work, and the
        // editor may add only the kinds the farm's registrant left him. Editing or removing an item an old record already holds stays allowed (old
        // records keep what they hold). Asked before anything is staged; every editor without a limit is answered at once.
        // spec: plr-d10 (register S9) - the person a task opened this record's work for is asked a stricter question instead, once the
        // document that would be stored is known (AssignedTaskWork.ForRevisionAsync below): each new OR changed line of a kind he
        // does not hold. Every other editor is asked the question above, as on any record.
        var limitedEditor = await Services.WorkKindGate.LimitedAccessAsync(repository, farmId, command.ActorUserId, ct);
        var recordEvents = limitedEditor is null
            ? []
            : await repository.GetAuditEventsForEntityAsync(log.Id, "DailyLog", ct);
        var standsOnTask = limitedEditor is not null && Services.AssignedTaskWork.OpenedFor(recordEvents, farmId, command.ActorUserId);
        if (limitedEditor is not null
            && !standsOnTask
            && (await Services.WorkKindGate.DecideForAsync(
                repository, farmId, command.ActorUserId, limitedEditor,
                Services.WorkKindGate.NewItemKinds(current?.DocumentJson, command.ContentJson), now, happenedAtUtc: null, ct)).Refusal is { } kindClosed)
        {
            return Result.Failure<ReviseLogContentResultDto>(kindClosed);
        }

        var documentJson = command.ContentJson;
        // lane MU-3 fix 2 (N2; P7) — was his copy trimmed of its amounts? YES when his phone says so (amountsWithheld:
        // true — the pull's projection, or the purge of a copy held from before MU-3), OR when his seat cannot see the
        // farm's money NOW (a copy trimmed by an older phone's purge that did not say so, an edit from 1.0.17, an
        // explicit "false" the phone could not know better). Either way their absence from his edit is not a
        // deletion: they are carried (both are safe — a seat that cannot see money cannot have meant to change it).
        // His OWN record was never trimmed of these. No per-person wage lives in the content document (labour is its own
        // path, and no labour correction writes a wage), so see money is the whole question here — EXCEPT the rate-list
        // confirmations (S5, review M2): a rateConfirmed mark names a Work rate, and a labour confirm's amount is a day wage;
        // they reach only a seat that may receive them, the maker included (ReadScopeProjection.SeesRateMarks /
        // SeesConfirmedLabourAmounts), and are carried back onto his edit below (RateConfirmRevision.CarryHiddenForward).
        var editorScope = current is null || isCreator
            ? null
            : await FarmReadGate.ScopeAsync(repository, farmId, command.ActorUserId, now, ct);
        // spec: plr-d10 lane MU-4 fix pass 2 (N5) — a record that also stands on plots outside his chosen plots reached him
        // narrowed to his plots and WITHOUT its money (ReadScopeProjection.Record): the server's own rule, never only the
        // phone's flag, so his edit carries the record's amounts and money words, exactly as for money kept from him.
        if (editorScope?.PlotIds is not null && !ReadScopeProjection.CoversRecord(editorScope, log.PlotIds))
        {
            editorScope = RecordMoneyAccess.WithoutMoney(editorScope);
        }
        // lane PRV fix pass 2 (D-69) — or when the record's own money is kept from him: his copy came without its amounts.
        var moneyKeptFromEditor = current is not null && !isCreator
            && await RecordMoneyAccess.MoneyHiddenFromAsync(repository, log, command.ActorUserId, now, ct);
        var copyWithoutAmounts = current is not null
            && !isCreator
            && (command.AmountsWithheld == true || editorScope?.SeeMoney != true || moneyKeptFromEditor);
        // lane MU-3 fix 1 (F3) / fix 2 (N4 = D-67) — his copy came WITHOUT the record's words when his phone says so
        // (wordsWithheld), when he may not hear words at all (RecordWordsGate), or when the record mentions money and his
        // seat does not see wages now: their absence from his edit is not a deletion either.
        var wordsNotSent = current is not null
            && (command.WordsWithheld == true
                || !await RecordWordsGate.MayHearAsync(
                    command.ActorUserId,
                    log.OperatorUserId.Value,
                    actorRole,
                    () => FarmAuthorityGate.HoldsAsync(
                        repository, farmId, command.ActorUserId, Domain.Farms.FarmAuthority.ConfirmRecords, now, ct))
                // lane PRV fix pass 3 (item 5) — the server's own rule, never only the phone's flag: a record whose own
                // money is kept from him came without its money words too (D-69).
                || (!isCreator
                    && (!MoneyMention.HearsMoneyWords(editorScope) || moneyKeptFromEditor)
                    && await MoneyMention.InStoredRecordAsync(repository, log, ct)));
        if (current is not null && wordsNotSent)
        {
            documentJson = LogContentDocument.CarryWordsForward(current.DocumentJson, command.ContentJson);
            if (Problem(documentJson) is { } carried)
            {
                // Only the size cap can refuse here: his words plus this edit no longer fit.
                logger.LogWarning("revise_log_content for {LogId} refused after carrying the words forward: {Problem}", log.Id, carried);
                return Result.Failure<ReviseLogContentResultDto>(ShramSafalErrors.LogContentInvalid);
            }
        }

        var wordsCarried = !ReferenceEquals(documentJson, command.ContentJson);

        // spec: plr-d10 register S5 (D-206) — a confirm-only revision let through past the window / rule 3 stores the current version
        // exactly, plus its new marked expense lines: nothing else he sent is taken, so nothing else of the record changes this way.
        if (heldForConfirm is not null && current is not null)
        {
            documentJson = RateConfirmRevision.CurrentPlusNewLines(current.DocumentJson, command.ContentJson);
            if (Problem(documentJson) is { } confirmed)
            {
                logger.LogWarning("revise_log_content for {LogId} refused after keeping only the confirmed lines: {Problem}", log.Id, confirmed);
                return Result.Failure<ReviseLogContentResultDto>(ShramSafalErrors.LogContentInvalid);
            }
        }

        // lane MU-3 (founder D-22 / D-26; fix 1 F8) — the editor's copy was sent WITHOUT its amounts (his
        // phone says so: AmountsWithheld), so their absence from his edit is not a deletion: they are carried
        // onto the new version, as his words are. Decided by what his phone was SENT, never by the authority he
        // holds by the time the edit arrives — a see-money switched on while the edit waited must not turn the
        // missing amounts into "no longer spent". The maker's own record was never sent without them.
        if (current is not null && copyWithoutAmounts)
        {
            documentJson = LogContentDocument.CarryMoneyForward(current.DocumentJson, documentJson);
            if (Problem(documentJson) is { } carriedMoney)
            {
                // Only the size cap can refuse here: the record's amounts plus this edit no longer fit.
                logger.LogWarning("revise_log_content for {LogId} refused after carrying the amounts forward: {Problem}", log.Id, carriedMoney);
                return Result.Failure<ReviseLogContentResultDto>(ShramSafalErrors.LogContentInvalid);
            }
        }

        // spec: plr-d10 register S5 (review M1, M2) — the rate-list confirmations his copy came without are not his removal: a mark
        // (and a labour confirm's amount) kept from his seat, the maker's too, is put back from the stored line; a marked line added
        // after the version he edited, that his copy never held, is kept. What he really changed or removed is judged below.
        if (current is not null && RateConfirmRevision.HoldsMarks(current.DocumentJson))
        {
            var beforeConfirmCarry = documentJson;
            var markScope = await FarmReadGate.ScopeAsync(repository, farmId, command.ActorUserId, now, ct);
            documentJson = RateConfirmRevision.CarryHiddenForward(
                current.DocumentJson,
                documentJson,
                marksHidden: !ReadScopeProjection.SeesRateMarks(markScope),
                labourAmountsHidden: !ReadScopeProjection.SeesConfirmedLabourAmounts(markScope));
            // The version he edited: the current one, or an older one read from the stored versions (null when not held).
            var baseDocument = command.BaseVersion < log.ContentVersion
                ? (await repository.GetDailyLogContentVersionsAsync(log.Id, ct))
                    .FirstOrDefault(v => v.ContentVersion == command.BaseVersion)?.DocumentJson
                : current.DocumentJson;
            if (mayChangeMarks)
            {
                // A seat that may change marks: his removal of a marked line is his decision; only a line he never saw is kept.
                if (command.BaseVersion < log.ContentVersion)
                {
                    documentJson = RateConfirmRevision.CarryUnseenMarkedLines(current.DocumentJson, baseDocument, documentJson);
                }
            }
            else
            {
                // Review round 2, item 1 (D-206: saving is never blocked) — a sender who may NOT change marks: a confirmed line missing
                // from his edit (the phone replaced the expense list) is kept as stored; an older form of it is replaced by the stored
                // one; only a deliberate change of a confirm his own version held exactly as stored is refused, whole.
                var kept = RateConfirmRevision.KeepStoredMarkedLines(current.DocumentJson, baseDocument, documentJson);
                if (kept.AltersAConfirm)
                {
                    logger.LogWarning(
                        "revise_log_content for {LogId} refused: it changes a rate-list confirmed line, and the sender may not ({Code}).",
                        log.Id, ShramSafalErrors.RateConfirmNotAllowed.Code);
                    return Result.Failure<ReviseLogContentResultDto>(ShramSafalErrors.RateConfirmNotAllowed);
                }

                documentJson = kept.DocumentJson;
            }

            if (!ReferenceEquals(documentJson, beforeConfirmCarry) && Problem(documentJson) is { } carriedConfirms)
            {
                // Only the size cap can refuse here: the record's confirmations plus this edit no longer fit.
                logger.LogWarning("revise_log_content for {LogId} refused after carrying the confirmations forward: {Problem}", log.Id, carriedConfirms);
                return Result.Failure<ReviseLogContentResultDto>(ShramSafalErrors.LogContentInvalid);
            }
        }

        // spec: plr-d10 register G66 (D-204; P3, P4) - a seat on chosen plots, its maker too, was sent the record's place marks only as
        // far as its own plots go (ReadScopeProjection.Record). Whatever its edit still says as sent keeps what is stored, and it cannot
        // answer "which plot" for a record that also stands on plots it does not receive.
        if (current is not null
            && PlaceMarkProjection.SaysAPlace(current.DocumentJson)
            && await Services.PlotScopeGate.ChosenPlotsAsync(repository, farmId, command.ActorUserId, now, ct) is { } seatPlots)
        {
            var seat = new PlaceMarkProjection.Seat(
                log.PlotIds.ToList(), seatPlots, isCreator, await PlaceMarkProjection.PlotNamesAsync(repository, farmId, ct), log.HasLeftPlot);
            var (kept, decidesPlotsNotHis) = PlaceMarkProjection.CarryForward(current.DocumentJson, documentJson, seat);
            if (decidesPlotsNotHis)
            {
                logger.LogWarning(
                    "revise_log_content for {LogId} refused: it answers which plot for a record that also stands on plots outside the sender's seat.",
                    log.Id);
                return Result.Failure<ReviseLogContentResultDto>(ShramSafalErrors.PlotScopeForbidden);
            }

            if (!ReferenceEquals(kept, documentJson))
            {
                documentJson = kept;
                if (Problem(documentJson) is { } carriedMarks)
                {
                    // Only the size cap can refuse here: the record's place marks plus this edit no longer fit.
                    logger.LogWarning("revise_log_content for {LogId} refused after carrying the place marks forward: {Problem}", log.Id, carriedMarks);
                    return Result.Failure<ReviseLogContentResultDto>(ShramSafalErrors.LogContentInvalid);
                }
            }
        }

        // spec: plr-d10 (register G58; founder D-204) - a document that says nothing about where the labour was keeps the
        // record's mark: a phone that does not know the key drops it, and that is not his answer (P3, P4).
        if (current is not null)
        {
            var beforeLabourPlace = documentJson;
            documentJson = LogContentDocument.CarryLabourPlaceForward(current.DocumentJson, documentJson);
            if (!ReferenceEquals(documentJson, beforeLabourPlace) && Problem(documentJson) is { } carriedPlace)
            {
                // Only the size cap can refuse here: the record's mark plus this edit no longer fit.
                logger.LogWarning("revise_log_content for {LogId} refused after carrying the labour place forward: {Problem}", log.Id, carriedPlace);
                return Result.Failure<ReviseLogContentResultDto>(ShramSafalErrors.LogContentInvalid);
            }

            // spec: r14-test-build-review-repair-plan-2026-12-14 (R14 A1b-server; P3, P7) - the same for the groups a labour total was
            // split into: an edit that does not send labourParts keeps every stored entry whole, for every editor; [] removes them.
            var beforeLabourParts = documentJson;
            documentJson = LogContentDocument.CarryLabourPartsForward(current.DocumentJson, documentJson);
            if (!ReferenceEquals(documentJson, beforeLabourParts) && Problem(documentJson) is { } carriedParts)
            {
                // Only the size cap can refuse here: the record's labour parts plus this edit no longer fit.
                logger.LogWarning("revise_log_content for {LogId} refused after carrying the labour parts forward: {Problem}", log.Id, carriedParts);
                return Result.Failure<ReviseLogContentResultDto>(ShramSafalErrors.LogContentInvalid);
            }
        }

        // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder 8 Dec 2026; P3, P8) - "added later, from what" is how the
        // record came to exist: a correction neither drops it nor changes it.
        if (current is not null)
        {
            var beforeAddedFrom = documentJson;
            documentJson = LogContentDocument.CarryAddedFromForward(current.DocumentJson, documentJson);
            if (!ReferenceEquals(documentJson, beforeAddedFrom) && Problem(documentJson) is { } carriedSource)
            {
                // Only the size cap can refuse here: the record's mark plus this edit no longer fit.
                logger.LogWarning("revise_log_content for {LogId} refused after carrying the added-from mark forward: {Problem}", log.Id, carriedSource);
                return Result.Failure<ReviseLogContentResultDto>(ShramSafalErrors.LogContentInvalid);
            }

            // spec: r18-build-plan-2026-12-31 (D-240; P3) - "the phone saved it by itself" is how the record came to be saved: an edit
            // that says nothing of it keeps it.
            var beforeSavedByItself = documentJson;
            documentJson = LogContentDocument.CarrySavedByItselfForward(current.DocumentJson, documentJson);
            if (!ReferenceEquals(documentJson, beforeSavedByItself) && Problem(documentJson) is { } carriedSavedByItself)
            {
                // Only the size cap can refuse here: the record's mark plus this edit no longer fit.
                logger.LogWarning("revise_log_content for {LogId} refused after carrying the saved-by-itself mark forward: {Problem}", log.Id, carriedSavedByItself);
                return Result.Failure<ReviseLogContentResultDto>(ShramSafalErrors.LogContentInvalid);
            }
        }

        // spec: plr-d10 register G59 / G66 (D-204; P3, P4) - the place of a line or of labour's mark the record already holds, and a stored
        // line's plot ids, are the server's, for every editor: his copy may have been cut for a narrower seat (a plot id shortened,
        // replaced or dropped), made before a move, or sent by a phone that does not know the keys. Only his explicit answer changes a
        // mark; a plot id gives way only when it names a plot the record was moved off.
        if (current is not null)
        {
            var beforeStoredMarks = documentJson;
            documentJson = LogContentDocument.KeepPlaceMarks(current.DocumentJson, documentJson, log);
            if (!ReferenceEquals(documentJson, beforeStoredMarks) && Problem(documentJson) is { } keptMarks)
            {
                // Only the size cap can refuse here: the record's place marks plus this edit no longer fit.
                logger.LogWarning("revise_log_content for {LogId} refused after keeping the stored place marks: {Problem}", log.Id, keptMarks);
                return Result.Failure<ReviseLogContentResultDto>(ShramSafalErrors.LogContentInvalid);
            }
        }

        // spec: plr-d10 register G59, fix round 2 (R4-R6; D-204; P4) - for every editor: a line a revision adds to an open record,
        // unless the version answers "which plot", is marked as the record stands (a copy cut for a narrower seat anchors it on the
        // plots that seat saw). Adding a line never decides the place.
        var openBefore = current is not null && OpenPlace.IsOpen(log, current.DocumentJson);
        if (current is not null && openBefore && !OpenPlace.IsOpen(log, documentJson)
            && !OpenPlace.WasAnswered(log, current.DocumentJson, documentJson))
        {
            var beforeMarking = documentJson;
            documentJson = PlaceMarkProjection.MarkNewLinesOpen(current.DocumentJson, documentJson, log.PlotIds.ToList());
            if (!ReferenceEquals(documentJson, beforeMarking) && Problem(documentJson) is { } marked)
            {
                logger.LogWarning("revise_log_content for {LogId} refused after marking the added lines: {Problem}", log.Id, marked);
                return Result.Failure<ReviseLogContentResultDto>(ShramSafalErrors.LogContentInvalid);
            }
        }

        // spec: plr-d10 register G66 (D-204; P4, P10) - a seat on chosen plots never changes whether "which plot" is open on a record
        // that also stands on plots outside it: such a change (the only open line removed, the one line that stated the place
        // removed) is refused, and parked.
        if (openBefore != OpenPlace.IsOpen(log, documentJson)
            && !isCreator
            && await Services.PlotScopeGate.ChosenPlotsAsync(repository, farmId, command.ActorUserId, now, ct) is { } covered
            && !log.PlotIds.All(covered.Contains))
        {
            logger.LogWarning(
                "revise_log_content for {LogId} refused: it would change whether which plot is open, from a seat that does not cover all the record's plots.",
                log.Id);
            return Result.Failure<ReviseLogContentResultDto>(ShramSafalErrors.PlotScopeForbidden);
        }

        // spec: plr-d10 register S5 — the held refusal stands unless the document that would be stored is still confirm-only.
        if (heldForConfirm is not null
            && (current is null || !RateConfirmRevision.StaysExempt(current.DocumentJson, documentJson)))
        {
            logger.LogWarning(
                "revise_log_content for {LogId} refused ({Code}): it was let past the edit rule only as a rate-list confirmation, and it changes more.",
                log.Id, heldForConfirm.Code);
            return Result.Failure<ReviseLogContentResultDto>(heldForConfirm);
        }

        if (heldForConfirm is not null)
        {
            logger.LogInformation(
                "revise_log_content for {LogId}: a confirm-only revision by a money reviewer, past {Code} (D-206).", log.Id, heldForConfirm.Code);
        }

        // spec: plr-d10 register S5 (D-206; review M1, M3, m6, m7) — on the document that would be stored, before any price rule and
        // before anything is staged: a mark new, altered or removed, or a marked line changed or removed, only by a person who may
        // change marks (ShramSafal.RateConfirm.Conflict, the maker too); each new mark against the record and the farm's rate list
        // (ShramSafal.RateConfirmMark.InvalidCommand). Refused WHOLE.
        if (await RateConfirmRevision.CheckMarksAsync(repository, log, command.ActorUserId, current?.DocumentJson, documentJson, now, ct) is { } markRefusal)
        {
            logger.LogWarning(
                "revise_log_content for {LogId} refused: a rate-list confirmation it adds, changes or removes is refused ({Code}).",
                log.Id, markRefusal.Code);
            return Result.Failure<ReviseLogContentResultDto>(markRefusal);
        }

        // lane OF-M — its prices (fix passes 3 and 5), asked FIRST, so a refusal stages nothing: a seat that may not change
        // them is refused only for a real change of a price; an edit made on an older version takes the current prices.
        var editMoney = new EditMoney(repository, idGenerator, entitlementPolicy, logger);
        var prices = await editMoney.CheckPricesAsync(log, current?.DocumentJson, command.BaseVersion, documentJson, command.ActorUserId, now, ct);
        if (prices.IsFailure || prices.Value is not { } priceCheck)
        {
            return Result.Failure<ReviseLogContentResultDto>(prices.Error);
        }

        documentJson = priceCheck.DocumentJson;
        if (priceCheck.PricesCarried && Problem(documentJson) is { } carriedPrices)
        {
            // Only the size cap can refuse here: the record's prices plus this edit no longer fit.
            logger.LogWarning("revise_log_content for {LogId} refused after carrying the prices forward: {Problem}", log.Id, carriedPrices);
            return Result.Failure<ReviseLogContentResultDto>(ShramSafalErrors.LogContentInvalid);
        }

        // spec: plr-d10 (register S9) - on the document that would be stored (everything kept from him carried back, so only HIS
        // changes differ), and before anything is staged.
        Services.AssignedTaskOpening? taskOpening = null;
        if (limitedEditor is not null && standsOnTask)
        {
            var asked = await Services.AssignedTaskWork.ForRevisionAsync(
                repository, log, recordEvents, limitedEditor, command.ActorUserId, current?.DocumentJson, documentJson, now, ct);
            if (asked.Refusal is { } notTheTasks)
            {
                logger.LogInformation(
                    "revise_log_content for {LogId} refused: it changes a kind of work the sender may not record into something its task does not cover.",
                    log.Id);
                return Result.Failure<ReviseLogContentResultDto>(notTheTasks);
            }

            taskOpening = asked.Opening;
        }

        if (current is not null)
        {
            using var incoming = JsonDocument.Parse(documentJson);
            if (LogContentDocument.SameDocument(current.DocumentJson, incoming.RootElement))
            {
                // Nothing moved: no row, no version, no re-open, no money — the edit is already what is stored.
                //
                // Lane L2 round 2 (review H3) — THE REPAIR PATH. The same document arriving again is the one moment a record
                // whose typed rows are still OWED comes back to the server (its derivation failed and was rolled back alone,
                // or it was saved before the rows were derived from content). When this version carries no derived mark, the
                // derivation is run again here, isolated as always; a success marks the version, so it runs once.
                if (ledgerDerivation is not null)
                {
                    var stored = await repository.GetDailyLogContentVersionsAsync(log.Id, ct);
                    if (TypedLedgerMark.MadeWithItsOwnDocument(stored)
                        && TypedLedgerMark.IsOwed(log, await repository.GetAuditEventsForEntityAsync(log.Id, "DailyLog", ct)))
                    {
                        await RederiveTypedRowsAsync(
                            log, current.DocumentJson, command,
                            string.IsNullOrWhiteSpace(command.ClientAppVersion)
                                ? AgriSync.BuildingBlocks.Persistence.AppVersionProvider.Current
                                : command.ClientAppVersion,
                            ct);
                        await repository.SaveChangesAsync(ct); // the failure mark, when it failed (the success mark is saved with its rows)
                    }
                }

                // spec: plr-d10 (register S4 slice 2) - the same repair moment for the per-plot context of a shared record.
                await WritePlotEntriesAsync(log, ct);

                return Result.Success(await ForReaderAsync(new ReviseLogContentResultDto(log.ToDto(), [], [], []), log, command.ActorUserId, now, ct));
            }
        }

        var fromVersion = log.ContentVersion;
        var staleBase = command.BaseVersion < fromVersion;
        var appVersion = string.IsNullOrWhiteSpace(command.ClientAppVersion)
            ? AgriSync.BuildingBlocks.Persistence.AppVersionProvider.Current
            : command.ClientAppVersion;

        var stamp = new ContentAuditStamp(
            command.ActorUserId,
            command.ActorRole,
            command.ClientRequestId,
            appVersion,
            command.AuditDeviceId,
            command.AuditIpHash);

        // lane OF-M — its money (fix pass 3, call 2): for a seat that may change its prices, ALL of it is brought in line with
        // what the record now states, the corrections staged with the version (one commit), new money right after it.
        var money = priceCheck.MoneyFollows
            ? await editMoney.StageAsync(log, documentJson, stamp, now, ct)
            : EditMoney.Staged.None;

        // Lane L2 (audit D4; P3) — which lines were already superseded BEFORE this version, read from the stored versions, so the
        // audit rows below name only the lines THIS revision supersedes.
        IReadOnlyList<DailyLogContent> versionRowsBefore = current is null
            ? []
            : await repository.GetDailyLogContentVersionsAsync(log.Id, ct);
        var versionsBefore = versionRowsBefore.Select(v => v.DocumentJson).ToList();
        var supersededBefore = TaskLineSupersession.SupersededLineIds(log.Id, log.Tasks, versionsBefore);

        log.NoteContentChanged();
        await LogContentStaging.StageAsync(
            repository,
            complianceService,
            log,
            idGenerator.New(),
            documentJson,
            DailyLogContent.OriginRevision,
            command.BaseVersion,
            now,
            stamp,
            // Lines only for items no line stands for yet, and for items this version restates (see TaskLines).
            TaskLines.NewSince(current?.DocumentJson),
            ct,
            previousDocumentJson: current?.DocumentJson);

        // Lane L2 (audit D4; P3) — a line whose item this version removed or restated is SUPERSEDED, never deleted: it stays as it
        // was written, the stored versions say what it stood for, and this row says when it stopped being current and by whom.
        // Staged with the version, so the mark and the version commit together or not at all (P1: task lines are Phase-1 data).
        var supersededNow = TaskLineSupersession.SupersededLineIds(log.Id, log.Tasks, [.. versionsBefore, documentJson]);
        // Round 2 (review B1) — the record now states its live lines for this version, so the answer below (and every reader of
        // this instance) carries only them. The repository states the same on every later load.
        log.NoteSupersededTasks(supersededNow);
        foreach (var line in log.Tasks.Where(t => supersededNow.Contains(t.Id) && !supersededBefore.Contains(t.Id)))
        {
            await repository.AddAuditEventAsync(
                AuditEventFactory.Create(
                    entityType: "DailyLog",
                    entityId: log.Id,
                    action: "TaskSuperseded",
                    actorUserId: command.ActorUserId,
                    actorRole: command.ActorRole ?? "unknown",
                    payload: new
                    {
                        logId = log.Id,
                        taskId = line.Id,
                        line.ActivityType,
                        fromVersion,
                        toVersion = log.ContentVersion,
                    },
                    farmId: farmId,
                    clientCommandId: command.ClientRequestId,
                    appVersion: appVersion,
                    deviceId: command.AuditDeviceId,
                    ipHash: command.AuditIpHash,
                    sourceAiJobId: null),
                ct);
        }

        // ── lane L6 — a material change re-opens a confirmed day (shared with move_daily_log) ─
        // spec: plr-d10 register S5 (lane E review B005) — a confirm-only version (its only change: new rate-list confirmed expense
        // lines, every mark already checked above) adds cost information only: it is NOT a material change, so it never takes a
        // Verified / Confirmed day back to Draft and the job-card hook below does not fire for it. A confirm mixed with any other change
        // is judged as an ordinary change (reopens as before).
        var (priorStatus, reOpen, reAttested, reAttestedRole) =
            RateConfirmRevision.LeavesVerificationStanding(current?.DocumentJson, documentJson)
                ? new MaterialChangeReopen.Outcome(log.CurrentVerificationStatus, null, false, null)
                : MaterialChangeReopen.Apply(log, command.ActorUserId, actorRole, isCreator, now, idGenerator);
        if (reOpen is not null)
        {
            // Fix round 1 (L003): the day went back to Draft (or was re-attested) - resend the tasks done with it.
            await PlannedWorkConfirmations.NoteLogStandingChangedAsync(repository, log, now, ct);
        }

        await repository.AddAuditEventAsync(
            AuditEventFactory.Create(
                entityType: "DailyLog",
                entityId: log.Id,
                action: "ContentRevised",
                actorUserId: command.ActorUserId,
                actorRole: command.ActorRole ?? "unknown",
                payload: new
                {
                    logId = log.Id,
                    fromVersion,
                    toVersion = log.ContentVersion,
                    baseVersion = command.BaseVersion,
                    staleBase,
                    wordsCarriedForward = wordsCarried,
                    pricesCarriedForward = priceCheck.PricesCarried,
                    reason = command.Reason,
                },
                farmId: farmId,
                clientCommandId: command.ClientRequestId,
                appVersion: appVersion,
                deviceId: command.AuditDeviceId,
                ipHash: command.AuditIpHash,
                sourceAiJobId: null),
            ct);

        if (reOpen is not null)
        {
            await repository.AddAuditEventAsync(
                AuditEventFactory.Create(
                    entityType: "DailyLog",
                    entityId: log.Id,
                    action: "VerificationChanged",
                    actorUserId: command.ActorUserId,
                    actorRole: command.ActorRole ?? "unknown",
                    payload: new
                    {
                        logId = log.Id,
                        from = priorStatus.ToString(),
                        to = log.CurrentVerificationStatus.ToString(),
                        trigger = "ContentRevised",
                        toVersion = log.ContentVersion,
                        reAttestedByCreator = reAttested,
                        role = reAttestedRole,
                        autoSavedFromVoice = log.WasAutoSavedFromVoice,
                    },
                    farmId: farmId,
                    clientCommandId: command.ClientRequestId,
                    appVersion: appVersion,
                    deviceId: command.AuditDeviceId,
                    ipHash: command.AuditIpHash,
                    sourceAiJobId: null),
                ct);
        }

        // spec: plr-d10 (register S9) - what the task opened for this version, saved with it: its line money follows from it.
        if (taskOpening is not null)
        {
            await repository.AddAuditEventAsync(
                Services.AssignedTaskWork.Opened(
                    log.Id, farmId, taskOpening, command.ActorUserId, command.ActorRole,
                    command.ClientRequestId, appVersion, command.AuditDeviceId, command.AuditIpHash),
                ct);
        }

        // Review N1 — a lost race for this version discards the attempt; the loop re-applies it.
        if (!await repository.TrySaveContentRevisionAsync(ct))
        {
            return null;
        }

        // ── spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (lane L2 BIND, audit D4) — THE TYPED ROWS FOLLOW THE NEW VERSION ──
        // Until now a correction wrote a new content version and nothing else: the farm operations and input items kept saying
        // what the first answer said. They are now re-derived from the version just saved, by the same reader the create uses.
        // An operation the new version restates is superseded by its successor and one it no longer states is marked not
        // current (the existing supersede path; nothing is deleted, P3). Water and machinery rows have no version chain and are
        // written only when the record holds none yet; the derivation names what it had to leave (logged below, never silent).
        //
        // PHASE (doctrine P1). The correction itself (the version, its task lines, their audit rows) is Phase 1 and was saved
        // just above. The typed rows are what the system derives from it (Phase 2), so this runs ISOLATED: a failure here is
        // rolled back alone and logged, and never undoes his correction or fails his phone's change. Nothing is lost: the stored
        // version rebuilds these rows, and the next revision re-derives all of them. Before the day-score rebuild, which reads them.
        //
        // Only for a record that was MADE WITH its own document (MadeWithItsOwnDocument). One an older phone made without any
        // was derived from its parse, and every document it has is an editing phone's rebuild of it from task lines (the first
        // edit, and every edit after it: round 2, review M4): its typed rows are left as they are rather than replaced from a
        // poorer copy.
        //
        // REPAIR (round 2, review H3). A success leaves a derived mark for this version, staged inside the isolated step; a
        // failure leaves a failed mark, saved with the day-score rebuild below. A version with no derived mark is owed, and the
        // same document arriving again re-runs it (the no-change branch above), and so does the repair sweep
        // (TypedLedgerRepairWorker): a true resend is deduplicated before this handler runs, so the sweep is what finds it.
        //
        // WORK KINDS (review L5). No closed kinds are passed here, on purpose. The gate above (WorkKindGate) has already refused
        // this revision if it ADDS an item of a kind closed to the editor, and it lets him change or remove an item the record
        // already holds. So every item in this document is one the record may hold, and its typed rows must follow it; passing
        // his closed kinds would leave an allowed change of an existing spray saying what it said before.
        if (ledgerDerivation is not null && TypedLedgerMark.MadeWithItsOwnDocument(versionRowsBefore))
        {
            await RederiveTypedRowsAsync(log, documentJson, command, appVersion, ct);
        }

        // spec: dfes-input-truth-and-mix-check-2026-11-06 (lane IT3a; founder D-46) — the streak counts confirmed
        // records only, and a correction re-opens a confirmed record (above), so the day score of the record's WORK day
        // (log.LogDate) is rebuilt from what was just flushed: the re-open, the new version and its task lines. Inside
        // this transaction, after the record's row hold, before the commit; database work only. Before the money step,
        // whose savepoint must not cover it. Not a side-car: a failure fails the correction, so the two commit together
        // or neither does.
        await dailyRichnessDerivation.RecomputeAsync(farmId, log.LogDate, ct);
        await repository.SaveChangesAsync(ct);

        var answer = await editMoney.FinishAsync(log, money, stamp, now, ct);

        // spec: plr-d10 register G59 (founder D-204; P3, P7) - this version ANSWERED "which plot", for every place that was open
        // (a line removed, replaced or added without a mark answers nothing): the money and the reminders made while the record
        // named none take its place. After everything above is saved: the money is read under its row holds again, so nothing
        // staged on it is re-read away.
        if (current is not null && OpenPlace.WasAnswered(log, current.DocumentJson, documentJson))
        {
            var placed = await AnsweredPlace.ApplyAsync(repository, log, documentJson, stamp, now, logger, ct);
            await repository.SaveChangesAsync(ct);
            if (placed.Count > 0)
            {
                answer = answer with
                {
                    MoneyChanged = answer.MoneyChanged.Where(m => placed.All(p => p.Id != m.Id))
                        .Concat(placed.Select(p => p.ToDto()))
                        .ToList(),
                };
            }
        }

        if (staleBase)
        {
            logger.LogInformation(
                "revise_log_content for {LogId} was made from version {BaseVersion} while the record was at {FromVersion}; appended as {ToVersion}, both kept.",
                log.Id, command.BaseVersion, fromVersion, log.ContentVersion);
        }

        if (priorStatus == VerificationStatus.Verified
            && log.CurrentVerificationStatus != VerificationStatus.Verified
            && logVerificationChanged is not null)
        {
            await logVerificationChanged.HandleAsync(
                log.Id,
                log.CurrentVerificationStatus,
                new UserId(command.ActorUserId),
                new Work.Handlers.ChangeProvenance(command.ClientRequestId, command.ClientAppVersion, command.AuditDeviceId, command.AuditIpHash),
                ct);
        }

        // spec: plr-d10 (register S4 slice 2; founder D-205) - last, after everything the correction itself saved: each plot's own
        // context of a record over several plots follows the new version (isolated; it never fails the correction).
        await WritePlotEntriesAsync(log, ct);

        return Result.Success(await ForReaderAsync(answer, log, command.ActorUserId, now, ct));
    }

    private async Task WritePlotEntriesAsync(DailyLog log, CancellationToken ct)
    {
        if (plotEntries is not null && log.Scope == DailyLogScope.MultiPlot)
        {
            await plotEntries.DeriveForLogAsync(log.Id, ct);
        }
    }

    /// <summary>Lane L2 — the one re-derivation (<see cref="TypedLedgerRederivation"/>), stamped with this change's provenance.</summary>
    private Task RederiveTypedRowsAsync(
        DailyLog log, string documentJson, ReviseLogContentCommand command, string appVersion, CancellationToken ct) =>
        new TypedLedgerRederivation(repository, ledgerDerivation!, idGenerator, clock, logger).RunAsync(
            log,
            documentJson,
            new TypedLedgerStamp(
                command.ActorUserId, command.ActorRole, command.ClientRequestId, appVersion, command.AuditDeviceId, command.AuditIpHash),
            ct);

    /// <summary>
    /// lane MU-3 fix 1 (F5) — the answer as the PULL would send it to the editor: the record through
    /// <see cref="ReadScopeProjection.Record"/>; the money it made or corrected only to an editor who sees money
    /// (the lines whose money did not follow name no amount and stay).
    /// </summary>
    private async Task<ReviseLogContentResultDto> ForReaderAsync(
        ReviseLogContentResultDto answer, DailyLog log, Guid actor, DateTime now, CancellationToken ct)
    {
        var scope = await FarmReadGate.ScopeAsync(repository, (Guid)log.FarmId, actor, now, ct);
        // lane PRV fix pass 2 (D-69) — money kept from him never rides his answer, and its record comes back as for a seat
        // without see money.
        var visibility = await RecordVisibility.ForFarmAsync(repository, (Guid)log.FarmId, actor, now, ct);
        var changed = answer.MoneyChanged.Where(m => visibility.MaySeeCost(m.Id)).ToList();
        var corrections = answer.MoneyCorrections.Where(c => visibility.MaySeeCost(c.CostEntryId)).ToList();
        // founder D-70 - a day wage, and a correction of it, stays out of this answer exactly as it stays out of the pull.
        var dayWages = await Services.DayWageMoney.HiddenSourcesAsync(
            repository, scope, actor, changed.Select(m => m.Id).Concat(corrections.Select(c => c.CostEntryId)), ct);
        return answer with
        {
            Log = ReadScopeProjection.Record(
                answer.Log, await RecordMoneyAccess.ScopeForStoredAsync(repository, log, RecordMoneyAccess.ScopeFor(answer.Log, scope, visibility), actor, now, ct), actor),
            MoneyChanged = ReadScopeProjection.Money(changed.Where(m => !dayWages.Contains(m.Id)).ToList(), scope),
            MoneyCorrections = ReadScopeProjection.Money(corrections.Where(c => !dayWages.Contains(c.CostEntryId)).ToList(), scope),
        };
    }
}
