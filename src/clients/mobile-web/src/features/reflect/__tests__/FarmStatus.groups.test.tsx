// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane GRP-1b, register F305) - the आढावा picker offers one quick button per named group;
 * like the page's other quick buttons, a tap shows only those plots on the whole page. No group: nothing new is drawn.
 */
import React, { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FarmStatus } from '../overview/FarmStatus';
import { selectAll, type ReflectSelection } from '../overview/reflectSelection';
import { CROPS, crop, plot } from './reflectFixtures';

afterEach(cleanup);

const GRAPES = crop('grape', 'द्राक्ष', 'Grapes', 'bg-green-500', [
    plot('g1', 'G1', { groupName: 'वरचा भाग' }), plot('g2', 'G2'), plot('g3', 'G3', { groupName: 'वरचा भाग' }),
]);
const CANE = crop('cane', 'ऊस', 'Sugarcane', 'bg-pink-500', [plot('c1', 'S1')]);

const Harness: React.FC<{ onSel: (s: ReflectSelection) => void }> = ({ onSel }) => {
    const [sel, setSel] = useState<ReflectSelection>(() => selectAll([GRAPES, CANE]));
    return <FarmStatus crops={[GRAPES, CANE]} sel={sel} onSel={s => { setSel(s); onSel(s); }} />;
};

describe('the आढावा picker: named groups', () => {
    it('a tap on a group shows only that group\'s plots', () => {
        const onSel = vi.fn();
        render(<Harness onSel={onSel} />);
        const button = screen.getByTestId('farm-group-grape-group:वरचा भाग');
        expect(button).toHaveTextContent('वरचा भाग २');
        fireEvent.click(button);
        expect(onSel).toHaveBeenLastCalledWith({ crop: 'all', plotIds: ['g1', 'g3'] });
        expect(screen.getByTestId('farm-plot-g1')).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByTestId('farm-plot-g2')).toHaveAttribute('aria-pressed', 'false');
        expect(screen.getByTestId('farm-group-grape-group:वरचा भाग')).toHaveAttribute('aria-pressed', 'true');
    });

    it('a farm with no group draws no quick row in the picker', () => {
        render(<FarmStatus crops={CROPS} sel={selectAll(CROPS)} onSel={vi.fn()} />);
        expect(screen.queryByTestId('plot-quick-row')).toBeNull();
    });
});
