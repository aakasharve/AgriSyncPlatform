/**
 * register G31 / G65 (B4) - notes of words he TYPED carry the typed source ('manual'), never 'voice': on the record, in the content
 * sent to the server, and in a typed correction. Records are built by the REAL voice factory and marked by the REAL save rule.
 * A record saved earlier, with a source or without one, is not rewritten.
 */
import { describe, expect, it } from 'vitest';
import { asAutoSaved } from '../../../app/helpers/autoSavedVoiceLog';
import { ON_G1, PROFILE, CROPS, mixedNote, save } from '../../../domain/logs/__tests__/openPlaceFixtures';
import { mergeCorrection, spokenAsLog } from '../../../features/logs/components/correction/correctionModel';
import { logContentFor } from '../../../features/logs/services/logContentPayload';
import { buildDayNotes } from '../../../features/reflect/overview/notesModel';
import type { DailyLog, LogScope, ObservationNote } from '../../../types';

const FARM_SCOPE: LogScope = { selectedPlotIds: [], selectedCropIds: ['FARM_GLOBAL'], mode: 'single', applyPolicy: 'broadcast' };
const note = (over: Record<string, unknown> = {}) => mixedNote({
    cropActivities: [], irrigation: [], inputs: [], labour: [],
    observations: [{ textRaw: 'पानं पिवळी पडली', noteType: 'observation' }],
    plannedTasks: [{ title: 'उद्या फवारणी', dueHint: 'उद्या' }],
    ...over,
});
const made = (typed: boolean, scope: LogScope = ON_G1, over: Record<string, unknown> = {}): DailyLog =>
    asAutoSaved(save(note(over), scope), { autoSavedFromVoice: true, ...(typed && { typedEntry: true }) })[0];
const sourcesOf = (log: DailyLog) => (log.observations ?? []).map(o => o.source);
const sentNotes = (log: DailyLog): ObservationNote[] => {
    const outcome = logContentFor(log, { evenIfEmpty: true });
    if (outcome.kind !== 'content') throw new Error(outcome.kind);
    return (outcome.content as unknown as { observations: ObservationNote[] }).observations;
};

describe('B4 - notes of typed words carry the typed source', () => {
    it.each([['on a plot', ON_G1], ['on the whole farm', FARM_SCOPE]])('%s: the note and its mirrored reminder, on the record and as sent', (_where, scope) => {
        const log = made(true, scope);

        expect(log.typedEntry).toBe(true);
        expect(sourcesOf(log)).toEqual(['manual', 'manual']);
        expect(sentNotes(log).map(o => o.source)).toEqual(['manual', 'manual']);
        expect(log.observations![1]).toMatchObject({ textRaw: 'उद्या फवारणी', textCleaned: 'Reminder: उद्या फवारणी' });
        expect(JSON.stringify(sentNotes(log))).not.toMatch(/voice/i);
    });

    it('spoken words keep the voice source, exactly as before', () => {
        const log = made(false);

        expect(sourcesOf(log)).toEqual(['voice', 'voice']);
        expect(log.observations![1].textCleaned).toBe('Reminder: उद्या फवारणी (Extracted from Voice)');
    });

    it('a reading that calls a typed note "voice" is corrected: nothing was heard', () => {
        const log = made(true, ON_G1, { observations: [{ textRaw: 'पानं पिवळी पडली', source: 'voice' }], plannedTasks: [] });

        expect(sourcesOf(log)).toEqual(['manual']);
    });

    it('a typed correction: the note it adds is typed; a note saved earlier without a source gets none', () => {
        const before = {
            ...made(false, ON_G1, { observations: [], plannedTasks: [] }),
            observations: [{ id: 'old', plotId: 'g', dateKey: '2026-10-26', timestamp: '2026-10-26T05:00:00.000Z', textRaw: 'पंप बंद होता', noteType: 'issue' }],
        } as DailyLog;
        const draft = note({ observations: [{ textRaw: 'पानं पिवळी पडली', noteType: 'observation' }], plannedTasks: [] });
        const fresh = spokenAsLog(draft, before, { crops: CROPS, profile: PROFILE, typed: true })!;

        const after = mergeCorrection(before, draft, fresh).after.observations!;

        expect(after.map(o => [o.textRaw, o.source])).toEqual([['पंप बंद होता', undefined], ['पानं पिवळी पडली', 'manual']]);
        expect(sourcesOf(spokenAsLog(draft, before, { crops: CROPS, profile: PROFILE })!)).toEqual(['voice']);
    });
});

describe('B4 - the day\'s notes list reads a typed note, and one with no source, like any other', () => {
    it('shows his own words for both', () => {
        const typed = made(true);
        const older = { ...made(false), id: 'older', observations: [{ id: 'n', plotId: 'g', dateKey: typed.date, timestamp: '', textRaw: 'जुनी नोंद', noteType: 'observation' }] } as DailyLog;

        const texts = buildDayNotes({ history: [typed, older], dateKey: typed.date, scope: { viewCrops: ['crop-g'], viewPlots: {} }, crops: CROPS, operatorNameById: {} }).map(n => n.text);

        expect(texts).toEqual(expect.arrayContaining(['उद्या फवारणी', 'पानं पिवळी पडली', 'जुनी नोंद']));
    });
});
