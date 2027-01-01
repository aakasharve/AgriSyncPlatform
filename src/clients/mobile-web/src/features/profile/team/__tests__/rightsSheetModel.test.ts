/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (founder fault F6 option B, sketch "R18 Fix Sketches" part 1) - the rules under the three-step ticks page:
 * which rights a seat is shown (a right his role can never hold is not drawn), the group "सगळं" tick and its half-filled state, the needs
 * (ticking a right ticks what it needs; unticking a need unticks what needs it), step 1's plot choice, and the ONE save's body (a part that did not
 * change is left out, so the server leaves it as it is).
 */
import { describe, expect, it } from 'vitest';
import type { LabourPermission } from '../../data/labourPermissionsClient';
import {
    cardRightsLine, groupState, hiddenRights, initialPlotPick, initialTicks, plotChoiceOf, rightsBody, summaryLines, toggleGroup, toggleRight,
    visibleItems,
} from '../rightsSheetModel';
import type { FarmPlot } from '../useFarmPlots';

const row = (over: Partial<LabourPermission>): LabourPermission => ({
    userId: 'u', role: 'Mukadam', status: 'Active', canManageLabourRecords: false, hasExplicitGrant: false, source: 'NotGranted',
    isGrantEditable: true, labourGrantExpiresAtUtc: null, permissions: [], plotScope: 'AllPlots', authorities: [], authoritiesNotInForce: [],
    seatRights: { seeSchedule: true, seeExperiments: true, recordObservations: true, notHoldable: [], ownerTier: false }, ...over,
});
const GRAPE = { id: 'c-g', name: 'द्राक्ष', iconName: 'Grape' };
const POME = { id: 'c-p', name: 'डाळिंब', iconName: 'Cherry' };
const PLOTS: FarmPlot[] = [
    { id: 'p1', name: 'थॉम्पसन १', crop: GRAPE }, { id: 'p2', name: 'सोनाका', crop: GRAPE }, { id: 'p3', name: 'थॉम्पसन २', crop: GRAPE },
    { id: 'p4', name: 'भगवा १', crop: POME }, { id: 'p5', name: 'भगवा २', crop: POME },
];

describe('F6 B - which rights the ticks page shows', () => {
    it('a मुकादम on every plot is shown every right of the five groups', () => {
        const hidden = hiddenRights(row({}), 'AllPlots');
        expect(visibleItems('record', hidden)).toEqual(['kind:cropActivities', 'kind:irrigation', 'kind:inputs', 'kind:labour', 'kind:machinery', 'kind:activityExpenses']);
        expect(visibleItems('see', hidden)).toEqual(['seat:SeeSchedule', 'auth:SeeAllTasks', 'auth:SeeCompare', 'auth:SeeMoney', 'auth:SeeWages']);
        expect(visibleItems('change', hidden)).toEqual(['auth:PlanWork', 'auth:AssignWork', 'auth:ConfirmRecords', 'auth:ReviewMoney']);
        expect(visibleItems('attendance', hidden)).toEqual(['auth:TakeAttendance']);
        expect(visibleItems('experiments', hidden)).toEqual(['seat:SeeExperiments', 'seat:RecordObservations']);
    });

    it('a कामगार is never shown what his role can never hold: the schedule, तुलना, money and wages (and checking money, which needs money)', () => {
        const hidden = hiddenRights(row({ role: 'Worker', plotScope: 'OwnWork', seatRights: { seeSchedule: false, seeExperiments: false, recordObservations: false, notHoldable: ['SeeSchedule'], ownerTier: false } }), 'OwnWork');
        expect(visibleItems('see', hidden)).toEqual(['auth:SeeAllTasks']);
        expect(visibleItems('change', hidden)).toEqual(['auth:PlanWork', 'auth:AssignWork', 'auth:ConfirmRecords']);
        expect(visibleItems('experiments', hidden)).toEqual(['seat:SeeExperiments', 'seat:RecordObservations']);
    });

    it('an owner-tier seat (सहमालक / कुटुंबातील सदस्य) holds the seat rights by role: they are not drawn and never sent', () => {
        const coOwner = row({ role: 'SecondaryOwner', seatRights: { seeSchedule: true, seeExperiments: true, recordObservations: true, notHoldable: [], ownerTier: true } });
        const hidden = hiddenRights(coOwner, 'AllPlots');
        expect(visibleItems('experiments', hidden)).toEqual([]);
        expect(visibleItems('see', hidden)).not.toContain('seat:SeeSchedule');
        const ticks = toggleRight(initialTicks(coOwner), 'auth:PlanWork', hidden);
        expect(rightsBody(coOwner, null, ticks, hidden)).toEqual({ authorities: [{ name: 'PlanWork', expiresAtUtc: null }] });
    });
});

describe('F6 B - ticks, the group tick and the needs', () => {
    it('the group tick reads all / some / none, and ticks or clears the whole group', () => {
        const r = row({ workKinds: ['irrigation', 'labour'] });
        const hidden = hiddenRights(r, 'AllPlots');
        let ticks = initialTicks(r);
        expect(groupState(ticks, 'record', hidden)).toBe('some');
        ticks = toggleGroup(ticks, 'record', hidden);
        expect(groupState(ticks, 'record', hidden)).toBe('all');
        ticks = toggleGroup(ticks, 'record', hidden);
        expect(groupState(ticks, 'record', hidden)).toBe('none');
    });

    it('ticking a right ticks what it needs; unticking the need unticks what needs it, in any group', () => {
        const r = row({});
        const hidden = hiddenRights(r, 'AllPlots');
        let ticks = toggleRight(new Set(), 'auth:ReviewMoney', hidden);
        expect([...ticks].sort()).toEqual(['auth:ReviewMoney', 'auth:SeeMoney']);
        ticks = toggleRight(ticks, 'auth:SeeWages', hidden);
        ticks = toggleRight(ticks, 'auth:SeeMoney', hidden);
        expect([...ticks]).toEqual([]);
        ticks = toggleRight(ticks, 'seat:RecordObservations', hidden);
        expect([...ticks].sort()).toEqual(['seat:RecordObservations', 'seat:SeeExperiments']);
        ticks = toggleGroup(ticks, 'experiments', hidden);
        expect([...ticks]).toEqual([]);
        // the बदलणे group's सगळं brings the money it needs from बघणे
        ticks = toggleGroup(ticks, 'change', hidden);
        expect(ticks.has('auth:SeeMoney')).toBe(true);
    });
});

describe('F6 B - step 1, the plots', () => {
    it('every plot ticked is "every plot"; some are the chosen plots; none cannot go on; untouched is left out', () => {
        const r = row({});
        expect([...initialPlotPick(r, PLOTS)]).toEqual(['p1', 'p2', 'p3', 'p4', 'p5']);
        expect(plotChoiceOf(r, PLOTS, new Set(['p1', 'p2', 'p3', 'p4', 'p5']))).toEqual({ valid: true, choice: null });
        expect(plotChoiceOf(r, PLOTS, new Set(['p1', 'p2']))).toEqual({ valid: true, choice: { plotScope: 'ChosenPlots', plotIds: ['p1', 'p2'] } });
        expect(plotChoiceOf(r, PLOTS, new Set())).toEqual({ valid: false, choice: null });
        const chosen = row({ plotScope: 'ChosenPlots', plotIds: ['p2', 'p1'] });
        expect(plotChoiceOf(chosen, PLOTS, new Set(['p1', 'p2']))).toEqual({ valid: true, choice: null });
        expect(plotChoiceOf(chosen, PLOTS, new Set(PLOTS.map(p => p.id)))).toEqual({ valid: true, choice: { plotScope: 'AllPlots' } });
        // स्वतःचं काम starts with no plot ticked, and stays as it is when he ticks none
        const own = row({ plotScope: 'OwnWork' });
        expect([...initialPlotPick(own, PLOTS)]).toEqual([]);
        expect(plotChoiceOf(own, PLOTS, new Set())).toEqual({ valid: true, choice: null });
    });
});

describe('F6 B - the one save and the card', () => {
    it('sends only the parts that changed, keeps rights not on this page, and keeps each end', () => {
        const r = row({
            authorities: [{ name: 'TakeAttendance', expiresAtUtc: '2027-02-01T18:30:00Z' }, { name: 'EditFarmSetup', expiresAtUtc: null }],
            workKinds: ['irrigation'],
        });
        const hidden = hiddenRights(r, 'AllPlots');
        let ticks = initialTicks(r);
        expect(rightsBody(r, null, ticks, hidden)).toBeNull();
        ticks = toggleRight(ticks, 'kind:labour', hidden);
        ticks = toggleRight(ticks, 'auth:PlanWork', hidden);
        ticks = toggleRight(ticks, 'seat:RecordObservations', hidden);
        expect(rightsBody(r, { plotScope: 'ChosenPlots', plotIds: ['p1'] }, ticks, hidden)).toEqual({
            plotScope: 'ChosenPlots',
            plotIds: ['p1'],
            authorities: [
                { name: 'TakeAttendance', expiresAtUtc: '2027-02-01T18:30:00Z' },
                { name: 'EditFarmSetup', expiresAtUtc: null },
                { name: 'PlanWork', expiresAtUtc: null },
            ],
            workKinds: ['irrigation', 'labour'],
            seatRights: { seeSchedule: null, seeExperiments: null, recordObservations: false },
        });
    });

    it('the summary and the card say what he may do in plain words', () => {
        const r = row({
            authorities: [{ name: 'TakeAttendance', expiresAtUtc: null }],
            workKinds: ['irrigation', 'labour'],
            seatRights: { seeSchedule: true, seeExperiments: true, recordObservations: true, notHoldable: [], ownerTier: false },
        });
        const hidden = hiddenRights(r, 'AllPlots');
        expect(summaryLines(initialTicks(r), hidden, 'mr')).toEqual([
            'नोंद: पाणी, मजूर', 'बघणे: शेड्यूल', 'हजेरी: हजेरी घेणे', 'प्रयोग: बघणे, निरीक्षण नोंदवणे',
        ]);
        expect(cardRightsLine(r, 'mr')).toBe('नोंद: पाणी, मजूर · बघणे: शेड्यूल · हजेरी घेणे · प्रयोग: निरीक्षण');
        const nothing = row({ workKinds: [], seatRights: { seeSchedule: false, seeExperiments: false, recordObservations: false, notHoldable: [], ownerTier: false } });
        expect(cardRightsLine(nothing, 'mr')).toBe('अजून काहीही नाही');
        expect(cardRightsLine(row({ authorities: [{ name: 'PlanWork', expiresAtUtc: null }], workKinds: null }), 'mr'))
            .toBe('नोंद: सर्व कामं · बघणे: शेड्यूल · बदलणे: कामाचं नियोजन करणे · प्रयोग: निरीक्षण');
    });
});
