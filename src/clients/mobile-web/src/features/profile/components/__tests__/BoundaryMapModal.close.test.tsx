// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2)
 * The मागे strip (drawn by the boundary screen, which hands its first-step back to the modal) and the phone's Back ask
 * before they throw away corners. R18 W9: the name sits in the one title band; there is no cross at the top.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../../../context/components/PlotMap', () => ({
    PlotMap: ({ onUnsavedChange, onClose }: { onUnsavedChange?: (unsaved: boolean) => void; onClose?: () => void }) => (
        <>
            <button type="button" onClick={() => onUnsavedChange?.(true)}>corner</button>
            <button type="button" onClick={onClose}>strip-back</button>
        </>
    ),
}));

import { __resetBackStackForTests, dismissTopOverlay } from '../../../../core/navigation/backStack';
import { boundaryWords } from '../../../mapping/boundary/boundaryWords';
import { BoundaryMapModal } from '../BoundaryMapModal';

const words = boundaryWords('mr');
const show = () => {
    const onClose = vi.fn();
    render(<BoundaryMapModal headerCaption="द्राक्ष · प्लॉट ३" headerTitle="प्लॉटची हद्द" onClose={onClose} onDone={vi.fn()} onPlotComplete={vi.fn()} />);
    return onClose;
};

afterEach(() => {
    cleanup();
    __resetBackStackForTests();
});

describe('closing the boundary screen', () => {
    it('shows the name in the title band, the plot under it, and no cross', () => {
        show();
        expect(screen.getByTestId('title-band')).toBeInTheDocument();
        expect(screen.getByTestId('boundary-title')).toHaveTextContent('प्लॉटची हद्द');
        expect(screen.getByTestId('boundary-title-sub')).toHaveTextContent('द्राक्ष · प्लॉट ३');
        expect(screen.queryByLabelText(words.close)).not.toBeInTheDocument();
    });

    it('closes at once when nothing would be lost', () => {
        const onClose = show();
        fireEvent.click(screen.getByText('strip-back'));
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('asks first when corners would be lost, for the cross and for the phone\'s Back', () => {
        const onClose = show();
        fireEvent.click(screen.getByText('corner'));

        act(() => { dismissTopOverlay(); });
        expect(screen.getByTestId('boundary-close-ask')).toHaveTextContent(words.discardAsk);
        fireEvent.click(screen.getByTestId('boundary-close-no'));
        expect(screen.queryByTestId('boundary-close-ask')).not.toBeInTheDocument();

        fireEvent.click(screen.getByText('strip-back'));
        expect(onClose).not.toHaveBeenCalled();
        fireEvent.click(screen.getByTestId('boundary-close-yes'));
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});
