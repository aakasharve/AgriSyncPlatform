// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10 test app register G15 (founder 19 Nov; words register P26) - the farm's "ask for the product packet photo every time" switch.
 *
 * What must hold (REAL Dexie on fake-indexeddb, the REAL outbox; only the sync worker is stubbed):
 *   - it is drawn for the primary account holder only; anyone else gets nothing (and the phone reads nothing for them);
 *   - the pull writes `askPacketPhoto` ONLY when on: an absent field (and null, and no scope at all) reads as OFF;
 *   - turning it queues EXACTLY ONE `farm.packet_photo_ask.set { farmId, ask }`, valid for the contract; until the server's copy arrives
 *     the switch shows what the phone holds and says it has not gone yet; a second tap replaces that one row;
 *   - a change the server applied stays shown (no flick back to the old value) until the next pull brings the server's copy;
 *   - a change the server REFUSED is never shown as done: the switch shows the server's value, the refusal says why in words, "ठीक आहे"
 *     closes it;
 *   - NO live watch (finding G44): an outbox write that is none of its business does not re-render it, and no timer runs while nothing waits.
 */
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import React, { Profiler } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react';

const lang = vi.hoisted(() => ({ value: 'mr' as 'mr' | 'en' }));
vi.mock('../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn(async () => undefined) } }));
vi.mock('../../../i18n/LanguageContext', async importOriginal => ({
    ...(await importOriginal<typeof import('../../../i18n/LanguageContext')>()),
    useOptionalLanguage: () => ({ language: lang.value }),
}));

import { PacketPhotoAskSwitch } from '../PacketPhotoAskSwitch';
import { setPacketPhotoAsk } from '../packetPhotoAskState';
import { OPEN_FAILURE_STATUSES, partitionOpenFailures } from '../../sync/status/stuckMutations';
import { OwnBillApprovalSwitch } from '../../finance/OwnBillApprovalSwitch';
import { askPacketPhotoOn } from '../askPacketPhotoOn';
import { packetPhotoWords } from '../packetPhotoWords';
import { getDatabase, resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { ACCESS_SCOPES_META_KEY } from '../../../infrastructure/storage/accessScopeStore';
import { mutationQueue } from '../../../infrastructure/sync/MutationQueue';
import { MAX_AUTO_RETRY_COUNT } from '../../../infrastructure/sync/retryCap';
import { backgroundSyncWorker } from '../../../infrastructure/sync/BackgroundSyncWorker';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';
import { validatePayload } from '../../../infrastructure/sync/PayloadValidator';
import type { FarmAccessScopeDto } from '../../../infrastructure/api/accessScopeDtos';

configure({ asyncUtilTimeout: 5000 });

const FARM = '3d030000-0000-4000-8000-0000000000b1';
const OTHER_FARM = '3d030000-0000-4000-8000-0000000000b2';
const POLL = 40; // the switch looks again this often, only while a change of his waits

const scope = (over: Partial<FarmAccessScopeDto> = {}): FarmAccessScopeDto => ({
    farmId: FARM, ownRecordsOnly: false, seeMoney: true, seeWages: true, seeAttendance: true, seeTests: true, seeCompliance: true,
    seeFarmOverview: true, ...over,
});
const putScopes = (scopes: FarmAccessScopeDto[], receivedAtUtc = '2026-12-06T04:00:00.000Z') =>
    getDatabase().appMeta.put({ key: ACCESS_SCOPES_META_KEY, value: { receivedAtUtc, scopes }, updatedAt: receivedAtUtc });
const outbox = async () => (await getDatabase().mutationQueue.toArray()).sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
const askRows = async () => (await outbox()).filter(r => r.mutationType === SyncMutationName.FarmPacketPhotoAskSet);
const sw = () => screen.getByTestId('packet-photo-switch');
const mount = (props: Partial<React.ComponentProps<typeof PacketPhotoAskSwitch>> = {}) =>
    render(<PacketPhotoAskSwitch farmId={FARM} isPrimaryOwner pollMs={POLL} {...props} />);

beforeEach(async () => {
    lang.value = 'mr';
    await resetDatabase();
    await Promise.all([getDatabase().mutationQueue.clear(), getDatabase().appMeta.clear()]);
    vi.mocked(backgroundSyncWorker.triggerNow).mockClear();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('G15 - who is shown the switch', () => {
    it('the primary account holder sees it, with its label and the never-compulsory line (Marathi)', async () => {
        await putScopes([scope()]);
        mount();
        await screen.findByTestId('packet-photo-switch');
        expect(screen.getByTestId('packet-photo-ask')).toHaveTextContent('प्रत्येक वेळी पाकिटाचा फोटो विचारा');
        expect(screen.getByTestId('packet-photo-line')).toHaveTextContent('फोटो सक्तीचा नाही. फोटो नसला तरी नोंद जतन होते.');
    });

    it('English mode says it in English only', async () => {
        lang.value = 'en';
        await putScopes([scope()]);
        mount();
        await screen.findByTestId('packet-photo-switch');
        expect(screen.getByTestId('packet-photo-ask')).toHaveTextContent('Ask for the product packet photo every time');
        expect(screen.getByTestId('packet-photo-line')).toHaveTextContent('The photo is never compulsory. The record is saved without it.');
        expect(screen.getByTestId('packet-photo-ask').textContent).not.toMatch(/[ऀ-ॿ]/);
    });

    it('anyone else gets nothing at all - not a disabled switch - and nothing is queued', async () => {
        await putScopes([scope({ askPacketPhoto: true })]);
        const { container } = mount({ isPrimaryOwner: false });
        await act(async () => { await new Promise(r => setTimeout(r, 120)); });
        expect(container).toBeEmptyDOMElement();
        expect(await askRows()).toHaveLength(0);
    });
});

describe('G15 - the pull\'s value: absent is off', () => {
    it.each([
        ['no scope for the farm at all', [] as FarmAccessScopeDto[]],
        ['the field absent (the server writes it only when on)', [scope()]],
        ['the field null', [scope({ askPacketPhoto: null })]],
        ['the field false', [scope({ askPacketPhoto: false })]],
        ['another farm\'s switch on', [scope({ farmId: OTHER_FARM, askPacketPhoto: true })]],
    ])('%s reads as OFF', async (_name, scopes) => {
        await putScopes(scopes);
        mount();
        await screen.findByTestId('packet-photo-switch');
        expect(sw()).toHaveAttribute('aria-checked', 'false');
    });

    it('no pull has been received yet: OFF', async () => {
        mount();
        await screen.findByTestId('packet-photo-switch');
        expect(sw()).toHaveAttribute('aria-checked', 'false');
    });

    it('the field true reads as ON', async () => {
        await putScopes([scope({ askPacketPhoto: true })]);
        mount();
        await waitFor(() => expect(sw()).toHaveAttribute('aria-checked', 'true'));
        expect(screen.queryByTestId('setup-waiting')).toBeNull();
    });

    it('askPacketPhotoOn is true only for an explicit true on that farm', () => {
        const stored = (scopes: FarmAccessScopeDto[]) => ({ receivedAtUtc: 't', scopes });
        expect(askPacketPhotoOn(stored([scope({ askPacketPhoto: true })]), FARM)).toBe(true);
        expect(askPacketPhotoOn(stored([scope({ askPacketPhoto: true })]), OTHER_FARM)).toBe(false);
        expect(askPacketPhotoOn(stored([scope()]), FARM)).toBe(false);
        expect(askPacketPhotoOn(stored([scope({ askPacketPhoto: null })]), FARM)).toBe(false);
        expect(askPacketPhotoOn(null, FARM)).toBe(false);
        expect(askPacketPhotoOn(undefined, FARM)).toBe(false);
        expect(askPacketPhotoOn(stored([scope({ askPacketPhoto: true })]), null)).toBe(false);
    });
});

describe('G15 - turning it queues exactly one change', () => {
    it('one farm.packet_photo_ask.set { farmId, ask: true }, valid for the contract; shown as held and as not yet gone', async () => {
        await putScopes([scope()]);
        mount();
        await screen.findByTestId('packet-photo-switch');
        await act(async () => { fireEvent.click(sw()); });

        await waitFor(async () => expect(await askRows()).toHaveLength(1));
        const [row] = await askRows();
        expect(row.mutationType).toBe(SyncMutationName.FarmPacketPhotoAskSet);
        expect(row.payload).toEqual({ farmId: FARM, ask: true });
        expect(row.status).toBe('PENDING');
        expect(validatePayload(row.mutationType, row.payload).ok).toBe(true);
        expect(await outbox()).toHaveLength(1); // nothing else was queued
        await waitFor(() => expect(sw()).toHaveAttribute('aria-checked', 'true'));
        expect(screen.getByTestId('setup-waiting')).toHaveTextContent('अजून सर्व्हरवर गेलं नाही — नेट आल्यावर जाईल.');
        expect(backgroundSyncWorker.triggerNow).toHaveBeenCalledTimes(1);
    });

    it('turning an ON switch off queues ask: false', async () => {
        await putScopes([scope({ askPacketPhoto: true })]);
        mount();
        await waitFor(() => expect(sw()).toHaveAttribute('aria-checked', 'true'));
        await act(async () => { fireEvent.click(sw()); });
        await waitFor(async () => expect(await askRows()).toHaveLength(1));
        expect((await askRows())[0].payload).toEqual({ farmId: FARM, ask: false });
        await waitFor(() => expect(sw()).toHaveAttribute('aria-checked', 'false'));
        expect(screen.getByTestId('setup-waiting')).toBeInTheDocument();
    });

    it('a second tap while it waits REPLACES the one row (never two)', async () => {
        await putScopes([scope()]);
        mount();
        await screen.findByTestId('packet-photo-switch');
        await act(async () => { fireEvent.click(sw()); });
        await waitFor(() => expect(sw()).toHaveAttribute('aria-checked', 'true'));
        await act(async () => { fireEvent.click(sw()); });

        await waitFor(async () => expect((await askRows())[0].payload).toEqual({ farmId: FARM, ask: false }));
        expect(await askRows()).toHaveLength(1);
        await waitFor(() => expect(sw()).toHaveAttribute('aria-checked', 'false'));
    });

    it('a change being sent right now is left alone: nothing new is queued and the farmer is told to wait', async () => {
        await putScopes([scope()]);
        mount();
        await screen.findByTestId('packet-photo-switch');
        await act(async () => { fireEvent.click(sw()); });
        await waitFor(async () => expect(await askRows()).toHaveLength(1));
        const [row] = await askRows();
        await mutationQueue.markSending(row.id as number);
        await waitFor(() => expect(sw()).toHaveAttribute('aria-checked', 'true'));

        await act(async () => { fireEvent.click(sw()); });
        await screen.findByRole('status');
        expect(screen.getByRole('status')).toHaveTextContent('आधीचा बदल जात आहे — थोडं थांबा');
        expect(await askRows()).toHaveLength(1);
        expect((await askRows())[0].payload).toEqual({ farmId: FARM, ask: true });
    });

    it('another farm\'s waiting change is none of this switch\'s business', async () => {
        await putScopes([scope()]);
        await mutationQueue.enqueue(SyncMutationName.FarmPacketPhotoAskSet, { farmId: OTHER_FARM, ask: true }, { clientRequestId: 'other-1' });
        mount();
        await screen.findByTestId('packet-photo-switch');
        expect(sw()).toHaveAttribute('aria-checked', 'false');
        expect(screen.queryByTestId('setup-waiting')).toBeNull();
    });
});

describe('G15 - what the switch shows between the server applying a change and the pull bringing it back', () => {
    it('an applied change stays shown (no waiting line, no flick back) until a LATER pull; then the server\'s own value is shown', async () => {
        await putScopes([scope()], '2026-12-06T04:00:00.000Z');
        mount();
        await screen.findByTestId('packet-photo-switch');
        await act(async () => { fireEvent.click(sw()); });
        await waitFor(async () => expect(await askRows()).toHaveLength(1));
        const [row] = await askRows();
        await mutationQueue.markApplied(row.id as number); // the push went through; the last pull is older than this

        await waitFor(() => expect(screen.queryByTestId('setup-waiting')).toBeNull());
        expect(sw()).toHaveAttribute('aria-checked', 'true'); // still the value he set, not the old pull's off

        // the next pull arrives (received AFTER the apply) and carries the field: the server's copy is what is shown
        await putScopes([scope({ askPacketPhoto: true })], new Date(Date.now() + 60_000).toISOString());
        await waitFor(() => expect(sw()).toHaveAttribute('aria-checked', 'true'));
        // ... and from here a pull that drops the field (someone turned it off elsewhere) shows OFF: the old applied row no longer holds
        await putScopes([scope()], new Date(Date.now() + 120_000).toISOString());
        await waitFor(() => expect(sw()).toHaveAttribute('aria-checked', 'false'));
    });
});

describe('G15 - a refusal from the server', () => {
    const refuse = async (code: string) => {
        await putScopes([scope()]);
        mount();
        await screen.findByTestId('packet-photo-switch');
        await act(async () => { fireEvent.click(sw()); });
        await waitFor(async () => expect(await askRows()).toHaveLength(1));
        await waitFor(() => expect(sw()).toHaveAttribute('aria-checked', 'true'));
        const [row] = await askRows();
        await mutationQueue.markRejectedUserReview(row.id as number, 'refused', code);
    };

    it('Forbidden: the switch goes back to the SERVER\'s value, never shown as done, and says who can change it', async () => {
        await refuse('ShramSafal.Forbidden');
        await waitFor(() => expect(screen.getByTestId('packet-photo-refused')).toHaveTextContent('हा बदल फक्त शेताचे मुख्य खातेदार करू शकतात. बदल जतन झाला नाही.'));
        expect(sw()).toHaveAttribute('aria-checked', 'false');
        expect(screen.queryByTestId('setup-waiting')).toBeNull();
    });

    it('any other refusal says the server did not take it, in the existing words', async () => {
        await refuse('ShramSafal.SyncInvalidPayload');
        await waitFor(() => expect(screen.getByTestId('packet-photo-refused')).toHaveTextContent('सर्व्हरने हा बदल घेतला नाही. बदल जतन झाला नाही.'));
        expect(sw()).toHaveAttribute('aria-checked', 'false');
    });

    it('English mode: the refusal is in English only', async () => {
        lang.value = 'en';
        await refuse('ShramSafal.Forbidden');
        await waitFor(() => expect(screen.getByTestId('packet-photo-refused')).toHaveTextContent("Only the farm's primary account holder can change this. The change was not saved."));
        expect(screen.getByTestId('packet-photo-refused').textContent).not.toMatch(/[ऀ-ॿ]/);
    });

    it('"ठीक आहे" closes it: the refusal is gone and the row is kept for audit as dropped; a new tap queues a new change', async () => {
        await refuse('ShramSafal.Forbidden');
        await screen.findByTestId('packet-photo-refused');
        await act(async () => { fireEvent.click(screen.getByTestId('packet-photo-understood')); });
        await waitFor(() => expect(screen.queryByTestId('packet-photo-refused')).toBeNull());
        expect((await askRows())[0].status).toBe('REJECTED_DROPPED');

        await act(async () => { fireEvent.click(sw()); });
        await waitFor(async () => expect(await askRows()).toHaveLength(2));
        expect((await askRows())[1].payload).toEqual({ farmId: FARM, ask: true });
        await waitFor(() => expect(sw()).toHaveAttribute('aria-checked', 'true'));
    });

    it('turning it again after a refusal queues a new change and the old refusal no longer shows', async () => {
        await refuse('ShramSafal.Forbidden');
        await screen.findByTestId('packet-photo-refused');
        await act(async () => { fireEvent.click(sw()); });
        await waitFor(async () => expect(await askRows()).toHaveLength(2));
        await waitFor(() => expect(screen.queryByTestId('packet-photo-refused')).toBeNull());
        expect(sw()).toHaveAttribute('aria-checked', 'true');
        expect(screen.getByTestId('setup-waiting')).toBeInTheDocument();
    });
});

describe('G15 - a change that could not be queued, and one the phone gave up sending', () => {
    const NOT_SAVED_MR = 'बदल जतन झाला नाही. पुन्हा प्रयत्न करा.';

    it('a tap that could not be queued leaves the switch as it was and SAYS so (never silent); the next tap clears the line', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        await putScopes([scope()]);
        mount();
        await screen.findByTestId('packet-photo-switch');
        vi.spyOn(mutationQueue, 'enqueue').mockRejectedValueOnce(new Error('the phone\'s storage refused the write'));
        await act(async () => { fireEvent.click(sw()); });

        expect(await screen.findByTestId('packet-photo-not-saved')).toHaveTextContent(NOT_SAVED_MR);
        expect(sw()).toHaveAttribute('aria-checked', 'false'); // not shown as done
        expect(screen.queryByTestId('setup-waiting')).toBeNull(); // and not "waiting for the server": nothing is waiting
        expect(await askRows()).toHaveLength(0);

        await act(async () => { fireEvent.click(sw()); }); // the retry (enqueue works again)
        await waitFor(async () => expect(await askRows()).toHaveLength(1));
        await waitFor(() => expect(screen.queryByTestId('packet-photo-not-saved')).toBeNull());
        await waitFor(() => expect(sw()).toHaveAttribute('aria-checked', 'true')); // the switch re-reads the phone after the tap
    });

    it('English mode: the failure line is English only', async () => {
        lang.value = 'en';
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        await putScopes([scope()]);
        mount();
        await screen.findByTestId('packet-photo-switch');
        vi.spyOn(mutationQueue, 'enqueue').mockRejectedValueOnce(new Error('no space'));
        await act(async () => { fireEvent.click(sw()); });

        const line = await screen.findByTestId('packet-photo-not-saved');
        expect(line).toHaveTextContent('The change was not saved. Please try again.');
        expect(line.textContent).not.toMatch(/[ऀ-ॿ]/);
    });

    /** His change as the worker leaves it after failing: FAILED with `retryCount` tries used. */
    const failedWith = async (retryCount: number) => {
        await putScopes([scope()]);
        await mutationQueue.enqueue(SyncMutationName.FarmPacketPhotoAskSet, { farmId: FARM, ask: true }, { clientRequestId: 'pp-failed' });
        const [row] = await askRows();
        await getDatabase().mutationQueue.update(row.id as number, { status: 'FAILED', retryCount, errorCode: 'Network.Timeout' });
    };

    it('a FAILED change with retries left is still waiting: it is shown as held, "not on the server yet", and looked for', async () => {
        await failedWith(MAX_AUTO_RETRY_COUNT - 1);
        const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
        mount();
        await waitFor(() => expect(sw()).toHaveAttribute('aria-checked', 'true'));
        expect(screen.getByTestId('setup-waiting')).toBeInTheDocument();
        expect(screen.queryByTestId('packet-photo-refused')).toBeNull();
        await waitFor(() => expect(setIntervalSpy.mock.calls.some(([, ms]) => ms === POLL)).toBe(true));
    });

    it('a FAILED change that used up its retries is NOT waiting: honest words, the server\'s value, and no timer ever started', async () => {
        await failedWith(MAX_AUTO_RETRY_COUNT);
        const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
        mount();

        const box = await screen.findByTestId('packet-photo-refused');
        expect(box).toHaveTextContent(NOT_SAVED_MR);
        expect(box.textContent).not.toContain('सर्व्हरने'); // the server did not refuse it: the phone gave up
        expect(screen.queryByTestId('setup-waiting')).toBeNull(); // never "अजून सर्व्हरवर गेलं नाही"
        expect(sw()).toHaveAttribute('aria-checked', 'false'); // the server's value, not the value that never got there
        await act(async () => { await new Promise(r => setTimeout(r, 4 * POLL)); });
        expect(setIntervalSpy.mock.calls.filter(([, ms]) => ms === POLL)).toHaveLength(0); // polling stops (here: never starts)
    });

    it('when a waiting change runs out of retries the line turns into the honest one and its timer is cleared', async () => {
        await putScopes([scope()]);
        const clearSpy = vi.spyOn(globalThis, 'clearInterval');
        const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
        mount();
        await screen.findByTestId('packet-photo-switch');
        await act(async () => { fireEvent.click(sw()); });
        await waitFor(() => expect(setIntervalSpy.mock.calls.some(([, ms]) => ms === POLL)).toBe(true));
        const pollTimerIds = () => setIntervalSpy.mock.results
            .filter((_result, i) => setIntervalSpy.mock.calls[i][1] === POLL)
            .map(result => result.value as ReturnType<typeof setInterval>);
        expect(screen.getByTestId('setup-waiting')).toBeInTheDocument();

        const [row] = await askRows();
        await getDatabase().mutationQueue.update(row.id as number, { status: 'FAILED', retryCount: MAX_AUTO_RETRY_COUNT, errorCode: 'Network.Timeout' });
        await waitFor(() => expect(screen.getByTestId('packet-photo-refused')).toHaveTextContent(NOT_SAVED_MR));
        expect(screen.queryByTestId('setup-waiting')).toBeNull();
        expect(sw()).toHaveAttribute('aria-checked', 'false');
        await waitFor(() => expect(pollTimerIds().every(id => clearSpy.mock.calls.some(([cleared]) => cleared === id))).toBe(true));
    });

    it('English mode: the given-up line is English only', async () => {
        lang.value = 'en';
        await failedWith(MAX_AUTO_RETRY_COUNT);
        mount();
        const box = await screen.findByTestId('packet-photo-refused');
        expect(box).toHaveTextContent('The change was not saved. Please try again.');
        expect(box.textContent).not.toMatch(/[ऀ-ॿ]/);
    });

    it('"ठीक आहे" closes a given-up change (kept for audit as dropped); a new tap then queues a new one', async () => {
        await failedWith(MAX_AUTO_RETRY_COUNT);
        mount();
        await screen.findByTestId('packet-photo-refused');
        await act(async () => { fireEvent.click(screen.getByTestId('packet-photo-understood')); });
        await waitFor(() => expect(screen.queryByTestId('packet-photo-refused')).toBeNull());
        expect((await askRows())[0].status).toBe('REJECTED_DROPPED');

        await act(async () => { fireEvent.click(sw()); });
        await waitFor(async () => expect(await askRows()).toHaveLength(2));
        expect((await askRows())[1].payload).toEqual({ farmId: FARM, ask: true });
        await waitFor(() => expect(sw()).toHaveAttribute('aria-checked', 'true'));
    });
});

describe('G15 - a new decision supersedes a change the phone gave up (the drawer\'s "retry all" must never bring it back)', () => {
    const PP = SyncMutationName.FarmPacketPhotoAskSet;
    /** A change as the worker leaves it after using every retry: FAILED, retryCount at the cap. Answers its row id. */
    const giveUp = async (clientRequestId: string, payload: Record<string, unknown>, type: string = PP) => {
        await mutationQueue.enqueue(type as never, payload, { clientRequestId });
        const row = (await outbox()).find(r => r.clientRequestId === clientRequestId)!;
        await getDatabase().mutationQueue.update(row.id as number, { status: 'FAILED', retryCount: MAX_AUTO_RETRY_COUNT, errorCode: 'Network.Timeout' });
        return row.id as number;
    };
    const byRequest = async (clientRequestId: string) => (await outbox()).find(r => r.clientRequestId === clientRequestId)!;
    /** The rows the sync drawer counts as needing the farmer - the very code its hook runs over the open failures. */
    const drawer = async () => partitionOpenFailures(await getDatabase().mutationQueue.where('status').anyOf(...OPEN_FAILURE_STATUSES).toArray());

    it('CONTROL: left alone, a given-up change IS counted by the drawer and "retry all" DOES send it again (the hazard is real)', async () => {
        await putScopes([scope()]);
        await giveUp('pp-A', { farmId: FARM, ask: true });
        expect((await drawer()).stuck.map(s => s.clientRequestId)).toEqual(['pp-A']);
        expect(await mutationQueue.retryAllFailedByUser()).toBe(1);
        expect((await byRequest('pp-A')).status).toBe('PENDING');
    });

    it('A gives up, he turns it on (B, applied), later off (C, applied): "retry all" sends NOTHING, and the drawer no longer counts A', async () => {
        await putScopes([scope()]);
        await giveUp('pp-A', { farmId: FARM, ask: true });

        expect(await setPacketPhotoAsk(FARM, true)).toBe('queued');
        const [a, b] = await askRows();
        expect(a.clientRequestId).toBe('pp-A');
        expect(a.status).toBe('REJECTED_DROPPED'); // kept for audit, not deleted
        expect(b.payload).toEqual({ farmId: FARM, ask: true });
        expect(b.status).toBe('PENDING');
        await mutationQueue.markApplied(b.id as number);

        expect(await setPacketPhotoAsk(FARM, false)).toBe('queued'); // an applied change the pull has not brought back: a new request, not a replace
        const rows = await askRows();
        expect(rows).toHaveLength(3);
        expect(rows[2].payload).toEqual({ farmId: FARM, ask: false });
        await mutationQueue.markApplied(rows[2].id as number);

        // days later, "retry all" for some other record
        expect(await mutationQueue.retryAllFailedByUser()).toBe(0);
        expect((await askRows()).map(r => [r.payload, r.status])).toEqual([
            [{ farmId: FARM, ask: true }, 'REJECTED_DROPPED'],
            [{ farmId: FARM, ask: true }, 'APPLIED'],
            [{ farmId: FARM, ask: false }, 'APPLIED'],
        ]);
        expect(await mutationQueue.getPending()).toEqual([]); // nothing would go to the server
        const open = await drawer();
        expect(open.stuck).toEqual([]);
        expect(open.stillRetrying).toBe(0);
        expect(await mutationQueue.getCapExhaustedFailed()).toEqual([]);
    });

    it('through the switch itself: his tap drops the given-up row and "retry all" then moves nothing', async () => {
        await putScopes([scope()]);
        await giveUp('pp-A', { farmId: FARM, ask: true });
        mount();
        await screen.findByTestId('packet-photo-refused'); // the honest "not saved" box is up
        await act(async () => { fireEvent.click(sw()); });
        await waitFor(async () => expect(await askRows()).toHaveLength(2));

        expect((await byRequest('pp-A')).status).toBe('REJECTED_DROPPED');
        expect(await mutationQueue.retryAllFailedByUser()).toBe(0);
        expect((await drawer()).stuck).toEqual([]);
        await waitFor(() => expect(sw()).toHaveAttribute('aria-checked', 'true'));
    });

    it('the same holds when his tap REPLACES a waiting change: every given-up row of the farm is dropped too', async () => {
        await putScopes([scope()]);
        await giveUp('pp-A', { farmId: FARM, ask: true });
        await mutationQueue.enqueue(PP, { farmId: FARM, ask: true }, { clientRequestId: 'pp-W' }); // a waiting change (retries left)
        expect(await setPacketPhotoAsk(FARM, false)).toBe('replaced');

        expect((await byRequest('pp-A')).status).toBe('REJECTED_DROPPED');
        const waiting = await byRequest('pp-W');
        expect(waiting.status).toBe('PENDING');
        expect(waiting.payload).toEqual({ farmId: FARM, ask: false });
        expect(await mutationQueue.retryAllFailedByUser()).toBe(0);
    });

    it('only THIS farm\'s given-up packet-photo rows are dropped: another farm\'s and another switch\'s are left alone', async () => {
        await putScopes([scope()]);
        await giveUp('pp-A', { farmId: FARM, ask: true });
        await giveUp('pp-other-farm', { farmId: OTHER_FARM, ask: true });
        await giveUp('mp-A', { farmId: FARM, isPrivate: true }, SyncMutationName.FarmMoneyPrivateSet);

        await setPacketPhotoAsk(FARM, false);

        expect((await byRequest('pp-A')).status).toBe('REJECTED_DROPPED');
        expect((await byRequest('pp-other-farm')).status).toBe('FAILED');
        expect((await byRequest('mp-A')).status).toBe('FAILED');
        expect((await drawer()).stuck.map(s => s.clientRequestId).sort()).toEqual(['mp-A', 'pp-other-farm']);
    });

    it('it is ONE transaction: if the new request cannot be written, the given-up row is exactly as it was', async () => {
        await putScopes([scope()]);
        await giveUp('pp-A', { farmId: FARM, ask: true });
        vi.spyOn(mutationQueue, 'enqueue').mockRejectedValueOnce(new Error('the phone\'s storage refused the write'));

        await expect(setPacketPhotoAsk(FARM, true)).rejects.toThrow('refused the write');

        const a = await byRequest('pp-A');
        expect(a.status).toBe('FAILED');
        expect(a.retryCount).toBe(MAX_AUTO_RETRY_COUNT);
        expect(await askRows()).toHaveLength(1);
    });
});

describe('G15 - no live watch of the outbox (finding G44)', () => {
    it('an unrelated outbox write does not re-render it, and no timer runs while nothing waits', async () => {
        await putScopes([scope()]);
        let commits = 0;
        const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
        render(
            <Profiler id="switch" onRender={() => { commits += 1; }}>
                <PacketPhotoAskSwitch farmId={FARM} isPrimaryOwner pollMs={POLL} />
            </Profiler>,
        );
        await screen.findByTestId('packet-photo-switch');
        await act(async () => { await new Promise(r => setTimeout(r, 3 * POLL)); });
        const settled = commits;
        const timers = setIntervalSpy.mock.calls.filter(([, ms]) => ms === POLL).length;
        expect(timers).toBe(0); // nothing waits: no timer at all

        // three outbox writes that are none of its business (and one more for ITS type on another farm)
        await mutationQueue.enqueue(SyncMutationName.FarmMoneyPrivateSet, { farmId: FARM, isPrivate: true }, { clientRequestId: 'mp-1' });
        await mutationQueue.enqueue(SyncMutationName.FarmOwnBillApprovalSet, { farmId: FARM, allowed: true }, { clientRequestId: 'ob-1' });
        await mutationQueue.enqueue(SyncMutationName.FarmPacketPhotoAskSet, { farmId: OTHER_FARM, ask: true }, { clientRequestId: 'pp-other' });
        await act(async () => { await new Promise(r => setTimeout(r, 4 * POLL)); });
        expect(commits).toBe(settled);
        expect(sw()).toHaveAttribute('aria-checked', 'false');
    });

    it('control: the same measurement DOES see the live-watching own-bill switch re-render on a same-type write for another farm', async () => {
        await putScopes([scope()]);
        let commits = 0;
        render(
            <Profiler id="own-bill" onRender={() => { commits += 1; }}>
                <OwnBillApprovalSwitch farmId={FARM} isPrimaryOwner />
            </Profiler>,
        );
        await screen.findByTestId('own-bill-switch');
        await act(async () => { await new Promise(r => setTimeout(r, 3 * POLL)); });
        const settled = commits;
        await mutationQueue.enqueue(SyncMutationName.FarmOwnBillApprovalSet, { farmId: OTHER_FARM, allowed: true }, { clientRequestId: 'ob-other' });
        await act(async () => { await new Promise(r => setTimeout(r, 4 * POLL)); });
        expect(commits).toBeGreaterThan(settled);
    });

    it('while a change waits it looks again every few seconds; once nothing waits the timer is gone', async () => {
        await putScopes([scope()]);
        const clearSpy = vi.spyOn(globalThis, 'clearInterval');
        const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
        mount();
        await screen.findByTestId('packet-photo-switch');
        await act(async () => { fireEvent.click(sw()); });
        await waitFor(() => expect(setIntervalSpy.mock.calls.some(([, ms]) => ms === POLL)).toBe(true));

        // THE poll's timer: the id `setInterval` handed back for the call made with the poll's period (RTL's own waitFor also uses
        // setInterval / clearInterval, so "clearInterval was called" alone proves nothing)
        const pollTimerIds = () => setIntervalSpy.mock.results
            .filter((_result, i) => setIntervalSpy.mock.calls[i][1] === POLL)
            .map(result => result.value as ReturnType<typeof setInterval>);
        const clearedPollIds = () => pollTimerIds().filter(id => clearSpy.mock.calls.some(([cleared]) => cleared === id));
        expect(pollTimerIds().length).toBeGreaterThan(0);
        expect(clearedPollIds()).toEqual([]); // while his change waits, its timer runs

        // refused -> nothing waits -> THAT timer is cleared (every one the poll ever started)
        const [row] = await askRows();
        await mutationQueue.markRejectedUserReview(row.id as number, 'refused', 'ShramSafal.Forbidden');
        await waitFor(() => expect(screen.getByTestId('packet-photo-refused')).toBeInTheDocument());
        await waitFor(() => expect(clearedPollIds()).toEqual(pollTimerIds()));
        expect(clearSpy).toHaveBeenCalledWith(pollTimerIds()[pollTimerIds().length - 1]);
    });
});

describe('G15 - the words', () => {
    it('the register\'s own words, exactly', () => {
        expect(packetPhotoWords('mr').label).toBe('प्रत्येक वेळी पाकिटाचा फोटो विचारा');
        expect(packetPhotoWords('mr').neverCompulsory).toBe('फोटो सक्तीचा नाही. फोटो नसला तरी नोंद जतन होते.');
        expect(packetPhotoWords('en').label).toBe('Ask for the product packet photo every time');
        expect(packetPhotoWords('en').neverCompulsory).toBe('The photo is never compulsory. The record is saved without it.');
        expect(packetPhotoWords('mr').notSaved).toBe('बदल जतन झाला नाही. पुन्हा प्रयत्न करा.');
        expect(packetPhotoWords('en').notSaved).toBe('The change was not saved. Please try again.');
        expect(packetPhotoWords(undefined)).toBe(packetPhotoWords('mr')); // Marathi unless English is chosen
    });
});
