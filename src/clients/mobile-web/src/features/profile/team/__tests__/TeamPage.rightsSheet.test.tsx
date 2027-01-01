// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (founder fault F6 option B; sketch "R18 Fix Sketches" part 1; family member seat, founder 2 Jan 2027) - on माझी टीम a
 * let-in person's card says his plots and what he may do in short lines, with ONE full-width "अधिकार ठरवा" that opens three steps: 1 / ३ the plots
 * (a group chip, or plot by plot), 2 / ३ the ticks (each group with its सगळं tick, half-filled when partly ticked; a right his role can never hold
 * is not drawn), 3 / ३ one summary with बदला back to the ticks and "ठेवा", which sends everything in ONE call; the card then shows the server's
 * answer. A कुटुंबातील सदस्य reads so, with the owner-like line; the 7/12 owner's own card reads मालक · ७/१२ वर नाव. A family member's own phone
 * shows no decision about anyone.
 */
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { LabourPermission } from '../../data/labourPermissionsClient';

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
const PLOTS = [
    { id: 'p1', name: 'थॉम्पसन १', crop: { id: 'c-g', name: 'द्राक्ष', iconName: 'Grape' } },
    { id: 'p2', name: 'सोनाका', crop: { id: 'c-g', name: 'द्राक्ष', iconName: 'Grape' } },
    { id: 'p4', name: 'भगवा १', crop: { id: 'c-p', name: 'डाळिंब', iconName: 'Cherry' } },
];
vi.mock('../useFarmPlots', async (importActual) => ({
    ...(await importActual<typeof import('../useFarmPlots')>()),
    useFarmPlots: (farmId: string | null) => (farmId ? PLOTS : []),
}));

import { TeamPage } from '../TeamPage';
import { useLabourPermissions } from '../../hooks/useLabourPermissions';

const FARM = 'farm-1';
const row = (over: Partial<LabourPermission>): LabourPermission => ({
    userId: 'u', role: 'Worker', status: 'Active', canManageLabourRecords: false, hasExplicitGrant: false,
    source: 'NotGranted', isGrantEditable: true, labourGrantExpiresAtUtc: null, permissions: [], plotScope: 'AllPlots', ...over,
});
const OWNER = row({ userId: 'me', role: 'PrimaryOwner', displayName: 'पुरुषोत्तम', isRegistrant: true, canManageLabourRecords: true, isGrantEditable: false, source: 'OwnerTier' });
const SHANKAR = row({
    userId: 'shankar', role: 'Mukadam', displayName: 'शंकर', phoneLast4: '4321', canEditAuthorities: true, plotScope: 'AllPlots', effectivePlotScope: 'AllPlots',
    authorities: [{ name: 'TakeAttendance', expiresAtUtc: null }], authoritiesNotInForce: [], workKinds: ['irrigation', 'labour'],
    seatRights: { seeSchedule: true, seeExperiments: true, recordObservations: true, notHoldable: [], ownerTier: false },
});
const SANTOSH = row({
    userId: 'santosh', role: 'Worker', displayName: 'संतोष', canEditAuthorities: true, plotScope: 'OwnWork', effectivePlotScope: 'OwnWork',
    authorities: [], authoritiesNotInForce: ['SeeMoney', 'SeeWages', 'SeeCompare', 'ManageReminders', 'ReviewMoney', 'EditFarmSetup'],
    seatRights: { seeSchedule: false, seeExperiments: false, recordObservations: false, notHoldable: ['SeeSchedule'], ownerTier: false },
});
const SUNIL = row({
    userId: 'sunil', role: 'SecondaryOwner', label: 'Family', displayName: 'सुनील', canEditAuthorities: true, plotScope: 'AllPlots',
    authorities: [{ name: 'PlanWork', expiresAtUtc: null }], authoritiesNotInForce: [],
    seatRights: { seeSchedule: true, seeExperiments: true, recordObservations: true, notHoldable: [], ownerTier: true },
});

const Harness: React.FC<{ role?: string; userId?: string }> = ({ role = 'PrimaryOwner', userId = 'me' }) => {
    const roster = useLabourPermissions(role === 'PrimaryOwner' ? FARM : null);
    return <TeamPage farmId={FARM} farmCode="K7M2QP" callerRole={role} callerUserId={userId} roster={roster} onShowQr={vi.fn()}
        operators={[{ id: 'shankar', name: 'शंकर', role: 'Mukadam' } as never, { id: 'me', name: 'पुरुषोत्तम', role: 'PrimaryOwner' } as never]} />;
};

beforeEach(() => {
    fetchLabourPermissions.mockReset();
    put.mockReset();
    fetchLabourPermissions.mockResolvedValue([OWNER, SHANKAR, SANTOSH, SUNIL]);
});
afterEach(cleanup);

describe('F6 B - the person card', () => {
    it('says his plots and his rights in short lines, with one full-width "अधिकार ठरवा"; the old switches are not on it', async () => {
        render(<Harness />);
        const card = await screen.findByTestId('team-person-shankar');
        expect(within(card).getByTestId('team-person-rights-plots-shankar').textContent).toBe('सर्व प्लॉट');
        expect(within(card).getByTestId('team-person-rights-line-shankar').textContent).toBe('नोंद: पाणी, मजूर · बघणे: शेड्यूल · हजेरी घेणे · प्रयोग: निरीक्षण');
        expect(within(card).getByTestId('team-rights-open-shankar').textContent).toBe('अधिकार ठरवा');
        expect(within(card).queryByTestId('work-kinds-row-shankar')).toBeNull();
        expect(within(card).queryByTestId('experiment-start-shankar')).toBeNull();
        expect(within(card).queryByTestId('team-change-shankar')).toBeNull();
    });

    it('a कुटुंबातील सदस्य reads so, with the owner-like line; the 7/12 owner reads मालक · ७/१२ वर नाव', async () => {
        render(<Harness />);
        const family = await screen.findByTestId('team-person-sunil');
        expect(family.textContent).toContain('कुटुंबातील सदस्य');
        expect(within(family).getByTestId('team-person-family-line').textContent).toBe('मालकासारखे सगळे अधिकार. लोक जोडणे, काढणे फक्त मालक करतात.');
        const owner = screen.getByTestId('team-person-me');
        expect(owner.textContent).toContain('मालक');
        expect(within(owner).getByTestId('team-person-registrant').textContent).toBe('७/१२ वर नाव');
    });

    it('a family member\'s own phone shows the people to look at only: no card, no ticks, no invite, no pause or remove', async () => {
        render(<Harness role="SecondaryOwner" userId="sunil" />);
        await screen.findByTestId('team-view-only');
        expect(screen.queryByTestId('team-people')).toBeNull();
        expect(screen.queryByTestId('team-invite-person')).toBeNull();
        expect(screen.queryByText('अधिकार ठरवा')).toBeNull();
        expect(fetchLabourPermissions).not.toHaveBeenCalled();
    });
});

describe('F6 B - the three steps', () => {
    it('plots, then ticks, then the summary; ठेवा sends everything in ONE call and the card shows the server answer', async () => {
        put.mockResolvedValue({ data: { ...SHANKAR, plotScope: 'ChosenPlots', effectivePlotScope: 'ChosenPlots', plotIds: ['p1', 'p2'], workKinds: ['irrigation', 'labour', 'machinery'] } });
        render(<Harness />);
        fireEvent.click(await screen.findByTestId('team-rights-open-shankar'));

        // step 1
        const sheet = screen.getByTestId('rights-sheet-shankar');
        expect(within(sheet).getByTestId('rights-step-line').textContent).toBe('पायरी १ / ३ · प्लॉट');
        expect(within(sheet).getByRole('heading', { level: 1 }).textContent).toBe('शंकरचे अधिकार');
        expect(sheet.textContent).toContain('कोणत्या प्लॉटसाठी ठरवायचं?');
        expect(sheet.textContent).toContain('एक गट निवडा, किंवा प्लॉट एक एक करून खूण करा.');
        expect(within(sheet).getByTestId('rights-chip-all').textContent).toBe('सगळे प्लॉट३');
        fireEvent.click(within(sheet).getByTestId('rights-chip-crop-c-g'));
        expect(within(sheet).getByTestId('rights-chip-crop-c-g').textContent).toBe('सगळी द्राक्षं२');
        expect(within(sheet).getByTestId('rights-plot-p4').getAttribute('aria-checked')).toBe('false');
        expect(within(sheet).getByTestId('rights-crop-all-c-g').getAttribute('aria-checked')).toBe('true');
        fireEvent.click(within(sheet).getByTestId('rights-plot-p2'));
        expect(within(sheet).getByTestId('rights-crop-all-c-g').getAttribute('aria-checked')).toBe('mixed');
        fireEvent.click(within(sheet).getByTestId('rights-plot-p2'));
        fireEvent.click(within(sheet).getByTestId('rights-next'));

        // step 2
        expect(within(sheet).getByTestId('rights-step-line').textContent).toBe('पायरी २ / ३ · थॉम्पसन १, सोनाका');
        expect(sheet.textContent).toContain('या प्लॉटवर शंकर काय करू शकतो?');
        expect(within(sheet).getByTestId('rights-group-all-record').getAttribute('aria-checked')).toBe('mixed');
        expect(sheet.textContent).toContain('आजची आणि पुढची कामं');
        expect(sheet.textContent).toContain('नवीन प्रयोग फक्त तुम्ही सुरू करता');
        fireEvent.click(within(sheet).getByTestId('rights-item-kind:machinery'));
        fireEvent.click(within(sheet).getByTestId('rights-item-auth:ReviewMoney'));
        expect(within(sheet).getByTestId('rights-item-auth:SeeMoney').getAttribute('aria-checked')).toBe('true');
        fireEvent.click(within(sheet).getByTestId('rights-item-auth:SeeMoney'));
        expect(within(sheet).getByTestId('rights-item-auth:ReviewMoney').getAttribute('aria-checked')).toBe('false');
        fireEvent.click(within(sheet).getByTestId('rights-next'));

        // step 3
        expect(within(sheet).getByTestId('rights-step-line').textContent).toBe('पायरी ३ / ३ · तपासा');
        expect(sheet.textContent).toContain('शंकर असं करू शकेल:');
        expect(within(sheet).getByTestId('rights-summary').textContent).toContain('नोंद: पाणी, मजूर, यंत्र');
        expect(sheet.textContent).toContain('बदल फक्त नवीन नोंदींना लागू. आधीच्या नोंदी जशा आहेत तशाच राहतात.');
        expect(sheet.textContent).not.toContain('दुसऱ्या प्लॉटसाठी');
        fireEvent.click(within(sheet).getByTestId('rights-edit'));
        expect(within(sheet).getByTestId('rights-step-line').textContent).toContain('पायरी २ / ३');
        fireEvent.click(within(sheet).getByTestId('rights-next'));
        expect(within(sheet).getByTestId('rights-save').textContent).toBe('ठेवा');
        fireEvent.click(within(sheet).getByTestId('rights-save'));

        await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
        expect(put.mock.calls[0][0]).toBe('/shramsafal/farms/farm-1/memberships/shankar/rights');
        expect(put.mock.calls[0][1]).toEqual({ plotScope: 'ChosenPlots', plotIds: ['p1', 'p2'], workKinds: ['irrigation', 'labour', 'machinery'] });
        await waitFor(() => expect(screen.queryByTestId('rights-sheet-shankar')).toBeNull());
        const card = screen.getByTestId('team-person-shankar');
        expect(within(card).getByTestId('team-person-rights-plots-shankar').textContent).toBe('द्राक्ष: थॉम्पसन १, सोनाका');
        expect(within(card).getByTestId('team-person-rights-line-shankar').textContent).toContain('नोंद: पाणी, मजूर, यंत्र');
    });

    it('a कामगार is not shown the schedule, तुलना, money or wages', async () => {
        render(<Harness />);
        fireEvent.click(await screen.findByTestId('team-rights-open-santosh'));
        const sheet = screen.getByTestId('rights-sheet-santosh');
        fireEvent.click(within(sheet).getByTestId('rights-next'));
        for (const id of ['seat:SeeSchedule', 'auth:SeeCompare', 'auth:SeeMoney', 'auth:SeeWages', 'auth:ReviewMoney']) {
            expect(within(sheet).queryByTestId(`rights-item-${id}`)).toBeNull();
        }
        expect(within(sheet).getByTestId('rights-item-seat:RecordObservations')).toBeTruthy();
    });
});
