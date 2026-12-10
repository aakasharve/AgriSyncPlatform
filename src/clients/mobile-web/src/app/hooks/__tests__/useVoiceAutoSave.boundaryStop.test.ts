// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day 10 Dec, lane B2; doctrine P9) - the voice save on a plot with no measured
 * boundary STOPS, and nothing he said is lost. Over a real phone database (fake-indexeddb), the real held-note store and the real stop store;
 * the save stands in as `handleAutoSave` does when `createFromVoice` refuses (the typed `BoundaryPendingError` through `onNotWritten`, null back):
 *   - nothing is written and nothing is queued; the draft is handed back (reason "notWritten": nothing was saved);
 *   - his parse is kept on the phone as an understood note in आवाज नोंदी (it names the clip) BEFORE the stop is announced - proved by the order
 *     of events and by a simulated app kill at the moment the stop appears (a new mount reads the note back and it saves);
 *   - (b) the one-tap way out saves the SAME parse under the whole farm, once (the note's once-key), and the note is put down;
 *   - "जतन करा" on the check screen for the same pending plot stops again (never a silent failure).
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useVoiceAutoSave, type UseVoiceAutoSaveProps } from '../useVoiceAutoSave';
import type { AutoSaveOptions } from '../useLogCommands.types';
import type { AgriLogResponse, DailyLog, LogScope } from '../../../types';
import { getDatabase, resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { draftDecline, draftHeld } from '../../../features/voice/draftFacts';
import { listWaitingVoiceNotes, onceKeyOfVoiceNote } from '../../../infrastructure/sync/waitingVoiceNotes';
import { voiceNoteDraft } from '../../../features/voiceDiary/waiting/voiceNoteDraft';
import type { UnreviewedAiResult } from '../../../infrastructure/sync/PendingAiResultsReader';
import { keepHeldVoiceNote } from '../../../infrastructure/sync/heldVoiceNote';
import { BoundaryPendingError } from '../../../features/plots/boundaryPending';
import { clearBoundaryStop, currentBoundaryStop, subscribeBoundaryStop } from '../../../features/plots/boundaryStop';

const FARM = 'farm-1';
const PENDING_PLOT = { cropId: 'crop-grapes', plotId: 'plot-b', plotName: 'G2' };
const ON_PENDING: LogScope = { selectedCropIds: ['crop-grapes'], selectedPlotIds: ['plot-b'], mode: 'single', applyPolicy: 'broadcast' };
const WORDS = 'आज पाच मजूर होते';
const parse = (): AgriLogResponse => ({
    summary: '', cropActivities: [], irrigation: [], inputs: [], machinery: [], activityExpenses: [], missingSegments: [], questionsForUser: [],
    labour: [{ id: 'l1', type: 'HIRED', engagementType: 'hired_daily', count: 5, sourceText: 'पाच मजूर' }], fullTranscript: WORDS,
} as unknown as AgriLogResponse);
const rec = (clipId: string) => ({ recordedAtUtc: '2026-12-10T05:00:00.000Z', clipId });

type SaveFn = UseVoiceAutoSaveProps['handleAutoSave'];
/** `handleAutoSave` as it behaves for a plot with a pending boundary: the service refuses, the failure goes to `onNotWritten`, null comes back. */
const refusesWhileScopeIsPending = (writtenLogId = 'LOG-1') => vi.fn<SaveFn>(async (_d, _p, options?: AutoSaveOptions) => {
    const onPending = !options?.scope || options.scope.selectedPlotIds.includes('plot-b');
    if (onPending) { options?.onNotWritten?.(new BoundaryPendingError([PENDING_PLOT])); return null; }
    const log = { id: writtenLogId, date: '2026-12-10', meta: { farmId: FARM } } as unknown as DailyLog;
    await getDatabase().logs.put({ id: writtenLogId, schemaVersion: 1, date: log.date, log, isDeleted: 0 });
    await options?.onWritten?.([log]);
    return [log];
});

const setup = (handleAutoSave: SaveFn, over: Partial<UseVoiceAutoSaveProps> = {}) => renderHook((p: UseVoiceAutoSaveProps) => useVoiceAutoSave(p), {
    initialProps: {
        handleAutoSave, logIntent: null, setStatus: vi.fn(), linkClip: vi.fn(async () => 'clip-1'), archiveIdOf: async () => undefined,
        emitClosure: vi.fn(), farmId: FARM, logScope: ON_PENDING, ...over,
    } as UseVoiceAutoSaveProps,
});
const notes = () => listWaitingVoiceNotes({ farmId: FARM, oneFarm: true });

beforeEach(async () => {
    clearBoundaryStop();
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
});

describe('a spoken record on a plot with no boundary stops, and keeps what he said', () => {
    it('writes nothing, queues nothing, hands the draft back, keeps the parse as a note, and announces the stop', async () => {
        const save = refusesWhileScopeIsPending();
        const { result } = setup(save);
        const draft = parse();
        let took = true;
        await act(async () => { took = await result.current.sink(draft, undefined, rec('clip-7')); });

        expect(took).toBe(false);
        expect(await getDatabase().logs.count()).toBe(0);
        expect(await getDatabase().mutationQueue.count()).toBe(0);
        expect(result.current.voiceResult).toBeNull();
        expect(draftDecline(draft)).toEqual({ reason: 'notWritten', recording: rec('clip-7') });
        const [note] = await notes();
        expect(note.state).toBe('understood');
        expect(note.job.context).toMatchObject({ farmId: FARM, operation: 'voice', idempotencyKey: 'clip-7' });
        expect(draftHeld(draft)).toEqual({ jobId: note.jobId, onceKey: onceKeyOfVoiceNote(note.job) });
        expect(currentBoundaryStop()?.plots).toEqual([PENDING_PLOT]);
    });

    it('the note is on the phone BEFORE the stop is announced, and survives an app kill at that moment (it reopens and saves)', async () => {
        const order: string[] = [];
        const keepHeld: typeof keepHeldVoiceNote = async input => { const held = await keepHeldVoiceNote(input); order.push('kept'); return held; };
        const unsubscribe = subscribeBoundaryStop(() => { if (currentBoundaryStop()) order.push('stop'); });
        const first = setup(refusesWhileScopeIsPending(), { keepHeld });
        await act(async () => { await first.result.current.sink(parse(), undefined, rec('clip-7')); });
        unsubscribe();
        expect(order).toEqual(['kept', 'stop']);

        // The kill: the screen, the hook and the stop are all gone; only the phone's database is left.
        first.unmount();
        clearBoundaryStop();
        const [note] = await notes();
        expect(note.state).toBe('understood');
        const reopened = voiceNoteDraft(note.job as UnreviewedAiResult, [])!;
        expect(reopened.draft.fullTranscript).toBe(WORDS);
        expect(reopened.draft.labour).toHaveLength(1);
        expect(reopened.recording).toEqual(rec('clip-7'));

        // Saved from आवाज नोंदी on the whole farm once the app is back: the same parse, with the note's own once-key.
        const save = refusesWhileScopeIsPending();
        const again = setup(save);
        const wholeFarm: LogScope = { selectedCropIds: ['FARM_GLOBAL'], selectedPlotIds: [], mode: 'single', applyPolicy: 'broadcast' };
        let written: DailyLog[] | null = null;
        await act(async () => { written = await again.result.current.saveChecked(reopened.draft, reopened.provenance, { scope: wholeFarm, recording: reopened.recording, stayOnScreen: true, onceKey: onceKeyOfVoiceNote(note.job) }); });
        expect(written).toHaveLength(1);
    });

    it('if the phone cannot keep the note, it is STILL not written and the draft is still handed back (the stop shows; nothing is called saved)', async () => {
        const { result } = setup(refusesWhileScopeIsPending(), { keepHeld: async () => { throw new Error('disk full'); } });
        const draft = parse();
        let took = true;
        await act(async () => { took = await result.current.sink(draft, undefined, rec('clip-7')); });
        expect(took).toBe(false);
        expect(draftDecline(draft)?.reason).toBe('notWritten');
        expect(draftHeld(draft)).toBeUndefined();
        expect(currentBoundaryStop()).not.toBeNull();
    });

    it('typed words stop the same way: kept with his words, no clip named', async () => {
        const { result } = setup(refusesWhileScopeIsPending());
        await act(async () => { await result.current.sink(parse(), undefined, { recordedAtUtc: '2026-12-10T05:00:00.000Z', typed: true }); });
        const [note] = await notes();
        expect(note.job.context).toMatchObject({ operation: 'text', textTranscript: WORDS });
        expect(currentBoundaryStop()).not.toBeNull();
    });
});

describe('(b) "आत्ता शेतात नाही · संपूर्ण शेतावर बोला": the same parse, under the whole farm, in one tap', () => {
    it('saves once on the whole farm with the note\'s once-key, shows the result, puts the note down, closes the stop', async () => {
        const save = refusesWhileScopeIsPending('LOG-9');
        const { result } = setup(save);
        const draft = parse();
        await act(async () => { await result.current.sink(draft, undefined, rec('clip-7')); });
        const held = draftHeld(draft)!;

        let ok = false;
        await act(async () => { ok = await currentBoundaryStop()!.saveOnWholeFarm(); });

        expect(ok).toBe(true);
        expect(save).toHaveBeenCalledTimes(2);
        const second = save.mock.calls[1];
        expect(second[2]).toMatchObject({
            autoSavedFromVoice: true, onceKey: held.onceKey,
            scope: { selectedCropIds: ['FARM_GLOBAL'], selectedPlotIds: [] },
        });
        expect(result.current.voiceResult?.logIds).toEqual(['LOG-9']);
        expect(await notes()).toHaveLength(0);
        expect(currentBoundaryStop()).toBeNull();
    });

    it('a save that writes nothing is reported as not done, and the stop stays (he can try again or draw the boundary)', async () => {
        const save = vi.fn<SaveFn>(async (_d, _p, options?: AutoSaveOptions) => { options?.onNotWritten?.(new BoundaryPendingError([PENDING_PLOT])); return null; });
        const { result } = setup(save);
        await act(async () => { await result.current.sink(parse(), undefined, rec('clip-7')); });
        let ok = true;
        await act(async () => { ok = await currentBoundaryStop()!.saveOnWholeFarm(); });
        expect(ok).toBe(false);
        expect(currentBoundaryStop()).not.toBeNull();
        expect(await notes()).toHaveLength(1);
    });
});

describe('"जतन करा" on the check screen for the same pending plot', () => {
    it('stops again with the same two ways on (it never fails silently), and keeps the one note (no second row)', async () => {
        const { result } = setup(refusesWhileScopeIsPending());
        const draft = parse();
        await act(async () => { await result.current.sink(draft, undefined, rec('clip-7')); });
        clearBoundaryStop();

        let saved: DailyLog[] | null = [];
        await act(async () => { saved = await result.current.saveChecked(draft, undefined, { scope: ON_PENDING, recording: rec('clip-7') }); });
        expect(saved).toBeNull();
        expect(currentBoundaryStop()?.plots).toEqual([PENDING_PLOT]);
        expect(await getDatabase().pendingAiJobs.count()).toBe(1);
    });
});
