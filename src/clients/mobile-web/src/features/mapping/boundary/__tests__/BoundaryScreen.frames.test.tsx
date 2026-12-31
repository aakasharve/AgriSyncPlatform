// @vitest-environment jsdom
/**
 * spec: r18-build-plan-2026-12-31 (Task W9.3, D-245; the approved boundary page, frames 1, 5a, 6 and 7; doctrine P4)
 *
 * The words of the start, finished and saved-boundary screens exactly as drawn, with the map and without it. The finished
 * screen has no मंजूर / पक्कं: he saves his own measurement, and the plot's area changes only if he ticks the box.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FIELD, gps, resetBoundaryWorld, walkTo } from './boundaryTestKit';

vi.mock('@react-google-maps/api', async () => (await import('./boundaryTestKit')).fakeGoogleMaps);
vi.mock('../../../../infrastructure/mapping/googleMapsConfig', async () => (await import('./boundaryTestKit')).fakeMapsConfig);

import type { PlotGeoData } from '../../../../domain/types/farm.types';
import { resetMapsRefusedForTests } from '../../../../infrastructure/mapping/mapAvailability';
import { BoundaryScreen, CORNER_GATHER_MS } from '../BoundaryScreen';

const saved = (over: Partial<PlotGeoData>): PlotGeoData => ({
    boundary: FIELD.map(p => ({ lat: p.lat, lng: p.lng })),
    center: { lat: 20.00045, lng: 74.00048 },
    calculatedAreaAcres: 1.04,
    drawnAt: '2026-12-30T05:00:00.000Z',
    ...over,
});

beforeEach(() => {
    vi.useFakeTimers();
    resetMapsRefusedForTests();
    resetBoundaryWorld(true);
});

afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('frame 1: start', () => {
    it('start frame both choices and my place', () => {
        gps.accuracy = 4;
        const onClose = vi.fn();
        render(<BoundaryScreen onPlotComplete={vi.fn()} onClose={onClose} />);

        const place = screen.getByTestId('boundary-position');
        expect(place).toHaveTextContent('तुम्ही इथे आहात');
        expect(screen.getByTestId('boundary-position-word')).toHaveTextContent('अचूक');
        expect(screen.getByTestId('boundary-position-word')).toHaveTextContent('±४ मी');
        expect(screen.getByTestId('boundary-centre')).toHaveTextContent('मी कुठे आहे');

        expect(screen.getByTestId('boundary-ask')).toHaveTextContent('हद्द कशी घ्यायची?');
        const draw = screen.getByTestId('boundary-draw');
        expect(draw).toBeEnabled();
        expect(draw).toHaveTextContent('नकाशावर आखा');
        expect(draw).toHaveTextContent('शेत नकाशावर ओळखता येत असेल तेव्हा');
        const walk = screen.getByTestId('boundary-walk');
        expect(walk).toHaveTextContent('शेतात चालत मोजा');
        expect(walk).toHaveTextContent('शेतात असताना, नेट नसलं तरी चालतं');

        // Leaving is the one back strip, never a hand-made arrow.
        expect(screen.getByTestId('boundary-back')).toHaveTextContent('मागे');
        fireEvent.click(screen.getByTestId('boundary-back'));
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});

describe('frame 6: finished', () => {
    it('finished frame words and an unticked area box', async () => {
        render(<BoundaryScreen onPlotComplete={vi.fn()} offerUseAsPlotArea recordedAreaAcres={1} />);
        fireEvent.click(screen.getByTestId('boundary-walk'));
        await walkTo(FIELD[0], 3, CORNER_GATHER_MS);
        await walkTo(FIELD[1], 5, CORNER_GATHER_MS);
        await walkTo(FIELD[2], 7, CORNER_GATHER_MS);
        fireEvent.click(screen.getByTestId('boundary-finish'));

        expect(screen.getByTestId('boundary-measured')).toHaveTextContent('मोजलेलं क्षेत्र');
        expect(screen.getByTestId('boundary-recorded')).toHaveTextContent('नोंदीतलं प्लॉटचं क्षेत्र');
        expect(screen.getByTestId('boundary-recorded')).toHaveTextContent('१.०० एकर · ४० गुंठे');
        expect(screen.getByTestId('boundary-accuracy')).toHaveTextContent('कोपऱ्यांची अचूकता');
        expect(screen.getByTestId('boundary-accuracy')).toHaveTextContent('अचूक · ±३ ते ±७ मी');
        expect(screen.getByTestId('boundary-review')).toHaveTextContent('फोनच्या मोजणीत काही मीटरचा फरक असू शकतो. ही सरकारी मोजणी नाही.');

        const tick = screen.getByTestId('boundary-use-area');
        expect(tick).toHaveAttribute('aria-checked', 'false');
        expect(tick).toHaveTextContent('मोजलेलं क्षेत्र या प्लॉटचं क्षेत्र म्हणून वापरा');
        expect(tick).toHaveTextContent('टिक केली तरच नोंदीतलं क्षेत्र बदलेल');
        expect(screen.getByTestId('boundary-save')).toHaveTextContent('जतन करा');
        expect(screen.getByTestId('boundary-screen').textContent).not.toMatch(/मंजूर|पक्कं/);
    });
});

describe('frame 7: the plot already has a boundary', () => {
    it('existing walked boundary marks the corner fixed on the map', () => {
        render(<BoundaryScreen onPlotComplete={vi.fn()} existingGeoData={saved({ source: 'gps_walk', cornersMovedOnMap: [2] })} />);
        expect(screen.getByTestId('boundary-saved-line')).toHaveTextContent('आत्ताची हद्द: १.०४ एकर · ४१.६ गुंठे');
        expect(screen.getByTestId('boundary-saved-how')).toHaveTextContent('चालत मोजलं');
        const fixed = screen.getAllByTestId('boundary-saved-fixed');
        expect(fixed).toHaveLength(1);
        expect(fixed[0]).toHaveTextContent('३');
        expect(fixed[0]).toHaveTextContent('नकाशावर सुधारला');
        expect(screen.getByTestId('boundary-ask')).toHaveTextContent('हद्द बदला');
        expect(screen.getByTestId('boundary-draw')).toHaveTextContent('नकाशावर आखा');
        expect(screen.getByTestId('boundary-walk')).toHaveTextContent('शेतात चालत मोजा');
        expect(screen.getByTestId('boundary-adjust')).toHaveTextContent('आत्ताची हद्द सुधारा');
    });

    it('a boundary drawn on the map says so, and marks no corner', () => {
        render(<BoundaryScreen onPlotComplete={vi.fn()} existingGeoData={saved({ source: 'map_drawn' })} />);
        expect(screen.getByTestId('boundary-saved-how')).toHaveTextContent('नकाशावर आखलेला');
        expect(screen.queryByTestId('boundary-saved-fixed')).not.toBeInTheDocument();
    });
});

describe('frame 5a: no map', () => {
    it('no map greys drawing with the reason', () => {
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
        render(<BoundaryScreen onPlotComplete={vi.fn()} />);
        expect(screen.getByTestId('boundary-map-note')).toHaveTextContent('नकाशा उघडत नाही. कोपरे रेषांनी दाखवले आहेत.');
        const draw = screen.getByTestId('boundary-draw');
        expect(draw).toBeDisabled();
        expect(draw).toHaveTextContent('नकाशावर आखा');
        expect(draw).toHaveTextContent('यासाठी नेट लागतं. आत्ता नकाशा उघडत नाही.');
        expect(screen.getByTestId('boundary-walk')).toBeEnabled();
        // Never a blank map: the squared sheet with north and his dot.
        const sheet = screen.getByTestId('boundary-sketch');
        expect(sheet).toHaveTextContent('उत्तर');
        expect(sheet).toHaveTextContent('कोपऱ्यावर जा आणि बटण दाबा');
        expect(screen.getByTestId('boundary-sketch-me')).toBeInTheDocument();
        expect(screen.queryByTestId('google-map')).not.toBeInTheDocument();
        expect(screen.queryByTestId('boundary-centre')).not.toBeInTheDocument();
    });
});
