/**
 * spec: plr-d10-redesign-real-integration-2026-10-25 — lane MU-2. The phone's pure invitation rules: the D-26 starting
 * sets, the three questions as edits of ONE grant, the body sent (exactly the grant), the card's words (from the grant),
 * and the eight-digit code as people type, paste or scan it.
 */
import { describe, expect, it } from 'vitest';
import { INVITATION_COPY_FOR_TESTS } from '../invitationCopy';
import {
    cardLines,
    createBody,
    displayInvitationCode,
    normalizeInvitationCode,
    notInForce,
    presetGrant,
    readMobile,
    withAuthorities,
    withLabel,
    withMoney,
    withPlots,
} from '../invitationModel';
import { SWITCHABLE_AUTHORITIES } from '../../../core/session/farmAuthorities';

const names = (g: { authorities: { name: string }[] }) => g.authorities.map(a => a.name);

describe('the starting sets (D-26) — a label grants nothing, it only pre-fills', () => {
    it('सहमालक and कुटुंबातील सदस्य: every switch · मुकादम: attendance · कामगार: nothing, his own work', () => {
        // pilot lane PERM S5.4 (CTO ruling Q4): a new सहमालक starts with every switch on (was D-26's four).
        expect(names(presetGrant('CoOwner'))).toEqual([...SWITCHABLE_AUTHORITIES]);
        // r18-build-plan-2026-12-31 (founder 2 Jan 2027): a new कुटुंबातील सदस्य starts like a सहमालक (was D-26's attendance and confirm).
        expect(names(presetGrant('Family'))).toEqual([...SWITCHABLE_AUTHORITIES]);
        expect(presetGrant('Family').plotScope).toBe('AllPlots');
        expect(names(presetGrant('Mukadam'))).toEqual(['TakeAttendance']);
        expect(presetGrant('Worker')).toEqual({ label: 'Worker', plotScope: 'OwnWork', plotIds: [], authorities: [] });
        expect(presetGrant('Family').authorities.every(a => a.expiresAtUtc === null)).toBe(true);
    });

    it('a new label starts from its own set; the same label keeps the owner\'s edits', () => {
        const edited = withMoney(presetGrant('Family'), true);
        expect(withLabel(edited, 'Family')).toBe(edited);
        expect(names(withLabel(edited, 'Mukadam'))).toEqual(['TakeAttendance']);
    });
});

describe('the three questions edit one grant', () => {
    it('money: yes adds see money; no takes it with wages and review money', () => {
        const withAll = withAuthorities(presetGrant('Family'), [
            { name: 'TakeAttendance', expiresAtUtc: null },
            { name: 'SeeWages', expiresAtUtc: null },
            { name: 'ReviewMoney', expiresAtUtc: null },
        ]);
        expect(names(withAll)).toEqual(['TakeAttendance', 'SeeWages', 'ReviewMoney', 'SeeMoney']);
        expect(names(withMoney(withAll, false))).toEqual(['TakeAttendance']);
        expect(names(withMoney(presetGrant('Mukadam'), true))).toEqual(['TakeAttendance', 'SeeMoney']);
    });

    it('plots: chosen plots carry ids, every other scope none; setup and money say when they do nothing', () => {
        const chosen = withPlots(presetGrant('Mukadam'), 'ChosenPlots', ['p1', 'p3']);
        expect(chosen.plotIds).toEqual(['p1', 'p3']);
        expect(withPlots(chosen, 'AllPlots', ['p1']).plotIds).toEqual([]);
        expect(notInForce(chosen)).toEqual(['EditFarmSetup']); // lane REM-1b (founder B9): a chosen-plots मुकादम can hold आठवणींची मांडणी बदलणे
        expect(notInForce(presetGrant('Worker'))).toEqual(['EditFarmSetup', 'SeeMoney', 'SeeWages', 'ReviewMoney', 'SeeCompare', 'ManageReminders']); // lane REM-1 + lane CMP-D1: a कामगार seat never holds तुलना पाहणे
    });

    // Lane L8c-2: AssignWork and SeeAllTasks are enforced by the server since L8c-1 (like PlanWork since L8b-1), so they are kept
    // and travel; 'Invite' stays the unknown one that is never kept.
    it('an unknown authority is never kept (P5); AssignWork and SeeAllTasks are enforced and kept (L8c-2)', () => {
        expect(names(withAuthorities(presetGrant('Worker'), [{ name: 'Invite', expiresAtUtc: null }]))).toEqual([]);
        expect(names(withAuthorities(presetGrant('Worker'), [{ name: 'AssignWork', expiresAtUtc: null }, { name: 'SeeAllTasks', expiresAtUtc: null }, { name: 'Invite', expiresAtUtc: null }])))
            .toEqual(['AssignWork', 'SeeAllTasks']);
    });
});

describe('the body is exactly the grant shown', () => {
    it('label, plots, every authority with its end, and the optional person', () => {
        const chosen = withAuthorities(presetGrant('Family'), [{ name: 'TakeAttendance', expiresAtUtc: null }, { name: 'ConfirmRecords', expiresAtUtc: null }]);
        const grant = withPlots(withMoney(chosen, true), 'ChosenPlots', ['p1']);
        expect(createBody(grant, { name: ' रमेश ', mobile: '6000012345', fieldOperatorId: 'w1' })).toEqual({
            label: 'Family',
            name: 'रमेश',
            invitedPhone: '6000012345',
            fieldOperatorId: 'w1',
            plotScope: 'ChosenPlots',
            plotIds: ['p1'],
            authorities: [
                { name: 'TakeAttendance', expiresAtUtc: null },
                { name: 'ConfirmRecords', expiresAtUtc: null },
                { name: 'SeeMoney', expiresAtUtc: null },
            ],
        });
        expect(createBody(presetGrant('Worker'), { name: '', mobile: null })).toEqual({ label: 'Worker', plotScope: 'OwnWork', authorities: [] });
    });

    it('a mobile is ten digits (a +91, 0 or Marathi digits are read), blank is allowed, anything else is wrong', () => {
        expect(readMobile('+91 60000 12345')).toEqual({ ok: true, digits: '6000012345' });
        expect(readMobile('०६००००१२३४५')).toEqual({ ok: true, digits: '6000012345' });
        expect(readMobile('')).toEqual({ ok: true, digits: null });
        expect(readMobile('12345')).toEqual({ ok: false, digits: null });
    });
});

describe("the card's words come from the grant the server sent", () => {
    it('Marathi: the responsibility, the plot names, each authority, and no money', () => {
        const lines = cardLines(
            { label: 'Mukadam', plotScope: 'ChosenPlots', plotNames: ['प्लॉट 1', 'प्लॉट 3'], authorities: [{ name: 'TakeAttendance', expiresAtUtc: null }] },
            INVITATION_COPY_FOR_TESTS.mr, 'mr');
        expect(lines).toEqual({
            responsibility: 'जबाबदारी: मुकादम',
            plots: 'प्लॉट: प्लॉट 1, प्लॉट 3',
            authorities: ['हजेरी घेऊ शकतात', 'पैसे दिसत नाहीत'],
        });
    });

    it('an end is said; money given is said; English only in English', () => {
        const lines = cardLines(
            { label: 'Family', plotScope: 'AllPlots', plotNames: [], authorities: [
                { name: 'SeeMoney', expiresAtUtc: null },
                { name: 'ConfirmRecords', expiresAtUtc: '2026-11-20T12:00:00Z' },
            ] },
            INVITATION_COPY_FOR_TESTS.en, 'en');
        expect(lines.responsibility).toBe('Responsibility: Family member');
        expect(lines.plots).toBe('Plots: All plots');
        expect(lines.authorities[0]).toMatch(/^Can confirm records \(until .+\)$/);
        expect(lines.authorities[1]).toBe('Sees money');
    });

    // MU-2 re-review 2, N-1: PlanWork became enforced with lane L8b-1 (D-73); its card words must be there in both languages,
    // and the raw English authority name must never reach the card.
    it.each([
        ['mr', 'कामाचं नियोजन करू शकतात'],
        ['en', 'Can plan the work'],
    ] as const)('the planning permission has its own words (%s)', (language, word) => {
        const lines = cardLines(
            { label: 'Mukadam', plotScope: 'AllPlots', plotNames: [], authorities: [{ name: 'PlanWork', expiresAtUtc: null }] },
            INVITATION_COPY_FOR_TESTS[language], language);
        expect(lines.authorities).toContain(word);
        expect(lines.authorities.join(' ')).not.toContain('PlanWork');
    });
});

describe('the eight-digit code', () => {
    it.each([
        ['48217730', '48217730'],
        [' 4821-7730 ', '48217730'],
        ['४८२१ ७७३०', '48217730'],
        ['https://shramsafal.in/i/4821-7730', '48217730'],
        ['K7M2QP', null],
        ['482177', null],
        ['', null],
    ])('%s → %s', (typed, expected) => {
        expect(normalizeInvitationCode(typed)).toBe(expected);
    });

    it('is shown in two halves', () => {
        expect(displayInvitationCode('48217730')).toBe('4821-7730');
    });
});
