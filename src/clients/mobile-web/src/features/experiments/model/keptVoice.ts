// spec: farmer-experiments-fis-2026-11-30 (register S2; P9 never block) - a creation question answered by voice that is not written down yet.
//
// Such a question counts as answered by him: it is never asked again, another answer's fill never takes its place, and when its words are heard they
// become his answer (and may fill later questions, but never the one he is looking at). Pure: no store, no clock.
import type { FisAnswerType, FisQuestionType } from '../../../../../../../sync-contract/schemas/payloads/_fis.zod';
import type { FisDraftRow, FisPendingAiRow } from '../../../infrastructure/storage/experimentRows';
import { applyFills } from './answerFills';

const ANSWER_MAX = 600;

type DeckLike = Pick<FisDraftRow, 'questions' | 'answers' | 'keptVoice'>;

/** The first question with no answer and no kept voice answer, or null. */
export function nextOpenQuestion(questions: readonly FisQuestionType[], answers: readonly FisAnswerType[], kept: readonly string[] = []): FisQuestionType | null {
    const done = new Set([...answers.map(a => a.key), ...kept]);
    return questions.find(q => !done.has(q.key)) ?? null;
}

/** The answers after one of his answers: its old fills dropped, its new fills made - never onto a kept voice answer, and never onto `except`. */
export function answersAfter(
    questions: readonly FisQuestionType[], answers: readonly FisAnswerType[], answered: FisAnswerType, kept: readonly string[], except: string | null = null,
): FisAnswerType[] {
    const before = answers.filter(a => !(a.mode === 'auto' && a.fromKey === answered.key));
    return applyFills(questions, before, answered)
        .filter(a => !(a.mode === 'auto' && a.fromKey === answered.key && (kept.includes(a.key) || a.key === except)));
}

/** The question on the creation deck's screen now (the deck keeps `stage` and `editKey` on the same row), or null. */
export function onScreenKey(row: DeckLike): string | null {
    const place = row as { stage?: string; editKey?: string | null };
    if (place.stage !== 'q') return null;
    return place.editKey ?? nextOpenQuestion(row.questions, row.answers, row.keptVoice)?.key ?? null;
}

/** The newest clip row of one kept question. */
const newestFor = (rows: readonly FisPendingAiRow[], key: string): FisPendingAiRow | null =>
    rows.filter(r => r.kind === 'answer' && r.answer?.question.key === key).sort((a, b) => (b.id ?? 0) - (a.id ?? 0))[0] ?? null;

/**
 * The row with every kept answer whose words have been heard (its newest clip row is `done` and holds words). The same row comes back when there
 * is nothing new, so applying it twice changes nothing.
 */
export function withHeardAnswers<R extends DeckLike>(row: R, rows: readonly FisPendingAiRow[]): R {
    let out = row;
    for (const key of row.keptVoice ?? []) {
        const heard = newestFor(rows, key);
        if (!heard || heard.status !== 'done' || !heard.said) continue;
        const kept = (out.keptVoice ?? []).filter(k => k !== key);
        const answered: FisAnswerType = { key, text: heard.said.slice(0, ANSWER_MAX), mode: 'voice' };
        out = { ...out, keptVoice: kept, answers: answersAfter(out.questions, out.answers, answered, kept, onScreenKey(out)) };
    }
    return out;
}
