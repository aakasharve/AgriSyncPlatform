// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I15; inventory S8, S10) — the microphone count and the
 * day sheet's recordings come from THIS phone's clips of THIS plot, on the IST day they were recorded, and
 * follow the store while the page is open (real Dexie on fake-indexeddb).
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { getDatabase, resetDatabase, type VoiceClipCacheRecord } from '../../../../infrastructure/storage/DexieDatabase';
import { groupClipsByDay, usePlotClips } from '../usePlotClips';

const clip = (id: string, plotId: string | undefined, recordedAtUtc: string) =>
    ({ id, farmId: 'f', plotId, recordedAtUtc, mimeType: 'audio/webm', sizeBytes: 1, status: 'parsed' }) as VoiceClipCacheRecord;

describe('groupClipsByDay', () => {
    it('keeps only this plot, groups by the IST day (01:30 IST belongs to the new day), oldest first', () => {
        const map = groupClipsByDay([
            clip('b', 'plot-1', '2026-10-17T09:00:00Z'),
            clip('a', 'plot-1', '2026-10-16T20:00:00Z'), // 01:30 IST on the 17th
            clip('x', 'plot-2', '2026-10-17T09:00:00Z'), // another plot
            clip('y', undefined, '2026-10-17T09:00:00Z'), // whole-farm recording, no plot
            clip('z', 'plot-1', 'not-a-date'),
        ], 'plot-1');
        expect([...map.keys()]).toEqual(['2026-10-17']);
        expect(map.get('2026-10-17')!.map(c => c.id)).toEqual(['a', 'b']);
    });
});

describe('usePlotClips (the phone\'s own store)', () => {
    beforeEach(async () => {
        cleanup();
        try { await getDatabase().delete(); } catch { /* first run */ }
        await resetDatabase();
    });

    it('reads only this plot\'s clips, and a clip recorded while the page is open shows up', async () => {
        const db = getDatabase();
        await db.voiceClips.bulkPut([clip('a', 'plot-1', '2026-10-17T09:00:00Z'), clip('x', 'plot-2', '2026-10-17T09:00:00Z')]);
        const { result } = renderHook(() => usePlotClips('plot-1'));
        await waitFor(() => expect(result.current.get('2026-10-17')?.map(c => c.id)).toEqual(['a']));
        await act(async () => { await db.voiceClips.put(clip('b', 'plot-1', '2026-10-18T09:00:00Z')); });
        await waitFor(() => expect(result.current.get('2026-10-18')?.map(c => c.id)).toEqual(['b']));
        expect([...result.current.keys()].sort()).toEqual(['2026-10-17', '2026-10-18']);
    });

    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 — D-205: one recording on several picked plots is on EACH of them.
    // Its row carries `plotId` (the first, indexed) and `plotIds` (all of them).
    it('a recording for several picked plots shows on each of them, once, and on no other plot', async () => {
        const db = getDatabase();
        const several = { ...clip('s', 'plot-1', '2026-10-17T09:00:00Z'), plotIds: ['plot-1', 'plot-2'] } as VoiceClipCacheRecord;
        await db.voiceClips.bulkPut([several, clip('x', 'plot-3', '2026-10-17T09:00:00Z')]);

        for (const plotId of ['plot-1', 'plot-2']) {
            const { result, unmount } = renderHook(() => usePlotClips(plotId));
            await waitFor(() => expect(result.current.get('2026-10-17')?.map(c => c.id)).toEqual(['s']));
            unmount();
        }
        const { result } = renderHook(() => usePlotClips('plot-3'));
        await waitFor(() => expect(result.current.get('2026-10-17')?.map(c => c.id)).toEqual(['x']));
        // and one recorded while the page is open, for several plots, shows up on a plot that is not its first
        await act(async () => { await db.voiceClips.put({ ...clip('t', 'plot-1', '2026-10-18T09:00:00Z'), plotIds: ['plot-1', 'plot-3'] } as VoiceClipCacheRecord); });
        await waitFor(() => expect(result.current.get('2026-10-18')?.map(c => c.id)).toEqual(['t']));
    });

    // review B004 — clips are kept for good (founder D9) and each carries its sound: a plot's page must find its own by
    // index, not read them all, and must not read again for a recording of some other plot.
    it('reads only this plot\'s recordings out of the store, and does not read again for another plot\'s', async () => {
        const db = getDatabase();
        const several = { ...clip('s', 'plot-2', '2026-10-17T09:00:00Z'), plotIds: ['plot-2', 'plot-1'] } as VoiceClipCacheRecord;
        await db.voiceClips.bulkPut([clip('a', 'plot-1', '2026-10-17T10:00:00Z'), several, clip('x', 'plot-3', '2026-10-17T09:00:00Z'), clip('y', 'plot-4', '2026-10-17T09:00:00Z')]);
        const read: string[] = [];
        const seeRead = (row: VoiceClipCacheRecord) => { if (row) read.push(row.id); return row; };
        db.voiceClips.hook('reading', seeRead);
        try {
            const { result } = renderHook(() => usePlotClips('plot-1'));
            await waitFor(() => expect(result.current.get('2026-10-17')?.map(c => c.id)).toEqual(['s', 'a']));
            expect([...new Set(read)].sort()).toEqual(['a', 's']);

            const shown = result.current;
            await act(async () => { await db.voiceClips.put(clip('z', 'plot-3', '2026-10-18T09:00:00Z')); });
            await act(async () => { await new Promise(resolve => setTimeout(resolve, 150)); });
            expect(result.current).toBe(shown);
        } finally {
            db.voiceClips.hook('reading').unsubscribe(seeRead);
        }
    });

    it('no plot → no clips: leaving a plot that has clips clears them (never the last plot\'s count)', async () => {
        await getDatabase().voiceClips.put(clip('a', 'plot-1', '2026-10-17T09:00:00Z'));
        const { result, rerender } = renderHook(({ plotId }: { plotId: string | null }) => usePlotClips(plotId), { initialProps: { plotId: 'plot-1' as string | null } });
        await waitFor(() => expect(result.current.get('2026-10-17')?.map(c => c.id)).toEqual(['a']));
        rerender({ plotId: null });
        await waitFor(() => expect(result.current.size).toBe(0));
        // And a clip recorded afterwards for the old plot does not come back while no plot is chosen.
        await act(async () => { await getDatabase().voiceClips.put(clip('b', 'plot-1', '2026-10-18T09:00:00Z')); });
        expect(result.current.size).toBe(0);
    });
});
