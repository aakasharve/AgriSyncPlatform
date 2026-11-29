/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Audit 29 Nov, lane L4a (finding D14) - the pulled-log rebuild. A "Machinery <word>" task line whose word is not one of the phone's
 * six kinds used to become `type: unknown` with the word dropped. The word is now kept as the machine's own word (`implement`), which
 * the result screen shows; a line with a known kind is rebuilt as before, and the stored document's rows pass through untouched.
 */
import { describe, expect, it } from 'vitest';
import type { DailyLogDto, LogContentDto } from '../../../../../infrastructure/api/AgriSyncClient';
import type { DailyLog } from '../../../../../types';
import { partEntriesOf } from '../../../../logs/components/voiceResult/resultModel';
import { detailsFromContent, detailsFromTasks } from '../rebuildLogDetails';

const pulled = (...lines: Array<[string, string?]>): DailyLogDto =>
    ({ tasks: lines.map(([activityType, notes], i) => ({ id: `t${i}`, activityType, notes })) }) as unknown as DailyLogDto;
const machinery = (...lines: Array<[string, string?]>) => detailsFromTasks(pulled(...lines), undefined, undefined).machinery;
const shown = (rows: unknown[], language: 'mr' | 'en' = 'mr') =>
    partEntriesOf({ id: 'L', date: '2026-11-29', machinery: rows } as unknown as DailyLog, language).filter(e => e.part === 'machinery').map(e => e.value);

describe('a task line with a known kind is rebuilt as before', () => {
    it('"Machinery tractor" is a tractor, with its notes and no `implement`', () => {
        expect(machinery(['Machinery tractor', 'Hours: 2'])).toEqual([{ id: 't0', type: 'tractor', ownership: 'unknown', notes: 'Hours: 2' }]);
        expect(machinery(['Machinery unknown'])).toEqual([{ id: 't0', type: 'unknown', ownership: 'unknown' }]);
        expect(shown(machinery(['Machinery tractor']))).toEqual(['ट्रॅक्टर']);
    });
});

describe('a task line with another word keeps the word', () => {
    it('"Machinery पंप": type unknown (never guessed), `implement` पंप, shown as पंप', () => {
        const rows = machinery(['Machinery पंप']);
        expect(rows).toEqual([{ id: 't0', type: 'unknown', implement: 'पंप', ownership: 'unknown' }]);
        expect(shown(rows)).toEqual(['पंप']);
    });

    it('"Machinery blower" (the fuller word the server writes): kept, shown in English mode, not in Marathi mode (language rule)', () => {
        const rows = machinery(['Machinery blower']);
        expect(rows).toEqual([{ id: 't0', type: 'unknown', implement: 'blower', ownership: 'unknown' }]);
        expect(shown(rows, 'en')).toEqual(['blower']);
        expect(shown(rows)).toEqual([null]);
    });

    it('the type is matched in any letter case ("Machinery Tractor" is a tractor, not an unknown machine)', () => {
        expect(machinery(['Machinery Tractor'])).toEqual([{ id: 't0', type: 'tractor', ownership: 'unknown' }]);
    });

    it('a line that names no machine ("Machinery undefined", "Machinery other", "Machinery ") carries no word', () => {
        const none = [{ id: 't0', type: 'unknown', ownership: 'unknown' }];
        expect(machinery(['Machinery undefined'])).toEqual(none);
        expect(machinery(['Machinery other'])).toEqual(none);
        expect(machinery(['Machinery '])).toEqual(none);
    });
});

describe('the stored document (the first source of a pull) passes a machine row through, and it is shown the same way', () => {
    it('`implement` and `machineKind` arrive as stored', () => {
        const stored = [
            { id: 'a', type: 'tractor', machineKind: 'blower', implement: 'blower', hoursUsed: 2 },
            { id: 'b', implement: 'पंप' },
        ];
        const rows = detailsFromContent({ document: { machinery: stored } } as unknown as LogContentDto).machinery;
        expect(rows).toEqual(stored);
        expect(shown(rows)).toEqual(['ट्रॅक्टर · 2 तास', 'पंप']);
    });
});
