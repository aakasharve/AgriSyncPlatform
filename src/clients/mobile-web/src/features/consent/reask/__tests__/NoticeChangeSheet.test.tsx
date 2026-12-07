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
    },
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
import { AI_SERVICE_EN, AI_SERVICE_MR } from '../../gate/consentNotice';

const client = agriSyncClient as unknown as {
    getConsent: ReturnType<typeof vi.fn>;
    getImprovementPermission: ReturnType<typeof vi.fn>;
    setImprovementPermission: ReturnType<typeof vi.fn>;
};
const needs = vi.mocked(needsNoticeReacceptance);
const record = vi.mocked(recordNoticeReacceptance);
const flush = vi.mocked(flushNoticeReacceptance);

const D36_MR = 'तुमच्या स्वतंत्र परवानगीशिवाय तुमच्या आवाजाच्या नोंदी श्रमसफलची भाषा व काम समजण्याची क्षमता सुधारण्यासाठी वापरल्या जाणार नाहीत.';

// Registered company names stay in Latin letters in the Marathi legal notice, like our own company's name.
const REGISTERED_NAMES = /Sarvam AI|Sarvam|OpenAI|Google Gemini|Google Maps|Google Fonts|Google|Gemini|Amazon Web Services|MSG91|Tomorrow\.io/g;

const improvementDto = (allowed: boolean) => ({
    allowed,
    wordingVersion: allowed ? IMPROVEMENT_WORDING_VERSION : null,
    chosenAtUtc: allowed ? '2026-10-30T06:00:00Z' : null,
    currentWordingVersion: IMPROVEMENT_WORDING_VERSION,
    allowedUnderCurrentWording: allowed,
});

beforeEach(() => {
    vi.resetAllMocks();
    mockLanguage = 'mr';
    flush.mockResolvedValue('nothing-pending');
    record.mockResolvedValue('queued');
    client.getImprovementPermission.mockResolvedValue(improvementDto(false));
    client.setImprovementPermission.mockImplementation(async ({ allowed }: { allowed: boolean }) => improvementDto(allowed));
});
afterEach(cleanup);

const box = () => screen.getByTestId('improvement-permission-checkbox');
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
        expect(screen.getByTestId('notice-change-sheet')).toHaveTextContent('माहिती वापराची सूचना बदलली आहे. त्यातले मुख्य बदल असे:');
        expect(box()).not.toBeChecked();
        expect(screen.getByText(IMPROVEMENT_COPY.mr.title)).toBeInTheDocument();
        expect(screen.getByText(IMPROVEMENT_COPY.mr.body)).toBeInTheDocument();
        expect(screen.getByTestId('notice-change-continue')).toBeDisabled();
        // Marathi mode shows Marathi only (registered company names apart).
        expect((screen.getByTestId('notice-change-sheet').textContent ?? '').replace(REGISTERED_NAMES, '')).not.toMatch(/[A-Za-z]{4,}/);
        tick();
        expect(screen.getByTestId('notice-change-continue')).toBeEnabled();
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
        expect(screen.getByTestId('notice-change-sheet').textContent ?? '').not.toMatch(/[ऀ-ॿ]/);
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

    it('server state UNKNOWN and he leaves it OFF: one immediate best-effort OFF, and the sheet does not wait for it', async () => {
        client.getImprovementPermission.mockRejectedValue(new Error('offline'));
        client.setImprovementPermission.mockImplementation(() => new Promise(() => { /* stalls */ }));
        await openAsked();
        expect(box()).not.toBeChecked();
        tick();
        cont();
        await closed();
        expect(client.setImprovementPermission).toHaveBeenCalledTimes(1);
        expect(client.setImprovementPermission).toHaveBeenCalledWith({
            allowed: false, wordingVersion: IMPROVEMENT_WORDING_VERSION, languageShown: 'mr',
        });
    });

    it('server state UNKNOWN and he turns it ON: the permission is sent', async () => {
        client.getImprovementPermission.mockRejectedValue(new Error('offline'));
        await openAsked();
        fireEvent.click(box());
        tick();
        cont();
        await closed();
        expect(client.setImprovementPermission).toHaveBeenCalledWith({
            allowed: true, wordingVersion: IMPROVEMENT_WORDING_VERSION, languageShown: 'mr',
        });
    });

    it('if a changed choice does not reach the server it says so, shows what the server holds, and lets him go on', async () => {
        client.setImprovementPermission.mockRejectedValue(new Error('offline'));
        await openAsked();
        fireEvent.click(box());
        tick();
        cont();

        expect(await screen.findByTestId('improvement-permission-save-failed')).toHaveTextContent(IMPROVEMENT_COPY.mr.saveFailed);
        expect(box()).not.toBeChecked();
        expect(record).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByTestId('notice-change-ok'));
        expect(screen.queryByTestId('notice-change-sheet')).toBeNull();
    });

    it('English mode shows English only', async () => {
        mockLanguage = 'en';
        await openAsked();
        expect(screen.getByTestId('notice-change-sheet').textContent ?? '').not.toMatch(/[ऀ-ॿ]/);
    });
});
