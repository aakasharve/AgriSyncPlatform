// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day 10 Dec, lane B2; the drawing's "नमुना प्लॉट" screen) - two sample plots, each marked
 * "नमुना", the crop's name is the ONE thing he can change; they are phone-only (nothing on the farm's list or in the sync queue); speaking
 * starts on the whole farm and says so.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { readSamplePlots } from '../samplePlots';

vi.mock('../../profile/components/CropMasterPicker', () => ({ CropPicture: () => <span data-testid="crop-picture" /> }));

import { SampleTour } from '../SampleTour';

const FARM = 'f0000000-0000-4000-8000-000000000001';
const byId = (id: string) => screen.getByTestId(id);

beforeEach(async () => { await getDatabase().uiPrefs.clear(); });
afterEach(() => cleanup());

const mount = (language: 'mr' | 'en' = 'mr') => {
    const onClose = vi.fn(); const onSpeak = vi.fn(); const onAddReal = vi.fn();
    render(<SampleTour farmId={FARM} language={language} onClose={onClose} onSpeak={onSpeak} onAddReal={onAddReal} />);
    return { onClose, onSpeak, onAddReal };
};

describe('SampleTour', () => {
    it('shows two sample plots, each marked "नमुना", under a note that they are not real plots', async () => {
        mount();
        await waitFor(() => expect(byId('sample-plot-grape')).toBeInTheDocument());
        expect(byId('sample-plot-pom')).toBeInTheDocument();
        expect(byId('sample-badge-grape')).toHaveTextContent('नमुना');
        expect(byId('sample-badge-pom')).toHaveTextContent('नमुना');
        expect(byId('sample-note')).toHaveTextContent('हे खरे प्लॉट नाहीत.');
        expect((byId('sample-name-grape') as HTMLInputElement).value).toBe('द्राक्ष');
        expect((byId('sample-name-pom') as HTMLInputElement).value).toBe('डाळिंब');
    });

    it('the crop name can be changed and is kept on this phone (still marked नमुना)', async () => {
        mount();
        await waitFor(() => expect(byId('sample-name-grape')).toBeInTheDocument());
        fireEvent.change(byId('sample-name-grape'), { target: { value: 'माझी द्राक्षं' } });
        fireEvent.blur(byId('sample-name-grape'));
        await waitFor(async () => expect((await readSamplePlots()).find(p => p.cropKey === 'grape')?.name).toBe('माझी द्राक्षं'));
        expect(byId('sample-badge-grape')).toHaveTextContent('नमुना');
    });

    it('says a spoken record is saved on the whole farm, and "बोलायला सुरुवात करा" hands over to the recorder', async () => {
        const { onSpeak } = mount();
        await waitFor(() => expect(byId('sample-speak')).toBeInTheDocument());
        expect(byId('sample-whole-farm')).toHaveTextContent('संपूर्ण शेत');
        fireEvent.click(byId('sample-speak'));
        expect(onSpeak).toHaveBeenCalledTimes(1);
    });

    it('"तुमच्या शेतातला खरा प्लॉट जोडा" goes on to the add-plot cards; back closes', async () => {
        const { onAddReal, onClose } = mount();
        await waitFor(() => expect(byId('sample-add-real')).toBeInTheDocument());
        fireEvent.click(byId('sample-add-real'));
        expect(onAddReal).toHaveBeenCalledTimes(1);
        fireEvent.click(byId('sample-back'));
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('opening it writes nothing to the farm: only the sample row, never a crop or an outbox row', async () => {
        mount();
        await waitFor(() => expect(byId('sample-plot-grape')).toBeInTheDocument());
        const db = getDatabase();
        expect(await db.outbox.count()).toBe(0);
        const rows = await db.uiPrefs.toArray();
        expect(rows.map(r => r.key)).toEqual(['agrisync_sample_plots_v1']);
    });

    it('English mode shows English only', async () => {
        mount('en');
        await waitFor(() => expect(byId('sample-plot-grape')).toBeInTheDocument());
        expect(/[ऀ-ॿ]/.test(byId('sample-tour').textContent ?? '')).toBe(false);
        expect(byId('sample-badge-grape')).toHaveTextContent('Sample');
        expect((byId('sample-name-grape') as HTMLInputElement).value).toBe('Grapes');
    });
});
