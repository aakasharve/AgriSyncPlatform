/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Sub-plan 04 / T-IGH-04-CONFLICT-STATUS-DURABILITY — server-rejection
 * categorization.
 *
 * The mutation queue distinguishes two flavors of rejection:
 *
 *   RETRYABLE   — transient. Mark FAILED, let markFailedAsPending() flip
 *                 the row back to PENDING for the next worker cycle. Examples:
 *                 network blip, NO_RESULT (server didn't respond),
 *                 generic 5xx, unknown reason.
 *
 *   PERMANENT   — durable. The mutation cannot succeed without user action.
 *                 Mark REJECTED_USER_REVIEW directly so it survives
 *                 markFailedAsPending() and surfaces in OfflineConflictPage.
 *                 Examples: client too old (need app upgrade), mutation
 *                 type unknown to server (typo or stale catalog), validation
 *                 4xx (payload shape wrong; user must edit and re-queue).
 *
 * Design rationale: Plan 04 §Architecture calls for "explicit state machines
 * for offline conflict" with a `rejected_user_review` state. Without a
 * categorization step, the auto-retry path (BackgroundSyncWorker.executeCycle
 * → markFailedAsPending) churns permanent rejections every 15 seconds and
 * the UI never surfaces them durably to the user.
 */

export type RejectionCategory = 'RETRYABLE' | 'PERMANENT';

/**
 * Error codes the server is known to return for permanent rejections.
 * Anything not listed here is treated as RETRYABLE — fail-safe toward
 * letting transient errors retry rather than silently parking them.
 *
 * Keep this list aligned with the backend's ErrorKind enum (Sub-plan 03
 * §Result/ErrorKind contract). The codes are matched case-insensitively
 * and tolerate prefix punctuation (e.g. "Validation.InvalidCommand").
 */
const PERMANENT_REJECTION_CODES: readonly string[] = [
    // Client compatibility — needs app upgrade.
    'CLIENT_TOO_OLD',
    'CLIENT_OUTDATED',
    // Catalog / contract mismatches.
    'MUTATION_TYPE_UNKNOWN',
    'MUTATION_TYPE_UNIMPLEMENTED',
    'PAYLOAD_SCHEMA_MISMATCH',
    // Server-side validation 4xx — user must edit and retry.
    'INVALID_COMMAND',
    'INVALID_PAYLOAD',
    // P0.6 — THE CODE THE SERVER ACTUALLY SENDS. Verified in
    // `PushSyncBatchHandler.cs` — every allow-list refusal returns
    // `ShramSafal.SyncInvalidPayload`. `normalizeCode` keeps the tail after the
    // last dot and upper-cases it, yielding `SYNCINVALIDPAYLOAD`, which the
    // underscored `INVALID_PAYLOAD` above never matched. So the single most
    // common permanent refusal in the system was classified RETRYABLE: the row
    // burned five charged retries and parked in FAILED, and
    // `ConflictResolutionService.list()` reads only REJECTED_USER_REVIEW — so
    // the farmer's correction did not merely fail, it failed INVISIBLY.
    //
    // This does not make a refused mutation succeed. It makes the refusal
    // reach a screen the farmer can act on, which is the honest half (`P5`).
    'SyncInvalidPayload',
    'VALIDATION_FAILED',
    'FORBIDDEN',
    'UNAUTHORIZED',
    // Domain-level permanent errors that won't change on retry without
    // human intervention.
    // spec: pre-launch-repair L2b (R-1) — `ShramSafal.CostEntry.Conflict` (a money entry id the server holds
    // on another farm or for another person) lands HERE through its last segment, in this client AND in every
    // APK already in the field: shown to the farmer, never silently retried. (A repeat of an id the server holds
    // for the same farm and person is not a rejection at all — the server answers it as saved.)
    'CONFLICT',
    'DUPLICATE_KEY',
    'NOT_FOUND',
    'GONE',

    // -----------------------------------------------------------------------
    // P0.6, SECOND OCCURRENCE — the wire codes ShramSafal actually sends.
    //
    // DO NOT DELETE THESE AS DUPLICATES OF THE UNDERSCORED ENTRIES ABOVE.
    // They are not duplicates. `normalizeCode` keeps only the tail after the
    // last dot and upper-cases it — it does NOT insert word separators. So
    // `ShramSafal.InvalidCommand` normalises to `INVALIDCOMMAND`, which the
    // underscored `INVALID_COMMAND` never matches. The underscored spellings
    // are the abstract ErrorKind vocabulary; these are the strings that come
    // off the wire. Both have to be named. This is the identical mistake the
    // `SyncInvalidPayload` note above was written about, made again in the
    // codes below, which is why they get a block and not a one-liner.
    //
    // WHY `VerificationTransitionNotAllowedForRole` IS HERE — the O-4 chain:
    //   1. Founder decision O-4 (LABOUR_PHASE2 Phase 5) replaced the owner-only
    //      check in `ShramSafalAuthorizationEnforcer` with `LabourManagementGate`
    //      (`ShramSafalAuthorizationEnforcer.cs:151`), so a Mukadam now PASSES
    //      the enforcer instead of being stopped there.
    //   2. `VerifyLogHandler.cs:148` then refuses the transition deeper, in the
    //      state machine, with the accurate code
    //      `ShramSafal.VerificationTransitionNotAllowedForRole`.
    //   3. Before O-4 that same refusal arrived as `ShramSafal.Forbidden`,
    //      which IS listed above and parked correctly. The refusal did not
    //      change; only the code did, and the client never learned the new one.
    // So this entry is load-bearing for a path that a passing test suite would
    // not have caught: without it a permanently-refused approval re-pushes
    // every 15s to the retry cap and parks in `FAILED`, which
    // `ConflictResolutionService.list()` reads for the CAP-EXHAUSTED subset
    // only — the farmer is told late, by a chip with no hint, or not at all.
    // The server is right to be specific. The client is what had to learn it.
    //
    // ADMISSION RULE FOR THIS BLOCK (apply it before adding anything):
    // a code belongs here only when NOTHING can change the server's answer —
    // not waiting, and not another mutation this client may still be holding.
    // In practice that is exactly two families:
    //   (a) ROLE / AUTHORISATION refusals — no queued mutation changes who the
    //       caller is, so the next push gets the same answer as this one.
    //   (b) COMMAND-SHAPE refusals — the bytes are the bytes. Re-sending them
    //       unchanged is re-asking a question already answered.
    // Deliberately NOT admitted: `*NotFound` (a statement about a DIFFERENT
    // row — see `DEPENDENCY_PENDING_CODE` below), `*InvalidState`, and anything
    // whose truth depends on the order rows land in. Those self-heal, and
    // parking them would make the farmer resolve a conflict that was about to
    // resolve itself (`P9`).

    // (a) role / authorisation — the caller's role is not going to change
    //     between two pushes of the same queue.
    'VerificationTransitionNotAllowedForRole',
    'TestRoleNotAllowed',
    'ComplianceSignalRoleNotAllowed',
    'JobCardRoleNotAllowed',

    // (b) command shape — identical bytes, identical verdict, forever.
    'InvalidCommand',
    // Labour V2 R1 — the attendance contradiction. The server's answer to
    // these bytes can never change; retrying them is re-asking a question
    // already answered. Parking (Task 9 / B001) puts the row where the loop
    // actually closes: the mark stays VISIBLE in the register as weaker
    // intent (features/labour/data/attendanceLocal.ts → attendanceOverlay),
    // the labour route renders the question from the parked row's persisted
    // errorCode (attendanceParked.listParkedAttendanceContradictions →
    // AttendanceContradictionPrompt), and the farmer's answer re-enqueues
    // THIS row via MutationQueue.replacePayload with
    // resolvedLabourAssignmentId — never a re-push of the refused bytes.
    'AttendanceContradiction',
    'InvalidVerificationReason',
    'InvalidVerificationStatus',
    'ComplianceSignalNoteRequired',
    // lane RATE-1 fix round 1 (review F2 / F3) — the farm's own rate list: a named "suggestion" that is not ShramSafal's
    // own row, and a change of a rate's kind. Command shape: the same bytes get the same answer forever, so they park
    // (shown as not saved, with the reason) instead of burning retries. `ShramSafal.FarmRate.LineNotFound` is NOT here:
    // a stop that arrived before its rate self-heals.
    'UnknownSuggestion',
    'KindChangeNotAllowed',
    // spec: plr-d10 lane L8b-2 (founder D-32; Review Focus 1) - two phones of one farm chose DIFFERENT schedules for the same
    // plot while offline: the server kept the first, so this second adopt can never succeed and is not retried. It is parked
    // with its own words (ConflictResolutionService.hintFor: "दुसऱ्या फोनवरून वेगळं शेड्यूल निवडलं आहे"), and the next pull
    // brings the server's choice to both phones (scheduleSubscriptionsReconciler). `ShramSafal.Forbidden` (no authority to
    // change the plot's schedule, L8b-1's ScheduleChangeGate) is already permanent above, through FORBIDDEN.
    'ScheduleAlreadyAdopted',
    // B006 - a switch that named the choice it switches FROM, and that choice is no longer the plot's (another phone switched
    // first): refused, nothing written, never re-sent. Parked with its words; the server's choice is shown (sweep).
    'ScheduleChangedElsewhere',
    // spec: plr-d10 lane L8b-1F - ShramSafal has not checked this schedule yet (D-82); the farm's own schedule is not open yet
    // (SCH-OWN). Refused, nothing written, never re-sent: parked with their words, the phone's choice stays visible (P10).
    'ScheduleNotChecked',
    'OwnScheduleNotOpenYet',
    // spec: plr-d10 lane L8b-3 (founder D-74, "3 + 1") - a plot-season follows at most 3 outside schedules and 1 of his own: a 4th outside
    // (or a 2nd own) can never succeed on a retry, so it is parked with its words (two codes: only the tail after the last dot is kept,
    // so a suffix could not name the limit); a request that names no schedule when several are followed ("which one?") is a command
    // error that can never succeed as sent either. Nothing was written; the phone's other schedules stay visible.
    'ScheduleLimitReached',
    'OwnScheduleLimitReached',
    'ScheduleChoiceNeeded',
    // spec: plr-d10 lane SCH-OWN-b (founder D-132; D-83 = 1) - the refusals of the own-schedule WRITES (schedule.create / .clone / .edit). Each is a verdict on
    // these bytes - the command's shape, or a list the server holds - so the same request gets the same answer for ever: parked with its words
    // (`features/scheduler/ownSchedule/ownScheduleWords.ts`), not retried to the cap. Release 1.0.17 never sends these mutations and its policy has no
    // Schedule* code of this kind; nothing else changes. (`ScheduleIdTaken.Conflict` and `ScheduleCopy.Conflict` are permanent already through their tail CONFLICT.)
    //   OwnScheduleEmpty  - an own schedule with no works cannot be followed ("आधी कामं जोडा")
    //   ScheduleCropNotOnFarm - the farm has no season of that crop
    //   ScheduleMadeFor   - a made-for tag that is not one of its list's choices
    //   ScheduleImport*   - the day rules and bounds of the whole-version edit (the phone asks them first; the server asks again)
    'OwnScheduleEmpty',
    'ScheduleCropNotOnFarm',
    'ScheduleMadeFor',
    'ScheduleImportOperationKey',
    'ScheduleImportOutsideStages',
    'ScheduleImportActivityDays',
    'ScheduleImportActivityName',
    'ScheduleImportActivities',
    'ScheduleImportStageDays',
    'ScheduleImportStages',
    'ScheduleImportRepeat',
    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (slice 3) - the schedule mechanism's NEW changes (ownschedule.*):
    //   ScheduleMechanismOff - the switch is not on for this farm (turned off while the change waited). The same bytes get the same answer until someone
    //                          turns it on, so it parks with its words instead of burning five charged retries and parking in FAILED unseen.
    //   OwnScheduleInvalid   - a work that does not hold together, a key never saved, a make-main with no work or no stage: command shape, for ever.
    'ScheduleMechanismOff',
    'OwnScheduleInvalid',
    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (slice 7) - an old whole edit (schedule.edit with stages and works) of a schedule written in the task
    // format: it would drop its works, so the server refuses it and writes nothing. The same bytes get the same answer for ever: parked with its words.
    'ScheduleTaskFormatEdit',
    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (repair D-9) - the farm-setup changes (farmsetup.*): content that does not hold together
    // (`ShramSafal.FarmSetupInvalid`, e.g. a motor of 600 HP, a time "25:00", three decimals). The same bytes get the same answer for ever: parked with its
    // words (features/profile/farmSetup/farmSetupWords.ts), never re-sent. `ShramSafal.FarmSetup.Conflict` (another phone changed it first) is permanent
    // already through its tail CONFLICT; `ShramSafal.PlotNotFound` for a plot's water queued right after its plot WAITS (MutationDependency.plotParentsOf).
    'FarmSetupInvalid',
    // spec: plr-d10 lane G-MONEY (D-39) review fix B006 - the two refusals of a split (`allocate_global_expense`): another
    // split of the expense already stands (an identical repeat still succeeds), or a plot outside the record was named. The
    // same bytes get the same answer: parked with their words (ConflictResolutionService.hintFor), never re-sent.
    'SplitAlreadyStands',
    'SplitPlotNotInRecord',
    // register G60 (D-204) - a third: the plot of the entry's record is not answered yet. Parked with its words; after he
    // has told the plot he splits again from the money screen (nothing is re-sent by itself).
    'SplitPlotNotDecided',
    // The same lane, second review (finding 11) - an amount the server will not take, and an expense it does not hold.
    // "Not found" is final ONLY once the expense is not on its way from this phone: while it is, the correction / split /
    // approval waits for it, uncharged (MutationDependency.resolveExpenseDependency, asked first by the worker).
    'InvalidAmount',
    'CostEntryNotFound',
];

const PERMANENT_SET = new Set(
    PERMANENT_REJECTION_CODES.map(code => code.toUpperCase())
);

/**
 * Normalize a server-provided error code to the lookup form used by
 * PERMANENT_SET. Strips any "Category." prefix and lowercases.
 */
function normalizeCode(raw: string): string {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
        return '';
    }
    const lastDot = trimmed.lastIndexOf('.');
    const tail = lastDot >= 0 ? trimmed.slice(lastDot + 1) : trimmed;
    return tail.toUpperCase();
}

export interface RejectionInput {
    /** Server-provided error code, if any. Preferred signal. */
    errorCode?: string | null;
    /** Free-text error message; used only as a last-resort signal. */
    errorMessage?: string | null;
}

/**
 * Categorize a server rejection. Decision tree:
 *   1. errorCode matches a known PERMANENT code → PERMANENT.
 *   2. Empty errorCode AND empty errorMessage → RETRYABLE
 *      (assume transport-level failure; let it retry).
 *   3. errorMessage substring-matches a known PERMANENT code → PERMANENT.
 *      (some servers serialize codes only in the message body.)
 *   4. Otherwise → RETRYABLE.
 */
export function categorizeRejection(input: RejectionInput): RejectionCategory {
    const code = input.errorCode ? normalizeCode(input.errorCode) : '';
    if (code && PERMANENT_SET.has(code)) {
        return 'PERMANENT';
    }

    const message = input.errorMessage ?? '';
    if (!code && message.trim().length === 0) {
        return 'RETRYABLE';
    }

    // Last-ditch: scan the message for any permanent code substring.
    const messageUpper = message.toUpperCase();
    for (const permanent of PERMANENT_SET) {
        if (messageUpper.includes(permanent)) {
            return 'PERMANENT';
        }
    }

    return 'RETRYABLE';
}

/**
 * Test/diagnostic helper. Returns the canonical permanent-code list so
 * callers (e.g. ConflictResolutionService.hintFor) can stay in lock-step
 * with the policy without re-declaring the strings.
 */
export function getPermanentRejectionCodes(): readonly string[] {
    return PERMANENT_REJECTION_CODES;
}

// ---------------------------------------------------------------------------
// §P0.7 box 2a — the THIRD failure class: the parent, not the row.
// ---------------------------------------------------------------------------

/**
 * The one code that means "this row was refused because of something ELSE".
 *
 * `ShramSafalErrors.cs:29` — `Error.NotFound("ShramSafal.DailyLogNotFound", ...)`.
 * `normalizeCode` keeps the tail after the last dot and upper-cases it, so the
 * lookup form is `DAILYLOGNOTFOUND`.
 *
 * NOTE WHY THIS IS NOT SIMPLY ADDED TO `PERMANENT_REJECTION_CODES`, which is
 * the one-line change an executor reaches for first. Doing that would park
 * EVERY child of an in-flight parent in `REJECTED_USER_REVIEW` on the very
 * first cycle — including the ordinary, self-healing case where the parent is
 * merely one batch behind. The farmer would be asked to resolve a conflict that
 * was about to resolve itself. The code is not permanent and it is not
 * transient; it is a statement about a DIFFERENT row, and it needs the parent's
 * actual state to be classified. That resolution lives in `MutationDependency`.
 */
const DEPENDENCY_PENDING_CODE = 'DAILYLOGNOTFOUND';

/**
 * Did the server refuse this row because its parent daily log is missing?
 *
 * Same two signals and the same precedence as `categorizeRejection`: the code
 * first, then the message as a last resort, because some layers serialize the
 * code only into the body.
 */
export function isDependencyPendingRejection(input: RejectionInput): boolean {
    const code = input.errorCode ? normalizeCode(input.errorCode) : '';
    if (code === DEPENDENCY_PENDING_CODE) {
        return true;
    }

    const message = input.errorMessage ?? '';
    if (message.trim().length === 0) {
        return false;
    }

    return message.toUpperCase().includes(DEPENDENCY_PENDING_CODE);
}

/**
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I9 — X3). The same class, one
 * level up: a log refused because its PLOT or CROP CYCLE is missing
 * (`ShramSafalErrors.cs:27-28`). Whether that is the log's parent at all — a plot
 * made on this phone, still queued — is for `resolvePlotDependency` to say.
 * Code only: "Plot was not found." carries no code to match on.
 */
const PLOT_DEPENDENCY_CODES = new Set(['PLOTNOTFOUND', 'CROPCYCLENOTFOUND']);

export function isPlotDependencyRejection(input: RejectionInput): boolean {
    const code = input.errorCode ? normalizeCode(input.errorCode) : '';
    return PLOT_DEPENDENCY_CODES.has(code);
}

/**
 * spec: plr-d10 lane SCH-OWN-b fix round 1 (P003) - a `schedule.edit` refused `ScheduleTemplateNotFound` may be a verdict about the schedule it depends on
 * (its `schedule.create` / `schedule.clone`, still on its way or refused), not about the edit. Whether that is so is for `resolveScheduleDependency`
 * to say; the code alone stays RETRYABLE for every other mutation (a statement about a different row).
 */
export function isScheduleParentRejection(input: RejectionInput): boolean {
    const code = input.errorCode ? normalizeCode(input.errorCode) : '';
    return code === 'SCHEDULETEMPLATENOTFOUND';
}

/**
 * spec: plr-d10 lane G-MONEY, second review (finding 11) - refused because the expense it speaks of is missing. Whether
 * that expense is still on its way from this phone is for `resolveExpenseDependency` to say. Code only.
 */
export function isExpenseNotFoundRejection(input: RejectionInput): boolean {
    return !!input.errorCode && normalizeCode(input.errorCode) === 'COSTENTRYNOTFOUND';
}

/**
 * spec: plr-d10 (lane OF-S fix pass 2, N4). A move refused because a line of its record stated money the server could
 * not find (`ShramSafalErrors.LogMoveMoneyNotFound`). Whether that money is still on its way from this phone — the move
 * then waits for it — is for `resolveMoneyDependency` to say. Matched on the FULL code: its tail is the generic CONFLICT.
 */
export const MOVE_MONEY_NOT_FOUND_CODE = 'ShramSafal.LogMoveMoneyNotFound.Conflict';

export function isMoneyDependencyRejection(input: RejectionInput): boolean {
    return input.errorCode === MOVE_MONEY_NOT_FOUND_CODE;
}

// ---------------------------------------------------------------------------
// spec R-11 (c) — the FOURTH class: HELD. The farm's plan, not the row.
// ---------------------------------------------------------------------------

/**
 * The server's `entitlement.<reason>` refusals that mean "this farm's trial / plan does not allow
 * new paid writes right now" (`EntitlementGate.cs`: `entitlement.subscriptionexpired`, …). Lookup
 * form, as `normalizeCode` produces it (tail after the last dot, upper-cased).
 *
 * NOT `entitlement.nomembership` — that is about the PERSON, not the farm's plan, and is not
 * something waiting can fix.
 *
 * WHY THIS IS NOT RETRYABLE (founder N-1, 26 Oct: "Stop treating subscription refusal as a
 * temporary network failure"). Before this, the refusal fell through to RETRYABLE: every attempt
 * was CHARGED, five refusals parked the row as stuck, and an unlock later still needed a manual
 * "Retry All". Nothing about the row was judged — the farm's plan was — so the row is HELD:
 * kept on the phone, never charged, never a conflict for the farmer to resolve, re-asked on a slow
 * timer, and sent by itself (same client ids, so never twice) once the server allows it again.
 */
const HELD_ENTITLEMENT_CODES = new Set([
    'SUBSCRIPTIONEXPIRED',
    'SUBSCRIPTIONMISSING',
    'SUBSCRIPTIONPASTDUEFORWRITE',
    'SUBSCRIPTIONCANCELED',
    'SUBSCRIPTIONSUSPENDED',
]);

/**
 * Did the server hold this row back because of the farm's trial / plan (spec R-11 c)?
 * Code only, and only an `entitlement.*` code: a free-text message is never enough.
 */
export function isEntitlementHeldRejection(input: Pick<RejectionInput, 'errorCode'>): boolean {
    const raw = input.errorCode?.trim() ?? '';
    if (!raw.toLowerCase().startsWith('entitlement.')) {
        return false;
    }
    return HELD_ENTITLEMENT_CODES.has(normalizeCode(raw));
}

// ---------------------------------------------------------------------------
// Labour Phase 2 -> Phase 1 (honesty backstop), Task T3 / finding R1.
// ---------------------------------------------------------------------------

/**
 * The SECOND axis of a failed push, and the one the auto-retry cap counts.
 *
 * `RejectionCategory` above answers "may this row ever succeed unaided?" for a
 * row the server gave a per-row verdict on. This answers a different question,
 * one step earlier: **did anything about THIS ROW get judged at all?**
 *
 * - `REJECTION`  the request completed and produced a verdict — the server (or
 *                the client's own mutation catalog) assessed this row and
 *                refused it. Retrying the identical bytes is unlikely to
 *                change that, so it COUNTS toward the auto-retry cap.
 * - `TRANSPORT`  nothing about this row was ever judged. The request did not
 *                reach a server that could answer, or the server answered
 *                "not now" about itself rather than about the row. The row's
 *                own validity is still unknown, so it must NOT count.
 *
 * WHY THIS EXISTS (`P5`, `P2`)
 * ----------------------------
 * `BackgroundSyncWorker`'s batch-level `catch` marked every in-flight row
 * FAILED with no distinction, and `markFailed` incremented `retryCount` every
 * time. Five 15-second cycles — **75 seconds** — of captive wifi, an API 5xx,
 * or a hibernated backend was enough to push every row past the cap, and
 * `markFailedAsPending` then refused to touch them **forever, including after
 * the network came back**. True airplane mode was safe (`safeRunCycle` returns
 * early when `navigator.onLine` is false); a *bad* connection was not. On rural
 * mobile data a bad connection is the default condition, not the edge case.
 *
 * The cap itself is right: something has to stop the app asking the server the
 * same broken question until the battery dies. What was wrong was charging a
 * row for the network's failure. This type is that distinction, made at the
 * only place where the information still exists — the moment of failure.
 */
export type MutationFailureKind =
    | 'TRANSPORT'
    | 'REJECTION'
    /**
     * §P0.7 box 2a — the row was judged, and the verdict was about a DIFFERENT
     * row: its parent daily log is not on the server yet. Uncharged for the
     * same reason `TRANSPORT` is uncharged — this row's own validity is still
     * unknown — but recorded separately, because "we never reached the server"
     * and "the server told us our parent is missing" are different facts and a
     * log line that conflates them cannot be debugged.
     *
     * Only produced when the parent is demonstrably still in progress. A parent
     * that will never move produces a durable rejection instead, not this.
     */
    | 'DEPENDENCY'
    /**
     * spec R-11 (c) — the row was refused because of the FARM'S trial / plan
     * (`isEntitlementHeldRejection`), not anything about the row. Uncharged, never a
     * conflict, re-asked on the slow `HELD_RECHECK_MS` timer so it goes by itself once
     * the server allows the farm again. The server's code is kept on the row so the
     * phone can say, in one plain line, why the work is still on it.
     */
    | 'HELD';

/**
 * HTTP statuses that describe the SERVER's own availability rather than the
 * request's merits. The server answered, but it did not judge the row.
 *
 * 408 request timeout · 429 too many requests · 5xx server error.
 */
function isServerUnavailableStatus(status: number): boolean {
    return status >= 500 || status === 408 || status === 429;
}

/**
 * Reads an HTTP status off a thrown push error without importing axios.
 *
 * `agriSyncClient.pushSyncBatch` is a thin wrapper over `http.post` — see
 * `SyncResource.ts:7-10` — so a raw `AxiosError` is what reaches
 * `BackgroundSyncWorker`'s catch. `AgriSyncClient.ts:208-209` already uses
 * exactly this discriminator (`error.response?.status` / `!error.response`) to
 * split `network_error` from `api_failure` in its telemetry, so this is the
 * codebase's own established test, duck-typed rather than re-imported to keep
 * this module dependency-free and unit-testable.
 */
function readHttpStatus(error: unknown): number | undefined {
    if (typeof error !== 'object' || error === null) {
        return undefined;
    }

    const response = (error as { response?: unknown }).response;
    if (typeof response !== 'object' || response === null) {
        return undefined;
    }

    const status = (response as { status?: unknown }).status;
    return typeof status === 'number' ? status : undefined;
}

/**
 * Classify a push failure that aborted the whole batch.
 *
 * Decision tree — fail-safe toward TRANSPORT, because charging a row for a
 * fault that was never its own is the defect this function exists to remove:
 *   1. no HTTP response at all (DNS, connection refused, TLS, timeout, CORS,
 *      a hibernated backend) -> TRANSPORT.
 *   2. a response whose status is about the server's availability
 *      (5xx / 408 / 429) -> TRANSPORT.
 *   3. any other status — 400, 401, 403, 404, 409, 422 — the server read the
 *      request and refused it on its merits -> REJECTION.
 */
export function categorizePushFailure(error: unknown): MutationFailureKind {
    const status = readHttpStatus(error);

    if (status === undefined) {
        return 'TRANSPORT';
    }

    return isServerUnavailableStatus(status) ? 'TRANSPORT' : 'REJECTION';
}
