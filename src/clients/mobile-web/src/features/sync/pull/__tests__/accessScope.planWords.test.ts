/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (G33, phone half; founder D-66) - the words he said for where a planned work is and
 * who is to do it are HIS WORDS (the server's `LogContentDocument.WordKeys` holds both): when this phone takes another person's words off
 * a record, they go too. The headcount is a value and stays, as on the server.
 */
import { describe, expect, it } from 'vitest';
import { withoutWords } from '../reconcilers/accessScopeReconciler';
import type { DailyLog } from '../../../../types';

describe('words taken off a record take the plan\'s words too', () => {
    it('removes the place words and the person words, keeps the title and the headcount', () => {
        const log = { id: 'l1', plannedTasks: [{ id: 't1', title: 'खत टाकणे', placeWords: 'विहिरीजवळ', assigneeWords: 'रमेश', headcount: 4 }] } as unknown as DailyLog;
        expect(withoutWords(log).plannedTasks).toEqual([{ id: 't1', title: 'खत टाकणे', headcount: 4 }]);
    });
});
