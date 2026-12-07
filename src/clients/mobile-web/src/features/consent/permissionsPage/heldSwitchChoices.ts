// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane JOIN, V6c-A)
//
// AFTER SIGN-IN: write the permissions page's two switches as he left them.
//
// The page opens before the OTP, so it cannot know whose number this is (start-otp deliberately does not say whether an
// account exists). Its switches open OFF (founder, 7 Dec 2026), so:
//   - an ON is his own tap on that page or on the step after it: it is written, over an earlier OFF too;
//   - an OFF is how the page opened: it is recorded only where he never chose, and it never takes away an earlier ON
//     (the page says so: `earlierChoiceStays`);
//   - a choice made in the app drops what was held (`discardHeldSwitchChoices`); one made on another phone after the
//     first try here moves a server stamp. Either way it is newer, and stays;
//   - choices held by a build whose switches were ON by themselves are not his choices: nothing is written from them.
//
// A BACKGROUND RECONCILIATION, like the consent link (`consentGateLinkReconciler.ts` - read its header): never rejects,
// nothing awaits it, it renders nothing. Offline or a failed write leaves the choices held; the next app start (or the
// phone coming online) tries again. Each try reads the server first, so a replay never changes anything twice.

import {
    claimHeldSwitchChoices,
    clearHeldSwitchChoices,
    noteSeenServerState,
    readHeldSwitchChoices,
} from '../../../infrastructure/storage/HeldSwitchChoicesStore';
import type {
    ConsentStateDto,
    ImprovementPermissionDto,
    SetImprovementPermissionRequest,
    UpdateConsentRequest,
} from '../../../infrastructure/api/consentDtos';
import { APP_VERSION } from '../../../infrastructure/api/transport';
import { IMPROVEMENT_WORDING_VERSION, VOICE_RETENTION_WORDING_VERSION } from '../improvement/improvementPermissionCopy';

export interface SwitchApi {
    getConsent(): Promise<ConsentStateDto>;
    updateConsent(request: UpdateConsentRequest): Promise<ConsentStateDto>;
    getImprovementPermission(): Promise<ImprovementPermissionDto>;
    setImprovementPermission(request: SetImprovementPermissionRequest): Promise<ImprovementPermissionDto>;
}

export type HeldSwitchOutcome = 'nothing-pending' | 'no-account' | 'offline' | 'other-account' | 'applied' | 'deferred';

/** What the server holds, as a stamp: it changes when a choice is made. */
const improvementStamp = (d: ImprovementPermissionDto): string => d.chosenAtUtc ?? '';
const playbackStamp = (c: ConsentStateDto): string => `${c.grantedAtUtc ?? ''}|${c.withdrawnAtUtc ?? ''}`;

let inFlight: Promise<HeldSwitchOutcome> | null = null;

/** Writes the held choices for `userId`. One attempt at a time. NEVER rejects. */
export function applyHeldSwitchChoices(
    userId: string | null | undefined,
    api: SwitchApi,
    onPlaybackGranted?: () => void,
): Promise<HeldSwitchOutcome> {
    if (inFlight) return inFlight;
    const attempt = run(userId, api, onPlaybackGranted).catch((): HeldSwitchOutcome => 'deferred');
    inFlight = attempt.finally(() => { inFlight = null; });
    return inFlight;
}

export function __resetHeldSwitchChoicesForTests(): void {
    inFlight = null;
}

async function run(userId: string | null | undefined, api: SwitchApi, onPlaybackGranted?: () => void): Promise<HeldSwitchOutcome> {
    if (!userId) return 'no-account';
    const held = await readHeldSwitchChoices();
    if (!held) return 'nothing-pending';
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline';
    // The acceptance (and its choices) belongs to the first account that came out of that sign-in; never to another.
    if (held.claimedByUserId && held.claimedByUserId !== userId) return 'other-account';
    const claimed = (await claimHeldSwitchChoices(userId)) ?? held;

    if (claimed.startedOff !== true) {
        await clearHeldSwitchChoices(claimed.preRegistrationSessionId);
        return 'applied';
    }

    try {
        const improvement = await api.getImprovementPermission();
        const consent = await api.getConsent();
        const now = { improvement: improvementStamp(improvement), playback: playbackStamp(consent) };
        const seen = claimed.seen ?? now;
        if (!claimed.seen) await noteSeenServerState(claimed.preRegistrationSessionId, now);

        // He may be choosing in the app while this runs: then nothing more is written.
        const stillHeld = async () =>
            (await readHeldSwitchChoices())?.preRegistrationSessionId === claimed.preRegistrationSessionId;

        const improvementOn = improvement.allowed && improvement.wordingVersion === IMPROVEMENT_WORDING_VERSION;
        const writeImprovement = claimed.improvement ? !improvementOn : improvement.chosenAtUtc === null;
        if (writeImprovement && now.improvement === seen.improvement && await stillHeld()) {
            await api.setImprovementPermission({
                allowed: claimed.improvement,
                wordingVersion: IMPROVEMENT_WORDING_VERSION,
                languageShown: claimed.language,
            });
        }

        if (claimed.voicePlayback && !consent.fullHistoryJournal && now.playback === seen.playback && await stillHeld()) {
            await api.updateConsent({
                fullHistoryJournal: true,
                languageShown: claimed.language === 'en' ? 'en-IN' : 'mr-IN',
                consentTextVersion: consent.version,
                clientAppVersion: APP_VERSION,
                fullHistoryJournalWordingVersion: VOICE_RETENTION_WORDING_VERSION,
            });
            onPlaybackGranted?.();
        }
    } catch {
        return 'deferred'; // nothing cleared, nothing shown: the next start tries again
    }

    await clearHeldSwitchChoices(claimed.preRegistrationSessionId);
    return 'applied';
}
