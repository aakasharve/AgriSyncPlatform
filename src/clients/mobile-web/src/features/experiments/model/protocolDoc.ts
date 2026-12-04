// spec: farmer-experiments-fis-2026-11-30 (register S2; approved prototype v3-app.js protocol()) - the full English research sheet of one experiment:
// the prototype's sections in the prototype's order, built ONLY from what is recorded. A part with nothing recorded says so; nothing is filled in,
// guessed or carried over from the prototype's sample (doctrine P4). His words stay his words (quoted, as recorded), Sathi's text is the protocol's,
// and an answer this access may not read is not called "not recorded". Pure: no store, no clock.
import { FIS_LITERATURE_LINE, type FisAnswerType, type FisDraftType, type FisPlanItemType, type FisQuestionType } from '../../../../../../../sync-contract/schemas/payloads/_fis.zod';
import type { ExperimentStatus, FisDraftRow } from '../../../infrastructure/storage/experimentRows';
import type { LocalExperiment, LocalObservation } from '../data/experimentsLocal';
import { FIS_WORDS } from '../fisWords';
import { dayIndex, isComparative, readinessOf } from './experimentModel';
import { chipIn, localiseBankQuestions } from './questionBank';

export const NOT_RECORDED = 'Not recorded yet.';
export const NOT_READABLE = 'Not shown to this access.';
const NO_NAME = 'name not available on this phone';

export interface ProtocolAnswer {
    key: string;
    /** `voiceKept`: he answered by voice and the words are not written down yet. */
    mode: FisAnswerType['mode'] | 'voiceKept';
    text: string;
    question: FisQuestionType | null;
    atUtc: string;
}

export interface ProtocolSource {
    ideaText: string;
    draft: FisDraftType | null;
    /** 0 before confirm: nothing is locked. */
    versionNo: number;
    startKind: 'now' | 'started';
    status: ExperimentStatus;
    startDate: string | null;
    /** Local calendar day, YYYY-MM-DD. */
    today: string;
    /** null: this access may not read the creator's answers. */
    answers: readonly ProtocolAnswer[] | null;
    observations: readonly LocalObservation[];
    /** Who recorded the idea, or null when this phone does not know the name. */
    contributor: string | null;
}

export interface ProtocolLine {
    label?: string;
    text: string;
}

export interface ProtocolSection {
    id: string;
    heading: string;
    lines: ProtocolLine[];
    table?: { head: string[]; rows: string[][] };
}

type Slot = 'origin' | 'intervention' | 'comparator' | 'baseline' | 'minEffect' | 'falsification' | 'confounders' | 'safety';

const BY_KEY: Readonly<Record<string, Slot>> = {
    origin: 'origin', change: 'intervention', build: 'intervention', comparison: 'comparator', baseline: 'baseline', baseline_rate: 'baseline',
    measure: 'baseline', min_effect: 'minEffect', stop_rule: 'falsification', other_changes: 'confounders', safety: 'safety',
};
/** A question Sathi keyed differently is placed by its own English purpose line, only where that line plainly names the part. */
const BY_PURPOSE: ReadonlyArray<readonly [RegExp, Slot]> = [
    [/\bbaseline\b/i, 'baseline'], [/\bcomparison\b|\bcontrol\b/i, 'comparator'], [/\bstop(ping)? rule\b|\bfalsification\b/i, 'falsification'],
    [/\bminimum\b.*\beffect\b|\bmeaningful\b/i, 'minEffect'], [/\bconfound/i, 'confounders'], [/\bsafety\b/i, 'safety'], [/\borigin\b/i, 'origin'],
    [/\bintervention\b/i, 'intervention'],
];

function slotOf(a: ProtocolAnswer): Slot | null {
    return BY_KEY[a.key] ?? BY_PURPOSE.find(([pattern]) => pattern.test(a.question?.purpose ?? ''))?.[1] ?? null;
}

/** One per question: a kept voice answer is the newest thing he said; else the latest by its time. In the order first met. */
function latestPerKey(answers: readonly ProtocolAnswer[]): ProtocolAnswer[] {
    const byKey = new Map<string, ProtocolAnswer>();
    for (const a of answers) {
        const held = byKey.get(a.key);
        if (!held || a.mode === 'voiceKept' || (held.mode !== 'voiceKept' && a.atUtc >= held.atUtc)) byKey.set(a.key, a);
    }
    return [...byKey.values()];
}

function saidWords(a: ProtocolAnswer): string {
    if (a.mode === 'unknown') return 'not known';
    if (a.mode === 'skip') return 'not answered';
    if (a.mode === 'voiceKept') return 'voice kept on the phone, not yet written down';
    const quoted = `“${a.mode === 'chip' ? chipIn(a.question, a.text, 'en') : a.text}”`;
    return a.mode === 'auto' ? `${quoted} (from an earlier answer)` : quoted;
}

const said = (value: string | null | undefined): string => value?.trim() || NOT_RECORDED;
const EVIDENCE = { meas: 'measure', photo: 'photo', voice: 'voice', link: 'work log link' } as const;

function statusOf(item: FisPlanItemType, s: ProtocolSource): string {
    if (s.versionNo === 0) return 'not started';
    const seen = s.observations.filter(o => o.planItemId === item.id && o.latestReview?.decision !== 'notThis');
    if (seen.some(o => o.reviewed)) return 'done';
    if (seen.length > 0) return seen.some(o => o.voiceKept) ? 'voice kept, not yet written down' : 'recorded, not yet reviewed';
    // an access that cannot read the experiment fully is never told a day was missed
    if (s.answers === null) return 'no record visible to this access';
    if (s.status !== 'running') return 'not recorded';
    if (item.day === null || !s.startDate) return 'due';
    const today = dayIndex(s.startDate, s.today);
    return item.day < today ? 'missed' : item.day === today ? 'due today' : 'due';
}

export function protocolSections(s: ProtocolSource): ProtocolSection[] {
    const d = s.draft;
    const p = d?.protocol ?? null;
    const comparative = isComparative(d);
    const answers = s.answers === null ? null : latestPerKey(s.answers);
    const found = (slot: Slot) => (answers ?? []).filter(a => slotOf(a) === slot);
    const farmer = (slot: Slot, label: string): ProtocolLine[] => {
        if (answers === null) return [{ label, text: NOT_READABLE }];
        const mine = found(slot);
        return mine.length > 0 ? mine.map(a => ({ label, text: saidWords(a) })) : [{ label, text: NOT_RECORDED }];
    };
    const plain = (value: string | null | undefined): ProtocolLine[] => [{ text: said(value) }];
    const section = (id: string, heading: string, lines: ProtocolLine[], table?: ProtocolSection['table']): ProtocolSection => ({ id, heading, lines, table });

    const comparator: ProtocolLine[] = !d || !p ? plain(null) : [
        ...(comparative ? plain(p.comparatorAndUnit) : [
            { text: 'None. Changes cannot be separated from normal development or weather.' },
            ...(p.comparatorAndUnit.trim() ? [{ text: p.comparatorAndUnit }] : []),
        ]),
        ...(comparative && d.design.trialPart ? [{ label: 'Trial part', text: d.design.trialPart }] : []),
        ...(comparative && d.design.normalPart ? [{ label: 'Part kept as usual', text: d.design.normalPart }] : []),
        { label: 'Unit', text: said(p.unitShort) },
    ];
    const safety: ProtocolLine[] = [
        ...(p?.safety.trim() ? [{ text: p.safety }] : []),
        ...found('safety').map(a => ({ label: 'Farmer', text: saidWords(a) })),
    ];
    const limitations: ProtocolLine[] = !p ? plain(null) : [
        { text: comparative ? 'Not randomised.' : 'No comparison arm.' },
        ...(p.limitations.trim() ? [{ text: p.limitations }] : []),
        { text: 'Results show association, not cause.' },
    ];
    const refinements: ProtocolLine[] = !p ? plain(null) : p.refinements.length > 0 ? p.refinements.map(text => ({ text })) : [{ text: 'None proposed.' }];
    const stage = readinessOf({ status: s.status, startDate: s.startDate, version: d, observations: [...s.observations] });
    const separate = 'Farmer statements, measurements, photos, linked records and Sathi’s text are stored separately';
    const integrity = s.versionNo > 0
        ? `${separate}; protocol version 1 locked at confirmation; later changes dated; missed observations stay missed.${s.versionNo > 1 ? ` Shown here: version ${s.versionNo}.` : ''}`
        : `${separate}. Version 1 is not locked yet: the experiment is not confirmed.`;
    const others = (answers ?? []).filter(a => slotOf(a) === null);

    return [
        section('title', 'Title', plain(d ? `${d.title} (${d.typeEn})` : null)),
        section('contributor', 'Contributor and attribution', [
            { label: 'Idea recorded by', text: s.contributor ?? NO_NAME },
            { text: 'Each observation is attributed to the person who recorded it. No external sharing without consent.' },
        ]),
        section('study', 'Study type', [
            { text: s.startKind === 'started' ? 'Retrospective case documentation (hypothesis recorded after the intervention started).' : 'Prospective on-farm investigation (hypothesis recorded before outcomes).' },
            { text: !d ? `Design: ${NOT_RECORDED}` : comparative ? 'Comparative, non-randomised, paired.' : 'Exploratory, before/after; no comparison arm.' },
        ]),
        section('origin', 'Origin of hypothesis', [
            { label: 'Idea as told', text: s.ideaText.trim() ? `“${s.ideaText}”` : NOT_RECORDED },
            ...farmer('origin', 'Where it came from'),
        ]),
        section('question', 'Research question', plain(p?.researchQuestion)),
        section('hypotheses', 'Hypotheses', [{ label: 'H1 (farmer)', text: said(p?.h1) }, { label: 'H0', text: said(p?.h0) }]),
        section('intervention', 'Intervention', [...plain(p?.intervention), ...farmer('intervention', 'Farmer’s description')]),
        section('comparator', 'Comparator and unit', [...comparator, ...farmer('comparator', 'Farmer')]),
        section('baseline', 'Baseline / method', farmer('baseline', 'Farmer')),
        section('outcomes', 'Outcome measures', plain(p?.outcomes)),
        section('effect', 'Minimum meaningful effect (farmer)', farmer('minEffect', 'Farmer')),
        section('criteria', 'Evaluation criteria', d ? [] : plain(null), d ? { head: ['ID', 'Criterion'], rows: d.criteria.map(c => [c.id, c.text]) } : undefined),
        section('evidence', 'Evidence plan', d ? [] : plain(null), d ? {
            head: ['When', 'Observation', 'Unit', 'Evidence', 'Tests', 'Status'],
            rows: d.plan.map(t => [t.day === null ? said(t.when) : `Day ${t.day}`, t.what, t.unit, t.evidence.map(x => EVIDENCE[x]).join(', '), t.criteria.join(', '), statusOf(t, s)]),
        } : undefined),
        section('confounders', 'Confounders', [...plain(p?.confounders), ...farmer('confounders', 'Farmer')]),
        section('falsification', 'Falsification / decision rule (farmer)', farmer('falsification', 'Farmer')),
        section('safety', 'Safety', safety.length > 0 ? safety : plain(null)),
        section('limitations', 'Limitations', limitations),
        section('refinements', 'Sathi’s suggestions (optional)', refinements),
        section('readiness', 'Research readiness', [{ text: `${FIS_WORDS.en.readiness[stage]} — a methodological status, not validity. No scores.` }]),
        section('integrity', 'Data integrity', [{ text: integrity }]),
        section('literature', 'Literature', [{ text: p?.literature ?? FIS_LITERATURE_LINE }]),
        ...(others.length > 0 ? [section('others', 'Other recorded answers', others.map(a => ({
            label: a.question ? localiseBankQuestions([a.question], null, 'en')[0].text : a.key, text: saidWords(a),
        })))] : []),
    ];
}

/** The sheet's source for an experiment as this phone knows it. */
export function protocolSourceOfExperiment(e: LocalExperiment, today: string, contributor: string | null): ProtocolSource {
    const waiting: ProtocolAnswer[] = (e.waitingAnswers ?? []).map(a => ({ key: a.key, mode: 'voiceKept', text: '', question: a.question, atUtc: '' }));
    const recorded: ProtocolAnswer[] = e.answers.map(a => ({ key: a.answer.key, mode: a.answer.mode, text: a.answer.text, question: a.question, atUtc: a.answeredAtUtc }));
    return {
        ideaText: e.ideaText, draft: e.version, versionNo: e.versionNo, startKind: e.startKind, status: e.status, startDate: e.startDate, today,
        answers: e.answersReadable ? [...recorded, ...waiting] : null, observations: e.observations, contributor,
    };
}

/** The sheet's source for the draft on the creation deck's review card: nothing is confirmed or observed yet. */
export function protocolSourceOfDeck(
    row: Pick<FisDraftRow, 'ideaText' | 'draft' | 'startKind' | 'questions' | 'answers' | 'updatedAt'>, today: string, contributor: string | null,
): ProtocolSource {
    return {
        ideaText: row.ideaText, draft: row.draft, versionNo: 0, startKind: row.startKind, status: 'idea', startDate: null, today,
        answers: row.answers.map(a => ({ key: a.key, mode: a.mode, text: a.text, question: row.questions.find(q => q.key === a.key) ?? null, atUtc: row.updatedAt })),
        observations: [], contributor,
    };
}
