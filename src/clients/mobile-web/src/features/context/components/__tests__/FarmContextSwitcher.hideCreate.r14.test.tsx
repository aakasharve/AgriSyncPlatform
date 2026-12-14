// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 B8; founder round 1, answer 10 = A) — an owner who already has a farm no
 * longer sees "शेती तयार करा" in the farm switcher; the join button then spans the row. Someone with no farm of his own (a worker,
 * a मुकादम, a co-owner) still has it, and the zero-farm pill is unchanged. "Owns a farm" = one of his ACTIVE seats is the primary
 * owner's (`ownsAFarm`, the twin of `ownsNoFarm`): a paused or waiting seat is not a farm he is in.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import FarmContextSwitcher, { FarmSwitcherSheet } from '../FarmContextSwitcher';
import { FarmContext } from '../../../../core/session/FarmContext';
import type { MeContext, MeFarm } from '../../../../core/session/MeContextService';
import { ownsAFarm, ownsNoFarm, switcherRows } from '../../../relationships/relationshipModel';
import { SetupHubMenu } from '../../../profile/components/SetupHubMenu';

const seat = (over: Partial<MeFarm> & { farmId: string }): MeFarm => ({
    name: 'पाटील फार्म', farmCode: 'K7M2QP', ownerAccountId: 'acc', role: 'Worker', status: 'Active', joinedVia: 'QrScan',
    plan: 'Free', planValidUntilUtc: null,
    capabilities: { canInvite: false, canVerify: false, canAddCost: true, canSeeBilling: false },
    permissions: [], authorities: [], plotScope: 'OwnWork', plotNames: [],
    ...over,
});
const me = (farms: MeFarm[]): MeContext => ({
    me: { userId: 'u', displayName: 'रामराव', phoneMasked: '******1234', phoneVerifiedAtUtc: null, preferredLanguage: 'mr', authMode: 'Otp' },
    farms,
    share: { referralCode: null, referralsTotal: 0, referralsQualified: 0, benefitsEarned: 0 },
    alerts: [], serverTimeUtc: new Date().toISOString(),
});

const OWNER = seat({ farmId: 'a', name: 'Arve Farm', role: 'PrimaryOwner', plotScope: 'AllPlots' });
const MUKADAM = seat({ farmId: 'b', name: 'Patil Farm', role: 'Mukadam', label: 'Mukadam', plotScope: 'ChosenPlots', plotNames: ['प्लॉट 2'] });
const WORKER = seat({ farmId: 'c', name: 'Kadam Mala', role: 'Worker' });
const CREATE = 'शेती तयार करा';
const JOIN = 'कोड किंवा QR ने सामील व्हा';

afterEach(cleanup);

/** The sheet as AppHeader and the setup hub draw it. */
const openSheet = (meContext: MeContext, currentFarmId: string, onCreateFarm = vi.fn(), onJoinViaQr = vi.fn()) => render(
    <FarmSwitcherSheet farms={[]} currentFarmId={currentFarmId} onClose={vi.fn()} onSwitch={vi.fn()}
        onCreateFarm={onCreateFarm} onJoinViaQr={onJoinViaQr} language="mr"
        rows={switcherRows(meContext, currentFarmId, 'mr')} ownsNoFarm={ownsNoFarm(meContext)} hideCreateFarm={ownsAFarm(meContext)} />,
);

describe('ownsAFarm', () => {
    it('true only when one of his ACTIVE seats is the primary owner\'s', () => {
        expect(ownsAFarm(null)).toBe(false);
        expect(ownsAFarm(undefined)).toBe(false);
        expect(ownsAFarm(me([]))).toBe(false);
        expect(ownsAFarm(me([OWNER]))).toBe(true);
        expect(ownsAFarm(me([MUKADAM, OWNER]))).toBe(true);
        expect(ownsAFarm(me([MUKADAM, WORKER]))).toBe(false);
        expect(ownsAFarm(me([seat({ farmId: 's', role: 'SecondaryOwner', label: 'CoOwner' })]))).toBe(false); // a co-owner owns no farm of his own
        expect(ownsAFarm(me([{ ...OWNER, status: 'Suspended' }, WORKER]))).toBe(false); // a paused seat is not a farm he is in
        expect(ownsAFarm(me([{ ...OWNER, status: '' }]))).toBe(true); // an older server sends no status: every listed seat is Active
    });
});

describe('the farm switcher sheet', () => {
    it('owner with a farm sees no create button', () => {
        const onJoin = vi.fn();
        openSheet(me([OWNER, MUKADAM]), 'a', vi.fn(), onJoin);
        const sheet = screen.getByTestId('farm-switcher-sheet');
        expect(within(sheet).queryByText(CREATE)).toBeNull();
        expect(screen.queryByTestId('farm-switcher-create')).toBeNull();
        // The join button stays and spans the row.
        const join = screen.getByTestId('farm-switcher-join');
        expect(join).toHaveTextContent(JOIN);
        expect(screen.getByTestId('farm-switcher-actions').className).toContain('grid-cols-1');
        fireEvent.click(join);
        expect(onJoin).toHaveBeenCalledTimes(1);
        // His farms are all still listed.
        expect(screen.getByTestId('farm-switcher-row-a')).toBeInTheDocument();
        expect(screen.getByTestId('farm-switcher-row-b')).toBeInTheDocument();
    });

    it('worker with no own farm still sees it', () => {
        const onCreate = vi.fn();
        openSheet(me([MUKADAM, WORKER]), 'b', onCreate);
        expect(screen.getByTestId('farm-switcher-create')).toHaveTextContent(CREATE);
        expect(screen.getByTestId('farm-switcher-join')).toHaveTextContent(JOIN);
        expect(screen.getByTestId('farm-switcher-actions').className).toContain('grid-cols-2');
        expect(screen.getByTestId('farm-switcher-own-farm')).toBeInTheDocument(); // "तुमचं स्वतःचं शेत आहे का?" stays too
        fireEvent.click(screen.getByTestId('farm-switcher-create'));
        expect(onCreate).toHaveBeenCalledTimes(1);
    });

    it('without the new prop the sheet is as before (both buttons)', () => {
        render(<FarmSwitcherSheet farms={[]} currentFarmId="a" onClose={vi.fn()} onSwitch={vi.fn()} onCreateFarm={vi.fn()} onJoinViaQr={vi.fn()}
            language="mr" rows={switcherRows(me([OWNER]), 'a', 'mr')} />);
        expect(screen.getByTestId('farm-switcher-create')).toHaveTextContent(CREATE);
        expect(screen.getByTestId('farm-switcher-join')).toBeInTheDocument();
    });
});

describe('the zero-farm pill', () => {
    it('zero-farm pill unchanged', () => {
        const onCreate = vi.fn();
        render(<FarmContextSwitcher farms={[]} currentFarmId={null} onSwitch={vi.fn()} onCreateFarm={onCreate} onJoinViaQr={vi.fn()} />);
        const pill = screen.getByRole('button');
        expect(pill).toHaveTextContent('शेती तयार करा · Create farm');
        fireEvent.click(pill);
        expect(onCreate).toHaveBeenCalledTimes(1);
    });
});

describe('the setup hub passes it on (तुमच्या शेती)', () => {
    const hub = (meContext: MeContext) => {
        const farms = meContext.farms.map(f => ({ farmId: f.farmId, name: f.name, role: f.role, farmCode: null, subscription: null }));
        const value = {
            meContext, isLoading: false, currentFarmId: farms[0]!.farmId, currentFarm: meContext.farms[0] ?? null,
            farms: meContext.farms, switchFarm: vi.fn(), refresh: vi.fn(async () => undefined), loadFailed: false,
        };
        render(
            <FarmContext.Provider value={value}>
                <SetupHubMenu items={[]} onSelect={vi.fn()} logout={vi.fn()} language="mr"
                    farms={farms} currentFarmId={farms[0]!.farmId} onSwitchFarm={vi.fn()} onCreateFarm={vi.fn()} onJoinViaQr={vi.fn()} />
            </FarmContext.Provider>,
        );
        fireEvent.click(screen.getByTestId('hub-farms'));
    };

    it('an owner\'s sheet from the hub has no create button', () => {
        hub(me([OWNER, MUKADAM]));
        expect(screen.getByTestId('farm-switcher-sheet')).toBeInTheDocument();
        expect(screen.queryByTestId('farm-switcher-create')).toBeNull();
        expect(screen.getByTestId('farm-switcher-join')).toBeInTheDocument();
    });

    it('a worker\'s sheet from the hub keeps it', () => {
        hub(me([WORKER]));
        expect(screen.getByTestId('farm-switcher-create')).toHaveTextContent(CREATE);
    });
});
