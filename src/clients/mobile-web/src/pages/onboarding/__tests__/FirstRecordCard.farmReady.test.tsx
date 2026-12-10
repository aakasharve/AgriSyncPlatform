// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane B1, 10 Dec) - the FARM READY screen (the approved drawing,
 * screen 8 of startup-new.cjs and "ready" of plot-v2.cjs): the congratulation and the farm's board, the first question, the
 * green "बोलायला सुरुवात करा", TWO DOORS - "नमुना पहा" and "तुमच्या शेतातला खरा प्लॉट जोडा" - and "नंतर सांगेन".
 *   - the sample door is drawn DISABLED with "लवकरच" until lane B2's tour is in the build (P5: missing, said so, never faked);
 *   - the real-plot door calls the shared `openAddPlot()` and tells the router;
 *   - "अभिनंदन!" only for a farm made in this first run; the board needs the farm's name;
 *   - one language at a time.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const h = vi.hoisted(() => ({ language: 'mr' as 'mr' | 'en', ready: false, openAddPlot: vi.fn(), startSampleTour: vi.fn() }));
vi.mock('../../../i18n/LanguageContext', () => ({
    useOptionalLanguage: () => ({ language: h.language, setLanguage: () => undefined, t: (k: string) => k }),
}));
vi.mock('../DawnScene', () => ({ default: () => null }));
vi.mock('../../../features/plots/plotDoors', () => ({ openAddPlot: h.openAddPlot, startSampleTour: h.startSampleTour }));
vi.mock('../../../features/onboarding/firstRun/farmReadyDoors', () => ({
    get SAMPLE_TOUR_READY() { return h.ready; },
}));
vi.mock('../../../features/context/components/FarmNameBoard', () => ({
    default: ({ farmName }: { farmName: string }) => <div data-testid="stub-board">{farmName}</div>,
}));

import FirstRecordCard from '../FirstRecordCard';

beforeEach(() => { h.language = 'mr'; h.ready = false; h.openAddPlot.mockReset(); h.startSampleTour.mockReset(); });
afterEach(cleanup);

const mount = (over: Partial<React.ComponentProps<typeof FirstRecordCard>> = {}) => {
    const props = { onStart: vi.fn(), onLater: vi.fn(), onAddPlot: vi.fn(), onSample: vi.fn(), doors: true, farmName: 'आर्वे शेती', congratulate: true, ...over };
    render(<FirstRecordCard {...props} />);
    return props;
};
const textOf = (id: string) => (screen.getByTestId(id).textContent ?? '').trim();

describe('farm ready: congratulation, board and the first question on ONE screen', () => {
    it('shows "अभिनंदन!", the farm board with the farm name, and the first question', () => {
        mount();
        expect(textOf('farm-ready-heading')).toBe('अभिनंदन!');
        expect(textOf('stub-board')).toBe('आर्वे शेती');
        expect(textOf('first-record-title')).toBe('आज शेतात काय काय केलं?');
        expect(textOf('first-record-line')).toBe('जसं आठवतंय, तसं सांगा. बाकी आम्ही करू.');
        expect(textOf('first-record-start')).toBe('बोलायला सुरुवात करा');
        expect(textOf('first-record-later')).toBe('नंतर सांगेन');
    });

    it('an owner who only signed in on a new phone is NOT congratulated, but still sees his farm board', () => {
        mount({ congratulate: false });
        expect(screen.queryByTestId('farm-ready-heading')).toBeNull();
        expect(textOf('stub-board')).toBe('आर्वे शेती');
    });

    it('without a farm name (a co-owner) it is the plain first-record card as before: no board, no doors', () => {
        mount({ farmName: undefined, congratulate: false, doors: false });
        expect(screen.queryByTestId('stub-board')).toBeNull();
        expect(screen.queryByTestId('farm-ready-heading')).toBeNull();
        expect(screen.queryByTestId('first-record-doors')).toBeNull();
        expect(textOf('first-record-title')).toBe('आज शेतात काय काय केलं?');
    });
});

describe('the two doors', () => {
    it('"नमुना पहा" is DISABLED and says "लवकरच" while the sample tour is not in the build; a tap does nothing', () => {
        const props = mount();
        const sample = screen.getByTestId('first-record-door-sample');
        expect(sample).toBeDisabled();
        expect(textOf('first-record-door-sample')).toContain('नमुना पहा');
        expect(textOf('first-record-door-sample-line')).toBe('लवकरच');
        fireEvent.click(sample);
        expect(h.startSampleTour).not.toHaveBeenCalled();
        expect(props.onSample).not.toHaveBeenCalled();
    });

    it('once the tour is in the build, the same door enables, starts it, and tells the router (which answers the card)', () => {
        h.ready = true;
        const props = mount();
        const sample = screen.getByTestId('first-record-door-sample');
        expect(sample).toBeEnabled();
        expect(textOf('first-record-door-sample-line')).toBe('प्लॉट कसा दिसतो ते बघा');
        fireEvent.click(sample);
        expect(h.startSampleTour).toHaveBeenCalledTimes(1);
        expect(props.onSample).toHaveBeenCalledTimes(1);
        expect(props.onAddPlot).not.toHaveBeenCalled();
        expect(h.openAddPlot).not.toHaveBeenCalled();
    });

    it('"तुमच्या शेतातला खरा प्लॉट जोडा" opens the add-plot flow through plotDoors and tells the router', () => {
        const props = mount();
        expect(textOf('first-record-door-plot')).toBe('तुमच्या शेतातला खरा प्लॉट जोडा');
        fireEvent.click(screen.getByTestId('first-record-door-plot'));
        expect(h.openAddPlot).toHaveBeenCalledTimes(1);
        expect(props.onAddPlot).toHaveBeenCalledTimes(1);
        expect(props.onStart).not.toHaveBeenCalled();
        expect(props.onLater).not.toHaveBeenCalled();
    });

    it('the green button and "नंतर सांगेन" are unchanged: they open neither door', () => {
        const props = mount();
        fireEvent.click(screen.getByTestId('first-record-start'));
        fireEvent.click(screen.getByTestId('first-record-later'));
        expect(props.onStart).toHaveBeenCalledTimes(1);
        expect(props.onLater).toHaveBeenCalledTimes(1);
        expect(h.openAddPlot).not.toHaveBeenCalled();
        expect(h.startSampleTour).not.toHaveBeenCalled();
    });
});

describe('one language at a time', () => {
    it('Marathi mode: no English letters anywhere on the screen', () => {
        mount();
        expect(screen.getByTestId('first-record-card').textContent).not.toMatch(/[A-Za-z]/);
    });

    it('English mode: no Devanagari anywhere on the screen (the board is stubbed with a Marathi name, so it is left out)', () => {
        h.language = 'en';
        mount({ farmName: 'Arve Farms' });
        expect(textOf('farm-ready-heading')).not.toMatch(/[ऀ-ॿ]/);
        for (const id of ['first-record-title', 'first-record-line', 'first-record-start', 'first-record-later', 'first-record-door-sample', 'first-record-door-plot']) {
            expect(textOf(id)).not.toMatch(/[ऀ-ॿ]/);
        }
        expect(textOf('first-record-door-sample-line')).toBe('Coming soon');
    });
});
