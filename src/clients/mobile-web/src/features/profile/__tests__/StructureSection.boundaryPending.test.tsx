// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day 10 Dec, lane B2; the approved drawing `plot-v2.cjs`) - a plot with no boundary of its
 * own is marked "हद्द बाकी" on its card in settings, says what that costs (no spoken record on it) in words, and offers "हद्द आखा"; a plot with a
 * boundary shows none of it. Same rule as `features/plots/boundaryPending.ts`.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const state = vi.hoisted(() => ({ choices: new Map<string, unknown>(), language: 'mr' as 'mr' | 'en' }));
vi.mock('../../scheduler/schedulePage/usePlotScheduleChoices', () => ({ usePlotScheduleChoices: () => state.choices }));
vi.mock('../../../i18n/LanguageContext', async importOriginal => ({
    ...(await importOriginal<typeof import('../../../i18n/LanguageContext')>()),
    useOptionalLanguage: () => ({ language: state.language }),
}));

import StructureSection from '../sections/StructureSection';
import { setScheduleTemplatesFromReferenceData } from '../../../infrastructure/reference/TemplateCatalog';
import { SERVER_TEMPLATE, TEMPLATE_ID } from '../../scheduler/schedulePage/__tests__/scheduleFixtures';
import type { CropProfile, Plot } from '../../../domain/types/farm.types';

const MEASURED = { geoData: { calculatedAreaAcres: 1 } as Plot['geoData'] };
const plot = (id: string, name: string, over: Partial<Plot> = {}): Plot => ({
    id, name, variety: '', startDate: '2026-01-01', createdAt: '2026-01-01', baseline: { totalArea: 2, unit: 'Acre' }, ...over,
} as Plot);
const crop = (): CropProfile => ({
    id: 'c1', name: 'Grapes', iconName: 'Grape', color: 'bg-purple-500', activeScheduleId: TEMPLATE_ID, supportedTasks: ['General'], workflow: [], createdAt: '2026-01-01',
    // G1 has no boundary, G2 has one, G3 has only a place picked on a map (still no boundary of its own)
    plots: [plot('g1', 'G1'), plot('g2', 'G2', MEASURED), plot('g3', 'G3', { geo: { lat: 1, lon: 2, source: 'google_maps' } })],
} as CropProfile);

const props = (setMappingPlotId = vi.fn()): React.ComponentProps<typeof StructureSection> => ({
    crops: [crop()],
    isAddingCrop: false, setIsAddingCrop: vi.fn(), newCropData: {}, setNewCropData: vi.fn(), cropNameError: '', setCropNameError: vi.fn(),
    normalizeCropName: (n: string) => n.trim().toLowerCase(), normalizedNewCropName: '', isDuplicateCropName: false,
    handleAddCrop: vi.fn(), setMappingPlotId, deletePlot: vi.fn(), setWizardCropId: vi.fn(), onOpenScheduleLibrary: vi.fn(), onOpenSchedule: vi.fn(),
});

beforeAll(() => setScheduleTemplatesFromReferenceData([SERVER_TEMPLATE]));
beforeEach(() => {
    state.choices = new Map(); state.language = 'mr';
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-26T06:00:00Z'));
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('plot card - boundary pending', () => {
    it('a plot with no boundary says "हद्द बाकी" and what it costs, in words', () => {
        render(<StructureSection {...props()} />);
        expect(screen.getByTestId('plot-boundary-tag-g1')).toHaveTextContent('हद्द बाकी');
        expect(screen.getByTestId('plot-boundary-blocked-g1')).toHaveTextContent('G1 ची हद्द बाकी आहे. तोपर्यंत या प्लॉटवर बोलून नोंद होत नाही.');
    });

    it('a place picked on a map is NOT a boundary: that plot is pending too', () => {
        render(<StructureSection {...props()} />);
        expect(screen.getByTestId('plot-boundary-tag-g3')).toBeInTheDocument();
    });

    it('a plot with its boundary shows no tag and no blocked sentence', () => {
        render(<StructureSection {...props()} />);
        expect(screen.queryByTestId('plot-boundary-tag-g2')).toBeNull();
        expect(screen.queryByTestId('plot-boundary-blocked-g2')).toBeNull();
    });

    it('the button on a pending plot says "हद्द आखा", on a measured one "हद्द पुन्हा आखा", and opens that plot\'s walk', () => {
        const setMapping = vi.fn();
        render(<StructureSection {...props(setMapping)} />);
        expect(screen.getByTestId('plot-map-g1')).toHaveTextContent('हद्द आखा');
        expect(screen.getByTestId('plot-map-g2')).toHaveTextContent('हद्द पुन्हा आखा');
        fireEvent.click(screen.getByTestId('plot-map-g1'));
        expect(setMapping).toHaveBeenCalledWith({ cropId: 'c1', plotId: 'g1' });
    });

    it('English mode says it in English only', () => {
        state.language = 'en';
        render(<StructureSection {...props()} />);
        expect(screen.getByTestId('plot-boundary-tag-g1')).toHaveTextContent('Boundary pending');
        expect(/[ऀ-ॿ]/.test(screen.getByTestId('plot-boundary-blocked-g1').textContent ?? '')).toBe(false);
    });
});
