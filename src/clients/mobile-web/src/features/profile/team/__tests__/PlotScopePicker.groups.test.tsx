// @vitest-environment jsdom
/**
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane GRP-1b, register F305; ruling: Team access stays a LIST OF PLOT IDS and a group
 * name is never shown as someone's access) - on a person's "निवडलेले प्लॉट" a named group is only a shortcut that ticks the plots it holds
 * now, and the sheet says so.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ language: 'mr' as 'mr' | 'en' }));
vi.mock('../../../../i18n/LanguageContext', () => ({
    useOptionalLanguage: () => ({ language: h.language, setLanguage: () => undefined, t: (key: string) => key }),
}));

import { PlotScopePicker } from '../PlotScopePicker';
import { buildFarmPlots, type FarmPlot, type FarmPlotCrop } from '../useFarmPlots';

const GRAPES: FarmPlotCrop = { id: 'c1', name: 'Grapes', iconName: 'Grape', color: 'bg-green-500' };
const PLOTS: FarmPlot[] = [
    { id: 'g1', name: 'G1', crop: GRAPES, groupName: 'वरचा भाग' },
    { id: 'g2', name: 'G2', crop: GRAPES },
    { id: 'g3', name: 'G3', crop: GRAPES, groupName: 'वरचा भाग' },
];
const M = 'ramesh';
const GROUP = `plot-scope-quick-c1-group:वरचा भाग-${M}`;

function open(farmPlots: FarmPlot[], onSave = vi.fn()) {
    render(<PlotScopePicker memberId={M} value={{ plotScope: 'AllPlots' }} farmPlots={farmPlots} busy={false} onSave={onSave} />);
    fireEvent.click(screen.getByTestId(`plot-scope-row-${M}`));
    fireEvent.click(screen.getByTestId(`plot-scope-choice-ChosenPlots-${M}`));
    return onSave;
}

afterEach(() => { cleanup(); h.language = 'mr'; });

describe('a group is a shortcut for ticking plots, never someone\'s access', () => {
    it('a tap ticks the plots the group holds now; what is saved is those plot ids', () => {
        const onSave = open(PLOTS);
        fireEvent.click(screen.getByTestId(GROUP));
        expect(screen.getByTestId(`plot-scope-plot-g1-${M}`)).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByTestId(`plot-scope-plot-g2-${M}`)).toHaveAttribute('aria-pressed', 'false');
        fireEvent.click(screen.getByTestId(`plot-scope-save-${M}`));
        expect(onSave).toHaveBeenCalledWith({ plotScope: 'ChosenPlots', plotIds: ['g1', 'g3'] });
    });

    it('says that a plot joining the group later is not included', () => {
        open(PLOTS);
        expect(screen.getByTestId(`plot-scope-group-note-${M}`))
            .toHaveTextContent('गट दाबला की आत्ता त्यात असलेले प्लॉट निवडले जातात. नंतर गटात आलेला प्लॉट आपोआप मिळत नाही.');
    });

    it('the card\'s own line names plots, never the group', () => {
        render(<PlotScopePicker memberId={M} value={{ plotScope: 'ChosenPlots', plotIds: ['g1', 'g3'] }} farmPlots={PLOTS} busy={false} onSave={vi.fn()} />);
        expect(screen.getByTestId(`plot-scope-summary-${M}`).textContent).not.toContain('वरचा भाग');
    });

    it('no group on the farm: no quick button and no note', () => {
        open(PLOTS.map(({ id, name, crop }) => ({ id, name, crop })));
        expect(screen.queryByTestId('plot-quick-row')).toBeNull();
        expect(screen.queryByTestId(`plot-scope-group-note-${M}`)).toBeNull();
    });
});

describe('the farm plots the card reads', () => {
    it('carry the group name the server stored, and none when there is none', () => {
        const built = buildFarmPlots([
            { id: 'g1', payload: { name: 'G1', groupName: ' वरचा भाग ' } },
            { id: 'g2', payload: { name: 'G2', groupName: null } },
        ], []);
        expect(built).toEqual([{ id: 'g1', name: 'G1', groupName: 'वरचा भाग' }, { id: 'g2', name: 'G2' }]);
    });
});
