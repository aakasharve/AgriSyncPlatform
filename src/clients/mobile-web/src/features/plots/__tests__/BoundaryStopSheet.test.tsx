// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day 10 Dec, lane B2) - the stop sheet of a spoken record on a plot with no
 * boundary, as the approved drawing has it: "आधी G2 ची हद्द आखा", the reason, "हद्द आखा", "आत्ता शेतात नाही · संपूर्ण शेतावर बोला", "मागे".
 */
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BoundaryStopSheet } from '../BoundaryStopSheet';
import { announceBoundaryStop, clearBoundaryStop, currentBoundaryStop } from '../boundaryStop';
import { PLOTS_DOOR_EVENT, settleDoor, type PlotsDoor } from '../plotDoors';

// The language the screen is in (a module mock, as the other screen tests do): Marathi unless a test says English.
let screenLanguage: 'mr' | 'en' = 'mr';
vi.mock('../../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: screenLanguage, setLanguage: () => undefined, t: (k: string) => k }),
    useOptionalLanguage: () => ({ language: screenLanguage, setLanguage: () => undefined, t: (k: string) => k }),
}));

const PLOT = { cropId: 'c1', plotId: 'p2', plotName: 'G2' };
const mount = (language: 'mr' | 'en' = 'mr') => { screenLanguage = language; return render(<BoundaryStopSheet />); };

beforeEach(() => { clearBoundaryStop(); settleDoor(); });
afterEach(() => cleanup());

describe('BoundaryStopSheet', () => {
    it('shows nothing when there is no stop', () => {
        mount();
        expect(screen.queryByTestId('boundary-stop')).toBeNull();
    });

    it('names the plot and the reason, in the drawing\'s words, with both ways on and a back', () => {
        mount();
        act(() => announceBoundaryStop({ plots: [PLOT], saveOnWholeFarm: async () => true }));
        expect(screen.getByTestId('boundary-stop')).toHaveTextContent('आधी G2 ची हद्द आखा');
        expect(screen.getByTestId('boundary-stop')).toHaveTextContent('हद्दीशिवाय या प्लॉटवर नोंद होत नाही आणि हवामान लागत नाही.');
        expect(screen.getByTestId('boundary-stop-draw')).toHaveTextContent('हद्द आखा');
        expect(screen.getByTestId('boundary-stop-farm')).toHaveTextContent('आत्ता शेतात नाही · संपूर्ण शेतावर बोला');
        expect(screen.getByTestId('boundary-stop-back')).toHaveTextContent('मागे');
    });

    it('names every plot when more than one has no boundary', () => {
        mount();
        act(() => announceBoundaryStop({ plots: [PLOT, { cropId: 'c1', plotId: 'p3', plotName: 'G3' }], saveOnWholeFarm: async () => true }));
        expect(screen.getByTestId('boundary-stop')).toHaveTextContent('आधी G2, G3 ची हद्द आखा');
    });

    it('(a) "हद्द आखा" asks for that plot\'s boundary walk and closes the sheet', () => {
        const seen: PlotsDoor[] = [];
        const listen = (e: Event) => seen.push((e as CustomEvent<PlotsDoor>).detail);
        window.addEventListener(PLOTS_DOOR_EVENT, listen);
        mount();
        act(() => announceBoundaryStop({ plots: [PLOT], saveOnWholeFarm: async () => true }));
        fireEvent.click(screen.getByTestId('boundary-stop-draw'));
        window.removeEventListener(PLOTS_DOOR_EVENT, listen);
        expect(seen).toEqual([{ kind: 'drawBoundary', cropId: 'c1', plotId: 'p2' }]);
        expect(currentBoundaryStop()).toBeNull();
        expect(screen.queryByTestId('boundary-stop')).toBeNull();
    });

    it('(b) one tap saves on the whole farm (shows it is saving), and the sheet closes when it is written', async () => {
        let finish: (v: boolean) => void = () => undefined;
        const save = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; }));
        mount();
        act(() => announceBoundaryStop({ plots: [PLOT], saveOnWholeFarm: save }));
        fireEvent.click(screen.getByTestId('boundary-stop-farm'));
        expect(save).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('boundary-stop-farm')).toBeDisabled();
        expect(screen.getByTestId('boundary-stop-farm')).toHaveTextContent('जतन करत आहे…');
        // a second tap while it is saving never starts a second save
        fireEvent.click(screen.getByTestId('boundary-stop-farm'));
        expect(save).toHaveBeenCalledTimes(1);
        await act(async () => { finish(true); });
        await waitFor(() => expect(screen.queryByTestId('boundary-stop')).toBeNull());
    });

    it('(b) a save that wrote nothing says so and keeps both ways on (never a silent close)', async () => {
        mount();
        act(() => announceBoundaryStop({ plots: [PLOT], saveOnWholeFarm: async () => false }));
        fireEvent.click(screen.getByTestId('boundary-stop-farm'));
        await waitFor(() => expect(screen.getByTestId('boundary-stop-error')).toHaveTextContent('जतन झालं नाही. पुन्हा प्रयत्न करा.'));
        expect(screen.getByTestId('boundary-stop-draw')).not.toBeDisabled();
        expect(screen.getByTestId('boundary-stop-farm')).not.toBeDisabled();
    });

    it('"मागे" closes the sheet and saves nothing', () => {
        const save = vi.fn(async () => true);
        mount();
        act(() => announceBoundaryStop({ plots: [PLOT], saveOnWholeFarm: save }));
        fireEvent.click(screen.getByTestId('boundary-stop-back'));
        expect(save).not.toHaveBeenCalled();
        expect(screen.queryByTestId('boundary-stop')).toBeNull();
    });

    it('English mode shows English only', () => {
        mount('en');
        act(() => announceBoundaryStop({ plots: [PLOT], saveOnWholeFarm: async () => true }));
        const text = screen.getByTestId('boundary-stop').textContent ?? '';
        expect(text).toContain('Draw the boundary of G2 first');
        expect(/[ऀ-ॿ]/.test(text)).toBe(false);
    });
});
