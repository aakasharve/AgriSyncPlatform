// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2)
 * The cross and the phone's Back ask before they throw away corners.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../../../context/components/PlotMap', () => ({
    PlotMap: ({ onUnsavedChange }: { onUnsavedChange?: (unsaved: boolean) => void }) => (
        <button type="button" onClick={() => onUnsavedChange?.(true)}>corner</button>
    ),
}));

import { __resetBackStackForTests, dismissTopOverlay } from '../../../../core/navigation/backStack';
import { boundaryWords } from '../../../mapping/boundary/boundaryWords';
import { BoundaryMapModal } from '../BoundaryMapModal';

const words = boundaryWords('mr');
const show = () => {
    const onClose = vi.fn();
    render(<BoundaryMapModal headerCaption="c" headerTitle="t" onClose={onClose} onDone={vi.fn()} onPlotComplete={vi.fn()} />);
    return onClose;
};

afterEach(() => {
    cleanup();
    __resetBackStackForTests();
});

describe('closing the boundary screen', () => {
    it('closes at once when nothing would be lost', () => {
        const onClose = show();
        fireEvent.click(screen.getByLabelText(words.close));
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('asks first when corners would be lost, for the cross and for the phone\'s Back', () => {
        const onClose = show();
        fireEvent.click(screen.getByText('corner'));

        act(() => { dismissTopOverlay(); });
        expect(screen.getByTestId('boundary-close-ask')).toHaveTextContent(words.discardAsk);
        fireEvent.click(screen.getByTestId('boundary-close-no'));
        expect(screen.queryByTestId('boundary-close-ask')).not.toBeInTheDocument();

        fireEvent.click(screen.getByLabelText(words.close));
        expect(onClose).not.toHaveBeenCalled();
        fireEvent.click(screen.getByTestId('boundary-close-yes'));
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});
