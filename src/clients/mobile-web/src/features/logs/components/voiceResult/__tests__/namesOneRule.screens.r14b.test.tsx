// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: R14 B4b (merge-gate ruling "A3 and B4 review"; founder Decision 9 = B) - ONE rule everywhere: a name stands only when two or
 * more people recorded that day (`namesWorthShowing(dayWhos(day))`, form entries included). The screen must never disagree with
 * itself. On the result screen: the "who spoke today" strip (`vr-speakers`), the just-made card's chip (`vr-latest-who`) and the
 * day's lines (`DaySummaryLines`, which used to count only who told Sathi and so left a form entry's person out). On the saved
 * screen: the head's "who spoke today" strip (`vr2-speakers`) and the opened talk's head (`vr2-tv-who` and its round initial).
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const { scroll } = vi.hoisted(() => ({ scroll: vi.fn() }));
vi.mock('../../../../../i18n/LanguageContext', async () => {
    const { t } = await import('../../../../../i18n/translations');
    const ctx = () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => t(k, 'mr') });
    return { useLanguage: ctx, useOptionalLanguage: ctx };
});
vi.mock('../../../../../core/domain/services/DateKeyService', async (orig) => {
    const actual = await orig<typeof import('../../../../../core/domain/services/DateKeyService')>();
    return { ...actual, getDateKey: (t?: Date | string) => (t === undefined ? '2026-11-20' : actual.getDateKey(t)) };
});
vi.mock('../../../../../app/featureFlags', async (orig) => {
    const real = await orig<typeof import('../../../../../app/featureFlags')>();
    return { ...real, FEATURE_FLAGS: new Proxy(real.FEATURE_FLAGS, { get: (t, k) => (k === 'understandingMeter' ? false : t[k as keyof typeof t]) }) };
});
vi.mock('../../../hooks/useDayUnderstanding', () => ({ useDayUnderstanding: () => ({ score: 7, classification: null, refresh: vi.fn(), isLoading: false, error: null }) }));
vi.mock('../../../hooks/usePlotDayUnderstanding', () => ({ usePlotDayUnderstanding: () => ({ score: 7, refresh: vi.fn() }) }));
vi.mock('../scrollBelowHeader', () => ({ scrollBelowHeader: scroll }));
vi.mock('../RingStage', () => ({ default: () => <div data-testid="ring-stub" />, forgetPlayedReveals: () => undefined }));

import { __resetBackStackForTests } from '../../../../../core/navigation/backStack';
import type { DailyLog } from '../../../../../domain/types/log.types';
import { buildDayView, dayWhos, namesWorthShowing, ringNodesForDay, type DayView, type WhoDeps } from '../resultModel';
import VoiceResultScreen, { type VoiceResultScreenProps } from '../VoiceResultScreen';
import SavedScreen, { type SavedScreenProps } from '../../voiceFlowV2/SavedScreen';

const DATE = '2026-11-20';
const ME = 'me';
const RAMESH = 'op-ramesh';
const mk = (id: string, hhmm: string, by: string, over: Record<string, unknown> = {}): DailyLog => ({
    id, date: DATE, dayOutcome: 'WORK_RECORDED',
    context: { selection: [{ cropId: 'c1', cropName: 'Grapes', selectedPlotIds: ['plot-1'], selectedPlotNames: ['प्लॉट १'] }] },
    cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [],
    verification: { status: 'DRAFT', required: true },
    meta: { createdAtISO: `${DATE}T${hhmm}:00.000Z`, createdByOperatorId: by, farmId: 'farm-1' },
    ...over,
}) as unknown as DailyLog;

const current = mk('log-now', '10:00', ME, { fullTranscript: 'आज सहा मजूर होते', labour: [{ id: 'lb-now', count: 6, sourceText: 'सहा मजूर' }] });
/** Earlier the same day, by him again: one person recorded. */
const hisEarlier = mk('log-his', '08:00', ME, { fullTranscript: 'सकाळी दोन मजूर', labour: [{ id: 'lb-his', count: 2, sourceText: 'दोन मजूर' }] });
/** Earlier the same day, Ramesh told Sathi: two people recorded. */
const rameshSaid = mk('log-ramesh', '08:00', RAMESH, { fullTranscript: 'सकाळी दोन मजूर', labour: [{ id: 'lb-r', count: 2, sourceText: 'दोन मजूर' }] });
/** Earlier the same day, Ramesh filled in the FORM (not told to Sathi): still two people recorded. */
const rameshForm = mk('log-form', '08:00', RAMESH, {
    labour: [{ id: 'lb-f', count: 2 }],
    meta: { createdAtISO: `${DATE}T08:00:00.000Z`, createdByOperatorId: RAMESH, farmId: 'farm-1', provenance: { source: 'manual' } },
});

const deps: WhoDeps = { youIds: new Set([ME]), nameOf: id => (id === RAMESH ? 'रमेश' : undefined), ownName: 'सुनील', unknownLabel: 'अज्ञात', language: 'mr', nativeDigits: true };
const dayOf = (earlier: DailyLog): DayView => buildDayView([current], [earlier, current], deps);

const resultProps = (day: DayView): VoiceResultScreenProps => ({
    day, recordingKey: 'k1', placeLabel: 'द्राक्ष · प्लॉट १', farmId: null, nodes: ringNodesForDay([current], DATE), unclear: [],
    clips: new Map(), clipsReady: true, playingId: null, progress: 0, lengthOf: () => 8, heard: new Set(), onTogglePlay: vi.fn(),
    sync: 'onServer', syncQueuedOf: () => true, canConfirm: true, confirmed: false, confirmFailed: false, onConfirm: vi.fn(),
    onEdit: vi.fn(), onBack: vi.fn(), onAddAnother: vi.fn(), onTellMore: vi.fn(),
});
const savedProps = (day: DayView): SavedScreenProps => ({
    day, recordingKey: 'k1', placeLabel: 'द्राक्ष · प्लॉट १', farmId: 'farm-1', nodes: [], unclear: [],
    clips: new Map(), playingId: null, progress: 0, lengthOf: () => 4, onTogglePlay: vi.fn(),
    sync: 'onPhone', syncQueuedOf: () => true, confirmed: false, onEdit: vi.fn(), onTellMore: vi.fn(),
    autoCloseOff: 'test', onOpenDetail: vi.fn(), onAutoClose: vi.fn(), onFinish: vi.fn(),
});

/** Every speaker chip drawn inside an element. */
const chipsIn = (el: HTMLElement) => Array.from(el.querySelectorAll('[data-you]')).map(c => c.textContent ?? '');
/** Opens both lists of the result screen (this recording's, and the day's fold) on their labour line. */
const openLabourLines = () => {
    fireEvent.click(screen.getByTestId('vr-line-row-part:labour'));
    fireEvent.click(screen.getByTestId('vr-dayfold-toggle'));
    fireEvent.click(screen.getByTestId('vr-day-line-row-part:labour'));
};

beforeEach(() => { __resetBackStackForTests(); });
afterEach(() => { cleanup(); scroll.mockReset(); });

describe('R14 B4b: the result screen follows the one rule', () => {
    it('one person recorded all day: no "who spoke" strip, no chip on the card just made, no name on any line', () => {
        const day = dayOf(hisEarlier);
        expect(namesWorthShowing(dayWhos(day))).toBe(false);
        render(<VoiceResultScreen {...resultProps(day)} />);
        expect(screen.getByTestId('vr-latest')).toBeInTheDocument();
        expect(screen.queryByTestId('vr-speakers')).toBeNull();
        expect(screen.queryByTestId('vr-latest-who')).toBeNull();
        openLabourLines();
        expect(within(screen.getByTestId('vr-day-line-body-part:labour')).getAllByText(/जण/).length).toBeGreaterThan(0);
        expect(chipsIn(screen.getByTestId('voice-result'))).toEqual([]);
        expect(screen.getByTestId('voice-result')).not.toHaveTextContent('सुनील');
    });

    it('two people told Sathi that day: the strip, the card\'s chip and each line name them', () => {
        render(<VoiceResultScreen {...resultProps(dayOf(rameshSaid))} />);
        expect(screen.getByTestId('vr-speakers')).toHaveTextContent('रमेश');
        expect(screen.getByTestId('vr-latest-who')).toHaveTextContent('सुनील');
        openLabourLines();
        expect(chipsIn(screen.getByTestId('vr-day-line-body-part:labour'))).toEqual(expect.arrayContaining(['सुनील', 'रमेश']));
    });

    it('a form entry is a person too: he spoke, Ramesh filled in the form - the day\'s lines name both, as the rest of the screen does', () => {
        const day = dayOf(rameshForm);
        expect(day.speakers).toHaveLength(1); // who told Sathi leaves the form out ...
        render(<VoiceResultScreen {...resultProps(day)} />);
        expect(screen.getByTestId('vr-latest-who')).toHaveTextContent('सुनील');
        openLabourLines();
        // ... the earlier recording names Ramesh (B4), and the day's lines must agree with it
        expect(screen.getByTestId('vr-earlier-who-log-form')).toHaveTextContent('रमेश');
        expect(chipsIn(screen.getByTestId('vr-day-line-body-part:labour'))).toEqual(expect.arrayContaining(['सुनील', 'रमेश']));
    });
});

describe('R14 B4b: the saved screen follows the one rule', () => {
    it('one person recorded all day: no "who spoke" strip in the head, and the opened talk has no name and no initial', () => {
        render(<SavedScreen {...savedProps(dayOf(hisEarlier))} />);
        expect(screen.getByTestId('vr2-head')).toBeInTheDocument();
        expect(screen.queryByTestId('vr2-speakers')).toBeNull();
        fireEvent.click(screen.getByTestId('vr2-talk-row-log-his'));
        const view = within(screen.getByTestId('vr2-talk-view'));
        expect(view.queryByTestId('vr2-tv-who')).toBeNull();
        expect(view.queryByTestId('vr2-tv-initial')).toBeNull();
        expect(screen.getByTestId('vr2-talk-view')).not.toHaveTextContent('सुनील');
    });

    it('two people recorded: the head names them, and the opened talk names its speaker with his initial', () => {
        render(<SavedScreen {...savedProps(dayOf(rameshSaid))} />);
        expect(screen.getByTestId('vr2-speakers')).toHaveTextContent('रमेश');
        fireEvent.click(screen.getByTestId('vr2-talk-row-log-ramesh'));
        const view = within(screen.getByTestId('vr2-talk-view'));
        expect(view.getByTestId('vr2-tv-who')).toHaveTextContent('रमेश');
        expect(view.getByTestId('vr2-tv-initial')).toHaveTextContent('र');
    });
});
