// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day 10 Dec, lane B2; the approved drawing `plot-v2.cjs`) - the add-plot cards.
 * Five cards in the drawing's order; every question of the old three-step wizard is still asked; typed farm land goes to the stated-area
 * client (fake transport, no server) and is never shown as saved unless the server said so; the 7/12 upload is OFF and says "लवकरच"; a plot made
 * with "आत्ता नाही, एकर लिहितो" has NO boundary and is told so BEFORE it is made; a walked boundary rides on the plot.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { CropProfile, FarmerProfile, PlotGeoData } from '../../../types';
import { cropByName } from '../../../domain/crops/cropMaster';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import type { StatedAreaTransport } from '../statedArea';

let screenLanguage: 'mr' | 'en' = 'mr';
vi.mock('../../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: screenLanguage, setLanguage: () => undefined, t: (k: string) => k }),
    useOptionalLanguage: () => ({ language: screenLanguage, setLanguage: () => undefined, t: (k: string) => k }),
    LanguageProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const GEO: PlotGeoData = {
    boundary: [{ lat: 19, lng: 73 }, { lat: 19, lng: 73.002 }, { lat: 19.002, lng: 73.002 }, { lat: 19.002, lng: 73 }],
    center: { lat: 19.001, lng: 73.001 }, calculatedAreaAcres: 2.04, drawnAt: '2026-12-10T05:00:00.000Z', source: 'gps_walk',
} as unknown as PlotGeoData;

// The real map is not drawn here: the stand-in walks the same four corners and answers like the real one (`onPlotComplete`, then `onDone`).
vi.mock('../../profile/components/BoundaryMapModal', () => ({
    BoundaryMapModal: (p: { onPlotComplete: (g: PlotGeoData, d: unknown) => unknown; onDone: () => void; onClose: () => void }) => (
        <div data-testid="map-stub">
            <button type="button" data-testid="map-stub-use" onClick={async () => { await p.onPlotComplete(GEO, { points: GEO.boundary, source: 'gps_walk', useAsPlotArea: true }); p.onDone(); }}>walked</button>
            <button type="button" data-testid="map-stub-keep-typed" onClick={async () => { await p.onPlotComplete(GEO, { points: GEO.boundary, source: 'gps_walk', useAsPlotArea: false }); p.onDone(); }}>walked, keep my area</button>
            <button type="button" data-testid="map-stub-close" onClick={p.onClose}>close</button>
        </div>
    ),
}));

const GRAPES = cropByName('Grapes')!;
vi.mock('../../profile/components/CropMasterPicker', () => ({
    CropMasterPicker: (p: { onPick: (c: unknown) => void }) => (
        <div data-testid="picker-stub">
            <button type="button" data-testid="pick-grapes" onClick={() => p.onPick({ kind: 'master', row: GRAPES })}>grapes</button>
            <button type="button" data-testid="pick-typed" onClick={() => p.onPick({ kind: 'typed', name: 'Ber' })}>typed</button>
        </div>
    ),
    CropPicture: () => <span data-testid="crop-picture" />,
}));

import { PlotCardsDeck, type MadePlot, type PlotCardsDeckProps } from '../PlotCardsDeck';

const FARM = 'f0000000-0000-4000-8000-000000000001';
const EXISTING: CropProfile = {
    id: 'c_existing', name: 'Pomegranate', iconName: 'Sprout', color: 'bg-red-500', plots: [{ id: 'p1', name: 'D1' }, { id: 'p2', name: 'D2' }],
    activeScheduleId: null, supportedTasks: [], workflow: [],
} as unknown as CropProfile;
const profile = { name: 'T', operators: [], activeOperatorId: '', waterResources: [], motors: [], machineries: [] } as unknown as FarmerProfile;

function fakeTransport(status: number) {
    const puts: Array<[string, number]> = [];
    const t: StatedAreaTransport = {
        put: async (farmId, acres) => { puts.push([farmId, acres]); return { status }; },
        get: async () => ({ status: 404 }),
    };
    return { t, puts };
}

const byId = (id: string) => screen.getByTestId(id);
const type = (id: string, value: string) => fireEvent.change(byId(id), { target: { value } });

function mount(over: Partial<PlotCardsDeckProps> = {}) {
    const onCreate = vi.fn<(m: MadePlot) => void>();
    const onCancel = vi.fn();
    const transport = fakeTransport(204);
    render(<PlotCardsDeck crops={[]} profile={profile} farmId={FARM} onCreate={onCreate} onCancel={onCancel} statedAreaTransport={transport.t} {...over} />);
    return { onCreate, onCancel, transport };
}

/** Choose grapes, type the area (the "not now" way), and fill the details; the start day is chosen by the caller. */
function fillToDetails({ walked = false }: { walked?: boolean } = {}) {
    fireEvent.click(byId('pick-grapes'));
    if (walked) {
        fireEvent.click(byId('bound-walk'));
        fireEvent.click(byId('map-stub-use'));
    } else {
        fireEvent.click(byId('bound-type'));
        type('plot-area', '2');
    }
    type('plot-name', 'G16');
    type('seed-company', 'Mahabeej');
    type('seed-qty', '3');
}

beforeEach(async () => { screenLanguage = 'mr'; await getDatabase().uiPrefs.clear(); });
afterEach(() => cleanup());

describe('the five cards, in the drawing\'s order', () => {
    it('are farm land, crop, boundary, charge, plot details - the bar names this one and the next', () => {
        mount();
        const order = [...document.querySelectorAll('[data-card]')].map(el => el.getAttribute('data-card'));
        expect(order).toEqual(['land', 'crop', 'bound', 'charge', 'details']);
        expect(byId('deck-title')).toHaveTextContent('शेताची जमीन');
        expect(byId('deck-next')).toHaveTextContent('पुढे: पीक निवडा');
        expect(byId('deck-scroll').className).toContain('snap-y');
    });

    it('English mode shows English only on the first card', () => {
        screenLanguage = 'en';
        mount();
        expect(/[ऀ-ॿ]/.test(byId('card-land').textContent ?? '')).toBe(false);
        expect(byId('card-land')).toHaveTextContent('How much land do you have in all?');
    });
});

describe('card 1 - the farm\'s land', () => {
    it('the 7/12 upload is drawn but OFF and says "लवकरच"', () => {
        mount();
        expect(byId('land-upload')).toBeDisabled();
        expect(byId('land-upload-soon')).toHaveTextContent('लवकरच');
    });

    it('typed acres go to the stated-area call, and are shown as saved only when the server said so', async () => {
        const { transport } = mount();
        fireEvent.click(byId('land-type'));
        type('land-acres', '4.5');
        fireEvent.click(byId('land-next'));
        await waitFor(() => expect(byId('land-status')).toHaveTextContent('तुमची जमीन जतन झाली.'));
        expect(transport.puts).toEqual([[FARM, 4.5]]);
    });

    it.each([[404], [503]])('an old server or a fault (%i): "kept on this phone", NOT "saved", and the number waits to be sent again', async (status) => {
        const t = fakeTransport(status);
        mount({ statedAreaTransport: t.t });
        fireEvent.click(byId('land-type'));
        type('land-acres', '7');
        fireEvent.click(byId('land-next'));
        await waitFor(() => expect(byId('land-status')).toHaveTextContent('एकर फोनवर ठेवले आहेत. नेट आल्यावर पाठवू.'));
        expect(byId('land-status')).not.toHaveTextContent('जतन झाली');
        const row = await getDatabase().uiPrefs.get('agrisync_stated_area_pending_v1');
        expect(JSON.stringify(row?.value)).toContain('"acres":7');
    });

    it('land typed earlier while offline is sent again when the cards open (through the same transport), and the mark is dropped once the server took it', async () => {
        await getDatabase().uiPrefs.put({ key: 'agrisync_stated_area_pending_v1', value: { version: 1, marks: [{ farmId: FARM, acres: 9, typedAtUtc: '2026-12-09T05:00:00.000Z' }] } });
        const { transport } = mount();
        await waitFor(() => expect(transport.puts).toEqual([[FARM, 9]]));
        await waitFor(async () => expect(JSON.stringify((await getDatabase().uiPrefs.get('agrisync_stated_area_pending_v1'))?.value ?? [])).not.toContain('"acres":9'));
    });

    it('a number that makes no sense sends nothing', async () => {
        const { transport } = mount();
        fireEvent.click(byId('land-type'));
        type('land-acres', '0');
        fireEvent.click(byId('land-next'));
        await waitFor(() => expect(byId('land-status')).toHaveTextContent('एकर बरोबर लिहा'));
        expect(transport.puts).toEqual([]);
    });

    it('"आत्ता नको" sends nothing and the plot can still be made', () => {
        const { transport } = mount();
        fireEvent.click(byId('land-skip'));
        expect(transport.puts).toEqual([]);
        expect(byId('card-crop')).toBeInTheDocument();
    });
});

describe('card 2 - the crop', () => {
    it('a crop already on the farm is one tap; a new one comes from the crop list', () => {
        mount({ crops: [EXISTING] });
        expect(byId('crop-existing-c_existing')).toHaveTextContent('डाळिंब');
        fireEvent.click(byId('crop-existing-c_existing'));
        expect(byId('crop-chosen-name')).toHaveTextContent('डाळिंब');
        fireEvent.click(byId('crop-change'));
        fireEvent.click(byId('pick-grapes'));
        expect(byId('crop-chosen-name')).toBeInTheDocument();
    });

    it('from a crop\'s own door the crop is already chosen and cannot be changed here', () => {
        mount({ crops: [EXISTING], fixedCrop: EXISTING });
        expect(byId('crop-chosen-name')).toHaveTextContent('डाळिंब');
        expect(screen.queryByTestId('crop-change')).toBeNull();
    });
});

describe('card 3 - the plot\'s boundary and area', () => {
    it('"आत्ता नाही, एकर लिहितो" says what a missing boundary means BEFORE the plot is made', () => {
        mount();
        fireEvent.click(byId('pick-grapes'));
        fireEvent.click(byId('bound-type'));
        expect(byId('bound-pending-note')).toHaveTextContent('हद्द बाकी राहील. हद्द आखेपर्यंत या प्लॉटवर बोलून नोंद होणार नाही आणि हवामान लागणार नाही.');
    });

    it('typed area has an acre / guntha unit, quick chips, and an error when empty', () => {
        mount();
        fireEvent.click(byId('pick-grapes'));
        fireEvent.click(byId('bound-type'));
        fireEvent.click(byId('bound-next'));
        expect(byId('plot-area-error')).toHaveTextContent('क्षेत्र लिहा');
        fireEvent.click(byId('bound-chip-2'));
        expect((byId('plot-area') as HTMLInputElement).value).toBe('2');
        fireEvent.change(byId('plot-area-unit'), { target: { value: 'Guntha' } });
        expect((byId('plot-area-unit') as HTMLSelectElement).value).toBe('Guntha');
    });

    it('a walked boundary shows the measured acres and "हद्द मोजली", and the area comes by itself', async () => {
        mount();
        fireEvent.click(byId('pick-grapes'));
        fireEvent.click(byId('bound-walk'));
        fireEvent.click(byId('map-stub-use'));
        await waitFor(() => expect(screen.queryByTestId('map-stub')).toBeNull());
        expect(byId('bound-acres')).toHaveTextContent('२.०४');
        expect(byId('bound-measured')).toHaveTextContent('हद्द मोजली. हवामान या जागेचं लागेल.');
    });
});

describe('card 4 - the charge', () => {
    it('before the crop and the area are known it only sends him back', () => {
        mount();
        expect(byId('charge-need')).toHaveTextContent('आधी पीक आणि क्षेत्र सांगा.');
        expect(byId('charge-goto')).toHaveTextContent('तिथे जा');
    });

    it('with both it shows NO amount: the rate is "लवकरच सांगू", and nothing is paid in the app', () => {
        mount();
        fireEvent.click(byId('pick-grapes'));
        fireEvent.click(byId('bound-type'));
        type('plot-area', '2');
        const rows = byId('charge-rows').textContent ?? '';
        expect(rows).toContain('प्रति एकर, प्रति हंगाम');
        expect(rows).toContain('लवकरच सांगू');
        expect(rows).toContain('दर ठरल्यावर इथे दिसेल');
        expect(rows).toContain('शेतावर भेट');
        expect(rows).not.toMatch(/₹|रुपये|\d+\s*\/\s*एकर/);
        expect(byId('charge-note')).toHaveTextContent('आत्ता ॲपमध्ये पैसे भरायचे नाहीत.');
    });
});

describe('card 5 - the details and create', () => {
    it('cannot create until the planting day is answered (nothing is guessed for him)', () => {
        const { onCreate } = mount();
        fillToDetails();
        expect(byId('plot-create')).toBeDisabled();
        fireEvent.click(byId('plot-create'));
        expect(onCreate).not.toHaveBeenCalled();
        fireEvent.click(byId('plot-start-today'));
        expect(byId('plot-create')).not.toBeDisabled();
    });

    it('a plot made with the typed area has NO boundary and keeps every answer he gave', () => {
        const { onCreate } = mount();
        fillToDetails();
        fireEvent.click(byId('plot-start-today'));
        fireEvent.click(byId('plot-create'));
        expect(onCreate).toHaveBeenCalledTimes(1);
        const made = onCreate.mock.calls[0][0];
        expect(made.plot.geoData).toBeUndefined();
        expect(made.plot.geo).toBeUndefined();
        expect(made.boundary).toBeUndefined();
        expect(made.plot).toMatchObject({ name: 'G16', baseline: { totalArea: 2, unit: 'Acre' }, plantingMaterial: { type: 'Seed', seedCompany: 'Mahabeej', seedQuantity: 3, seedUnit: 'kg' } });
        expect(made.plot.infrastructure).toEqual({ irrigationMethod: 'None', linkedMachineryIds: [] });
        expect(made.crop).toMatchObject({ isNew: true, name: 'Grapes' });
        expect(made.crop.profile?.plots).toEqual([]);
        expect(made.start.referenceDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(made.plot.id)).toBe(true);
    });

    it('a walked boundary rides on the plot: measured on the phone at once, its area used, and handed on to be sent after the plot', () => {
        const { onCreate } = mount();
        fillToDetails({ walked: true });
        fireEvent.click(byId('plot-start-today'));
        fireEvent.click(byId('plot-create'));
        const made = onCreate.mock.calls[0][0];
        expect(made.plot.geoData?.calculatedAreaAcres).toBe(2.04);
        expect(made.plot.geo?.source).toBe('measured_boundary');
        expect(made.plot.baseline).toEqual({ totalArea: 2.04, unit: 'Acre' });
        expect(made.boundary?.geoData).toEqual(GEO);
        expect(made.boundary?.choice).toMatchObject({ source: 'gps_walk', useAsPlotArea: true });
    });

    it('a walked boundary he does not use as the area leaves his typed area alone', () => {
        const { onCreate } = mount();
        fireEvent.click(byId('pick-grapes'));
        fireEvent.click(byId('bound-type'));
        type('plot-area', '3');
        fireEvent.click(byId('bound-walk'));
        fireEvent.click(byId('map-stub-keep-typed'));
        type('plot-name', 'G16');
        type('seed-company', 'M'); type('seed-qty', '1');
        fireEvent.click(byId('plot-start-today'));
        fireEvent.click(byId('plot-create'));
        const made = onCreate.mock.calls[0][0];
        expect(made.plot.baseline).toEqual({ totalArea: 3, unit: 'Acre' });
        expect(made.plot.geoData?.calculatedAreaAcres).toBe(2.04);
    });

    it('the old checks still hold: name, variety or seed company, seed quantity, area', () => {
        const { onCreate } = mount();
        fireEvent.click(byId('pick-grapes'));
        fireEvent.click(byId('bound-type'));
        type('plot-area', '2');
        fireEvent.click(byId('plot-start-today'));
        fireEvent.click(byId('plot-create'));
        expect(onCreate).not.toHaveBeenCalled();
        expect(byId('plot-name-error')).toHaveTextContent('प्लॉटचं नाव लिहा');
        expect(byId('variety-error')).toHaveTextContent('वाणाचं नाव किंवा बियाणं / रोपवाटिकेचं नाव लिहा');
        expect(byId('seed-qty-error')).toHaveTextContent('बियाण्याचं प्रमाण लिहा');
    });

    it('saplings need the plant age', () => {
        const { onCreate } = mount();
        fillToDetails();
        fireEvent.click(byId('material-Nursery'));
        type('nursery-name', 'Nashik');
        fireEvent.click(byId('plot-start-today'));
        fireEvent.click(byId('plot-create'));
        expect(onCreate).not.toHaveBeenCalled();
        expect(byId('plant-age-error')).toHaveTextContent('रोपाचं वय लिहा');
        type('plant-age', '90');
        fireEvent.click(byId('plot-create'));
        expect(onCreate.mock.calls[0][0].plot.plantingMaterial).toEqual({ type: 'Nursery', nurseryName: 'Nashik', plantAgeDays: 90 });
    });

    it('no area at all: the plot is not made, and he is sent to the boundary card with "क्षेत्र लिहा"', () => {
        const { onCreate } = mount();
        fireEvent.click(byId('pick-grapes'));
        type('plot-name', 'G16');
        type('seed-company', 'M'); type('seed-qty', '1');
        fireEvent.click(byId('plot-start-today'));
        fireEvent.click(byId('plot-create'));
        expect(onCreate).not.toHaveBeenCalled();
        expect(byId('plot-area-error')).toHaveTextContent('क्षेत्र लिहा');
    });

    it('into an existing crop: the plot joins it (no new crop), and its next name follows his own pattern', () => {
        const { onCreate } = mount({ crops: [EXISTING], fixedCrop: EXISTING });
        expect((byId('plot-name') as HTMLInputElement).placeholder).toBe('उदा. D3');
        fireEvent.click(byId('bound-type'));
        type('plot-area', '1');
        type('plot-name', 'D3');
        type('seed-company', 'M'); type('seed-qty', '1');
        fireEvent.click(byId('plot-start-today'));
        fireEvent.click(byId('plot-create'));
        const made = onCreate.mock.calls[0][0];
        expect(made.crop).toEqual({ id: 'c_existing', name: 'Pomegranate', isNew: false });
    });
});

describe('after the plot is made', () => {
    it('a plot with no boundary says so and offers "आत्ता हद्द आखा" or "नंतर"', () => {
        const onSetup = vi.fn();
        const { onCancel } = mount({ onSpeak: vi.fn(), onSetup });
        fillToDetails();
        fireEvent.click(byId('plot-start-today'));
        fireEvent.click(byId('plot-create'));
        expect(byId('plot-made-title')).toHaveTextContent('G16 तयार झाला!');
        expect(byId('plot-made-boundary')).toHaveTextContent('हद्द बाकी. बोलून नोंद करण्याआधी हद्द आखावी लागेल.');
        expect(byId('plot-made-draw')).toHaveTextContent('आत्ता हद्द आखा');
        fireEvent.click(byId('plot-made-later'));
        expect(onCancel).toHaveBeenCalled();
    });

    it("\"आत्ता हद्द आखा\" asks for the boundary walk of THIS new plot (its crop and its id) and closes the cards", () => {
        const seen: Array<{ kind: string; cropId?: string; plotId?: string }> = [];
        const listen = (e: Event) => seen.push((e as CustomEvent).detail);
        window.addEventListener('agrisync:plots-door', listen);
        const { onCreate, onCancel } = mount({ onSpeak: vi.fn(), onSetup: vi.fn() });
        fillToDetails();
        fireEvent.click(byId('plot-start-today'));
        fireEvent.click(byId('plot-create'));
        fireEvent.click(byId('plot-made-draw'));
        window.removeEventListener('agrisync:plots-door', listen);
        const made = onCreate.mock.calls[0][0];
        expect(seen).toEqual([{ kind: 'drawBoundary', cropId: made.crop.id, plotId: made.plot.id }]);
        expect(onCancel).toHaveBeenCalled();
    });

    it('a plot with its boundary says "हद्द पूर्ण" and offers to start speaking', () => {
        const onSpeak = vi.fn();
        const { onCancel } = mount({ onSpeak, onSetup: vi.fn() });
        fillToDetails({ walked: true });
        fireEvent.click(byId('plot-start-today'));
        fireEvent.click(byId('plot-create'));
        expect(byId('plot-made-boundary')).toHaveTextContent('हद्द पूर्ण. आता बोलून नोंद करा.');
        fireEvent.click(byId('plot-made-speak'));
        expect(onSpeak).toHaveBeenCalled();
        expect(onCancel).toHaveBeenCalled();
    });
});
