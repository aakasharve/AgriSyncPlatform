// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S3, D-204; doctrine P1, P4, P7, P8, P9, P11) -
 * a voice note chosen for one plot that also talks about another crop: that line is never filed under the chosen plot as
 * if he had said so. Built by the REAL voice factory.
 */
import { describe, expect, it } from 'vitest';
import { isOpenPlaceLog, openPlaceQuestionOf } from '../../../domain/logs/openPlace';
import { logContentFor } from '../../../features/logs/services/logContentPayload';
import { CANE, G1, G2, G3, ON_G1, SENTENCE, SOIL, mixedNote, plotsOf, save } from '../../../domain/logs/__tests__/openPlaceFixtures';
import type { DailyLog, LogScope } from '../../../types';

const placedAndOpen = (logs: DailyLog[]) => ({ placed: logs.filter(l => !isOpenPlaceLog(l)), open: logs.filter(isOpenPlaceLog) });
const titles = (logs: DailyLog[]) => logs.flatMap(l => l.cropActivities.map(a => a.title));

describe('a mixed grape + sugarcane note, said with द्राक्ष 1 chosen', () => {
    it('the sugarcane soil work is NOT filed under द्राक्ष 1: it is its own record with the plot not decided', () => {
        const { placed, open } = placedAndOpen(save());

        expect(placed).toHaveLength(1);
        expect(open).toHaveLength(1);
        expect(titles(placed)).toEqual([]);
        expect(titles(open)).toEqual(['माती लावणे']);
        expect(placed[0].inputs).toHaveLength(1);
        expect(placed[0].irrigation).toHaveLength(1);
        expect(plotsOf(placed[0])).toEqual([G1]);
        // The chosen plot is only the anchor the record is saved on, written beside each line.
        expect(plotsOf(open[0])).toEqual([G1]);
        expect(open[0].cropActivities[0]).toMatchObject({ placeKind: 'otherPlace', placeAnchor: [G1], targetPlotName: 'ऊस प्लॉट' });
    });

    it('every line is in exactly one record: nothing copied, nothing divided, his wage stays with the work it was tied to', () => {
        const logs = save();
        const { placed, open } = placedAndOpen(logs);
        const count = (pick: (l: DailyLog) => unknown[] | undefined) => logs.reduce((n, l) => n + (pick(l)?.length ?? 0), 0);

        expect([count(l => l.cropActivities), count(l => l.irrigation), count(l => l.inputs), count(l => l.labour)]).toEqual([1, 1, 1, 1]);
        expect(open[0].labour[0]).toMatchObject({ count: 4, totalCost: 1200, placeAnchor: [G1] });
        expect(placed[0].labour).toEqual([]);
        expect(logs.reduce((n, l) => n + (l.financialSummary?.grandTotal ?? Number.NaN), 0)).toBe(1200);
        expect(placed[0].financialSummary?.grandTotal).toBe(0);
    });

    it('his words are kept: the note once, and his own phrase on the question', () => {
        const { placed, open } = placedAndOpen(save());

        expect(placed[0].fullTranscript).toBe(SENTENCE);
        expect(open[0].fullTranscript).toBeUndefined();
        expect(openPlaceQuestionOf(open[0])).toEqual({ allWord: false, quotes: [SOIL, 'चार जण होते, बाराशे रुपये'], suggestedPlotName: 'ऊस प्लॉट' });
    });

    it('the mark travels in the content sent to the server, so another phone reads the same record', () => {
        const [open] = save().filter(isOpenPlaceLog);
        const outcome = logContentFor(open, { evenIfEmpty: false });

        expect(outcome.kind).toBe('content');
        if (outcome.kind !== 'content') return;
        expect(outcome.content.cropActivities?.[0]).toMatchObject({ placeKind: 'otherPlace', placeSaid: 'उसाला', placeAnchor: [G1] });
    });

    it('an unclear "all of them" asks which plots; an answer with only that line is one open record, his words on it', () => {
        const logs = save(mixedNote({
            fullTranscript: 'सगळ्या प्लॉटला पाणी दिलं',
            cropActivities: [], inputs: [], labour: [],
            irrigation: [{ id: 'w-all', sourceText: 'सगळ्या प्लॉटला पाणी दिलं', provenanceVerified: true, placeSaid: 'सगळ्या', placeKind: 'allWord' }],
        }), { ...ON_G1, selectedPlotIds: [G1, G2], mode: 'multi' } as LogScope);

        expect(logs).toHaveLength(1);
        expect(isOpenPlaceLog(logs[0])).toBe(true);
        expect(logs[0].fullTranscript).toBe('सगळ्या प्लॉटला पाणी दिलं');
        expect(openPlaceQuestionOf(logs[0])).toMatchObject({ allWord: true, quotes: ['सगळ्या प्लॉटला पाणी दिलं'] });
    });

    it('a note and a reminder about the other place are not given the chosen crop', () => {
        const [open] = save(mixedNote({
            cropActivities: [], irrigation: [], inputs: [], labour: [],
            observations: [{ id: 'o-1', textRaw: 'उसावर पांढरी माशी दिसली', sourceText: 'उसावर पांढरी माशी दिसली', provenanceVerified: true, placeKind: 'otherPlace', placeSaid: 'उसावर', targetPlotName: 'ऊस प्लॉट' }],
            plannedTasks: [{ title: 'उसाला पाणी', sourceText: 'उद्या उसाला पाणी', placeKind: 'otherPlace', placeSaid: 'उसाला', targetPlotName: 'ऊस प्लॉट' }],
        }));

        expect(isOpenPlaceLog(open)).toBe(true);
        expect(open.observations?.every(o => o.cropId === undefined)).toBe(true);
        expect(open.plannedTasks?.every(t => t.cropId === undefined)).toBe(true);
        expect(open.plannedTasks?.[0]).toMatchObject({ placeKind: 'otherPlace', placeAnchor: [G1] });
    });

    it('a note with every line on the chosen plot is saved exactly as before: one record, no mark (P11)', () => {
        const logs = save(mixedNote({ cropActivities: [{ id: 'a', title: 'फवारणी', placeKind: 'chosen', placeSaid: 'द्राक्षात' }], labour: [] }),
            { ...ON_G1, selectedPlotIds: [G3] });

        expect(logs).toHaveLength(1);
        expect(isOpenPlaceLog(logs[0])).toBe(false);
        expect(logs[0].cropActivities[0]).not.toHaveProperty('placeAnchor');
        expect(plotsOf(logs[0])).toEqual([G3]);
        expect(plotsOf(logs[0])).not.toContain(CANE);
    });
});
