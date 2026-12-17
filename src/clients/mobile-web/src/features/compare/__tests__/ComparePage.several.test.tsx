// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R17 lane L3; founder-approved `r17-compare-final`)
 *
 * तुलना for SEVERAL plots: crop tiles, then plot chips with ticks (any number, tap again to untick) gathering in a tray above the bottom bar;
 * "तुलना बघा" with one plot = today's comparison of that plot; with two or more = one card per plot against its OWN schedule (stage, how much
 * is done, the works with no record, the next stage; no dates, the answer has none), "पूर्ण तुलना" opens that plot's full comparison and मागे
 * returns to the cards. Every number is the server's (the fixture goes through the real parser).
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { FarmCompareResult } from '../data/compareClient';
import type { FarmCompareDto } from '../data/compareDtos';
import { CROP_ID, FARM, PLOT_ID, answerOf, cropsOf } from './compareFixtures';

const h = vi.hoisted(() => ({ lang: 'mr' as 'mr' | 'en', result: undefined as unknown, farm: null as string | null }));

vi.mock('../../../i18n/LanguageContext', async (importActual) => ({
    ...(await importActual<typeof import('../../../i18n/LanguageContext')>()),
    useOptionalLanguage: () => ({ language: h.lang, setLanguage: () => undefined, t: (k: string) => k }),
}));
vi.mock('../../../core/session/FarmContext', async (importActual) => ({
    ...(await importActual<typeof import('../../../core/session/FarmContext')>()),
    useOptionalFarmContext: () => ({ currentFarmId: h.farm }),
}));
vi.mock('../../../shared/hooks/useUiPref', () => ({ useUiPref: () => [true, vi.fn(), true] as const }));
vi.mock('../data/compareClient', () => ({ useFarmCompare: () => h.result }));
vi.mock('../../plannedWork/components/PlanMic', () => ({ default: () => <div data-testid="plan-mic" />, PlanMic: () => <div data-testid="plan-mic" /> }));
vi.mock('../../plannedWork/data/planVoice', () => ({ understandPlanSpeech: vi.fn() }));

import { ComparePage } from '../ComparePage';

const PLOT2 = 'plot-2';
const served = (compare: FarmCompareDto): FarmCompareResult => ({ kind: 'compare', compare, source: 'server', asOfUtc: compare.serverTimeUtc });

/** Plot 2 follows its OWN schedule: everything asked is done, and it is one stage later. */
const twoPlots = () => answerOf(a => {
    const second = JSON.parse(JSON.stringify(a.plots[0]));
    second.plotId = PLOT2;
    second.cropCycleId = 'cycle-2';
    second.stages[1].state = 'passed';
    second.stages[1].daysLeft = null;
    second.stages[2].state = 'current';
    second.stages[2].daysLeft = 4;
    second.schedules = [second.schedules[0]];
    second.schedules[0].name = 'दुसऱ्या प्लॉटचं शेड्यूल';
    second.schedules[0].origin = 'Outside';
    second.schedules[0].check = { state: 'Checked', checkerDisplayName: null, checkedAtUtc: null, note: null };
    second.schedules[0].stages = [null, null, { asked: 2, done: 2, notYet: 0, saidNotDone: 0, moreThanAsked: 0, parts: [{ part: 'work', items: [] }] }];
    second.ownWork = [];
    a.plots.push(second);
});

const tick = (id: string) => fireEvent.click(screen.getByTestId(`flow-plot-${id}`));
const tickBoth = () => {
    render(<ComparePage crops={cropsOf()} />);
    fireEvent.click(screen.getByTestId(`flow-crop-${CROP_ID}`));
    tick(PLOT_ID);
    tick(PLOT2);
};

beforeEach(() => { h.lang = 'mr'; h.farm = FARM; h.result = served(twoPlots()); });
afterEach(() => cleanup());

describe('the picker: ticks and the tray', () => {
    it('says "एक किंवा जास्त प्लॉट निवडा, मग तुलना बघा." and shows no tray until a plot is ticked', () => {
        render(<ComparePage crops={cropsOf()} />);
        fireEvent.click(screen.getByTestId(`flow-crop-${CROP_ID}`));
        expect(screen.getByTestId('flow-sathi-hint').textContent).toBe('एक किंवा जास्त प्लॉट निवडा, मग तुलना बघा.');
        expect(screen.queryByTestId('compare-tray')).toBeNull();
        expect(screen.queryByTestId('compare-screen')).toBeNull();
    });

    it('a tick does NOT open the compare: the plots gather in the tray with the count, and तुलना बघा', () => {
        tickBoth();
        const tray = screen.getByTestId('compare-tray');
        expect(within(tray).getByText('निवडलेले प्लॉट · २')).toBeInTheDocument();
        expect(within(tray).getByTestId(`compare-tray-chip-${PLOT_ID}`).textContent).toContain('सोनाका');
        expect(within(tray).getByTestId(`compare-tray-chip-${PLOT2}`).textContent).toContain('प्लॉट 2');
        expect(within(tray).getByTestId('compare-tray-go').textContent).toContain('तुलना बघा');
        expect(screen.queryByTestId('compare-screen')).toBeNull();
    });

    it('the ✕ on a tray chip unticks that plot; tapping the plot again unticks too', () => {
        tickBoth();
        fireEvent.click(screen.getByTestId(`compare-tray-chip-${PLOT2}`));
        expect(screen.getByText('निवडलेले प्लॉट · १')).toBeInTheDocument();
        expect(screen.queryByTestId(`compare-tray-chip-${PLOT2}`)).toBeNull();
        tick(PLOT_ID);
        expect(screen.queryByTestId('compare-tray')).toBeNull();
    });

    it('the tray targets are at least 48 px tall', () => {
        tickBoth();
        expect(screen.getByTestId('compare-tray-go').className).toContain('min-h-[48px]');
        expect(screen.getByTestId(`compare-tray-chip-${PLOT_ID}`).className).toContain('min-h-[48px]');
    });
});

describe('तुलना बघा with ONE plot: today\'s comparison', () => {
    it('opens the one-plot comparison exactly as before (primary card, stage line)', () => {
        render(<ComparePage crops={cropsOf()} />);
        fireEvent.click(screen.getByTestId(`flow-crop-${CROP_ID}`));
        tick(PLOT_ID);
        fireEvent.click(screen.getByTestId('compare-tray-go'));
        expect(screen.getByTestId('compare-screen')).toBeInTheDocument();
        expect(screen.getByTestId('compare-chip').textContent).toContain('द्राक्ष · सोनाका');
        expect(screen.getByTestId('compare-primary-card')).toBeInTheDocument();
        expect(screen.queryByTestId('compare-plot-cards')).toBeNull();
        fireEvent.click(screen.getByTestId('compare-chip'));
        // back to the picker with the tick kept
        expect(screen.getByTestId('compare-tray-go')).toBeInTheDocument();
    });
});

describe('तुलना बघा with TWO plots: one card per plot', () => {
    it('two ticked plots give two cards, each against its own schedule, with stage, how much is done, the works without a record and the next stage', () => {
        tickBoth();
        fireEvent.click(screen.getByTestId('compare-tray-go'));
        const cards = screen.getAllByTestId(/^compare-plot-card-/);
        expect(cards).toHaveLength(2);

        const one = screen.getByTestId(`compare-plot-card-${PLOT_ID}`);
        expect(within(one).getByText('सोनाका')).toBeInTheDocument();
        expect(within(one).getByTestId('compare-card-stage').textContent).toBe('फुलोरा ते फळधारणा');
        expect(within(one).getByTestId('compare-card-sub').textContent).toBe('स्टेज संपायला १० दिवस');
        expect(within(one).getByTestId('compare-card-tag').textContent).toBe('माझं नियोजन · मुख्य');
        expect(within(one).getByTestId('compare-card-story-done').textContent).toBe('२');
        expect(within(one).getByTestId('compare-card-story-asked').textContent).toBe('३');
        expect(within(one).getByTestId('compare-card-story-none').textContent).toBe('१');
        expect(within(one).getByTestId('compare-card-due').textContent).toContain('खुरपणी (गवत काढणे)');
        expect(within(one).getByTestId('compare-card-next').textContent).toBe('पुढची स्टेज: फळवाढ');

        const two = screen.getByTestId(`compare-plot-card-${PLOT2}`);
        expect(within(two).getByTestId('compare-card-tag').textContent).toBe('दुसऱ्या प्लॉटचं शेड्यूल · मुख्य');
        expect(within(two).getByTestId('compare-card-stage').textContent).toBe('फळवाढ');
        expect(within(two).getByTestId('compare-card-sub').textContent).toBe('स्टेज संपायला ४ दिवस');
        expect(within(two).getByText('सगळं जुळलं')).toBeInTheDocument();
        expect(within(two).queryByTestId('compare-card-due')).toBeNull();
        expect(within(two).queryByTestId('compare-card-next')).toBeNull();
        expect(within(two).getByTestId('compare-card-last').textContent).toBe('ही शेवटची स्टेज आहे');
    });

    it('draws no date on the cards', () => {
        tickBoth();
        fireEvent.click(screen.getByTestId('compare-tray-go'));
        expect(screen.getByTestId('compare-plot-cards').textContent).not.toMatch(/[0-9०-९]{1,2}[/.-][0-9०-९]{1,2}|जानेवारी|फेब्रुवारी|मार्च|एप्रिल|जुलै|ऑगस्ट|सप्टेंबर|ऑक्टोबर|नोव्हेंबर|डिसेंबर/);
    });

    it('पूर्ण तुलना opens that plot\'s full comparison; मागे returns to the cards', () => {
        tickBoth();
        fireEvent.click(screen.getByTestId('compare-tray-go'));
        fireEvent.click(screen.getByTestId(`compare-plot-full-${PLOT_ID}`));
        expect(screen.getByTestId('compare-screen')).toBeInTheDocument();
        expect(screen.getByTestId('compare-primary-card')).toBeInTheDocument();
        expect(screen.queryByTestId('compare-plot-cards')).toBeNull();
        fireEvent.click(screen.getByTestId('compare-cards-back'));
        expect(screen.getAllByTestId(/^compare-plot-card-/)).toHaveLength(2);
        expect(screen.getByTestId(`compare-plot-full-${PLOT2}`).textContent).toContain('पूर्ण तुलना');
    });

    it('the chip on the cards goes back to the picker with BOTH ticks kept', () => {
        tickBoth();
        fireEvent.click(screen.getByTestId('compare-tray-go'));
        fireEvent.click(screen.getByTestId('compare-cards-chip'));
        expect(screen.getByText('निवडलेले प्लॉट · २')).toBeInTheDocument();
    });

    it('a plot with no adopted schedule says the honest line and no number; a plot the answer does not hold says so', () => {
        h.result = served(answerOf(a => {
            const second = JSON.parse(JSON.stringify(a.plots[0]));
            second.plotId = PLOT2;
            second.schedules = [];
            a.plots.push(second);
        }));
        tickBoth();
        fireEvent.click(screen.getByTestId('compare-tray-go'));
        const bare = screen.getByTestId(`compare-plot-card-${PLOT2}`);
        expect(within(bare).getByText('आधी शेड्यूल निवडा')).toBeInTheDocument();
        expect(within(bare).queryByTestId('compare-card-story-done')).toBeNull();

        h.result = served(answerOf());
        cleanup();
        tickBoth();
        fireEvent.click(screen.getByTestId('compare-tray-go'));
        expect(within(screen.getByTestId(`compare-plot-card-${PLOT2}`)).getByText('या प्लॉटची तुलना अजून दाखवायला काही नाही.')).toBeInTheDocument();
    });

    it('offline with nothing stored: the page\'s plain line, no cards', () => {
        h.result = { kind: 'offline' };
        tickBoth();
        fireEvent.click(screen.getByTestId('compare-tray-go'));
        expect(screen.getByTestId('compare-offline-nothing')).toBeInTheDocument();
        expect(screen.queryByTestId('compare-plot-cards')).toBeNull();
    });
});
