// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-ai-s6 (D13, review fix M1) — saying (or typing) a HELD parse again. Over the real phone database, the real check
 * screen (`CheckSaveHost`), the real speak store and the real voice auto-save:
 *   - the new words are SAVED: the old held note leaves आवाज नोंदी (it would otherwise be saved a second time later);
 *   - the new words are HELD again: exactly ONE held note remains — the new one;
 *   - he goes back without saying anything: the old note stays (it is the only copy of what he said);
 *   - a say-again request replaced by another (never landed) can never make a later hold put the old note down.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';

vi.mock('../../../i18n/LanguageContext', async () => {
    const { t } = await import('../../../i18n/translations');
    const ctx = () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => t(k, 'mr') });
    return { useLanguage: ctx, useOptionalLanguage: ctx };
});

import { useVoiceAutoSave, type UseVoiceAutoSaveProps } from '../useVoiceAutoSave';
import type { AutoSaveOptions } from '../useLogCommands.types';
import type { AgriLogResponse, DailyLog, FarmerProfile, LogScope } from '../../../types';
import type { AppRouterContext } from '../../../core/navigation/routeContext';
import { CheckSaveHost } from '../../../core/navigation/checkSaveView';
import { getDatabase, resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { bindDraftSuggestion, draftHeld } from '../../../features/voice/draftFacts';
import { listWaitingVoiceNotes } from '../../../infrastructure/sync/waitingVoiceNotes';
import { landSpeak, requestSpeak, resetSpeakStoreForTests, speakState } from '../../../core/speak/speakStore';

const FARM = 'farm-1';
const WHOLE_FARM: LogScope = { selectedCropIds: ['FARM_GLOBAL'], selectedPlotIds: [], mode: 'single', applyPolicy: 'broadcast' };
const PROFILE = { activeOperatorId: 'me', operators: [{ id: 'me', name: 'मी', role: 'PRIMARY_OWNER' }], trust: {} } as unknown as FarmerProfile;
const parse = (words: string): AgriLogResponse => ({
    summary: '', cropActivities: [{ id: 'a1', title: 'फवारणी' }], irrigation: [], inputs: [], machinery: [],
    activityExpenses: [], missingSegments: [], questionsForUser: [], labour: [], fullTranscript: words,
} as unknown as AgriLogResponse);
const rec = (clipId: string) => ({ recordedAtUtc: `2026-12-06T05:00:0${clipId.length % 10}.000Z`, clipId });

type SaveFn = UseVoiceAutoSaveProps['handleAutoSave'];
const writesToPhone = (id: string) => vi.fn<SaveFn>(async (_d, _p, options?: AutoSaveOptions) => {
    const log = { id, date: '2026-12-06', meta: { farmId: FARM } } as unknown as DailyLog;
    await getDatabase().logs.put({ id, schemaVersion: 1, date: log.date, log, isDeleted: 0 });
    await options?.onWritten?.([log]);
    return [log];
});
const autoSave = () => renderHook((p: UseVoiceAutoSaveProps) => useVoiceAutoSave(p), {
    initialProps: {
        handleAutoSave: writesToPhone('LOG-NEW'), logIntent: null, setStatus: vi.fn(), linkClip: vi.fn(async () => null),
        archiveIdOf: async () => undefined, emitClosure: vi.fn(), farmId: FARM, logScope: WHOLE_FARM,
    } as UseVoiceAutoSaveProps,
});
const notes = () => listWaitingVoiceNotes({ farmId: FARM, oneFarm: true });

/** A held parse on the check screen, its note in आवाज नोंदी; then "पुन्हा सांगा" opens the mic for new words. */
async function heldThenSayAgain(hook: ReturnType<typeof autoSave>) {
    const old = bindDraftSuggestion(parse('पहिले शब्द'), 'manual_review');
    await act(async () => { await hook.result.current.sink(old, undefined, rec('clip-old')); });
    expect(draftHeld(old)).toBeDefined();
    const ctx = {
        draftLog: old, logScope: WHOLE_FARM, crops: [], farmerProfile: PROFILE, history: [] as DailyLog[], activeFarmId: FARM,
        setDraftLog: vi.fn(), setMode: vi.fn(), setLogScope: vi.fn(), saveCheckedDraft: vi.fn(),
    } as unknown as AppRouterContext;
    render(<CheckSaveHost ctx={ctx} />);
    // On a held (savable) parse the way to say it again is "बोलता येत नसेल तर इथे लिहा": the same understanding as speech.
    fireEvent.click(screen.getByTestId('check-type'));
    fireEvent.change(screen.getByTestId('typed-input'), { target: { value: 'नवे शब्द' } });
    fireEvent.click(screen.getByTestId('typed-send'));
    await waitFor(() => expect(speakState().request).not.toBeNull());
    return old;
}

beforeEach(async () => {
    resetSpeakStoreForTests();
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
});
afterEach(() => { cleanup(); resetSpeakStoreForTests(); });

describe('M1 — saying a held parse again never leaves a second copy', () => {
    it('the new words are SAVED (through the real auto-save): the old held note leaves आवाज नोंदी', async () => {
        const hook = autoSave();
        await heldThenSayAgain(hook);
        expect(await notes()).toHaveLength(1);
        // His new words, understood with no doubt, are saved at once by the auto-save; the request lands as saved.
        let took = false;
        await act(async () => { took = await hook.result.current.sink(bindDraftSuggestion(parse('नवे शब्द'), 'auto_confirm'), undefined, rec('clip-new')); });
        expect(took).toBe(true);
        act(() => { landSpeak({ kind: 'saved', logIds: ['LOG-NEW'] }); });
        await waitFor(async () => expect(await notes()).toHaveLength(0));
        expect(await getDatabase().logs.count()).toBe(1);
    });

    it('the new words are HELD too: exactly ONE held note remains, the new one', async () => {
        const hook = autoSave();
        await heldThenSayAgain(hook);
        const fresh = bindDraftSuggestion(parse('नवे शब्द'), 'save_as_draft');
        await act(async () => { await hook.result.current.sink(fresh, undefined, rec('clip-new')); });
        act(() => { landSpeak({ kind: 'handedOver' }); });
        await waitFor(async () => {
            const left = await notes();
            expect(left).toHaveLength(1);
            expect(left[0].job.context.idempotencyKey).toBe('clip-new');
            expect(left[0].jobId).toBe(draftHeld(fresh)!.jobId);
        });
    });

    it('he goes back without saying anything: the old note stays (the only copy of what he said)', async () => {
        const hook = autoSave();
        await heldThenSayAgain(hook);
        act(() => { landSpeak({ kind: 'cancelled' }); });
        const left = await notes();
        expect(left).toHaveLength(1);
        expect(left[0].job.context.idempotencyKey).toBe('clip-old');
    });

    it('a say-again replaced by another request (never landed): a later hold does not put the old note down', async () => {
        const hook = autoSave();
        await heldThenSayAgain(hook);
        requestSpeak({ purpose: 'addToDay', returnTo: { route: 'main', mainView: 'log' } }); // something else opened the mic
        await act(async () => { await hook.result.current.sink(bindDraftSuggestion(parse('दुसरं काम'), 'manual_review'), undefined, rec('clip-other')); });
        const keys = (await notes()).map(n => n.job.context.idempotencyKey).sort();
        expect(keys).toEqual(['clip-old', 'clip-other']);
    });
});
