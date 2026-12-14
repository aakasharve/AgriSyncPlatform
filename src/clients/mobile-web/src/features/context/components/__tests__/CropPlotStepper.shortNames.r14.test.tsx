// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 B3; founder round 1, answer 8 = A: "crop name once on top; boxes show G1, G2,
 * G3…") — compare's plot picker (the classic look) showed "द्रा…" fifteen times: plots named "द्राक्ष G1".."द्राक्ष G15" in 3-column boxes,
 * each name cut. Now each box shows its short name (`plotShortName`, display only: the stored name never changes), a long name wraps
 * instead of being cut, and the crop is named ONCE on the screen (merge-gate ruling 14 Dec, the approved picture "द्राक्ष · प्लॉट निवडा"
 * then G1 G2 G3): one crop chosen = the strip on top names it and the list has no header; two or more crops = one header per crop over
 * its plots. The farm's stored order is kept.
 */
import React, { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import CropSelector from '../CropSelector';
import type { StepperExtras } from '../CropPlotStepper';
import type { CropProfile } from '../../../../types';

const crop = (id: string, name: string, iconName: string, color: string, plots: string[]) =>
    ({ id, name, iconName, color, plots: plots.map((n, i) => ({ id: `${id}-${i + 1}`, name: n })) }) as unknown as CropProfile;
const grapes = (n: number) => crop('grape', 'द्राक्ष', 'Grape', 'bg-green-500', Array.from({ length: n }, (_, i) => `द्राक्ष G${i + 1}`));
/** Compare's own flags: the page that draws the classic look. */
const COMPARE: StepperExtras = { hideEntireFarm: true, hideAddCrop: true, calmRings: true };

afterEach(cleanup);

const Harness: React.FC<{ crops: CropProfile[]; first: string[]; stepper?: StepperExtras; onChange?: (c: string[], p: Record<string, string[]>) => void }> = ({ crops, first, stepper, onChange }) => {
    const [sel, setSel] = useState<string[]>(first);
    const [plots, setPlots] = useState<Record<string, string[]>>(Object.fromEntries(first.map(id => [id, []])));
    return (
        <CropSelector mode="log" layout="stepper" crops={crops} selectedCrops={sel} selectedPlots={plots}
            onSelectionChange={(c, p) => { setSel(c); setPlots(p); onChange?.(c, p); }}
            stepper={{ footer: <div data-testid="the-mic" />, ...stepper }} />
    );
};
const label = (plotTestId: string) => screen.getByTestId(plotTestId).querySelector('[data-part="name"]') as HTMLElement;
const count = (text: string, word: string) => text.split(word).length - 1;

describe('compare\'s plot picker: crop once on top, boxes say G1, G2 …', () => {
    it('15 plots "द्राक्ष G1".."द्राक्ष G15" show G1..G15', () => {
        render(<Harness crops={[grapes(15)]} first={['grape']} stepper={COMPARE} />);
        for (let k = 1; k <= 15; k++) {
            expect(label(`flow-plot-grape-${k}`)).toHaveTextContent(new RegExp(`^G${k}$`));
            expect(screen.getByTestId(`flow-plot-grape-${k}`).textContent).not.toMatch(/द्राक्ष/);
        }
    });

    it('compare with one crop of 15 plots shows the crop name exactly once in the whole stepper (strip included) and boxes G1..G15', () => {
        render(<Harness crops={[grapes(15)]} first={['grape']} stepper={COMPARE} />);
        const stepper = screen.getByTestId('flow-step-plot');
        expect(count(stepper.textContent ?? '', 'द्राक्ष')).toBe(1);
        expect(screen.getByTestId('flow-sel-grape')).toHaveTextContent('द्राक्ष'); // the one place: the chosen crop on top
        expect(screen.queryByTestId('flow-crop-header-grape')).toBeNull();
        const boxes = [...screen.getByTestId('flow-plot-grid-grape').children].map(b => b.textContent);
        expect(boxes).toEqual(Array.from({ length: 15 }, (_, i) => `G${i + 1}`)); // the farm's stored order, short names
    });

    it('no plot label carries truncate', () => {
        render(<Harness crops={[grapes(15)]} first={['grape']} stepper={COMPARE} />);
        for (let k = 1; k <= 15; k++) {
            const name = label(`flow-plot-grape-${k}`);
            expect(name.className).not.toContain('truncate');
            expect(name.className).toContain('break-words');
        }
    });

    it('"Block A" shows whole and wraps', () => {
        render(<Harness crops={[crop('grape', 'द्राक्ष', 'Grape', 'bg-green-500', ['Block A', 'द्राक्ष G2'])]} first={['grape']} stepper={COMPARE} />);
        expect(label('flow-plot-grape-1')).toHaveTextContent(/^Block A$/);
        expect(label('flow-plot-grape-1').className).toContain('break-words');
        expect(label('flow-plot-grape-2')).toHaveTextContent(/^G2$/);
    });

    it('two crops each get one header, and no plot box carries a crop photo any more', () => {
        const cane = crop('cane', 'ऊस', 'Sugarcane', 'bg-pink-500', ['ऊस S1', 'ऊस S2']);
        render(<Harness crops={[grapes(3), cane]} first={['grape', 'cane']} stepper={{ look: 'classic' }} />);
        const list = screen.getByTestId('flow-plot-list');
        expect(within(list).getAllByTestId('flow-crop-header-grape')).toHaveLength(1);
        expect(within(list).getAllByTestId('flow-crop-header-cane')).toHaveLength(1);
        // each crop's plots sit under their own header
        expect(within(screen.getByTestId('flow-crop-section-grape')).getByTestId('flow-plot-grape-2')).toBeTruthy();
        expect(within(screen.getByTestId('flow-crop-section-cane')).getByTestId('flow-plot-cane-2')).toBeTruthy();
        expect(within(screen.getByTestId('flow-crop-section-grape')).queryByTestId('flow-plot-cane-1')).toBeNull();
        expect(label('flow-plot-cane-2')).toHaveTextContent(/^S2$/);
        for (const id of ['flow-plot-grape-1', 'flow-plot-grape-2', 'flow-plot-grape-3', 'flow-plot-cane-1', 'flow-plot-cane-2']) {
            expect(screen.getByTestId(id).querySelector('img')).toBeNull();
        }
        expect(count(list.textContent ?? '', 'द्राक्ष')).toBe(1);
        expect(count(list.textContent ?? '', 'ऊस')).toBe(1);
    });

    it('the short name is display only: a tap chooses that plot, and the stored names are untouched', () => {
        const crops = [grapes(15)];
        const onChange = vi.fn();
        render(<Harness crops={crops} first={['grape']} stepper={COMPARE} onChange={onChange} />);
        fireEvent.click(screen.getByTestId('flow-plot-grape-7'));
        expect(onChange).toHaveBeenLastCalledWith(['grape'], { grape: ['grape-7'] });
        expect(crops[0].plots[6].name).toBe('द्राक्ष G7');
    });
});
