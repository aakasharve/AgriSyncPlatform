// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: farmer-experiments-fis-2026-11-30 (founder D-208, Task T1) - प्रयोग in माझी टीम: who may START an experiment. The farm's registrant switches it
 * per person (PUT …/may-start-experiments); owners and co-owners always may. No server answer carries another seat's current value, so the card never
 * draws "off" by guess: it says it does not know until the server accepts a change (or one day sends the value).
 */
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { LabourPermission } from '../../data/labourPermissionsClient';

const flag = vi.hoisted(() => ({ on: true }));
vi.mock('../../../../app/featureFlags', async importActual => {
    const actual = await importActual<typeof import('../../../../app/featureFlags')>();
    return { ...actual, FEATURE_FLAGS: { ...actual.FEATURE_FLAGS, get fisExperiments() { return flag.on; } } };
});
const fetchLabourPermissions = vi.fn();
vi.mock('../../data/labourPermissionsClient', async (importActual) => ({
    ...(await importActual<typeof import('../../data/labourPermissionsClient')>()),
    fetchLabourPermissions: (...a: unknown[]) => fetchLabourPermissions(...a),
    setLabourPermission: vi.fn(),
}));
const put = vi.fn();
vi.mock('../../../../infrastructure/api/AgriSyncClient', () => ({ agriSyncClient: { http: { put: (...a: unknown[]) => put(...a), get: vi.fn(), post: vi.fn() } } }));
vi.mock('../../../labour/data/fieldOperatorClient', () => ({ fetchFieldOperators: vi.fn().mockResolvedValue([]), createFieldOperator: vi.fn(), deactivateFieldOperator: vi.fn() }));
vi.mock('../../../invitations/personalInvitationClient', async (importActual) => ({
    ...(await importActual<typeof import('../../../invitations/personalInvitationClient')>()),
    listInvitations: vi.fn(async () => []),
}));
vi.mock('../../../labour/data/fieldOperatorRosterCache', () => ({ readCachedRoster: () => null, writeCachedRoster: vi.fn() }));

import { TeamPage } from '../TeamPage';
import { useLabourPermissions } from '../../hooks/useLabourPermissions';

const FARM = 'farm-1';
const row = (over: Partial<LabourPermission>): LabourPermission => ({
    userId: 'u', role: 'Worker', status: 'Active', canManageLabourRecords: false, hasExplicitGrant: false,
    source: 'NotGranted', isGrantEditable: true, labourGrantExpiresAtUtc: null, permissions: [], plotScope: 'AllPlots', ...over,
});
const OWNER = row({ userId: 'me', role: 'PrimaryOwner', displayName: 'Purvesh', isRegistrant: true, canManageLabourRecords: true, isGrantEditable: false, source: 'OwnerTier' });
const COOWNER = row({ userId: 'co', role: 'SecondaryOwner', displayName: 'सुनिता' });
const RAMU = row({ userId: 'ramu', role: 'Mukadam', displayName: 'रामू' });

const Harness: React.FC<{ role?: string }> = ({ role = 'PrimaryOwner' }) => {
    const roster = useLabourPermissions(role === 'PrimaryOwner' ? FARM : null);
    return <TeamPage farmId={FARM} farmCode="K7M2QP" callerRole={role} callerUserId="me" roster={roster} onShowQr={vi.fn()} />;
};

beforeEach(() => {
    flag.on = true;
    fetchLabourPermissions.mockReset();
    put.mockReset();
    fetchLabourPermissions.mockResolvedValue([OWNER, COOWNER, RAMU]);
});
afterEach(cleanup);

const ramu = async () => screen.findByTestId('team-person-ramu');

describe('प्रयोग on a person\'s card (D-208)', () => {
    it('a मुकादम whose value this phone was not given: said honestly, no switch drawn "off" by guess', async () => {
        render(<Harness />);
        const card = await ramu();
        expect(within(card).getByTestId('experiment-start-ramu').textContent).toContain('प्रयोग सुरू करू शकतो');
        expect(within(card).getByTestId('experiment-start-unknown-ramu').textContent).toBe('सध्या चालू आहे की बंद, ते या फोनवर कळत नाही.');
        expect(within(card).queryByRole('switch')).toBeNull();
        expect(put).not.toHaveBeenCalled();
    });

    it('turning it on calls the server once; the accepted value becomes a switch, and the switch turns it off again', async () => {
        put.mockResolvedValue({ data: { ...RAMU } });
        render(<Harness />);
        fireEvent.click(within(await ramu()).getByTestId('experiment-start-on-ramu'));
        await waitFor(() => expect(screen.getByTestId('experiment-start-switch-ramu').getAttribute('aria-checked')).toBe('true'));
        expect(put).toHaveBeenCalledTimes(1);
        expect(put.mock.calls[0]).toEqual(['/shramsafal/farms/farm-1/memberships/ramu/may-start-experiments', { mayStartExperiments: true }]);
        fireEvent.click(screen.getByTestId('experiment-start-switch-ramu'));
        await waitFor(() => expect(screen.getByTestId('experiment-start-switch-ramu').getAttribute('aria-checked')).toBe('false'));
        expect(put.mock.calls[1][1]).toEqual({ mayStartExperiments: false });
    });

    it('a change that did not come back leaves the card saying it does not know', async () => {
        put.mockResolvedValueOnce({ data: { ...RAMU } }).mockRejectedValueOnce(new Error('network'));
        render(<Harness />);
        fireEvent.click(within(await ramu()).getByTestId('experiment-start-on-ramu'));
        fireEvent.click(await screen.findByTestId('experiment-start-switch-ramu'));
        expect(await screen.findByTestId('experiment-start-unknown-ramu')).toBeTruthy();
        expect(screen.getByTestId('team-error')).toBeTruthy();
    });

    it('a value the server does send is what the switch shows', async () => {
        fetchLabourPermissions.mockResolvedValue([OWNER, { ...RAMU, mayStartExperiments: false }]);
        render(<Harness />);
        expect(within(await ramu()).getByTestId('experiment-start-switch-ramu').getAttribute('aria-checked')).toBe('false');
    });

    it('team switch says the new words: a कामगार is shown प्रयोग and may start one (D-242); a मुकादम keeps the start-only words', async () => {
        const GANESH = row({ userId: 'ganesh', role: 'Worker', displayName: 'गणेश', mayStartExperiments: false });
        fetchLabourPermissions.mockResolvedValue([OWNER, { ...RAMU, mayStartExperiments: false }, GANESH]);
        render(<Harness />);
        const card = await screen.findByTestId('team-person-ganesh');
        expect(within(card).getByTestId('experiment-start-switch-ganesh').textContent).toContain('प्रयोग दाखवा आणि सुरू करू द्या');
        expect(within(card).getByTestId('experiment-start-sub-ganesh').textContent)
            .toBe('चालू केलं की गणेशला शेतीतील प्रयोग दिसतील आणि तो नवा प्रयोग सुरू करू शकेल.');
        const mukadam = screen.getByTestId('team-person-ramu');
        expect(within(mukadam).getByTestId('experiment-start-switch-ramu').textContent).toContain('प्रयोग सुरू करू शकतो');
        expect(within(mukadam).queryByTestId('experiment-start-sub-ramu')).toBeNull();
    });

    it('owner and co-owner cards say they always may, with no switch', async () => {
        render(<Harness />);
        await ramu();
        for (const id of ['me', 'co']) {
            const card = screen.getByTestId(`team-person-${id}`);
            expect(within(card).getByTestId(`experiment-start-always-${id}`).textContent).toBe('मालक नेहमी प्रयोग सुरू करू शकतात');
            expect(within(card).queryByTestId(`experiment-start-${id}`)).toBeNull();
        }
    });

    it('nothing is drawn for a caller who is not the registrant, or in a build without experiments', async () => {
        fetchLabourPermissions.mockResolvedValue([{ ...OWNER, isRegistrant: false }, RAMU, row({ userId: 'boss', role: 'PrimaryOwner', isRegistrant: true })]);
        render(<Harness />);
        await ramu();
        expect(screen.queryByTestId('experiment-start-ramu')).toBeNull();
        cleanup();
        flag.on = false;
        fetchLabourPermissions.mockResolvedValue([OWNER, RAMU]);
        render(<Harness />);
        await ramu();
        expect(screen.queryByTestId('experiment-start-ramu')).toBeNull();
        expect(screen.queryByTestId('experiment-start-always-me')).toBeNull();
    });
});
