// @vitest-environment jsdom
/**
 * spec: plr-d10 test app register G15 (founder 19 Nov; words P26) - the farm's "प्रत्येक वेळी पाकिटाचा फोटो विचारा" switch sits on the farm's own
 * page (शेताची ओळख), and is drawn for the PRIMARY account holder only: the server refuses everyone else, so the phone offers it to nobody else (P5).
 * The switch itself is proved in `features/packetPhoto/__tests__`; here only who it is given to and for which farm.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const given = vi.hoisted(() => ({ props: [] as Array<{ farmId: string; isPrimaryOwner: boolean }> }));
vi.mock('../../../packetPhoto/PacketPhotoAskSwitch', () => ({
    PacketPhotoAskSwitch: (p: { farmId: string; isPrimaryOwner: boolean }) => { given.props.push(p); return <div data-testid="packet-photo-ask-stub" />; },
}));
vi.mock('../../../../infrastructure/storage/DexieDatabase', () => ({ getDatabase: () => { throw new Error('no storage here'); } }));
vi.mock('../../../admin/billing/EntitlementBanner', () => ({ default: () => null }));
vi.mock('../../../people/components/MembershipsList', () => ({ default: () => null }));
vi.mock('../../../onboarding/components/PendingJoinRequests', () => ({ default: () => null }));

import { cleanup, render, screen } from '@testing-library/react';
import { FarmIdentityPage, type FarmIdentityPageProps } from '../FarmIdentityPage';

const props = (role: string | null): FarmIdentityPageProps => ({
    language: 'mr', myFarm: role === null ? null : { farmId: 'F1', name: 'आरवे फार्म', role, subscription: null }, farmCode: 'GT4702',
    myMemberships: [], farmDetails: null, weatherConnected: false, connectingWeather: false, connectError: null,
    handleConnectWeather: vi.fn(), setShowFarmBoundary: vi.fn(), canEditFarmSetup: true, nonExitableFarmIds: new Set(),
    handleExitMembership: vi.fn(async () => {}),
});

afterEach(() => { cleanup(); given.props = []; });

describe('the farm page - the packet-photo switch', () => {
    it('the primary account holder is given the switch, for THIS farm', () => {
        render(<FarmIdentityPage {...props('PrimaryOwner')} />);
        expect(screen.getByTestId('packet-photo-ask-stub')).toBeInTheDocument();
        expect(given.props.at(-1)).toEqual({ farmId: 'F1', isPrimaryOwner: true });
    });

    it.each([['SecondaryOwner'], ['Mukadam'], ['Worker'], ['Agronomist'], [null]])('%s is given nothing', role => {
        render(<FarmIdentityPage {...props(role)} />);
        expect(screen.queryByTestId('packet-photo-ask-stub')).toBeNull();
        expect(given.props).toEqual([]);
    });
});
