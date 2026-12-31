// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W8.2, approved picture group 6 "New पूर्ण तुलना"; P4)
 *
 * The chosen plots side by side, one column each, the same rows for every plot. A plot with no record at all says "नोंद नाही" in words in
 * every record cell and "या प्लॉटची अजून एकही नोंद नाही" once: a 0 is never drawn for it. Every number is the server's (the real parser).
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { PlotCompareDto } from '../data/compareDtos';
import { PLOT_ID, answerOf } from './compareFixtures';
import PlotCompareTable from '../PlotCompareTable';

const P2 = 'plot-2';
const P3 = 'plot-3';

/** Plot 2 = a copy of plot 1; plot 3 = the same schedule and stages, but not one record (nothing done, said or extra; no own work). */
const threePlots = (): readonly PlotCompareDto[] => answerOf(a => {
    const second = JSON.parse(JSON.stringify(a.plots[0]));
    second.plotId = P2;
    second.cropCycleId = 'cycle-2';
    const third = JSON.parse(JSON.stringify(a.plots[0]));
    third.plotId = P3;
    third.cropCycleId = 'cycle-3';
    third.stages[1].daysLeft = 9;
    third.schedules = [third.schedules[0]];
    third.schedules[0].stages = [null, {
        asked: 3, done: 0, notYet: 3, saidNotDone: 0, moreThanAsked: 0,
        parts: [{ part: 'work', items: [{ activityId: 'a-weed', title: 'खुरपणी (गवत काढणे)', asked: 3, done: 0, notYet: 3, saidNotDone: 0, moreThanAsked: 0 }] }],
    }, null];
    third.ownWork = [];
    third.notRecognised = [];
    a.plots.push(second, third);
}).plots;

const PLOTS = [{ plotId: PLOT_ID, name: 'प्लॉट १' }, { plotId: P2, name: 'प्लॉट २' }, { plotId: P3, name: 'प्लॉट ३' }];
const cell = (row: string, plotId: string) => screen.getByTestId(`compare-cell-${row}-${plotId}`);
const RECORD_ROWS = ['stageWork', 'irrigation', 'work', 'nutrition', 'spray', 'due'];

afterEach(cleanup);

describe('पूर्ण तुलना: plots side by side', () => {
    it('three plots side by side', () => {
        render(<PlotCompareTable plots={PLOTS} answer={threePlots()} language="mr" onFull={() => undefined} />);
        expect(screen.getByTestId('compare-table-title').textContent).toContain('३ प्लॉट शेजारी शेजारी');
        expect(screen.getAllByTestId(/^compare-col-head-/)).toHaveLength(3);
        expect(screen.getByTestId('compare-table-grid').style.gridTemplateColumns).toBe('repeat(3, minmax(100px, 1fr))');
        // the same rows for every plot, from the server's numbers
        expect(cell('stage', PLOT_ID).textContent).toContain('फुलोरा ते फळधारणा');
        expect(cell('stage', PLOT_ID).textContent).toContain('संपायला १० दिवस');
        expect(cell('stageWork', PLOT_ID).textContent).toContain('सांगितलं ३');
        expect(cell('stageWork', PLOT_ID).textContent).toContain('केलं २');
        expect(cell('work', PLOT_ID).textContent).toBe('३ पैकी २ जुळलं');
        expect(cell('irrigation', PLOT_ID).textContent).toBe('नियोजनात नाही');
        expect(cell('due', PLOT_ID).textContent).toContain('खुरपणी (गवत काढणे)');
        expect(cell('next', PLOT_ID).textContent).toBe('फळवाढ');
        expect(screen.getByTestId(`compare-col-head-${PLOT_ID}`).textContent).toContain('माझं नियोजन');
    });

    it('a plot with no records says नोंद नाही, never 0', () => {
        render(<PlotCompareTable plots={PLOTS} answer={threePlots()} language="mr" onFull={() => undefined} />);
        expect(screen.getByTestId(`compare-col-head-${P3}`).textContent).toContain('नोंद नाही');
        expect(cell('stageWork', P3).textContent).toBe('या प्लॉटची अजून एकही नोंद नाही');
        for (const part of ['irrigation', 'work', 'nutrition', 'spray']) expect(cell(part, P3).textContent).toBe('नोंद नाही');
        expect(cell('due', P3).textContent).toBe('या स्टेजची सगळी कामं');
        // the stage and the next stage are the schedule's facts, not records: they stay
        expect(cell('stage', P3).textContent).toContain('संपायला ९ दिवस');
        expect(cell('next', P3).textContent).toBe('फळवाढ');
        // no 0 anywhere in the plot's record cells, in either digit set, and no bar
        for (const row of RECORD_ROWS) {
            expect(cell(row, P3).textContent).not.toMatch(/(^|[^0-9०-९])[0०]([^0-9०-९]|$)/);
            expect(cell(row, P3).querySelector('[data-testid="compare-cell-bar"]')).toBeNull();
        }
        // the plot with records next to it still shows its own numbers
        expect(cell('stageWork', P2).textContent).toContain('सांगितलं ३');
    });

    it('पूर्ण तुलना opens that plot', () => {
        const onFull = vi.fn();
        render(<PlotCompareTable plots={PLOTS} answer={threePlots()} language="mr" onFull={onFull} />);
        for (const p of PLOTS) expect(screen.getByTestId(`compare-plot-full-${p.plotId}`).textContent).toContain('पूर्ण तुलना');
        fireEvent.click(screen.getByTestId(`compare-plot-full-${P2}`));
        expect(onFull).toHaveBeenCalledWith(P2);
    });

    it('footer lines', () => {
        render(<PlotCompareTable plots={PLOTS} answer={threePlots()} language="mr" onFull={() => undefined} />);
        const foot = screen.getByTestId('compare-table-foot').textContent ?? '';
        expect(foot).toContain('नोंद नाही, म्हणजे काम झालं नाही असं नाही.');
        expect(foot).toContain('ही फक्त मोजदाद आहे. कोणाचीही चूक काढलेली नाही.');
    });
});
