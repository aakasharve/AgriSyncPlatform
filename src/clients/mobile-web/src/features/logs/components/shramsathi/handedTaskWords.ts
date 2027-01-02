/**
 * spec: r18-build-plan-2026-12-31 (F9) — the words of the saved screen's "हे काम तुम्हाला दिलं होतं" card, one language at a time
 * (Marathi mode: Marathi only; English mode: English only). Marathi: the founder's brief for F9 (FOUNDER), the rest PROPOSED.
 */
import { digitsFor } from '../../../../shared/utils/marathiDigits';
import type { HandedTaskSource } from '../../../plannedWork/data/handedTaskAnswers';

export interface HandedTaskWords {
    title: string;
    sub: string;
    source: Record<HandedTaskSource, string>;
    /** When it was due, against today: 0 = today, 1 = yesterday, n = n days ago, -1 = tomorrow. */
    due: (daysAgo: number) => string;
    marked: string;
    undo: string;
    /** The undo is on this phone, not yet answered by the server. */
    remembered: string;
    undoWaiting: string;
    /** The server answered the undo: the task is pending again. */
    pendingAgain: string;
}

const mr: HandedTaskWords = {
    title: 'हे काम तुम्हाला दिलं होतं', // FOUNDER
    sub: 'तुम्ही सांगितलेलं काम बाकी कामांमध्ये सापडलं', // FOUNDER
    source: { schedule: 'शेड्यूलमधून', planning: 'नियोजनातून', note: 'मागच्या नोंदीतून' }, // FOUNDER
    due: daysAgo => (daysAgo <= -1 ? 'उद्याचं काम' // PROPOSED
        : daysAgo === 0 ? 'आजचं काम' // FOUNDER
            : daysAgo === 1 ? 'कालचं काम' // PROPOSED
                : `${digitsFor(daysAgo, 'mr')} दिवसांपूर्वीचं काम`), // PROPOSED
    marked: 'हे बाकी होतं, म्हणून पूर्ण झालं अशी खूण केली.', // FOUNDER
    undo: 'नाही, हे काम अजून बाकी आहे', // FOUNDER
    remembered: 'लक्षात ठेवलं', // REUSED (the phone's own claim)
    undoWaiting: 'हे काम पुन्हा बाकी म्हणून ठेवलं जाईल.', // PROPOSED
    pendingAgain: 'हे काम पुन्हा बाकी आहे.', // PROPOSED
};

const en: HandedTaskWords = {
    title: 'This work was given to you', // PROPOSED (English)
    sub: 'The work you told was found among the pending work', // PROPOSED (English)
    source: { schedule: 'From the schedule', planning: 'From the plan', note: 'From an earlier note' }, // PROPOSED (English)
    due: daysAgo => (daysAgo <= -1 ? "Tomorrow's work" : daysAgo === 0 ? "Today's work" : daysAgo === 1 ? "Yesterday's work" : `Work from ${daysAgo} days ago`),
    marked: 'It was pending, so it was marked done.', // PROPOSED (English)
    undo: 'No, this work is still pending', // PROPOSED (English)
    remembered: 'Kept on this phone', // PROPOSED (English)
    undoWaiting: 'This work will be kept as pending again.', // PROPOSED (English)
    pendingAgain: 'This work is pending again.', // PROPOSED (English)
};

export const handedTaskWords = (language?: string | null): HandedTaskWords => (language === 'en' ? en : mr);
