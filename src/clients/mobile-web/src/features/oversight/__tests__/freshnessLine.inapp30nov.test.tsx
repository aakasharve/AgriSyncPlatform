// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * In-app test 30 Nov (item 10) - two small faults:
 *   - "इंटरनेट सुरू आहे का बघा" was said while the phone was online and freshly synced: now only offline or when the sync is stale;
 *   - a TYPED answer that held no work was told "आवाज जतन झाला" (no voice was recorded): the line is not said for typed input.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ clipAsked: 0 }));
vi.mock('../../../infrastructure/voice/clipLogLink', () => ({
    latestUnlinkedClipSince: vi.fn(async () => { h.clipAsked++; return { id: 'clip-1', durationMs: 4000 }; }),
    readClipAudio: vi.fn(async () => new Blob([new Uint8Array([1])], { type: 'audio/webm' })),
}));
vi.mock('../../voice/noWorkAnswer', () => ({ useNoWorkQuestion: () => null }));

import { NothingUnderstood } from '../../voice/components/recorder/NothingUnderstood';
import { SYNC_STALE_AFTER_MS, freshnessLine, isSyncStale } from '../freshnessLine';

afterEach(cleanup);

// 12:00 IST on 30 Nov; the last sync one minute before, at 11:59 IST.
const NOW = new Date('2026-11-30T06:30:00Z');
const FRESH = '2026-11-30T06:29:00Z';
const STALE = '2026-11-30T05:30:00Z';
const HINT_MR = 'इंटरनेट सुरू आहे का बघा';

describe('the freshness line', () => {
    it('online and freshly synced: only up to when the work is shown, with no internet hint', () => {
        const line = freshnessLine('mr', FRESH, true, NOW);
        expect(line).toMatch(/11:59 पर्यन्तची कामे दिसत आहेत\.$/);
        expect(line).toContain('आज');
        expect(line).not.toContain(HINT_MR);
        expect(freshnessLine('en', FRESH, true, NOW)).toMatch(/^Showing work up to Today 11:59 AM\.$/);
    });

    it('offline: the hint is said, even when the last sync is fresh', () => {
        const line = freshnessLine('mr', FRESH, false, NOW);
        expect(line).toMatch(/11:59 पर्यन्तची कामे दिसत आहेत\. इंटरनेट सुरू आहे का बघा\.$/);
        expect(freshnessLine('en', FRESH, false, NOW)).toMatch(/Check that your internet is on\.$/);
    });

    it('online but the last sync is stale: the hint is said', () => {
        expect(freshnessLine('mr', STALE, true, NOW)).toMatch(/11:00 पर्यन्तची कामे दिसत आहेत\. इंटरनेट सुरू आहे का बघा\.$/);
    });

    it('no last-sync instant: the whole honest "cannot say" line, as before', () => {
        expect(freshnessLine('mr', null, true, NOW)).toBe('कामे कधीपर्यन्तची दिसत आहेत हे सांगता येत नाही. इंटरनेट सुरू आहे का बघा.');
        expect(freshnessLine('mr', 'not-a-date', true, NOW)).toContain(HINT_MR);
    });

    it('stale = older than five minutes, unreadable, or in the future', () => {
        const now = NOW.getTime();
        expect(SYNC_STALE_AFTER_MS).toBe(300_000);
        expect(isSyncStale(new Date(now - 299_000).toISOString(), now)).toBe(false);
        expect(isSyncStale(new Date(now - 301_000).toISOString(), now)).toBe(true);
        expect(isSyncStale(new Date(now + 60_000).toISOString(), now)).toBe(true);
        expect(isSyncStale(null, now)).toBe(true);
        expect(isSyncStale('x', now)).toBe(true);
    });
});

describe('the nothing-understood screen', () => {
    it('spoken: "आवाज जतन झाला" and the line under it, as before', () => {
        render(<NothingUnderstood transcript="आज काहीच नाही" />);
        expect(screen.getByTestId('nu-title')).toHaveTextContent('आवाज जतन झाला');
        expect(screen.getByTestId('nu-sub')).toHaveTextContent('काम सापडलं नाही — खालचा माइक दाबून सांगा');
    });

    it('typed: no "आवाज जतन झाला", no clip of another recording, and no new words', async () => {
        h.clipAsked = 0;
        render(<NothingUnderstood transcript="आज काहीच नाही" typed />);
        expect(screen.queryByTestId('nu-title')).toBeNull();
        expect(screen.getByTestId('nothing-understood').textContent).not.toContain('आवाज जतन झाला');
        expect(screen.getByTestId('nu-sub')).toHaveTextContent('काम सापडलं नाही — खालचा माइक दाबून सांगा');
        expect(screen.getByTestId('nu-heard')).toHaveTextContent('आज काहीच नाही');
        await Promise.resolve();
        expect(h.clipAsked).toBe(0);
        expect(screen.queryByTestId('nu-play')).toBeNull();
    });
});
