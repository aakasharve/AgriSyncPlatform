// @vitest-environment jsdom
/**
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L5, founder pictures r16-dayone / r16-prep, approved 16 Dec)
 *
 * The third choice "अजून नाही — जमिनीची तयारी चालू आहे" (a brown preparation day, today until he picks another; no day 1), and under
 * "आधी केली" the brown "तयारी सुरू निवडा" mode: a preparation day BEFORE day 1, the days between drawn brown.
 */
import '@testing-library/jest-dom/vitest';
import React, { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import PlotStartQuestion from '../PlotStartQuestion';
import { dayCountOn, earliestPlantingDate, plotStartOutcome, type PlotStartMode } from '../plotStartChoice';

const TODAY = '2026-12-16';
let last: ReturnType<typeof plotStartOutcome> | null = null;

function Harness({ language = 'mr' }: { language?: string }) {
    const [mode, setMode] = useState<PlotStartMode>(null);
    const [key, setKey] = useState('');
    const [prep, setPrep] = useState('');
    const outcome = plotStartOutcome(mode, key, prep, TODAY);
    last = outcome;
    return (
        <PlotStartQuestion
            language={language} wordKey="PLANTING" mode={mode} onMode={setMode} earlierKey={key} onEarlierKey={setKey}
            minKey={earliestPlantingDate(TODAY)} maxKey={TODAY} todayKey={TODAY} problem={mode === 'earlier' ? outcome.problem : null}
            dayCount={outcome.dayOneKey ? dayCountOn(outcome.dayOneKey, TODAY) : null}
            checked={{ templateId: 't1', name: 'Sugarcane', referenceType: 'PLANTING' }}
            prepKey={prep} onPrepKey={setPrep}
        />
    );
}
const byId = (id: string) => screen.getByTestId(id);

describe('PlotStartQuestion: land preparation (P2)', () => {
    afterEach(() => { cleanup(); last = null; });

    it('draws three choices, the third in the approved words', () => {
        render(<Harness />);
        expect(byId('plot-start-preparing')).toHaveTextContent('अजून नाही — जमिनीची तयारी चालू आहे');
        expect(byId('plot-start-today')).toBeInTheDocument();
        expect(byId('plot-start-earlier')).toBeInTheDocument();
    });

    it('"अजून नाही": today is the brown preparation day at once, no day 1, the schedule waits for day 1', () => {
        render(<Harness />);
        fireEvent.click(byId('plot-start-preparing'));
        expect(byId(`plot-start-cal-${TODAY}`).getAttribute('data-prep')).toBe('true');
        expect(byId(`plot-start-cal-${TODAY}`)).toHaveTextContent('तयारी');
        expect(byId('plot-start-prep-line')).toHaveTextContent('तयारी सुरू: १६ डिसें');
        expect(screen.queryByTestId('plot-start-day')).toBeNull();
        expect(byId('plot-start-schedule')).toHaveTextContent('दिवस १ निवडल्यावर शेड्यूल आपोआप लागेल');
        expect(last).toEqual({ dayOneKey: null, preparationKey: TODAY, ready: true, problem: null });
    });

    it('"अजून नाही": tapping an earlier day moves the preparation day there', () => {
        render(<Harness />);
        fireEvent.click(byId('plot-start-preparing'));
        fireEvent.click(byId('plot-start-cal-2026-12-12'));
        expect(byId('plot-start-cal-2026-12-12').getAttribute('data-prep')).toBe('true');
        expect(byId(`plot-start-cal-${TODAY}`).getAttribute('data-prep')).toBeNull();
        expect(byId('plot-start-prep-line')).toHaveTextContent('तयारी सुरू: १२ डिसें');
        expect(last?.preparationKey).toBe('2026-12-12');
    });

    it('"आधी केली": day 1, then a preparation day before it; the days between are brown and the line says how many', () => {
        render(<Harness />);
        fireEvent.click(byId('plot-start-earlier'));
        expect(byId('plot-start-mode-one')).toHaveAttribute('aria-pressed', 'true');
        fireEvent.click(byId('plot-start-cal-2026-12-10'));
        fireEvent.click(byId('plot-start-mode-prep'));
        fireEvent.click(byId('plot-start-cal-2026-12-02'));
        for (const d of ['02', '05', '09']) expect(byId(`plot-start-cal-2026-12-${d}`).getAttribute('data-prep')).toBe('true');
        expect(byId('plot-start-cal-2026-12-10').getAttribute('data-day1')).toBe('true');
        expect(byId('plot-start-cal-2026-12-10').getAttribute('data-prep')).toBeNull();
        expect(byId('plot-start-prep-line')).toHaveTextContent('तयारी: २ डिसें ते ९ डिसें · ८ दिवस. या दिवसांचं काम आणि खर्च याच पिकाचा.');
        expect(byId('plot-start-day')).toHaveTextContent('लागवड: १० डिसें · आज पिकाचा दिवस ७');
        expect(last).toMatchObject({ dayOneKey: '2026-12-10', preparationKey: '2026-12-02', ready: true });
    });

    it('a preparation day on or after day 1 is refused in words and not kept', () => {
        render(<Harness />);
        fireEvent.click(byId('plot-start-earlier'));
        fireEvent.click(byId('plot-start-cal-2026-12-10'));
        fireEvent.click(byId('plot-start-mode-prep'));
        fireEvent.click(byId('plot-start-cal-2026-12-12'));
        expect(byId('plot-start-prep-warn')).toHaveTextContent('तयारी लागवडीच्या आधी सुरू झालेली हवी.');
        expect(screen.queryByTestId('plot-start-prep-line')).toBeNull();
        expect(last?.preparationKey).toBeNull();
    });

    it('a day 1 picked on or before the preparation day leaves no preparation', () => {
        render(<Harness />);
        fireEvent.click(byId('plot-start-earlier'));
        fireEvent.click(byId('plot-start-cal-2026-12-10'));
        fireEvent.click(byId('plot-start-mode-prep'));
        fireEvent.click(byId('plot-start-cal-2026-12-05'));
        fireEvent.click(byId('plot-start-mode-one'));
        fireEvent.click(byId('plot-start-cal-2026-12-04'));
        expect(last).toMatchObject({ dayOneKey: '2026-12-04', preparationKey: null });
        expect(screen.queryByTestId('plot-start-prep-line')).toBeNull();
    });

    it('future days cannot be the preparation day either', () => {
        render(<Harness />);
        fireEvent.click(byId('plot-start-preparing'));
        expect(byId('plot-start-cal-2026-12-17')).toBeDisabled();
    });

    it('English mode reads English only', () => {
        render(<Harness language="en" />);
        expect(byId('plot-start-preparing')).toHaveTextContent('Not yet — the land is being prepared');
        fireEvent.click(byId('plot-start-preparing'));
        expect(byId('plot-start-prep-line')).toHaveTextContent('Preparation started: 16 Dec');
        expect(byId('plot-start-key')).toHaveTextContent('Preparation days');
    });
});
