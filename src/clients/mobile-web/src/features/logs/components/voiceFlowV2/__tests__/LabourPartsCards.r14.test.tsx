// @vitest-environment jsdom
/**
 * spec: R14-TEST-BUILD-REVIEW-REPAIR-PLAN-2026-12-14 (A1c, design A0 §m) - "15 जण होती. त्यातल्या 5 जणांनी नाती लावून घेतली. 10
 * जणांनी सरी काढून घेतल्या ...": the labour part reads "एकूण मजूर: १५ जण" with one job card per part, in the order he said them.
 * With no said total ("10 जणांनी सरी काढल्या, 5 जणांनी माती लावली"): one job card per row, no total line, no "+N", and no sum
 * anywhere (P4, P7). A card never shows the parser's English labour code; one row without parts looks as before.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';

const { lng } = vi.hoisted(() => ({ lng: { v: 'mr' as 'mr' | 'en' } }));
vi.mock('../../../../../i18n/LanguageContext', async () => {
    const { t } = await import('../../../../../i18n/translations');
    const ctx = () => ({ language: lng.v, setLanguage: () => undefined, t: (k: string) => t(k, lng.v) });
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
import SavedPartsGrid from '../SavedPartsGrid';
import SavedScreen, { type SavedScreenProps } from '../SavedScreen';

const ME = 'op-me';
const DEVANAGARI = /[ऀ-ॿ]/;

const log = (over: Record<string, unknown>): DailyLog => ({
    id: 'L-NOW', date: '2026-10-26', dayOutcome: 'WORK_RECORDED',
    context: { selection: [{ cropId: 'c1', cropName: 'Grapes', selectedPlotIds: ['plot-1'], selectedPlotNames: ['प्लॉट १'] }] },
    cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [],
    meta: { createdAtISO: '2026-10-26T04:38:00.000Z', createdByOperatorId: ME, farmId: 'farm-1' },
    ...over,
}) as unknown as DailyLog;

/** The 10:08 note as it is saved after the sorting (A1a) and the unclear-job guard (A2): one row of 15, its parts 5 and 10. */
const TEN_OH_EIGHT = log({
    fullTranscript: '15 जण होती. त्यातल्या 5 जणांनी नाती लावून घेतली. 10 जणांनी सरी काढून घेतल्या आणि urea-चं खत सोडलं. त्याच्यानंतर नेहमीप्रमाणे पाणी दिलं.',
    cropActivities: [{ id: 'a1', title: 'सरी काढणे', sourceText: 'सरी काढून घेतल्या' }],
    irrigation: [{ id: 'w1', sourceText: 'नेहमीप्रमाणे पाणी दिलं' }],
    labour: [{
        id: 'lab-1', labourAssignmentId: 'as-1', type: 'HIRED', count: 15, sourceText: '15 जण होती', activity: 'fertilizer_application',
        parts: [
            { id: 'part_1', count: 5, sourceText: 'त्यातल्या 5 जणांनी नाती लावून घेतली' },
            { id: 'part_2', count: 10, activity: 'सरी काढणे', sourceText: '10 जणांनी सरी काढून घेतल्या आणि urea-चं खत सोडलं' },
        ],
    }],
});

/** Parts said with no total (round 2, card 4 = B): two rows, never added up. */
const NO_TOTAL = log({
    fullTranscript: '10 जणांनी सरी काढल्या, 5 जणांनी माती लावली',
    cropActivities: [
        { id: 'a1', title: 'सरी काढणे', sourceText: 'सरी काढल्या' },
        { id: 'a2', title: 'माती लावणे', sourceText: 'माती लावली' },
    ],
    labour: [
        { id: 'lab-1', type: 'HIRED', count: 10, sourceText: '10 जणांनी सरी काढल्या', activity: 'furrowing' },
        { id: 'lab-2', type: 'HIRED', count: 5, sourceText: '5 जणांनी माती लावली', activity: 'earthing_up' },
    ],
});

const depsIn = (language: 'mr' | 'en'): WhoDeps => ({ youIds: new Set([ME]), nameOf: () => undefined, ownName: 'सुनील', unknownLabel: 'अज्ञात', language, nativeDigits: true });

const kitOf = (logs: DailyLog[]): ProductAnswerKit => ({
    logById: new Map(logs.map(l => [l.id, l] as const)),
    canCheck: false, canSeeMoney: false,
    nameOfUser: () => 'सुनील', cropNamesOf: () => [],
    onAnswer: vi.fn(async () => undefined), onPhoto: vi.fn(async () => undefined),
});

const props = (l: DailyLog, language: 'mr' | 'en' = 'mr'): SavedScreenProps => ({
    day: buildDayView([l], [l], depsIn(language)),
    recordingKey: 'clip-now|T', placeLabel: 'द्राक्ष · प्लॉट १', farmId: 'farm-1', nodes: [], unclear: [],
    clips: new Map(), playingId: null, progress: 0, lengthOf: () => null, onTogglePlay: vi.fn(),
    sync: 'onPhone', syncQueuedOf: () => true, confirmed: false,
    onEdit: vi.fn(), onTellMore: vi.fn(),
    answerKit: kitOf([l]),
    autoCloseOff: null, onOpenDetail: vi.fn(), onAutoClose: vi.fn(), onFinish: vi.fn(),
});

const labourPart = () => within(screen.getByTestId('vr2-talk')).getByTestId('vr2-part-labour');
const cardsIn = (part: HTMLElement) => within(part).queryAllByTestId(/^vr2-labour-card-/).map(card => card.textContent);

beforeEach(() => { __resetBackStackForTests(); });
afterEach(() => { cleanup(); lng.v = 'mr'; });

describe('A1c - the labour total with one job card per part', () => {
    it('shows the total line and cards 5 then 10 for the 10:08 record', () => {
        render(<SavedScreen {...props(TEN_OH_EIGHT)} />);

        const part = labourPart();
        expect(within(part).getByTestId('vr2-part-value-labour').textContent).toBe('एकूण मजूर: १५ जण');
        // Part 5 lost its job to the unclear-job question (A2): it shows his words. Part 10 has its Marathi job title.
        expect(cardsIn(part)).toEqual(['५ जण · “त्यातल्या 5 जणांनी नाती लावून घेतली”', '१० जण · सरी काढणे']);
        // No third labour line: the parts are not rows of their own.
        expect(within(screen.getByTestId('vr2-talk')).getAllByTestId('vr2-part-labour')).toHaveLength(1);
    });

    it('labour tile shows the total and no +N', () => {
        const day = buildDayView([TEN_OH_EIGHT], [TEN_OH_EIGHT], depsIn('mr'));
        for (const look of ['tiles', 'rows'] as const) {
            render(<SavedPartsGrid day={day} onTellMore={vi.fn()} look={look} />);

            const tile = screen.getByTestId('vr2-part-labour');
            expect(within(tile).getByTestId('vr2-part-value-labour').textContent).toBe('एकूण मजूर: १५ जण');
            expect(cardsIn(tile)).toHaveLength(2);
            expect(tile.textContent).not.toContain('+');
            cleanup();
        }
    });

    it('no said total: two job cards, no total line, no +N, no sum anywhere on the screen', () => {
        render(<SavedScreen {...props(NO_TOTAL)} />);

        const part = labourPart();
        expect(cardsIn(part)).toEqual(['१० जण · सरी काढणे', '५ जण · माती लावणे']);
        expect(within(part).queryByTestId('vr2-part-value-labour')).toBeNull();
        expect(part.textContent).not.toContain('एकूण');
        expect(part.textContent).not.toContain('+');
        expect(screen.getByTestId('vr2-saved').textContent).not.toMatch(/१५|15/);
    });

    it('a row card never shows an English labour code', () => {
        const coded = log({
            fullTranscript: '5 जणांनी खत टाकलं, 3 जणांनी गवत काढलं',
            labour: [
                { id: 'lab-1', type: 'HIRED', count: 5, sourceText: '5 जणांनी खत टाकलं', activity: 'fertilizer_application' },
                { id: 'lab-2', type: 'HIRED', count: 3, sourceText: '3 जणांनी गवत काढलं', activity: 'weeding_manual' },
            ],
        });

        render(<SavedScreen {...props(coded)} />);

        // No crop work names the job: his own words, in quotes.
        expect(cardsIn(labourPart())).toEqual(['५ जण · “5 जणांनी खत टाकलं”', '३ जण · “3 जणांनी गवत काढलं”']);
        expect(screen.getByTestId('vr2-saved').textContent).not.toMatch(/fertilizer|weeding_manual/);
    });

    it('a single row without parts looks as today', () => {
        const one = log({ fullTranscript: 'आज दहा मजूर आले', labour: [{ id: 'lab', count: 10, sourceText: 'दहा मजूर आले' }] });

        render(<SavedScreen {...props(one)} />);

        const part = labourPart();
        expect(within(part).getByTestId('vr2-part-value-labour').textContent).toBe('१० जण');
        expect(cardsIn(part)).toEqual([]);
        expect(part.textContent).not.toContain('एकूण');
    });

    it('English mode shows English words only', () => {
        lng.v = 'en';
        const weeding = log({
            fullTranscript: '15 जण होते. त्यातल्या 5 जण खुरपणीला होते. 10 जण फवारणीला होते.',
            labour: [{
                id: 'lab-1', labourAssignmentId: 'as-1', type: 'HIRED', count: 15, sourceText: '15 जण होते',
                parts: [
                    { id: 'part_1', count: 5, activity: 'खुरपणी', sourceText: 'त्यातल्या 5 जण खुरपणीला होते' },
                    { id: 'part_2', count: 10, activity: 'फवारणी', sourceText: '10 जण फवारणीला होते' },
                ],
            }],
        });

        render(<SavedScreen {...props(weeding, 'en')} />);

        const part = labourPart();
        const total = within(part).getByTestId('vr2-part-value-labour').textContent ?? '';
        expect(total).toBe('Total workers: 15');
        expect(cardsIn(part)).toEqual(['5 people · Weeding', '10 people · Spraying']);
        for (const text of [total, ...cardsIn(part)]) expect(text).not.toMatch(DEVANAGARI);
    });
});
