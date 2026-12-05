/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane L8c-2, fix round 1 P001 + P002; founder TAP-1, R15) - what he SAID on the plan
 * form, understood by THE SAME voice parse the installed log uses: the batch audio path (`useVoiceRecorder` `runBatchAudioPath` ->
 * `BackendAiClient.parseInput` with the audio -> `submitVoiceAudioInput` -> `POST /shramsafal/ai/voice-parse`), no prompt change. The first
 * `plannedTasks` item fills the work and the "when" cue; with none, the words the result carries fill the work box.
 *
 * (The streaming parse is switched off in the installed app - `useStreamingParse: false` - and its transcribe call needs a farm id the
 * consumer never sends, so this form does not use it.)
 *
 * What the path itself does, accepted as its own: the server writes an AI job row (and its attempt), keeps the raw audio in its cold tier,
 * keeps a transcript row, and the phone keeps its 30-day processing clip. The TASK carries no voice reference (R15): nothing of the voice
 * is copied into it.
 *
 * It is never kept as a pending voice job: the parse is asked only while the phone is online, AND the offline queue is closed for the
 * duration of the call (`setOfflineVoiceQueueGate`, the RF2 correction precedent), so a net lost mid-call answers "not kept" and nothing
 * becomes a log draft later. The gate is put back the way the app's composition root sets it (`mayKeepOffline`) in a `finally`; calls
 * overlapping each other close it once and open it when the last one ends.
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S7) - an answer that says nothing could be heard is its own
 * outcome (`nothingHeard`): nothing is filled, and the recording's clip says "recorded", never "processed".
 */
import type { AudioData, CropProfile, FarmerProfile } from '../../../types';
import type { LogScope } from '../../../domain/types/log.types';
import type { VoiceParserPort } from '../../../application/ports';
import { BackendAiClient } from '../../../infrastructure/ai/BackendAiClient';
import { OFFLINE_DAY_REFUSED_MESSAGE, OFFLINE_NOT_KEPT_MESSAGE, OFFLINE_SAVED_MESSAGE, setOfflineVoiceQueueGate } from '../../../infrastructure/ai/offlineVoiceQueue';
import { mayKeepOffline } from '../../../core/speak/speakFlow';
import { isNotAReminder } from '../../../core/domain/helpers/plannedTaskTags';
import { isNothingHeardAnswer } from '../../../core/domain/helpers/nothingHeardAnswer';
import { readPlanHeard, type PlanHeard } from '../../../domain/ai/contracts/PlanHeard';
import { systemClock } from '../../../core/domain/services/Clock';
import { markClipNotHeard } from '../../../infrastructure/voice/clipLogLink';

/**
 * Slice 16 (F215): the timer the SERVER read from his own words (a deterministic reader, no model), riding inside the ONE planned-work item. A work holds
 * one timer. `heardWords` are the exact words it was read from (P8: the phone shows them beside each box it fills). Days here are the STORED day.
 */
export type SpokenTimer =
    | { kind: 'day'; fromDay: number; heardWords: string }
    | { kind: 'after'; afterWorkWords: string; usualDays: number; heardWords: string }
    | { kind: 'sign'; signWords: string; heardWords: string };

const wholeDay = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 3650;
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim().length > 0 ? v.trim() : null);

/** Reads the timer defensively from what the nested item carried; anything malformed is no timer (never a partial one). */
export function readSpokenTimer(raw: unknown): SpokenTimer | null {
    if (typeof raw !== 'object' || raw === null) return null;
    const o = raw as Record<string, unknown>;
    const heardWords = text(o.heardWords);
    if (!heardWords) return null;
    if (o.kind === 'day') return wholeDay(o.fromDay) ? { kind: 'day', fromDay: o.fromDay, heardWords } : null;
    if (o.kind === 'after') {
        const afterWorkWords = text(o.afterWorkWords);
        return afterWorkWords && wholeDay(o.usualDays) ? { kind: 'after', afterWorkWords, usualDays: o.usualDays, heardWords } : null;
    }
    if (o.kind === 'sign') {
        const signWords = text(o.signWords);
        return signWords ? { kind: 'sign', signWords, heardWords } : null;
    }
    return null;
}

export interface PlanSpeech {
    /** What he said, as words (the result's transcript; the first item's title when the result carries none). */
    transcript: string;
    /** The first planned task's title, or his own words when the parse found none. */
    title: string;
    /** The first planned task's spoken "when" ("उद्या", "३ दिवसांनी"), when it had one. */
    dueHint: string | null;
    /**
     * Lane CMP-T fix round (additive; the plan form ignores it): ONLY what the parse heard, as words - empty when the result carries no
     * transcript. `transcript` falls back to the first planned item's title; this never does, so a caller that must not put a task title
     * in someone's mouth (the तुलना reason box) reads this one.
     */
    words?: string;
    /** Slice 16: the timer he spoke, when the server was sure of one; absent otherwise. */
    spokenTimer?: SpokenTimer;
    /**
     * G33: what he SAID of the place, the person and how many (the server keeps each only when his own words held it), read from the
     * same planned item as the title. Absent = none of the three was heard.
     */
    heard?: PlanHeard;
    /** G33: the server took the item's place words off (`unsaidRemoved`), so the screen must not tell him that no place was said. */
    placeNotKept?: boolean;
}

export type PlanSpeechResult =
    | { ok: true; speech: PlanSpeech }
    | { ok: false; reason: 'offline' | 'failed' | 'nothingHeard' };

export interface PlanVoiceDeps {
    parser?: Pick<VoiceParserPort, 'parseInput'>;
    crops: CropProfile[];
    profile: FarmerProfile;
}

/** The planning parse is given no place (an empty scope): the form asks "कुठे" itself, and ties his place words to a plot only when one fits (CTX-1). */
const NO_SCOPE: LogScope = { selectedCropIds: [], selectedPlotIds: [], mode: 'single', applyPolicy: 'broadcast' };

let sharedParser: BackendAiClient | null = null;
const defaultParser = (): BackendAiClient => (sharedParser ??= new BackendAiClient());

const isOffline = (): boolean => typeof navigator !== 'undefined' && navigator.onLine === false;

const NOT_KEPT = new Set([OFFLINE_NOT_KEPT_MESSAGE, OFFLINE_SAVED_MESSAGE, OFFLINE_DAY_REFUSED_MESSAGE]);

/** How many plan calls hold the offline queue closed right now. */
let closers = 0;
async function withOfflineQueueClosed<T>(run: () => Promise<T>): Promise<T> {
    closers += 1;
    setOfflineVoiceQueueGate(() => false);
    try {
        return await run();
    } finally {
        closers -= 1;
        if (closers === 0) setOfflineVoiceQueueGate(mayKeepOffline);
    }
}

export async function understandPlanSpeech(audio: AudioData, deps: PlanVoiceDeps): Promise<PlanSpeechResult> {
    if (isOffline()) return { ok: false, reason: 'offline' };
    const parser = deps.parser ?? defaultParser();
    const recordedAtUtc = audio.recordedAtUtc ?? systemClock.nowISO(); // the recording's moment: it also finds its clip again
    try {
        const result = await withOfflineQueueClosed(() => parser.parseInput(
            {
                type: 'audio',
                data: audio.base64,
                mimeType: audio.mimeType,
                recordedAtUtc,
                ...(audio.durationMs !== undefined ? { inputSpeechDurationMs: audio.durationMs, inputRawDurationMs: audio.durationMs } : {}),
                ...(audio.clipId ? { idempotencyKey: audio.clipId } : {}), // S7: sent anyway after "nothing heard": the same clip
            },
            NO_SCOPE, deps.crops, deps.profile,
        ));
        if (!result.success || !result.data) {
            return { ok: false, reason: (result.error && NOT_KEPT.has(result.error)) || isOffline() ? 'offline' : 'failed' };
        }
        if (isNothingHeardAnswer(result.data, result.rawTranscript)) {
            await markClipNotHeard({ clipId: audio.clipId, recordedAtUtc });
            return { ok: false, reason: 'nothingHeard' };
        }
        // Audit 29 Nov, lane L4a: a title the server tagged as not his plan (said as done / not in his words) is not used; his own words are.
        const task = result.data.plannedTasks?.find(t => typeof t?.title === 'string' && t.title.trim().length > 0 && !isNotAReminder(t));
        const words = (result.rawTranscript ?? result.data.fullTranscript ?? '').trim();
        const title = task?.title.trim() ?? words;
        if (!title) return { ok: false, reason: 'failed' };
        // Round 3 (review L1): the timer of the SAME item the title came from - never a tagged item's; with no titled item, the first untagged one.
        // G33: the place, the person and the headcount are that same item's too, never borrowed from another.
        const ownItem = (task ?? result.data.plannedTasks?.find(t => !isNotAReminder(t))) as Record<string, unknown> | undefined;
        const spokenTimer = readSpokenTimer(ownItem?.spokenTimer);
        const heard = readPlanHeard(ownItem);
        const placeNotKept = Array.isArray(ownItem?.unsaidRemoved) && ownItem.unsaidRemoved.includes('placeWords');
        return {
            ok: true,
            speech: {
                transcript: words || title, title, dueHint: task?.dueHint?.trim() || null, words,
                ...(spokenTimer ? { spokenTimer } : {}),
                ...(Object.keys(heard).length > 0 ? { heard } : {}),
                ...(placeNotKept ? { placeNotKept } : {}),
            },
        };
    } catch {
        return { ok: false, reason: isOffline() ? 'offline' : 'failed' };
    }
}
