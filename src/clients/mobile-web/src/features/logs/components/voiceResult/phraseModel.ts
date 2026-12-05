/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I13) — finding an item's phrase in his words. Pure.
 * A phrase is VERIFIED only when the server did not flag it and it is found word for word in his transcript (P4).
 * `resultModel.ts` re-exports the functions, so importers keep importing them from there.
 */

export interface Sourced { sourceText?: string; provenanceVerified?: boolean }

/** Spacing and punctuation his words and an item's phrase may differ by — never a letter or a digit. */
const SKIP = /[\s.,!?;:।॥"'“”‘’()[\]{}\-–—…]/;

/**
 * Where an item's phrase sits in his words, comparing letters only: case, spacing and punctuation aside (lane L6b
 * fix — the parser's `sourceText` can drop a comma or a full stop, or start a sentence in lower case).
 */
export function findPhrase(transcript: string, phrase: string): { start: number; end: number } | null {
    const at: number[] = [];
    let flat = '';
    for (let i = 0; i < transcript.length; i += 1) {
        if (SKIP.test(transcript[i])) continue;
        flat += transcript[i].toLowerCase();
        at.push(i);
    }
    const needle = [...phrase].filter(ch => !SKIP.test(ch)).join('').toLowerCase();
    const hit = needle ? flat.indexOf(needle) : -1;
    return hit < 0 ? null : { start: at[hit], end: at[hit + needle.length - 1] + 1 };
}

/** A gap the parser left inside a phrase ("कराटे 250 ml ... फवारलं"): two or more dots, or the ellipsis character. */
const GAP = /\.{2,}|…/;

/**
 * Where an item's phrase sits in his words when the parser wrote it WITH a gap: the words on either side of the dots are his, the words
 * between were left out. Each fragment must be found in his words (letters only, like `findPhrase`) IN ORDER; one that is missing or out
 * of order means the phrase is not verified and nothing is marked (P4). A phrase with no gap is one span, as before.
 */
export function phraseSpans(transcript: string, phrase: string): Array<{ start: number; end: number }> | null {
    const at: number[] = [];
    let flat = '';
    for (let i = 0; i < transcript.length; i += 1) {
        if (SKIP.test(transcript[i])) continue;
        flat += transcript[i].toLowerCase();
        at.push(i);
    }
    const needles = phrase.split(GAP).map(f => [...f].filter(ch => !SKIP.test(ch)).join('').toLowerCase()).filter(Boolean);
    if (needles.length === 0) return null;
    const spans: Array<{ start: number; end: number }> = [];
    let from = 0;
    for (const needle of needles) {
        const hit = flat.indexOf(needle, from);
        if (hit < 0) return null;
        spans.push({ start: at[hit], end: at[hit + needle.length - 1] + 1 });
        from = hit + needle.length;
    }
    return spans;
}

/** The item's phrase as HIS words, one string per fragment (one when it has no gap): ONLY when it is verified and found in his transcript. */
export function verifiedParts(item: Sourced, transcript: string | undefined): string[] | undefined {
    const phrase = item.sourceText?.trim();
    if (!phrase || item.provenanceVerified === false || !transcript) return undefined;
    const spans = phraseSpans(transcript, phrase);
    return spans ? spans.map(s => transcript.slice(s.start, s.end)) : undefined;
}

/**
 * The item's phrase, ONLY when it is verified and found in his transcript — returned as HIS words (the transcript's
 * own stretch), so the mark lands exactly on what he said. A phrase with a gap reads "A … B".
 */
export function verifiedPhrase(item: Sourced, transcript: string | undefined): string | undefined {
    return verifiedParts(item, transcript)?.join(' … ');
}
