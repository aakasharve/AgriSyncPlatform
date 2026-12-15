// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (B9) - the "तुम्ही “माती लावणे” म्हणताय का?" card. The sorting could not place a
 * farm job ("नाती लावणे", heard for "माती लावणे"), so the server sent it back as an unclear item of kind `farmOperation`, with the one
 * near job (`suggestedRephrase`) and the removed work row (`row`) (A2, `FarmOperationGuard`). The saved screen asks him, while it is
 * open (founder gate G2), and "हो" restores the row with only the title changed, as a new record version (P3). What goes on the wire
 * stays the strict `{id, rawText, reason}` of each unclear part: `kind`, `suggestedRephrase` and `row` never leave the phone.
 *
 * The REAL container over a real Dexie (fake-indexeddb), as `VoiceResultContainer.voiceFlowV2.test.tsx`, plus the pure rules.
 */
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';

const { flags } = vi.hoisted(() => ({ flags: { voiceFlowV2: true as boolean | undefined } }));
vi.mock('../../../../../app/featureFlags', async (orig) => {
    const real = await orig<typeof import('../../../../../app/featureFlags')>();
    return { ...real, FEATURE_FLAGS: new Proxy(real.FEATURE_FLAGS, { get: (t, k) => (k in flags ? flags[k as keyof typeof flags] : t[k as keyof typeof t]) }) };
});
vi.mock('../../../../../infrastructure/sync/BackgroundSyncWorker', () => ({
    backgroundSyncWorker: { triggerNow: vi.fn(async () => undefined), start: vi.fn(), stop: vi.fn() },
}));
vi.mock('../../../../../app/providers/DataSourceProvider', () => ({
    useDataSource: () => ({ dataSource: { logs: {} }, auditPort: { append: vi.fn(async () => undefined) } }),
}));
vi.mock('../../../../../i18n/LanguageContext', async () => {
    const { t } = await import('../../../../../i18n/translations');
    const ctx = () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => t(k, 'mr') });
    return { useLanguage: ctx, useOptionalLanguage: ctx };
});
vi.mock('../../../../../core/domain/services/DateKeyService', async (orig) => {
    const actual = await orig<typeof import('../../../../../core/domain/services/DateKeyService')>();
    return { ...actual, getDateKey: (t?: Date | string) => (t === undefined ? '2026-10-26' : actual.getDateKey(t)) };
});

import { getDatabase, resetDatabase } from '../../../../../infrastructure/storage/DexieDatabase';
import { clearAuthSession, setAuthSession } from '../../../../../infrastructure/storage/AuthTokenStore';
import { __resetBackStackForTests } from '../../../../../core/navigation/backStack';
import { useVoiceAutoSave, type UseVoiceAutoSaveProps } from '../../../../../app/hooks/useVoiceAutoSave';
import type { AutoSaveOptions } from '../../../../../app/hooks/useLogCommands.types';
import { LogVerificationStatus, type AgriLogResponse, type DailyLog, type FarmerProfile } from '../../../../../types';
import { setRateConfirmSaver, type RateConfirmSaver } from '../../../../finance/estimates/rateConfirmSaver';
import { buildLogContent } from '../../../services/logContentPayload';
import { unclearSegmentsFrom } from '../../../../../domain/logs/unclearSegments';
import { SUGGESTION_ACCEPTED_REASON } from '../../correction/correctionCapabilities';
import { acceptSuggestedOperation, operationSuggestionsFrom } from '../../voiceResult/operationSuggestion';
import { VoiceResultContainer, type VoiceResultContainerProps } from '../../voiceResult/VoiceResultContainer';
import { forgetPlayedReveals } from '../../voiceResult/RingStage';
import { resetDetailBackForTests } from '../detailBack';
import { INACTIVITY_TIMEOUT_MS, MOVE_NOTE_MS } from '../../../../voice/voiceTimeouts';

const ME = 'a1a1a1a1-0000-4000-8000-000000000001';
const NOW = 'c3c3c3c3-0000-4000-8000-000000000003';
const DATE = '2026-10-26';
const HEARD = '5 जणांनी नाती लावून घेतली';
const OTHER_UNCLEAR = 'प्रत्येक ओळीला 10 पाट्यात';

/** The row the server took out of `cropActivities`, whole: its id, its place mark, his words (A2 `Removed_row_travels_whole_on_the_unclear_item`). */
const ROW = {
    id: 'ca_1', title: 'नाती लावणे', status: 'completed', sourceText: HEARD, targetPlotName: 'प्लॉट १',
    workTypes: ['planting'], systemInterpretation: 'planting seedlings',
};
/** Merge-gate ruling (B9 item 6): after "हो" the row keeps his words, place and numbers, but not the job codes or the reading the
 *  model made of the MISHEARD job - he never confirmed those (P4). */
const RESTORED = { id: 'ca_1', title: 'माती लावणे', status: 'completed', sourceText: HEARD, targetPlotName: 'प्लॉट १' };

/** What the server sends: the farm-job question, beside a labour-total question and a plain unclear part (A1a, A1a-fix-2). */
const PARSED_UNCLEAR = [
    { id: 'unclear_op_1', rawText: HEARD, reason: 'unknown_vocabulary', kind: 'farmOperation', suggestedRephrase: 'माती लावणे', row: ROW },
    { id: 'unclear_labour_total_1', rawText: '15 जण होती', reason: 'conflicting_markers', kind: 'labourTotal' },
    { id: 'unclear_1', rawText: OTHER_UNCLEAR, reason: 'unknown', reasonSaid: 'ambiguous_quantity_or_unit' },
];

/** The record as the auto-save wrote it: only `{id, rawText, reason}` of each unclear part (`unclearSegmentsFrom`). */
const savedRecord = (over: Record<string, unknown> = {}): DailyLog => ({
    id: NOW, date: DATE, dayOutcome: 'WORK_RECORDED',
    fullTranscript: `15 जण होती. त्यातल्या ${HEARD}. 10 जणांनी सरी काढून घेतल्या.`,
    context: { selection: [{ cropId: 'c1', cropName: 'द्राक्ष', selectedPlotIds: ['plot-1'], selectedPlotNames: ['प्लॉट १'] }] },
    cropActivities: [{ id: 'ca_2', title: 'सरी काढणे', status: 'completed', sourceText: '10 जणांनी सरी काढून घेतल्या' }],
    labour: [{
        id: 'lab_1', labourAssignmentId: 'la-1', type: 'HIRED', count: 15, linkedActivityId: 'ca_1', sourceText: '15 जण होती',
        parts: [
            { id: 'part_1', count: 5, sourceText: `त्यातल्या ${HEARD}` },
            { id: 'part_2', count: 10, activity: 'सरी काढणे', sourceText: '10 जणांनी सरी काढून घेतल्या' },
        ],
    }],
    irrigation: [], inputs: [], machinery: [],
    unclearSegments: [
        { id: 'unclear_op_1', rawText: HEARD, reason: 'unknown_vocabulary' },
        { id: 'unclear_labour_total_1', rawText: '15 जण होती', reason: 'conflicting_markers' },
        { id: 'unclear_1', rawText: OTHER_UNCLEAR, reason: 'unknown' },
    ],
    verification: { status: LogVerificationStatus.DRAFT, required: true },
    meta: { createdAtISO: '2026-10-26T10:00:00.000Z', createdByOperatorId: ME },
    ...over,
}) as unknown as DailyLog;

const PROFILE = { name: 'सुनील', activeOperatorId: ME, operators: [] } as unknown as FarmerProfile;

const props = (over: Partial<VoiceResultContainerProps> = {}, unclear: unknown[] = PARSED_UNCLEAR): VoiceResultContainerProps => ({
    result: {
        logIds: [NOW], clipId: null, key: 'clip-now|T',
        unclear: unclear.map(u => (u as { rawText: string }).rawText),
        suggestions: operationSuggestionsFrom(unclear),
    },
    history: [savedRecord()],
    farmerProfile: PROFILE,
    operatorNameById: new Map(),
    farmId: 'farm-1',
    farmRole: 'PrimaryOwner',
    placeLabel: 'द्राक्ष · प्लॉट १',
    syncQueuedById: new Map([[NOW, true]]),
    onEdit: vi.fn(),
    onBack: vi.fn(),
    onAddAnother: vi.fn(),
    onTellMore: vi.fn(),
    onAutoClose: vi.fn(),
    ...over,
});
const mount = (p: VoiceResultContainerProps) => render(<VoiceResultContainer {...p} />);

/** The app router's ONE edit path, as a test double: writes what it is given over the record. */
const fakeSaver = () => ({
    updateLog: vi.fn<RateConfirmSaver['updateLog']>(async (_id, updates) => ({ success: true, log: { ...savedRecord(), ...updates } })),
    setHistory: vi.fn<RateConfirmSaver['setHistory']>(),
    profile: PROFILE,
});

const card = () => screen.getByTestId('vr2-op-ask-unclear_op_1');

beforeEach(async () => {
    flags.voiceFlowV2 = true;
    __resetBackStackForTests();
    resetDetailBackForTests();
    forgetPlayedReveals();
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
    setAuthSession({ userId: ME, accessToken: 't', expiresAtUtc: new Date(Date.now() + 3_600_000).toISOString() });
});
afterEach(() => { cleanup(); clearAuthSession(); setRateConfirmSaver(null); vi.useRealTimers(); });

describe('R14 B9 - the rules (pure)', () => {
    it('keeps only the farm-job questions, with his words, the one near job and the removed row', () => {
        expect(operationSuggestionsFrom(PARSED_UNCLEAR)).toEqual([{ segmentId: 'unclear_op_1', heard: HEARD, suggested: 'माती लावणे', row: ROW }]);
        expect(operationSuggestionsFrom(undefined)).toEqual([]);
        expect(operationSuggestionsFrom([null, 'x', { kind: 'farmOperation' }, { id: 'u', kind: 'farmOperation', rawText: '  ' }])).toEqual([]);
        // Merge-gate rules 1 and 2: the record keeps each part as {id, rawText, reason} only; "unknown" stays "unknown", reasonSaid is not kept.
        expect(unclearSegmentsFrom(PARSED_UNCLEAR)).toEqual(savedRecord().unclearSegments);
    });

    it('हो restores the whole row with only the title changed and removes the unclear part', () => {
        const log = savedRecord();
        const [s] = operationSuggestionsFrom(PARSED_UNCLEAR);
        const updates = acceptSuggestedOperation(log, s);
        expect(updates.cropActivities).toEqual([...(log.cropActivities ?? []), RESTORED]);
        expect(updates.unclearSegments).toEqual([
            { id: 'unclear_labour_total_1', rawText: '15 जण होती', reason: 'conflicting_markers' },
            { id: 'unclear_1', rawText: OTHER_UNCLEAR, reason: 'unknown' },
        ]);
        // Merge-gate rule 1: what goes on the wire is the strict contract (the document is built, not withheld), each unclear part only
        // {id, rawText, reason}: no kind, no suggestedRephrase, no row, no reasonSaid.
        const content = buildLogContent({ ...log, ...updates }, { evenIfEmpty: true });
        expect(content).toBeDefined();
        for (const part of content?.unclearSegments ?? []) expect(Object.keys(part).sort()).toEqual(['id', 'rawText', 'reason']);
        expect(content?.cropActivities).toContainEqual(RESTORED);
    });

    it('हो fills the matching labour part\'s work', () => {
        const log = savedRecord();
        const [s] = operationSuggestionsFrom(PARSED_UNCLEAR);
        const parts = acceptSuggestedOperation(log, s).labour?.[0]?.parts;
        expect(parts).toEqual([
            { id: 'part_1', count: 5, activity: 'माती लावणे', sourceText: `त्यातल्या ${HEARD}` },
            { id: 'part_2', count: 10, activity: 'सरी काढणे', sourceText: '10 जणांनी सरी काढून घेतल्या' },
        ]);
        // The headcount is never touched (P7).
        expect(acceptSuggestedOperation(log, s).labour?.[0]?.count).toBe(15);
    });

    it('a linkedActivityId naming the row resolves after हो', () => {
        const log = savedRecord();
        expect(log.cropActivities?.some(a => a.id === log.labour?.[0]?.linkedActivityId)).toBe(false);
        const [s] = operationSuggestionsFrom(PARSED_UNCLEAR);
        const after = { ...log, ...acceptSuggestedOperation(log, s) };
        const linked = after.cropActivities?.find(a => a.id === after.labour?.[0]?.linkedActivityId);
        expect(linked?.title).toBe('माती लावणे');
    });

    it('the saved result carries the farm-job questions (and only them) beside his unclear words', async () => {
        const logs = [{ id: NOW, fullTranscript: 'x' } as unknown as DailyLog];
        const handleAutoSave = vi.fn(async (_d: AgriLogResponse, _p: unknown, o?: AutoSaveOptions) => { await o?.onWritten?.(logs); return logs; });
        const { result } = renderHook(() => useVoiceAutoSave({ handleAutoSave, logIntent: null, setStatus: vi.fn(), linkClip: vi.fn(async () => null) } as unknown as UseVoiceAutoSaveProps));
        const draft = {
            summary: '', dayOutcome: 'WORK_RECORDED', cropActivities: [{ id: 'ca_2', title: 'सरी काढणे' }], irrigation: [], inputs: [], machinery: [],
            activityExpenses: [], missingSegments: [], questionsForUser: [], labour: [], fullTranscript: 'x', unclearSegments: PARSED_UNCLEAR,
        } as unknown as AgriLogResponse;
        await act(async () => { await result.current.sink(draft, undefined, { recordedAtUtc: '2026-10-26T05:00:00.000Z', clipId: 'clip-1' }); });
        expect(result.current.voiceResult?.unclear).toEqual([HEARD, '15 जण होती', OTHER_UNCLEAR]);
        expect(result.current.voiceResult?.suggestions).toEqual([{ segmentId: 'unclear_op_1', heard: HEARD, suggested: 'माती लावणे', row: ROW }]);
    });
});

describe('R14 B9 - the card on the saved screen (real container)', () => {
    it('shows the approved question and three buttons', () => {
        mount(props());
        const c = within(card());
        expect(c.getByTestId('vr2-op-title').textContent).toBe('तुम्ही “माती लावणे” म्हणताय का?');
        expect(c.getByTestId('vr2-op-heard').textContent).toBe(`“${HEARD}”`);
        expect(c.getByTestId('vr2-op-yes').textContent).toBe('हो');
        expect(c.getByTestId('vr2-op-other').textContent).toBe('नाही, दुसरं काम');
        expect(c.getByTestId('vr2-op-again').textContent).toBe('परत सांगा');
        // It sits above the talk body, inside the talk he just made.
        const talk = screen.getByTestId('vr2-talk');
        expect(talk.contains(card())).toBe(true);
        expect(card().compareDocumentPosition(within(talk).getByTestId('vr2-unclear')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('हो saves a new record version through the one edit path, then the card goes and his words leave the not-understood list', async () => {
        const saver = fakeSaver();
        setRateConfirmSaver(saver);
        mount(props());
        fireEvent.click(within(card()).getByTestId('vr2-op-yes'));
        await waitFor(() => expect(saver.updateLog).toHaveBeenCalledTimes(1));
        const [logId, updates, profile, reason] = saver.updateLog.mock.calls[0];
        expect(logId).toBe(NOW);
        expect(profile).toBe(PROFILE);
        expect(reason).toBe(SUGGESTION_ACCEPTED_REASON);
        expect(reason).toBe('Suggested job confirmed by tap');
        expect((updates as Partial<DailyLog>).cropActivities).toContainEqual(RESTORED);
        expect((updates as Partial<DailyLog>).unclearSegments?.map(u => u.id)).toEqual(['unclear_labour_total_1', 'unclear_1']);
        await waitFor(() => expect(screen.queryByTestId('vr2-op-ask-unclear_op_1')).toBeNull());
        expect(saver.setHistory).toHaveBeenCalled();
        const unclearList = screen.getByTestId('vr2-unclear').textContent ?? '';
        expect(unclearList).not.toContain(HEARD);
        expect(unclearList).toContain(OTHER_UNCLEAR);
    });

    it('हो that could not be saved keeps the question and says so (he can press again)', async () => {
        const saver = fakeSaver();
        saver.updateLog.mockResolvedValueOnce({ success: false, error: 'disk' });
        setRateConfirmSaver(saver);
        mount(props());
        fireEvent.click(within(card()).getByTestId('vr2-op-yes'));
        await waitFor(() => expect(within(card()).getByTestId('vr2-op-failed').textContent).toBe('आत्ता ठेवता आलं नाही — पुन्हा दाबा'));
        expect(within(card()).getByTestId('vr2-op-yes')).toBeTruthy();
    });

    it('नाही, दुसरं काम opens the change screen', () => {
        const p = props();
        mount(p);
        fireEvent.click(within(card()).getByTestId('vr2-op-other'));
        expect(p.onEdit).toHaveBeenCalledTimes(1);
        expect(p.onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: NOW }));
        // Answered: not asked again on this screen.
        expect(screen.queryByTestId('vr2-op-ask-unclear_op_1')).toBeNull();
    });

    it('परत सांगा opens the crop mic', () => {
        const p = props();
        mount(p);
        fireEvent.click(within(card()).getByTestId('vr2-op-again'));
        expect(p.onTellMore).toHaveBeenCalledTimes(1);
        expect(p.onTellMore).toHaveBeenCalledWith('crop');
    });

    it('no suggestion: the question shows the heard words, no हो', () => {
        const noNear = PARSED_UNCLEAR.map(u => (u.kind === 'farmOperation' ? { ...u, suggestedRephrase: undefined } : u));
        mount(props({}, noNear));
        const c = within(card());
        expect(c.getByTestId('vr2-op-title').textContent).toBe(`“${HEARD}” हे काम समजलं नाही`);
        expect(c.queryByTestId('vr2-op-yes')).toBeNull();
        expect(c.queryByTestId('vr2-op-heard')).toBeNull();
        expect(c.getByTestId('vr2-op-other')).toBeTruthy();
        expect(c.getByTestId('vr2-op-again')).toBeTruthy();
    });

    it('the screen does not close itself while the question is open', () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
        const p = props();
        mount(p);
        expect(screen.getByTestId('vr2-idle-clock').getAttribute('data-state')).toBe('off');
        act(() => { vi.advanceTimersByTime(INACTIVITY_TIMEOUT_MS + MOVE_NOTE_MS + 600); });
        expect(p.onAutoClose).not.toHaveBeenCalled();
        // Answered: the screen may move by itself again.
        fireEvent.click(within(card()).getByTestId('vr2-op-other'));
        expect(screen.getByTestId('vr2-idle-clock').getAttribute('data-state')).not.toBe('off');
        act(() => { vi.advanceTimersByTime(INACTIVITY_TIMEOUT_MS + MOVE_NOTE_MS + 600); });
        expect(p.onAutoClose).toHaveBeenCalledTimes(1);
    });

    it('a record he cannot edit shows no buttons', () => {
        const p = props({ history: [savedRecord({ editableUntilUtc: '2000-01-01T00:00:00Z' })] });
        mount(p);
        expect(screen.getByTestId('vr2-edit-closed')).toBeTruthy();
        expect(screen.queryByTestId('vr2-op-yes')).toBeNull();
        expect(screen.queryByTestId('vr2-op-other')).toBeNull();
        expect(screen.queryByTestId('vr2-op-again')).toBeNull();
        // His words stay where they always were; nothing he cannot answer holds the screen.
        expect(screen.getByTestId('vr2-unclear').textContent).toContain(HEARD);
        expect(screen.getByTestId('vr2-idle-clock').getAttribute('data-state')).not.toBe('off');
    });
});
