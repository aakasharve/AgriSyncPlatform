// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L5, founder picture r16-prep P2, approved 16 Dec) - a plot added during land
 * preparation shows "तयारी · दिवस N" (the preparation day is day 1 of तयारी) and asks once "लागवड झाली? दिवस १ निवडा". The ask opens a
 * calendar: no day before the preparation day, none after today; the preparation days are brown; the picked day is day 1. It is not
 * marked as missing a schedule (it gets one with its day 1). An ordinary plot shows none of it.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const state = vi.hoisted(() => ({ choices: new Map<string, unknown>(), language: 'mr' as 'mr' | 'en' }));
vi.mock('../../scheduler/schedulePage/usePlotScheduleChoices', () => ({ usePlotScheduleChoices: () => state.choices }));
vi.mock('../../../i18n/LanguageContext', async importOriginal => ({
    ...(await importOriginal<typeof import('../../../i18n/LanguageContext')>()),
    useOptionalLanguage: () => ({ language: state.language }),
}));

import StructureSection from '../sections/StructureSection';
import { setScheduleTemplatesFromReferenceData } from '../../../infrastructure/reference/TemplateCatalog';
import { SERVER_TEMPLATE } from '../../scheduler/schedulePage/__tests__/scheduleFixtures';
import type { CropProfile, Plot } from '../../../domain/types/farm.types';
import { plotPendingReasons } from '../sections/plotPending';

const MEASURED = { geoData: { calculatedAreaAcres: 1 } as Plot['geoData'] };
const plot = (id: string, name: string, over: Partial<Plot> = {}): Plot => ({
    id, name, variety: '', startDate: '2026-12-01', createdAt: '2026-12-01', baseline: { totalArea: 2, unit: 'Acre' }, ...MEASURED, ...over,
} as Plot);
const crop = (): CropProfile => ({
    id: 'c1', name: 'Sugarcane', iconName: 'Sprout', color: 'bg-green-500', supportedTasks: ['General'], workflow: [], createdAt: '2026-01-01',
    plots: [plot('s4', 'S4', { startDate: undefined, landPrep: { startedAt: '2026-12-12' } }), plot('s5', 'S5')],
} as CropProfile);

const props = (onRecordDayOne?: (c: string, p: string, d: string) => Promise<boolean>, canAddPlot = true): React.ComponentProps<typeof StructureSection> => ({
    crops: [crop()],
    isAddingCrop: false, setIsAddingCrop: vi.fn(), newCropData: {}, setNewCropData: vi.fn(), cropNameError: '', setCropNameError: vi.fn(),
    normalizeCropName: (n: string) => n.trim().toLowerCase(), normalizedNewCropName: '', isDuplicateCropName: false,
    handleAddCrop: vi.fn(), setMappingPlotId: vi.fn(), deletePlot: vi.fn(), setWizardCropId: vi.fn(), onOpenScheduleLibrary: vi.fn(), onOpenSchedule: vi.fn(),
    canAddPlot, onRecordDayOne,
});
const byId = (id: string) => screen.getByTestId(id);

beforeAll(() => setScheduleTemplatesFromReferenceData([SERVER_TEMPLATE]));
beforeEach(() => {
    state.choices = new Map(); state.language = 'mr';
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-16T06:00:00Z'));
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('plot card - land preparation (P2)', () => {
    it('the plot in preparation reads "तयारी · दिवस ५" and asks for day 1; the ordinary plot does not', () => {
        render(<StructureSection {...props(vi.fn(async () => true))} />);
        expect(byId('plot-prep-chip-s4')).toHaveTextContent('तयारी · दिवस ५');
        expect(byId('plot-dayone-ask-s4')).toHaveTextContent('लागवड झाली? दिवस १ निवडा');
        expect(screen.queryByTestId('plot-prep-s5')).toBeNull();
    });

    it('is not listed as missing a schedule (it gets one with its day 1); an ordinary plot following none still is', () => {
        const c = crop();
        expect(plotPendingReasons(c, c.plots[0], new Map(), '2026-12-16')).toEqual([]);
        expect(plotPendingReasons(c, c.plots[1], new Map(), '2026-12-16')).toEqual(['schedule']);
        render(<StructureSection {...props(vi.fn(async () => true))} />);
        expect(screen.queryByTestId('plots-pending-row-s4')).toBeNull();
    });

    it('the calendar allows only the preparation day to today; the picked day is day 1, the days before it brown; save hands it over', async () => {
        const onRecord = vi.fn(async () => true);
        render(<StructureSection {...props(onRecord)} />);
        fireEvent.click(byId('plot-dayone-ask-s4'));
        expect(byId('plot-dayone-cell-2026-12-11')).toBeDisabled();
        expect(byId('plot-dayone-cell-2026-12-17')).toBeDisabled();
        expect(byId('plot-dayone-cell-2026-12-12')).toHaveTextContent('तयारी');
        expect(byId('plot-dayone-save-s4')).toBeDisabled();
        fireEvent.click(byId('plot-dayone-cell-2026-12-15'));
        expect(byId('plot-dayone-cell-2026-12-15').getAttribute('data-day1')).toBe('true');
        expect(byId('plot-dayone-cell-2026-12-15')).toHaveTextContent('दिवस १');
        for (const d of ['12', '13', '14']) expect(byId(`plot-dayone-cell-2026-12-${d}`).getAttribute('data-prep')).toBe('true');
        await act(async () => { fireEvent.click(byId('plot-dayone-save-s4')); });
        expect(onRecord).toHaveBeenCalledWith('c1', 's4', '2026-12-15');
        expect(screen.queryByTestId('plot-dayone-cal-s4')).toBeNull();
    });

    it('when day 1 could not be saved, it says so in words and the calendar stays', async () => {
        render(<StructureSection {...props(vi.fn(async () => false))} />);
        fireEvent.click(byId('plot-dayone-ask-s4'));
        fireEvent.click(byId('plot-dayone-cell-2026-12-16'));
        await act(async () => { fireEvent.click(byId('plot-dayone-save-s4')); });
        expect(byId('plot-dayone-failed-s4')).toHaveTextContent('दिवस १ जतन झाला नाही. पुन्हा करा.');
        expect(byId('plot-dayone-cal-s4')).toBeInTheDocument();
    });

    it('a seat that may not change the setup sees the mark, not the ask', () => {
        render(<StructureSection {...props(vi.fn(async () => true), false)} />);
        expect(byId('plot-prep-chip-s4')).toBeInTheDocument();
        expect(screen.queryByTestId('plot-dayone-ask-s4')).toBeNull();
    });

    it('English mode reads English only', () => {
        state.language = 'en';
        render(<StructureSection {...props(vi.fn(async () => true))} />);
        expect(byId('plot-prep-chip-s4')).toHaveTextContent('Preparation · day 5');
        expect(byId('plot-dayone-ask-s4')).toHaveTextContent('Planting done? Pick day 1');
    });
});
