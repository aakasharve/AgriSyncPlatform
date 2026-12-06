// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S6, audit 29 Nov finding D12) — what Sathi could not understand,
 * as the RECORD keeps it (`DailyLog.unclearSegments`), shown in the place that always listed it ("हे साथीला नीट समजलं नाही" under his
 * words, `vr2-unclear`): for the talk just made when the screen's own list is gone, and for an EARLIER talk opened from "आजची बोलणी"
 * (a record from a reload, a pull or another phone) — which until now showed nothing. Read-only; never a part, a money row or labour.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

vi.mock('../../../../../i18n/LanguageContext', async () => {
    const { t } = await import('../../../../../i18n/translations');
    const ctx = () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => t(k, 'mr') });
    return { useLanguage: ctx, useOptionalLanguage: ctx };
});
vi.mock('../../../../../core/domain/services/DateKeyService', async (orig) => {
    const actual = await orig<typeof import('../../../../../core/domain/services/DateKeyService')>();
    return { ...actual, getDateKey: (t?: Date | string) => (t === undefined ? '2026-10-26' : actual.getDateKey(t)) };
});

import { __resetBackStackForTests } from '../../../../../core/navigation/backStack';
import type { DailyLog } from '../../../../../types';
import type { ProductAnswerKit } from '../../voiceResult/ProductCard';
import { buildDayView, type WhoDeps } from '../../voiceResult/resultModel';
import SavedScreen, { type SavedScreenProps } from '../SavedScreen';

const ME = 'op-me';
const DATE = '2026-10-26';

const log = (id: string, over: Record<string, unknown>): DailyLog => ({
    id, date: DATE, dayOutcome: 'WORK_RECORDED',
    context: { selection: [{ cropId: 'c1', cropName: 'Grapes', selectedPlotIds: ['plot-1'], selectedPlotNames: ['प्लॉट १'] }] },
    cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [],
    meta: { createdAtISO: '2026-10-26T10:00:00.000Z', createdByOperatorId: ME, farmId: 'farm-1' },
    ...over,
}) as unknown as DailyLog;

const NOW = log('L-NOW', {
    fullTranscript: 'आज दहा मजूर आले आणि मागच्या बाजूचं उद्या बघू',
    labour: [{ id: 'lab', count: 10, sourceText: 'दहा मजूर आले' }],
    unclearSegments: [{ id: 'u1', rawText: 'मागच्या बाजूचं उद्या बघू', reason: 'ambiguous_verb' }],
});
const EARLIER = log('L-EARLY', {
    fullTranscript: 'सकाळी छाटणी केली आणि तो बांधावरचा प्रकार',
    cropActivities: [{ id: 'crop-m', title: 'छाटणी', sourceText: 'छाटणी केली' }],
    unclearSegments: [{ id: 'u1', rawText: 'तो बांधावरचा प्रकार', reason: 'unknown_vocabulary' }],
    meta: { createdAtISO: '2026-10-26T03:00:00.000Z', createdByOperatorId: ME, farmId: 'farm-1' },
});

const deps: WhoDeps = { youIds: new Set([ME]), nameOf: () => undefined, ownName: 'सुनील', unknownLabel: 'अज्ञात', language: 'mr', nativeDigits: true };

const kitOf = (logs: DailyLog[]): ProductAnswerKit => ({
    logById: new Map(logs.map(l => [l.id, l] as const)),
    canCheck: false, canSeeMoney: false,
    nameOfUser: () => 'सुनील', cropNamesOf: () => [],
    onAnswer: vi.fn(async () => undefined), onPhoto: vi.fn(async () => undefined),
});

const props = (current: DailyLog[], history: DailyLog[], over: Partial<SavedScreenProps> = {}): SavedScreenProps => ({
    day: buildDayView(current, history, deps),
    recordingKey: 'clip-now|T', placeLabel: 'द्राक्ष · प्लॉट १', farmId: 'farm-1', nodes: [], unclear: [],
    clips: new Map(), playingId: null, progress: 0, lengthOf: () => null, onTogglePlay: vi.fn(),
    sync: 'onPhone', syncQueuedOf: () => true, confirmed: false,
    onEdit: vi.fn(), onAddAnother: vi.fn(), onTellMore: vi.fn(),
    answerKit: kitOf(history),
    autoCloseOff: null, onOpenDetail: vi.fn(), onAutoClose: vi.fn(), onFinish: vi.fn(),
    ...over,
});

beforeEach(() => { __resetBackStackForTests(); });
afterEach(() => { cleanup(); });

describe('SavedScreen — the unclear parts the record kept (D12)', () => {
    it('the talk just made, with no list of the screen\'s own: the record\'s kept parts are listed under his words', () => {
        render(<SavedScreen {...props([NOW], [NOW, EARLIER])} />);
        const block = within(screen.getByTestId('vr2-words')).getByTestId('vr2-unclear');
        expect(block.textContent).toContain('हे साथीला नीट समजलं नाही');
        expect(block.textContent).toContain('“मागच्या बाजूचं उद्या बघू”');
        // The reason code is never shown, and the part is no work part.
        expect(block.textContent).not.toContain('ambiguous_verb');
        expect(screen.getByTestId('vr2-talk').textContent).not.toContain('ambiguous_verb');
    });

    it('the screen\'s own list still wins while it has one (no list twice)', () => {
        render(<SavedScreen {...props([NOW], [NOW, EARLIER], { unclear: ['आत्ताचं न समजलेलं'] })} />);
        const block = within(screen.getByTestId('vr2-words')).getByTestId('vr2-unclear');
        expect(block.textContent).toContain('आत्ताचं न समजलेलं');
        expect(block.textContent).not.toContain('मागच्या बाजूचं');
    });

    it('an EARLIER talk opened from "आजची बोलणी" shows ITS kept parts (it showed none before)', () => {
        render(<SavedScreen {...props([NOW], [NOW, EARLIER])} />);
        fireEvent.click(screen.getByTestId('vr2-talk-row-L-EARLY'));
        const view = within(screen.getByTestId('vr2-talk-view'));
        expect(view.getByTestId('vr2-unclear').textContent).toContain('“तो बांधावरचा प्रकार”');
        expect(view.getByTestId('vr2-unclear').textContent).not.toContain('मागच्या बाजूचं');
    });

    it('a record with no unclear parts shows nothing new', () => {
        const plain = log('L-NOW', { fullTranscript: 'आज दहा मजूर आले', labour: [{ id: 'lab', count: 10, sourceText: 'दहा मजूर आले' }] });
        render(<SavedScreen {...props([plain], [plain])} />);
        expect(screen.queryByTestId('vr2-unclear')).toBeNull();
    });
});
