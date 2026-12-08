// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (Part 03, B2) — the product flash card and the check card that pops by itself, on a
 * real record (Confidor in a spray, his words "कॉन्फिडॉर अडीचशे एमएल") and the real library:
 *   - one page in the design's order: the product, what he gave (his words), what it is for, what is in it, "तपासायची", the source;
 *   - founder, 7 Dec 2026: "how it works" shows without any agronomist tick, and no "check pending" words appear;
 *   - the check card pops when the "तपासायची" row has been in view a moment, never before; its three answers go the existing way
 *     ("हो, बरोबर" = the confirmed answer naming the product, "नाही — फोटो काढा" = the photo, "शेत मालक बघतील" = nothing sent); it goes
 *     back into the row, which then says what was answered; closed without an answer, it does not pop again this session;
 *   - the card snaps back once its end has been in view after he scrolled; × and the phone's back do the same; haptics on the grow
 *     and the snap back; with reduced motion it simply opens and closes.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

vi.mock('../../../../../i18n/LanguageContext', async () => {
    const { t } = await import('../../../../../i18n/translations');
    const ctx = () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => t(k, 'mr') });
    return { useLanguage: ctx, useOptionalLanguage: ctx };
});
const haptics = vi.hoisted(() => ({ light: vi.fn(), medium: vi.fn(), heavy: vi.fn(), selection: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() }));
const vib = vi.hoisted(() => vi.fn());
vi.mock('../../../../../shared/utils/haptics', () => ({ hapticFeedback: haptics, default: haptics, vibrate: vib }));

import { __resetBackStackForTests, dismissTopOverlay } from '../../../../../core/navigation/backStack';
import type { DailyLog } from '../../../../../types';
import type { ProductAnswerKit } from '../../voiceResult/ProductCard';
import { productBoxesOf } from '../../voiceResult/productModel';
import { resetCheckSessionForTests } from '../ProductCheck';
import { __resetProductPurposeStoreForTests, publishProductPurposes } from '../../../services/productPurposeStore';
import ProductFlashCard, { type ProductFlashCardProps } from '../ProductFlashCard';
import type { TankWords } from '../SavedProducts';

/** A stand-in for the browser's IntersectionObserver: the test says when an element is in view. */
class FakeIO {
    static all: FakeIO[] = [];
    els: Element[] = [];
    constructor(private cb: IntersectionObserverCallback) { FakeIO.all.push(this); }
    observe(el: Element) { this.els.push(el); }
    unobserve() { /* not used */ }
    disconnect() { FakeIO.all = FakeIO.all.filter(x => x !== this); }
    takeRecords() { return []; }
    static show(el: Element, ratio = 1) {
        for (const io of [...FakeIO.all]) {
            if (io.els.includes(el)) io.cb([{ target: el, isIntersecting: ratio > 0, intersectionRatio: ratio } as unknown as IntersectionObserverEntry], io as unknown as IntersectionObserver);
        }
    }
}

const SAID = 'दोनशे लिटरच्या टाकीत कॉन्फिडॉर अडीचशे एमएल टाकलं. अशा तीन टाक्या मारल्या.';
const logOf = (over: Record<string, unknown> = {}): DailyLog => ({
    id: 'L-NOW', date: '2026-11-28', fullTranscript: SAID, cropActivities: [], labour: [], machinery: [],
    irrigation: [{ id: 'w', role: 'spray-carrier', waterVolumeLitres: 200, numbers: { waterVolumeLitres: { certainty: 'reported', quantity: 200, spokenText: 'दोनशे लिटर' } } }],
    inputs: [{ id: 'ev-spray', method: 'Spray', sourceText: 'कॉन्फिडॉर अडीचशे एमएल टाकलं',
        mix: [{ id: 'm-conf', productName: 'कॉन्फिडॉर', dose: 250, unit: 'ml', numbers: { dose: { certainty: 'reported', quantity: 250, spokenText: 'अडीचशे एमएल' } } }] }],
    meta: { createdAtISO: '2026-11-28T10:00:00.000Z', createdByOperatorId: 'op-me', farmId: 'farm-1' },
    ...over,
}) as unknown as DailyLog;

const kitOf = (log: DailyLog, canCheck = false, over: Partial<ProductAnswerKit> = {}): ProductAnswerKit => ({
    logById: new Map([[log.id, log]]), canCheck, canSeeMoney: false, nameOfUser: () => 'सुनील', cropNamesOf: () => [],
    onAnswer: vi.fn(async () => undefined), onPhoto: vi.fn(async () => undefined), ...over,
});
const WORDS: TankWords = { tanks: 3, said: ['दोनशे लिटरच्या', 'अशा तीन टाक्या मारल्या'], saidOf: () => ['कॉन्फिडॉर अडीचशे एमएल'] };

const mount = (over: Partial<ProductFlashCardProps> & { log?: DailyLog; canCheck?: boolean } = {}) => {
    const log = over.log ?? logOf();
    const box = productBoxesOf(log)[0];
    const kit = over.kit ?? kitOf(log, over.canCheck);
    const p: ProductFlashCardProps = {
        item: box.items[0], logId: log.id, kit, box, words: WORDS, talk: undefined, speaker: { name: 'सुनील', you: true }, onClose: vi.fn(), ...over,
    };
    const view = render(<ProductFlashCard {...p} />);
    return { p, kit, view };
};
const CARD = 'vr2-pf-m-conf';
const row = () => screen.getByTestId(`${CARD}-check`);
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const follows = (a: HTMLElement, b: HTMLElement) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

beforeEach(() => {
    __resetBackStackForTests();
    resetCheckSessionForTests();
    FakeIO.all = [];
    vi.stubGlobal('IntersectionObserver', FakeIO);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    Object.values(haptics).forEach(f => f.mockClear());
    vib.mockClear();
    __resetProductPurposeStoreForTests();
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the flash card — one page, in the design\'s order', () => {
    it('the product, what is in it first, what he gave with his words, what it is for, the check row, the source', () => {
        mount();
        const card = screen.getByTestId('vr2-product-flash');
        expect(screen.getByTestId(`${CARD}-name`).textContent).toBe('कॉन्फिडॉर');
        const gave = screen.getByTestId(`${CARD}-gave`);
        expect(gave.textContent).toContain('तुम्ही दिलं');
        expect(screen.getByTestId(`${CARD}-amount`).textContent).toBe('अडीचशे एमएल');
        expect(screen.getByTestId(`${CARD}-release`).textContent).toBe('फवारणी · पाणी: दोनशे लिटर · ३ टाक्या');
        expect([...gave.querySelectorAll(`[data-testid="${CARD}-said-q"]`)].map(e => e.textContent)).toEqual(['कॉन्फिडॉर अडीचशे एमएल']);
        const pests = screen.getByTestId(`${CARD}-for-pest`);
        expect(pests.textContent).toContain('या किडींवर काम करतं');
        expect(pests.textContent).toContain('फुलकिडे');
        expect(pests.textContent).toContain('पांढरी माशी');
        // founder, 8 Dec 2026: the composition comes first and big - one tile with the ingredient and its %
        const comp = screen.getByTestId(`${CARD}-comp`);
        expect(comp.textContent).toContain('यात काय आहे');
        expect(within(comp).getAllByTestId(`${CARD}-comp-part`).map(e => e.textContent)).toEqual(['इमिडाक्लोप्रिड१७.८%']);
        expect(within(comp).getByTestId(`${CARD}-comp-form`).textContent).toBe('एसएल');
        expect(screen.getByTestId(`${CARD}-source`).textContent).toBe('माहिती: श्रमसफल लायब्ररी');
        const order = [`${CARD}-name`, `${CARD}-comp`, `${CARD}-gave`, `${CARD}-for-pest`, `${CARD}-check`, `${CARD}-source`, 'vr2-flash-end'].map(id => screen.getByTestId(id));
        for (let i = 1; i < order.length; i++) expect(follows(order[i - 1], order[i]), order[i].getAttribute('data-testid') ?? '').toBe(true);
        // founder, 7 Dec 2026: published information shows as it is, and no screen says anyone still has to check it
        // each line says where it came from (P8): a named web source is never passed off as our library
        expect(comp.querySelector('[data-src="IRAC"]')?.textContent).toBe('इंटरनेटवरून · आयआरएसी');
        // said once: no second "how it works" block repeating the ingredient line (the library's modes are not checked)
        expect(screen.queryByTestId(`${CARD}-how`)).toBeNull();
        expect(document.body.textContent).not.toMatch(/तपासणी बाकी|तज्ज्ञ/);
        expect(screen.queryByTestId(`${CARD}-comp-group`)).toBeNull();
        expect(card.textContent).not.toMatch(/IRAC|FRAC/);
        expect(row().getAttribute('data-state')).toBe('open');
        expect(within(row()).getByTestId(`${CARD}-check-title`).textContent).toBe('तपासायची');
    });

    it('review round 3 (N4): tanks held on the water line are said ONCE - the count is not added a second time', () => {
        const log = logOf({
            irrigation: [],
            inputs: [{ id: 'ev-spray', method: 'Spray', tankCount: 2, tankVolume: 400, tankUnit: 'L',
                mix: [{ id: 'm-conf', productName: 'कॉन्फिडॉर', dose: 250, unit: 'ml', numbers: { dose: { certainty: 'reported', quantity: 250, spokenText: 'अडीचशे एमएल' } } }] }],
        });
        mount({ log, words: { ...WORDS, tanks: 2 } });
        const release = screen.getByTestId(`${CARD}-release`).textContent ?? '';
        expect(release).toBe('फवारणी · पाणी: २ टाक्या · ४०० लि प्रत्येकी');
        expect(release.split('टाक्या')).toHaveLength(2);
    });

    it('a fertiliser shows नत्र, स्फुरद and पालाश as three tiles with their %, and a line only where one is sourced', () => {
        const log = logOf({
            irrigation: [], fullTranscript: 'एकोणीस एकोणीस एक किलो',
            inputs: [{ id: 'ev-spray', method: 'Spray', mix: [{ id: 'm-conf', productName: 'NPK 19:19:19', dose: 1, unit: 'kg' }] }],
        });
        mount({ log });
        const comp = screen.getByTestId(`${CARD}-comp`);
        expect(within(comp).getAllByTestId(`${CARD}-comp-part`).map(e => e.textContent)).toEqual(['१९%नत्र (N)', '१९%स्फुरद (P)', '१९%पालाश (K)']);
        const lines = within(comp).getAllByTestId(`${CARD}-comp-line`).map(e => e.textContent ?? '');
        expect(lines).toHaveLength(2); // no sourced line for स्फुरद yet (P4: no source, no line)
        expect(lines[0].startsWith('नत्र')).toBe(true);
        expect(lines[1].startsWith('पालाश')).toBe(true);
    });

    it('someone else\'s talk: "<name> यांनी दिलं"', () => {
        mount({ speaker: { name: 'रमेश', you: false } });
        expect(screen.getByTestId(`${CARD}-gave`).textContent).toContain('रमेश यांनी दिलं');
    });
});

describe('the check card — by itself, when "तपासायची" is in view', () => {
    it('pops only after the row has been in view a moment, showing the name, its ingredient and his words', () => {
        mount();
        act(() => FakeIO.show(row(), 1));
        advance(400);
        expect(screen.queryByTestId('vr2-check-card')).toBeNull();
        advance(60);
        const check = screen.getByTestId('vr2-check-card');
        expect(check.textContent).toContain('हे बरोबर आहे का?');
        expect(screen.getByTestId('vr2-check-name').textContent).toBe('कॉन्फिडॉर');
        expect(screen.getByTestId('vr2-check-ingredient').textContent).toBe('इमिडाक्लोप्रिड १७.८%');
        expect(screen.getByTestId('vr2-check-heard').textContent).toBe('“कॉन्फिडॉर अडीचशे एमएल”');
        expect(vib).toHaveBeenCalledWith([12, 30, 18]); // the design's buzz as it grows out of its row
    });

    it('leaving the view before the moment passes cancels it', () => {
        mount();
        act(() => FakeIO.show(row(), 1));
        advance(300);
        act(() => FakeIO.show(row(), 0));
        advance(1000);
        expect(screen.queryByTestId('vr2-check-card')).toBeNull();
    });

    it('"हो, बरोबर" is the existing confirmed answer naming the library product; the card goes back and the row says so', async () => {
        const { kit, p } = mount();
        act(() => FakeIO.show(row(), 1));
        advance(450);
        fireEvent.click(screen.getByTestId('vr2-check-yes'));
        await flush();
        expect(kit.onAnswer).toHaveBeenCalledTimes(1);
        expect(kit.onAnswer).toHaveBeenCalledWith({ logId: 'L-NOW', item: p.item, verdict: 'confirmed', catalogProductId: 'p-imidacloprid-17-8-sl' });
        expect(kit.onPhoto).not.toHaveBeenCalled();
        expect(screen.queryByTestId('vr2-check-card')).toBeNull();
        expect(row().getAttribute('data-state')).toBe('yes');
        expect(within(row()).getByTestId(`${CARD}-check-title`).textContent).toBe('तपासलं: बरोबर');
        expect(vib).toHaveBeenCalledWith([15, 30, 15]); // on the tap
        expect(vib).toHaveBeenCalledWith([20, 40, 30]); // when it is back in its row
    });

    it('"नाही — फोटो काढा" is the existing photo; nothing else is sent', async () => {
        const { kit, p } = mount();
        act(() => FakeIO.show(row(), 1));
        advance(450);
        fireEvent.click(screen.getByTestId('vr2-check-photo'));
        await flush();
        expect(kit.onPhoto).toHaveBeenCalledWith({ logId: 'L-NOW', item: p.item });
        expect(kit.onAnswer).not.toHaveBeenCalled();
        expect(within(row()).getByTestId(`${CARD}-check-title`).textContent).toBe('फोटो काढला · तपासणी बाकी');
    });

    it('"शेत मालक बघतील": nothing is sent (the product stays for the owner to check), the row remembers it this session', async () => {
        const { kit } = mount();
        act(() => FakeIO.show(row(), 1));
        advance(450);
        fireEvent.click(screen.getByTestId('vr2-check-owner'));
        await flush();
        expect(kit.onAnswer).not.toHaveBeenCalled();
        expect(kit.onPhoto).not.toHaveBeenCalled();
        expect(within(row()).getByTestId(`${CARD}-check-title`).textContent).toBe('शेत मालक बघतील');
        cleanup();
        mount();
        expect(within(row()).getByTestId(`${CARD}-check-title`).textContent).toBe('शेत मालक बघतील');
        act(() => FakeIO.show(row(), 1));
        advance(1000);
        expect(screen.queryByTestId('vr2-check-card')).toBeNull();
    });

    it('for someone who checks records the third answer is the bottom card\'s own "नंतर पाहीन", and it sends nothing', async () => {
        const { kit } = mount({ canCheck: true });
        act(() => FakeIO.show(row(), 1));
        advance(450);
        expect(screen.getByTestId('vr2-check-owner').textContent).toBe('नंतर पाहीन');
        fireEvent.click(screen.getByTestId('vr2-check-owner'));
        await flush();
        expect(kit.onAnswer).not.toHaveBeenCalled();
        expect(row().getAttribute('data-state')).toBe('open');
    });

    it('closed without an answer, it does not pop again this session — a tap on the row still opens it', () => {
        mount();
        act(() => FakeIO.show(row(), 1));
        advance(450);
        fireEvent.click(screen.getByTestId('vr2-check-close'));
        expect(screen.queryByTestId('vr2-check-card')).toBeNull();
        cleanup();
        mount();
        act(() => FakeIO.show(row(), 1));
        advance(1000);
        expect(screen.queryByTestId('vr2-check-card')).toBeNull();
        fireEvent.click(row());
        expect(screen.getByTestId('vr2-check-card')).toBeTruthy();
    });

    it('an answer that could not be kept says so, and the card stays', async () => {
        const log = logOf();
        const kit = kitOf(log, false, { onAnswer: vi.fn(async () => { throw new Error('queue'); }) });
        mount({ log, kit });
        fireEvent.click(row());
        fireEvent.click(screen.getByTestId('vr2-check-yes'));
        await flush();
        expect(screen.getByTestId('vr2-check-failed').textContent).toBe('आत्ता ठेवता आलं नाही — पुन्हा दाबा');
        expect(screen.getByTestId('vr2-check-card')).toBeTruthy();
    });

    it('a product already answered on the record says so and does not pop', () => {
        const answered = logOf({ inputIdentities: [{ inputEventId: 'ev-spray', mixIndex: 0, verdict: 'confirmed', isCheck: false, assertedByUserId: 'op-me', assertedAtUtc: '2026-11-28T10:05:00Z', catalogProductId: 'p-imidacloprid-17-8-sl' }] });
        mount({ log: answered });
        expect(row().getAttribute('data-state')).toBe('yes');
        act(() => FakeIO.show(row(), 1));
        advance(1000);
        expect(screen.queryByTestId('vr2-check-card')).toBeNull();
    });
});

describe('the flash card — snapping back', () => {
    it('round 2 (4 Dec): after he reached the end it goes back only after 120 s of nothing; a touch starts the wait again', () => {
        // the inactivity wait counts on the clock and an interval: both faked here too
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
        const { p } = mount();
        const scroll = screen.getByTestId('vr2-flash-scroll');
        act(() => FakeIO.show(screen.getByTestId('vr2-flash-end'), 1));
        advance(2000);
        expect(p.onClose).not.toHaveBeenCalled(); // not before he scrolled there
        scroll.scrollTop = 120;
        act(() => { fireEvent.scroll(scroll); });
        act(() => FakeIO.show(screen.getByTestId('vr2-flash-end'), 1));
        advance(1000);
        expect(p.onClose).not.toHaveBeenCalled(); // seen the end: no 950 ms snap any more
        advance(100_000);
        act(() => { fireEvent.touchStart(scroll); });
        advance(119_000);
        expect(p.onClose).not.toHaveBeenCalled();
        advance(1500);
        expect(p.onClose).toHaveBeenCalledTimes(1);
        expect(vib).toHaveBeenCalledWith([20, 40, 30]);
    });

    /** A page taller than the screen, so "at the end" means something. */
    const tall = (el: HTMLElement) => {
        Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 1000 });
        Object.defineProperty(el, 'clientHeight', { configurable: true, value: 500 });
    };
    const swipeUp = (el: HTMLElement, by: number) => {
        fireEvent.touchStart(el, { touches: [{ clientY: 400 }] });
        fireEvent.touchMove(el, { touches: [{ clientY: 400 - by }] });
        fireEvent.touchEnd(el);
    };

    it('8 Dec: one more swipe up at the end puts it back and says to carry on; not while he is still reading', () => {
        const { p } = mount();
        const scroll = screen.getByTestId('vr2-flash-scroll');
        tall(scroll);
        expect(screen.getByTestId('vr2-flash-end').textContent).toContain('आणखी एकदा वर सरका — पुढे जाऊया');
        scroll.scrollTop = 200; // half way
        act(() => swipeUp(scroll, 120));
        advance(400);
        expect(p.onClose).not.toHaveBeenCalled();
        scroll.scrollTop = 500; // the end
        act(() => swipeUp(scroll, 30)); // a nudge is not a swipe
        expect(p.onClose).not.toHaveBeenCalled();
        act(() => swipeUp(scroll, 120));
        advance(400);
        expect(p.onClose).toHaveBeenCalledTimes(1);
        expect(p.onClose).toHaveBeenCalledWith(true);
    });

    it('8 Dec: the wheel at the end and a tap on the last line do the same; × only puts it back', () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const first = mount();
        const scroll = screen.getByTestId('vr2-flash-scroll');
        tall(scroll);
        scroll.scrollTop = 500;
        act(() => { fireEvent.scroll(scroll); });
        act(() => { fireEvent.wheel(scroll, { deltaY: 200 }); }); // the tail of the scroll that brought him there
        expect(first.p.onClose).not.toHaveBeenCalled();
        advance(450);
        act(() => { fireEvent.wheel(scroll, { deltaY: 200 }); });
        expect(first.p.onClose).toHaveBeenCalledWith(true);
        cleanup();
        const second = mount();
        fireEvent.click(screen.getByTestId('vr2-flash-end'));
        expect(second.p.onClose).toHaveBeenCalledWith(true);
        cleanup();
        const third = mount();
        fireEvent.click(screen.getByTestId('vr2-flash-close'));
        expect(third.p.onClose).toHaveBeenCalledWith(false);
    });

    it('8 Dec: nothing carries on while the name check is up', () => {
        const { p } = mount();
        const scroll = screen.getByTestId('vr2-flash-scroll');
        fireEvent.click(row());
        act(() => swipeUp(scroll, 120));
        fireEvent.click(screen.getByTestId('vr2-flash-end'));
        advance(400);
        expect(p.onClose).not.toHaveBeenCalled();
    });

    it('× closes it; the phone\'s back closes the check card first, then the flash card', () => {
        const { p } = mount();
        fireEvent.click(row());
        expect(screen.getByTestId('vr2-check-card')).toBeTruthy();
        act(() => { expect(dismissTopOverlay()).toBe(true); });
        expect(screen.queryByTestId('vr2-check-card')).toBeNull();
        expect(p.onClose).not.toHaveBeenCalled();
        act(() => { expect(dismissTopOverlay()).toBe(true); });
        expect(p.onClose).toHaveBeenCalledTimes(1);
        cleanup();
        const second = mount();
        fireEvent.click(screen.getByTestId('vr2-flash-close'));
        expect(second.p.onClose).toHaveBeenCalledTimes(1);
    });

    it('grows out of the row it was opened on (haptic on the grow); with reduced motion it simply opens and closes', () => {
        const from = { left: 20, top: 400, width: 300, height: 64 };
        mount({ from });
        expect(vib).toHaveBeenCalledWith([12, 30, 18]);
        expect(screen.getByTestId('vr2-product-flash').getAttribute('data-phase')).toBe('from');
        cleanup();
        vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener: () => undefined, removeEventListener: () => undefined }));
        const reduced = mount({ from });
        expect(screen.getByTestId('vr2-product-flash').getAttribute('data-phase')).toBe('open');
        fireEvent.click(screen.getByTestId('vr2-flash-close'));
        expect(reduced.p.onClose).toHaveBeenCalledTimes(1);
    });
});

describe('pulling the page down, and his answer on it (final design)', () => {
    const pull = (el: HTMLElement, by: number) => {
        fireEvent.touchStart(el, { touches: [{ clientY: 100 }] });
        fireEvent.touchMove(el, { touches: [{ clientY: 100 + by }] });
        fireEvent.touchEnd(el);
    };

    it('a long pull down from the top closes it; a short one springs back', () => {
        const { p } = mount();
        const scroll = screen.getByTestId('vr2-flash-scroll');
        act(() => pull(scroll, 40));
        advance(400);
        expect(p.onClose).not.toHaveBeenCalled();
        act(() => pull(scroll, 140));
        advance(400);
        expect(p.onClose).toHaveBeenCalledTimes(1);
    });

    it('a pull after he has scrolled down only scrolls', () => {
        const { p } = mount();
        const scroll = screen.getByTestId('vr2-flash-scroll');
        scroll.scrollTop = 120;
        act(() => pull(scroll, 140));
        advance(400);
        expect(p.onClose).not.toHaveBeenCalled();
    });

    it('what he told Sathi is marked on the page: "तुम्ही सांगितलं" and that name lit', () => {
        publishProductPurposes('L-NOW', [{
            inputEventId: 'ev-spray', mixIndex: 0, productName: 'कॉन्फिडॉर', catalogProductId: null, statedReason: null, purposeStated: false, ask: false,
            answer: { questionEventId: 'qe-1', answerMode: 'chip', response: 'फुलकिडे', responseWithheld: false, answerCode: 'thrips', answeredByUserId: 'u-1', answeredAtUtc: '2026-11-28T10:05:00Z' },
        } as never]);
        mount();
        expect(screen.getByTestId(`${CARD}-you-told`).textContent).toBe('तुम्ही सांगितलं: फुलकिडे');
        expect(screen.getByTestId(`${CARD}-added`).textContent).toBe('+ प्रश्नावरून जोडलं'); // founder 8 Dec: it did not come with the telling
        const lit = screen.getByTestId(`${CARD}-for-pest`).querySelectorAll('[data-hit="yes"]');
        expect([...lit].map(e => e.textContent)).toEqual(['फुलकिडे']);
    });

    it('with no answer, nothing is marked', () => {
        mount();
        expect(screen.queryByTestId(`${CARD}-you-told`)).toBeNull();
        expect(document.querySelector('[data-hit="yes"]')).toBeNull();
    });
});
