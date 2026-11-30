// spec: farmer-experiments-fis-2026-11-30 (Task P3; prototype v3-act.js answer()) - one answer can also answer a later question.
//
// When the farmer answers question Q, every `fills` entry of Q whose cue is in his words fills the named question `auto` (आधीच्या उत्तरातून), WITH HIS
// OWN WORDS and `fromKey: Q` - nothing is invented. "माहीत नाही" (unknown) and "सोडा" (skip) never fill. An answer he gave himself is never overwritten;
// an earlier `auto` fill is refreshed. Pure: returns the new answer list.
import type { FisAnswerType, FisQuestionType } from '../../../../../../../sync-contract/schemas/payloads/_fis.zod';

const normal = (text: string): string => text.normalize('NFC').toLowerCase();

export function applyFills(questions: readonly FisQuestionType[], answers: readonly FisAnswerType[], answered: FisAnswerType): FisAnswerType[] {
    const out = new Map<string, FisAnswerType>(answers.map(a => [a.key, a]));
    out.set(answered.key, answered);
    const question = questions.find(q => q.key === answered.key);
    if (question && answered.mode !== 'unknown' && answered.mode !== 'skip' && answered.text.trim().length > 0) {
        const said = normal(answered.text);
        for (const fill of question.fills) {
            if (!fill.cues.some(cue => said.includes(normal(cue)))) continue;
            if (!questions.some(q => q.key === fill.key)) continue;
            const existing = out.get(fill.key);
            if (existing && existing.mode !== 'auto') continue;
            out.set(fill.key, { key: fill.key, text: answered.text, mode: 'auto', fromKey: answered.key });
        }
    }
    // in the order of the questions; an answer to a question not in the list keeps its place at the end
    const order = new Map(questions.map((q, i) => [q.key, i]));
    return [...out.values()].sort((a, b) => (order.get(a.key) ?? Infinity) - (order.get(b.key) ?? Infinity));
}

/** The first question with no answer yet (an auto fill counts as answered, so its card is skipped), or null when all are answered. */
export function nextUnanswered(questions: readonly FisQuestionType[], answers: readonly FisAnswerType[]): FisQuestionType | null {
    const done = new Set(answers.map(a => a.key));
    return questions.find(q => !done.has(q.key)) ?? null;
}
