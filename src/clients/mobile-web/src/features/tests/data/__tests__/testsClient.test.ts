// @vitest-environment node
/**
 * spec: plr-d10-redesign-real-integration-2026-10-25 (WP-5 places), review B001 / B003 — the tests client
 * against the server's REAL wire shapes.
 *
 *   - B001: `POST /test-instances/{id}/report` answers `{ testInstanceId, status, recommendations }` where
 *     each recommendation is `TestRecommendationDto` in camelCase — `recommendationId`, not `id`. The client
 *     maps it to the phone's row (`id`) in one place and keeps the SERVER's `createdAtUtc`.
 *   - B003: a failure carries its HTTP status and the server's `{ error }` code, so the page can tell
 *     "not allowed" (403, an empty `Forbid()`) from "already moved on" (400 `ShramSafal.TestInvalidState`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../infrastructure/storage/AuthTokenStore', () => ({ getAuthSession: () => null }));

import {
    NO_SENT_TIME_CODE, TestsApiError, addRecommendationToPlan, getTestInstanceById, mapApiInstanceToDexie, mapApiRecommendationToDexie,
    markCollected, markSampleSent, recordResult,
} from '../testsClient';

const SERVER_REC = {
    recommendationId: '6f1c2b9e-0a4d-4c55-9f61-2d7e3a9b1c01',
    testInstanceId: 'ti-1',
    ruleCode: 'soil.n.low.apply-urea',
    titleEn: 'Nitrogen low — schedule urea',
    titleMr: 'नायट्रोजन कमी — युरिया नियोजन करा',
    suggestedActivityName: 'Urea application',
    suggestedOffsetDays: 3,
    createdAtUtc: '2026-10-25T05:59:58.123Z',
};

const reply = (status: number, body?: unknown) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
        if (body === undefined) throw new SyntaxError('Unexpected end of JSON input');
        return body;
    },
});

const fetchMock = vi.fn();
beforeEach(() => { vi.stubGlobal('fetch', fetchMock); });
afterEach(() => { fetchMock.mockReset(); vi.unstubAllGlobals(); });

describe('B001 — recommendations, from the server\'s shape to the phone\'s row', () => {
    it('maps recommendationId → id and keeps every other field, the server\'s time included', () => {
        expect(mapApiRecommendationToDexie(SERVER_REC)).toEqual({
            id: SERVER_REC.recommendationId,
            testInstanceId: 'ti-1',
            ruleCode: 'soil.n.low.apply-urea',
            titleEn: 'Nitrogen low — schedule urea',
            titleMr: 'नायट्रोजन कमी — युरिया नियोजन करा',
            suggestedActivityName: 'Urea application',
            suggestedOffsetDays: 3,
            createdAtUtc: '2026-10-25T05:59:58.123Z',
        });
    });

    it('recordResult hands every caller rows keyed by id', async () => {
        fetchMock.mockResolvedValue(reply(200, { testInstanceId: 'ti-1', status: 'Reported', recommendations: [SERVER_REC] }));
        const res = await recordResult('ti-1', [{ parameterCode: 'N', parameterValue: '140', unit: 'kg/ha' }], ['att-1']);
        expect(res.testInstanceId).toBe('ti-1');
        expect(res.status).toBe('Reported');
        expect(res.recommendations).toEqual([mapApiRecommendationToDexie(SERVER_REC)]);
        expect(res.recommendations[0].id).toBe(SERVER_REC.recommendationId);
        expect(res.recommendations[0]).not.toHaveProperty('recommendationId');
    });

    it('recordResult with no recommendations returns an empty list', async () => {
        fetchMock.mockResolvedValue(reply(200, { testInstanceId: 'ti-1', status: 'Reported', recommendations: [] }));
        expect((await recordResult('ti-1', [], ['att-1'])).recommendations).toEqual([]);
    });
});

describe('B003 — a failure says what the server said', () => {
    it('403 (Forbid, no body): status 403, no code', async () => {
        fetchMock.mockResolvedValue(reply(403));
        const err = await markCollected('ti-1').catch(e => e);
        expect(err).toBeInstanceOf(TestsApiError);
        expect(err).toMatchObject({ status: 403, code: undefined, message: 'markCollected failed (403)' });
    });

    it('400 with the server\'s { error } body: the code is kept', async () => {
        fetchMock.mockResolvedValue(reply(400, { error: 'ShramSafal.TestInvalidState', message: 'Test instance is not in a valid state for this action.' }));
        const err = await recordResult('ti-1', [], []).catch(e => e);
        expect(err).toMatchObject({ status: 400, code: 'ShramSafal.TestInvalidState' });
        expect(err.message).toBe('recordResult failed (400) ShramSafal.TestInvalidState');
    });

    it('every call uses it — addRecommendationToPlan too', async () => {
        fetchMock.mockResolvedValue(reply(500, { error: 'ShramSafal.Unexpected' }));
        await expect(addRecommendationToPlan({
            cropCycleId: 'c', farmId: 'f', activityName: 'a', stage: 's', plannedDate: '2026-10-29', reason: 'r',
        })).rejects.toMatchObject({ name: 'TestsApiError', status: 500, code: 'ShramSafal.Unexpected' });
    });
});

// ------------------------------------------------------------------- register G21 - "sample sent"

/** `TestInstanceDto` as the server writes it: `sentByUserId` / `sentAtUtc` only when the step was recorded. */
const apiInstance = (extra: Record<string, unknown> = {}) => ({
    testInstanceId: 'ti-1', testProtocolId: 'proto-1', testProtocolName: 'Soil basic', protocolKind: 'Soil',
    cropCycleId: 'cycle-1', farmId: 'farm-1', plotId: 'plot-1', stageName: 'Flowering', plannedDueDate: '2026-10-20',
    status: 'Collected', collectedByUserId: 'user-1', collectedAtUtc: '2026-10-21T05:00:00Z', reportedByUserId: null,
    reportedAtUtc: null, attachmentCount: 0, resultCount: 0, modifiedAtUtc: '2026-10-22T05:00:00Z', ...extra,
});

describe('G21 - the sent fields, from the server\'s shape to the phone\'s row', () => {
    it('maps sentByUserId and sentAtUtc as the server stamped them', () => {
        const row = mapApiInstanceToDexie(apiInstance({ sentByUserId: 'user-2', sentAtUtc: '2026-10-22T05:00:00Z' }));
        expect(row.sentByUserId).toBe('user-2');
        expect(row.sentAtUtc).toBe('2026-10-22T05:00:00Z');
        expect(row.status).toBe(1); // Collected: the step does not change the status
    });

    it('absent keys (the server omits them until the step is recorded) stay absent - not an empty string, not a time', () => {
        const row = mapApiInstanceToDexie(apiInstance());
        expect(row.sentAtUtc).toBeUndefined();
        expect(row.sentByUserId).toBeUndefined();
        const explicitNull = mapApiInstanceToDexie(apiInstance({ sentByUserId: null, sentAtUtc: null }));
        expect(explicitNull.sentAtUtc).toBeUndefined();
        expect(explicitNull.sentByUserId).toBeUndefined();
    });

    it('a single-instance read (the test\'s own page) carries them too', async () => {
        fetchMock.mockResolvedValue(reply(200, apiInstance({ sentByUserId: 'user-2', sentAtUtc: '2026-10-22T05:00:00Z' })));
        expect((await getTestInstanceById('ti-1')).sentAtUtc).toBe('2026-10-22T05:00:00Z');
    });
});

describe('G21 - markSampleSent', () => {
    it('POSTs /shramsafal/test-instances/{id}/send with no body and returns the server\'s row', async () => {
        fetchMock.mockResolvedValue(reply(200, apiInstance({ sentByUserId: 'user-1', sentAtUtc: '2026-10-22T05:00:00Z' })));
        const row = await markSampleSent('ti-1');

        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0];
        expect(new URL(String(url)).pathname).toBe('/shramsafal/test-instances/ti-1/send');
        expect(init.method).toBe('POST');
        expect(init.body).toBeUndefined();
        expect(row.id).toBe('ti-1');
        expect(row.sentAtUtc).toBe('2026-10-22T05:00:00Z');
        expect(row.sentByUserId).toBe('user-1');
    });

    it('403 (Forbid, no body): status 403, no code, and the message names the operation', async () => {
        fetchMock.mockResolvedValue(reply(403));
        const err = await markSampleSent('ti-1').catch(e => e);
        expect(err).toBeInstanceOf(TestsApiError);
        expect(err).toMatchObject({ status: 403, code: undefined, message: 'markSampleSent failed (403)' });
    });

    it('400 TestInvalidState (a second send, or not collected): the code is kept', async () => {
        fetchMock.mockResolvedValue(reply(400, { error: 'ShramSafal.TestInvalidState', message: 'x' }));
        const err = await markSampleSent('ti-1').catch(e => e);
        expect(err).toMatchObject({ status: 400, code: 'ShramSafal.TestInvalidState' });
        expect(err.message).toBe('markSampleSent failed (400) ShramSafal.TestInvalidState');
    });

    it('404 (a server from before G21 has no such route): a failure, never a sent test', async () => {
        fetchMock.mockResolvedValue(reply(404));
        await expect(markSampleSent('ti-1')).rejects.toMatchObject({ name: 'TestsApiError', status: 404 });
    });

    it('a 200 with no sentAtUtc is refused: the day must be the server\'s', async () => {
        fetchMock.mockResolvedValue(reply(200, apiInstance()));
        await expect(markSampleSent('ti-1')).rejects.toMatchObject({ name: 'TestsApiError', status: 200, code: NO_SENT_TIME_CODE });
    });
});
