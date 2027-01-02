// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W5.1, D-243; approved R18 picture 8) - limits before he speaks: a seat the owner gave only some plots (the
 * server's stored ChosenPlots answer with its plotIds) chooses only from those. A crop where he has no plot is not shown, "संपूर्ण शेत" is not
 * offered, and the plot step says these are the plots the owner gave him. The owner and an all-plots seat are unchanged.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { CropProfile } from '../../../../types';

const h = vi.hoisted(() => ({ stored: null as unknown, ctx: null as unknown }));

vi.mock('../../../../core/session/storedFarmScope', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../../core/session/storedFarmScope')>()),
    useStoredAccessScopes: () => h.stored,
}));
vi.mock('../../../../core/session/FarmContext', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../../core/session/FarmContext')>()),
    useOptionalFarmContext: () => h.ctx,
}));

import CropSelector from '../CropSelector';

const FARM = 'farm-1';
const crop = (id: string, name: string, iconName: string, plots: string[]) =>
    ({ id, name, iconName, color: 'emerald', plots: plots.map((n, i) => ({ id: `${id}-${i + 1}`, name: n })) }) as unknown as CropProfile;
const CROPS = [
    crop('grape', 'द्राक्ष', 'Grape', ['प्लॉट १', 'प्लॉट २', 'प्लॉट ३', 'प्लॉट ४']),
    crop('pom', 'डाळिंब', 'Pomegranate', ['प्लॉट १']),
];
const scopes = (row: Record<string, unknown>) => ({ receivedAtUtc: '2026-12-31T00:00:00Z', scopes: [{ farmId: FARM, ownRecordsOnly: false, ...row }] });
const ctx = (plotScope: string) => ({ currentFarmId: FARM, currentFarm: { farmId: FARM, plotScope } });

/** Holds the choice, as the log page does (the stepper is controlled). */
const Stepper: React.FC<{ selectedCrops?: string[] }> = ({ selectedCrops = [] }) => {
    const [crops, setCrops] = React.useState<string[]>(selectedCrops);
    const [plots, setPlots] = React.useState<Record<string, string[]>>({});
    return (
        <CropSelector mode="log" layout="stepper" crops={CROPS} selectedCrops={crops} selectedPlots={plots}
            onSelectionChange={(c, p) => { setCrops(c); setPlots(p); }} />
    );
};

beforeEach(() => { h.stored = null; h.ctx = null; });
afterEach(cleanup);

describe('the plot chooser shows only the plots the owner gave (D-243)', () => {
    it('ChosenPlots seat sees only its 2 plots and no संपूर्ण शेत', () => {
        h.stored = scopes({ plotScope: 'ChosenPlots', plotIds: ['grape-1', 'grape-3'] });
        h.ctx = ctx('ChosenPlots');
        render(<Stepper />);
        expect(screen.queryByTestId('flow-crop-whole-farm')).toBeNull();
        fireEvent.click(screen.getByTestId('flow-crop-grape'));
        expect(screen.getByTestId('flow-plot-grape-1')).toBeTruthy();
        expect(screen.getByTestId('flow-plot-grape-3')).toBeTruthy();
        expect(screen.queryByTestId('flow-plot-grape-2')).toBeNull();
        expect(screen.queryByTestId('flow-plot-grape-4')).toBeNull();
    });

    it('crop with no allowed plot is gone', () => {
        h.stored = scopes({ plotScope: 'ChosenPlots', plotIds: ['grape-1', 'grape-3'] });
        h.ctx = ctx('ChosenPlots');
        render(<Stepper />);
        expect(screen.getByTestId('flow-crop-grape')).toBeTruthy();
        expect(screen.queryByTestId('flow-crop-pom')).toBeNull();
        expect(screen.getByTestId('flow-step-crop').getAttribute('data-crop-count')).toBe('1');
    });

    it('the owner-gave-you line names 2', () => {
        h.stored = scopes({ plotScope: 'ChosenPlots', plotIds: ['grape-1', 'grape-3'] });
        h.ctx = ctx('ChosenPlots');
        render(<Stepper selectedCrops={['grape']} />);
        expect(screen.getByTestId('flow-given-plots-count').textContent).toBe('मालकाने तुम्हाला हे २ प्लॉट दिले आहेत');
        expect(screen.getByTestId('flow-given-plots').textContent).toContain('दुसऱ्या प्लॉटवर काम झालं असेल तर मालकाला सांगा.');
    });

    it('AllPlots and owner unchanged', () => {
        h.stored = scopes({ plotScope: 'AllPlots' });
        h.ctx = ctx('AllPlots');
        render(<Stepper />);
        expect(screen.getByTestId('flow-crop-whole-farm')).toBeTruthy();
        expect(screen.getByTestId('flow-crop-pom')).toBeTruthy();
        fireEvent.click(screen.getByTestId('flow-crop-grape'));
        for (const id of ['grape-1', 'grape-2', 'grape-3', 'grape-4']) expect(screen.getByTestId(`flow-plot-${id}`)).toBeTruthy();
        expect(screen.queryByTestId('flow-given-plots')).toBeNull();
    });
});
