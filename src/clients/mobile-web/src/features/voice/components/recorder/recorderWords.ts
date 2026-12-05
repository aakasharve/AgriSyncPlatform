/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I12, PLR-D5) — every word the mic card says.
 *
 * Plain Marathi only, whatever the app's language (founder rule 2026-10-25: no English on the
 * farmer's log screens). Three kinds, kept apart on purpose:
 *   - the FOUNDER'S OWN words (2026-10-24, kept exactly as he said them);
 *   - EXISTING approved strings from `i18n/translations.ts` (read with `t(key, 'mr')`);
 *   - PROPOSED words, each marked `// PROPOSED (Marathi)`, shown in the preview but not yet ruled.
 */
import { t } from '../../../../i18n/translations';
import { OFFLINE_DAY_REFUSED_MESSAGE, OFFLINE_NOT_KEPT_MESSAGE, OFFLINE_SAVED_MESSAGE } from '../../../../infrastructure/ai/offlineVoiceQueue';
import { ONLINE_KEPT_MESSAGE, isKeptMessage } from '../../../../infrastructure/voice/keptForLater';
import { NOTHING_HEARD_ANSWER } from '../../../../core/domain/helpers/nothingHeardAnswer';
import { ERROR_WORDS, errorKindOf } from '../../../../shared/names/errorWords';
import { voiceFlowWords } from '../../flowV2/voiceFlowWords';
import { digitsFor } from '../../../../shared/utils/marathiDigits';

/** The founder's own sentence for the idle mic (2026-10-24). It replaces "नोंद सुरू करा" on this screen. */
export const MIC_INSTRUCTION = 'हिरव्या रंगाचा माइक चे बटन एकदा दाबून बोलायला सुरवात करा';

export const REC_WORDS = {
    /** The founder's own words for cancel (PLR-D5, set well apart from stop). */
    cancel: 'काही चुकीचे बोलले गेले असेल तर रद्द करा',
    /** The founder's own text, with standard spelling and full stops (MicRecorderUI, 2026-10-24). */
    stopHint: 'सर्व कामे व्यवस्थित सांगून झाली असतील तरच लाल बटन दाबा. तोपर्यंत सविस्तर बोलत राहा. श्रम सफल तुमचे शेत अजून नीट समजून घेऊ शकतो.',
    // PROPOSED (Marathi) — dismisses the stop hint.
    gotIt: 'समजलं',
    // PROPOSED (Marathi) — said for a moment after cancel, so he knows the recording is gone.
    cancelled: 'बोलणं रद्द केलं',
    // PROPOSED (Marathi) — shown instead of an English error from the parse service.
    genericError: 'काहीतरी चुकलं. पुन्हा बोलून पाहा किंवा लिहून सांगा.',
    /** Existing approved strings. */
    listening: t('logPage.listening', 'mr'),
    tapToStop: t('voice.tapToStop', 'mr'),
    checkInput: t('voice.checkInput', 'mr'),
    selectCropFirst: t('voice.selectCropFirst', 'mr'),
    autoStopping: (secondsLeft: number) => t('voice.autoStopping', 'mr').replace('{seconds}', String(secondsLeft)),
    /**
     * The mic's OWN failures, in Marathi whatever the app language (I12-V1-m3). The technical cause
     * (NotReadableError, no-mediaDevices, ...) is NOT appended to the words any more: it travels on
     * the error box as `data-error-code` and in the console, where a diagnosis can read it.
     */
    micError: t('voice.micError', 'mr'),
    micDenied: t('voice.micDeniedTypeInstead', 'mr'),
} as const;

/** The stop hint appears after this many seconds of speaking and stays this long unless dismissed. */
export const STOP_HINT_AFTER_SEC = 10;
export const STOP_HINT_FOR_SEC = 16;
/**
 * The recorder's ONE length limit, read by both recorders (`AudioRecorder`, `AudioRecorderStreaming`), and the
 * countdown that announces it. The countdown says "{n} सेकंदात आपोआप थांबेल", so the stop must be real (P5).
 *
 * Register F18 / lane V-1: the founder wants "a minute to as long as you want" — 10 minutes now. The path behind the
 * mic takes it: the server cuts a recording longer than 28 s into pieces of at most 25 s for Sarvam's speech-to-text
 * (30 s per request), all or nothing; it writes the transcript itself instead of asking the structurer to repeat it,
 * and sends an explicit answer budget.
 *
 * Founder 4 Dec 2026 (test-build repair 03/05): this is the recording's LENGTH LIMIT, the only thing besides his Stop or
 * cancel that ends a recording. It has nothing to do with silence or inactivity (`voiceTimeouts`). Why not longer: the
 * server declares a 10-minute session ceiling (`AiEndpoints.MaxVoiceSessionDurationMs` = 600000), and 619 s is the
 * longest recording measured end to end (31 Oct). Its other limits are higher: 15 minutes for the speech-to-text split
 * (`AudioSplitter.MaxSplitSeconds`) and 12 MB of audio. It is never silent: the warning stands for the whole last
 * minute (`RecordingLimit`), and the screen after stop says that the limit ended it.
 */
export const AUTO_STOP_SEC = 600;
export const AUTO_STOP_WARN_SEC = AUTO_STOP_SEC - 60;

/** Test-build repair 03 — the words round the length limit, in his language (PROPOSED, both). */
export const limitWords = (language?: string | null): { near: string; sayRest: string; reached: string } => {
    const minutes = String(Math.round(AUTO_STOP_SEC / 60));
    if (language === 'en') {
        return {
            near: `The ${minutes}-minute limit of one recording is near`,
            sayRest: 'Say the rest now. All you have said is taken.',
            reached: `The ${minutes}-minute limit ended the recording. All you said up to here is taken.`,
        };
    }
    const n = digitsFor(minutes, 'mr');
    return {
        near: `एका रेकॉर्डिंगची ${n} मिनिटांची मर्यादा जवळ आली`,
        sayRest: 'बाकी आत्ताच सांगा. इथपर्यंत सांगितलेलं सगळं घेतलं जाईल.',
        reached: `${n} मिनिटांची मर्यादा झाली म्हणून रेकॉर्डिंग थांबलं. इथपर्यंत सांगितलेलं सगळं घेतलं आहे.`,
    };
};

/** Voice repair round 2 — what is said when sound stops reaching us, and on the screen after Stop (all PROPOSED, both languages). */
export const captureWords = (language?: string | null) => (language === 'en'
    ? {
        lostTitle: 'Sound has stopped',
        lostBody: 'The microphone has stopped. What you say now is not recorded.',
        deadBody: 'The microphone is off. What you say now is not recorded.',
        cutTitle: 'Sound stopped for a while',
        cutBody: 'It is listening again. What you said in between is missing.',
        hiddenTitle: 'The app went to the background',
        hiddenBody: 'What you said in that time may be missing.',
        kept: (clock: string) => `Your talk up to here (${clock}) is on the phone.`,
        clockStopped: 'The clock has stopped',
        send: 'Send only this',
        again: 'Cancel and say it again',
        sentCut: 'This recording was cut: not all you said is in it. Say the rest again.',
        sentMaybeCut: 'The app went to the background while recording: some of your talk may be missing. Check, and say what is left.',
    }
    : {
        lostTitle: 'आवाज बंद झाला',
        lostBody: 'माइक थांबला आहे. आता बोललेलं नोंद होत नाही.',
        deadBody: 'माइक बंद झाला. आता बोललेलं नोंद होत नाही.',
        cutTitle: 'मध्ये आवाज बंद झाला होता',
        cutBody: 'आता पुन्हा ऐकतोय. मधलं बोलणं आलेलं नाही.',
        hiddenTitle: 'ॲप मागे गेलं होतं',
        hiddenBody: 'तेवढ्या वेळाचं बोलणं आलं नसेल.',
        kept: (clock: string) => `इथपर्यंतचं बोलणं (${clock}) फोनमध्ये आहे.`,
        clockStopped: 'घड्याळ थांबलं आहे',
        send: 'इतकंच पाठवा',
        again: 'रद्द करून पुन्हा बोला',
        sentCut: 'हे रेकॉर्डिंग तुटलं होतं: सगळं बोलणं यात आलेलं नाही. राहिलेलं पुन्हा सांगा.',
        sentMaybeCut: 'रेकॉर्डिंग चालू असताना ॲप मागे गेलं होतं: काही बोलणं राहिलं असेल. तपासा आणि राहिलेलं सांगा.',
    });

/** S7 (4 Dec 2026) — what is said when nothing was heard in a recording, so it was not sent (all PROPOSED, both languages). */
export const nothingHeardWords = (language?: string | null) => (language === 'en'
    ? {
        title: 'Nothing was heard',
        notSent: 'This recording was not sent to be understood.',
        kept: 'Your voice is kept on this phone: Setup › Voice notes.',
        notKept: 'This voice was not kept on the phone: it is gone if you leave this screen.',
        again: 'Speak again',
        send: 'Send it anyway',
    }
    : {
        title: 'काही ऐकू आलं नाही',
        notSent: 'हे रेकॉर्डिंग समजून घेण्यासाठी पाठवलं नाही.',
        kept: 'तुमचा आवाज फोनमध्ये जतन आहे: सेट-अप केंद्र › आवाज नोंदी.',
        notKept: 'हा आवाज फोनमध्ये जतन झाला नाही: हा पडदा सोडला तर तो जाईल.',
        again: 'पुन्हा बोला',
        send: 'तरीही पाठवा',
    });

/** S7 — the same, as one line, where a screen has room for no card (the planning mics): reuses the words above. */
export const nothingHeardLine = (language?: string | null): string => {
    const words = nothingHeardWords(language);
    return `${words.title}. ${words.kept}`;
};

/**
 * A recording of AT LEAST this many seconds is uploaded as the recorder encoded it while he spoke (`encodedLive`), not
 * re-encoded after the stop. Lane V-1 set it to 60: the re-encode plays the sound through the browser in real time
 * (`SegmentCompressor`), so a 10-minute recording waited about 10 minutes after the stop, twice over (once more in the
 * upload preparation), and a phone that slept meanwhile could cut it short. Phase A (voice-instant-phase-a-2026-11-23,
 * founder 2026-11-24: "the user should not wait for processing") sets it to 0, because a 30-second note waited 30
 * seconds the same way: every recording now goes the live way. Consequence, accepted (decision A-1): a short note is no
 * longer silence-trimmed on the phone (about 90 KB for 30 s at 24 kbps). The post-stop encode stays in place for the
 * recorder that has no live encoder to use.
 */
export const LIVE_ENCODE_AFTER_SEC = 0;

/**
 * Lane RF2 fix pass (review B004) — the two offline outcomes the parse reports as stable codes, in his language (the
 * one place the recorder follows the app's language: the old English toast reached a Marathi screen).
 */
const OFFLINE_WORDS: Record<string, { mr: string; en: string }> = {
    [OFFLINE_SAVED_MESSAGE]: {
        // Lane OF (founder D-59) — and where it now waits, with a number: सेट-अप केंद्र › आवाज नोंदी.
        mr: 'आवाज फोनमध्ये सुरक्षित आहे. अजून समजलेलं नाही — चांगलं इंटरनेट मिळाल्यावर साथी समजून घेईल. सेट-अप केंद्र › आवाज नोंदी इथे दिसेल.', // PROPOSED (Marathi)
        en: 'Your voice is safe on this phone. It is not understood yet — Sathi will understand it once the internet is good. It waits in Setup › Voice notes.', // PROPOSED (English)
    },
    // Lane OF fix pass 1 (H1, L4): the day he chose could not be used (unreadable, or after today): nothing kept.
    [OFFLINE_DAY_REFUSED_MESSAGE]: {
        mr: 'हा दिवस वापरता आला नाही — आत्ता काहीही ठेवलं नाही. दिवस पुन्हा निवडून सांगा.', // PROPOSED (Marathi)
        en: 'This day could not be used — nothing was kept. Choose the day again and say it.', // PROPOSED (English)
    },
    [OFFLINE_NOT_KEPT_MESSAGE]: {
        mr: 'बदल सांगायला इंटरनेट लागतं. आत्ता काहीही ठेवलं नाही — इंटरनेट आलं की पुन्हा सांगा.', // PROPOSED (Marathi)
        en: 'A change needs the internet. Nothing was kept — say it again when you are online.', // PROPOSED (English)
    },
    // voice-instant-phase-a (P4): the server failed while he was online; his words are kept and will be understood.
    // One sentence in both screens: the old one here, the v2 flow's from `voiceFlowWords.keptForLater` (the same words).
    [ONLINE_KEPT_MESSAGE]: {
        mr: 'आवाज जतन आहे — साथी थोड्या वेळात समजून घेईल', // PROPOSED (Marathi)
        en: 'Your voice is kept — Sathi will understand it shortly', // PROPOSED (English)
    },
};

/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 — the two "kept" outcomes when he TYPED: never "your voice" about
 * words he wrote. Typed offline words wait in the same place: आवाज नोंदी lists every waiting parse job, typed ones too.
 */
const TYPED_KEPT_WORDS: Record<string, { mr: string; en: string }> = {
    [OFFLINE_SAVED_MESSAGE]: {
        mr: 'तुम्ही लिहिलेलं फोनमध्ये सुरक्षित आहे. अजून समजलेलं नाही — चांगलं इंटरनेट मिळाल्यावर साथी समजून घेईल. सेट-अप केंद्र › आवाज नोंदी इथे दिसेल.', // PROPOSED (Marathi)
        en: 'What you typed is safe on this phone. It is not understood yet — Sathi will understand it once the internet is good. It waits in Setup › Voice notes.', // PROPOSED (English)
    },
    [ONLINE_KEPT_MESSAGE]: {
        mr: 'तुम्ही लिहिलेलं जतन आहे — साथी थोड्या वेळात समजून घेईल', // PROPOSED (Marathi)
        en: 'What you typed is kept — Sathi will understand it shortly', // PROPOSED (English)
    },
};

const DEVANAGARI = /[ऀ-ॿ]/;
// PROPOSED (English) — the English twin of REC_WORDS.genericError (spec I18: no Marathi line in English mode).
const GENERIC_ERROR_EN = 'Something went wrong. Speak again or type it.';
/**
 * An error the farmer can read, in his language (spec I18 — no server English in Marathi mode, no Marathi in English
 * mode): the offline outcomes; a known error CODE as its plain sentence (`shared/names/errorWords`); a Marathi
 * message as it is in Marathi mode; anything else the plain line for the recorder.
 */
export const readableError = (message: string, language?: string | null, typed = false): string => {
    if (message === NOTHING_HEARD_ANSWER) return nothingHeardWords(language).title; // S7: never the code, never "something went wrong"
    const offline = (typed ? TYPED_KEPT_WORDS[message] : undefined) ?? OFFLINE_WORDS[message];
    const en = language === 'en';
    if (offline) return en ? offline.en : offline.mr;
    const kind = errorKindOf(message);
    if (kind !== 'generic') return ERROR_WORDS[kind][en ? 'en' : 'mr'];
    if (!en && DEVANAGARI.test(message)) return message;
    return en ? GENERIC_ERROR_EN : REC_WORDS.genericError;
};

/**
 * spec I18 — the countdown in his language (the approved `voice.autoStopping` in both): "30 सेकंदात आपोआप थांबेल…" /
 * "Auto-stopping in 30s…". `REC_WORDS.autoStopping` stays the Marathi line.
 */
export const autoStoppingIn = (secondsLeft: number, language?: string | null): string =>
    t('voice.autoStopping', language === 'en' ? 'en' : 'mr').replace('{seconds}', String(secondsLeft));

export const formatClock = (s: number): string => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

/**
 * voice-instant-phase-a (P4) — the calm note when the parse says "kept, will be understood shortly": the line to show
 * (the v2 flow's own words in the v2 flow, `readableError`'s in the old screen), or null for anything else (an error
 * stays an error). The face draws it as a status, never in the red error box.
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 — `kept` is what the voice hook knows about this input (`keptInput`).
 * In the v2 flow, "kept offline" becomes the calm note too, but only once it is really written on this phone; without
 * that it stays as before. Words he typed are never called his voice.
 */
export const keptNoteOf = (
    message: string | null | undefined, language?: string | null, flowV2 = false,
    kept: { typed: boolean; saved: boolean } | null = null,
): string | null => {
    if (!message) return null;
    if (!isKeptMessage(message) && !(flowV2 && kept?.saved && message === OFFLINE_SAVED_MESSAGE)) return null;
    return flowV2 && isKeptMessage(message) && !kept?.typed ? voiceFlowWords(language).keptForLater : readableError(message, language, kept?.typed);
};
