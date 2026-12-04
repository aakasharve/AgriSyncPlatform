// spec: farmer-experiments-fis-2026-11-30 (approved prototype v3, `planCard` with `plAdd` / `plDel`) - the farmer corrects the draft's plan on the
// review card: add one observation point, or remove one. Pure: each returns a new draft that still fits the contract (1..12 points, unique ids,
// criteria of this draft). A point fed from the work logs is never removed here.
import type { FisDraftType, FisPlanItemType } from '../../../../../../../sync-contract/schemas/payloads/_fis.zod';

export const FIS_PLAN_MAX = 12;
/** The prototype's gap: an added point stands a week after the latest dated one. He moves it with "+ दिवस" / "- दिवस". */
const ADDED_GAP_DAYS = 7;
const DAY_MAX = 365;

export const mayAddPlanItem = (draft: FisDraftType): boolean => draft.plan.length < FIS_PLAN_MAX;

export const mayRemovePlanItem = (draft: FisDraftType, item: FisPlanItemType): boolean => !item.fromLogs && draft.plan.length > 1;

function freeId(plan: readonly FisPlanItemType[]): string {
    const used = new Set(plan.map(p => p.id));
    let n = 1;
    while (used.has(`p${n}`)) n += 1;
    return `p${n}`;
}

/** One more observation, placed after the last dated point (so a point named by `when` stays at the end). */
export function addPlanItem(draft: FisDraftType, words: { what: string; how: string }): FisDraftType {
    if (!mayAddPlanItem(draft)) return draft;
    const days = draft.plan.map(p => p.day).filter((d): d is number => d !== null);
    const item: FisPlanItemType = {
        id: freeId(draft.plan), day: Math.min(DAY_MAX, Math.max(0, ...days) + ADDED_GAP_DAYS), when: null, what: words.what, how: words.how,
        unit: '—', evidence: ['photo', 'voice'], criteria: [draft.criteria[0].id], fromLogs: false,
    };
    const lastDated = draft.plan.reduce((last, p, i) => (p.day !== null ? i : last), -1);
    const at = lastDated < 0 ? draft.plan.length : lastDated + 1;
    return { ...draft, plan: [...draft.plan.slice(0, at), item, ...draft.plan.slice(at)] };
}

export function removePlanItem(draft: FisDraftType, id: string): FisDraftType {
    const item = draft.plan.find(p => p.id === id);
    if (!item || !mayRemovePlanItem(draft, item)) return draft;
    return { ...draft, plan: draft.plan.filter(p => p.id !== id) };
}
