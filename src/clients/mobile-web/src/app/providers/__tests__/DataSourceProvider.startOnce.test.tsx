// @vitest-environment jsdom
/**
 * spec: plr-d10 startup repair 2026-12-04 (founder requirement, section 01).
 *
 * THE FAULT: every launch started the data layer twice, first as "signed out" and again as the farmer. The
 * second start drained the requests the first one had sent, so on a slow network the whole app sat on a blank
 * "Loading..." until they ended.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { render, screen, waitFor, cleanup, act, configure } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

configure({ asyncUtilTimeout: 8000 });

const sync = vi.hoisted(() => {
    const worker = () => ({ start: vi.fn(), stop: vi.fn(() => Promise.resolve()), triggerNow: vi.fn(() => Promise.resolve()) });
    return { background: worker(), upload: worker(), voice: worker() };
});
vi.mock('../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: sync.background }));
vi.mock('../../../infrastructure/sync/AttachmentUploadWorker', () => ({ attachmentUploadWorker: sync.upload }));
vi.mock('../../../infrastructure/sync/VoiceArchiveUploader', () => ({ voiceArchiveUploader: sync.voice }));

let token: string | null = null;
vi.mock('../../../infrastructure/storage/AuthTokenStore', () => ({
    getAuthSession: () => (token ? { userId: 'u1', accessToken: token, expiresAtUtc: '2099-01-01T00:00:00Z' } : null),
}));
type Auth = { authStatus: string; isAuthenticated: boolean; session: { userId: string; accessToken: string } | null };
let auth: Auth;
vi.mock('../AuthProvider', () => ({ useAuth: () => auth }));

const initialize = vi.fn(async () => undefined);
vi.mock('../../../infrastructure/storage/DexieDataSource', () => ({ DexieDataSource: { getInstance: () => ({ initialize }) } }));
vi.mock('../../../infrastructure/storage/MigrationService', () => ({ MigrationService: { migrate: vi.fn() } }));
vi.mock('../../../infrastructure/storage/LegacyLocalStorageMigrator', () => ({ runLegacyLocalStorageMigration: vi.fn() }));
vi.mock('../../../infrastructure/storage/databaseOwnership', () => ({ recoverLegacyOwnershipClaim: vi.fn(), settleOwnershipClaims: vi.fn() }));
vi.mock('../../../infrastructure/storage/activateUserDatabase', () => ({ activateDatabaseForUser: vi.fn() }));
vi.mock('../../../infrastructure/storage/downloadedLabourCache', () => ({
    sweepExpiredDownloadedLabour: vi.fn(async () => undefined), sweepOtherLocalDatabases: vi.fn(async () => undefined),
}));
vi.mock('../../../infrastructure/storage/labourFarmAccess', () => ({ purgeExpiredLabourCaches: vi.fn() }));
vi.mock('../../../infrastructure/voice/VoiceClipRetention', () => ({ purgeExpiredProcessingVoiceClips: vi.fn() }));

import { DataSourceProvider } from '../DataSourceProvider';

const background = () => sync.background;
const tree = () => <DataSourceProvider><div data-testid="app" /></DataSourceProvider>;
const checking: Auth = { authStatus: 'checking', isAuthenticated: false, session: null };
const signedIn = (accessToken: string): Auth => ({ authStatus: 'authenticated', isAuthenticated: true, session: { userId: 'u1', accessToken } });

beforeEach(() => {
    token = null;
    window.localStorage.clear();
    initialize.mockClear();
    for (const w of [sync.background, sync.upload, sync.voice]) { w.start.mockClear(); w.stop.mockClear(); w.triggerNow.mockClear(); }
});
afterEach(() => cleanup());

describe('the data layer starts once, for the person who is signed in', () => {
    it('waits (on the brand splash, never a bare loading line) while sign-in is being decided, then starts once', async () => {
        auth = checking;
        const view = render(tree());
        await act(async () => { await Promise.resolve(); });
        expect(initialize).not.toHaveBeenCalled();
        expect(background().start).not.toHaveBeenCalled();
        expect(screen.getByRole('img', { name: /ShramSafal/ })).toBeInTheDocument();
        expect(screen.queryByText('Loading...')).not.toBeInTheDocument();

        token = 't';
        auth = signedIn('t');
        view.rerender(tree());
        await waitFor(() => expect(screen.getByTestId('app')).toBeInTheDocument());
        expect(initialize).toHaveBeenCalledTimes(1);
        expect(background().start).toHaveBeenCalledTimes(1);
        expect(background().triggerNow).not.toHaveBeenCalled();
    });

    it('opens on an offline-presence session, and syncs the moment the real token arrives without starting again', async () => {
        auth = signedIn('');
        const view = render(tree());
        await waitFor(() => expect(screen.getByTestId('app')).toBeInTheDocument());
        expect(background().triggerNow).not.toHaveBeenCalled();

        token = 'real';
        auth = signedIn('real');
        view.rerender(tree());
        await waitFor(() => expect(background().triggerNow).toHaveBeenCalledTimes(1));
        expect(sync.upload.triggerNow).toHaveBeenCalledTimes(1);
        expect(sync.voice.triggerNow).toHaveBeenCalledTimes(1);
        expect(initialize).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('app')).toBeInTheDocument();
    });
});
