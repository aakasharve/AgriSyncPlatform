// @vitest-environment jsdom
/**
 * spec: plr-d10 startup repair 2026-12-04 (founder requirement, section 01).
 *
 * The farm list and seats lived in memory only, so an owner opening the app with no network lost his farm's
 * name, the हजेरी card and the planning door. The server's last answer is now kept on the phone, bounded.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { MeContext, MeFarm } from '../../../core/session/MeContextService';

vi.mock('../endFarmerSession', () => ({
    endFarmerSessionLocally: vi.fn(), notifyFarmerSessionEnded: vi.fn(), onFarmerSessionEnded: vi.fn(() => () => undefined),
}));

import {
    FARM_CONTEXT_CACHE_MAX_AGE_MS,
    readCachedFarmContext,
    writeCachedFarmContext,
} from '../FarmContextCache';
import { clearAuthSession, PRESENCE_MAX_AGE_MS, setAuthSession } from '../AuthTokenStore';

const NOW = Date.parse('2026-12-04T06:00:00Z');

const farm = (over: Partial<MeFarm> = {}): MeFarm => ({
    farmId: 'f1', name: 'शेत', farmCode: null, ownerAccountId: 'o', role: 'PrimaryOwner', status: 'Active',
    joinedVia: 'created', plan: 'Free', planValidUntilUtc: null,
    capabilities: { canInvite: true, canVerify: true, canAddCost: true, canSeeBilling: true },
    ...over,
});

const answer = (farms: MeFarm[], userId = 'u1'): MeContext => ({
    me: { userId, displayName: 'न', phoneMasked: '**', phoneVerifiedAtUtc: null, preferredLanguage: 'mr', authMode: 'otp' },
    farms,
    share: { referralCode: null, referralsTotal: 0, referralsQualified: 0, benefitsEarned: 0 },
    alerts: [{ kind: 'plan_expiring', severity: 'warn', daysLeft: 3 }],
    serverTimeUtc: '2026-12-04T06:00:00Z',
});

beforeEach(() => window.localStorage.clear());

describe('FarmContextCache', () => {
    it('gives the same farms and seat back, without the alerts that count days', () => {
        writeCachedFarmContext('u1', answer([farm()]), NOW);
        const kept = readCachedFarmContext('u1', NOW + 60_000);
        expect(kept?.farms.map(f => [f.farmId, f.role])).toEqual([['f1', 'PrimaryOwner']]);
        expect(kept?.alerts).toEqual([]);
    });

    it('never gives one person another person\'s farms', () => {
        writeCachedFarmContext('u1', answer([farm()]), NOW);
        expect(readCachedFarmContext('u2', NOW)).toBeNull();
        writeCachedFarmContext('u2', answer([farm()], 'u1'), NOW);
        expect(readCachedFarmContext('u2', NOW)).toBeNull();
    });

    it('lasts the offline reopening window and no longer', () => {
        expect(FARM_CONTEXT_CACHE_MAX_AGE_MS).toBe(PRESENCE_MAX_AGE_MS);
        writeCachedFarmContext('u1', answer([farm()]), NOW);
        expect(readCachedFarmContext('u1', NOW + FARM_CONTEXT_CACHE_MAX_AGE_MS)).not.toBeNull();
        expect(readCachedFarmContext('u1', NOW + FARM_CONTEXT_CACHE_MAX_AGE_MS + 1)).toBeNull();
    });

    it('drops an authority whose time has ended, and that seat\'s permission names with it', () => {
        writeCachedFarmContext('u1', answer([farm({
            role: 'Mukadam', permissions: ['ReviewMoney'],
            authorities: [{ name: 'TakeAttendance', expiresAtUtc: null }, { name: 'ReviewMoney', expiresAtUtc: '2026-12-04T07:00:00Z' }],
        })]), NOW);
        const later = readCachedFarmContext('u1', Date.parse('2026-12-04T08:00:00Z'));
        expect(later?.farms[0].authorities?.map(a => a.name)).toEqual(['TakeAttendance']);
        expect(later?.farms[0].permissions).toEqual([]);
    });

    it('an answer with no farm he is in removes the copy: an ended seat never comes back from the phone', () => {
        writeCachedFarmContext('u1', answer([farm()]), NOW);
        writeCachedFarmContext('u1', answer([farm({ status: 'PendingApproval' })]), NOW);
        expect(readCachedFarmContext('u1', NOW)).toBeNull();
    });

    it('is erased when the session ends', () => {
        setAuthSession({ userId: 'u1', accessToken: 't', expiresAtUtc: '2099-01-01T00:00:00Z' });
        writeCachedFarmContext('u1', answer([farm()]), NOW);
        clearAuthSession();
        expect(readCachedFarmContext('u1', NOW)).toBeNull();
    });
});
