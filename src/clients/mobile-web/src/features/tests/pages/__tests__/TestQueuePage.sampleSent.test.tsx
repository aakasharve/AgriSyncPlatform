// @vitest-environment jsdom
/**
 * spec: plr-d10 (test app register G21; founder D-20; words register P25) - the phone half of "sample sent" on चाचण्या.
 *
 * What must hold:
 *   - the step is offered ONLY on a collected test the server has not recorded as sent (not on a due, overdue or
 *     reported one, and not on one already sent);
 *   - tapping it asks "लॅबला नमुना पाठवला का?" and "हो, पाठवला" sends exactly ONE `POST /test-instances/{id}/send`
 *     (a double tap too), with no body;
 *   - the card then says "नमुना पाठवला · 22 ऑक्टो" - the SERVER's `sentAtUtc`, not the phone's clock - and
 *     "लॅबचा निकाल यायचा आहे", and the button is gone;
 *   - a failed call (500, 403, 400 TestInvalidState, or a 200 with no sent time) never marks it sent: the card is
 *     as it was, the phone's copy is not written, and the farmer reads the failure in Marathi;
 *   - a refresh from the server shows the sent day it holds (another phone sent it);
 *   - no English is left on the card or on the sheet.
 *
 * The REAL `testsClient` runs against a fake server (`fetch` stubbed) answering in the server's own JSON shape
 * (`TestInstanceDto`, `sentByUserId` / `sentAtUtc` written only when set). The phone's database is a stub; both
 * sheets are real. Harness as `TestQueuePage.redesign.test.tsx`.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown> & { id: string; status: number };

const farm: { role: string; id: string | null } = { role: 'Owner', id: 'farm-1' };
vi.mock('../../../../core/session/FarmContext', () => ({
    useFarmContext: () => ({
        currentFarmId: farm.id,
        currentFarm: farm.id ? { farmId: farm.id, role: farm.role } : null,
        meContext: { me: { displayName: 'सुरेश' } },
    }),
}));
vi.mock('../../../../infrastructure/storage/AuthTokenStore', () => ({ getAuthSession: () => null }));

const store: { rows: Row[]; cycles: { id: string }[] } = { rows: [], cycles: [] };
const upsert = (row: Row) => { store.rows = [...store.rows.filter(r => r.id !== row.id), row]; };
const db = {
    testInstances: {
        where: () => ({ equals: () => ({ toArray: async () => store.rows }) }),
        bulkPut: vi.fn(async (rows: Row[]) => { rows.forEach(upsert); }),
        put: vi.fn(async (row: Row) => { upsert(row); }),
    },
    testProtocols: { toArray: async () => [] },
    testRecommendations: { bulkPut: vi.fn(async () => undefined) },
    plots: {
        where: () => ({ equals: () => ({ toArray: async () => [{ id: 'plot-1', farmId: 'farm-1', payload: { name: 'विहिरीजवळचा' } }] }) }),
    },
    cropCycles: { where: () => ({ equals: () => ({ toArray: async () => store.cycles }) }) },
};
vi.mock('../../../../infrastructure/storage/DexieDatabase', () => ({ getDatabase: () => db }));
vi.mock('../../../../application/use-cases/CaptureAttachment', () => ({ captureAttachment: vi.fn() }));

// ---------------------------------------------------------------- the fake server

type Reply = { status: number; body?: unknown };
const server = {
    queue: vi.fn(async (_cycleId: string): Promise<Reply> => ({ status: 200, body: [] })),
    send: vi.fn(async (_id: string): Promise<Reply> => ({ status: 500 })),
};
const fakeFetch = vi.fn(async (url: string, _init?: { method?: string; body?: unknown }) => {
    const u = new URL(url);
    let m: RegExpMatchArray | null;
    let reply: Reply;
    if ((m = u.pathname.match(/\/shramsafal\/test-instances\/([^/]+)\/send$/))) reply = await server.send(m[1]);
    else if (u.pathname.endsWith('/shramsafal/test-instances')) reply = await server.queue(u.searchParams.get('cropCycleId') ?? '');
    else reply = { status: 404, body: { error: 'ShramSafal.NotRouted' } };
    return {
        ok: reply.status >= 200 && reply.status < 300,
        status: reply.status,
        json: async () => {
            if (reply.body === undefined) throw new SyntaxError('Unexpected end of JSON input'); // e.g. 403 Forbid()
            return reply.body;
        },
    };
});
const sendCalls = () => fakeFetch.mock.calls.filter(([url]) => String(url).endsWith('/send'));

import TestQueuePage from '../TestQueuePage';

const base = {
    testProtocolId: 'proto-1', cropCycleId: 'cycle-1', farmId: 'farm-1', plotId: 'plot-1', stageName: 'फुलोरा',
    attachmentIds: [], results: [], protocolKind: 0, testProtocolName: 'माती परीक्षण',
    modifiedAtUtc: '2026-10-01T00:00:00.000Z', createdAtUtc: '2026-10-01T00:00:00.000Z',
};
const row = (id: string, status: number, extra: Record<string, unknown> = {}): Row => ({ ...base, id, status, plannedDueDate: '2026-10-20', ...extra });
const FIXTURE: Row[] = [
    row('t-due', 0, { plannedDueDate: '2026-10-30' }),
    row('t-over', 3, { plannedDueDate: '2026-10-01' }),
    row('t-coll', 1, { collectedAtUtc: '2026-10-21T05:00:00Z' }),
    row('t-sent', 1, { collectedAtUtc: '2026-10-21T05:00:00Z', sentByUserId: 'user-9', sentAtUtc: '2026-10-22T05:00:00Z' }),
    row('t-rep', 2, { reportedAtUtc: '2026-10-23T05:00:00Z', sentAtUtc: '2026-10-22T05:00:00Z' }),
];

/** `TestInstanceDto` as the server serialises it: `sentByUserId` / `sentAtUtc` are written only when set. */
const apiInstance = (id: string, status: string, extra: Record<string, unknown> = {}) => ({
    testInstanceId: id, testProtocolId: 'proto-1', testProtocolName: 'माती परीक्षण', protocolKind: 'Soil',
    cropCycleId: 'cycle-1', farmId: 'farm-1', plotId: 'plot-1', stageName: 'फुलोरा', plannedDueDate: '2026-10-20',
    status, collectedByUserId: 'user-1', collectedAtUtc: '2026-10-21T05:00:00Z', reportedByUserId: null, reportedAtUtc: null,
    attachmentCount: 0, resultCount: 0, modifiedAtUtc: '2026-10-25T06:00:00Z', ...extra,
});

function latinLeftovers(): string[] {
    const found: string[] = [...((document.body.textContent ?? '').match(/[A-Za-z]+/g) ?? [])];
    document.body.querySelectorAll('[placeholder],[aria-label],[alt],[title]').forEach(el => {
        ['placeholder', 'aria-label', 'alt', 'title'].forEach(a => {
            const v = el.getAttribute(a);
            if (v && /[A-Za-z]/.test(v)) found.push(`${a}=${v}`);
        });
    });
    return found;
}

const openPage = async () => {
    const view = render(<TestQueuePage />);
    await screen.findByTestId('tests-filter-All');
    return view;
};

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-25T06:00:00Z')); // 11:30 in the morning, 25 Oct, IST
    vi.stubGlobal('fetch', fakeFetch);
    store.rows = FIXTURE.map(r => ({ ...r }));
    store.cycles = [];
    farm.role = 'Owner';
    farm.id = 'farm-1';
    server.queue.mockImplementation(async () => ({ status: 200, body: [] }));
    server.send.mockImplementation(async () => ({ status: 500 }));
});
afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    window.history.replaceState({}, '', '/');
});

describe('नमुना पाठवला - where the step is offered', () => {
    it('only on a collected test the server has not recorded as sent', async () => {
        await openPage();
        fireEvent.click(screen.getByTestId('tests-reported-toggle'));

        expect(screen.getByTestId('test-send-t-coll')).toHaveTextContent('नमुना पाठवला');
        expect(screen.queryByTestId('test-send-t-due')).toBeNull();
        expect(screen.queryByTestId('test-send-t-over')).toBeNull();
        expect(screen.queryByTestId('test-send-t-sent')).toBeNull(); // already sent
        expect(screen.queryByTestId('test-send-t-rep')).toBeNull(); // the result is in: the step is over
        // the card's own first button is untouched
        expect(screen.getByTestId('test-action-t-coll')).toHaveTextContent('निकाल नोंदवा');
    });

    it('a sent card says the server\'s day and that the lab report is awaited; an unsent one says neither', async () => {
        await openPage();

        expect(screen.getByTestId('test-sent-t-sent')).toHaveTextContent('नमुना पाठवला · 22 ऑक्टो');
        expect(screen.getByTestId('test-sent-state-t-sent')).toHaveTextContent('लॅबचा निकाल यायचा आहे');
        expect(screen.queryByTestId('test-sent-t-coll')).toBeNull();
        expect(screen.queryByTestId('test-sent-state-t-coll')).toBeNull();
        // a reported card does not carry the sent lines (the result is in)
        fireEvent.click(screen.getByTestId('tests-reported-toggle'));
        expect(screen.queryByTestId('test-sent-t-rep')).toBeNull();
    });

    // PAGE-level: the sentence is said by a card the server records as sent, and by nothing else - not by the collected group's header either.
    const WAITING = 'लॅबचा निकाल यायचा आहे';
    const timesOnPage = () => (document.body.textContent ?? '').split(WAITING).length - 1;
    const sentCollected = (id: string) => row(id, 1, { collectedAtUtc: '2026-10-21T05:00:00Z', sentByUserId: 'user-9', sentAtUtc: '2026-10-22T05:00:00Z' });
    const unsentCollected = (id: string) => row(id, 1, { collectedAtUtc: '2026-10-21T05:00:00Z' });

    it('the waiting sentence occurs on the page exactly as many times as there are SENT collected cards (here one, beside an unsent one)', async () => {
        await openPage();
        expect(screen.getAllByTestId(/^test-sent-state-/)).toHaveLength(1);
        expect(timesOnPage()).toBe(1);
        expect(screen.getByTestId('test-sent-state-t-sent')).toHaveTextContent(WAITING);
        expect(screen.getByTestId('test-card-t-coll')).not.toHaveTextContent(WAITING);
        // opening the reported group adds no more (a reported card is past waiting, even one the server once recorded as sent)
        fireEvent.click(screen.getByTestId('tests-reported-toggle'));
        expect(timesOnPage()).toBe(1);
    });

    it('three sent collected cards and two unsent ones: the sentence occurs three times, once per sent card', async () => {
        store.rows = [
            sentCollected('s-1'), unsentCollected('u-1'), sentCollected('s-2'), unsentCollected('u-2'), sentCollected('s-3'),
            row('t-due', 0, { plannedDueDate: '2026-10-30' }), row('t-over', 3, { plannedDueDate: '2026-10-01' }),
        ];
        await openPage();
        expect(screen.getAllByTestId(/^test-send-/)).toHaveLength(2); // the two unsent ones still offer the step
        expect(screen.getAllByTestId(/^test-sent-state-/)).toHaveLength(3);
        expect(timesOnPage()).toBe(3);
        for (const id of ['s-1', 's-2', 's-3']) expect(screen.getByTestId(`test-card-${id}`)).toHaveTextContent(WAITING);
        for (const id of ['u-1', 'u-2', 't-due', 't-over']) expect(screen.getByTestId(`test-card-${id}`)).not.toHaveTextContent(WAITING);
    });

    it('only unsent collected cards (and due or overdue ones): the sentence is nowhere on the page - not in a card, not in a group header', async () => {
        store.rows = [unsentCollected('u-1'), unsentCollected('u-2'), row('t-due', 0, { plannedDueDate: '2026-10-30' }), row('t-over', 3, { plannedDueDate: '2026-10-01' })];
        await openPage();
        expect(screen.getAllByTestId(/^test-send-/)).toHaveLength(2);
        expect(screen.queryAllByTestId(/^test-sent-state-/)).toHaveLength(0);
        expect(timesOnPage()).toBe(0);
        expect(screen.queryByText(WAITING)).toBeNull();
    });
});

describe('नमुना पाठवला - the step calls the real thing', () => {
    it('asks the question, sends ONE POST /send with no body, and the card shows the server\'s day', async () => {
        server.send.mockImplementation(async (id: string) => ({
            status: 200, body: apiInstance(id, 'Collected', { sentByUserId: 'user-1', sentAtUtc: '2026-10-25T06:00:00Z' }),
        }));
        await openPage();

        fireEvent.click(screen.getByTestId('test-send-t-coll'));
        const sheet = screen.getByTestId('send-sheet');
        expect(within(sheet).getByText('लॅबला नमुना पाठवला का?', { selector: 'h3' })).toBeInTheDocument();
        expect(latinLeftovers()).toEqual([]);
        await act(async () => { fireEvent.click(screen.getByTestId('send-confirm')); });

        expect(server.send).toHaveBeenCalledTimes(1);
        expect(server.send).toHaveBeenCalledWith('t-coll');
        const [url, init] = sendCalls()[0];
        expect(new URL(String(url)).pathname).toBe('/shramsafal/test-instances/t-coll/send');
        expect(init).toMatchObject({ method: 'POST' });
        expect(init?.body).toBeUndefined();
        // the server's answer is what the phone keeps
        expect(db.testInstances.put).toHaveBeenCalledWith(expect.objectContaining({
            id: 't-coll', status: 1, sentByUserId: 'user-1', sentAtUtc: '2026-10-25T06:00:00Z',
        }));
        await waitFor(() => expect(screen.queryByTestId('send-sheet')).toBeNull());
        expect(screen.getByTestId('test-sent-t-coll')).toHaveTextContent('नमुना पाठवला · 25 ऑक्टो');
        expect(screen.getByTestId('test-sent-state-t-coll')).toHaveTextContent('लॅबचा निकाल यायचा आहे');
        expect(screen.queryByTestId('test-send-t-coll')).toBeNull();
        expect(latinLeftovers()).toEqual([]);
    });

    it('a double tap on "हो, पाठवला" sends ONE request', async () => {
        let release: (r: Reply) => void = () => undefined;
        server.send.mockImplementation(() => new Promise<Reply>(resolve => { release = resolve; }));
        await openPage();
        fireEvent.click(screen.getByTestId('test-send-t-coll'));

        fireEvent.click(screen.getByTestId('send-confirm'));
        fireEvent.click(screen.getByTestId('send-confirm'));
        expect(screen.getByTestId('send-confirm')).toBeDisabled();
        await act(async () => {
            release({ status: 200, body: apiInstance('t-coll', 'Collected', { sentByUserId: 'user-1', sentAtUtc: '2026-10-25T06:00:00Z' }) });
        });
        expect(server.send).toHaveBeenCalledTimes(1);
    });

    it('"अजून नाही" closes the sheet and sends nothing', async () => {
        await openPage();
        fireEvent.click(screen.getByTestId('test-send-t-coll'));
        fireEvent.click(screen.getByTestId('send-cancel'));
        expect(screen.queryByTestId('send-sheet')).toBeNull();
        expect(sendCalls()).toHaveLength(0);
        expect(screen.queryByTestId('test-sent-t-coll')).toBeNull();
    });
});

describe('नमुना पाठवला - a failed call never marks it sent', () => {
    const tryAndFail = async () => {
        await openPage();
        fireEvent.click(screen.getByTestId('test-send-t-coll'));
        await act(async () => { fireEvent.click(screen.getByTestId('send-confirm')); });
    };
    const nothingMarked = () => {
        expect(db.testInstances.put).not.toHaveBeenCalled();
        expect(screen.queryByTestId('test-sent-t-coll')).toBeNull();
        expect(screen.getByTestId('send-confirm')).toBeEnabled(); // he may try again
    };

    it('500: "नोंद झाली नाही. पुन्हा प्रयत्न करा."', async () => {
        server.send.mockImplementation(async () => ({ status: 500 }));
        await tryAndFail();
        expect(screen.getByTestId('send-error')).toHaveTextContent('नोंद झाली नाही. पुन्हा प्रयत्न करा.');
        nothingMarked();
        expect(latinLeftovers()).toEqual([]);
    });

    it('403 (an empty Forbid): no permission', async () => {
        server.send.mockImplementation(async () => ({ status: 403 }));
        await tryAndFail();
        expect(screen.getByTestId('send-error')).toHaveTextContent('ही नोंद करायची परवानगी तुम्हाला नाही.');
        nothingMarked();
    });

    it('400 TestInvalidState (another phone sent it first): already moved on, and closing refreshes the list from the server', async () => {
        store.cycles = [{ id: 'cycle-1' }];
        server.send.mockImplementation(async () => ({ status: 400, body: { error: 'ShramSafal.TestInvalidState', message: 'x' } }));
        await tryAndFail();
        expect(screen.getByTestId('send-error')).toHaveTextContent('ही चाचणी आधीच पुढच्या टप्प्यावर गेली आहे. हे बंद करा — यादी ताजी होईल.');
        nothingMarked();

        // The other phone's send is on the server now; closing the sheet asks again and the card shows ITS day.
        server.queue.mockImplementation(async () => ({
            status: 200,
            body: [apiInstance('t-coll', 'Collected', { sentByUserId: 'user-2', sentAtUtc: '2026-10-24T05:00:00Z' })],
        }));
        await act(async () => { fireEvent.click(screen.getByTestId('send-cancel')); });
        await waitFor(() => expect(screen.getByTestId('test-sent-t-coll')).toHaveTextContent('नमुना पाठवला · 24 ऑक्टो'));
        expect(screen.queryByTestId('test-send-t-coll')).toBeNull();
    });

    it('a 200 that carries no sent time is not taken as sent: the day on a card is the server\'s, never made up here', async () => {
        server.send.mockImplementation(async (id: string) => ({ status: 200, body: apiInstance(id, 'Collected') }));
        await tryAndFail();
        expect(screen.getByTestId('send-error')).toHaveTextContent('नोंद झाली नाही. पुन्हा प्रयत्न करा.');
        nothingMarked();
    });
});

describe('नमुना पाठवला - a refreshed card shows the sent day the server holds', () => {
    it('a collected test the server now holds as sent (by another phone) shows its day and loses the button', async () => {
        store.cycles = [{ id: 'cycle-1' }];
        server.queue.mockImplementation(async () => ({
            status: 200,
            body: [
                apiInstance('t-coll', 'Collected', { sentByUserId: 'user-2', sentAtUtc: '2026-10-24T05:00:00Z' }),
                apiInstance('t-other', 'Collected'), // never sent: keeps its button
            ],
        }));
        await openPage();

        await waitFor(() => expect(screen.getByTestId('test-sent-t-coll')).toHaveTextContent('नमुना पाठवला · 24 ऑक्टो'));
        expect(screen.queryByTestId('test-send-t-coll')).toBeNull();
        expect(screen.getByTestId('test-send-t-other')).toBeInTheDocument();
        expect(screen.queryByTestId('test-sent-t-other')).toBeNull();
    });
});
