/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day 10 Dec, lane B2; founder 9 Dec) - a plot without its OWN measured boundary.
 *
 *   - Weather: a record on ONE pending plot gets NO weather stamp. The old farm-centre 'approx' fallback is gone for that case (the farm's
 *     centre is not that plot's place, P4). A record on a measured plot asks that plot's own centre. A farm-scoped record is unchanged.
 *   - Voice: `createFromVoice` on a pending plot refuses with `BoundaryPendingError` BEFORE anything is built, so nothing is written or queued
 *     (his clip and his parse stay on the phone; the stop screen takes it from there). A hand-filled save is never blocked (P9).
 */
// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';

import { LogCommandServiceImpl } from '../LogCommandService';
import { BoundaryPendingError } from '../../../features/plots/boundaryPending';
import type { WeatherPort } from '../../ports/WeatherPort';
import type { LogsRepository } from '../../ports';
import type { WeatherStamp } from '../../../domain/types/weather.types';
import type { AgriLogResponse, CropProfile, FarmerProfile, LabourEvent, LogScope, PlotGeo } from '../../../types';

const CROP_ID = 'crop-grapes';
const MEASURED = 'plot-measured';
const PENDING = 'plot-pending';
const GUESSED = 'plot-guessed-place';
const FARM_LAT = 20.0;
const FARM_LON = 73.8;
const MEASURED_CENTRE: PlotGeo = { lat: 19.3, lon: 73.1, source: 'measured_boundary' };

const stamp = (): WeatherStamp => ({
    id: 'wx_1', plotId: 'farm', timestampLocal: '2026-12-10T09:00:00.000Z', timestampProvider: '2026-12-10T08:55:00.000Z', provider: 'tomorrow.io',
    tempC: 28, humidity: 50, windKph: 5, precipMm: 0, cloudCoverPct: 10, conditionText: 'Clear', iconCode: 'clear', rainProbNext6h: 0,
});

function fakeWeather() {
    const calls: PlotGeo[] = [];
    const port = { getCurrentWeather: vi.fn(async (geo: PlotGeo) => { calls.push(geo); return stamp(); }), getForecast: vi.fn(async () => []) } as unknown as WeatherPort;
    return { port, calls };
}

const repo = { batchSave: vi.fn(async () => undefined), getAll: vi.fn(async () => []) } as unknown as LogsRepository;

const crops: CropProfile[] = [{
    id: CROP_ID, name: 'Grapes',
    plots: [
        { id: MEASURED, name: 'G1', geo: MEASURED_CENTRE, geoData: { boundary: [{ lat: 19, lng: 73 }, { lat: 19, lng: 73.2 }, { lat: 19.6, lng: 73.2 }], center: { lat: 19.3, lng: 73.1 }, calculatedAreaAcres: 2, drawnAt: '2026-12-09T00:00:00Z', source: 'gps_walk' } },
        { id: PENDING, name: 'G2' },
        { id: GUESSED, name: 'G3', geo: { lat: 19.9, lon: 72.0, source: 'google_maps' } },
    ],
} as unknown as CropProfile];

const profile = { activeOperatorId: 'owner', location: { lat: FARM_LAT, lon: FARM_LON, source: 'manual', updatedAt: '2026-12-01T00:00:00.000Z' } } as unknown as FarmerProfile;
const scopeFor = (plotIds: string[], cropIds: string[] = [CROP_ID]): LogScope => ({ selectedPlotIds: plotIds, selectedCropIds: cropIds, mode: plotIds.length > 1 ? 'multi' : 'single', applyPolicy: 'SHARED' } as unknown as LogScope);
const labour = (): LabourEvent[] => ([{ id: 'lab-1', type: 'HIRED', engagementType: 'hired_daily', count: 5, totalCost: 2500 } as LabourEvent]);
const manual = (scope: LogScope, weather = fakeWeather()) => ({ weather, run: () => new LogCommandServiceImpl(repo, weather.port).createFromManual({ date: '2026-12-10', labour: labour() }, scope, crops, profile) });

const voiceResponse = (): AgriLogResponse => ({
    summary: 'आज पाच मजूर होते', dayOutcome: 'WORK_RECORDED', fullTranscript: 'आज पाच मजूर होते',
    cropActivities: [], irrigation: [], labour: [{ id: 'l1', type: 'HIRED', engagementType: 'hired_daily', count: 5, sourceText: 'पाच मजूर' }], inputs: [], machinery: [],
} as unknown as AgriLogResponse);

beforeEach(() => { vi.clearAllMocks(); });

describe('weather on a plot with no measured boundary', () => {
    it('a record on ONE pending plot gets NO weather stamp, and the weather service is never asked', async () => {
        const { weather, run } = manual(scopeFor([PENDING]));
        const [log] = await run();
        expect(log.weatherStamp).toBeUndefined();
        expect(weather.calls).toHaveLength(0);
    });

    it('a place that was only typed or picked on a map does not count: still no stamp', async () => {
        const { weather, run } = manual(scopeFor([GUESSED]));
        const [log] = await run();
        expect(log.weatherStamp).toBeUndefined();
        expect(weather.calls).toHaveLength(0);
    });

    it('a record on a measured plot asks that plot\'s OWN centre and names the plot', async () => {
        const { weather, run } = manual(scopeFor([MEASURED]));
        const [log] = await run();
        expect(log.weatherStamp?.plotId).toBe(MEASURED);
        expect(weather.calls).toEqual([MEASURED_CENTRE]);
    });

    it('a farm-scoped record (संपूर्ण शेत) is unchanged: one reading at the farm anchor, no plot named', async () => {
        const { weather, run } = manual(scopeFor([], ['FARM_GLOBAL']));
        const [log] = await run();
        expect(log.weatherStamp?.plotId).toBeUndefined();
        expect(weather.calls).toEqual([{ lat: FARM_LAT, lon: FARM_LON, source: 'approx' }]);
    });

    it('a record naming a measured and a pending plot together gets no stamp either (one pending plot is enough)', async () => {
        const { weather, run } = manual(scopeFor([MEASURED, PENDING]));
        const [log] = await run();
        expect(log.weatherStamp).toBeUndefined();
        expect(weather.calls).toHaveLength(0);
    });

    it('P9: a hand-filled save on a pending plot is still made (only the weather is left out)', async () => {
        const { run } = manual(scopeFor([PENDING]));
        const logs = await run();
        expect(logs).toHaveLength(1);
        expect(logs[0].labour[0].count).toBe(5);
    });
});

describe('the voice save on a pending plot', () => {
    it('refuses with BoundaryPendingError naming the plot, and builds nothing', async () => {
        const service = new LogCommandServiceImpl(repo, fakeWeather().port);
        const error = await service.createFromVoice(voiceResponse(), scopeFor([PENDING]), crops, profile).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(BoundaryPendingError);
        expect((error as BoundaryPendingError).plots).toEqual([{ cropId: CROP_ID, plotId: PENDING, plotName: 'G2' }]);
    });

    it('does not refuse a measured plot or the whole farm', async () => {
        const service = new LogCommandServiceImpl(repo, fakeWeather().port);
        await expect(service.createFromVoice(voiceResponse(), scopeFor([MEASURED]), crops, profile)).resolves.toHaveLength(1);
        await expect(service.createFromVoice(voiceResponse(), scopeFor([], ['FARM_GLOBAL']), crops, profile)).resolves.toHaveLength(1);
    });
});
