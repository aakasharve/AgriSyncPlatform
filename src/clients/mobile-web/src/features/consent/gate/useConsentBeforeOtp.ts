// spec: plr-d10-x1-consent-tick-on-phone-screen-2026-10-25; replaced by the permissions page in
// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane JOIN, V6c-A; R1 item 02).
//
// The consent step every phone-number screen shares: login (OTP and password), the QR join page and the joining
// flow's own number screen. Until 27 Nov it was one tick beside the number; it is now the ONE long permissions and
// privacy page (`features/consent/permissionsPage/PermissionsPage.tsx`), opened when he taps send.
//
// THE ORDER IS STILL THE WHOLE POINT. `recordIfNeeded()` is awaited BEFORE the SMS is asked for (`start-otp`) or the
// password sign-in is sent. It opens the page and settles only after his DELIBERATE tap at the end ("मी वाचलं, पुढे चला")
// and after the two legal records landed. If they cannot be written it rejects, the caller does not send, and the farmer
// stays on his number. "नको" rejects with `PermissionsDeclinedError`: nothing was saved, and the screen says nothing.
//
// CONSENT BELONGS TO THE PERSON LOGGING IN, NOT TO THE PHONE (founder), AND IS ASKED ONCE PER PERSON, ON ANY PHONE
// (spec: r14-test-build-review-repair-plan-2026-12-14 (B5); D-218, D-223, round 2 card 8 = B). Before the page, the number
// leaves the phone for ONE question only, `POST /user/auth/consent-check`: has the person this number names already agreed
// to a notice version this phone still accepts? The check stores nothing on the server, and the phone keeps no list of
// numbers (the server is the only record, P10). A yes skips the page and writes the version he agreed to as this phone's
// mark; no acceptance record and no switch choices are written, because nothing new was accepted. ANYTHING ELSE shows the
// page as before: no, an unknown number, a refusal, an error, an old server's 404 (P11), or no answer within 2 s. A
// different number on the same screen is checked again. While pilot codes are off the server answers no for every number,
// so the page shows once on each phone.
//
// ONE ACCEPTANCE, ONE SESSION ID; ONE TAP, ONE RECORD; THE DEVICE MARK ON DISK BEFORE THE NUMBER IS SENT (bounded to
// 2 s); AN ACCEPTANCE BELONGS TO THE NUMBER IT WAS GIVEN FOR - all exactly as the tick had them. A second tap on send
// while the page is open gets the same pending promise.
//
// THE TWO SWITCHES are held on the phone with the acceptance (`HeldSwitchChoicesStore`) and written after sign-in,
// each to its own record (`permissionsPage/heldSwitchChoices.ts`). They are not part of the two records written here.
//
// FIS R1 (D-207): THE THIRD SWITCH, reminders, is split off: the held server switches stay `{voicePlayback, improvement}`,
// and `reminders` is kept on the phone as his wish (`setReminderWish`). No OS prompt here - the phone's permission is
// asked later, in the experiment flow. The switches open OFF (7 Dec), so an OFF he left alone never turns off a wish
// already on this phone.

import { useRef, useState } from 'react';
import { useLanguage } from '../../../i18n/LanguageContext';
import { recordConsentGateAcceptance } from './consentGateApi';
import { rememberConsentGateAcceptanceForLinking } from './consentGateLinkReconciler';
import { mintPreRegistrationSessionId } from './consentAcceptance';
import { isStillCurrentNoticeVersion, markCoreConsentOnThisDevice } from '../separation/coreConsentGate';
import { ACCEPTED_NOTICE_VERSIONS_STILL_CURRENT, PAGE_NOTICE_VERSION, type NoticeLanguage } from './consentNotice';
import { checkConsentOnFile } from '../../auth/data/otpClient';
import { buildPermissionsPageAcceptance } from '../permissionsPage/permissionsPageNotice';
import type { SwitchChoices } from '../permissionsPage/PermissionsPage';
import { saveHeldSwitchChoices } from '../../../infrastructure/storage/HeldSwitchChoicesStore';
import { reminderWish, setReminderWish } from '../../experiments/reminders/reminderPermission';

/** He tapped "नको" on the permissions page: nothing was sent or saved. Not a failure to report. */
export class PermissionsDeclinedError extends Error {
    constructor() {
        super('The permissions page was declined; nothing was sent or saved.');
        this.name = 'PermissionsDeclinedError';
    }
}

export const isPermissionsDeclined = (error: unknown): boolean =>
    error instanceof PermissionsDeclinedError
    || (typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'PermissionsDeclinedError');

export interface ConsentBeforeOtp {
    /** `required` until an acceptance is recorded for the number on screen, then `passed`. */
    status: 'required' | 'passed';
    /** True while the acceptance is being written - the page's button and the send are held. */
    recording: boolean;
    /** True when the send may be tapped (the page opens from it). False only while an acceptance is being written. */
    canSend: boolean;
    /** The language the page is displayed in - what the record will say he read. */
    language: NoticeLanguage;
    /** The page is on screen. */
    pageOpen: boolean;
    /**
     * Resolves at once when this number already passed on this visit. Otherwise asks the server whether this number's
     * person already agreed: a yes resolves with no page. Anything else opens the page, and the call resolves once his
     * deliberate tap's two records landed; rejects with `PermissionsDeclinedError` on "नको", or with the write's error when
     * they did not land.
     */
    recordIfNeeded: () => Promise<void>;
    /** The page's green button. */
    accept: (choices: SwitchChoices) => void;
    /** The page's "नको" (and the phone's Back on the page). */
    decline: () => void;
    /** The page's मराठी / English switch: the app's language, so the whole screen follows it. */
    setLanguage: (language: NoticeLanguage) => void;
}

const toNoticeLanguage = (lang: string): NoticeLanguage => (lang === 'mr' ? 'mr' : 'en');

const MARK_WRITE_LIMIT_MS = 2000;
const normalizePhone = (phone: string): string => phone.replace(/\D+/g, '');

/** The device mark, bounded: a wedged IndexedDB must not hold him on his number (the voice guard then fails closed). */
const markWithinLimit = async (version: string): Promise<void> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        await Promise.race([
            markCoreConsentOnThisDevice(version),
            new Promise<void>((resolve) => { timer = setTimeout(resolve, MARK_WRITE_LIMIT_MS); }),
        ]);
    } finally {
        clearTimeout(timer);
    }
};

// spec: r14-test-build-review-repair-plan-2026-12-14 (B5) - the consent check before the page.
const CHECK_LIMIT_MS = 2000;
/** What the server takes as a number (`PhoneNumber.Create`: 10 to 12 digits). Anything else is not asked about. */
const CHECKABLE_NUMBER = /^\d{10,12}$/;

/**
 * The notice version the server says this number's person agreed to, when this phone still accepts it. `null` for
 * everything else: not on file, a version this phone no longer accepts, a refusal or error, no network, or no answer
 * within 2 s (the request is then aborted, and a late answer is ignored). Never throws.
 */
async function agreedVersionOnFile(number: string): Promise<string | null> {
    if (!CHECKABLE_NUMBER.test(number)) return null;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tooSlow = new Promise<null>((resolve) => {
        timer = setTimeout(() => { controller.abort(); resolve(null); }, CHECK_LIMIT_MS);
    });
    try {
        const agreed = await Promise.race([
            checkConsentOnFile(number, ACCEPTED_NOTICE_VERSIONS_STILL_CURRENT, controller.signal),
            tooSlow,
        ]);
        return typeof agreed === 'string' && isStillCurrentNoticeVersion(agreed) ? agreed : null;
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

interface PendingAsk {
    number: string;
    promise: Promise<void>;
    resolve: () => void;
    reject: (error: unknown) => void;
}

/** `phone` is the number on screen; an acceptance counts only for the number it was given for. */
export function useConsentBeforeOtp(phone = ''): ConsentBeforeOtp {
    const { language, setLanguage } = useLanguage();
    const [pageOpen, setPageOpen] = useState(false);
    const [recordedFor, setRecordedFor] = useState<string | null>(null);
    const [recording, setRecording] = useState(false);
    const pending = useRef<PendingAsk | null>(null);
    const writing = useRef(false);

    const displayed = toNoticeLanguage(language);
    const number = normalizePhone(phone);
    const passed = recordedFor !== null && recordedFor === number;

    const settle = (outcome: { ok: true } | { ok: false; error: unknown }) => {
        const ask = pending.current;
        pending.current = null;
        setPageOpen(false);
        if (!ask) return;
        if (outcome.ok) ask.resolve();
        else ask.reject(outcome.error);
    };

    const recordIfNeeded = (): Promise<void> => {
        if (passed) return Promise.resolve();
        if (pending.current) return pending.current.promise;
        let resolve!: () => void;
        let reject!: (error: unknown) => void;
        const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
        const ask: PendingAsk = { number, promise, resolve, reject };
        // Held BEFORE the check: a second tap during it gets this same promise, and one check is sent.
        pending.current = ask;
        void (async () => {
            const agreed = await agreedVersionOnFile(ask.number);
            if (pending.current !== ask) return;
            if (agreed === null) {
                setPageOpen(true);
                return;
            }
            // He agreed before (on this phone or another): his version is this phone's mark, so the latest mark still
            // speaks for whoever signs in next. Nothing else is written - nothing new was accepted.
            await markWithinLimit(agreed);
            if (pending.current !== ask) return;
            setRecordedFor(ask.number);
            settle({ ok: true });
        })();
        return promise;
    };

    const accept = (choices: SwitchChoices) => {
        const ask = pending.current;
        if (!ask || writing.current) return;
        writing.current = true;
        setRecording(true);
        const acceptance = buildPermissionsPageAcceptance(displayed);
        const sessionId = mintPreRegistrationSessionId();
        void (async () => {
            try {
                await recordConsentGateAcceptance(acceptance, sessionId);
                // After the accepting write, never before (a payload kept for an acceptance that never landed would later
                // assert a consent that does not exist). Not awaited - a wedged IndexedDB must not hold him here.
                void rememberConsentGateAcceptanceForLinking(acceptance, sessionId);
                const { reminders, voicePlayback, improvement } = choices;
                void saveHeldSwitchChoices({ voicePlayback, improvement, language: displayed, preRegistrationSessionId: sessionId, startedOff: true });
                if (reminders || reminderWish() === null) setReminderWish(reminders);
                await markWithinLimit(PAGE_NOTICE_VERSION);
                setRecordedFor(ask.number);
                settle({ ok: true });
            } catch (error) {
                settle({ ok: false, error });
            } finally {
                writing.current = false;
                setRecording(false);
            }
        })();
    };

    const decline = () => {
        if (writing.current) return;
        settle({ ok: false, error: new PermissionsDeclinedError() });
    };

    return {
        status: passed ? 'passed' : 'required',
        recording,
        canSend: !recording,
        language: displayed,
        pageOpen,
        recordIfNeeded,
        accept,
        decline,
        setLanguage: (next: NoticeLanguage) => setLanguage(next),
    };
}
