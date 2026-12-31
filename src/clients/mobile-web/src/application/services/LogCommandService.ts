/* eslint-disable @typescript-eslint/no-explicit-any --
 * PRE-EXISTING legacy debt, quarantined (NOT introduced by this change). The two
 * `any`s are the `createFromManual(data: any)` form payload; this file was last
 * committed 2026-03-12, before eslint.config.js was tightened (2026-05-17) to warn
 * on `any`. Retyping the manual-entry payload is an out-of-scope refactor; disabled
 * here so the DFES loop gate (spec: dfes-companion-2026-07-11), which only adds a
 * typed `resolveDue` boolean, passes the --max-warnings 0 pre-commit hook. */
import { AgriLogResponse } from '../../types';
import { LogProvenance } from '../../domain/ai/LogProvenance';
import { LogScope, CropProfile, FarmerProfile, DailyLog } from '../../types';
import { LogFactory } from '../../core/domain/LogFactory';
import { LogsRepository } from '../ports';
import { WeatherPort } from '../ports/WeatherPort';
import { idGenerator, type IdGenerator } from '../../core/domain/services/IdGenerator';
import { ensureLabourAssignmentIds, stampCreationFarmId } from '../../core/domain/helpers/log-factory-helpers';
import { isOpenPlaceLog } from '../../domain/logs/openPlace';
import { withUnclearSegments } from '../../domain/logs/unclearSegments';
import { systemClock } from '../../core/domain/services/Clock';
import { getWeatherForLocation } from '../usecases/AttachWeatherSnapshot';
import { financeCommandService } from '../../features/finance/financeCommandService';
import { MoneyCategory } from '../../features/finance/finance.types';
import {
    labourMoneyLineId, recordMoneySourceKey, statedExpenseAmount, statedInputAmount, statedLabourAmount, statedMachineryAmount,
} from '../../features/finance/recordMoneyLines';
import { SessionStore } from '../../infrastructure/storage/SessionStore';
import { assertFarmsInScope } from '../../infrastructure/storage/accessScopeStore';
import { resolveLogFarmId } from '../../features/logs/services/logSyncMutationService';
import { takeOutClosedKinds } from '../../features/workKinds/closedKinds';
import { taskBeingDone } from '../../features/plannedWork/doneFlow/taskBeingDone';
import { markTaskRecords } from '../../features/plannedWork/doneFlow/taskRecord';
// Labour Phase 2 / T2 — the use case's own response type, so the additive
// `persistedLabourCorrections` evidence survives this pass-through instead of
// being erased by a narrower inline structural type.
import type { UpdateLogResponse } from '../usecases/UpdateLog';
import type { PlotGeo } from '../../domain/types';
import { isFarmCentreMissing } from '../../infrastructure/weather/WeatherFetchError';
import { dropWeatherOfAnotherDay } from '../../core/domain/services/recordWeather';
import { BoundaryPendingError, isBoundaryPending, measuredPlaceOf, pendingPlotsInScope } from '../../features/plots/boundaryPending';
import { anchorSampleScope, sampleFarmOf } from '../../features/plots/samplePlots';

/**
 * LABOUR_PHASE2 B1d — where to ask about the weather for a record that names no
 * single plot, or `null` when this device cannot answer honestly.
 *
 * The farm's own recorded location, which is ALREADY the anchor this file falls
 * back to when a plot carries no geo of its own — not a centroid of the selected
 * plots (a location the farmer never gave) and not the first plot's coordinates
 * (the pick founder decision O-1 closed). In production `FarmAnchoredWeatherService`
 * replaces it with the farm centre whenever the app knows one, so this value is
 * the floor, not the usual answer.
 *
 * `0, 0` is refused rather than sent. It is a real coordinate in the Gulf of
 * Guinea; a reading fetched there and stored as this farm's weather is a
 * fabricated observation (`P4`), and "no weather" is the truthful alternative.
 */
function farmAnchorGeo(profile: FarmerProfile): PlotGeo | null {
    const location = profile.location;
    if (typeof location?.lat !== 'number' || typeof location?.lon !== 'number') {
        return null;
    }

    if (location.lat === 0 && location.lon === 0) {
        return null;
    }

    return { lat: location.lat, lon: location.lon, source: 'approx' };
}

/**
 * Control-room pilot T5 (trusted-control-room-2026-11-20) — a record anchored from a SAMPLE plot says so (`fromSamplePlot: true`), so
 * the server keeps it as practice and the pilot never counts it as real work. Mutates in place, like `stampCreationFarmId`: the
 * caller's array goes on to be saved and queued.
 */
function markFromSamplePlot(logs: DailyLog[]): void {
    for (const log of logs) log.fromSamplePlot = true;
}

// Define the Service Interface
export interface LogCommandService {
    createFromVoice(
        response: AgriLogResponse,
        scope: LogScope,
        crops: CropProfile[],
        profile: FarmerProfile,
        provenance?: LogProvenance,
        // Daily Clarity Loop gate (spec: dfes-companion-2026-07-11) — passed down
        // from the app-layer caller that reads FEATURE_FLAGS.dailyLoop. Off (the
        // default) keeps the spoken-task due-date resolver inert (pre-feature).
        resolveDue?: boolean,
        // Lane OF fix 1 (M1) — derived ids for a capture that may become logs only once (default: random ids).
        idGen?: IdGenerator
    ): Promise<DailyLog[]>;

    /** Lane OF fix 1 (M1) — the logs with these ids that are already on this phone (none = not written yet). */
    findSaved(ids: readonly string[]): Promise<DailyLog[]>;

    createFromManual(
         
        data: any,
        scope: LogScope,
        crops: CropProfile[],
        profile: FarmerProfile
    ): Promise<DailyLog[]>;

    confirmAndSave(
        logs: DailyLog[],
        updateState?: React.Dispatch<React.SetStateAction<DailyLog[]>>
    ): Promise<void>;

    updateLog(
        logId: string,
        updates: Partial<DailyLog>,
        profile: FarmerProfile,
        reason: string
    ): Promise<UpdateLogResponse>;
}

// Define dependencies for internal use (can be injected later)
// For now, importing singleton repositories and services directly to match current architecture patterns
// Define dependencies for internal use (can be injected later)
// Removed direct import of DexieLogsRepository to enforce boundary
import { updateLog } from '../usecases/UpdateLog';
// import { auditRepository } from '../../infrastructure/storage/AuditLogRepository'; // Deprecated Fix-07

export class LogCommandServiceImpl implements LogCommandService {

    constructor(
        private repo: LogsRepository,
        private weatherProvider?: WeatherPort
    ) { }

    /**
     * Orchestrates creating logs from Voice/AI response.
     * Includes Weather Enrichment.
     * Does NOT persist; returns Hydrated logs for review/confirmation.
     */
    async createFromVoice(
        response: AgriLogResponse,
        scope: LogScope,
        crops: CropProfile[],
        profile: FarmerProfile,
        provenance?: LogProvenance,
        resolveDue: boolean = false,
        idGen: IdGenerator = idGenerator
    ): Promise<DailyLog[]> {
        // 0. spec: plr-d10 pilot APK day (lane B2, founder 9 Dec) - a spoken record on a plot with no measured boundary is refused HERE, before
        //    anything is built, written or queued. His clip and his parse stay on the phone (the voice save keeps them); the stop screen asks
        //    him to draw the boundary or to put the record on the whole farm. P9 note: this bends "never block a record"; nothing he said is lost.
        // 0b. a SAMPLE plot is never a place: speech "on" one is anchored to the whole farm (see `samplePlots.ts`), before the scope is used.
        const asChosen = scope;
        const anchored = anchorSampleScope(scope);
        scope = anchored.scope;
        const pending = pendingPlotsInScope(scope, crops);
        if (pending.length > 0) throw new BoundaryPendingError(pending);

        // 1. Factory Creation
        const logs = LogFactory.createFromVoiceResult(
            response,
            scope,
            crops,
            profile,
            undefined, // weatherStamps (enriched later)
            provenance,
            systemClock,
            idGen,
            resolveDue
        );
        // Register S6 (D12) — what Sathi could not understand stays WITH the record that carries his words (sent as
        // `content.unclearSegments`), so it is still there after a reload and on another phone. Never a work line.
        withUnclearSegments(logs, response.unclearSegments);
        if (anchored.anchored) await this.keepFarmOfSample(logs, asChosen);
        if (anchored.anchored) markFromSamplePlot(logs);

        // 2. Enrichment (Weather)
        await this.enrichWithWeather(logs, crops, profile);

        return logs;
    }

    /** Lane OF fix 1 (M1) — the logs with these ids already on this phone. */
    async findSaved(ids: readonly string[]): Promise<DailyLog[]> {
        const found = await Promise.all(ids.map(id => this.repo.getById(id)));
        return found.filter((l): l is DailyLog => !!l);
    }

    /**
     * Creates logs from Manual Entry Form.
     * Includes Weather Enrichment.
     * Returns Hydrated logs.
     */
    async createFromManual(
         
        data: any,
        scope: LogScope,
        crops: CropProfile[],
        profile: FarmerProfile
    ): Promise<DailyLog[]> {
        // a sample plot is never a place: anchored to the whole farm (see `samplePlots.ts`)
        const asChosen = scope;
        const anchored = anchorSampleScope(scope);
        scope = anchored.scope;

        // 1. Factory Creation
        const logs = LogFactory.createFromManualEntry(
            data,
            scope,
            crops,
            profile,
            systemClock,
            idGenerator
        );
        if (anchored.anchored) await this.keepFarmOfSample(logs, asChosen);
        if (anchored.anchored) markFromSamplePlot(logs);

        // 2. Enrichment
        await this.enrichWithWeather(logs, crops, profile);

        return logs;
    }

    /**
     * Persists logs to the appropriate storage (Demo vs Real).
     * Handles Batch Save.
     */
    async confirmAndSave(
        logs: DailyLog[],
        // isDemoMode removed - service is agnostic
        // mockSetter/realSetter unified
        updateState?: React.Dispatch<React.SetStateAction<DailyLog[]>>
    ): Promise<void> {

        // 1. Labour V1 Task 7.3 — mint the stable engagement id at the ONE
        // shared write boundary. All four LogFactory branches (manual+plot,
        // manual+entire-farm, voice+plot, voice+entire-farm) and the wizard
        // funnel through this method, so this single call covers every path
        // that can create a labour engagement. It MUTATES the labour events
        // in place: every caller passes its own `logs` reference on to
        // `enqueueLogsForSync` afterwards, so a copying helper would put the
        // ids in Dexie but never on the wire. Idempotent — an event that
        // already carries an id is left alone.
        ensureLabourAssignmentIds(logs, idGenerator);

        // 2. LABOUR_PHASE2 B1c — record WHICH FARM this work belongs to, now,
        //    while the answer is still a fact rather than an inference.
        //
        //    THE DEFECT THIS CLOSES. `logSyncMutationService.resolveLogFarmId`
        //    reads the farm off a PLOT. A संपूर्ण शेत log has no plot by
        //    definition, so it resolved to nothing, was never queued, and never
        //    left the handset — the farmer's eight workers stayed on the phone.
        //    The push path had no honest non-plot source to reach for, and
        //    guessing "the only farm in Dexie" on a product where multi-farm-
        //    per-login is a CORE use case is the first-plot fabrication founder
        //    decision O-1 closed, moved up a layer.
        //
        //    THE SOURCE. `SessionStore.getCurrentFarmId()` — the same
        //    synchronous, localStorage-backed farm id `FarmContext` and
        //    `switchFarm` keep in sync, and the id rendered in the
        //    `FarmContextSwitcher` pill that `AppHeader` shows on every screen.
        //    It is not a guess about the farmer's intent: it is the farm the app
        //    was displaying as the working context at the instant they saved.
        //    `captureMoneyEventsFromLog` below reads this stamp back through
        //    `resolveLogFarmId`, so a log and its money get one answer to
        //    "which farm", not two (L2a R-3).
        //
        //    WHY HERE. This method is the single write boundary every creating
        //    path funnels through — all four `LogFactory` branches and the
        //    wizard, which builds its own records. It runs BEFORE
        //    `repo.batchSave`, so the farm is persisted with the log, and it
        //    mutates in place, so the caller's array (which goes straight on to
        //    `enqueueLogsForSync`) carries it to the wire.
        //
        //    NOT A CAPTURE-PATH CHANGE (`P9`): no new field is asked of the
        //    farmer, nothing is prompted, and nothing blocks. A null farm
        //    context stamps nothing and the save proceeds unchanged.
        stampCreationFarmId(logs, SessionStore.getCurrentFarmId());

        // 2b. lane MU-3 (plan step 4a) — a farm the SERVER stopped sending this person (paused, removed)
        //     takes no new record from this phone: refused here, before anything is written or queued,
        //     with words he can read (FarmOutOfScopeError). Unknown is never refused (an older server, a
        //     farm made offline): only the server's own last answer is.
        await assertFarmsInScope(logs.map(log => log.meta?.farmId));

        // 2c. register S9 / G65 (B1) — a save made for a task ("काम झालं") says so on its records, and says which of them may keep the
        //     task's own kinds of work. A phone that cannot read the task saves exactly as before (P9).
        const openedForTask = await markTaskRecords(logs, taskBeingDone()).catch(() => undefined);

        // 2d. pilot lane PERM (CTO ruling Q3 A) — a kind of work the server says this person may not record on the log's farm is
        //     taken out HERE, before the write and the enqueue, so the phone's copy is what the server receives (P10). His words stay;
        //     the log's meta says which kinds were not saved. Only closed kinds: refused before anything is written (WorkKindsClosedError).
        await takeOutClosedKinds(logs, undefined, openedForTask);

        // 2e. spec: plr-d10-s4p-5dec (G8; P4) — a record carries weather only of ITS OWN day. The phone can read only the
        //     weather of now, so a record filled for another day keeps none (in place: this array goes on to the queue).
        dropWeatherOfAnotherDay(logs);

        // 3. Update UI State (Optimistic or Confirmed)
        if (updateState) {
            updateState(prev => [...logs, ...prev]);
        }

        // 4. Persist to Repository (Always)
        // Repo implementation determines storage (Dexie vs LocalStorage)
        await this.repo.batchSave(logs);

        // 5. Finance spine capture
        for (const log of logs) {
            await this.captureMoneyEventsFromLog(log);
        }
    }

    // ... properties

    // private auditRepo = auditRepository; // Deprecated Fix-07

    // ... methods

    /**
     * Updates an existing log with security checks and auditing.
     * Wraps the updateLog usecase.
     */
    async updateLog(
        logId: string,
        updates: Partial<DailyLog>,
        profile: FarmerProfile,
        reason: string
    ): Promise<UpdateLogResponse> {
        return await updateLog(
            {
                logId,
                updatedData: updates,
                actorId: profile.activeOperatorId || 'unknown',
                reason
            },
            this.repo,
            profile
        );
    }

    // --- PRIVATE HELPERS ---

    /**
     * spec: plr-d10 pilot APK day (lane B2, C5) - a record spoken on a SAMPLE plot is moved to the whole farm, and the farm it is stamped
     * on must never be missing: with no farm open on this phone it takes the farm the sample plot was made on (a whole-farm record with
     * no farm is never sent, and was dropped without a word). While a farm IS open, `confirmAndSave` stamps that one, as for every record.
     */
    private async keepFarmOfSample(logs: DailyLog[], asChosen: LogScope): Promise<void> {
        if (SessionStore.getCurrentFarmId()) return;
        const farmId = await sampleFarmOf(asChosen);
        if (farmId) stampCreationFarmId(logs, farmId);
    }

    /**
     * LABOUR_PHASE2 B1d — WEATHER IS A SPINE, AND ONE RECORD GETS ONE READING.
     *
     * THE FOUNDER'S RULE THIS ENCODES. A quantity cannot be repeated without
     * fabricating: eight workers stated once are eight, and writing them onto
     * three plots invents sixteen people (`P4`/`P7`, founder decision O-2). An
     * OBSERVATION can be repeated, because it is one fact that is true in
     * several places — the weather over A, B and C is one observed condition,
     * and recording it against the record that names all three invents nothing.
     * B1b withheld it, which was the wrong trade: weather feeds the compare
     * engine, the understanding meter and the intelligence layer, and losing it
     * loses spine data to protect against a fabrication that was never on the
     * table.
     *
     * THE SHAPE, AND WHY IT IS TRUE RATHER THAN CONVENIENT. One stamp per
     * record. `plotId` is stated only when the record names exactly ONE plot;
     * for a set of plots, or for संपूर्ण शेत, it is ABSENT. Absent is not a gap
     * being papered over — `weather_stamps.plot_id` is `uuid NULL`, the domain
     * models `Guid? PlotId`, and the wire schema is `ZGuid.optional()`. Naming
     * the first plot instead would be the first-plot pick founder decision O-1
     * closed; naming all three is impossible in one slot, and repeating the
     * reading per plot would need a `DailyLog` shape change, a payload change
     * and a server command change to store N identical readings — because the
     * production provider is `FarmAnchoredWeatherService`, which resolves a
     * request to the same farm centre unless the plot was measured in the field
     * (then its own centre). A set of plots has no one reading to preserve.
     *
     * SO THE STAMP CLAIMS NOTHING IT WAS NOT TOLD. `plotId` here has always
     * meant "the plot this reading is recorded against", never "the coordinates
     * it was measured at" — the anchor service overrides an unmeasured plot's
     * geo with the farm centre on the single-plot path too. This change does not
     * add a provenance claim, and it does not remove one: the stamp carries no
     * lat/lon field to preserve, so none is invented (`P8`).
     *
     * THE ONE THING IT REFUSES. With no farm location at all it captures
     * NOTHING, rather than asking a weather API about `0, 0` — a real reading
     * for a point in the Gulf of Guinea, recorded as this farm's weather, is a
     * fabricated observation (`P4`). No prompt, no block, no new field: the log
     * saves exactly as it did (`P9`).
     *
     * THE SINGLE-PLOT BRANCH IS UNCHANGED, deliberately and including its own
     * `|| 0` fallback, which has the Null-Island problem described above. That
     * is pre-existing behaviour on the dominant path and is reported rather than
     * altered here.
     */
    private async enrichWithWeather(logs: DailyLog[], crops: CropProfile[], profile: FarmerProfile) {
        const weatherProvider = this.weatherProvider;
        if (!weatherProvider) return;

        await Promise.all(logs.map(async (log) => {
            const assertedPlotIds = log.context.selection.flatMap(entry => entry.selectedPlotIds || []);

            // spec: plr-d10 pilot APK day (lane B2, founder 9 Dec) - a plot with no OWN measured boundary has no weather: the farm's centre is not
            // that plot's place (P4), so a record naming such a plot (alone or among others) carries none. Farm-scoped records, which name
            // no plot, are unchanged (below). The plot's weather returns the day its boundary is measured.
            const named = new Set(assertedPlotIds);
            if (named.size > 0 && crops.some(c => c.plots.some(p => named.has(p.id) && isBoundaryPending(p)))) return;

            // D-204 — a record whose place is not decided names no plot on its weather either: the farm's reading, below.
            if (assertedPlotIds.length === 1 && !isOpenPlaceLog(log)) {
                const plotId = assertedPlotIds[0];
                const crop = crops.find(c => c.id === log.context.selection[0].cropId);
                const plot = crop?.plots.find(p => p.id === plotId);
                if (!plot) return;

                // Its own measured centre, never the farm's (the old 'approx' fallback is gone): a plot here has a boundary, or it returned above.
                const geo = measuredPlaceOf(plot);
                if (!geo) return;
                await this.stampWeather(log, geo, plotId);
                return;
            }

            // Several plots, or none at all (संपूर्ण शेत). One record, one
            // observation, no plot named.
            const farmGeo = farmAnchorGeo(profile);
            if (!farmGeo) return;

            await this.stampWeather(log, farmGeo, undefined);
        }));
    }

    /**
     * Fetch once and record the reading against `log`, naming `plotId` only when
     * the caller has one.
     *
     * `plotId` is set EXPLICITLY on every path — never left as whatever the
     * provider returned. `BackendWeatherClient` fills the field with the
     * placeholders `'farm'` and `'device'` and `TomorrowIoWeatherService` with
     * `'unknown'`; none is a plot id, and any of them reaching the wire would
     * fail the payload's `ZGuid`, throw out of `MutationQueue.enqueue`, and lose
     * the whole record with a bare "Failed to save logs". Pinned by
     * `logSyncMutationService.weatherStamp.test.ts`.
     *
     * A provider failure is swallowed exactly as before: weather is enrichment,
     * and it may never cost the farmer the log (`P9`).
     */
    private async stampWeather(log: DailyLog, geo: PlotGeo, plotId: string | undefined): Promise<void> {
        const weatherProvider = this.weatherProvider;
        if (!weatherProvider) return;

        try {
            const stamp = await getWeatherForLocation(geo, weatherProvider);
            log.weatherStamp = { ...stamp, plotId };
        } catch (e) {
            // In-app test 30 Nov (item 4): a farm with no drawn boundary and no other place has no weather to stamp. That is not a fault.
            if (!isFarmCentreMissing(e)) console.error("Weather enrichment failed", e);
        }
    }

    private async captureMoneyEventsFromLog(log: DailyLog): Promise<void> {
        // spec: pre-launch-repair L2a (R-3; R3-access-offline split brain). The money of a log goes to
        // the farm the LOG goes to — the farm of the log's own plot(s), or, for a log that names no plot,
        // the farm recorded when it was saved — through the SAME resolver the log's own sync uses
        // (`resolveLogFarmId`). It used to be the session pointer, so a log on a plot of farm A, saved
        // while the app showed farm B, sent its money to farm B. When the log's farm cannot be placed
        // (its plot is not on this phone, or its plots disagree) the money stays on this phone with the
        // log (`null`), never on a guessed farm.
        // A lookup that THROWS is the same "no farm known" (L2a review m3): the log is already saved above,
        // so a failed lookup must not make it look failed — its money is kept on this phone, not sent.
        const farmId = await resolveLogFarmId(log).catch((error: unknown) => {
            console.error('Could not place the log\'s farm; its money stays on this phone', error);
            return null;
        });

        // LABOUR_PHASE2 B1b — a money event may name a plot and a crop ONLY when
        // the record names exactly one of each.
        //
        // This read used to be `selection[0].cropId` and
        // `selection[0].selectedPlotIds[0]`, which was safe only because the
        // per-plot split guaranteed one crop and one plot per record — and it
        // was the split that had already divided the money 3/3/2 on the way in.
        // With the split gone, the same two lines would post the FULL amount
        // against the first plot alone: a farm's whole shared wage bill recorded
        // as one plot's cost, which is a worse fabrication than the one this
        // task removes.
        //
        // A multi-plot amount lives at exactly the level of aggregation the
        // farmer asserted and is excluded from every narrower filter. Splitting
        // it across plots is a Finance decision with an explicit, farmer-visible
        // strategy — `ExpenseAllocationPolicy` already exists for that, is
        // wired, and is reachable. It is not a Labour edit and never an implicit
        // default.
        const allSelections = log.context.selection || [];
        const assertedCropIds = new Set(allSelections.map(entry => entry.cropId).filter(Boolean));
        const assertedPlotIds = allSelections.flatMap(entry => entry.selectedPlotIds || []);
        // spec: pre-launch-repair L2b (R-2) — `cropId` is the phone's crop label and stays on the phone; the
        // crop SEASON sent to the server is resolved from the plot and the log's date (`resolveMoneyPlace`).
        // It used to go out as the season id, so a log naming one crop had its money dropped before queueing.
        const soleCropId = assertedCropIds.size === 1 ? [...assertedCropIds][0] : undefined;
        // D-204 — a record whose place is not decided sits on the chosen plot only as an anchor, so its money names no plot
        // and no crop. It is stated money either way; moving the record puts it on the plot he names.
        const placeOpen = isOpenPlaceLog(log);
        const cropId = !placeOpen && soleCropId && soleCropId !== 'FARM_GLOBAL' ? soleCropId : undefined;
        const plotId = !placeOpen && assertedPlotIds.length === 1 ? assertedPlotIds[0] : undefined;
        // spec: plr-d10 (lane OF-M, F88) — the money sits on the WORK'S day: the record's own day (the farm's day, India
        // time), written with a local time and no zone so every reader takes that day as it is. It used to be the save
        // time (`createdAtISO`, UTC): a back-dated record's money went on the day it was saved, and money saved between
        // 00:00 and 05:30 India time went on the day before.
        // A record with no day (none is made today) falls back to the save time, read as its India day.
        const baseDateTime = log.date ? `${log.date}T12:00:00` : (log.meta?.createdAtISO ?? '');
        const createdBy = log.meta?.createdByOperatorId || 'owner';

        log.labour.forEach((entry) => {
            // NO-MULTIPLY (Decision 3a): only an EXPLICIT stated total ever
            // becomes a real expense — never a fabricated rate × count. The
            // server-side LabourAssignment governor already refuses this
            // multiply (LedgerDerivationService); this client-side capture
            // used to do the multiply anyway and sync the invented total as
            // a real CostEntry the moment the costEntryId/farmId bugs above
            // are fixed — reintroducing, in the finance ledger, the exact
            // number the farmer never said. If no total was stated, there is
            // nothing to record yet (voice review shows "—", not a guess).
            // Lane OF-S fix pass 2 — "stated amount" and the source key are the ONE rule a move of this record also
            // reads (`recordMoneyLines.ts`), so the phone finds this money again under the same key.
            const amount = statedLabourAmount(entry);
            if (!amount) return;
            financeCommandService.createMoneyEventFromSource({
                type: 'VoiceLog',
                // Lane OF-S fix 1 (B002) — keyed by the ENGAGEMENT id (minted above, before this runs): the id the server
                // holds and a pulled entry shows, so a move of the entry can find this money on the server and on any
                // phone. A crew with no engagement id yet keeps its line id.
                sourceId: recordMoneySourceKey(log.id, 'labour', labourMoneyLineId(entry)),
                dateTime: baseDateTime,
                eventType: 'Expense',
                category: 'Labour',
                farmId,
                logId: log.id,
                cropId,
                plotId,
                amount,
                qty: entry.count,
                unit: 'person',
                unitPrice: entry.wagePerPerson,
                notes: entry.activity,
                createdByUserId: createdBy
            });
        });

        log.inputs.forEach((entry) => {
            const amount = statedInputAmount(entry);
            if (!amount) return;
            financeCommandService.createMoneyEventFromSource({
                type: 'VoiceLog',
                sourceId: recordMoneySourceKey(log.id, 'input', `${entry.id}`),
                dateTime: baseDateTime,
                eventType: 'Expense',
                category: 'Input',
                farmId,
                logId: log.id,
                cropId,
                plotId,
                amount,
                qty: entry.quantity,
                unit: entry.unit,
                notes: entry.productName || entry.mix?.map(i => i.productName).join(', '),
                createdByUserId: createdBy
            });
        });

        log.machinery.forEach((entry) => {
            const amount = statedMachineryAmount(entry);
            if (!amount) return;
            financeCommandService.createMoneyEventFromSource({
                type: 'VoiceLog',
                sourceId: recordMoneySourceKey(log.id, 'machinery', `${entry.id}`),
                dateTime: baseDateTime,
                eventType: 'Expense',
                category: 'Machinery',
                farmId,
                logId: log.id,
                cropId,
                plotId,
                amount,
                qty: entry.hoursUsed,
                unit: 'hour',
                notes: entry.type,
                createdByUserId: createdBy
            });
        });

        (log.activityExpenses || []).forEach((entry) => {
            const category = this.mapActivityExpenseCategory(entry.category);
            const amount = statedExpenseAmount(entry);
            if (!amount) return;
            financeCommandService.createMoneyEventFromSource({
                type: 'Manual',
                sourceId: recordMoneySourceKey(log.id, 'activity-expense', `${entry.id}`),
                dateTime: baseDateTime,
                eventType: 'Expense',
                category,
                farmId,
                logId: log.id,
                cropId,
                plotId,
                amount,
                vendorName: entry.vendor,
                notes: entry.reason,
                createdByUserId: createdBy
            });
        });
    }

    private mapActivityExpenseCategory(category?: string): MoneyCategory {
        const normalized = (category || '').toLowerCase();
        if (normalized.includes('labour')) return 'Labour';
        if (normalized.includes('fuel')) return 'Fuel';
        if (normalized.includes('transport')) return 'Transport';
        if (normalized.includes('machinery')) return 'Machinery';
        if (normalized.includes('repair')) return 'Repair';
        if (normalized.includes('electric')) return 'Electricity';
        if (normalized.includes('input') || normalized.includes('fertilizer') || normalized.includes('pesticide')) return 'Input';
        return 'Other';
    }
}

// Export singleton
// Export Class only - Hooks should instantiate with injected Repo
// export const logCommandService = new LogCommandServiceImpl();
