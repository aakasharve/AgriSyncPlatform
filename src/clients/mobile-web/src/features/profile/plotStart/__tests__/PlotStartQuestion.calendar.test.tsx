// @vitest-environment jsdom
/**
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L4, P1 approved as drawn, founder 16 Dec)
 *
 * Step 3 of the add-plot wizard: a blue box says why the crop's day 1 is asked, and "आधी केली" opens an in-page month calendar
 * (Marathi months, weekdays, digits; months back to the earliest day; no future days; today outlined; the tapped day is दिवस १).
 */
import '@testing-library/jest-dom/vitest';
import React, { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import PlotStartQuestion, { type PlotStartMode } from '../PlotStartQuestion';
import { dayCountOn, earliestPlantingDate, plantingDateProblem, type PlantingWordKey } from '../plotStartChoice';

const TODAY = '2026-11-19';

function Harness({ language = 'mr', wordKey = 'PRUNING' }: { language?: string; wordKey?: PlantingWordKey }) {
    const [mode, setMode] = useState<PlotStartMode>(null);
    const [key, setKey] = useState('');
    const problem = mode === 'earlier' && key ? plantingDateProblem(key, TODAY) : null;
    const chosen = mode === 'today' ? TODAY : mode === 'earlier' && key && !problem ? key : null;
    return (
        <PlotStartQuestion
            language={language} wordKey={wordKey} mode={mode} onMode={setMode} earlierKey={key} onEarlierKey={setKey}
            minKey={earliestPlantingDate(TODAY)} maxKey={TODAY} todayKey={TODAY} problem={problem}
            dayCount={chosen ? dayCountOn(chosen, TODAY) : null} checked={null}
        />
    );
}
const byId = (id: string) => screen.getByTestId(id);

describe('PlotStartQuestion: why box and calendar (P1)', () => {
    afterEach(cleanup);

    it('the blue box explains why day 1 is asked, in the crop\'s own act word, before the question', () => {
        render(<Harness wordKey="PRUNING" />);
        const why = byId('plot-start-why');
        expect(why).toHaveTextContent('पिकाचा दिवस १ का लागतो?');
        expect(why).toHaveTextContent('ज्या दिवशी छाटणी केली, तो पिकाचा दिवस १');
        expect(why).toHaveTextContent('खत, फवारणी');
        expect(why.compareDocumentPosition(byId('plot-start-question')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('no calendar until "आधी केली"; then a Marathi month with weekday row, nothing picked', () => {
        render(<Harness />);
        expect(screen.queryByTestId('plot-start-cal')).toBeNull();
        fireEvent.click(byId('plot-start-earlier'));
        expect(byId('plot-start-cal-title')).toHaveTextContent('नोव्हेंबर २०२६');
        for (const wd of ['रवि', 'सोम', 'मंगळ', 'बुध', 'गुरु', 'शुक्र', 'शनि']) expect(byId('plot-start-cal')).toHaveTextContent(wd);
        expect(screen.queryByTestId('plot-start-date')).toBeNull();
        expect(screen.queryByTestId('plot-start-day')).toBeNull();
    });

    it('future days cannot be tapped, today is outlined and named आज', () => {
        render(<Harness />);
        fireEvent.click(byId('plot-start-earlier'));
        expect(byId('plot-start-cal-2026-11-20')).toBeDisabled();
        expect(byId('plot-start-cal-2026-11-19')).not.toBeDisabled();
        expect(byId('plot-start-cal-2026-11-19').getAttribute('data-today')).toBe('true');
        expect(byId('plot-start-cal-2026-11-19')).toHaveTextContent('आज');
        expect(byId('plot-start-cal-next')).toBeDisabled();
    });

    it('the tapped day is marked दिवस १, today shows its day number, and a line says so', () => {
        render(<Harness />);
        fireEvent.click(byId('plot-start-earlier'));
        fireEvent.click(byId('plot-start-cal-2026-11-09'));
        expect(byId('plot-start-cal-2026-11-09')).toHaveTextContent('दिवस १');
        expect(byId('plot-start-cal-2026-11-09').getAttribute('data-day1')).toBe('true');
        expect(byId('plot-start-cal-2026-11-19')).toHaveTextContent('दिवस ११');
        expect(byId('plot-start-day')).toHaveTextContent('छाटणी: ९ नोव्हें · आज पिकाचा दिवस ११');
    });

    it('months go back with ‹ and stop at the earliest day (three years back)', () => {
        render(<Harness />);
        fireEvent.click(byId('plot-start-earlier'));
        fireEvent.click(byId('plot-start-cal-prev'));
        expect(byId('plot-start-cal-title')).toHaveTextContent('ऑक्टोबर २०२६');
        fireEvent.click(byId('plot-start-cal-2026-10-12'));
        expect(byId('plot-start-day')).toHaveTextContent('आज पिकाचा दिवस ३९');
        for (let i = 0; i < 40; i++) {
            const prev = byId('plot-start-cal-prev') as HTMLButtonElement;
            if (prev.disabled) break;
            fireEvent.click(prev);
        }
        expect(byId('plot-start-cal-title')).toHaveTextContent('नोव्हेंबर २०२३');
        expect(byId('plot-start-cal-prev')).toBeDisabled();
        expect(byId('plot-start-cal-2023-11-18')).toBeDisabled();
        expect(byId('plot-start-cal-2023-11-19')).not.toBeDisabled();
    });

    it('"आज" shows the same line without a calendar; English twin reads in English', () => {
        render(<Harness language="en" wordKey="SOWING" />);
        expect(byId('plot-start-why')).toHaveTextContent('Why does the crop need a day 1?');
        fireEvent.click(byId('plot-start-today'));
        expect(screen.queryByTestId('plot-start-cal')).toBeNull();
        expect(byId('plot-start-day')).toHaveTextContent('Sowing: 19 Nov · today is day 1 of the crop');
        fireEvent.click(byId('plot-start-earlier'));
        expect(byId('plot-start-cal-title')).toHaveTextContent('November 2026');
    });
});
