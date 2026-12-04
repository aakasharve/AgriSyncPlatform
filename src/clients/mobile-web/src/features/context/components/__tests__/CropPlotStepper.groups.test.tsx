// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane GRP-1b, founder pick "Log = number grid + quick buttons"; register F305) - the
 * log's plot question (and so planning, task done and the place picker) offers one quick button per named group of a chosen crop. A tap
 * chooses exactly that group's plots of that crop. A farm with no group sees exactly what it saw before.
 */
import '@testing-library/jest-dom/vitest';
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import CropPlotStepper, { type StepperCrop } from '../CropPlotStepper';

afterEach(cleanup);

const plots = (prefix: string, n: number, groups: Record<number, string> = {}) =>
    Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i + 1}`, name: `${prefix.toUpperCase()}${i + 1}`, ...(groups[i + 1] ? { groupName: groups[i + 1] } : {}) }));
const crop = (id: string, name: string, list: ReturnType<typeof plots>): StepperCrop => ({ id, name, iconName: 'Grape', color: 'bg-green-500', plots: list });

let latest: Record<string, string[]> = {};
const Harness: React.FC<{ crops: StepperCrop[]; chosen: string[] }> = ({ crops, chosen }) => {
    const [cropIds, setCrops] = useState(chosen);
    const [byCrop, setPlots] = useState<Record<string, string[]>>(Object.fromEntries(chosen.map(c => [c, [] as string[]])));
    latest = byCrop;
    return <CropPlotStepper crops={crops} selectedCrops={cropIds} selectedPlots={byCrop} step="plot" onSelectionChange={(c, p) => { setCrops(c); setPlots(p); }} />;
};
const pressed = (id: string) => screen.getByTestId(id).getAttribute('aria-pressed');

describe('group quick buttons in the log\'s plot question', () => {
    it('chips (a few plots): the group is one quick button; a tap chooses its plots and no other', () => {
        render(<Harness crops={[crop('grape', 'द्राक्ष', plots('g', 3, { 1: 'वरचा भाग', 2: 'वरचा भाग' }))]} chosen={['grape']} />);
        const button = screen.getByTestId('flow-quick-group:वरचा भाग');
        expect(button).toHaveTextContent('वरचा भाग २');
        expect(button).toHaveAttribute('aria-pressed', 'false');
        fireEvent.click(button);
        expect(latest.grape).toEqual(['g1', 'g2']);
        expect(pressed('flow-plot-g1')).toBe('true');
        expect(pressed('flow-plot-g3')).toBe('false');
        expect(pressed('flow-quick-group:वरचा भाग')).toBe('true');
    });

    it('the number grid (many plots) shows the group with its other quick buttons', () => {
        render(<Harness crops={[crop('grape', 'द्राक्ष', plots('g', 8, { 2: 'विहीर', 5: 'विहीर', 8: 'विहीर' }))]} chosen={['grape']} />);
        fireEvent.click(screen.getByTestId('flow-quick-group:विहीर'));
        expect(latest.grape).toEqual(['g2', 'g5', 'g8']);
    });

    it('two crops on screen: each crop\'s group chooses only inside its own crop', () => {
        render(<Harness crops={[
            crop('grape', 'द्राक्ष', plots('g', 3, { 1: 'वरचा' })),
            crop('cane', 'ऊस', plots('c', 2, { 2: 'वरचा' })),
        ]} chosen={['grape', 'cane']} />);
        fireEvent.click(screen.getByTestId('flow-plot-g3'));
        fireEvent.click(screen.getByTestId('flow-quick-cane-group:वरचा'));
        expect(latest).toEqual({ grape: ['g3'], cane: ['c2'] });
    });

    it('nothing is chosen for him, and a farm with no group draws no quick row at all', () => {
        render(<Harness crops={[crop('grape', 'द्राक्ष', plots('g', 3))]} chosen={['grape']} />);
        expect(screen.queryByTestId('plot-quick-row')).toBeNull();
        expect(latest.grape).toEqual([]);
    });
});
