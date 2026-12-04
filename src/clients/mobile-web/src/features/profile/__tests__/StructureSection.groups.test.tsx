// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane GRP-1b; register F305) - पिकं आणि प्लॉट: each crop's card carries its गट, under the
 * same "may change the setup" rule as adding a plot.
 */
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';

vi.mock('../../scheduler/schedulePage/usePlotScheduleChoices', () => ({ usePlotScheduleChoices: () => new Map() }));
vi.mock('../../../i18n/LanguageContext', async importOriginal => ({
    ...(await importOriginal<typeof import('../../../i18n/LanguageContext')>()),
    useOptionalLanguage: () => ({ language: 'mr' }),
}));

import StructureSection from '../sections/StructureSection';
import type { CropProfile, Plot } from '../../../domain/types/farm.types';

const plot = (id: string, name: string, groupName?: string): Plot =>
    ({ id, name, variety: '', startDate: '2026-01-01', createdAt: '2026-01-01', baseline: { totalArea: 2, unit: 'Acre' }, ...(groupName ? { groupName } : {}) }) as unknown as Plot;
const GRAPES = {
    id: 'c1', name: 'Grapes', iconName: 'Grape', color: 'bg-purple-500', supportedTasks: [], workflow: [], createdAt: '2026-01-01',
    plots: [plot('g1', 'G1', 'वरचा भाग'), plot('g2', 'G2')],
} as unknown as CropProfile;

const props = (over: Partial<React.ComponentProps<typeof StructureSection>> = {}): React.ComponentProps<typeof StructureSection> => ({
    crops: [GRAPES],
    isAddingCrop: false, setIsAddingCrop: vi.fn(),
    newCropData: {}, setNewCropData: vi.fn(),
    cropNameError: '', setCropNameError: vi.fn(),
    normalizeCropName: (n: string) => n.trim().toLowerCase(),
    normalizedNewCropName: '', isDuplicateCropName: false,
    handleAddCrop: vi.fn(), setMappingPlotId: vi.fn(), deletePlot: vi.fn(), setWizardCropId: vi.fn(),
    ...over,
});

afterEach(cleanup);

describe('पिकं आणि प्लॉट: गट on the crop card', () => {
    it('the crop\'s card lists its groups and offers to make one', () => {
        render(<StructureSection {...props()} />);
        const card = screen.getByTestId('crop-c1');
        expect(within(card).getByTestId('group-row-वरचा भाग')).toHaveTextContent('G1');
        expect(within(card).getByTestId('group-make-c1')).toHaveTextContent('नवीन गट बनवा');
    });

    it('without the setup permission: the group is shown, nothing can be made or changed', () => {
        render(<StructureSection {...props({ canAddPlot: false })} />);
        expect(screen.getByTestId('group-row-वरचा भाग')).toBeInTheDocument();
        expect(screen.queryByTestId('group-make-c1')).toBeNull();
        expect(screen.queryByTestId('group-edit-वरचा भाग')).toBeNull();
    });
});
