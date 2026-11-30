// spec: farmer-experiments-fis-2026-11-30 (Task P4) - the words of the story-deck kit (mic, keyboard, thinking card). Marathi is the prototype's
// (docs/prototypes/fis-v3/v3-app.js `vin`, `thinkCard`, `ACT.kbSave`), verbatim. Marathi mode is Marathi only, English mode is English only.
// No emoji, no "AI" wording: the helper is साथी / श्रम साथी.
import type { Language } from '../../../i18n/language';

export interface DeckWords {
    listening: string;
    stop: string;
    typeShort: string;
    typeAria: string;
    placeholder: string;
    cancel: string;
    keep: string;
    writeFirst: string;
    thinkTitle: string;
    swipeDown: string;
    sathiInitial: string;
}

const mr: DeckWords = {
    listening: 'ऐकतोय… झालं की थांबा',
    stop: 'थांबा',
    typeShort: 'लिहा',
    typeAria: 'लिहून सांगा',
    placeholder: 'इथे लिहा…',
    cancel: 'रद्द',
    keep: 'हे ठेवा',
    writeFirst: 'आधी काहीतरी लिहा.',
    thinkTitle: 'श्रम साथी समजून घेत आहे',
    swipeDown: 'खाली सरकवा',
    sathiInitial: 'सा',
};

// PROPOSED (English)
const en: DeckWords = {
    listening: 'Listening… tap stop when done',
    stop: 'Stop',
    typeShort: 'Type',
    typeAria: 'Type it instead',
    placeholder: 'Write here…',
    cancel: 'Cancel',
    keep: 'Keep this',
    writeFirst: 'Write something first.',
    thinkTitle: 'Shram Sathi is understanding',
    swipeDown: 'Swipe down',
    sathiInitial: 'S',
};

export const DECK_WORDS: Readonly<{ mr: DeckWords; en: DeckWords }> = Object.freeze({ mr, en });

/** One language at a time: English only when English was chosen, otherwise Marathi. */
export function deckWords(language?: Language | null): DeckWords {
    return language === 'en' ? en : mr;
}
