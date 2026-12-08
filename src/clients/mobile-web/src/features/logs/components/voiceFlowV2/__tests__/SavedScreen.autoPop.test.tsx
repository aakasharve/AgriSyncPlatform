// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder 8 Dec 2026, draft v13 approved) — on the result screen the product page
 * comes out BY ITSELF when he scrolls to the product:
 *   - only after he has scrolled, once the first library product of the talk he just made is fully on screen a moment;
 *   - once only for that recording, and never after he opened one himself;
 *   - never over a question or another card, and never for a product the library does not know;
 *   - the swipe-on at the end of the page puts it back and the result carries on; × only puts it back;
 *   - a line under the products says the name can be pressed to see it again.
 */
import React from 'react';
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../../../../../i18n/LanguageContext', async () => {
    const { t } = await import('../../../../../i18n/translations');
    const ctx = () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => t(k, 'mr') });
    return { useLanguage: ctx, useOptionalLanguage: ctx };
});

import { __resetBackStackForTests } from '../../../../../core/navigation/backStack';
import { resetDatabase } from '../../../../../infrastructure/storage/DexieDatabase';
import type { DailyLog } from '../../../../../types';
import type { ProductAnswerKit } from '../../voiceResult/ProductCard';
import { buildDayView, type WhoDeps } from '../../voiceResult/resultModel';
import { resetCheckSessionForTests } from '../ProductCheck';
import SavedScreen, { type SavedScreenProps } from '../SavedScreen';
import { resetAutoPopForTests } from '../useAutoPopProduct';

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

const ME = 'op-me';
const DATE = '2026-10-26';
const SAID = 'दोनशे लिटरच्या टाकीत कॉन्फिडॉर अडीचशे एमएल टाकलं.';
const logOf = (product = 'कॉन्फिडॉर'): DailyLog => ({
    id: 'L-NOW', date: DATE, dayOutcome: 'WORK_RECORDED',
    context: { selection: [{ cropId: 'c1', cropName: 'Grapes', selectedPlotIds: ['plot-1'], selectedPlotNames: ['प्लॉट १'] }] },
    cropActivities: [], irrigation: [], labour: [], machinery: [],
    inputs: [{ id: 'ev-spray', method: 'Spray', mix: [{ id: 'm-1', productName: product, dose: 250, unit: 'ml' }] }],
    fullTranscript: SAID,
    meta: { createdAtISO: '2026-10-26T10:00:00.000Z', createdByOperatorId: ME, farmId: 'farm-1', provenance: { source: 'ai' } },
}) as unknown as DailyLog;

const deps: WhoDeps = { youIds: new Set([ME]), nameOf: () => undefined, ownName: 'सुनील', unknownLabel: 'अज्ञात', language: 'mr', nativeDigits: true };
const kitOf = (log: DailyLog): ProductAnswerKit => ({
    logById: new Map([[log.id, log]]), canCheck: false, canSeeMoney: false, nameOfUser: () => 'सुनील', cropNamesOf: () => [],
    onAnswer: vi.fn(async () => undefined), onPhoto: vi.fn(async () => undefined),
});
const props = (log: DailyLog = logOf(), over: Partial<SavedScreenProps> = {}): SavedScreenProps => ({
    day: buildDayView([log], [log], deps),
    recordingKey: 'clip-now|T', placeLabel: 'द्राक्ष · प्लॉट १', farmId: 'farm-1', nodes: [], unclear: [],
    clips: new Map(), playingId: null, progress: 0, lengthOf: () => null, onTogglePlay: vi.fn(),
    sync: 'onPhone', syncQueuedOf: () => true, confirmed: false,
    onEdit: vi.fn(), onAddAnother: vi.fn(), onTellMore: vi.fn(),
    answerKit: kitOf(log), autoCloseOff: 'test', onOpenDetail: vi.fn(), onAutoClose: vi.fn(),
    ...over,
});

const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const row = () => screen.getByTestId('vr-prow-m-1');
const seeRow = () => act(() => FakeIO.show(row(), 1));
const scrollPage = () => act(() => { fireEvent.scroll(document); });
const card = () => screen.queryByTestId('vr2-product-flash');

beforeEach(async () => {
    __resetBackStackForTests();
    resetAutoPopForTests();
    resetCheckSessionForTests();
    await resetDatabase();
    FakeIO.all = [];
    vi.stubGlobal('IntersectionObserver', FakeIO);
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener: () => undefined, removeEventListener: () => undefined }));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the product page comes out by itself', () => {
    it('not before he scrolls; then once the product is fully on screen a moment', () => {
        render(<SavedScreen {...props()} />);
        seeRow();
        advance(2000);
        expect(card()).toBeNull();
        scrollPage();
        advance(400);
        expect(card()).toBeNull();
        advance(100);
        expect(card()?.getAttribute('data-item')).toBe('m-1');
    });

    it('a product only half on screen does not open', () => {
        render(<SavedScreen {...props()} />);
        scrollPage();
        act(() => FakeIO.show(row(), 0.5));
        advance(1000);
        expect(card()).toBeNull();
    });

    it('once only: after × it stays shut, even on a fresh visit of the same recording; a tap still opens it', () => {
        render(<SavedScreen {...props()} />);
        scrollPage();
        seeRow();
        advance(500);
        fireEvent.click(screen.getByTestId('vr2-flash-close'));
        expect(card()).toBeNull();
        act(() => FakeIO.show(row(), 0));
        seeRow();
        scrollPage();
        advance(1000);
        expect(card()).toBeNull();
        cleanup();
        render(<SavedScreen {...props()} />);
        scrollPage();
        seeRow();
        advance(1000);
        expect(card()).toBeNull();
        fireEvent.click(row());
        expect(card()).toBeTruthy();
    });

    it('after he opened it himself it does not open again by itself', () => {
        render(<SavedScreen {...props()} />);
        fireEvent.click(row());
        fireEvent.click(screen.getByTestId('vr2-flash-close'));
        scrollPage();
        seeRow();
        advance(1000);
        expect(card()).toBeNull();
    });

    it('never over a question or another card', () => {
        render(<SavedScreen {...props(logOf(), { heard: new Set(['L-NOW']) })} />);
        expect(screen.getByTestId('vr2-heard-sheet')).toBeTruthy();
        scrollPage();
        seeRow();
        advance(1000);
        expect(card()).toBeNull();
    });

    it('a product the library does not know never comes out by itself', () => {
        render(<SavedScreen {...props(logOf('गावठी अर्क'))} />);
        scrollPage();
        seeRow();
        advance(1000);
        expect(card()).toBeNull();
        expect(screen.queryByTestId('vr2-products-hint')).toBeNull();
    });

    // Seen in the running app: a product he had to pick by name never showed what is in it. Opening the "which one?" card
    // is not seeing the page, so after his pick it still comes out.
    it('opening the "which one?" card does not use it up: once the name is known the page comes out', () => {
        const unknown = logOf('गावठी अर्क');
        const view = render(<SavedScreen {...props(unknown)} />);
        fireEvent.click(row());
        expect(card()).toBeNull();
        fireEvent.click(screen.getByTestId('vr-card-close'));
        view.rerender(<SavedScreen {...props(logOf())} />);
        scrollPage();
        seeRow();
        advance(1000);
        expect(card()?.getAttribute('data-item')).toBe('m-1');
    });

    it('the line under the products says the name can be pressed again', () => {
        render(<SavedScreen {...props()} />);
        expect(screen.getByTestId('vr2-products-hint').textContent).toBe('नावावर दाबा — आत काय आहे ते पुन्हा बघा');
    });

    it('the swipe-on at the end puts it back and the result carries on; × only puts it back', () => {
        const scrollBy = vi.fn();
        vi.stubGlobal('scrollBy', scrollBy);
        render(<SavedScreen {...props()} />);
        fireEvent.click(row());
        fireEvent.click(screen.getByTestId('vr2-flash-close'));
        advance(1000);
        expect(scrollBy).not.toHaveBeenCalled();
        fireEvent.click(row());
        fireEvent.click(screen.getByTestId('vr2-flash-end'));
        expect(card()).toBeNull();
        advance(500);
        expect(scrollBy).toHaveBeenCalledTimes(1);
        expect(scrollBy.mock.calls[0][0]).toMatchObject({ behavior: 'smooth' });
        expect(scrollBy.mock.calls[0][0].top).toBeGreaterThan(200);
    });
});
