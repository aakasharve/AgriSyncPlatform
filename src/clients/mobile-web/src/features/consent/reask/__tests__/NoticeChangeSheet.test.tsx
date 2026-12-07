// @vitest-environment jsdom
// spec: plr-d10-redesign-real-integration-2026-10-25 (I25; founder D-13, D-36)
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let mockLanguage: 'mr' | 'en' = 'mr';
vi.mock('../../../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: mockLanguage, setLanguage: () => undefined, t: (k: string) => k }),
}));

vi.mock('../../../../infrastructure/api/AgriSyncClient', () => ({
    agriSyncClient: {
        getConsent: vi.fn(),
        getImprovementPermission: vi.fn(),
        setImprovementPermission: vi.fn(),
        updateConsent: vi.fn(),
    },
}));

vi.mock('../../../../infrastructure/storage/HeldSwitchChoicesStore', () => ({ discardHeldSwitchChoices: vi.fn() }));
vi.mock('../../../legal/LegalDocumentView', () => ({
    default: ({ doc }: { doc: string }) => <div data-testid={`legal-${doc}`}>doc</div>,
}));

vi.mock('../noticeReacceptance', () => ({
    needsNoticeReacceptance: vi.fn(),
    recordNoticeReacceptance: vi.fn(),
    flushNoticeReacceptance: vi.fn(),
}));

import NoticeChangeSheet from '../NoticeChangeSheet';
import { agriSyncClient } from '../../../../infrastructure/api/AgriSyncClient';
import { flushNoticeReacceptance, needsNoticeReacceptance, recordNoticeReacceptance } from '../noticeReacceptance';
import { IMPROVEMENT_COPY, IMPROVEMENT_WORDING_VERSION } from '../../improvement/improvementPermissionCopy';
import { AI_SERVICE_EN, AI_SERVICE_MR, canonicalNoticeText, CONSENT_NOTICE } from '../../gate/consentNotice';
import { discardHeldSwitchChoices } from '../../../../infrastructure/storage/HeldSwitchChoicesStore';
import { reminderWish, setReminderWish } from '../../../../infrastructure/storage/ReminderWishStore';
import { permissionsPageWords } from '../../permissionsPage/permissionsPageWords';

const client = agriSyncClient as unknown as {
    getConsent: ReturnType<typeof vi.fn>;
    getImprovementPermission: ReturnType<typeof vi.fn>;
    setImprovementPermission: ReturnType<typeof vi.fn>;
    updateConsent: ReturnType<typeof vi.fn>;
};
const needs = vi.mocked(needsNoticeReacceptance);
const record = vi.mocked(recordNoticeReacceptance);
const flush = vi.mocked(flushNoticeReacceptance);

const D36_MR = 'तुमच्या स्वतंत्र परवानगीशिवाय तुमच्या आवाजाच्या नोंदी श्रमसफलची भाषा व काम समजण्याची क्षमता सुधारण्यासाठी वापरल्या जाणार नाहीत.';

// Registered company names stay in Latin letters in the Marathi legal notice, like our own company's name.
const REGISTERED_NAMES = /AgriSync|Agriryot Value Enterprises Private Limited|Data Protection Board of India|arvesystems@gmail\.com|Sarvam AI|Sarvam|OpenAI|Google Gemini|Google Maps|Google Fonts|Google|Gemini|Amazon Web Services|MSG91|Tomorrow\.io/g;

const improvementDto = (allowed: boolean) => ({
    allowed,
    wordingVersion: allowed ? IMPROVEMENT_WORDING_VERSION : null,
    chosenAtUtc: allowed ? '2026-10-30T06:00:00Z' : null,
    currentWordingVersion: IMPROVEMENT_WORDING_VERSION,
    allowedUnderCurrentWording: allowed,
});

beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    client.updateConsent.mockResolvedValue({});
    mockLanguage = 'mr';
    flush.mockResolvedValue('nothing-pending');
    record.mockResolvedValue('queued');
    client.getImprovementPermission.mockResolvedValue(improvementDto(false));
    client.setImprovementPermission.mockImplementation(async ({ allowed }: { allowed: boolean }) => improvementDto(allowed));
});
afterEach(cleanup);

const sw = (id: 'voicePlayback' | 'improvement' | 'reminders') => screen.getByTestId(`permissions-switch-${id}`);
const box = () => sw('improvement');
// The English notice names the in-app page as it is called on the phone, in Marathi, beside its English name.
const englishOnly = () => (screen.getByTestId('notice-change-sheet').textContent ?? '').replace(/\(गोपनीयता व संमती\)/g, '');
const tick = () => fireEvent.click(screen.getByTestId('consent-tick'));
const cont = () => fireEvent.click(screen.getByTestId('notice-change-continue'));
const closed = () => waitFor(() => expect(screen.queryByTestId('notice-change-sheet')).toBeNull());

/** Open the sheet and wait until the improvement read has settled (the switch is live). */
async function openAsked() {
    needs.mockResolvedValue(true);
    render(<NoticeChangeSheet userId="u-1" />);
    await screen.findByTestId('notice-change-sheet');
    await waitFor(() => expect(box()).toBeEnabled());
}

describe('NoticeChangeSheet', () => {
    it('shows nothing when he does not need to be asked', async () => {
        needs.mockResolvedValue(false);
        render(<NoticeChangeSheet userId="u-1" />);
        await waitFor(() => expect(needs).toHaveBeenCalled());
        expect(screen.queryByTestId('notice-change-sheet')).toBeNull();
        expect(flush).toHaveBeenCalled();
    });

    it('asks once: the founder’s changed promise, the improvement switch, Continue held until ticked', async () => {
        await openAsked();
        expect(screen.getByTestId('notice-change-promise')).toHaveTextContent(D36_MR);
        // lane F99 fix pass 2 (D-71, material): the erasure line he now ticks, word for word.
        expect(screen.getByTestId('notice-change-erasure')).toHaveTextContent(
            'खातं आणि माहिती मिटवायची विनंती करा. विनंतीनंतर ३० दिवस काहीही मिटवलं जात नाही आणि तोपर्यंत ती रद्द करता येते.');
        expect(screen.getByTestId('notice-change-sheet')).toHaveTextContent('माहिती वापराची सूचना बदलली आहे. बदललेल्या भागावर “नवीन” अशी खूण आहे.');
        expect(box()).not.toBeChecked();
        expect(screen.getByText(IMPROVEMENT_COPY.mr.title)).toBeInTheDocument();
        expect(screen.getByText(IMPROVEMENT_COPY.mr.body)).toBeInTheDocument();
        expect(screen.getByTestId('notice-change-continue')).toBeDisabled();
        // Marathi mode shows Marathi only (registered company names apart).
        expect((screen.getByTestId('notice-change-sheet').textContent ?? '').replace(REGISTERED_NAMES, '')).not.toMatch(/[A-Za-z]{4,}/);
        tick();
        expect(screen.getByTestId('notice-change-continue')).toBeEnabled();
    });

    // Founder, 7 Dec 2026, on the box of company names: "integrated into this first scrolling Before you begin page, not a
    // separate page or separate section, all at one place".
    it('is the one "सुरू करण्याआधी" page: no change screen or box of its own, the companies once and inside the notice', async () => {
        await openAsked();
        const sheet = screen.getByTestId('notice-change-sheet');
        const n = CONSENT_NOTICE.mr;
        const text = sheet.textContent ?? '';
        expect(sheet.querySelector('h1')?.textContent).toBe(n.title);
        expect(text).not.toContain('सूचनेत बदल');
        expect(text.split('Tomorrow.io')).toHaveLength(2);
        // In the order he reads: title, what we take, who handles it, what we will not do.
        const at = (part: string) => text.indexOf(part);
        expect(at(n.title)).toBeLessThan(at(n.purposeCardsHeading));
        expect(at(n.cards[n.cards.length - 1].title)).toBeLessThan(at(AI_SERVICE_MR));
        expect(at(AI_SERVICE_MR)).toBeLessThan(at(n.willNotDo.heading));
    });

    // ── H4 (lane OPS-1): the sheet shows the changes of the version he is asked for ───────────────────────────────
    async function openAskedHaving(accepted: string | null) {
        client.getConsent.mockResolvedValue({ acceptedNoticeVersion: accepted });
        needs.mockImplementation(async (read) => { await read(); return true; });
        render(<NoticeChangeSheet userId="u-1" />);
        await screen.findByTestId('notice-change-sheet');
        await waitFor(() => expect(box()).toBeEnabled());
    }

    it('someone who accepted notice-2026-11-02.2 is shown the D-50 line, and not the two changes he already accepted', async () => {
        await openAskedHaving('notice-2026-11-02.2');
        expect(screen.getByTestId('notice-change-proof')).toHaveTextContent(
            'श्रमसफल तुमचा प्रत्येक मूळ आवाज पुराव्यासाठी जतन करते; हे बटण फक्त तो ऐकता येईल की नाही हे ठरवते.');
        expect(screen.getByTestId('notice-change-proof')).toHaveTextContent(
            'हा पर्याय बंद असताना श्रमसाथीने समजून घेतलेला आवाज नंतर ऐकता येणार नाही.');
        // lane WORD-1 (founder D-109): never the word "रेकॉर्डिंग" for the switch.
        expect(screen.getByTestId('notice-change-proof').textContent ?? '').not.toContain('रेकॉर्डिंग');
        expect(screen.queryByTestId('notice-change-promise')).toBeNull();
        expect(screen.queryByTestId('notice-change-erasure')).toBeNull();
    });

    it.each(['notice-2026-11-06.1', 'notice-2026-11-27.1'])(
        'someone who accepted %s is shown ONLY the companies text, word for word',
        async (accepted) => {
            await openAskedHaving(accepted);
            expect(screen.getByTestId('notice-change-ai').textContent).toBe(AI_SERVICE_MR);
            expect(screen.queryByTestId('notice-change-proof')).toBeNull();
            expect(screen.queryByTestId('notice-change-erasure')).toBeNull();
            expect(screen.queryByTestId('notice-change-promise')).toBeNull();
        });

    it.each(['notice-2026-11-28.1', 'notice-2026-11-30.1'])(
        '7 Dec: someone who accepted %s, before any company was named, is shown the companies one per line',
        async (accepted) => {
            await openAskedHaving(accepted);
            const line = screen.getByTestId('notice-change-ai');
            expect(line.textContent).toContain('OpenAI');
            expect(line.className).toContain('whitespace-pre-line');
        });

    it('English mode shows the companies text in English only', async () => {
        mockLanguage = 'en';
        await openAskedHaving('notice-2026-11-06.1');
        expect(screen.getByTestId('notice-change-ai').textContent).toBe(AI_SERVICE_EN);
        expect(englishOnly()).not.toMatch(/[ऀ-ॿ]/);
    });

    it('someone who accepted notice-2026-10-30.1 is shown the erasure change and the D-50 line', async () => {
        await openAskedHaving('notice-2026-10-30.1');
        expect(screen.getByTestId('notice-change-erasure')).toBeInTheDocument();
        expect(screen.getByTestId('notice-change-proof')).toBeInTheDocument();
        expect(screen.queryByTestId('notice-change-promise')).toBeNull();
    });

    it('someone whose accepted version is unknown is shown every change, and English mode shows English only', async () => {
        mockLanguage = 'en';
        await openAskedHaving(null);
        expect(screen.getByTestId('notice-change-promise')).toBeInTheDocument();
        expect(screen.getByTestId('notice-change-erasure')).toBeInTheDocument();
        expect(screen.getByTestId('notice-change-proof')).toHaveTextContent(
            'ShramSafal keeps the original sound of every record as proof; this switch only decides whether it can be played. A voice Shram Sathi understood while this is off cannot be played later.');
        expect(screen.getByTestId('notice-change-proof').textContent ?? '').not.toMatch(/recording/i);
    });

    // ── P10: the network never holds him ─────────────────────────────────

    it('closes as soon as the acceptance is on the phone (the send is not awaited)', async () => {
        await openAsked();
        tick();
        cont();
        await closed();
        expect(record).toHaveBeenCalledWith('mr');
    });

    it('when the phone could hold nothing and the send failed: shows the failure, keeps the button live, and a retry closes it', async () => {
        record.mockResolvedValueOnce('failed').mockResolvedValueOnce('queued');
        await openAsked();
        tick();
        cont();
        expect(await screen.findByTestId('notice-change-accept-failed')).toBeInTheDocument();
        expect(screen.getByTestId('notice-change-sheet')).toBeInTheDocument();
        await waitFor(() => expect(screen.getByTestId('notice-change-continue')).toBeEnabled());

        cont();
        await closed();
        expect(record).toHaveBeenCalledTimes(2);
    });

    // ── D-36: the switch never shows OFF while the server holds ON ───────

    // Legal check, 7 Dec 2026 (F9): an unsaved OFF let a later sign-in write the page's ON over what he saw here.
    it('he never chose on the server and leaves it OFF: the OFF is recorded', async () => {
        await openAsked();
        tick();
        cont();
        await closed();
        expect(client.setImprovementPermission).toHaveBeenCalledWith(
            { allowed: false, wordingVersion: IMPROVEMENT_WORDING_VERSION, languageShown: 'mr' });
    });

    it('he had already chosen OFF and leaves it OFF: nothing is sent', async () => {
        client.getImprovementPermission.mockResolvedValue({ ...improvementDto(false), chosenAtUtc: '2026-10-30T06:00:00Z' });
        await openAsked();
        tick();
        cont();
        await closed();
        expect(client.setImprovementPermission).not.toHaveBeenCalled();
    });

    it('server holds ON: the switch starts ON, and leaving it ON sends nothing', async () => {
        client.getImprovementPermission.mockResolvedValue(improvementDto(true));
        await openAsked();
        await waitFor(() => expect(box()).toBeChecked());
        tick();
        cont();
        await closed();
        expect(client.setImprovementPermission).not.toHaveBeenCalled();
    });

    it('server holds ON and he turns it OFF: the withdrawal is sent', async () => {
        client.getImprovementPermission.mockResolvedValue(improvementDto(true));
        await openAsked();
        await waitFor(() => expect(box()).toBeChecked());
        fireEvent.click(box());
        tick();
        cont();
        await closed();
        expect(client.setImprovementPermission).toHaveBeenCalledWith({
            allowed: false, wordingVersion: IMPROVEMENT_WORDING_VERSION, languageShown: 'mr',
        });
    });

    it('server holds OFF and he turns it ON: the permission is sent with the words he saw', async () => {
        await openAsked();
        fireEvent.click(box());
        tick();
        cont();
        await closed();
        expect(client.setImprovementPermission).toHaveBeenCalledWith({
            allowed: true, wordingVersion: IMPROVEMENT_WORDING_VERSION, languageShown: 'mr',
        });
    });

    it('a choice that could not be read is not offered, he is told, nothing is written, and he is not held', async () => {
        client.getImprovementPermission.mockRejectedValue(new Error('offline'));
        needs.mockResolvedValue(true);
        render(<NoticeChangeSheet userId="u-1" />);
        expect(await screen.findByTestId('notice-change-improvement-unknown')).toHaveTextContent('ही निवड आत्ता वाचता आली नाही.');
        expect(box()).toBeDisabled();
        fireEvent.click(box());
        expect(box()).not.toBeChecked();
        tick();
        cont();
        await closed();
        expect(client.setImprovementPermission).not.toHaveBeenCalled();
    });

    it('he goes on while the choice is still being read: nothing is written for it', async () => {
        client.getImprovementPermission.mockImplementation(() => new Promise(() => { /* still reading */ }));
        needs.mockResolvedValue(true);
        render(<NoticeChangeSheet userId="u-1" />);
        await screen.findByTestId('notice-change-sheet');
        expect(box()).toBeDisabled();
        expect(screen.queryByTestId('notice-change-improvement-unknown')).toBeNull();
        tick();
        cont();
        await closed();
        expect(client.setImprovementPermission).not.toHaveBeenCalled();
    });

    it('if a changed choice does not reach the server it says so, shows what the server holds, and lets him go on', async () => {
        client.setImprovementPermission.mockRejectedValue(new Error('offline'));
        await openAsked();
        fireEvent.click(box());
        tick();
        cont();

        expect(await screen.findByTestId('notice-change-not-saved-improvement')).toHaveTextContent(IMPROVEMENT_COPY.mr.saveFailed);
        expect(box()).not.toBeChecked();
        expect(record).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByTestId('notice-change-ok'));
        expect(screen.queryByTestId('notice-change-sheet')).toBeNull();
    });

    it('English mode shows English only', async () => {
        mockLanguage = 'en';
        await openAsked();
        expect(englishOnly()).not.toMatch(/[ऀ-ॿ]/);
    });
});

describe('7 Dec: one scrolling notice', () => {
    const consentDto = (over: Record<string, unknown> = {}) => ({
        fullHistoryJournal: false, crossFarmAggregation: false, researchCorpusExport: false, version: 3,
        grantedAtUtc: null, withdrawnAtUtc: null, acceptedNoticeVersion: null, ...over,
    });

    /** Opens the sheet with the server readable: he is asked, and every switch is known. */
    async function openKnown(over: Record<string, unknown> = {}) {
        client.getConsent.mockResolvedValue(consentDto(over));
        needs.mockImplementation(async (read) => { await read(); return true; });
        render(<NoticeChangeSheet userId="u-1" />);
        await screen.findByTestId('notice-change-sheet');
        await waitFor(() => expect(box()).toBeEnabled());
    }

    const sizeStep = () => {
        const el = screen.getByTestId('permissions-turn-on-scroll');
        Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 600 });
        Object.defineProperty(el, 'clientHeight', { configurable: true, value: 600 });
        Object.defineProperty(el, 'scrollTop', { configurable: true, writable: true, value: 0 });
        fireEvent.scroll(el);
    };

    const sheetText = () => screen.getByTestId('notice-change-sheet').textContent ?? '';

    it.each(['mr', 'en'] as const)('every line the tick records is on the scroll, in %s', async (language) => {
        mockLanguage = language;
        await openKnown();
        const n = CONSENT_NOTICE[language];
        const skip = new Set([n.tick.lead, n.tick.link, n.tick.tail, n.ctaDisabledHint]);
        const lines = canonicalNoticeText(language).split('\n')
            .filter((l) => !/^(notice-version|terms-version|privacy-version|language|card|purposes|categories):/.test(l))
            .filter((l) => !skip.has(l));
        // The contact line is hashed as "label:address" and printed with a space.
        const shown = sheetText().replace(/: /g, ':');
        for (const line of lines.join('\n').split('\n').filter(Boolean)) expect(shown).toContain(line.replace(/: /g, ':'));
    });

    // Founder, 7 Dec 2026: no section of their own for the changes - each stays where it belongs in the notice.
    it('a changed line stays in its place in the notice and is said once', async () => {
        await openKnown();
        const n = CONSENT_NOTICE.mr;
        for (const line of [n.willNotDo.items[2], n.rights.items[2], n.rights.withdrawal]) {
            expect(sheetText().split(line)).toHaveLength(2);
        }
        const all = sheetText();
        expect(all.indexOf(n.intro)).toBeLessThan(all.indexOf(n.willNotDo.items[2]));
        expect(all.indexOf(n.rights.heading)).toBeLessThan(all.indexOf(n.rights.items[2]));
    });

    it('the three switches show what he has now, and the tick has no link to a second screen', async () => {
        client.getImprovementPermission.mockResolvedValue(improvementDto(true));
        setReminderWish(true);
        await openKnown({ fullHistoryJournal: true });
        expect(sw('voicePlayback')).toBeChecked();
        expect(sw('improvement')).toBeChecked();
        expect(sw('reminders')).toBeChecked();
        expect(screen.queryByTestId('consent-open-notice')).toBeNull();
    });

    it('Terms and Privacy open in place and come back', async () => {
        await openKnown();
        fireEvent.click(screen.getByTestId('notice-change-terms'));
        expect(screen.getByTestId('legal-terms')).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('notice-change-back'));
        expect(screen.getByTestId('notice-change-continue')).toBeInTheDocument();
    });

    it('a switch still off: the same turn-on step, and "no" goes on with nothing turned on', async () => {
        await openKnown();
        tick();
        cont();
        expect(screen.getByTestId('permissions-turn-on-note')).toHaveTextContent(permissionsPageWords('mr').turnOn.noteSignedIn);
        expect(record).not.toHaveBeenCalled();
        fireEvent.click(screen.getByTestId('permissions-turn-on-skip'));
        await closed();
        expect(record).toHaveBeenCalledWith('mr');
        expect(client.updateConsent).not.toHaveBeenCalled();
        expect(client.setImprovementPermission).toHaveBeenCalledWith(expect.objectContaining({ allowed: false }));
        expect(reminderWish()).toBe(false);
        expect(discardHeldSwitchChoices).toHaveBeenCalled();
    });

    it('"turn all three on" writes all three', async () => {
        await openKnown();
        tick();
        cont();
        sizeStep();
        fireEvent.click(screen.getByTestId('permissions-turn-on-all'));
        await closed();
        expect(client.setImprovementPermission).toHaveBeenCalledWith(expect.objectContaining({ allowed: true }));
        expect(client.updateConsent).toHaveBeenCalledWith(expect.objectContaining({ fullHistoryJournal: true, consentTextVersion: 3, languageShown: 'mr-IN' }));
        expect(reminderWish()).toBe(true);
    });

    it('he turns playback off on the notice: it is withdrawn', async () => {
        client.getImprovementPermission.mockResolvedValue(improvementDto(true));
        setReminderWish(true);
        await openKnown({ fullHistoryJournal: true });
        fireEvent.click(sw('voicePlayback'));
        tick();
        cont();
        fireEvent.click(screen.getByTestId('permissions-turn-on-skip'));
        await closed();
        expect(client.updateConsent).toHaveBeenCalledWith(expect.objectContaining({ fullHistoryJournal: false }));
    });

    it('playback that could not be read is not offered or changed, and he is told where to see it', async () => {
        await openAsked();
        expect(sw('voicePlayback')).toBeDisabled();
        expect(screen.getByTestId('notice-change-playback-unknown')).toBeInTheDocument();
        tick();
        cont();
        expect(screen.queryByTestId('permissions-turn-on')).toBeNull();
        await closed();
        expect(client.updateConsent).not.toHaveBeenCalled();
    });

    it('a choice that was read carries no "could not be read" note', async () => {
        await openKnown();
        expect(screen.queryByTestId('notice-change-improvement-unknown')).toBeNull();
        expect(screen.queryByTestId('notice-change-playback-unknown')).toBeNull();
    });

    it('playback that did not reach the server is said so and shown as the server holds it', async () => {
        client.updateConsent.mockRejectedValue(new Error('offline'));
        await openKnown();
        fireEvent.click(sw('voicePlayback'));
        tick();
        cont();
        fireEvent.click(screen.getByTestId('permissions-turn-on-skip'));
        expect(await screen.findByTestId('notice-change-not-saved-voicePlayback')).toBeInTheDocument();
        expect(sw('voicePlayback')).not.toBeChecked();
        fireEvent.click(screen.getByTestId('notice-change-ok'));
        expect(screen.queryByTestId('notice-change-sheet')).toBeNull();
    });
});
