import { describe, it, expect, vi } from 'vitest';
import { FarmAnchoredWeatherService } from '../FarmAnchoredWeatherService';

describe('FarmAnchoredWeatherService coordinate forwarding', () => {
    it('exposes + forwards the coord methods to the inner client (raw coords, not farm-anchored)', async () => {
        const inner = {
            getCurrentWeather: vi.fn(),
            getForecast: vi.fn(),
            getCurrentWeatherByCoords: vi.fn(async () => ({ id: 'w', plotId: 'device' })),
            getForecastByCoords: vi.fn(async () => ([{ date: '2026-07-09' }])),
        };
        const farmGeography = { getFarmCentre: vi.fn() };
        const svc = new FarmAnchoredWeatherService(inner as never, farmGeography as never, () => 'farm-1');

        // The useWeatherMonitor capability guard checks these exist on the wrapper.
        expect(typeof svc.getCurrentWeatherByCoords).toBe('function');
        expect(typeof svc.getForecastByCoords).toBe('function');

        await svc.getCurrentWeatherByCoords(20.1, 73.7);
        expect(inner.getCurrentWeatherByCoords).toHaveBeenCalledWith(20.1, 73.7);
        // farm-centre resolution must NOT run for coord weather
        expect(farmGeography.getFarmCentre).not.toHaveBeenCalled();

        await svc.getForecastByCoords(20.1, 73.7, 7);
        expect(inner.getForecastByCoords).toHaveBeenCalledWith(20.1, 73.7, 7);
    });
});

describe('FarmAnchoredWeatherService and a plot measured in the field', () => {
    const inner = () => ({
        getCurrentWeather: vi.fn(async () => ({ id: 'farm' })),
        getForecast: vi.fn(async () => []),
        getCurrentWeatherByCoords: vi.fn(async () => ({ id: 'plot' })),
        getForecastByCoords: vi.fn(async () => []),
    });
    const farmGeography = () => ({ getFarmCentre: vi.fn(async () => ({ lat: 20.5, lng: 74.5 })) });

    it('asks at the plot\'s own centre, never the farm\'s', async () => {
        const client = inner();
        const farm = farmGeography();
        const svc = new FarmAnchoredWeatherService(client as never, farm as never, () => 'farm-1');
        const geo = { lat: 20.1, lon: 73.7, source: 'measured_boundary' as const };

        await svc.getCurrentWeather(geo);
        await svc.getForecast(geo);

        expect(client.getCurrentWeatherByCoords).toHaveBeenCalledWith(20.1, 73.7);
        expect(client.getForecastByCoords).toHaveBeenCalledWith(20.1, 73.7, 7);
        expect(client.getCurrentWeather).not.toHaveBeenCalled();
        expect(farm.getFarmCentre).not.toHaveBeenCalled();
    });

    it('still anchors a plot that was not measured to the farm centre', async () => {
        const client = inner();
        const svc = new FarmAnchoredWeatherService(client as never, farmGeography() as never, () => '11111111-1111-4111-8111-111111111111');
        await svc.getCurrentWeather({ lat: 1, lon: 2, source: 'approx' });
        expect(client.getCurrentWeather).toHaveBeenCalledWith(expect.objectContaining({ lat: 20.5, lon: 74.5 }));
        expect(client.getCurrentWeatherByCoords).not.toHaveBeenCalled();
    });
});
