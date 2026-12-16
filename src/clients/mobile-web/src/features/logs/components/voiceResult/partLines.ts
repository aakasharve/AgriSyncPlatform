/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: R15 (founder 16 Dec 2026: "plus one sign are being shown there. I don't want like that. Add whatever possible into one line");
 * extracted for R16 lane L1 (P5) so "आजचा आढावा" reads a part EXACTLY as the saved screen's rows do (`SavedPartsGrid`): ONE line per part, a
 * machine's money with the machine (that is already in the machine entry, `partEntriesOf`), इतर खर्च the rest, every item written out once, no "+N".
 * Pure; nothing is added up or worked out (P4).
 */
import { savedWords } from '../voiceFlowV2/savedCopy';
import { labourShownOf, type LabourCard } from './labourParts';
import { entryText } from './partNames';
import type { BlockerEntry, PartEntry, PartKey } from './resultModel';

/** Everything a part holds, each once, in one line: "माती लावणे, सऱ्या सोडणे". */
export const oneLine = (texts: readonly string[]): string => [...new Set(texts.map(t => t.trim()).filter(Boolean))].join(', ');

/** The entries the server verified when it has any (an unverified one is never a plain fact), else all of them, as recorded. */
export const shownOf = <T extends { verified: boolean }>(entries: readonly T[]): readonly T[] => (entries.some(e => e.verified) ? entries.filter(e => e.verified) : entries);

/**
 * A part's value line and, for labour said in parts (R14 A1c), the job cards. On the saved screen the cards are drawn under the line; where there is room
 * for one line only (`partLineOf`) they follow the total in it.
 */
export function partValueOf(entries: readonly PartEntry[], key: PartKey, language: string | null | undefined): { text: string; cards: readonly LabourCard[] } {
    const inParts = key === 'labour' ? labourShownOf(entries) : null;
    if (inParts) {
        return { text: oneLine([inParts.total ? savedWords(language).labourTotal(inParts.total) : '', ...shownOf(inParts.others).map(e => entryText(e, language, true))]), cards: inParts.cards };
    }
    return { text: oneLine(shownOf(entries).map(e => entryText(e, language, true))), cards: [] };
}

/** One part's whole reading in ONE line (the total, the cards, the rest), the saved screen's words. */
export function partLineOf(entries: readonly PartEntry[], key: PartKey, language: string | null | undefined): string {
    const { text, cards } = partValueOf(entries, key, language);
    const SW = savedWords(language);
    return oneLine([text, ...cards.map(card => (card.count ? SW.labourPartLine(card.count, card.work) : card.work))]);
}

/** The stoppage line: every stoppage he told, each once (the same words from the disturbance and the water row read once). */
export const blockersLineOf = (blockers: readonly BlockerEntry[]): string => oneLine(shownOf(blockers).map(b => b.value ?? b.quote ?? ''));
