// @vitest-environment jsdom
/**
 * spec: plr-d10 startup repair 2026-12-04 (founder requirement, section 01).
 *
 * Offline (or while /me hangs) the app knows the farm and the seat from the server's last answer kept on the
 * phone, both in FarmContext and in the header's farm list.
 */
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, waitFor, cleanup, configure } from '@testing-library/react';
import type { MeContext } from '../MeContextService';

// The first successful /me in a file also builds the Dexie database (lastKnownSeats), which can pass 1 s on a busy PC.
configure({ asyncUtilTimeout: 8000 });

const mockFetchMeContext = vi.fn();
vi.mock('../MeContextService', () => ({
    fetchMeContext: () => mockFetchMeContext(),
    invalidateMeContext: vi.fn(),
}));
const mockGetMyFarms = vi.fn();
vi.mock('../../../features/onboarding/qr/inviteApi', () => ({
    getMyFarms: () => mockGetMyFarms(),
    exitMembership: vi.fn(),
}));

let userId = 'u1';
vi.mock('../../../app/providers/AuthProvider', () => ({
    useAuth: () => ({ isAuthenticated: true, session: { userId, accessToken: '' } }),
}));

import { FarmContextProvider, useFarmContext } from '../FarmContext';
import { useFarmContextState } from '../../../app/hooks/useFarmContextState';
import { writeCachedFarmContext } from '../../../infrastructure/storage/FarmContextCache';

const lastAnswer: MeContext = {
    me: { userId: 'u1', displayName: 'न', phoneMasked: '**', phoneVerifiedAtUtc: null, preferredLanguage: 'mr', authMode: 'otp' },
    farms: [{
        farmId: 'f1', name: 'माझं शेत', farmCode: null, ownerAccountId: 'o', role: 'PrimaryOwner', status: 'Active',
        joinedVia: 'created', plan: 'Free', planValidUntilUtc: null,
        capabilities: { canInvite: true, canVerify: true, canAddCost: true, canSeeBilling: true },
    }],
    share: { referralCode: null, referralsTotal: 0, referralsQualified: 0, benefitsEarned: 0 },
    alerts: [],
    serverTimeUtc: '2026-12-04T06:00:00Z',
};

const wrapper = ({ children }: { children: React.ReactNode }) => <FarmContextProvider>{children}</FarmContextProvider>;
const useBoth = () => ({ context: useFarmContext(), header: useFarmContextState() });

beforeEach(() => {
    window.localStorage.clear();
    userId = 'u1';
    mockFetchMeContext.mockReset();
    mockGetMyFarms.mockReset();
    writeCachedFarmContext('u1', lastAnswer);
});
afterEach(() => cleanup());

describe('the farm and seat are known without the network', () => {
    it('while both requests hang, the farm, the seat and the header list are already there', () => {
        mockFetchMeContext.mockReturnValue(new Promise(() => undefined));
        mockGetMyFarms.mockReturnValue(new Promise(() => undefined));
        const { result } = renderHook(useBoth, { wrapper });

        expect(result.current.context.currentFarm?.role).toBe('PrimaryOwner');
        expect(result.current.header.myFarms?.map(f => f.name)).toEqual(['माझं शेत']);
        expect(result.current.header.currentFarmId).toBe('f1');
        expect(result.current.header.showMinimalOnboarding).toBe(false);
    });

    it('when both requests fail offline, the copy stays and the failure is still visible', async () => {
        mockFetchMeContext.mockRejectedValue(new Error('offline'));
        mockGetMyFarms.mockRejectedValue(new Error('offline'));
        const { result } = renderHook(useBoth, { wrapper });

        await waitFor(() => expect(result.current.context.loadFailed).toBe(true));
        expect(result.current.context.currentFarm?.name).toBe('माझं शेत');
        expect(result.current.header.myFarms).toHaveLength(1);
    });

    it('the server\'s answer replaces the copy', async () => {
        mockFetchMeContext.mockResolvedValue({ ...lastAnswer, farms: [{ ...lastAnswer.farms[0], name: 'नवं नाव' }] });
        mockGetMyFarms.mockResolvedValue([]);
        const { result } = renderHook(useBoth, { wrapper });

        await waitFor(() => expect(result.current.context.currentFarm?.name).toBe('नवं नाव'));
        await waitFor(() => expect(result.current.header.myFarms).toEqual([]));
    });

    it('another person on the same phone gets nothing of it', async () => {
        userId = 'u2';
        mockFetchMeContext.mockRejectedValue(new Error('offline'));
        mockGetMyFarms.mockRejectedValue(new Error('offline'));
        const { result } = renderHook(useBoth, { wrapper });

        await waitFor(() => expect(result.current.context.loadFailed).toBe(true));
        expect(result.current.context.farms).toEqual([]);
        await waitFor(() => expect(result.current.header.myFarms).toEqual([]));
    });
});
