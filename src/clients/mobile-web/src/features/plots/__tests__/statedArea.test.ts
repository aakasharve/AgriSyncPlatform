/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day 10 Dec, lane B2; architect condition C1)
 *
 * The farmer's typed farm land (acres) goes to the SERVER: `PUT /shramsafal/farms/{farmId}/stated-area` body `{ "acres": n }` -> 204, and
 * `GET` -> `{ acres, setAtUtc }`. Lane A builds the route; here it is a FAKE transport (no call to any server). Offline or an old server
 * (404 / 405 / 5xx / network): a pending mark stays in Dexie and is retried; it is NEVER shown as saved (P10, P11). A refusal that can
 * never succeed (not an owner, a bad number) is not retried.
 */
// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import {
    STATED_AREA_MAX_ACRES, readPendingStatedAreas, readStatedArea, retryPendingStatedAreas, saveStatedArea,
    type StatedAreaTransport,
} from '../statedArea';

const FARM = 'f0000000-0000-4000-8000-000000000001';
const OTHER = 'f0000000-0000-4000-8000-000000000002';

interface Call { method: 'PUT' | 'GET'; farmId: string; acres?: number }
function fakeTransport(answer: (c: Call) => { status: number; body?: unknown } | Error) {
    const calls: Call[] = [];
    const t: StatedAreaTransport = {
        put: async (farmId, acres) => { const c: Call = { method: 'PUT', farmId, acres }; calls.push(c); const a = answer(c); if (a instanceof Error) throw a; return a; },
        get: async (farmId) => { const c: Call = { method: 'GET', farmId }; calls.push(c); const a = answer(c); if (a instanceof Error) throw a; return a; },
    };
    return { t, calls };
}

beforeEach(async () => { await getDatabase().uiPrefs.clear(); });

describe('saveStatedArea', () => {
    it('204 = saved: one PUT with the acres, no mark kept', async () => {
        const { t, calls } = fakeTransport(() => ({ status: 204 }));
        expect(await saveStatedArea(FARM, 4.5, t)).toBe('saved');
        expect(calls).toEqual([{ method: 'PUT', farmId: FARM, acres: 4.5 }]);
        expect(await readPendingStatedAreas()).toEqual([]);
    });

    it.each([[404], [405], [500], [503]])('status %i (an old server, a fault): NOT saved, a pending mark is kept', async (status) => {
        const { t } = fakeTransport(() => ({ status }));
        expect(await saveStatedArea(FARM, 4, t)).toBe('pending');
        expect(await readPendingStatedAreas()).toEqual([expect.objectContaining({ farmId: FARM, acres: 4 })]);
    });

    it('offline (the request throws): NOT saved, a pending mark is kept', async () => {
        const { t } = fakeTransport(() => new TypeError('Failed to fetch'));
        expect(await saveStatedArea(FARM, 7, t)).toBe('pending');
        expect((await readPendingStatedAreas())[0]).toMatchObject({ farmId: FARM, acres: 7 });
    });

    it('403 / 400 can never succeed: refused, and no mark is kept to retry for ever', async () => {
        for (const status of [403, 400, 422]) {
            const { t } = fakeTransport(() => ({ status }));
            expect(await saveStatedArea(FARM, 4, t)).toBe('refused');
        }
        expect(await readPendingStatedAreas()).toEqual([]);
    });

    it.each([[0], [-1], [Number.NaN], [STATED_AREA_MAX_ACRES + 1]])('%s acres is invalid: nothing is sent, nothing kept', async (acres) => {
        const { t, calls } = fakeTransport(() => ({ status: 204 }));
        expect(await saveStatedArea(FARM, acres, t)).toBe('invalid');
        expect(calls).toHaveLength(0);
        expect(await readPendingStatedAreas()).toEqual([]);
    });

    it('with no farm open nothing can be sent or attributed: "no-farm", nothing kept', async () => {
        const { t, calls } = fakeTransport(() => ({ status: 204 }));
        expect(await saveStatedArea(null, 4, t)).toBe('no-farm');
        expect(calls).toHaveLength(0);
        expect(await readPendingStatedAreas()).toEqual([]);
    });

    it('the latest number typed for a farm replaces its older pending one; another farm keeps its own', async () => {
        const down = fakeTransport(() => ({ status: 404 })).t;
        await saveStatedArea(FARM, 4, down);
        await saveStatedArea(OTHER, 9, down);
        await saveStatedArea(FARM, 6, down);
        const marks = await readPendingStatedAreas();
        expect(marks.map(m => [m.farmId, m.acres]).sort()).toEqual([[FARM, 6], [OTHER, 9]].sort());
    });

    it('a later success for the farm clears its pending mark', async () => {
        await saveStatedArea(FARM, 4, fakeTransport(() => ({ status: 404 })).t);
        expect(await saveStatedArea(FARM, 4, fakeTransport(() => ({ status: 204 })).t)).toBe('saved');
        expect(await readPendingStatedAreas()).toEqual([]);
    });
});

describe('retryPendingStatedAreas', () => {
    it('sends every pending mark again; the ones the server takes are cleared, the ones still failing stay', async () => {
        const down = fakeTransport(() => ({ status: 404 })).t;
        await saveStatedArea(FARM, 4, down);
        await saveStatedArea(OTHER, 9, down);

        const { t, calls } = fakeTransport(c => (c.farmId === FARM ? { status: 204 } : { status: 503 }));
        const left = await retryPendingStatedAreas(t);

        expect(calls.map(c => [c.farmId, c.acres])).toEqual([[FARM, 4], [OTHER, 9]]);
        expect(left.map(m => m.farmId)).toEqual([OTHER]);
        expect((await readPendingStatedAreas()).map(m => m.farmId)).toEqual([OTHER]);
    });

    it('a mark the server now refuses for good is dropped, not retried for ever', async () => {
        await saveStatedArea(FARM, 4, fakeTransport(() => ({ status: 404 })).t);
        expect(await retryPendingStatedAreas(fakeTransport(() => ({ status: 403 })).t)).toEqual([]);
        expect(await readPendingStatedAreas()).toEqual([]);
    });

    it('does nothing (and calls nothing) when nothing is pending', async () => {
        const { t, calls } = fakeTransport(() => ({ status: 204 }));
        expect(await retryPendingStatedAreas(t)).toEqual([]);
        expect(calls).toHaveLength(0);
    });
});

describe('readStatedArea', () => {
    it('reads { acres, setAtUtc }', async () => {
        const { t } = fakeTransport(() => ({ status: 200, body: { acres: 12.5, setAtUtc: '2026-12-10T05:00:00Z' } }));
        expect(await readStatedArea(FARM, t)).toEqual({ acres: 12.5, setAtUtc: '2026-12-10T05:00:00Z' });
    });

    it('nothing stated is null; an old server (404), a fault or an unreadable body is null too, never a guess', async () => {
        expect(await readStatedArea(FARM, fakeTransport(() => ({ status: 200, body: { acres: null, setAtUtc: null } })).t)).toEqual({ acres: null, setAtUtc: null });
        expect(await readStatedArea(FARM, fakeTransport(() => ({ status: 404 })).t)).toBeNull();
        expect(await readStatedArea(FARM, fakeTransport(() => ({ status: 200, body: { acres: 'many' } })).t)).toBeNull();
        expect(await readStatedArea(FARM, fakeTransport(() => new Error('offline')).t)).toBeNull();
    });
});
