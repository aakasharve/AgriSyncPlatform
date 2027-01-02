// @vitest-environment jsdom
/**
 * spec: r18-build-plan-2026-12-31 (Task W9.1, D-245; the approved boundary page, frame 2)
 *
 * Drawing on the map with live's tools in the new look: नकाशा हलवा / कोपरा टाका / कोपरा सरकवा, the area card on the map in
 * एकर and गुंठे, शेवटचा कोपरा काढा, सगळं पुसा (asks first) and झालं.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FIELD, fake, resetBoundaryWorld, tapMap } from './boundaryTestKit';

vi.mock('@react-google-maps/api', async () => (await import('./boundaryTestKit')).fakeGoogleMaps);
vi.mock('../../../../infrastructure/mapping/googleMapsConfig', async () => (await import('./boundaryTestKit')).fakeMapsConfig);

import { resetMapsRefusedForTests } from '../../../../infrastructure/mapping/mapAvailability';
import { BoundaryScreen } from '../BoundaryScreen';
import { boundaryWords } from '../boundaryWords';

const words = boundaryWords('mr');

const startDrawing = (onPlotComplete = vi.fn().mockResolvedValue(true)) => {
    render(<BoundaryScreen onPlotComplete={onPlotComplete} onDone={vi.fn()} />);
    fireEvent.click(screen.getByTestId('boundary-draw'));
    return onPlotComplete;
};

const count = () => screen.getByTestId('boundary-count').textContent;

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

describe('drawing on the map', () => {
    it('three tools switch the map\'s tool', () => {
        startDrawing();
        expect(screen.getByTestId('boundary-tool-pan')).toHaveTextContent('नकाशा हलवा');
        expect(screen.getByTestId('boundary-tool-add')).toHaveTextContent('कोपरा टाका');
        expect(screen.getByTestId('boundary-tool-move')).toHaveTextContent('कोपरा सरकवा');
        // Drawing starts with कोपरा टाका chosen: a tap drops a corner.
        expect(screen.getByTestId('boundary-tool-add')).toHaveAttribute('aria-pressed', 'true');
        tapMap(FIELD[0]);
        expect(count()).toBe('कोपरे: १');

        // नकाशा हलवा: a tap only moves the map.
        fireEvent.click(screen.getByTestId('boundary-tool-pan'));
        expect(screen.getByTestId('boundary-tool-pan')).toHaveAttribute('aria-pressed', 'true');
        tapMap(FIELD[1]);
        expect(count()).toBe('कोपरे: १');

        fireEvent.click(screen.getByTestId('boundary-tool-add'));
        tapMap(FIELD[1]);
        tapMap(FIELD[2]);
        expect(screen.getAllByTestId('map-corner')).toHaveLength(3);

        // कोपरा सरकवा: the shape can be dragged; a tap adds nothing.
        fireEvent.click(screen.getByTestId('boundary-tool-move'));
        expect(screen.getByTestId('map-shape-editable')).toBeInTheDocument();
        expect(screen.getByTestId('boundary-hint')).toHaveTextContent('कोपरा बोटाने धरून सरकवा');
        tapMap(FIELD[3]);
        expect(count()).toBe('कोपरे: ३');
        fake.moveCorner(2, FIELD[3]);
        fireEvent.click(screen.getByTestId('boundary-tool-add'));
        expect(screen.queryByTestId('map-shape-editable')).not.toBeInTheDocument();
        expect(count()).toBe('कोपरे: ३');
    });

    it('area card in एकर and गुंठे: a known field gives its area, and fewer than 3 corners show no area at all', () => {
        startDrawing();
        tapMap(FIELD[0]);
        tapMap(FIELD[1]);
        // Never a 0 and never a guess before the shape exists.
        expect(screen.queryByTestId('boundary-map-area')).not.toBeInTheDocument();
        expect(screen.getByTestId('boundary-screen').textContent).not.toMatch(/एकर|गुंठे/);

        tapMap(FIELD[2]);
        tapMap(FIELD[3]);
        // 100 m x 100 m = 10,000 m² = 2.47 acres = 98.8 guntha (acres x 40).
        const card = screen.getByTestId('boundary-map-area');
        expect(card).toHaveTextContent('क्षेत्र');
        expect(card).toHaveTextContent('२.४७ एकर');
        expect(card).toHaveTextContent('९८.८ गुंठे');
        expect(screen.getByTestId('boundary-hint')).toHaveTextContent('पुढच्या कोपऱ्यावर टॅप करा, सगळे झाले की “झालं” दाबा');
        expect(count()).toBe('कोपरे: ४');
    });

    it('सगळं पुसा asks first', () => {
        startDrawing();
        FIELD.slice(0, 3).forEach(tapMap);
        fireEvent.click(screen.getByTestId('boundary-clear'));
        expect(screen.getByTestId('boundary-discard')).toHaveTextContent('घेतलेले कोपरे पुसायचे?');
        fireEvent.click(screen.getByTestId('boundary-keep'));
        expect(count()).toBe('कोपरे: ३');

        fireEvent.click(screen.getByTestId('boundary-clear'));
        fireEvent.click(screen.getByTestId('boundary-discard-yes'));
        expect(count()).toBe('कोपरे: ०');
        // Still drawing: the tools stay.
        expect(screen.getByTestId('boundary-tool-add')).toBeInTheDocument();
    });

    it('शेवटचा कोपरा काढा removes one', () => {
        startDrawing();
        FIELD.slice(0, 3).forEach(tapMap);
        fireEvent.click(screen.getByTestId('boundary-undo'));
        expect(screen.getByTestId('boundary-undo')).toHaveTextContent('शेवटचा कोपरा काढा');
        expect(count()).toBe('कोपरे: २');
        expect(screen.queryByTestId('boundary-map-area')).not.toBeInTheDocument();
    });

    it('झालं goes to the result, and the drawn ring is saved as drawn', async () => {
        const onPlotComplete = startDrawing();
        expect(screen.getByTestId('boundary-finish')).toBeDisabled();
        FIELD.forEach(tapMap);
        fireEvent.click(screen.getByTestId('boundary-finish'));
        expect(screen.getByTestId('boundary-review')).toBeInTheDocument();
        expect(screen.getByTestId('boundary-measured')).toHaveTextContent('२.४७ एकर · ९८.८ गुंठे');
        expect(screen.getByTestId('boundary-accuracy')).toHaveTextContent(words.drawnOnMap);
        await act(async () => { fireEvent.click(screen.getByTestId('boundary-save')); });
        const [geoData, choice] = onPlotComplete.mock.calls[0];
        expect(geoData.source).toBe('map_drawn');
        expect(geoData.cornersMovedOnMap).toBeUndefined();
        expect(choice.points.every((p: { accuracyMeters: unknown }) => p.accuracyMeters === null)).toBe(true);
    });

    it('the back strip asks before throwing drawn corners away, then goes back to the start', () => {
        startDrawing();
        FIELD.slice(0, 2).forEach(tapMap);
        fireEvent.click(screen.getByTestId('boundary-back'));
        expect(screen.getByTestId('boundary-discard')).toHaveTextContent('घेतलेले कोपरे पुसायचे?');
        fireEvent.click(screen.getByTestId('boundary-discard-yes'));
        expect(screen.getByTestId('boundary-draw')).toBeInTheDocument();
        expect(screen.queryByTestId('boundary-tool-add')).not.toBeInTheDocument();
    });
});
