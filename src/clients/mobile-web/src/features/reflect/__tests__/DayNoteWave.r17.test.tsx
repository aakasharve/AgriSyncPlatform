// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R17 lane L2, "sound wave" option C, founder 17 Dec 2026) - on "आजचा आढावा" each voice
 * note's top line holds ONE small pill: ▶, short bars and the length. While it plays the pill is green and reads ०:१२ / ०:३०. Times and
 * lengths are in Marathi digits. The bars are a fixed picture per note (from its id), never measured loudness. The length shows only when
 * the phone knows it, otherwise —.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const lang = vi.hoisted(() => ({ value: 'mr' as 'mr' | 'en' }));
vi.mock('../../../i18n/LanguageContext', async (importActual) => ({
    ...(await importActual<typeof import('../../../i18n/LanguageContext')>()),
    useOptionalLanguage: () => ({ language: lang.value }),
}));
vi.mock('../../../core/session/FarmContext', () => ({ useOptionalFarmContext: () => null, useFarmContext: () => ({ currentFarmId: null }) }));
vi.mock('../../../services/harvestService', () => ({ getHarvestSessions: () => [], getOtherIncomeEntries: () => [] }));
vi.mock('../../attachments', () => ({ AttachmentList: () => null, useAttachmentRetry: () => ({ retryUpload: vi.fn() }) }));
vi.mock('../overview/useLogAttachmentCount', () => ({ useLogAttachmentCount: () => 0 }));
vi.mock('../../../core/telemetry/eventEmitters', () => ({ emitClosureSummaryViewed: vi.fn(), emitNextActionCreated: vi.fn() }));
vi.mock('../../../infrastructure/voice/logOriginalVoice', () => ({ fetchLogOriginalVoice: vi.fn() }));
vi.mock('../../../infrastructure/sync/PayloadValidator', () => ({ validatePayload: () => ({ ok: true }) }));

import type { DailyLog } from '../../../types';
import { clearAuthSession } from '../../../infrastructure/storage/AuthTokenStore';
import { resetPlaybackSwitchForTests } from '../../logs/components/voiceResult/playbackSwitch';
import type { WhoDeps } from '../../logs/components/voiceResult/resultModel';
import { DayNoteCards } from '../day/DayNoteCards';
import { anyLog, dayRecordings, type DayRecording } from '../day/dayRecordings';
import type { ListenKind } from '../day/listenModel';
import type { DayListen } from '../day/useDayListen';
import { reflectCopy } from '../reflectCopy';
import { CROPS, TODAY_KEY, log } from './reflectFixtures';

const ME = 'a1a1a1a1-0000-4000-8000-000000000001';
const LATIN_DIGIT = /[0-9]/;

const at = (hhmm: string) => `${TODAY_KEY}T${hhmm}:00.000Z`;
const said = (id: string, hhmm: string, extra: Partial<DailyLog> = {}): DailyLog =>
    log({ id, meta: { createdAtISO: at(hhmm), createdByOperatorId: ME, farmId: 'farm-1' }, fullTranscript: 'पाणी दिलं', irrigation: [{ id: `w-${id}`, durationHours: 1 }], ...extra });
const depsFor = (): WhoDeps => ({
    youIds: new Set([ME]), nameOf: () => undefined, ownName: 'प्रकाश', unknownLabel: reflectCopy('mr').unknownPerson, language: lang.value,
});
const recsOf = (logs: DailyLog[]): DayRecording[] => dayRecordings(logs, TODAY_KEY, anyLog, depsFor(), CROPS);

const listenWith = (over: Partial<DayListen> & { kind?: ListenKind } = {}): DayListen => {
    const { kind = 'clip', ...rest } = over;
    return {
        kindOf: () => kind,
        clipOf: rec => (kind === 'clip' ? { id: `clip-${rec.voiceLog.id}` } as never : undefined),
        playing: () => false, progress: 0, lengthOf: () => null, toggle: vi.fn(), stop: vi.fn(), farmOf: () => 'farm-1', ...rest,
    };
};
const cards = (notes: DayRecording[], listen: DayListen) => render(<DayNoteCards notes={notes} listen={listen} showWho={false} />);
const barsOf = (id: string) => Array.from(screen.getByTestId(`rf-note-${id}-bars`).children).map(b => (b as HTMLElement).style.height);

beforeEach(() => { lang.value = 'mr'; });
afterEach(() => { cleanup(); resetPlaybackSwitchForTests(); clearAuthSession(); });

describe('R17 sound wave C - the pill in the note card\'s top line', () => {
    it('one pill with the play button, bars and the length, next to the time; the time and the length are in Marathi digits', () => {
        const notes = recsOf([said('a', '09:16')]);
        cards(notes, listenWith({ lengthOf: () => 30 }));
        const top = screen.getByTestId('rf-note-a-top');
        const pill = within(top).getByTestId('rf-note-a-pill');
        expect(within(pill).getByTestId('rf-note-a-play')).toBeInTheDocument();
        expect(within(pill).getByTestId('rf-note-a-bars').children.length).toBeGreaterThanOrEqual(10);
        expect(within(pill).getByTestId('rf-note-a-length')).toHaveTextContent('०:३०');
        expect(top).toContainElement(screen.getByTestId('rf-note-a-time'));
        expect(screen.getByTestId('rf-note-a-time').textContent).not.toMatch(LATIN_DIGIT);
        expect(screen.getByTestId('rf-note-a-time').textContent).toMatch(/[०-९]/);
        expect(pill.textContent).not.toMatch(LATIN_DIGIT);
        expect(pill).toHaveAttribute('data-playing', 'no');
    });

    it('the length shows only when the phone knows it, otherwise —', () => {
        const notes = recsOf([said('a', '09:16'), said('b', '10:00')]);
        cards(notes, listenWith({ lengthOf: rec => (rec.voiceLog.id === 'a' ? 21 : null) }));
        expect(screen.getByTestId('rf-note-a-length')).toHaveTextContent('०:२१');
        expect(screen.queryByTestId('rf-note-b-length')).toBeNull();
        expect(within(screen.getByTestId('rf-note-b-pill')).getByTestId('rf-note-b-length-unknown')).toHaveTextContent('—');
    });

    it('while playing the pill is green and reads elapsed / total in Marathi digits', () => {
        const notes = recsOf([said('a', '09:16')]);
        cards(notes, listenWith({ lengthOf: () => 30, playing: () => true, progress: 0.4 }));
        const pill = screen.getByTestId('rf-note-a-pill');
        expect(pill).toHaveAttribute('data-playing', 'yes');
        expect(pill.className).toMatch(/emerald-700/);
        expect(screen.getByTestId('rf-note-a-length')).toHaveTextContent('०:१२ / ०:३०');
    });

    it('the pill plays the note and is at least 48 px tall to touch', () => {
        const notes = recsOf([said('a', '09:16')]);
        const toggle = vi.fn();
        cards(notes, listenWith({ lengthOf: () => 30, toggle }));
        const play = screen.getByTestId('rf-note-a-play');
        expect(screen.getByTestId('rf-note-a-pill').className).toMatch(/min-h-\[48px\]/);
        fireEvent.click(play);
        expect(toggle).toHaveBeenCalledTimes(1);
        expect(play.getAttribute('aria-label')).toBeTruthy();
    });

    it('the bars are a fixed picture per note: the same for the same id, different between ids, not changed by playing', () => {
        const notes = recsOf([said('a', '09:16'), said('b', '10:00')]);
        const { unmount } = cards(notes, listenWith({ lengthOf: () => 30 }));
        const a1 = barsOf('a'); const b1 = barsOf('b');
        expect(a1).not.toEqual(b1);
        unmount();
        cards(notes, listenWith({ lengthOf: () => 30, playing: () => true, progress: 0.5 }));
        expect(barsOf('a')).toEqual(a1);
    });

    it('a note whose sound is only on the server gets the SAME pill (bars, length in Marathi digits); its ▶ asks the server', async () => {
        const fetchVoice = vi.mocked((await import('../../../infrastructure/voice/logOriginalVoice')).fetchLogOriginalVoice);
        fetchVoice.mockResolvedValue({ kind: 'pending' } as never);
        const notes = recsOf([said('a', '09:16')]);
        cards(notes, listenWith({ kind: 'server', lengthOf: () => 12 }));
        const pill = screen.getByTestId('rf-note-a-pill');
        expect(within(pill).getByTestId('rf-note-a-bars').children.length).toBeGreaterThanOrEqual(10);
        expect(within(pill).getByTestId('rf-note-a-length')).toHaveTextContent('०:१२');
        expect(pill.textContent).not.toMatch(LATIN_DIGIT);
        const play = within(pill).getByTestId('ov-mini-play-a');
        await act(async () => { fireEvent.click(play); });
        expect(fetchVoice).toHaveBeenCalledWith('a', 'farm-1');
        expect(screen.getByTestId('ov-mini-pending-a')).toBeInTheDocument();
        expect(screen.getByTestId('rf-note-a-pill')).toBeInTheDocument(); // it stays for a retry
    });

    it('a server note recorded as webm (no length until read): the pill learns it from the player before playing and reads ०:१२ / ०:३०', async () => {
        // the phone's recorder writes webm, whose length the player reports only after a jump to its far end
        class WebmAudio extends EventTarget {
            static last: WebmAudio | null = null;
            duration = Infinity; readyState = 1; paused = true; private t = 0;
            ontimeupdate: (() => void) | null = null; onended: (() => void) | null = null;
            constructor() { super(); WebmAudio.last = this; }
            get currentTime() { return this.t; }
            set currentTime(v: number) {
                this.t = v > 1e10 ? 30 : v;
                // as a browser does: the length becomes known, and the event comes as its own task, never inside the jump
                if (v > 1e10 && !Number.isFinite(this.duration)) { this.duration = 30; setTimeout(() => this.dispatchEvent(new Event('durationchange')), 0); }
            }
            play() { this.paused = false; return Promise.resolve(); }
            pause() { this.paused = true; }
        }
        vi.stubGlobal('Audio', WebmAudio);
        const createUrl = URL.createObjectURL; const revokeUrl = URL.revokeObjectURL;
        URL.createObjectURL = () => 'blob:note'; URL.revokeObjectURL = () => undefined;
        try {
            const fetchVoice = vi.mocked((await import('../../../infrastructure/voice/logOriginalVoice')).fetchLogOriginalVoice);
            fetchVoice.mockResolvedValue({ kind: 'audio', blob: new Blob(['x'], { type: 'audio/webm' }) } as never);
            const notes = recsOf([said('a', '09:16')]);
            cards(notes, listenWith({ kind: 'server', lengthOf: () => null }));
            await act(async () => {
                fireEvent.click(screen.getByTestId('ov-mini-play-a'));
                await new Promise(r => setTimeout(r, 20));
            });
            const player = WebmAudio.last!;
            expect(player.currentTime).toBe(0); // back at the start before it plays
            expect(player.paused).toBe(false);
            await act(async () => { player.currentTime = 12; player.ontimeupdate?.(); });
            expect(screen.getByTestId('rf-note-a-pill')).toHaveAttribute('data-playing', 'yes');
            expect(screen.getByTestId('rf-note-a-length')).toHaveTextContent('०:१२ / ०:३०');
        } finally {
            URL.createObjectURL = createUrl; URL.revokeObjectURL = revokeUrl;
            vi.unstubAllGlobals();
        }
    });

    it('a server note with an unknown length shows — in its pill, never a made-up number', () => {
        const notes = recsOf([said('a', '09:16')]);
        cards(notes, listenWith({ kind: 'server', lengthOf: () => null }));
        expect(within(screen.getByTestId('rf-note-a-pill')).getByTestId('rf-note-a-length-unknown')).toHaveTextContent('—');
    });

    it('a note with nothing to hear has no pill and no made-up length', () => {
        const notes = recsOf([said('a', '09:16')]);
        cards(notes, listenWith({ kind: 'none' }));
        expect(screen.queryByTestId('rf-note-a-pill')).toBeNull();
        expect(screen.queryByTestId('rf-note-a-length')).toBeNull();
    });

    it('in English mode the digits stay 0-9', () => {
        lang.value = 'en';
        const notes = recsOf([said('a', '09:16')]);
        cards(notes, listenWith({ lengthOf: () => 30 }));
        expect(screen.getByTestId('rf-note-a-length')).toHaveTextContent('0:30');
    });
});
