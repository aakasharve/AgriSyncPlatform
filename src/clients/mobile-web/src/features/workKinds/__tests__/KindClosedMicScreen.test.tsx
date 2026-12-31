// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W5.3, D-243; approved R18 picture 8, last screen) - a seat the owner has not let record मजूर opens the
 * हजेरी door: the recorder is never mounted, so the microphone is not opened and nothing is sent; the closed mic and the plain words stand in
 * its place, with one way back. With मजूर open the recorder is drawn exactly as today.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React, { useEffect } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FarmContext } from '../../../core/session/FarmContext';
import { getDatabase, resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { ACCESS_SCOPES_META_KEY } from '../../../infrastructure/storage/accessScopeStore';
import { KindClosedGate } from '../KindClosedMicScreen';

const FARM = '77777777-7777-4777-8777-777777777777';

/** Stands in for THE recorder: the moment it is mounted it opens the microphone and starts sending, as the real one does. */
const RecorderProbe: React.FC = () => {
    useEffect(() => {
        void navigator.mediaDevices.getUserMedia({ audio: true });
        void fetch('/shramsafal/voice/parse', { method: 'POST' });
    }, []);
    return <div data-testid="mic-ui" />;
};

const limitTo = async (kinds: string[]) => {
    await getDatabase().appMeta.put({
        key: ACCESS_SCOPES_META_KEY,
        value: { receivedAtUtc: 'x', scopes: [{ farmId: FARM, ownRecordsOnly: false, seeMoney: true, seeWages: false, seeAttendance: true, seeTests: false, seeCompliance: false, seeFarmOverview: false, workKinds: kinds }] },
        updatedAt: 'x',
    });
};

const door = (onBack: () => void) => (
    <FarmContext.Provider value={{ currentFarmId: FARM, currentFarm: { farmId: FARM, name: 'शेत', role: 'Mukadam' } } as never}>
        <KindClosedGate kind="labour" onBack={onBack} placeOf={() => 'द्राक्ष प्लॉट १'}>
            <RecorderProbe />
        </KindClosedGate>
    </FarmContext.Provider>
);

let getUserMedia: ReturnType<typeof vi.fn>;
let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(async () => {
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
    getUserMedia = vi.fn(() => Promise.resolve({ getTracks: () => [] }));
    fetchSpy = vi.fn(() => Promise.resolve(new Response('{}')));
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('the हजेरी mic is closed when मजूर is not allowed (D-243)', () => {
    it('labour closed: no recorder, the words are shown, and nothing is sent', async () => {
        await limitTo(['irrigation']);
        const onBack = vi.fn();
        render(door(onBack));
        await waitFor(() => expect(screen.getByTestId('kind-closed-mic')).toBeInTheDocument());
        expect(screen.queryByTestId('mic-ui')).toBeNull();
        expect(screen.getByTestId('kind-closed-line')).toHaveTextContent('तुम्हाला मजूर (हजेरी) नोंदवण्याची परवानगी नाही.');
        expect(screen.getByTestId('kind-closed-mic')).toHaveTextContent('मालकाला सांगा. परवानगी मिळाली की इथेच बोलता येईल.');
        expect(screen.getByTestId('kind-closed-may')).toHaveTextContent('तुम्ही पाणी नोंदवू शकता.');
        expect(screen.getByTestId('kind-closed-card')).toHaveTextContent('माइक बंद आहे');
        expect(screen.getByTestId('kind-closed-place')).toHaveTextContent('द्राक्ष प्लॉट १');
        fireEvent.click(screen.getByTestId('kind-closed-card'));
        fireEvent.click(screen.getByTestId('kind-closed-back'));
        expect(onBack).toHaveBeenCalledTimes(1);
        expect(getUserMedia).not.toHaveBeenCalled();
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('labour open: the recorder is drawn as today', async () => {
        await limitTo(['irrigation', 'labour']);
        render(door(vi.fn()));
        await waitFor(() => expect(screen.getByTestId('mic-ui')).toBeInTheDocument());
        expect(screen.queryByTestId('kind-closed-mic')).toBeNull();
        expect(getUserMedia).toHaveBeenCalledTimes(1);
    });
});
