// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - repair R3, lane S1 (V3-D, 27 Nov 2026), changed by the founder's
 * 7 Dec 2026 pick (look "D" of the top area) and by his farm switch "E" (R17 lane L1, spec r14-test-build-review-repair-plan-2026-12-14,
 * 17 Dec 2026):
 *  - the nameboard shows the farm name; under it ONE quiet line: the role word in the farm's colour, underlined, and the plots;
 *    with two or more farms the line (or the board) opens a full screen of his farms grouped by his role (one farm: not a button);
 *  - the "तुम्ही इथे" card under the three big buttons is gone, as is the "‹N› शेती" pill and R16's "शेत बदला" pill;
 *  - a 4 px strip in the farm's colour along the header's bottom edge stays;
 *  - after a switch, a round seal in the new farm's colour: "तुम्ही इथे", the role, the farm; 2.4 s when the role changed, 1.6 s
 *    when it did not (it replaces the 1.8 s "आता: ‹शेत›" note); then the focus is back on the role line.
 * Farm colours (`farmColour.ts`): farm-1 slate, farm-2 brown, farm-3 indigo; farm-9 also hashes to slate, so beside farm-1 it moves
 * on to green. jsdom writes inline colours as rgb().
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { t as translate, type Language } from '../../../../i18n/translations';
import type { SyncQueueStatus } from '../../../sync/hooks/useSyncQueueStatus';

const h = vi.hoisted(() => ({ lang: 'mr' as 'mr' | 'en' }));
const queue: SyncQueueStatus = {
    pendingCount: 0, failedCount: 0, stuckMutations: [], syncedCount: 0, pendingUploads: 0, failedUploads: 0,
    pendingAiJobs: 0, isOnline: true, lastSyncAt: null, hasLoaded: true,
};

vi.mock('../../../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: h.lang as Language, setLanguage: () => { }, t: (key: string) => translate(key, h.lang) }),
    useOptionalLanguage: () => ({ language: h.lang as Language, setLanguage: () => { }, t: (key: string) => translate(key, h.lang) }),
}));
vi.mock('../../../../shared/components/ui/PageToggle', () => ({ default: () => <div data-testid="page-toggle" /> }));
vi.mock('../../../sync', () => ({
    useSyncQueueStatus: () => queue,
    useUnqueueableLogCount: () => 0,
    SyncStatusDrawer: () => null,
}));

import AppHeader from '../AppHeader';
import { FarmContext } from '../../../../core/session/FarmContext';
import type { MeContext, MeFarm } from '../../../../core/session/MeContextService';
import type { MyFarmDto } from '../../../onboarding/qr/inviteApi';
import { forgetSwitchMoment } from '../farmSwitchMoment';

const SLATE = { ink: 'rgb(71, 85, 105)', tint: 'rgb(241, 245, 249)' };
const BROWN = { ink: 'rgb(180, 83, 9)', tint: 'rgb(255, 247, 237)' };
const GREEN = { ink: 'rgb(4, 120, 87)', tint: 'rgb(236, 253, 245)' };
const DEVANAGARI = /[ऀ-ॿ]/;

const dto = (farmId: string, name: string, role = 'PrimaryOwner'): MyFarmDto => ({ farmId, name, role, farmCode: null, subscription: null });
const ARVE = dto('farm-1', 'Arve Farm');
const BHOSALE = dto('farm-2', 'Bhosale Vasti', 'Mukadam');
const KADAM = dto('farm-3', 'Kadam Mala', 'Worker');
const TANALI = dto('farm-4', 'Tanali Farm');

const seat = (over: Partial<MeFarm> & { farmId: string }): MeFarm => ({
    name: 'Farm', farmCode: 'K7M2QP', ownerAccountId: 'acc', role: 'PrimaryOwner', status: 'Active', joinedVia: 'QrScan',
    plan: 'Free', planValidUntilUtc: null,
    capabilities: { canInvite: false, canVerify: false, canAddCost: true, canSeeBilling: false },
    permissions: [], authorities: [], plotScope: 'AllPlots', plotNames: [],
    ...over,
});
const SEATS: Record<string, MeFarm> = {
    'farm-1': seat({ farmId: 'farm-1', name: 'Arve Farm', role: 'PrimaryOwner', plotScope: 'AllPlots' }),
    'farm-2': seat({ farmId: 'farm-2', name: 'Bhosale Vasti', role: 'Mukadam', label: 'Mukadam', plotScope: 'ChosenPlots', plotNames: ['प्लॉट 1', 'प्लॉट 3'] }),
    'farm-3': seat({ farmId: 'farm-3', name: 'Kadam Mala', role: 'Worker', plotScope: 'OwnWork' }),
    'farm-4': seat({ farmId: 'farm-4', name: 'Tanali Farm', role: 'PrimaryOwner', plotScope: 'AllPlots' }),
};
const meOf = (farmIds: string[]): MeContext => ({
    me: { userId: 'u', displayName: 'रामराव', phoneMasked: '******1234', phoneVerifiedAtUtc: null, preferredLanguage: 'mr', authMode: 'Otp' },
    farms: farmIds.map(id => SEATS[id] ?? seat({ farmId: id, name: id })),
    share: { referralCode: null, referralsTotal: 0, referralsQualified: 0, benefitsEarned: 0 },
    alerts: [], serverTimeUtc: new Date().toISOString(),
});

/** The header as the app draws it: the farm list from /farms/mine, the open farm, and /me/context through FarmContext. */
function Harness({ farms, start, withContext = true, onSwitch, route = 'main', navCardsOnlyOnMain = false }: {
    farms: MyFarmDto[]; start: string; withContext?: boolean; onSwitch?: (id: string) => void;
    route?: React.ComponentProps<typeof AppHeader>['currentRoute']; navCardsOnlyOnMain?: boolean;
}) {
    const [current, setCurrent] = React.useState(start);
    const header = (
        <AppHeader
            currentRoute={route}
            currentView="log"
            navCardsOnlyOnMain={navCardsOnlyOnMain}
            onNavigate={vi.fn()}
            onViewChange={vi.fn()}
            farmContext={{
                farms,
                currentFarmId: current,
                onSwitchFarm: (id) => { onSwitch?.(id); setCurrent(id); },
                onCreateFarm: vi.fn(),
                onJoinViaQr: vi.fn(),
            }}
        />
    );
    if (!withContext) return header;
    const meContext = meOf(farms.map(f => f.farmId));
    const value = {
        meContext, isLoading: false, currentFarmId: current,
        currentFarm: meContext.farms.find(f => f.farmId === current) ?? null,
        farms: meContext.farms, switchFarm: vi.fn(), refresh: vi.fn(async () => undefined), loadFailed: false,
    };
    return <FarmContext.Provider value={value}>{header}</FarmContext.Provider>;
}

const draw = async (props: React.ComponentProps<typeof Harness>) => {
    await act(async () => { render(<Harness {...props} />); });
};

beforeEach(() => { h.lang = 'mr'; });
afterEach(() => { cleanup(); vi.useRealTimers(); localStorage.clear(); });

afterEach(() => { forgetSwitchMoment(); });

const board = () => screen.getByTestId('farm-nameboard');
const roleLine = () => screen.getByTestId('farm-role-line');
const roleWord = () => screen.getByTestId('farm-role-line-word');
const scope = () => screen.queryByTestId('farm-role-line-scope');

describe('look E: the board as today, one quiet line under it says who he is on this farm', () => {
    it('one farm (an owner): the name on the board; under it "मालक" and "सर्व प्लॉट"; nothing to tap, no card below', async () => {
        await draw({ farms: [ARVE], start: 'farm-1' });
        expect(within(board()).getByTestId('farm-nameboard-name')).toHaveTextContent('Arve Farm');
        expect(board()).not.toContainElement(roleLine());
        expect(roleWord().textContent).toBe('मालक');
        expect(scope()).toHaveTextContent('सर्व प्लॉट');
        expect(board().tagName).toBe('DIV');
        expect(roleLine().tagName).toBe('DIV');
        expect(screen.queryByTestId('farm-nameboard-switch')).toBeNull();
        expect(screen.queryByTestId('farm-nameboard-line')).toBeNull();
        expect(screen.queryByText('शेत बदला')).toBeNull();
        expect(screen.queryByTestId('farm-here-card')).toBeNull();
        expect(screen.queryByText('तुम्ही इथे')).toBeNull();
        expect(screen.queryByText(/Managed by/)).toBeNull();
    });

    it('the plots per seat, in Marathi digits: "मुकादम" "२ प्लॉट", "कामगार" "स्वतःचं काम"', async () => {
        await draw({ farms: [ARVE, BHOSALE, KADAM], start: 'farm-2' });
        expect(roleWord()).toHaveTextContent('मुकादम');
        expect(scope()).toHaveTextContent('२ प्लॉट');
        cleanup();
        await draw({ farms: [ARVE, BHOSALE, KADAM], start: 'farm-3' });
        expect(roleWord()).toHaveTextContent('कामगार');
        expect(scope()).toHaveTextContent('स्वतःचं काम');
    });

    it('the role word is in the farm\'s colour, underlined in it', async () => {
        await draw({ farms: [ARVE, BHOSALE, KADAM], start: 'farm-2' });
        expect(roleWord().style.color).toBe(BROWN.ink);
        expect(screen.getByTestId('farm-role-line-underline').style.background).toBe(BROWN.ink);
    });

    it('two or more farms: the line is a button; it opens the farms, grouped by his role; the board opens them too', async () => {
        await draw({ farms: [ARVE, BHOSALE, KADAM], start: 'farm-2' });
        expect(roleLine().tagName).toBe('BUTTON');
        expect(board().tagName).toBe('BUTTON');
        expect(board()).toHaveAccessibleName(/Bhosale Vasti.*मुकादम/);
        expect(screen.queryByTestId('farm-switcher-sheet')).toBeNull();
        fireEvent.click(roleLine());
        expect(screen.getByTestId('farm-switcher-sheet')).toBeInTheDocument();
        expect(screen.getAllByTestId('farm-switcher-group-heading').map(h => h.textContent)).toEqual([
            'मालक म्हणून', 'मुकादम म्हणून', 'कामगार म्हणून',
        ]);
        const open = screen.getByTestId('farm-switcher-row-farm-2');
        expect(within(open).getByTestId('farm-switcher-row-current')).toHaveTextContent('सध्या इथे');
        expect(within(open).getByTestId('farm-switcher-row-current').style.background).toBe(BROWN.ink);
        fireEvent.click(screen.getByTestId('farm-switcher-close'));
        expect(screen.queryByTestId('farm-switcher-sheet')).toBeNull();
        fireEvent.click(board());
        expect(screen.getByTestId('farm-switcher-sheet')).toBeInTheDocument();
    });

    it('a 4 px strip in the farm\'s colour runs along the header\'s bottom edge', async () => {
        await draw({ farms: [ARVE, BHOSALE], start: 'farm-1' });
        const edge = screen.getByTestId('farm-colour-edge');
        expect(edge.closest('header')).not.toBeNull();
        expect(edge.style.background).toBe(SLATE.ink);
        expect(edge.className).toContain('h-1');
        expect(edge.className).toContain('bottom-0');
        expect(edge).toHaveAttribute('aria-hidden', 'true');
    });

    it('two of his farms on one colour: the later id moves on (farm-9 beside farm-1 is green, not slate)', async () => {
        await draw({ farms: [ARVE, dto('farm-9', 'Nava Mala')], start: 'farm-9' });
        expect(screen.getByTestId('farm-colour-edge').style.background).toBe(GREEN.ink);
    });

    it('before /me/context answers: the role word from the farm list only, never a plots line it cannot know', async () => {
        await draw({ farms: [ARVE, KADAM], start: 'farm-3', withContext: false });
        expect(roleWord().textContent).toBe('कामगार');
        expect(scope()).toBeNull();
    });

    it('on a place without the three buttons (खरेदी) the line still says where he is', async () => {
        await draw({ farms: [ARVE, BHOSALE], start: 'farm-1', route: 'procurement', navCardsOnlyOnMain: true });
        expect(screen.queryByTestId('oversight-nav-cards')).toBeNull();
        expect(roleWord()).toHaveTextContent('मालक');
    });

    it('Marathi words in the Devanagari font', async () => {
        await draw({ farms: [ARVE, BHOSALE], start: 'farm-1' });
        expect(roleLine().style.fontFamily).toContain('Noto Sans Devanagari');
    });
});

describe('after a switch: the seal', () => {
    it('to a farm where his role differs: a round seal in the new colour, "तुम्ही इथे" "मुकादम" "Bhosale Vasti", for 2.4 s', async () => {
        vi.useFakeTimers();
        const onSwitch = vi.fn();
        await draw({ farms: [ARVE, BHOSALE, KADAM], start: 'farm-1', onSwitch });
        fireEvent.click(roleLine());
        fireEvent.click(screen.getByTestId('farm-switcher-row-farm-2'));
        expect(onSwitch).toHaveBeenCalledWith('farm-2');
        expect(screen.queryByTestId('farm-switcher-sheet')).toBeNull();

        const seal = screen.getByTestId('farm-switch-seal');
        expect(seal).toHaveAttribute('role', 'status');
        expect(seal).toHaveTextContent('तुम्ही इथे');
        expect(screen.getByTestId('farm-switch-seal-role')).toHaveTextContent('मुकादम');
        expect(screen.getByTestId('farm-switch-seal-farm')).toHaveTextContent('Bhosale Vasti');
        expect(screen.getByTestId('farm-switch-seal-disc').style.background).toBe(BROWN.ink);
        // the old note is gone
        expect(screen.queryByTestId('farm-switch-note')).toBeNull();
        expect(screen.queryByText(/आता:/)).toBeNull();
        // drawn outside the header: a fixed layer inside the blurred sticky header would be trapped in it
        expect(seal.closest('header')).toBeNull();
        // the edge and the role line take the new farm's colour and role at once
        expect(screen.getByTestId('farm-colour-edge').style.background).toBe(BROWN.ink);
        expect(roleWord()).toHaveTextContent('मुकादम');
        expect(roleWord().style.color).toBe(BROWN.ink);

        await act(async () => { vi.advanceTimersByTime(2300); });
        expect(screen.getByTestId('farm-switch-seal')).toBeInTheDocument();
        await act(async () => { vi.advanceTimersByTime(100); });
        expect(screen.queryByTestId('farm-switch-seal')).toBeNull();
        // then the focus is back on the role line
        expect(document.activeElement).toBe(roleLine());
    });

    it('to another farm of his own (the same role): the seal for 1.6 s', async () => {
        vi.useFakeTimers();
        await draw({ farms: [ARVE, TANALI], start: 'farm-1' });
        fireEvent.click(roleLine());
        fireEvent.click(screen.getByTestId('farm-switcher-row-farm-4'));
        expect(screen.getByTestId('farm-switch-seal-role')).toHaveTextContent('मालक');
        expect(screen.getByTestId('farm-switch-seal-farm')).toHaveTextContent('Tanali Farm');
        await act(async () => { vi.advanceTimersByTime(1500); });
        expect(screen.getByTestId('farm-switch-seal')).toBeInTheDocument();
        await act(async () => { vi.advanceTimersByTime(100); });
        expect(screen.queryByTestId('farm-switch-seal')).toBeNull();
        expect(document.activeElement).toBe(roleLine());
    });

    it('a tap puts the seal away sooner', async () => {
        vi.useFakeTimers();
        await draw({ farms: [ARVE, BHOSALE], start: 'farm-1' });
        fireEvent.click(roleLine());
        fireEvent.click(screen.getByTestId('farm-switcher-row-farm-2'));
        fireEvent.click(screen.getByTestId('farm-switch-seal'));
        expect(screen.queryByTestId('farm-switch-seal')).toBeNull();
        expect(document.activeElement).toBe(roleLine());
    });

    it('a tap on the farm already open is not a switch: no seal', async () => {
        await draw({ farms: [ARVE, BHOSALE], start: 'farm-1' });
        fireEvent.click(board());
        fireEvent.click(screen.getByTestId('farm-switcher-row-farm-1'));
        expect(screen.queryByTestId('farm-switch-seal')).toBeNull();
    });
});

// R14 B8 (founder round 1, answer 10 = A): the header passes `ownsAFarm` to the sheet. The sheet's own cases are in
// FarmContextSwitcher.hideCreate.r14.test.tsx.
describe('"शेती तयार करा" in the farms screen the line opens', () => {
    it('an owner (farm-1 is his) sees no create button; the join button stays', async () => {
        await draw({ farms: [ARVE, BHOSALE], start: 'farm-2' });
        fireEvent.click(roleLine());
        expect(screen.queryByTestId('farm-switcher-create')).toBeNull();
        expect(screen.queryByText('शेती तयार करा')).toBeNull();
        expect(screen.getByTestId('farm-switcher-join')).toBeInTheDocument();
    });

    it('a मुकादम and कामगार with no farm of his own still sees it', async () => {
        await draw({ farms: [BHOSALE, KADAM], start: 'farm-2' });
        fireEvent.click(roleLine());
        expect(screen.getByTestId('farm-switcher-create')).toHaveTextContent('शेती तयार करा');
    });
});

describe('English mode', () => {
    it('"Owner" "All plots", "As Owner", "Current", "You are here"; no Devanagari but the names', async () => {
        h.lang = 'en';
        await draw({ farms: [ARVE, BHOSALE, KADAM], start: 'farm-1' });
        expect(roleWord()).toHaveTextContent('Owner');
        expect(scope()).toHaveTextContent('All plots');
        expect(board().textContent).not.toMatch(DEVANAGARI);
        expect(roleLine().textContent).not.toMatch(DEVANAGARI);
        expect(roleLine().style.fontFamily).toContain('DM Sans');

        fireEvent.click(roleLine());
        expect(screen.getByTestId('farm-switcher-row-current')).toHaveTextContent('Current');
        expect(screen.getAllByTestId('farm-switcher-group-heading')[0]).toHaveTextContent('As Owner');
        fireEvent.click(screen.getByTestId('farm-switcher-row-farm-3'));
        const seal = screen.getByTestId('farm-switch-seal');
        expect(seal).toHaveTextContent('You are here');
        expect(screen.getByTestId('farm-switch-seal-role')).toHaveTextContent('Worker');
        expect(screen.getByTestId('farm-switch-seal-farm')).toHaveTextContent('Kadam Mala');
        expect(seal.textContent).not.toMatch(DEVANAGARI);
    });
});
