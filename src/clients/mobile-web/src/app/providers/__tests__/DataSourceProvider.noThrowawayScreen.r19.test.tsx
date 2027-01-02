// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (R19 G3) - one start of the app per sign-in.
 *
 * THE FAULT (e2e run 53256483637, Safari's engine, every attempt): right after sign-in the home was drawn for about 50 ms while
 * the phone's records were still the signed-out ones, then thrown away for "Loading..." and drawn again. What may be taken only
 * once was taken by the screen that was thrown away: a farm list that answered inside that gap used up "he has just signed in"
 * and wrote the first-run marks into the wrong database, so a returning farmer got the new-farmer card and, after a reload, the
 * welcome story over his home; and a farm code given before sign-in was always lost.
 *
 * REAL: DataSourceProvider, useFarmContextState, the per-person databases. Stubbed: auth, the workers, the network.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { createRoot } from 'react-dom/client';
import Dexie from 'dexie';
import { act, cleanup, configure, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

configure({ asyncUtilTimeout: 8000 });

const h = vi.hoisted(() => {
    const worker = () => ({ start: vi.fn(), stop: vi.fn(() => Promise.resolve()), triggerNow: vi.fn(() => Promise.resolve()) });
    return { background: worker(), upload: worker(), voice: worker(), getMyFarms: vi.fn() };
});
vi.mock('../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: h.background }));
vi.mock('../../../infrastructure/sync/AttachmentUploadWorker', () => ({ attachmentUploadWorker: h.upload }));
vi.mock('../../../infrastructure/sync/VoiceArchiveUploader', () => ({ voiceArchiveUploader: h.voice }));
vi.mock('../../../infrastructure/storage/AuthTokenStore', () => ({ getAuthSession: () => null, getPresenceSession: () => null }));
vi.mock('../../../infrastructure/storage/DexieDataSource', () => ({ DexieDataSource: { getInstance: () => ({ initialize: vi.fn(async () => undefined) }) } }));
vi.mock('../../../infrastructure/storage/MigrationService', () => ({ MigrationService: { migrate: vi.fn() } }));
vi.mock('../../../infrastructure/storage/LegacyLocalStorageMigrator', () => ({ runLegacyLocalStorageMigration: vi.fn() }));
vi.mock('../../../infrastructure/voice/VoiceClipRetention', () => ({ purgeExpiredProcessingVoiceClips: vi.fn() }));
vi.mock('../../../features/onboarding/qr/inviteApi', () => ({ getMyFarms: () => h.getMyFarms(), exitMembership: vi.fn() }));
vi.mock('../../../core/session/FarmContext', () => ({ useFarmContext: () => ({ currentFarmId: null }), useOptionalFarmContext: () => null }));

type Auth = { authStatus: string; isAuthenticated: boolean; session: { userId: string; accessToken: string } | null };
const SIGNED_OUT: Auth = { authStatus: 'unauthenticated', isAuthenticated: false, session: null };
const USER = 'u-owner';
const SIGNED_IN: Auth = { authStatus: 'authenticated', isAuthenticated: true, session: { userId: USER, accessToken: 't' } };
let auth: Auth = SIGNED_OUT;
vi.mock('../AuthProvider', () => ({ useAuth: () => auth }));

import { DataSourceProvider } from '../DataSourceProvider';
import { useFarmContextState, type FarmContextState } from '../../hooks/useFarmContextState';
import { getDatabase, resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { getActiveDatabaseName, setActiveDatabaseName } from '../../../infrastructure/storage/activeDatabaseName';
import { LEGACY_DATABASE_NAME, perUserDatabaseName, UNIDENTIFIED_DATABASE_NAME } from '../../../infrastructure/storage/userDatabaseName';
import { noteFreshSignIn } from '../../../features/onboarding/firstRun/freshSignIn';
import { FIRST_RUN_SEEN_KEYS } from '../../../features/onboarding/firstRun/returningUser';
import { holdJoin } from '../../../features/onboarding/joinStart/heldJoin';

const OWNER = { farmId: 'f-1', name: 'आर्वे शेती', role: 'PrimaryOwner', farmCode: 'K7M2QP', subscription: null, status: 'Active' };

/** Which database was open when the signed-in app was drawn, once per mount. */
let mounts: string[] = [];
let app: FarmContextState | null = null;
function SignedInApp(): React.ReactElement {
    app = useFarmContextState();
    React.useEffect(() => { mounts.push(getActiveDatabaseName()); }, []);
    return <div data-testid="signed-in-app">{app.myFarms === null ? 'list not known' : `farms ${app.myFarms.length}`}</div>;
}
const Tree = () => <DataSourceProvider>{auth.isAuthenticated ? <SignedInApp /> : <div data-testid="login" />}</DataSourceProvider>;

const startSignedOut = async () => {
    auth = SIGNED_OUT;
    const view = render(<Tree />);
    await screen.findByTestId('login');
    return view;
};
const signIn = async (view: ReturnType<typeof render>) => {
    noteFreshSignIn();
    auth = SIGNED_IN;
    view.rerender(<Tree />);
    await waitFor(() => expect(screen.getByTestId('signed-in-app')).toHaveTextContent('farms 1'));
    await act(async () => { await new Promise(r => setTimeout(r, 50)); });
};

beforeEach(async () => {
    mounts = [];
    app = null;
    window.localStorage.clear();
    window.sessionStorage.clear();
    try { await resetDatabase(); } catch { /* none open */ }
    await Promise.all([LEGACY_DATABASE_NAME, UNIDENTIFIED_DATABASE_NAME, perUserDatabaseName(USER)].map(n => Dexie.delete(n)));
    setActiveDatabaseName(UNIDENTIFIED_DATABASE_NAME);
    h.getMyFarms.mockReset().mockResolvedValue([OWNER]); // the list answers at once, inside the old gap
});
afterEach(() => { cleanup(); });

describe('the signed-in app is drawn once, on the signed-in person\'s own records', () => {
    it('no screen of his is drawn while the signed-out records are still open', async () => {
        const view = await startSignedOut();
        await signIn(view);
        expect(mounts).toHaveLength(1);
        expect(mounts[0]).not.toBe(UNIDENTIFIED_DATABASE_NAME);
        expect(h.getMyFarms).toHaveBeenCalledTimes(1);
    });

    it('a returning farmer: the three first-run marks are in HIS database, however fast the farm list answers', async () => {
        // Drawn as on a phone, without the test library's `act` (it ends the gap before any answer can arrive).
        const flags = globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean };
        const actBefore = flags.IS_REACT_ACT_ENVIRONMENT;
        flags.IS_REACT_ACT_ENVIRONMENT = false;
        const box = document.body.appendChild(document.createElement('div'));
        const root = createRoot(box);
        try {
            auth = SIGNED_OUT;
            root.render(<Tree />);
            await vi.waitFor(() => expect(box.querySelector('[data-testid="login"]')).not.toBeNull(), { timeout: 8000 });
            noteFreshSignIn();
            auth = SIGNED_IN;
            root.render(<Tree />);
            await vi.waitFor(() => {
                expect(getActiveDatabaseName()).not.toBe(UNIDENTIFIED_DATABASE_NAME);
                expect(box.textContent).toBe('farms 1');
            }, { timeout: 8000 });
            const rows = await Promise.all(FIRST_RUN_SEEN_KEYS.map(key => getDatabase().uiPrefs.get(key)));
            expect(rows.map(r => r?.value ?? null)).toEqual([true, true, true]);
        } finally {
            root.unmount();
            box.remove();
            await new Promise(r => setTimeout(r, 0));
            flags.IS_REACT_ACT_ENVIRONMENT = actBefore;
        }
    });

    it('the farm code he gave before signing in is still there when his app opens', async () => {
        const view = await startSignedOut();
        holdJoin({ kind: 'farmCode', code: 'K7M2QP' });
        await signIn(view);
        expect(app?.heldJoin).toEqual({ kind: 'farmCode', code: 'K7M2QP' });
        expect(app?.showJoinByCode).toBe(true);
    });

    it('signing out never draws the login on the records of the person who left', async () => {
        const view = await startSignedOut();
        await signIn(view);
        auth = SIGNED_OUT;
        view.rerender(<Tree />);
        expect(screen.queryByTestId('login')).toBeNull();
        expect(await screen.findByTestId('login')).toBeInTheDocument();
        expect(getActiveDatabaseName()).toBe(UNIDENTIFIED_DATABASE_NAME);
    });
});
