// @vitest-environment jsdom
// spec: register S10 (TEST-APP-COMPLETION-2026-12-04) - the sync step does not ask for day cards the server said are "not there" (404) on every round. It asks again
// only when something that could change the answer changes. Every other failure is retried on every round, as before. The real store and the real phone database are used.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { REFERENCE_DATA_VERSION_META_KEY } from '../../../sync/pull/reconcilers/referenceDataReconciler';
import { keepDayCardsForOffline } from '../dayCardsOfflineKeep';

const now = '2026-12-04T10:00:00.000Z';
let n = 0;
/** A new version id for each test: what is remembered lives as long as the app does. */
const version = () => `a1a1a1a1-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const answering = (status: number) => vi.fn((_path: string, _init: RequestInit) => Promise.resolve(new Response('', { status })));
const follow = (templateId: string, id = 's-1', state = 'Active') => getDatabase().scheduleSubscriptions.put(
    { id, farmId: 'farm-1', plotId: `plot-${id}`, cropCycleId: 'cycle-1', templateId, referenceDate: null, state: state as 'Active', adoptedAtUtc: now });

beforeEach(async () => {
    await getDatabase().delete();
    await resetDatabase();
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => true });
});

const rounds = async (count: number, ids: string[], send: ReturnType<typeof answering>) => {
    for (let i = 0; i < count; i += 1) await keepDayCardsForOffline(ids, getDatabase(), send);
};

describe('day cards the server says are not there', () => {
    it('are asked once, not on every sync round; another version is still asked', async () => {
        const gone = version();
        await follow(gone);
        const send = answering(404);
        await rounds(3, [], send);
        expect(send).toHaveBeenCalledTimes(1);

        const other = version();
        await rounds(2, [other], send);
        expect(send).toHaveBeenCalledTimes(2);
        expect(send.mock.calls[1][0]).toContain(other);
    });

    it.each([
        ['another plot starts following the version', (id: string) => follow(id, 's-2')],
        ['the plot row that follows it changes', (id: string) => follow(id, 's-1', 'Completed').then(() => follow(id, 's-3'))],
        ['the server sends another schedule list', () => getDatabase().appMeta.put({ key: REFERENCE_DATA_VERSION_META_KEY, value: 'list-2', updatedAt: now })],
        ['he is on another farm', () => getDatabase().farms.put({ id: 'farm-2', payload: {}, updatedAt: now })],
    ] as const)('are asked again when %s, and then once more only', async (_what, change) => {
        const id = version();
        await follow(id);
        const send = answering(404);
        await rounds(2, [id], send);
        expect(send).toHaveBeenCalledTimes(1);

        await change(id);
        await rounds(3, [id], send);
        expect(send).toHaveBeenCalledTimes(2);
    });

    it.each([500, 503, 403])('a %i is not "not there": it is tried again on every round, as before', async status => {
        const id = version();
        const send = answering(status);
        await rounds(3, [id], send);
        expect(send).toHaveBeenCalledTimes(3);
    });

    it('a request that never reached the server is tried again on every round', async () => {
        const id = version();
        const send = vi.fn((_path: string, _init: RequestInit) => Promise.reject(new TypeError('Failed to fetch')));
        await rounds(3, [id], send);
        expect(send).toHaveBeenCalledTimes(3);
    });
});
