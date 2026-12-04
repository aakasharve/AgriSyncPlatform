/**
 * spec: farmer-experiments-fis-2026-11-30 (Task P3) - readiness on REVIEWED observations only (P1), the plan's days, and the shared words.
 * The ten readiness vectors are the contract's (Task 0b, tests/fixtures/fis-readiness-vectors.json), read from the file, never copied here.
 * A missed day shows as missed and is never filled in, never counted.
 */
import { describe, expect, it } from 'vitest';
import vectors from '../../../../../../../../sync-contract/tests/fixtures/fis-readiness-vectors.json';
import {
    dayIndex, dueToday, isComparative, missed, nextDue, readinessOf, readinessStage, toReview, type ExperimentLike,
} from '../experimentModel';
import { FIS_WORDS } from '../../fisWords';
import type { LocalObservation } from '../../data/experimentsLocal';
import { draft, reading } from '../../data/__tests__/fisFixtures';

const obs = (id: string, extra: Partial<LocalObservation> = {}): LocalObservation => ({
    id, experimentId: 'e', source: 'farmer', dailyLogId: null, planItemId: null, dayNumber: 0, byUserId: null, recordedAtUtc: '2026-11-01T06:00:00.000Z',
    said: 'x', saidMode: 'typed', outcome: null, reading: null, reviewedAtRecord: false, latestReview: null, reviewed: false, pending: false,
    waitingForSathi: false, ...extra,
});

const experiment = (observations: LocalObservation[], extra: Partial<ExperimentLike> = {}): ExperimentLike => ({
    status: 'running', startDate: '2026-11-01', version: draft, observations, ...extra,
});

describe('readinessStage - the contract vectors', () => {
    for (const v of vectors.vectors) {
        it(v.name, () => {
            expect(readinessStage(v.input)).toBe(v.expected);
        });
    }
});

describe('readiness of an experiment on this phone', () => {
    it('unreviewed reading is listed for review and not counted', () => {
        const unreviewed = obs('o1', { dayNumber: 0, planItemId: 'p1', outcome: 'base', reading: { ...reading, measurements: [reading.measurements[0], { ...reading.measurements[0], part: 'normal' }] } });
        const e = experiment([unreviewed]);
        expect(toReview(e).map(o => o.id)).toEqual(['o1']);
        expect(readinessOf(e)).toBe(1); // counted toward "an observation exists" only, never its measurements
        const kept = { ...unreviewed, reviewed: true, latestReview: { decision: 'keep' as const, outcome: 'base' as const, byUserId: null, atUtc: 'x' } };
        expect(toReview(experiment([kept]))).toEqual([]);
        expect(readinessOf(experiment([kept]))).toBe(2);
    });

    it('a work-log observation waits for review even without a reading; one set aside (notThis) is neither listed nor counted', () => {
        const fromLog = obs('o2', { source: 'work_log', dailyLogId: 'l1' });
        const setAside = obs('o3', { source: 'work_log', latestReview: { decision: 'notThis', outcome: null, byUserId: null, atUtc: 'x' } });
        expect(toReview(experiment([fromLog, setAside])).map(o => o.id)).toEqual(['o2']);
        expect(readinessOf(experiment([setAside]))).toBe(0);
    });

    it('isComparative reads the design', () => {
        expect(isComparative(draft)).toBe(true);
        expect(isComparative({ ...draft, design: { kind: 'exploratory', trialPart: null, normalPart: null } })).toBe(false);
        expect(isComparative(null)).toBe(false);
    });
});

describe('the plan days', () => {
    it('day 0 is the start date', () => {
        expect(dayIndex('2026-11-01', '2026-11-01')).toBe(0);
        expect(dayIndex('2026-11-01', '2026-11-08')).toBe(7);
        expect(dayIndex('2026-11-28', '2026-12-02')).toBe(4);
    });

    it('due today and next due follow the plan and skip what was observed', () => {
        const e = experiment([obs('o1', { planItemId: 'p1', dayNumber: 0 })]);
        expect(dueToday(e, '2026-11-01')).toBeNull(); // p1 observed
        expect(dueToday(e, '2026-11-08')).toMatchObject({ planItemId: 'p2', day: 7, date: '2026-11-08' });
        expect(nextDue(e, '2026-11-03')).toMatchObject({ planItemId: 'p2', day: 7, date: '2026-11-08' });
        expect(nextDue(experiment([]), '2026-11-01')).toMatchObject({ planItemId: 'p1', day: 0 });
        expect(nextDue({ ...e, status: 'done' }, '2026-11-03')).toBeNull();
        expect(nextDue({ ...e, version: null, startDate: null }, '2026-11-03')).toBeNull();
    });

    it('missed day 7 shows as missed and is never counted', () => {
        const day0 = obs('o1', { planItemId: 'p1', dayNumber: 0, outcome: 'base', reviewed: true, reviewedAtRecord: true, reading });
        const e = experiment([day0]);
        expect(missed(e, '2026-11-10').map(m => [m.planItemId, m.day])).toEqual([['p2', 7]]);
        expect(nextDue(e, '2026-11-10')).toBeNull();
        expect(e.observations).toHaveLength(1); // nothing filled in
        expect(readinessOf(e)).toBe(1);
        expect(missed(e, '2026-11-08')).toEqual([]); // the due day itself is not missed yet
    });
});

describe('shared words', () => {
    it('hold the readiness names, tags, outcomes, evidence and next-need lines in both languages', () => {
        expect(FIS_WORDS.mr.readiness).toEqual(['कल्पना नोंदली', 'शोधक निरीक्षण', 'तुलनात्मक अभ्यास', 'रचनाबद्ध चाचणी', 'तज्ज्ञ तपासणीसाठी तयार']);
        expect(FIS_WORDS.en.readiness).toEqual(['Idea documented', 'Exploratory investigation', 'Comparative investigation', 'Structured trial', 'Ready for expert review']);
        expect(FIS_WORDS.mr.tags.workLog).toBe('कामाच्या नोंदीतून');
        expect(FIS_WORDS.mr.outcomes.maybe).toBe('अजून सांगता येत नाही');
        expect(FIS_WORDS.mr.evidence.link).toBe('कामाची नोंद');
        for (const lang of ['mr', 'en'] as const) expect(FIS_WORDS[lang].nextNeed).toHaveLength(5);
    });

    it('no emoji and no "AI" in either language', () => {
        const strings: string[] = [];
        const walk = (v: unknown) => {
            if (typeof v === 'string') strings.push(v);
            else if (v && typeof v === 'object') Object.values(v).forEach(walk);
        };
        walk(FIS_WORDS);
        expect(strings.length).toBeGreaterThan(30);
        for (const s of strings) {
            expect(s).not.toMatch(/\p{Extended_Pictographic}/u);
            expect(s).not.toMatch(/\bA\.?I\b|एआय|ए\.आय/);
        }
    });
});
