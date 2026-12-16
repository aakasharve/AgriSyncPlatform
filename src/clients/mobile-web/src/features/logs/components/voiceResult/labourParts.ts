/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: R14-TEST-BUILD-REVIEW-REPAIR-PLAN-2026-12-14 (A1c, design A0 §m) - how the labour part reads a record whose labour was said
 * in parts. Pure; nothing is added up anywhere (P4, P7):
 *   - a row WITH parts (A1a: "15 जण होती. त्यातल्या 5 जणांनी ... 10 जणांनी ..."): the total is that row's own count, as he said it,
 *     and one job card per part (round 1, answer 1 = B);
 *   - two or more rows and none with parts (parts said with no total, round 2 card 4 = B): no total, one job card per row;
 *   - one row without parts, or a row with a men / women split: `null`, so the part reads as it always did.
 * A card's job is the part's own job title in this language; for a row, the crop work whose own words lie inside the row's words
 * (A1a's rule r4; the row's `activity` is the parser's English labour code and is never shown); else his own words, in quotes.
 * Cards keep the record's order, which is the order he said them. Digits in the screen's language (`digitsFor`).
 */
import { partsFrom } from '../../../../domain/logs/labourParts';
import type { LabourEvent } from '../../../../types';
import { workTypeNameIn } from '../../../../shared/names/namesIn';
import { digitsFor } from '../../../../shared/utils/marathiDigits';
import type { PartEntry } from './resultModel';

/** One job card: how many (as he said, in the screen's digits; `null` = no number said) and their job (never empty). */
export interface LabourCard { count: string | null; work: string }

/** The labour part of ONE record, read in parts. `rowIds`: the labour rows it stands for. */
export interface LabourPartsView { total: string | null; cards: LabourCard[]; rowIds: string[] }

type Row = Pick<LabourEvent, 'id' | 'count' | 'maleCount' | 'femaleCount' | 'sourceText' | 'parts'>;
type CropWork = { title?: string; sourceText?: string };

const positive = (n: unknown): n is number => typeof n === 'number' && n > 0;
const LATIN = /[A-Za-z]/;
/** Words compared as the server compares them (`LabourPartsGuard.Plain`): lower case, letters / digits / marks, one space between. */
const plain = (text: string | undefined): string => (text ?? '').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
const quoted = (text: string | undefined): string => { const t = (text ?? '').trim(); return t ? `“${t}”` : ''; };

/** r4: the Marathi title of the first crop work whose own words lie, whole words, inside these words. */
function titleWithin(words: string | undefined, cropActivities: readonly CropWork[]): string {
    const within = ` ${plain(words)} `;
    for (const a of cropActivities) {
        const title = (a.title ?? '').trim();
        const own = plain(a.sourceText);
        if (title && !LATIN.test(title) && own && within.includes(` ${own} `)) return title;
    }
    return '';
}

export function labourPartsView(rows: readonly Row[], cropActivities: readonly CropWork[], language: string | null | undefined): LabourPartsView | null {
    const lang = language === 'en' ? 'en' : 'mr';
    // A split says WHO they were ("3 पुरुष · 2 महिला"): a card has no room for it, so such a record keeps its old reading.
    if (rows.some(r => positive(r.maleCount) || positive(r.femaleCount))) return null;
    const num = (n: unknown): string | null => (positive(n) ? digitsFor(String(n), lang) : null);
    const jobIn = (title: string | undefined): string => workTypeNameIn(title, lang, { strict: true });
    const host = rows.find(r => partsFrom(r.parts).length > 0);
    const view: LabourPartsView | null = host
        ? {
            total: num(host.count),
            cards: partsFrom(host.parts).map(p => ({ count: num(p.count), work: jobIn(p.activity) || quoted(p.sourceText) })),
            rowIds: [host.id],
        }
        : rows.length >= 2
            ? {
                total: null,
                cards: rows.map(r => ({ count: num(r.count), work: jobIn(titleWithin(r.sourceText, cropActivities)) || quoted(r.sourceText) })),
                rowIds: rows.map(r => r.id),
            }
            : null;
    // A card that would say nothing at all: keep the old reading rather than draw an empty card.
    return view && view.cards.every(c => c.count || c.work) ? view : null;
}

/**
 * What the labour part shows from its entries: the first record read in parts, the entries left out of it (`others`, written out
 * after it since R15: no "+N", founder 16 Dec) and how many they are (`more`).
 */
export interface LabourShown { total: string | null; cards: LabourCard[]; more: number; others: PartEntry[] }

export function labourShownOf(entries: readonly PartEntry[]): LabourShown | null {
    const host = entries.find(e => e.labourParts);
    if (!host?.labourParts) return null;
    const inView = (e: PartEntry): boolean => e.logId === host.logId && !!e.labourParts;
    const others = entries.filter(e => !inView(e));
    return { total: host.labourParts.total, cards: host.labourParts.cards, more: others.length, others };
}
