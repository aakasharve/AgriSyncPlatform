// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 B7; founder round 1, answer 5 = C, D-220) — "playback off" is explained at the
 * moment he tries to play, never as a prompt on Home. The note that stands where ▶ would be ("मूळ आवाज उपलब्ध नाही.") is now a button;
 * it opens a small sheet with the approved words and two buttons. "चालू करा" asks to turn keeping ON exactly as the switch does (its
 * own first-grant confirmation, nothing saved until he agrees: never a silent flip); "नको" closes it and changes nothing.
 *
 * The REAL note, sheet, consent switch and consent hook run; only the server (consent read and write) is a stand-in.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ lang: 'mr' as 'mr' | 'en', getConsent: vi.fn(), updateConsent: vi.fn() }));
vi.mock('../../../../../infrastructure/api/AgriSyncClient', () => ({
    agriSyncClient: { getConsent: () => h.getConsent(), updateConsent: (body: unknown) => h.updateConsent(body) },
}));
vi.mock('../../../../../infrastructure/voice/voiceArchiveConsent', () => ({ observeArchiveConsentView: vi.fn(async () => null) }));
vi.mock('../../../../../infrastructure/storage/HeldSwitchChoicesStore', () => ({ discardHeldSwitchChoices: vi.fn(async () => undefined) }));
vi.mock('../../../../../infrastructure/storage/DexieDatabase', () => ({
    getDatabase: () => ({ attachments: { where: () => ({ equals: () => ({ count: async () => 0 }) }) } }),
}));
vi.mock('../../../../../i18n/LanguageContext', () => ({
    useOptionalLanguage: () => ({ language: h.lang, setLanguage: () => undefined, t: (k: string) => k }),
    useLanguage: () => ({ language: h.lang, setLanguage: () => undefined, t: (k: string) => k }),
}));

import { PlaybackUnavailableNote, peekPlaybackSwitch, publishPlaybackSwitch, resetPlaybackSwitchForTests } from '../playbackSwitch';
import ActivityFeedCard from '../../ActivityFeedCard';

const NOTE = 'मूळ आवाज उपलब्ध नाही.';
const WORDS = 'आवाज जपून ठेवणं बंद आहे. चालू केलं तर पुढच्या नोंदी ऐकता येतील.';
const OFF_DTO = {
    fullHistoryJournal: false, crossFarmAggregation: false, researchCorpusExport: false, version: 1, grantedAtUtc: null, withdrawnAtUtc: null,
};

beforeEach(() => {
    h.lang = 'mr';
    resetPlaybackSwitchForTests();
    publishPlaybackSwitch(false);
    h.getConsent.mockReset().mockResolvedValue(OFF_DTO);
    // The stand-in server remembers a write: the read after it answers what was written.
    h.updateConsent.mockReset().mockImplementation(async (body: { fullHistoryJournal: boolean }) => {
        const saved = { ...OFF_DTO, fullHistoryJournal: body.fullHistoryJournal };
        h.getConsent.mockResolvedValue(saved);
        return saved;
    });
});
afterEach(cleanup);

const openSheet = async () => {
    render(<PlaybackUnavailableNote testId="clip-off" />);
    fireEvent.click(screen.getByTestId('clip-off'));
    return screen.findByTestId('playback-off-sheet');
};
const turnOnButton = () => screen.getByRole('button', { name: 'चालू करा' });

describe('playback off, explained when he tries to play', () => {
    it('tapping the note opens the sheet with the approved words and buttons', async () => {
        render(<PlaybackUnavailableNote testId="clip-off" />);
        const note = screen.getByTestId('clip-off');
        expect(note).toHaveTextContent(NOTE);
        expect(note.tagName).toBe('BUTTON');
        expect(note).toHaveAttribute('type', 'button');
        expect(note).toHaveAttribute('data-playback-off', 'yes');
        expect(screen.queryByTestId('playback-off-sheet')).toBeNull();

        fireEvent.click(note);
        const sheet = await screen.findByTestId('playback-off-sheet');
        expect(sheet).toHaveAttribute('role', 'dialog');
        expect(within(sheet).getByTestId('playback-off-words')).toHaveTextContent(WORDS);
        expect(within(sheet).getByRole('button', { name: 'चालू करा' })).toBeInTheDocument();
        expect(within(sheet).getByRole('button', { name: 'नको' })).toBeInTheDocument();
        // The approved picture is the words and two buttons: the switch itself is not drawn in the sheet.
        expect(screen.queryByTestId('voice-retained-consent-toggle')).toBeNull();
        expect(sheet.textContent).not.toMatch(/[A-Za-z]/);
    });

    it('चालू करा raises turnOnRequest once', async () => {
        await openSheet();
        await waitFor(() => expect(turnOnButton()).toBeEnabled()); // the consent answer is in
        fireEvent.click(turnOnButton());
        // The switch's own first-grant confirmation opens - once - and nothing reaches the server until he agrees.
        expect(await screen.findAllByTestId('voice-retained-first-grant-banner')).toHaveLength(1);
        expect(h.updateConsent).not.toHaveBeenCalled();
        expect(peekPlaybackSwitch()).toBe(false);

        await act(async () => { fireEvent.click(screen.getByTestId('voice-retained-first-grant-confirm')); });
        await waitFor(() => expect(h.updateConsent).toHaveBeenCalledTimes(1));
        expect(h.updateConsent.mock.calls[0][0]).toMatchObject({ fullHistoryJournal: true });
        await waitFor(() => expect(peekPlaybackSwitch()).toBe(true));
        // Keeping is on now: the sheet has nothing left to explain and closes.
        await waitFor(() => expect(screen.queryByTestId('playback-off-sheet')).toBeNull());
    });

    it('चालू करा waits for the consent answer (a tap before it would be lost)', async () => {
        h.getConsent.mockReturnValue(new Promise(() => undefined)); // the server has not answered yet
        await openSheet();
        expect(turnOnButton()).toBeDisabled();
    });

    it('नको closes and changes nothing', async () => {
        await openSheet();
        fireEvent.click(screen.getByRole('button', { name: 'नको' }));
        expect(screen.queryByTestId('playback-off-sheet')).toBeNull();
        expect(screen.queryByTestId('voice-retained-first-grant-banner')).toBeNull();
        expect(h.updateConsent).not.toHaveBeenCalled();
        expect(peekPlaybackSwitch()).toBe(false);
        expect(screen.getByTestId('clip-off')).toHaveTextContent(NOTE); // he can ask again
    });

    it('Home shows no playback prompt', () => {
        // Today's activity card with a recording while keeping is off: the note where ▶ would be, and nothing more until he taps it.
        render(
            <ActivityFeedCard workDone="फवारणी" plotName="प्लॉट 1" cropName="द्राक्ष" cropColor="bg-violet-500" loggedBy="रामराव"
                timeLabel="10:00" statusTone="pending" audio={{ durationLabel: '0:12', playing: false, onToggle: vi.fn() }} onClick={vi.fn()} />,
        );
        expect(screen.getByTestId('card-play-off')).toHaveTextContent(NOTE);
        expect(screen.queryByTestId('playback-off-sheet')).toBeNull();
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByText(WORDS)).toBeNull();
        expect(screen.queryByText('चालू करा')).toBeNull();
        expect(h.getConsent).not.toHaveBeenCalled(); // not even the consent read, until he asks
    });

    it('English mode: the note, the words and the buttons in English only', async () => {
        h.lang = 'en';
        render(<PlaybackUnavailableNote testId="clip-off" />);
        expect(screen.getByTestId('clip-off')).toHaveTextContent('Original recording unavailable.');
        fireEvent.click(screen.getByTestId('clip-off'));
        const sheet = await screen.findByTestId('playback-off-sheet');
        expect(within(sheet).getByTestId('playback-off-words')).toHaveTextContent('Keeping your voice is off. Turn it on to listen to your next recordings.');
        expect(within(sheet).getByRole('button', { name: 'Turn on' })).toBeInTheDocument();
        expect(within(sheet).getByRole('button', { name: 'Not now' })).toBeInTheDocument();
        expect(sheet.textContent).not.toMatch(/[ऀ-ॿ]/);
    });
});
