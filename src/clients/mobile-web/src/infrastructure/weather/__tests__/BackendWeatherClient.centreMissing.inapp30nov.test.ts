// @vitest-environment jsdom
/**
 * In-app test 30 Nov (item 4) - a farm with no drawn boundary has no centre: the farm weather route answers `FarmCentreMissing` and the
 * log got no weather at all. With a real place (the plot's, else the profile's) the stamp now comes from the coordinate route; with no
 * place (0, 0) nothing is fetched there and nothing is logged as a fault.
 */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LogCommandServiceImpl } from '../../../application/services/LogCommandService';
import type { LogsRepository } from '../../../application/ports';
import type { CropProfile, FarmerProfile, LabourEvent, LogScope } from '../../../types';
import { BackendWeatherClient } from '../BackendWeatherClient';
import { WeatherFetchError, isFarmCentreMissing } from '../WeatherFetchError';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const snapshotDto = {
    provider: 'tomorrow.io', observedAtUtc: '2026-11-30T00:00:00Z', tempC: 27, humidity: 50,
    windKph: 5, windGustKph: null, precipMm: 0, cloudCoverPct: 10, conditionText: 'Clear',
    iconCode: '1000', rainProbNext6h: 0, uvIndex: null, soilMoistureVolumetric0To10: null,
};

/** The farm route refuses (no centre); the coordinate route answers. Returns the URLs asked, in order. */
function serveNoCentre(): string[] {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        urls.push(String(url));
        return String(url).includes('/farms/')
            ? new Response(JSON.stringify({ error: 'ShramSafal.FarmCentreMissing', message: 'no centre' }), { status: 400 })
            : new Response(JSON.stringify(snapshotDto), { status: 200 });
    }));
    return urls;
}

describe('getCurrentWeather on a farm with no centre', () => {
    it('geo (18.5, 73.8): the stamp comes from the coordinate route', async () => {
        const urls = serveNoCentre();
        const client = new BackendWeatherClient(() => 'farm-1');
        const stamp = await client.getCurrentWeather({ lat: 18.5, lon: 73.8, source: 'approx' });
        expect(stamp.tempC).toBe(27);
        expect(stamp.plotId).toBe('device');
        expect(urls).toHaveLength(2);
        expect(urls[0]).toContain('/shramsafal/farms/farm-1/weather/current');
        expect(urls[1]).toContain('/shramsafal/weather/current?lat=18.5&lon=73.8');
    });

    it('the farm route is not asked again for that farm for a while (no 400 at every save)', async () => {
        const urls = serveNoCentre();
        const client = new BackendWeatherClient(() => 'farm-1');
        await client.getCurrentWeather({ lat: 18.5, lon: 73.8, source: 'approx' });
        await client.getCurrentWeather({ lat: 18.5, lon: 73.8, source: 'approx' });
        await client.getCurrentWeather({ lat: 19.2, lon: 74.1, source: 'approx' });
        expect(urls.filter(u => u.includes('/farms/'))).toHaveLength(1);
        expect(urls.filter(u => u.includes('lat=19.2&lon=74.1'))).toHaveLength(1);
    });

    it('geo (0, 0): no coordinate request, and the refusal is the same typed one as before', async () => {
        const urls = serveNoCentre();
        const client = new BackendWeatherClient(() => 'farm-1');
        const err = await client.getCurrentWeather({ lat: 0, lon: 0, source: 'approx' }).catch(e => e);
        expect(err).toBeInstanceOf(WeatherFetchError);
        expect(isFarmCentreMissing(err)).toBe(true);
        const again = await client.getCurrentWeather({ lat: 0, lon: 0, source: 'approx' }).catch(e => e);
        expect(isFarmCentreMissing(again)).toBe(true);
        expect(urls).toHaveLength(1);
        expect(urls.some(u => u.includes('lat='))).toBe(false);
    });

    it('any other refusal is thrown as before, with no coordinate request', async () => {
        const urls: string[] = [];
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            urls.push(String(url));
            return new Response(JSON.stringify({ error: 'ShramSafal.WeatherProviderNotConfigured' }), { status: 503 });
        }));
        const client = new BackendWeatherClient(() => 'farm-1');
        const err = await client.getCurrentWeather({ lat: 18.5, lon: 73.8, source: 'approx' }).catch(e => e);
        expect(err).toBeInstanceOf(WeatherFetchError);
        expect(err.status).toBe(503);
        expect(urls).toHaveLength(1);
    });
});

describe('the stamp of a saved log, through the real client', () => {
    const PLOT = 'plot-a';
    const grapes = { id: 'crop-grapes', name: 'Grapes', plots: [{ id: PLOT, name: 'द्राक्ष 1' }] } as unknown as CropProfile;
    const scope = { selectedPlotIds: [PLOT], selectedCropIds: ['crop-grapes'], mode: 'single', applyPolicy: 'SHARED' } as unknown as LogScope;
    const labour = [{ id: 'lab-1', type: 'HIRED', engagementType: 'hired_daily', count: 3 } as LabourEvent];
    const repo = { batchSave: vi.fn(async () => undefined), getAll: vi.fn(async () => []) } as unknown as LogsRepository;
    const profileAt = (lat: number, lon: number) => ({ activeOperatorId: 'owner', location: { lat, lon, source: 'unknown', updatedAt: '' } }) as unknown as FarmerProfile;
    const save = (profile: FarmerProfile) =>
        new LogCommandServiceImpl(repo, new BackendWeatherClient(() => 'farm-1')).createFromManual({ date: '2026-11-30', labour }, scope, [grapes], profile);

    // spec: plr-d10 pilot APK day (lane B2) - this used to carry the farm's place on the plot. A plot with no boundary of its own is PENDING and gets
    // no weather stamp at all (P4: the farm's weather is not the plot's); the log is still saved, nothing is asked of the server, nothing is logged as an error.
    it('no boundary, even when the profile has a place: no stamp on that plot, the log is saved, no weather request, NO console error', async () => {
        const urls = serveNoCentre();
        const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const [log] = await save(profileAt(18.5, 73.8));
        expect(log.weatherStamp).toBeUndefined();
        expect(urls).toEqual([]);
        expect(errors).not.toHaveBeenCalled();
    });

    it('no boundary and no place at all (a brand-new farm): no stamp, the log is saved, and NO console error', async () => {
        const urls = serveNoCentre();
        const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const logs = await save(profileAt(0, 0));
        expect(logs).toHaveLength(1);
        expect(logs[0].labour[0].count).toBe(3);
        expect(logs[0].weatherStamp).toBeUndefined();
        expect(urls.some(u => u.includes('lat='))).toBe(false);
        expect(errors).not.toHaveBeenCalled();
    });
});
