// spec: farmer-experiments-fis-2026-11-30 (approved prototype v3, planCard) - adding and removing a point of the draft's plan on the review card.
import { describe, expect, it } from 'vitest';
import { FisDraft, type FisDraftType, type FisPlanItemType } from '../../../../../../../../sync-contract/schemas/payloads/_fis.zod';
import { draft } from '../../data/__tests__/fisFixtures';
import { addPlanItem, mayAddPlanItem, mayRemovePlanItem, removePlanItem } from '../planEdit';

const words = { what: 'आणखी निरीक्षण', how: 'फोटो · काय दिसलं ते सांगा' };
const later: FisPlanItemType = { id: 'p3', day: null, when: 'काढणीच्या वेळी', what: 'काढणी', how: '', unit: '—', evidence: ['voice'], criteria: ['C1'], fromLogs: false };
const fed: FisPlanItemType = { ...later, id: 'p4', when: 'प्रत्येक वेळी', what: 'कामाची नोंद', fromLogs: true };
const withLater: FisDraftType = { ...draft, plan: [...draft.plan, later] };

describe('the plan on the review card', () => {
    it('an added point stands a week after the last dated one, before a point named by "when", and the draft still fits the contract', () => {
        const next = addPlanItem(withLater, words);
        expect(next.plan.map(p => [p.id, p.day])).toEqual([['p1', 0], ['p2', 7], ['p4', 14], ['p3', null]]);
        expect(next.plan[2]).toMatchObject({ ...words, unit: '—', evidence: ['photo', 'voice'], criteria: ['C1'], fromLogs: false });
        expect(FisDraft.safeParse(next).success).toBe(true);
        expect(withLater.plan).toHaveLength(3);
    });

    it('stops at 12 points', () => {
        let d: FisDraftType = draft;
        for (let i = 0; i < 20; i += 1) d = addPlanItem(d, words);
        expect(d.plan).toHaveLength(12);
        expect(mayAddPlanItem(d)).toBe(false);
        expect(new Set(d.plan.map(p => p.id)).size).toBe(12);
        expect(FisDraft.safeParse(d).success).toBe(true);
    });

    it('removes a point, but never the last one and never one fed from the work logs', () => {
        expect(removePlanItem(draft, 'p1').plan.map(p => p.id)).toEqual(['p2']);
        const one = removePlanItem(draft, 'p1');
        expect(mayRemovePlanItem(one, one.plan[0])).toBe(false);
        expect(removePlanItem(one, 'p2').plan).toHaveLength(1);
        const logs: FisDraftType = { ...draft, plan: [...draft.plan, fed] };
        expect(mayRemovePlanItem(logs, fed)).toBe(false);
        expect(removePlanItem(logs, 'p4').plan).toHaveLength(3);
    });
});
