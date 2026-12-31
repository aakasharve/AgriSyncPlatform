// @vitest-environment jsdom
/**
 * spec: r18-build-plan-2026-12-31 (Task W9.2, D-245; the approved boundary page, frames 3, 4 and 5b; doctrine P4)
 *
 * Walking: each corner says how good the phone's reading was in a plain word (अचूक / थोडं कमी अचूक, metres in small type),
 * a reading worse than 20 m is still refused. When the map has loaded, one walked corner can be fixed on the map: its old
 * place stays as a dashed ring "आधी इथे होता", it is marked नकाशावर सुधारला, पूर्वीसारखा करा puts it back, and it is saved
 * as a corner placed on the map (no accuracy, no time) while the ring stays a walked one.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FIELD, fake, resetBoundaryWorld, walkTo } from './boundaryTestKit';

vi.mock('@react-google-maps/api', async () => (await import('./boundaryTestKit')).fakeGoogleMaps);
vi.mock('../../../../infrastructure/mapping/googleMapsConfig', async () => (await import('./boundaryTestKit')).fakeMapsConfig);

import { resetMapsRefusedForTests } from '../../../../infrastructure/mapping/mapAvailability';
import { BoundaryScreen, CORNER_GATHER_MS } from '../BoundaryScreen';
import { boundaryWords } from '../boundaryWords';

const words = boundaryWords('mr');
const chip = (n: number) => screen.getByTestId('boundary-corner-list').querySelectorAll('li')[n - 1];
/** Where corner 3 really is: a few metres from where the phone put it. */
const REAL_CORNER_3 = { lat: 20.0009, lng: 74.00094 };

const walkTheField = async (onPlotComplete = vi.fn().mockResolvedValue(true)) => {
    render(<BoundaryScreen onPlotComplete={onPlotComplete} onDone={vi.fn()} />);
    fireEvent.click(screen.getByTestId('boundary-walk'));
    for (const corner of FIELD) await walkTo(corner, 5, CORNER_GATHER_MS);
    return onPlotComplete;
};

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

describe('walking the corners', () => {
    it('8 m says अचूक, 15 m says थोडं कमी अचूक, 25 m is refused', async () => {
        render(<BoundaryScreen onPlotComplete={vi.fn()} />);
        fireEvent.click(screen.getByTestId('boundary-walk'));
        await walkTo(FIELD[0], 8, CORNER_GATHER_MS);
        await walkTo(FIELD[1], 15, CORNER_GATHER_MS);

        expect(chip(1)).toHaveTextContent('अचूक');
        expect(chip(1)).not.toHaveTextContent('कमी');
        expect(chip(1)).toHaveTextContent('±८ मी');
        expect(chip(2)).toHaveTextContent('थोडं कमी अचूक');
        expect(chip(2)).toHaveTextContent('±१५ मी');

        await walkTo(FIELD[2], 25, CORNER_GATHER_MS);
        expect(screen.getByTestId('boundary-message')).toHaveTextContent(words.poor(25));
        expect(screen.getByTestId('boundary-count')).toHaveTextContent('कोपरे: २');
    });
});

describe('fixing one walked corner on the map', () => {
    it('moving a walked corner shows the old place and can be undone', async () => {
        await walkTheField();
        expect(screen.getByTestId('boundary-fix')).toHaveTextContent('नकाशावर एखादा कोपरा सुधारा');
        fireEvent.click(screen.getByTestId('boundary-fix'));
        expect(screen.getByTestId('map-shape-editable')).toBeInTheDocument();
        expect(screen.getByTestId('boundary-map-label')).toHaveTextContent('कोपरा बोटाने धरून सरकवा');
        expect(screen.getByTestId('boundary-put-back')).toBeDisabled();

        fake.moveCorner(2, REAL_CORNER_3);

        expect(chip(3)).toHaveTextContent('नकाशावर सुधारला');
        expect(chip(1)).toHaveTextContent('अचूक');
        expect(screen.getByTestId('boundary-message')).toHaveTextContent('कोपरा ३ नकाशावर सरकवला. बाकी कोपरे चालत घेतलेलेच राहिले.');
        const old = screen.getByTestId('map-overlay');
        expect(old).toHaveTextContent('आधी इथे होता');
        expect(Number(old.getAttribute('data-lat'))).toBe(FIELD[2].lat);
        expect(Number(old.getAttribute('data-lng'))).toBe(FIELD[2].lng);

        fireEvent.click(screen.getByTestId('boundary-put-back'));
        expect(screen.getByTestId('boundary-put-back')).toHaveTextContent('पूर्वीसारखा करा');
        expect(chip(3)).toHaveTextContent('अचूक');
        expect(chip(3)).not.toHaveTextContent('नकाशावर सुधारला');
        expect(screen.queryByTestId('map-overlay')).not.toBeInTheDocument();
        // The shape on the map is the walked one again.
        expect(fake.shape[2]).toEqual(FIELD[2]);
    });

    it('saved corner has no accuracy, ring stays gps_walk', async () => {
        const onPlotComplete = await walkTheField();
        fireEvent.click(screen.getByTestId('boundary-fix'));
        fake.moveCorner(2, REAL_CORNER_3);
        fireEvent.click(screen.getByTestId('boundary-finish'));
        expect(screen.getByTestId('boundary-accuracy')).toHaveTextContent('अचूक · ±५ मी');
        await act(async () => { fireEvent.click(screen.getByTestId('boundary-save')); });

        const [geoData, choice] = onPlotComplete.mock.calls[0];
        expect(choice.source).toBe('gps_walk');
        expect(geoData.source).toBe('gps_walk');
        expect(choice.points[2]).toEqual({ lat: REAL_CORNER_3.lat, lng: REAL_CORNER_3.lng, accuracyMeters: null, capturedAtUtc: null });
        expect(choice.points[0]).toMatchObject({ lat: FIELD[0].lat, lng: FIELD[0].lng, accuracyMeters: 5 });
        expect(choice.points[0].capturedAtUtc).toEqual(expect.any(String));
        expect(geoData.cornersMovedOnMap).toEqual([2]);
        // The worst corner the phone READ; the moved one has no reading and is not counted.
        expect(geoData.accuracyMeters).toBe(5);
    });

    it('no map: no fix link', async () => {
        resetBoundaryWorld(false);
        await walkTheField();
        expect(screen.getByTestId('boundary-sketch')).toBeInTheDocument();
        expect(screen.getByTestId('boundary-count')).toHaveTextContent('कोपरे: ४');
        expect(screen.queryByTestId('boundary-fix')).not.toBeInTheDocument();
    });
});
