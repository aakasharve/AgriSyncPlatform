// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (Part 03 final design, row B4) — Sathi asks what a product was for, through the
 * REAL slot, card, client and store: only the network (`apiFetch`), the microphone and the sync read-out are stand-ins. Real
 * outcomes: what is drawn, what is sent, and that a let-go is never sent.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
    apiFetch: vi.fn(),
    sync: 'onServer' as 'onPhone' | 'onServer' | 'needsFix',
    waiting: false,
    micThere: true,
    micStart: vi.fn(),
    micStop: vi.fn(),
    notify: vi.fn(),
    lang: 'mr' as 'mr' | 'en',
    observers: [] as Array<{ cb: IntersectionObserverCallback; el: Element | null }>,
    vib: vi.fn(),
}));
vi.mock('../../../../../shared/utils/haptics', () => {
    const f = { light: vi.fn(), medium: vi.fn(), heavy: vi.fn(), selection: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() };
    return { hapticFeedback: f, default: f, vibrate: h.vib };
});

vi.mock('../../../../../infrastructure/api/apiFetch', () => ({ apiFetch: h.apiFetch }));
vi.mock('../../voiceResult/useRecordingTrust', () => ({ useLogSyncState: () => h.sync, isLogCreateWaiting: async () => h.waiting }));
vi.mock('../../../../../infrastructure/voice/StreamingPcmRecorder', () => ({
    StreamingPcmRecorder: class {
        static isSupported() { return h.micThere; }
        start = h.micStart;
        stop = h.micStop;
        // R14 B1: the first frame of sound has come (the no-sound case: ProductPurposeSlot.micStart.r14.test.tsx).
        waitForFirstFrame = async () => true;
    },
}));
vi.mock('../../../services/dfesAnswerSignal', () => ({ notifyDfesAnswered: h.notify, subscribeDfesAnswered: () => () => undefined }));
vi.mock('../../../../../i18n/LanguageContext', () => ({ useOptionalLanguage: () => ({ language: h.lang }) }));

import { ProductPurposeSlot, LET_GO_AFTER_TRIES } from '../ProductPurposeSlot';
import { __resetProductPurposeStoreForTests, productPurposeAnswerOf } from '../../../services/productPurposeStore';
import { __resetBackStackForTests, dismissTopOverlay, openOverlayCount, registerBackDismiss } from '../../../../../core/navigation/backStack';
import type { DailyLog } from '../../../../../types';

const FARM = 'farm-1';
const LOG = { id: 'log-1', date: '2026-11-28', inputs: [] } as unknown as DailyLog;
const QUESTION = 'युथेन एम-45 कोणत्या रोगासाठी मारलं?';

const item = (over: Record<string, unknown> = {}) => ({
    inputEventId: 'ev-1', mixIndex: 0, productName: 'Uthane M-45', catalogProductId: 'p-mancozeb-75-wp',
    statedReason: null, purposeStated: false, ask: true, answer: null, ...over,
});
const purposes = (over: Record<string, unknown> = {}, items = [item()]) => ({ dailyLogId: 'log-1', mayAnswer: true, items, ...over });
const reply = (status: number, body?: unknown) => ({
    ok: status >= 200 && status < 300, status,
    json: async () => { if (body === undefined) throw new Error('no body'); return body; },
}) as unknown as Response;
const stored = (code: string | null, response: string, mode = 'chip', extra: Record<string, unknown> = {}) => ({
    questionEventId: 'qe-1', answerMode: mode, response, responseWithheld: false, answerCode: code,
    answeredByUserId: 'u-1', answeredAtUtc: '2026-11-28T06:00:00Z', counts: { purpose: 1 }, ...extra,
});

/** GET answers in turn; the answers kept (POST) in turn; what the server heard in a spoken answer in turn. */
function serve(gets: Array<Response>, posts: Array<Response> = [], heard: Array<Response> = []) {
    h.apiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
        if (path === '/shramsafal/ai/answer-words') return heard.shift() ?? reply(500);
        if ((init?.method ?? 'GET') === 'POST') return posts.shift() ?? reply(500);
        return gets.shift() ?? reply(500);
    });
}
const posts = () => h.apiFetch.mock.calls.filter(([path, init]) => path === '/shramsafal/question-events' && (init as RequestInit | undefined)?.method === 'POST');
const postBody = (n = 0) => JSON.parse(String((posts()[n][1] as RequestInit).body));
const heardCalls = () => h.apiFetch.mock.calls.filter(([path]) => path === '/shramsafal/ai/answer-words');
/** He taps a choice, checks it, and says it is right. */
const choose = async (label: string) => {
    fireEvent.click(screen.getByText(label));
    fireEvent.click(await screen.findByTestId('pq-heard-yes'));
};
/** He taps the mic, speaks, and taps it again. */
const speak = async () => {
    fireEvent.click(screen.getByTestId('vr-answer-speak'));
    fireEvent.click(await screen.findByTestId('pq-mic-stop'));
};

function mount(children = (hold: boolean) => <div data-testid="other-question" data-hold={hold ? 'yes' : 'no'} />) {
    return render(<ProductPurposeSlot enabled farmId={FARM} log={LOG}>{children}</ProductPurposeSlot>);
}
/** He scrolls the slot into view (the observer the slot made reports it). */
const scrollToSlot = () => act(() => {
    for (const o of h.observers) o.cb([{ isIntersecting: true, intersectionRatio: 0.7, target: o.el } as unknown as IntersectionObserverEntry], {} as IntersectionObserver);
});
/** The slot is drawn and watching; he scrolls to it; the card is open. */
async function openTheCard() {
    await screen.findByTestId('pq-slot');
    await waitFor(() => expect(h.observers.some(o => o.el !== null)).toBe(true));
    scrollToSlot();
    await screen.findByTestId('pq-overlay');
}
/** One try to scroll past the open card (the next counts only after a pause). */
const tryToScroll = (n: number) => {
    const overlay = screen.getByTestId('pq-overlay');
    for (let i = 0; i < n; i++) {
        vi.setSystemTime(new Date(Date.now() + 1000));
        fireEvent.wheel(overlay, { deltaY: 120 });
    }
};

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-28T06:00:00Z'));
    h.apiFetch.mockReset();
    h.micThere = true;
    h.micStart.mockReset().mockResolvedValue(undefined);
    h.micStop.mockReset().mockResolvedValue({ pcm: new Float32Array(16000), sampleRate: 16000, durationMs: 1000 });
    h.notify.mockReset();
    h.vib.mockReset();
    h.sync = 'onServer';
    h.waiting = false;
    h.lang = 'mr';
    h.observers = [];
    __resetProductPurposeStoreForTests();
    __resetBackStackForTests();
    vi.stubGlobal('IntersectionObserver', class {
        private readonly rec: { cb: IntersectionObserverCallback; el: Element | null };
        constructor(cb: IntersectionObserverCallback) { this.rec = { cb, el: null }; h.observers.push(this.rec); }
        observe(el: Element) { this.rec.el = el; }
        disconnect() { h.observers = h.observers.filter(o => o !== this.rec); }
        unobserve() { /* not used */ }
        takeRecords() { return []; }
    });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); document.body.style.overflowY = ''; });

describe('which product, and whether to ask at all', () => {
    it('asks about the first product the server asks about, in the design\'s words; the day\'s other question waits', async () => {
        serve([reply(200, purposes({}, [item({ ask: false, mixIndex: 1, inputEventId: 'ev-0' }), item()]))]);
        mount();
        expect(await screen.findByTestId('pq-slot-question')).toHaveTextContent(QUESTION);
        expect(screen.getByTestId('pq-slot')).toHaveAttribute('data-slot', 'sathi-question');
        expect(screen.getByTestId('other-question')).toHaveAttribute('data-hold', 'yes');
        const [path] = h.apiFetch.mock.calls[0] as [string];
        expect(path).toBe('/shramsafal/question-events/product-purposes?farmId=farm-1&dailyLogId=log-1');
    });

    it('the rest of the question area is not remounted when the slot comes (its own effects run once)', async () => {
        serve([reply(200, purposes())]);
        let mounts = 0;
        const Rest: React.FC<{ hold: boolean }> = ({ hold }) => {
            React.useEffect(() => { mounts++; }, []);
            return <div data-testid="other-question" data-hold={hold ? 'yes' : 'no'} />;
        };
        mount(hold => <Rest hold={hold} />);
        await screen.findByTestId('pq-slot');
        expect(mounts).toBe(1);
    });

    it('no card when mayAnswer is false — and the day\'s question is let through', async () => {
        serve([reply(200, purposes({ mayAnswer: false }))]);
        mount();
        await waitFor(() => expect(screen.getByTestId('other-question')).toHaveAttribute('data-hold', 'no'));
        expect(screen.queryByTestId('pq-slot')).toBeNull();
        scrollToSlot();
        expect(screen.queryByTestId('pq-overlay')).toBeNull();
    });

    it('no card when no item is asked about', async () => {
        serve([reply(200, purposes({}, [item({ ask: false })]))]);
        mount();
        await waitFor(() => expect(screen.getByTestId('other-question')).toHaveAttribute('data-hold', 'no'));
        expect(screen.queryByTestId('pq-slot')).toBeNull();
    });

    it.each([403, 404])('a %s on the read shows no card at all', async (status) => {
        serve([reply(status), reply(status)]);
        mount();
        await waitFor(() => expect(screen.getByTestId('other-question')).toHaveAttribute('data-hold', 'no'));
        expect(screen.queryByTestId('pq-slot')).toBeNull();
        expect(screen.queryByTestId('pq-overlay')).toBeNull();
    });

    it('English mode: no card, no read (the question is Marathi only)', () => {
        h.lang = 'en';
        mount();
        expect(screen.queryByTestId('pq-slot')).toBeNull();
        expect(screen.getByTestId('other-question')).toHaveAttribute('data-hold', 'no');
        expect(h.apiFetch).not.toHaveBeenCalled();
    });

    it('the switch off: nothing read, the day\'s question as before', () => {
        render(<ProductPurposeSlot enabled={false} farmId={FARM} log={LOG}>{hold => <div data-testid="other-question" data-hold={hold ? 'yes' : 'no'} />}</ProductPurposeSlot>);
        expect(h.apiFetch).not.toHaveBeenCalled();
        expect(screen.getByTestId('other-question')).toHaveAttribute('data-hold', 'no');
    });

    it('a record not on the server yet is read again once it gets there', async () => {
        h.sync = 'onPhone';
        serve([reply(404), reply(200, purposes())]);
        const view = mount();
        await waitFor(() => expect(h.apiFetch).toHaveBeenCalledTimes(1));
        expect(screen.queryByTestId('pq-slot')).toBeNull();
        h.sync = 'onServer';
        view.rerender(<ProductPurposeSlot enabled farmId={FARM} log={LOG}>{hold => <div data-testid="other-question" data-hold={hold ? 'yes' : 'no'} />}</ProductPurposeSlot>);
        expect(await screen.findByTestId('pq-slot-question')).toHaveTextContent(QUESTION);
        expect(h.apiFetch).toHaveBeenCalledTimes(2);
    });

    // In-app test 30 Nov (item 3): the 404 seen right after every save.
    it('a record whose create still waits on this phone is NOT read; it is read once, when it gets to the server', async () => {
        h.sync = 'onPhone';
        h.waiting = true;
        serve([reply(200, purposes())]);
        const view = mount();
        await act(async () => { await Promise.resolve(); await Promise.resolve(); });
        expect(h.apiFetch).toHaveBeenCalledTimes(0);
        expect(screen.queryByTestId('pq-slot')).toBeNull();
        h.sync = 'onServer';
        view.rerender(<ProductPurposeSlot enabled farmId={FARM} log={LOG}>{hold => <div data-testid="other-question" data-hold={hold ? 'yes' : 'no'} />}</ProductPurposeSlot>);
        expect(await screen.findByTestId('pq-slot-question')).toHaveTextContent(QUESTION);
        expect(h.apiFetch).toHaveBeenCalledTimes(1);
    });
});

describe('the full-screen card', () => {
    it('opens when the slot scrolls into view, blocks the page\'s scroll, and offers the targets in Marathi', async () => {
        serve([reply(200, purposes())]);
        mount();
        await screen.findByTestId('pq-slot');
        expect(screen.queryByTestId('pq-overlay')).toBeNull();
        await openTheCard();
        const overlay = screen.getByTestId('pq-overlay');
        expect(overlay).toHaveAttribute('role', 'dialog');
        expect(document.body.style.overflowY).toBe('hidden');
        expect(screen.getByTestId('vr-question-prompt')).toHaveTextContent(QUESTION);
        const chips = screen.getAllByTestId('vr-answer-option').map(c => c.textContent);
        expect(chips).toEqual(['ॲन्थ्रॅक्नोज', 'लवकरचा करपा', 'उशिराचा करपा', 'करपा', 'तांबेरा', 'पानांवरील ठिपके']);
        // The approved design's card: Sathi's face, the product box, the reason, and the two ways out.
        expect(screen.getByTestId('pq-face').getAttribute('src')).toBe('/images/sathi/sathi-bright.webp');
        expect(screen.getByTestId('pq-context')).toHaveTextContent('युथेन एम-45');
        expect(screen.getByTestId('pq-context')).toHaveTextContent('आत्ताच्या नोंदीत');
        expect(screen.getByTestId('pq-why')).toHaveTextContent('तुम्ही अजून उलगडून सांगितलं तर साथी नीट समजून घेऊ शकेल');
        expect(screen.getByTestId('pq-no')).toHaveTextContent('नाही, आठवत नाही');
        expect(screen.getByTestId('vr-later')).toHaveTextContent('आत्ता नको, नंतर सांगतो');
        // Marathi only, no emoji, no "AI".
        const text = screen.getByTestId('pq-card').textContent ?? '';
        expect(text).not.toMatch(/[A-Za-z]{3,}/);
        expect(text).not.toMatch(/\bAI\b/);
        expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
        // Voice first, tap too (founder 8 Dec): the mic, then the line, then the choices — in the browser as in the app.
        const mic = screen.getByTestId('vr-answer-speak');
        const or = screen.getByTestId('pq-or');
        expect(or).toHaveTextContent('किंवा दाबून निवडा');
        expect(mic.compareDocumentPosition(or) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(or.compareDocumentPosition(screen.getAllByTestId('vr-answer-option')[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('a phone that cannot record has no mic button, only the choices', async () => {
        h.micThere = false;
        serve([reply(200, purposes())]);
        mount();
        await openTheCard();
        expect(screen.queryByTestId('vr-answer-speak')).toBeNull();
        expect(screen.queryByTestId('pq-or')).toBeNull();
        expect(screen.getAllByTestId('vr-answer-option')).toHaveLength(6);
    });

    it('buzzes as the design does: when the question arrives, on a try to scroll past, and when it goes back', async () => {
        serve([reply(200, purposes())]);
        mount();
        await openTheCard();
        await waitFor(() => expect(h.vib).toHaveBeenCalledWith([40, 60, 40]), { timeout: 2000 });
        tryToScroll(1);
        expect(h.vib).toHaveBeenCalledWith(50);
        fireEvent.click(screen.getByTestId('vr-later'));
        expect(h.vib).toHaveBeenCalledWith([20, 40, 30]);
        expect(screen.getByTestId('pq-toast')).toHaveTextContent('ठीक आहे, नंतर सांगा.');
    });

    it('never opens on top of something else: it waits until the other card is closed', async () => {
        serve([reply(200, purposes())]);
        mount();
        await screen.findByTestId('pq-slot');
        await waitFor(() => expect(h.observers.some(o => o.el !== null)).toBe(true));
        const close = registerBackDismiss(() => undefined); // a product page is open
        scrollToSlot();
        await new Promise(r => setTimeout(r, 700));
        expect(screen.queryByTestId('pq-overlay')).toBeNull();
        close();
        expect(await screen.findByTestId('pq-overlay')).toBeInTheDocument();
    });

    it('"नाही, आठवत नाही": nothing is sent, the slot says so, and he can still tell it', async () => {
        serve([reply(200, purposes())]);
        mount();
        await openTheCard();
        fireEvent.click(screen.getByTestId('pq-no'));
        expect(screen.queryByTestId('pq-overlay')).toBeNull();
        expect(screen.getByTestId('pq-slot')).toHaveAttribute('data-state', 'no');
        expect(screen.getByTestId('pq-slot-later')).toHaveTextContent('“आठवत नाही” असं सांगितलं. आठवलं तर सांगा.');
        expect(screen.getByTestId('pq-toast')).toHaveTextContent('ठीक आहे. आठवलं तर नंतर सांगा.');
        expect(posts()).toHaveLength(0);
        fireEvent.click(screen.getByTestId('pq-tell-now'));
        expect(screen.getByTestId('pq-overlay')).toBeInTheDocument();
    });

    it('a try to scroll past it does not move the page: it says why', async () => {
        serve([reply(200, purposes())]);
        mount();
        await openTheCard();
        const wheel = new WheelEvent('wheel', { deltaY: 120, cancelable: true, bubbles: true });
        vi.setSystemTime(new Date(Date.now() + 1000));
        act(() => { screen.getByTestId('pq-overlay').dispatchEvent(wheel); });
        expect(wheel.defaultPrevented).toBe(true);
        expect(screen.getByTestId('pq-nudge')).toHaveAttribute('data-on', 'yes');
        expect(screen.getByTestId('pq-nudge')).toHaveTextContent('आधी एवढं सांगा, मग पुढे जाऊया');
        expect(screen.getByTestId('pq-overlay')).toBeInTheDocument();
    });

    it(`lets go after ${LET_GO_AFTER_TRIES} tries without an answer — and NEVER sends it; "आता सांगतो" opens it again`, async () => {
        serve([reply(200, purposes())]);
        mount();
        await openTheCard();
        tryToScroll(LET_GO_AFTER_TRIES - 1);
        expect(screen.getByTestId('pq-overlay')).toBeInTheDocument();
        tryToScroll(1);
        expect(screen.queryByTestId('pq-overlay')).toBeNull();
        expect(document.body.style.overflowY).toBe('');
        expect(screen.getByTestId('pq-slot')).toHaveAttribute('data-state', 'later');
        expect(screen.getByTestId('pq-slot-later')).toHaveTextContent('नंतर सांगायचं ठेवलं.');
        expect(posts()).toHaveLength(0);
        // scrolling past again does not trap him a second time
        scrollToSlot();
        expect(screen.queryByTestId('pq-overlay')).toBeNull();
        fireEvent.click(screen.getByTestId('pq-tell-now'));
        expect(screen.getByTestId('pq-overlay')).toBeInTheDocument();
        expect(posts()).toHaveLength(0);
    });

    it('"नंतर" and the phone\'s back let go too, and neither is sent', async () => {
        serve([reply(200, purposes())]);
        mount();
        await openTheCard();
        fireEvent.click(screen.getByTestId('vr-later'));
        expect(screen.queryByTestId('pq-overlay')).toBeNull();
        fireEvent.click(screen.getByTestId('pq-tell-now'));
        expect(openOverlayCount()).toBe(1);
        act(() => { dismissTopOverlay(); });
        expect(screen.queryByTestId('pq-overlay')).toBeNull();
        expect(posts()).toHaveLength(0);
        expect(h.notify).not.toHaveBeenCalled();
    });
});

describe('a real answer', () => {
    it('a chip: the contract body; 200, then the read again; the slot and the store show it; the meter reads again', async () => {
        serve([reply(200, purposes()), reply(200, purposes({}, [item({ ask: false, answer: stored('lateblight', 'उशिराचा करपा') })]))], [reply(200, { id: 'qe-1' })]);
        mount();
        await openTheCard();
        await choose('उशिराचा करपा');
        expect(await screen.findByTestId('pq-thanks')).toHaveTextContent('धन्यवाद!');
        expect(screen.getByTestId('pq-thanks')).toHaveTextContent('उत्तर नोंदीला जोडलं');
        expect(screen.getByTestId('pq-thanks').textContent).not.toMatch(/गुण|पूर्ण झाली/); // no promised score
        await waitFor(() => expect(screen.getByTestId('pq-slot')).toHaveAttribute('data-state', 'done'), { timeout: 4500 });
        expect(screen.queryByTestId('pq-overlay')).toBeNull();
        expect(postBody()).toMatchObject({
            farmId: FARM, dailyLogId: 'log-1', questionKey: 'product.purpose', inputEventId: 'ev-1', mixIndex: 0,
            answerMode: 'chip', answerCode: 'lateblight', response: 'उशिराचा करपा', skipped: false,
            marathiApproved: true, promptOrigin: 'pattern', promptText: QUESTION, lookLineIds: [],
            plotId: null, shownAtUtc: null, bankVersion: 'dfes-bank-1', depthLevel: 1, deviationReasonCode: null,
        });
        expect(h.notify).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('pq-slot')).toHaveTextContent('उत्तर वर औषधाजवळ जोडलं');
        expect(screen.getByTestId('pq-slot')).not.toHaveTextContent('उशिराचा करपा'); // said once, on the product
        expect(screen.getByTestId('pq-speak-again')).toHaveTextContent('पुन्हा बोला');
        expect(productPurposeAnswerOf('log-1', 'ev-1', 0)?.answerCode).toBe('lateblight');
        expect(screen.getByTestId('other-question')).toHaveAttribute('data-hold', 'yes'); // still one question on this screen
    });

    it('a 409 shows the answer ALREADY stored, never his new one as if kept', async () => {
        serve([reply(200, purposes()), reply(200, purposes({}, [item({ ask: false, answer: stored('rust', 'तांबेरा') })]))], [reply(409)]);
        mount();
        await openTheCard();
        await choose('करपा');
        await waitFor(() => expect(screen.getByTestId('pq-slot')).toHaveAttribute('data-state', 'done'));
        expect(productPurposeAnswerOf('log-1', 'ev-1', 0)?.response).toBe('तांबेरा');
        expect(screen.getByTestId('pq-toast')).toHaveTextContent('आधीच एक उत्तर नोंदलेलं आहे — तेच वर दिसतं.');
        expect(h.notify).not.toHaveBeenCalled();
    });

    it.each([403, 404])('a %s on the answer takes the card and the slot away', async (status) => {
        serve([reply(200, purposes())], [reply(status)]);
        mount();
        await openTheCard();
        await choose('करपा');
        await waitFor(() => expect(screen.queryByTestId('pq-slot')).toBeNull());
        expect(screen.queryByTestId('pq-overlay')).toBeNull();
        expect(screen.getByTestId('other-question')).toHaveAttribute('data-hold', 'no');
    });

    it('a 400 (the product is no longer in the record): read again, and it is not asked', async () => {
        serve([reply(200, purposes()), reply(200, purposes({}, []))], [reply(400)]);
        mount();
        await openTheCard();
        await choose('करपा');
        await waitFor(() => expect(screen.queryByTestId('pq-slot')).toBeNull());
        expect(screen.queryByTestId('pq-overlay')).toBeNull();
    });

    it('not kept (offline): it says so, his answer stays on the card to send again, and nothing moves', async () => {
        serve([reply(200, purposes())], [reply(503)]);
        mount();
        await openTheCard();
        await choose('करपा');
        expect(await screen.findByTestId('vr-answer-status')).toHaveAttribute('data-state', 'failed');
        expect(screen.getByTestId('pq-heard-words')).toHaveTextContent('करपा');
        expect(screen.getByTestId('pq-heard-yes')).toBeEnabled();
        expect(h.notify).not.toHaveBeenCalled();
        expect(screen.getByTestId('pq-slot')).toHaveAttribute('data-state', 'open');
    });

    it('a tapped choice is read back with its mark first; nothing is sent until "हो, बरोबर"', async () => {
        serve([reply(200, purposes())]);
        mount();
        await openTheCard();
        fireEvent.click(screen.getByText('करपा'));
        expect(await screen.findByTestId('pq-heard-words')).toHaveTextContent(/^करपा$/);
        expect(screen.getByTestId('pq-added-mark')).toHaveTextContent(/^\+ प्रश्नावरून · दाबून · .+/);
        expect(posts()).toHaveLength(0);
    });

    it('he speaks: tap to start, tap to stop; the words are read back with their mark and sent as a spoken answer', async () => {
        serve(
            [reply(200, purposes()), reply(200, purposes({}, [item({ ask: false, answer: stored(null, 'करप्यासाठी मारलं', 'voice') })]))],
            [reply(200, { id: 'qe-2' })],
            [reply(200, { text: 'करप्यासाठी मारलं', seq: 1 })],
        );
        mount();
        await openTheCard();
        fireEvent.click(screen.getByTestId('vr-answer-speak'));
        expect(await screen.findByTestId('pq-listening')).toHaveTextContent('बोलून झालं की माइक दाबा');
        expect(h.micStop).not.toHaveBeenCalled(); // it does not stop by itself
        fireEvent.click(screen.getByTestId('pq-mic-stop'));
        expect(await screen.findByTestId('pq-heard-words')).toHaveTextContent('“करप्यासाठी मारलं”');
        const form = (heardCalls()[0][1] as RequestInit).body as FormData;
        expect(form.get('farm_id')).toBe(FARM);
        expect((form.get('audio') as Blob).size).toBe(44 + 16000 * 2);
        expect(screen.getByTestId('pq-added-mark')).toHaveTextContent(/^\+ प्रश्नावरून · आवाजाने · .+/);
        expect(posts()).toHaveLength(0);
        fireEvent.click(screen.getByTestId('pq-heard-yes'));
        await waitFor(() => expect(screen.getByTestId('pq-slot')).toHaveAttribute('data-state', 'done'), { timeout: 4500 });
        expect(postBody()).toMatchObject({ answerMode: 'voice', answerCode: null, response: 'करप्यासाठी मारलं', skipped: false });
        expect(postBody()).not.toHaveProperty('correctsAnswerId');
        expect(h.notify).toHaveBeenCalledTimes(1);
    });

    it('"पुन्हा बोला" after the answer: the new one goes as a correction of the stored one', async () => {
        serve(
            [
                reply(200, purposes()),
                reply(200, purposes({}, [item({ ask: false, answer: stored('rust', 'तांबेरा') })])),
                reply(200, purposes({}, [item({ ask: false, answer: stored(null, 'भुरीसाठी', 'voice', { questionEventId: 'qe-2' }) })])),
            ],
            [reply(200, { id: 'qe-1' }), reply(200, { id: 'qe-2' })],
            [reply(200, { text: 'भुरीसाठी', seq: 1 })],
        );
        mount();
        await openTheCard();
        await choose('तांबेरा');
        await waitFor(() => expect(screen.getByTestId('pq-slot')).toHaveAttribute('data-state', 'done'), { timeout: 4500 });

        fireEvent.click(screen.getByTestId('pq-speak-again'));
        expect(screen.getByTestId('pq-keep')).toHaveTextContent('आधीचंच राहू द्या');
        expect(screen.queryByTestId('pq-no')).toBeNull();
        await speak();
        fireEvent.click(await screen.findByTestId('pq-heard-yes'));
        await waitFor(() => expect(posts()).toHaveLength(2));
        expect(postBody(1)).toMatchObject({ answerMode: 'voice', response: 'भुरीसाठी', correctsAnswerId: 'qe-1' });
        await waitFor(() => expect(screen.getByTestId('pq-slot')).toHaveAttribute('data-state', 'done'), { timeout: 4500 });
        expect(productPurposeAnswerOf('log-1', 'ev-1', 0)?.response).toBe('भुरीसाठी');
    });

    it('speaking again and then keeping the old one sends nothing', async () => {
        serve([reply(200, purposes()), reply(200, purposes({}, [item({ ask: false, answer: stored('rust', 'तांबेरा') })]))], [reply(200, { id: 'qe-1' })]);
        mount();
        await openTheCard();
        await choose('तांबेरा');
        await waitFor(() => expect(screen.getByTestId('pq-slot')).toHaveAttribute('data-state', 'done'), { timeout: 4500 });
        fireEvent.click(screen.getByTestId('pq-speak-again'));
        fireEvent.click(screen.getByTestId('pq-keep'));
        expect(screen.getByTestId('pq-slot')).toHaveAttribute('data-state', 'done');
        expect(posts()).toHaveLength(1);
    });

    it.each([
        ['nothing heard', () => undefined, reply(200, { text: '', seq: 1 }), 'काही ऐकू आलं नाही. माइक परत दाबा आणि सांगा.'],
        ['the voice could not be sent', () => undefined, reply(500), 'आवाज पाठवता आला नाही. परत सांगा किंवा खालून निवडा.'],
        ['the microphone did not start', () => h.micStart.mockRejectedValue(new DOMException('no', 'NotAllowedError')), null, 'माइक सुरू करता आला नाही. खालून दाबून निवडा.'],
    ])('%s: it says so, the choices stay, and no answer is sent', async (_name, arrange, heard, words) => {
        arrange();
        serve([reply(200, purposes())], [], heard ? [heard] : []);
        mount();
        await openTheCard();
        fireEvent.click(screen.getByTestId('vr-answer-speak'));
        if (heard) fireEvent.click(await screen.findByTestId('pq-mic-stop'));
        expect(await screen.findByTestId('pq-not-heard')).toHaveTextContent(words);
        expect(screen.getAllByTestId('vr-answer-option')).toHaveLength(6);
        expect(posts()).toHaveLength(0);
    });
});
