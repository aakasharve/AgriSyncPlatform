// spec: plr-d10-redesign-real-integration-2026-10-25 (I25; founder D-13, D-36)
//
// The ONE-TIME question to a farmer who is already signed in when the notice changes
// materially (founder D-36: "Publish the revised notice and ask once for acceptance of this
// material change, alongside the separate optional choice").
//
// Founder, 7 Dec 2026: ONE SCROLLING NOTICE, titled as the notice itself ("सुरू करण्याआधी" / "Before you begin"):
//   • the whole notice in its own order (`NoticeText`); a changed part is marked where it stands, no box of its own;
//   • the three optional switches, showing what he has now;
//   • the same tick (the same hashed words) and one button, live only once he has ticked;
//   • with a switch still off, the same turn-on step as the new-user page, with its "not now" of the same size.
//
// Required, like the login tick: the app opens once he has ticked. It is asked once — after
// that the phone holds the acceptance (and the server, once it is sent), so it never shows
// again for this notice, on this phone or another.
//
// NEVER HELD BY THE NETWORK (P10). The acceptance is written to the phone's queue; the send runs in the background.
// Only when the phone cannot hold it is one direct send tried (bounded). If both fail nothing is marked, he is told,
// and the button is live again. Every network wait here is bounded. A switch the server could not be read for is not
// offered, and a choice that did not reach the server is said so.

import React, { useEffect, useMemo, useState } from 'react';
import { BackStrip } from '../../../shared/components/ui/BackStrip';
import { TitleBand } from '../../../shared/components/ui/TitleBand';
import { useLanguage } from '../../../i18n/LanguageContext';
import { agriSyncClient } from '../../../infrastructure/api/AgriSyncClient';
import { APP_VERSION } from '../../../infrastructure/api/transport';
import { discardHeldSwitchChoices } from '../../../infrastructure/storage/HeldSwitchChoicesStore';
import type { ConsentStateDto } from '../../../infrastructure/api/consentDtos';
import LegalDocumentView, { type LegalDocument } from '../../legal/LegalDocumentView';
import { publishPlaybackSwitch } from '../../logs/components/voiceResult/playbackSwitch';
import { reminderPermissionState, reminderWish } from '../../experiments/reminders/reminderPermission';
import ConsentTick, { type ConsentTickState } from '../gate/ConsentTick';
import { CONSENT_NOTICE, type NoticeLanguage } from '../gate/consentNotice';
import { IMPROVEMENT_COPY, IMPROVEMENT_WORDING_VERSION, VOICE_RETENTION_WORDING_VERSION } from '../improvement/improvementPermissionCopy';
import PageSwitchCard from '../permissionsPage/PageSwitchCard';
import TurnOnStep from '../permissionsPage/TurnOnStep';
import type { SwitchChoices } from '../permissionsPage/PermissionsPage';
import { permissionsPageWords, type PageSwitch } from '../permissionsPage/permissionsPageWords';
import { applyReminderChoice } from '../reminders/applyReminderChoice';
import { flushNoticeReacceptance, needsNoticeReacceptance, recordNoticeReacceptance } from './noticeReacceptance';
import { withTimeout } from './withTimeout';
import { changesSince, NOTICE_CHANGE_LINES } from './noticeChanges';
import NoticeText from './NoticeText';

/** How long the sheet waits to learn what the server holds for the improvement switch. */
const IMPROVEMENT_READ_LIMIT_MS = 3_000;
/** How long it waits for a CHANGED choice to reach the server. */
const CHOICE_SEND_LIMIT_MS = 15_000;

const COPY: Record<NoticeLanguage, {
    intro: string; newMark: string; switchesLine: string; choiceUnknown: string;
    tickToContinue: string; continue: string; ok: string; acceptFailed: string;
}> = {
    mr: {
        intro: 'माहिती वापराची सूचना बदलली आहे. बदललेल्या भागावर “नवीन” अशी खूण आहे.', // PROPOSED (Marathi)
        newMark: 'नवीन', // PROPOSED (Marathi)
        switchesLine: 'खालची बटणं तुमची आत्ताची निवड दाखवतात. हवं तेच चालू ठेवा. सगळी बंद ठेवूनही पुढे जाता येतं.', // PROPOSED (Marathi)
        choiceUnknown: 'ही निवड आत्ता वाचता आली नाही. “गोपनीयता व संमती” मध्ये पाहा.', // PROPOSED (Marathi)
        tickToContinue: 'पुढे जाण्यासाठी खूण करा.', // PROPOSED (Marathi)
        continue: 'पुढे', // PROPOSED (Marathi)
        ok: 'ठीक आहे', // PROPOSED (Marathi)
        acceptFailed: 'तुमची खूण आत्ता जतन झाली नाही. पुन्हा "पुढे" दाबा.', // PROPOSED (Marathi)
    },
    en: {
        intro: 'The data notice has changed. Changed parts are marked “New”.', // PROPOSED (English)
        newMark: 'New', // PROPOSED (English)
        switchesLine: 'The switches below show what you have now. Keep on only what you want. You can continue with all of them off.', // PROPOSED (English)
        choiceUnknown: 'This choice could not be read just now. See Privacy and consent.', // PROPOSED (English)
        tickToContinue: 'Tick the box to continue.', // PROPOSED (English)
        continue: 'Continue', // PROPOSED (English)
        ok: 'OK', // PROPOSED (English)
        acceptFailed: 'Your tick was not saved just now. Press "Continue" again.', // PROPOSED (English)
    },
};

type Phase = 'checking' | 'ask' | 'saving' | 'choice-not-saved' | 'done';

const toNoticeLanguage = (lang: string): NoticeLanguage => (lang === 'en' ? 'en' : 'mr');

const NoticeChangeSheet: React.FC<{ userId: string }> = ({ userId }) => {
    const { language } = useLanguage();
    const lang = toNoticeLanguage(language);
    const [phase, setPhase] = useState<Phase>('checking');
    const [ticked, setTicked] = useState(false);
    const [noticeOpen, setNoticeOpen] = useState(false);
    const [acceptFailed, setAcceptFailed] = useState(false);
    const [offering, setOffering] = useState(false);
    const [openDoc, setOpenDoc] = useState<LegalDocument | null>(null);
    // What the server holds. null = could not be read (unknown).
    const [consent, setConsent] = useState<ConsentStateDto | null>(null);
    const [serverImprovement, setServerImprovement] = useState<boolean | null>(null);
    const [improvementRead, setImprovementRead] = useState(false);
    // True when the server was read and holds no choice of his at all.
    const [neverChosen, setNeverChosen] = useState(false);
    const [choices, setChoices] = useState<SwitchChoices>({ voicePlayback: false, improvement: false, reminders: false });
    const [remindersShown, setRemindersShown] = useState(false);
    const [notSaved, setNotSaved] = useState<PageSwitch['id'][]>([]);
    // The notice version the server holds for him (null when unknown): decides which changes are marked (H4).
    const [acceptedVersion, setAcceptedVersion] = useState<string | null>(null);

    const set = (id: keyof SwitchChoices, value: boolean) => setChoices((c) => ({ ...c, [id]: value }));

    // On open (and whenever the phone comes back online): send any acceptance still queued, then
    // decide whether he must be asked, and learn what he has for the three switches.
    useEffect(() => {
        let cancelled = false;
        void flushNoticeReacceptance();
        void needsNoticeReacceptance(async () => {
            const dto = await agriSyncClient.getConsent();
            if (!cancelled) {
                setAcceptedVersion(dto.acceptedNoticeVersion ?? null);
                setConsent(dto);
                set('voicePlayback', dto.fullHistoryJournal === true);
            }
            return dto.acceptedNoticeVersion;
        })
            .then((needed) => { if (!cancelled) setPhase(needed ? 'ask' : 'done'); })
            .catch(() => { if (!cancelled) setPhase('ask'); });
        void withTimeout(agriSyncClient.getImprovementPermission(), IMPROVEMENT_READ_LIMIT_MS)
            .then((dto) => {
                if (cancelled) return;
                // ON only when he agreed to THESE words — the same rule as the privacy page.
                const held = dto.allowed && dto.wordingVersion === IMPROVEMENT_WORDING_VERSION;
                setNeverChosen(dto.chosenAtUtc === null);
                setServerImprovement(held);
                set('improvement', held);
            })
            .catch(() => { /* unknown: the switch is not offered */ })
            .finally(() => { if (!cancelled) setImprovementRead(true); });
        void reminderPermissionState().then((state) => {
            if (cancelled) return;
            const wish = reminderWish();
            const on = wish === true || (wish === null && state === 'granted');
            setRemindersShown(on);
            set('reminders', on);
        });
        const onOnline = () => { void flushNoticeReacceptance(); };
        if (typeof window !== 'undefined') window.addEventListener('online', onOnline);
        return () => {
            cancelled = true;
            if (typeof window !== 'undefined') window.removeEventListener('online', onOnline);
        };
    }, [userId]);

    // ConsentTick reads this shape; only the parts it uses are meaningful here.
    const tick: ConsentTickState = useMemo(() => ({
        status: 'required',
        ticked,
        setTicked,
        recording: phase === 'saving',
        language: lang,
        noticeOpen,
        setNoticeOpen,
    }), [ticked, phase, lang, noticeOpen]);

    if (phase === 'checking' || phase === 'done') return null;

    const c = COPY[lang];
    const words = permissionsPageWords(lang);
    const saving = phase === 'saving';
    // H4 (lane OPS-1): the changes of the version he is asked for - every material change AFTER the notice he last accepted
    // (all of them when that is unknown; the newest one if the server holds something newer than every line).
    const shownChanges = (() => {
        const since = changesSince(acceptedVersion);
        return since.length > 0 ? since : [NOTICE_CHANGE_LINES[NOTICE_CHANGE_LINES.length - 1]];
    })();

    const sendImprovement = (allowed: boolean) => agriSyncClient.setImprovementPermission({
        allowed,
        wordingVersion: IMPROVEMENT_WORDING_VERSION,
        languageShown: lang,
    });

    const sendPlayback = (on: boolean, held: ConsentStateDto) => agriSyncClient.updateConsent({
        fullHistoryJournal: on,
        languageShown: lang === 'en' ? 'en-IN' : 'mr-IN',
        consentTextVersion: held.version,
        clientAppVersion: APP_VERSION,
        fullHistoryJournalWordingVersion: VOICE_RETENTION_WORDING_VERSION,
    });

    const accept = async (chosen: SwitchChoices) => {
        if (!ticked || saving) return;
        setPhase('saving');
        setAcceptFailed(false);

        const outcome = await recordNoticeReacceptance(lang);
        if (outcome === 'failed') {
            // Nothing was marked on the phone and nothing reached the server: say so, let him retry.
            setAcceptFailed(true);
            setOffering(false);
            setPhase('ask');
            return;
        }

        void discardHeldSwitchChoices(); // what he chooses here is newer than anything held from the sign-in page
        applyReminderChoice(chosen.reminders, remindersShown);
        const failed: PageSwitch['id'][] = [];

        // A choice that could not be read was not offered, so nothing is written for it.
        if (serverImprovement !== null) {
            if (!chosen.improvement && neverChosen) {
                // Never chosen, and he left it OFF: record what he saw — ONE immediate attempt, never queued, so it can
                // never land later over a newer choice.
                void sendImprovement(false).catch(() => undefined);
            } else if (chosen.improvement !== serverImprovement) {
                await withTimeout(sendImprovement(chosen.improvement), CHOICE_SEND_LIMIT_MS).catch(() => failed.push('improvement'));
            }
        }

        if (consent && chosen.voicePlayback !== (consent.fullHistoryJournal === true)) {
            await withTimeout(sendPlayback(chosen.voicePlayback, consent), CHOICE_SEND_LIMIT_MS)
                .then(() => publishPlaybackSwitch(chosen.voicePlayback))
                .catch(() => failed.push('voicePlayback'));
        }

        // The notice is accepted. A choice that did not reach the server is said so, and shown as the server holds it.
        setNotSaved(failed);
        setOffering(false);
        setPhase(failed.length > 0 ? 'choice-not-saved' : 'done');
    };

    const allOn = choices.voicePlayback && choices.improvement && choices.reminders;
    // Offered only when what he has is known: a step that could not save what it says would be untrue.
    const canOffer = consent !== null && serverImprovement !== null;
    const proceed = () => {
        if (!ticked || saving) return;
        if (canOffer && !allOn) setOffering(true);
        else void accept(choices);
    };

    const shown = (id: PageSwitch['id']): boolean => {
        if (!notSaved.includes(id)) return choices[id];
        return id === 'improvement' ? serverImprovement === true : consent?.fullHistoryJournal === true;
    };
    const held = (id: PageSwitch['id']): boolean => {
        if (phase !== 'ask') return true;
        if (id === 'improvement') return serverImprovement === null;
        return id === 'voicePlayback' && consent === null;
    };

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={offering ? 'permissions-turn-on-title' : 'notice-change-heading'}
            data-testid="notice-change-sheet"
            className="fixed inset-0 z-[60] flex flex-col bg-gradient-to-b from-emerald-50 via-white to-emerald-50"
        >
            {offering ? (
                <TurnOnStep words={words} note={words.turnOn.noteSignedIn} choices={choices} recording={saving}
                    onFlip={(id) => set(id, !choices[id])}
                    onTurnAllOn={() => {
                        const all = { voicePlayback: true, improvement: true, reminders: true };
                        setChoices(all);
                        void accept(all);
                    }}
                    onContinue={() => { void accept(choices); }}
                    onBack={() => setOffering(false)} />
            ) : (
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-10 pt-safe-area">
                    <div className="mx-auto max-w-md pt-6">
                        {openDoc ? (
                            <>
                                {/* r18 W10.1 (titles page A3.28): the document's own name is the band's name; the back is the strip at the bottom. */}
                                <div className="-mx-4">
                                    <TitleBand title={CONSENT_NOTICE[lang].links[openDoc]} testId="notice-change-doc-title" />
                                </div>
                                <LegalDocumentView doc={openDoc} language={lang} />
                                <BackStrip onBack={() => setOpenDoc(null)} aboveTabs={false} testId="notice-change-back" language={lang} />
                            </>
                        ) : (
                            <>
                                <h1 id="notice-change-heading" className="text-xl font-bold text-stone-900">{CONSENT_NOTICE[lang].title}</h1>
                                <p className="mt-3 text-sm text-stone-700">{c.intro}</p>
                                <NoticeText language={lang} changes={shownChanges} newMark={c.newMark} onOpen={setOpenDoc} />

                                <p className="m-0 mt-5 text-[15px] font-bold leading-relaxed text-stone-900">{c.switchesLine}</p>
                                {words.switches.map((s) => (
                                    <React.Fragment key={s.id}>
                                        <PageSwitchCard item={s} on={shown(s.id)} disabled={held(s.id)} onFlip={() => set(s.id, !choices[s.id])} />
                                        {s.id === 'voicePlayback' && consent === null && (
                                            <p className="m-0 mt-1 px-1 text-[13px] text-stone-600" data-testid="notice-change-playback-unknown">{c.choiceUnknown}</p>
                                        )}
                                        {s.id === 'improvement' && improvementRead && serverImprovement === null && (
                                            <p className="m-0 mt-1 px-1 text-[13px] text-stone-600" data-testid="notice-change-improvement-unknown">{c.choiceUnknown}</p>
                                        )}
                                        {notSaved.includes(s.id) && (
                                            <p className="m-0 mt-1 px-1 text-sm font-medium text-red-600" data-testid={`notice-change-not-saved-${s.id}`}>
                                                {IMPROVEMENT_COPY[lang].saveFailed}
                                            </p>
                                        )}
                                    </React.Fragment>
                                ))}

                                <div className="mt-4 space-y-3">
                                    {phase === 'choice-not-saved' ? (
                                        <button type="button" data-testid="notice-change-ok" onClick={() => setPhase('done')}
                                            className="w-full rounded-xl bg-emerald-700 py-3 text-base font-bold text-white">
                                            {c.ok}
                                        </button>
                                    ) : (
                                        <>
                                            <ConsentTick consent={tick} disabled={saving} showHint={false} showLink={false} />
                                            {!ticked && (
                                                <p className="px-1 text-[12.5px] font-medium text-stone-500" data-testid="notice-change-hint">
                                                    {c.tickToContinue}
                                                </p>
                                            )}
                                            {acceptFailed && (
                                                <p className="px-1 text-sm font-medium text-red-600" data-testid="notice-change-accept-failed">
                                                    {c.acceptFailed}
                                                </p>
                                            )}
                                            <button type="button" data-testid="notice-change-continue" disabled={!ticked || saving} onClick={proceed}
                                                className="w-full rounded-xl bg-emerald-700 py-3 text-base font-bold text-white disabled:bg-stone-300 disabled:text-stone-500">
                                                {c.continue}
                                            </button>
                                        </>
                                    )}
                                </div>
                            </>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};

export default NoticeChangeSheet;
