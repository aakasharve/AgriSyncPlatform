/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: voice-flow-v2-2026-11-23 (F7) - the server's own question for an answer with no work (`unclearSegments[].userMessage`).
 * `useVoiceRecorder` is at its line ceiling, so the small piece that remembers it lives here: the recorder calls `noWorkError`
 * where it used to read `response.summary`; the nothing-understood card reads the question with `useNoWorkQuestion`. Display only.
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S7) - and the one answer with no work AND no words, "nothing
 * could be heard": `nothingHeardError` marks the recording's clip and returns the code the recorder faces draw their card
 * for (`NothingHeardAnswer`), which reads the recording with `nothingHeardRecording`.
 */
import { useSyncExternalStore } from 'react';
import { isNothingHeardAnswer, NOTHING_HEARD_ANSWER } from '../../core/domain/helpers/nothingHeardAnswer';
import { markClipNotHeard, type RecordingRef } from '../../infrastructure/voice/clipLogLink';

let question: string | null = null;
let silent: RecordingRef | null = null;

/** For an answer with no work: when nothing could be heard, the recorder's error code for it; else null. */
export async function nothingHeardError(response: unknown, typedWords: string, recording: RecordingRef | null): Promise<string | null> {
    if (!isNothingHeardAnswer(response, typedWords)) return null;
    silent = recording ? { clipId: recording.clipId, recordedAtUtc: recording.recordedAtUtc } : null;
    if (silent) await markClipNotHeard(silent);
    return NOTHING_HEARD_ANSWER;
}

/** The recording the latest "nothing could be heard" answer was about. */
export const nothingHeardRecording = (): RecordingRef | null => silent;
const listeners = new Set<() => void>();

/** Called by the recorder for an answer with no work: remembers the server's question and returns the error text it always used. */
export function noWorkError(response: { summary?: string; unclearSegments?: ReadonlyArray<{ userMessage?: string; userMessageEn?: string }> }): string {
    // Marathi and English both kept: the card picks by its own language.
    const first = (response.unclearSegments ?? []).find(s => !!s.userMessage?.trim() || !!s.userMessageEn?.trim());
    question = first ? JSON.stringify({ mr: first.userMessage?.trim() ?? '', en: first.userMessageEn?.trim() ?? '' }) : null;
    listeners.forEach(l => l());
    return response.summary || 'Input seems unrelated to selected crop.';
}

const subscribe = (l: () => void): (() => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** The server's question for the latest no-work answer in this language (Marathi falls back to nothing, never to English). */
export function useNoWorkQuestion(language: string | null | undefined): string | null {
    const raw = useSyncExternalStore(subscribe, () => question, () => null);
    if (!raw) return null;
    const both = JSON.parse(raw) as { mr: string; en: string };
    return (language === 'en' ? both.en : both.mr) || null;
}

export const clearNoWorkQuestionForTests = (): void => { question = null; listeners.forEach(l => l()); };
