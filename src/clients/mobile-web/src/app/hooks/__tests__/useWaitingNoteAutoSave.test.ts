// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W3.2, founder D-240 = B) — an understood offline note saves by itself once the net is back, with the
 * online checks. Over a real phone database (fake-indexeddb), the real waiting-note store and the REAL `useVoiceAutoSave().saveChecked`;
 * `handleAutoSave` stands in with the same once-key rule as the real one — build, look for the once-key's logs, then write — with a pause
 * between the look and the write, so two saves of one note at once WOULD write twice if nothing stopped them.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useVoiceAutoSave, type UseVoiceAutoSaveProps } from '../useVoiceAutoSave';
import { autoSaveUnderstoodNotes, useWaitingNoteAutoSave, type AutoSaveOutcome, type WaitingNoteAutoSaveDeps } from '../useWaitingNoteAutoSave';
import type { AutoSaveOptions } from '../useLogCommands.types';
import { asAutoSaved } from '../../helpers/autoSavedVoiceLog';
import type { AgriLogResponse, CropProfile, DailyLog } from '../../../types';
import { getDatabase, resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { ACCESS_SCOPES_META_KEY } from '../../../infrastructure/storage/accessScopeStore';
import { listWaitingVoiceNotes, onceKeyOfVoiceNote, VOICE_NOTES_CHANGED } from '../../../infrastructure/sync/waitingVoiceNotes';
import { keepHeldVoiceNote } from '../../../infrastructure/sync/heldVoiceNote';
import { voiceNoteDraft } from '../../../features/voiceDiary/waiting/voiceNoteDraft';
import type { UnreviewedAiResult } from '../../../infrastructure/sync/PendingAiResultsReader';
import { BoundaryPendingError, pendingPlotsInScope } from '../../../features/plots/boundaryPending';
import { clearBoundaryStop, currentBoundaryStop } from '../../../features/plots/boundaryStop';
import { takeOutClosedKinds } from '../../../features/workKinds/closedKinds';

const FARM = '66666666-6666-4666-8666-666666666666';
const CROP = 'crop-grapes';
const TODAY = '2026-12-31';
const SPOKE = '2026-12-31T04:45:00.000Z';
const MEASURED = {
    boundary: [{ lat: 19, lng: 73 }, { lat: 19, lng: 73.001 }, { lat: 19.001, lng: 73.001 }],
    center: { lat: 19.0003, lng: 73.0007 }, calculatedAreaAcres: 1, drawnAt: '2026-08-01T00:00:00Z', source: 'gps_walk' as const,
};
const crops = [{
    id: CROP, name: 'द्राक्ष', plots: [{ id: 'plot-a', name: 'द्राक्ष प्लॉट १', geoData: MEASURED }, { id: 'plot-b', name: 'द्राक्ष प्लॉट २' }],
}] as unknown as CropProfile[];

const parse = (over: Partial<AgriLogResponse> = {}): AgriLogResponse => ({
    summary: '', dayOutcome: 'WORK_RECORDED', cropActivities: [{ id: 'a1', title: 'छाटणी', sourceText: 'छाटणी केली' }], irrigation: [], inputs: [],
    machinery: [], activityExpenses: [], observations: [], plannedTasks: [], missingSegments: [], questionsForUser: [], labour: [],
    fullTranscript: 'आज छाटणी केली', ...over,
} as unknown as AgriLogResponse);

/** An offline recording the queue kept and the server has since understood (the queue names the sender and the request). */
const seedQueued = async (over: { farmId?: string; plotIds?: string[]; dateKey?: string; parsed?: Partial<AgriLogResponse>; suggestedAction?: string } = {}) => {
    const at = '2026-12-31T05:30:00.000Z';
    const id = await getDatabase().pendingAiJobs.add({
        operationType: 'voice_parse', status: 'completed', createdAt: '2026-12-31T04:45:30.000Z', updatedAt: at, retryCount: 1,
        context: {
            farmId: over.farmId ?? FARM, userId: 'mukadam-user', operation: 'voice', idempotencyKey: `clip-${Math.random()}`, requestPayloadHash: 'hash-1',
            recordedAtUtc: SPOKE, scopeCropIds: [CROP], scopePlotIds: over.plotIds ?? ['plot-a'], ...(over.dateKey && { dateKey: over.dateKey }),
        },
        result: { operationType: 'voice_parse', receivedAtUtc: at, payload: { parsedLog: parse(over.parsed), ...(over.suggestedAction && { suggestedAction: over.suggestedAction }) } },
    });
    return Number(id);
};

const limitTo = async (kinds: string[]) => {
    await getDatabase().appMeta.put({
        key: ACCESS_SCOPES_META_KEY,
        value: { receivedAtUtc: 'x', scopes: [{ farmId: FARM, ownRecordsOnly: true, seeMoney: false, seeWages: false, seeAttendance: false, seeTests: false, seeCompliance: false, seeFarmOverview: false, workKinds: kinds }] },
        updatedAt: 'x',
    });
};

/** Every record the stand-in wrote (one array per write). */
let writes: DailyLog[][];
type SaveFn = UseVoiceAutoSaveProps['handleAutoSave'];
const onceKeySave = (): SaveFn => {
    const byKey = new Map<string, DailyLog[]>();
    return vi.fn<SaveFn>(async (draft, _p, options: AutoSaveOptions = {}) => {
        const scope = options.scope!;
        const pending = pendingPlotsInScope(scope, crops);
        if (pending.length > 0) { options.onNotWritten?.(new BoundaryPendingError(pending)); return null; }
        const key = options.onceKey ?? `once-${Math.random()}`;
        const built = scope.selectedPlotIds.map((plotId, i) => ({
            id: `${key}#${i}`, date: TODAY, meta: { farmId: FARM, createdAtISO: SPOKE, createdByOperatorId: 'mukadam' },
            context: { selection: [{ cropId: CROP, selectedPlotIds: [plotId] }] },
            cropActivities: [...(draft.cropActivities ?? [])], irrigation: [...(draft.irrigation ?? [])], labour: [], inputs: [], machinery: [],
            activityExpenses: [], observations: [], plannedTasks: [],
        }) as unknown as DailyLog);
        const logs = asAutoSaved(built, options);
        const already = byKey.get(key); // the once-key's look...
        if (already) { await options.onWritten?.(already); return already; }
        await new Promise(resolve => setTimeout(resolve, 10)); // ...and the write comes later
        try { await takeOutClosedKinds(logs); } catch (error) { options.onNotWritten?.(error); return null; }
        byKey.set(key, logs);
        writes.push(logs);
        await options.onWritten?.(logs);
        return logs;
    });
};

const voiceSave = () => renderHook((p: UseVoiceAutoSaveProps) => useVoiceAutoSave(p), {
    initialProps: {
        handleAutoSave: onceKeySave(), logIntent: null, setStatus: vi.fn(), linkClip: vi.fn(async () => null), archiveIdOf: async () => undefined,
        emitClosure: vi.fn(), farmId: FARM,
    } as UseVoiceAutoSaveProps,
}).result;

let outcomes: AutoSaveOutcome[];
const depsWith = (saveChecked: WaitingNoteAutoSaveDeps['saveChecked'], over: Partial<WaitingNoteAutoSaveDeps> = {}): WaitingNoteAutoSaveDeps => ({
    farmId: FARM, oneFarm: false, crops, saveChecked, isFirstRecord: async () => false, todayKey: () => TODAY, onOutcome: o => outcomes.push(o), ...over,
});
const notes = () => listWaitingVoiceNotes({ farmId: FARM, oneFarm: false });

beforeEach(async () => {
    writes = [];
    outcomes = [];
    clearBoundaryStop();
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
});

describe('an understood offline note saves by itself', () => {
    it('understood note with one plot saves once with savedByItself', async () => {
        const jobId = await seedQueued();
        const save = voiceSave();
        await act(async () => { await autoSaveUnderstoodNotes(depsWith(save.current.saveChecked)); });

        expect(writes).toHaveLength(1);
        expect(writes[0]).toHaveLength(1);
        expect(writes[0][0].savedByItself).toEqual({ spokenAtUtc: SPOKE });
        expect(writes[0][0].autoSavedFromVoice).toBe(true); // still an unconfirmed capture: he looks once and confirms
        expect(outcomes).toEqual([expect.objectContaining({ kind: 'saved', jobId, logIds: [writes[0][0].id], spokenAtUtc: SPOKE })]);
        expect(await notes()).toHaveLength(0); // put down: it left आवाज नोंदी

        await act(async () => { await autoSaveUnderstoodNotes(depsWith(save.current.saveChecked)); });
        expect(writes).toHaveLength(1);
        expect(outcomes).toHaveLength(1);
    });

    it('two triggers in one tick write one record (the net back twice, the note list changing)', async () => {
        await seedQueued();
        const save = voiceSave();
        renderHook(() => useWaitingNoteAutoSave(depsWith(save.current.saveChecked)));
        act(() => {
            window.dispatchEvent(new Event('online'));
            window.dispatchEvent(new Event(VOICE_NOTES_CHANGED));
            window.dispatchEvent(new Event('online'));
        });
        await waitFor(() => expect(outcomes).toHaveLength(1));
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 60)); });
        expect(writes).toHaveLength(1);
        expect(outcomes).toHaveLength(1);
    });

    it('the net back while he taps "जतन करा" in आवाज नोंदी writes one record', async () => {
        await seedQueued();
        const save = voiceSave();
        const [note] = await notes();
        const d = voiceNoteDraft(note.job as UnreviewedAiResult, crops)!;
        const onceKey = onceKeyOfVoiceNote(note.job);
        let tapped: DailyLog[] | null = null;
        await act(async () => {
            const byItself = autoSaveUnderstoodNotes(depsWith(save.current.saveChecked));
            const tap = save.current.saveChecked(d.draft, d.provenance, { scope: d.scope!, dateKey: d.dayKey, recording: d.recording, stayOnScreen: true, onceKey });
            [, tapped] = await Promise.all([byItself, tap]);
        });
        expect(writes).toHaveLength(1);
        expect(tapped).toEqual(writes[0]);
    });
});

describe('a note that stays in आवाज नोंदी for his tap', () => {
    it('other farm open: not saved', async () => {
        await seedQueued({ farmId: 'farm-other' });
        const save = voiceSave();
        await act(async () => { await autoSaveUnderstoodNotes(depsWith(save.current.saveChecked)); });
        expect(writes).toHaveLength(0);
        expect(outcomes).toHaveLength(0);
    });

    it('future day: not saved', async () => {
        await seedQueued({ dateKey: '2027-01-02' });
        const save = voiceSave();
        await act(async () => { await autoSaveUnderstoodNotes(depsWith(save.current.saveChecked)); });
        expect(writes).toHaveLength(0);
        expect(await notes()).toHaveLength(1);
    });

    it('first record waits (and saves by itself once it is no longer the first)', async () => {
        await seedQueued();
        const save = voiceSave();
        await act(async () => { await autoSaveUnderstoodNotes(depsWith(save.current.saveChecked, { isFirstRecord: async () => true })); });
        expect(writes).toHaveLength(0);
        expect(await notes()).toHaveLength(1);

        await act(async () => { await autoSaveUnderstoodNotes(depsWith(save.current.saveChecked)); });
        expect(writes).toHaveLength(1);
    });

    it('moved plot waits', async () => {
        await seedQueued({ parsed: { suggestedContext: { cropId: CROP, plotId: 'plot-b' } } as Partial<AgriLogResponse> });
        const save = voiceSave();
        await act(async () => { await autoSaveUnderstoodNotes(depsWith(save.current.saveChecked)); });
        expect(writes).toHaveLength(0);
        expect(await notes()).toHaveLength(1);
    });

    it('a note the server asked to be checked first, or one held on the check screen, waits', async () => {
        await seedQueued({ suggestedAction: 'manual_review' });
        await keepHeldVoiceNote({ draft: parse(), recording: { recordedAtUtc: SPOKE, clipId: 'clip-held' }, farmId: FARM, scope: { selectedCropIds: [CROP], selectedPlotIds: ['plot-a'], mode: 'single', applyPolicy: 'broadcast' } });
        const save = voiceSave();
        await act(async () => { await autoSaveUnderstoodNotes(depsWith(save.current.saveChecked)); });
        expect(writes).toHaveLength(0);
        expect(await notes()).toHaveLength(2);
    });
});

describe('refused: the note stays, with its reason, and is never tried again', () => {
    it('kinds closed since recording: refused notice, note kept', async () => {
        await limitTo(['irrigation']);
        const jobId = await seedQueued();
        const save = voiceSave();
        await act(async () => { await autoSaveUnderstoodNotes(depsWith(save.current.saveChecked)); });
        expect(writes).toHaveLength(0);
        expect(outcomes).toEqual([expect.objectContaining({ kind: 'refused', reason: 'kindsClosed', kinds: ['cropActivities'], jobId, spokenAtUtc: SPOKE })]);
        expect((await notes()).map(n => n.state)).toEqual(['understood']);

        // The net back again, the app reopened: not tried again, no second notice.
        const reopened = voiceSave();
        await act(async () => { await autoSaveUnderstoodNotes(depsWith(reopened.current.saveChecked)); });
        expect(outcomes).toHaveLength(1);
    });

    it('boundary pending: refused with plots — one note kept, no stop sheet, nothing written', async () => {
        const jobId = await seedQueued({ plotIds: ['plot-b'] });
        const save = voiceSave();
        await act(async () => { await autoSaveUnderstoodNotes(depsWith(save.current.saveChecked)); });
        expect(writes).toHaveLength(0);
        expect(outcomes).toEqual([expect.objectContaining({
            kind: 'refused', reason: 'boundary', jobId, plots: [{ cropId: CROP, plotId: 'plot-b', plotName: 'द्राक्ष प्लॉट २' }],
        })]);
        expect(currentBoundaryStop()).toBeNull();
        const kept = await notes();
        expect(kept.map(n => [n.jobId, n.state])).toEqual([[jobId, 'understood']]); // the same note, never a second

        await act(async () => { await autoSaveUnderstoodNotes(depsWith(save.current.saveChecked)); });
        expect(outcomes).toHaveLength(1);
        expect(await notes()).toHaveLength(1);
    });

    it('partial close saves the rest and names the part left out', async () => {
        await limitTo(['irrigation']);
        await seedQueued({ parsed: { irrigation: [{ id: 'i1', method: 'Drip', durationHours: 2, sourceText: 'दोन तास पाणी' }] } as Partial<AgriLogResponse> });
        const save = voiceSave();
        await act(async () => { await autoSaveUnderstoodNotes(depsWith(save.current.saveChecked)); });
        expect(writes).toHaveLength(1);
        expect(writes[0][0].cropActivities).toEqual([]);
        expect(writes[0][0].irrigation).toHaveLength(1);
        expect(writes[0][0].irrigation[0].durationHours).toBe(2); // the quantity he said, unchanged (P7)
        expect(outcomes).toEqual([expect.objectContaining({ kind: 'saved', kindsNotSaved: ['cropActivities'] })]);
    });
});
