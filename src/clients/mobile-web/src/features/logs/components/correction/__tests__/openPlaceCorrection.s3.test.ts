// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S3, D-204; doctrine P1, P3, P7) - "बदला" and the
 * place marks: a spoken change that names another crop loses none of its lines, and a change of a record whose plot is
 * not decided never quietly files it under the chosen plot.
 */
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { isOpenPlaceLog, keepRecordOpen, placeAnsweredUpdates } from '../../../../../domain/logs/openPlace';
import { CROPS, G1, PROFILE, mixedNote, plotsOf, save } from '../../../../../domain/logs/__tests__/openPlaceFixtures';
import { updateLog } from '../../../../../application/usecases/UpdateLog';
import type { LogsRepository } from '../../../../../application/ports';
import type { DailyLog } from '../../../../../types';
import { mergeCorrection, spokenAsLog } from '../correctionModel';

const open = () => save().find(isOpenPlaceLog)!;
const placed = () => save().find(l => !isOpenPlaceLog(l))!;
const said = (over: Record<string, unknown>) => mixedNote({ cropActivities: [], irrigation: [], inputs: [], labour: [], ...over });

describe('a spoken change that names another crop', () => {
    it('loses none of its lines: every one is read into the entry he is changing', () => {
        const entry = placed();
        const draft = said({ inputs: [
            { id: 'a', method: 'Spray', mix: [], productName: 'सल्फर', placeKind: 'chosen', placeSaid: 'द्राक्षात' },
            { id: 'b', method: 'Spray', mix: [], productName: 'युरिया', placeKind: 'otherPlace', placeSaid: 'उसाला' },
        ] });
        const fresh = spokenAsLog(draft, entry, { crops: CROPS, profile: PROFILE })!;

        expect(fresh.inputs.map(i => i.productName)).toEqual(['सल्फर', 'युरिया']);
        expect(mergeCorrection(entry, draft, fresh).updates.inputs).toHaveLength(2);
    });
});

describe('a change of a record whose plot is not decided', () => {
    it('a replaced line that states no place leaves the record not decided', () => {
        const entry = open();
        const changed = keepRecordOpen(entry, { cropActivities: [{ id: 'new-1', title: 'माती लावणे' }] as DailyLog['cropActivities'] });

        expect(changed.cropActivities?.[0]).toMatchObject({ placeKind: 'otherPlace', placeAnchor: [G1] });
        expect(isOpenPlaceLog({ ...entry, ...changed })).toBe(true);
    });

    it('a line where he names the chosen crop itself places the record', () => {
        const entry = open();
        const changed = keepRecordOpen(entry, { cropActivities: [{ id: 'new-1', title: 'माती लावणे', placeKind: 'chosen' }] as unknown as DailyLog['cropActivities'] });

        expect(isOpenPlaceLog({ ...entry, ...changed })).toBe(false);
    });

    it('through the ONE edit path: a line added by tap does not file the record under द्राक्ष 1; his answer still does', async () => {
        let held = open();
        const repo = { getById: async () => held, save: async (log: DailyLog) => { held = log; }, batchSave: async () => undefined } as unknown as LogsRepository;
        const added = [...held.cropActivities, { id: 'tap-1', title: 'खुरपणी' }] as DailyLog['cropActivities'];

        const result = await updateLog({ logId: held.id, updatedData: { cropActivities: added }, actorId: 'owner', reason: 'Spoken correction' }, repo, PROFILE);

        expect(result.error).toBeUndefined();
        expect(result.log?.cropActivities).toHaveLength(2);
        expect(isOpenPlaceLog(result.log)).toBe(true);
        expect(plotsOf(result.log!)).toEqual([G1]);

        const answered = await updateLog({ logId: held.id, updatedData: placeAnsweredUpdates(result.log!), actorId: 'owner', reason: 'Place chosen by tap' }, repo, PROFILE);
        expect(isOpenPlaceLog(answered.log)).toBe(false);
    });

    it('a record with a place is changed exactly as asked', () => {
        const updates = { cropActivities: [{ id: 'x', title: 'फवारणी' }] as DailyLog['cropActivities'] };

        expect(keepRecordOpen(placed(), updates)).toBe(updates);
    });
});
