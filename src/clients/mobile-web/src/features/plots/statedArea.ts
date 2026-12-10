/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day 10 Dec, lane B2; architect condition C1; doctrine P4, P10, P11)
 *
 * The farmer's typed farm land ("तुमची एकूण जमीन किती एकर?", add-plot card 1). The server keeps it as the farm's STATED area:
 *   PUT /shramsafal/farms/{farmId}/stated-area   body { "acres": number }  -> 204        (lane A builds the route)
 *   GET /shramsafal/farms/{farmId}/stated-area                             -> { acres, setAtUtc }
 * It is a number HE typed, never a measurement: it is not added to any plot area and nothing here ever turns it into a boundary (P4).
 *
 * Offline, or an old server (404 / 405 / 5xx / no network): the number is NOT lost and NOT shown as saved. A pending mark stays in the
 * phone's own `uiPrefs` (no Dexie version change) and is sent again by `retryPendingStatedAreas` (P10: the server's answer is the truth,
 * what is on the phone is an intent not yet acknowledged). An answer that can never succeed (not an owner, a bad number) is dropped, not
 * retried for ever. The network is a parameter (`StatedAreaTransport`) so every path is tested against a fake; nothing here calls a server
 * on its own.
 */
import { z } from 'zod';
import { apiFetch } from '../../infrastructure/api/apiFetch';
import { getDatabase } from '../../infrastructure/storage/DexieDatabase';

export const STATED_AREA_PENDING_KEY = 'agrisync_stated_area_pending_v1';
/** A client-side sanity bound for a typed farm land (acres); not a server rule. A larger number is a typing slip, so nothing is sent. */
export const STATED_AREA_MAX_ACRES = 100000;

export interface StatedAreaAnswer { status: number; body?: unknown }
export interface StatedAreaTransport {
    put(farmId: string, acres: number): Promise<StatedAreaAnswer>;
    get(farmId: string): Promise<StatedAreaAnswer>;
}

/** The real transport: the authenticated `apiFetch` (token, refresh once). Only built where the app runs, never in a test. */
export const apiStatedAreaTransport: StatedAreaTransport = {
    async put(farmId, acres) {
        const res = await apiFetch(`/shramsafal/farms/${encodeURIComponent(farmId)}/stated-area`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ acres }),
        });
        return { status: res.status };
    },
    async get(farmId) {
        const res = await apiFetch(`/shramsafal/farms/${encodeURIComponent(farmId)}/stated-area`, { method: 'GET' });
        let body: unknown;
        if (res.ok) {
            try { body = await res.json(); } catch { body = undefined; }
        }
        return { status: res.status, body };
    },
};

export type StatedAreaOutcome = 'saved' | 'pending' | 'refused' | 'invalid' | 'no-farm';

const pendingSchema = z.object({
    version: z.literal(1),
    marks: z.array(z.object({ farmId: z.string().min(1), acres: z.number().positive(), typedAtUtc: z.string() })),
});
export type PendingStatedArea = z.infer<typeof pendingSchema>['marks'][number];

export async function readPendingStatedAreas(): Promise<PendingStatedArea[]> {
    try {
        const row = await getDatabase().uiPrefs.get(STATED_AREA_PENDING_KEY);
        const parsed = pendingSchema.safeParse(row?.value);
        return parsed.success ? parsed.data.marks : [];
    } catch {
        return [];
    }
}

async function writePending(marks: PendingStatedArea[]): Promise<void> {
    await getDatabase().uiPrefs.put({ key: STATED_AREA_PENDING_KEY, value: { version: 1, marks } });
}

const isAcceptable = (acres: number) => Number.isFinite(acres) && acres > 0 && acres <= STATED_AREA_MAX_ACRES;

/** 2xx = the server has it. 400 / 403 / 422 = it will never take this from this person: no retry. Anything else (404, 405, 5xx, 401): try later. */
type Verdict = 'saved' | 'refused' | 'later';
function verdictOf(status: number): Verdict {
    if (status >= 200 && status < 300) return 'saved';
    if (status === 400 || status === 403 || status === 422) return 'refused';
    return 'later';
}

async function send(transport: StatedAreaTransport, farmId: string, acres: number): Promise<Verdict> {
    try {
        return verdictOf((await transport.put(farmId, acres)).status);
    } catch {
        return 'later'; // no network
    }
}

/** Send the typed land. `saved` only when the server answered with success; otherwise a pending mark is kept (or, for a refusal, dropped). */
export async function saveStatedArea(farmId: string | null, acres: number, transport: StatedAreaTransport = apiStatedAreaTransport): Promise<StatedAreaOutcome> {
    if (!farmId) return 'no-farm';
    if (!isAcceptable(acres)) return 'invalid';

    const verdict = await send(transport, farmId, acres);
    const marks = await readPendingStatedAreas();
    const hadMark = marks.some(m => m.farmId === farmId);
    if (verdict === 'later') {
        const mark: PendingStatedArea = { farmId, acres, typedAtUtc: new Date().toISOString() };
        // the newest number for a farm replaces its older pending one, in the same place in the list
        await writePending(hadMark ? marks.map(m => (m.farmId === farmId ? mark : m)) : [...marks, mark]);
        return 'pending';
    }
    // saved or refused: an older number for this farm must not be sent after it
    if (hadMark) await writePending(marks.filter(m => m.farmId !== farmId));
    return verdict;
}

/** Send every pending mark again. Returns the marks still pending (the ones the server did not take yet). */
export async function retryPendingStatedAreas(transport: StatedAreaTransport = apiStatedAreaTransport): Promise<PendingStatedArea[]> {
    const marks = await readPendingStatedAreas();
    if (marks.length === 0) return [];
    const left: PendingStatedArea[] = [];
    for (const mark of marks) {
        if ((await send(transport, mark.farmId, mark.acres)) === 'later') left.push(mark);
    }
    // a number typed while these were in flight (a newer mark for the same farm) must survive
    const now = await readPendingStatedAreas();
    const sent = new Map(marks.map(m => [m.farmId, m.typedAtUtc]));
    const newer = now.filter(m => sent.get(m.farmId) !== m.typedAtUtc);
    const merged = [...left.filter(m => !newer.some(n => n.farmId === m.farmId)), ...newer];
    await writePending(merged);
    return merged;
}

const answerSchema = z.object({ acres: z.number().nullable(), setAtUtc: z.string().nullable() });
export type StatedAreaOnServer = z.infer<typeof answerSchema>;

/** What the server holds for the farm. null = no answer to trust (an old server, a fault, offline, an unreadable body): never a guess. */
export async function readStatedArea(farmId: string, transport: StatedAreaTransport = apiStatedAreaTransport): Promise<StatedAreaOnServer | null> {
    try {
        const answer = await transport.get(farmId);
        if (answer.status < 200 || answer.status >= 300) return null;
        const parsed = answerSchema.safeParse(answer.body);
        return parsed.success ? parsed.data : null;
    } catch {
        return null;
    }
}
