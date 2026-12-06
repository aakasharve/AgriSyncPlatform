// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-ai-s6 (audit 29 Nov, finding D13) — the server's suggestion gates the voice auto-save. Over a real phone
 * database (fake-indexeddb), the real draft facts, the real held-note store and the real आवाज नोंदी reader:
 *   - `auto_confirm`, `review_flagged` (CTO ruling, fix round 1), no suggestion, or a word this phone does not know: saved
 *     at once, unconfirmed — exactly today;
 *   - `manual_review`, `save_as_draft` on done work: NOT saved; handed to "तपासा आणि जतन करा" (reason `doubtful`) and
 *     kept on the phone as an understood voice note (ONE note per recording, across mounts);
 *   - a "no work today" answer with `manual_review` (the server's zero-row answer): exactly as before this lane;
 *   - closing the app on that screen loses nothing: the note is still there on reopen, opens as the same parse, and saves;
 *   - "जतन करा" there saves it (never a dead end) with the note's own once-key, and puts the note down (never two logs).
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useVoiceAutoSave, type UseVoiceAutoSaveProps } from '../useVoiceAutoSave';
import type { AutoSaveOptions } from '../useLogCommands.types';
import type { AgriLogResponse, CropProfile, DailyLog, LogScope } from '../../../types';
import { getDatabase, resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { bindDraftSuggestion, draftDecline, draftHeld } from '../../../features/voice/draftFacts';
import { holdsForCheck } from '../../helpers/suggestedActionGate';
import { listWaitingVoiceNotes, onceKeyOfVoiceNote } from '../../../infrastructure/sync/waitingVoiceNotes';
import { voiceNoteDraft } from '../../../features/voiceDiary/waiting/voiceNoteDraft';
import type { UnreviewedAiResult } from '../../../infrastructure/sync/PendingAiResultsReader';
import { normalizeParsedLog } from '../../../infrastructure/ai/BackendAiClient.helpers';
import live from '../../../infrastructure/ai/__tests__/fixtures/liveAnswers.trimmed.json';

const FARM = 'farm-1';
const PLOT_A: LogScope = { selectedCropIds: ['crop-grapes'], selectedPlotIds: ['plot-a'], mode: 'single', applyPolicy: 'broadcast' };
const CROPS = [{ id: 'crop-grapes', name: 'Grapes', plots: [{ id: 'plot-a', name: 'Plot A' }] }] as unknown as CropProfile[];
const WORDS = 'आज बागेत फवारणी केली';
const parse = (): AgriLogResponse => ({
    summary: '', cropActivities: [{ id: 'a1', title: 'फवारणी' }], irrigation: [], inputs: [], machinery: [],
    activityExpenses: [], missingSegments: [], questionsForUser: [], labour: [], fullTranscript: WORDS,
} as unknown as AgriLogResponse);
const suggested = (word: unknown): AgriLogResponse => bindDraftSuggestion(parse(), word);
const rec = (clipId: string) => ({ recordedAtUtc: '2026-12-06T05:00:00.000Z', clipId });

type SaveFn = UseVoiceAutoSaveProps['handleAutoSave'];
/** Stands in for the real save: writes the record to the phone (as `confirmAndSave` does), then runs `onWritten`. */
const writesToPhone = (id: string) => vi.fn<SaveFn>(async (_d, _p, options?: AutoSaveOptions) => {
    const log = { id, date: '2026-12-06', meta: { farmId: FARM } } as unknown as DailyLog;
    await getDatabase().logs.put({ id, schemaVersion: 1, date: log.date, log, isDeleted: 0 });
    await options?.onWritten?.([log]);
    return [log];
});

const setup = (handleAutoSave: SaveFn, over: Partial<UseVoiceAutoSaveProps> = {}) => renderHook((p: UseVoiceAutoSaveProps) => useVoiceAutoSave(p), {
    initialProps: {
        handleAutoSave, logIntent: null, setStatus: vi.fn(), linkClip: vi.fn(async () => 'clip-1'), archiveIdOf: async () => undefined,
        emitClosure: vi.fn(), farmId: FARM, logScope: PLOT_A, ...over,
    } as UseVoiceAutoSaveProps,
});

const notes = () => listWaitingVoiceNotes({ farmId: FARM, oneFarm: true });

beforeEach(async () => {
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
});

describe('D13 — which words hold a parse (pure)', () => {
    it.each([['manual_review', true], ['save_as_draft', true], ['MANUAL_REVIEW ', true], ['review_flagged', false],
        ['auto_confirm', false], [undefined, false], ['', false], ['ask_clarification', false], ['bogus', false], [3, false]] as const)(
        '%s on done work -> holds: %s', (word, holds) => { expect(holdsForCheck(word, parse())).toBe(holds); });

    it('no done-work row, or a stated no-work / unrelated outcome: never held, whatever the word', () => {
        const noRows = { ...parse(), cropActivities: [], observations: [{ textRaw: 'पानांवर डाग' }] } as unknown as AgriLogResponse;
        expect(holdsForCheck('manual_review', noRows)).toBe(false);
        expect(holdsForCheck('save_as_draft', { ...parse(), dayOutcome: 'NO_WORK_PLANNED' })).toBe(false);
        expect(holdsForCheck('manual_review', { ...parse(), dayOutcome: 'IRRELEVANT_INPUT' })).toBe(false);
    });
});

describe('D13 — auto_confirm, review_flagged, absent or unknown: saved at once, exactly as today', () => {
    it.each([['auto_confirm'], ['review_flagged'], [undefined], ['ask_clarification'], ['something_new']] as const)('%s: saved once, unconfirmed, nothing held', async word => {
        const save = writesToPhone('LOG-1');
        const { result } = setup(save);
        const draft = suggested(word);
        let took = false;
        await act(async () => { took = await result.current.sink(draft, undefined, rec('clip-1')); });
        expect(took).toBe(true);
        expect(save).toHaveBeenCalledTimes(1);
        expect(save.mock.calls[0][2]).toMatchObject({ autoSavedFromVoice: true });
        expect(draftDecline(draft)).toBeUndefined();
        expect(await getDatabase().pendingAiJobs.count()).toBe(0);
        expect(result.current.voiceResult?.logIds).toEqual(['LOG-1']);
    });
});

describe('D13 — manual_review / save_as_draft: held for his check, kept on the phone', () => {
    it.each([['manual_review'], ['save_as_draft']] as const)('%s: no record written, reason "doubtful", an understood note in आवाज नोंदी', async word => {
        const save = writesToPhone('LOG-1');
        const { result } = setup(save);
        const draft = suggested(word);
        let took = true;
        await act(async () => { took = await result.current.sink(draft, undefined, rec('clip-9')); });
        expect(took).toBe(false);
        expect(save).not.toHaveBeenCalled();
        expect(await getDatabase().logs.count()).toBe(0);
        expect(await getDatabase().mutationQueue.count()).toBe(0);
        expect(result.current.voiceResult).toBeNull();
        expect(draftDecline(draft)).toEqual({ reason: 'doubtful', recording: rec('clip-9') });
        const waiting = await notes();
        expect(waiting).toHaveLength(1);
        expect(waiting[0].state).toBe('understood');
        expect(waiting[0].job.context).toMatchObject({ farmId: FARM, operation: 'voice', idempotencyKey: 'clip-9', scopePlotIds: ['plot-a'] });
        expect(waiting[0].job.result?.payload).toMatchObject({ suggestedAction: word, parsedLog: { fullTranscript: WORDS } });
        expect(draftHeld(draft)).toEqual({ jobId: waiting[0].jobId, onceKey: onceKeyOfVoiceNote(waiting[0].job) });
    });

    it('handed over twice, it is kept once', async () => {
        const { result } = setup(writesToPhone('LOG-1'));
        await act(async () => { await result.current.sink(suggested('manual_review'), undefined, rec('clip-9')); });
        await act(async () => { await result.current.sink(suggested('manual_review'), undefined, rec('clip-9')); });
        expect(await getDatabase().pendingAiJobs.count()).toBe(1);
    });

    it('the same recording handed over again after a restart (a NEW mount, two calls): still one row, the same once-key', async () => {
        const first = setup(writesToPhone('LOG-1'));
        const a = suggested('manual_review');
        await act(async () => { await first.result.current.sink(a, undefined, rec('clip-9')); });
        first.unmount();
        const second = setup(writesToPhone('LOG-1'));
        const b = suggested('save_as_draft');
        await act(async () => { await second.result.current.sink(b, undefined, rec('clip-9')); });
        expect(await getDatabase().pendingAiJobs.count()).toBe(1);
        expect(draftHeld(b)).toEqual(draftHeld(a));
        // A different recording is its own note.
        await act(async () => { await second.result.current.sink(suggested('manual_review'), undefined, rec('clip-10')); });
        expect(await getDatabase().pendingAiJobs.count()).toBe(2);
    });

    it('typed words held: kept with his words (they exist nowhere else), no clip named', async () => {
        const { result } = setup(writesToPhone('LOG-1'));
        await act(async () => { await result.current.sink(suggested('save_as_draft'), undefined, { recordedAtUtc: '2026-12-06T05:00:00.000Z', typed: true }); });
        const [note] = await notes();
        expect(note.job.context).toMatchObject({ operation: 'text', textTranscript: WORDS });
        expect(note.job.context.idempotencyKey).toBeUndefined();
    });

    it('a stated confidence is kept with the note as stated; none is kept when none was stated', async () => {
        const { result } = setup(writesToPhone('LOG-1'));
        await act(async () => { await result.current.sink(suggested('manual_review'), { source: 'ai', timestamp: 'T', confidenceScore: 0.42 }, rec('clip-a')); });
        await act(async () => { await result.current.sink(suggested('manual_review'), { source: 'ai', timestamp: 'T' }, rec('clip-b')); });
        const byClip = Object.fromEntries((await notes()).map(n => [n.job.context.idempotencyKey, n.job.result?.payload as Record<string, unknown>]));
        expect(byClip['clip-a'].confidence).toBe(0.42);
        expect('confidence' in byClip['clip-b']).toBe(false);
    });

    it('if the phone cannot keep it, it is still held (never saved by itself) and still on the check screen', async () => {
        const save = writesToPhone('LOG-1');
        const { result } = setup(save, { keepHeld: async () => { throw new Error('disk full'); } });
        const draft = suggested('manual_review');
        let took = true;
        await act(async () => { took = await result.current.sink(draft, undefined, rec('clip-9')); });
        expect(took).toBe(false);
        expect(save).not.toHaveBeenCalled();
        expect(draftDecline(draft)?.reason).toBe('doubtful');
        expect(draftHeld(draft)).toBeUndefined();
    });
});

describe('D13 — "जतन करा" always saves; nothing is lost when he closes the app', () => {
    it('"जतन करा" on the check screen saves it once, with the note\'s once-key, and the note leaves आवाज नोंदी', async () => {
        const save = writesToPhone('LOG-1');
        const { result } = setup(save);
        const draft = suggested('manual_review');
        await act(async () => { await result.current.sink(draft, undefined, rec('clip-9')); });
        const held = draftHeld(draft)!;
        let written: DailyLog[] | null = null;
        await act(async () => { written = await result.current.saveChecked(draft, undefined, { scope: PLOT_A, recording: rec('clip-9') }); });
        expect(written).toHaveLength(1);
        expect(save).toHaveBeenCalledTimes(1);
        expect(save.mock.calls[0][2]).toMatchObject({ autoSavedFromVoice: true, scope: PLOT_A, onceKey: held.onceKey });
        expect(result.current.voiceResult?.logIds).toEqual(['LOG-1']);
        expect(await notes()).toHaveLength(0);
        // The same recording handed over again: the saved record stands, no second copy.
        let again = false;
        await act(async () => { again = await result.current.sink(suggested('manual_review'), undefined, rec('clip-9')); });
        expect(again).toBe(true);
        expect(save).toHaveBeenCalledTimes(1);
    });

    it('closed on the check screen: on reopen the note is still there, opens as the same parse, and saves with the same once-key', async () => {
        const save = writesToPhone('LOG-1');
        const first = setup(save);
        const draft = suggested('save_as_draft');
        await act(async () => { await first.result.current.sink(draft, undefined, rec('clip-9')); });
        const heldKey = draftHeld(draft)!.onceKey;
        first.unmount(); // he closes the app: the parse on screen is gone with it

        const [note] = await notes();
        expect(note.state).toBe('understood');
        const reopened = voiceNoteDraft(note.job as UnreviewedAiResult, CROPS)!;
        expect(reopened.draft.fullTranscript).toBe(WORDS);
        expect(reopened.draft.cropActivities).toHaveLength(1);
        expect('dayOutcome' in reopened.draft).toBe(false);
        expect(reopened.recording).toEqual({ recordedAtUtc: '2026-12-06T05:00:00.000Z', clipId: 'clip-9' });
        expect(reopened.scope).toEqual(PLOT_A);
        expect(onceKeyOfVoiceNote(note.job)).toBe(heldKey);

        // Saved from आवाज नोंदी (the page passes the note's own once-key): one save, through the same voice save.
        const again = setup(save);
        let written: DailyLog[] | null = null;
        await act(async () => {
            written = await again.result.current.saveChecked(reopened.draft, reopened.provenance, {
                scope: reopened.scope!, recording: reopened.recording, stayOnScreen: true, onceKey: onceKeyOfVoiceNote(note.job),
            });
        });
        expect(written).toHaveLength(1);
        expect(save.mock.calls[0][2]).toMatchObject({ onceKey: heldKey });
        expect(await getDatabase().logs.count()).toBe(1);
    });
});

describe('D13 — a normal "no work today" answer with manual_review is handled exactly as before this lane', () => {
    const liveParse = (name: string): AgriLogResponse => {
        const found = live.find(a => a.name === name);
        if (!found) throw new Error(`no live answer ${name}`);
        return normalizeParsedLog(structuredClone(found.parsedLog) as unknown as Record<string, unknown>);
    };

    it('real "check tomorrow" answer (NO_WORK_PLANNED, a plan, zero done-work rows) + manual_review: saved at once, nothing held', async () => {
        const save = writesToPhone('LOG-1');
        const { result } = setup(save);
        const draft = bindDraftSuggestion(liveParse('O12_check_tomorrow'), 'manual_review');
        expect(draft.dayOutcome).toBe('NO_WORK_PLANNED');
        let took = false;
        await act(async () => { took = await result.current.sink(draft, undefined, rec('clip-o12')); });
        expect(took).toBe(true);
        expect(save).toHaveBeenCalledTimes(1);
        expect(draftDecline(draft)).toBeUndefined();
        expect(await getDatabase().pendingAiJobs.count()).toBe(0);
    });

    it('real "only went" answer (IRRELEVANT_INPUT, zero rows) + manual_review: the existing "unclear" case, as before (not "doubtful", nothing held)', async () => {
        const save = writesToPhone('LOG-1');
        const { result } = setup(save);
        const draft = bindDraftSuggestion(liveParse('O14_only_went'), 'manual_review');
        let took = true;
        await act(async () => { took = await result.current.sink(draft, undefined, rec('clip-o14')); });
        expect(took).toBe(false);
        expect(save).not.toHaveBeenCalled();
        expect(draftDecline(draft)?.reason).toBe('unclear');
        expect(await getDatabase().pendingAiJobs.count()).toBe(0);
    });

    it('only an observation (zero done-work rows) + manual_review: saved at once, as before', async () => {
        const save = writesToPhone('LOG-1');
        const { result } = setup(save);
        const draft = bindDraftSuggestion({ ...parse(), cropActivities: [], observations: [{ id: 'o1', textRaw: 'पानांवर डाग दिसले' }] } as unknown as AgriLogResponse, 'manual_review');
        let took = false;
        await act(async () => { took = await result.current.sink(draft, undefined, rec('clip-obs')); });
        expect(took).toBe(true);
        expect(save).toHaveBeenCalledTimes(1);
        expect(await getDatabase().pendingAiJobs.count()).toBe(0);
    });
});
