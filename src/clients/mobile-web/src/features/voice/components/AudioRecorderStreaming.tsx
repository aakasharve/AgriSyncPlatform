/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VOICE_LATENCY_PIPELINE_V2 Phase 2 — sibling of AudioRecorder.tsx.
 * Same prop contract, same callback shape, byte-for-byte identical UI.
 * Internally swaps MediaRecorder for the streaming PCM pipeline:
 *   StreamingPcmRecorder → StreamingSilenceTrimmer + StreamingHasher (live during recording)
 *   On stop: VoicePreprocessor.processStreamingResult → encoded webm Blob.
 *
 * Mount-gated by DEFAULT_VOICE_CONFIG.streamingPcm.enabled (default false).
 * When the flag flips, this is the recorder users get; until then it's
 * dead code by flag.
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I12) — it shows the SAME founder-approved
 * face as AudioRecorder (`recorder/RecorderFace`). Its level meter listens to the recorder's own
 * live stream through the read-only `StreamingPcmRecorder.liveStream`; capture, trim, hash and
 * encode are untouched.
 *
 * Voice repair round 2 (founder 4 Dec 2026): each recording is its own `Session`, from the moment the mic starts opening until
 * its sound is handed on or dropped. For all of that time the app is told the mic is open (`holdMicOpen`); leaving mid-start
 * closes the microphone; a new start waits for the one before to finish, so Stop and Cancel are never left dead; the screen is
 * kept awake; lost or possibly lost sound is watched (`captureWatch`), said at once, and said again after Stop.
 *
 * S7 (founder test, 4 Dec 2026): after Stop the recorder's own samples say whether anything was heard (`heardCheck`). Nothing
 * heard = not sent to be turned into words: kept on the phone, and he decides (`NothingHeard`). Silence never stops the mic.
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { AudioData } from '../../../types';
import { useMicLevel } from '../hooks/useMicLevel';
import RecorderFace from './recorder/RecorderFace';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { AUTO_STOP_SEC, LIVE_ENCODE_AFTER_SEC, REC_WORDS, keptNoteOf, readableError } from './recorder/recorderWords';
import { retireKeptInput, useKeptInput } from '../keptInput';
import { watchCapture, type CaptureState, type CaptureWatch } from './recorder/captureWatch';
import { holdScreenAwake } from './recorder/wakeLock';
import { forgetRecordingEnding, noteRecordingCut, noteRecordingLimitEnded } from './recorder/recordingEndings';
import { holdMicOpen } from '../../../shared/utils/recordingPathBusy';
import { startLiveEncoder, type LiveEncoder } from './recorder/liveEncoder';
import { mulawWavOf, RAW_UPLOAD_MIME } from './recorder/rawSoundUpload';
import { keepUnheard, nothingWasHeard, offerShorterWireCopy, type UnheardRecording } from './recorder/heardCheck';
import { NothingHeard, NothingHeardAnswer } from './recorder/NothingHeard';
import { nothingHeardRecording } from '../noWorkAnswer';
import { NOTHING_HEARD_ANSWER } from '../../../core/domain/helpers/nothingHeardAnswer';
import { useOptionalFarmContext } from '../../../core/session/FarmContext';
import { DEFAULT_VOICE_CONFIG } from '../../../infrastructure/voice/types';
import { StreamingPcmRecorder } from '../../../infrastructure/voice/StreamingPcmRecorder';
import { StreamingSilenceTrimmer } from '../../../infrastructure/voice/StreamingSilenceTrimmer';
import { StreamingHasher } from '../../../infrastructure/voice/StreamingHasher';
import { VoicePreprocessor } from '../../../infrastructure/voice/VoicePreprocessor';
import { VoiceIdempotency } from '../../../infrastructure/voice/VoiceIdempotency';
import { markVoice } from '../../../infrastructure/voice/voiceTiming';
import type { RecorderFlowV2 } from './recorder/flowV2Types';
import { LiveWordsSession } from '../liveWords/liveWordsSession';
import { isLiveWordsEnabled } from '../../../app/featureFlags';
import { PhraseChunker } from '../liveWords/phraseChunker';

interface AudioRecorderStreamingProps {
  onAudioCaptured: (audioData: AudioData) => void;
  onTextCaptured?: (text: string) => void;
  disabled?: boolean;
  externalError?: string | null;
  transcript?: string;
  suggestInteraction?: boolean;
  onRequestContextSelection?: () => void;
  /** Fired the instant Stop is tapped, BEFORE the heavy trim/encode/hash +
   *  base64 finalize work, so the parent paints the processing banner with zero
   *  latency (voice-live-captions-banner-2026-06-10). */
  onProcessingStart?: () => void;
  /** Told when the mic starts / stops listening (the entry flow hides its choices meanwhile). */
  onRecordingChange?: (recording: boolean) => void;
  /** Told when the PHONE itself judges a recording silent: nothing is sent, and the card stands here. */
  onNothingHeard?: () => void;
  /** spec voice-flow-v2-2026-11-23 — handed to RecorderFace as is. */
  flowV2?: RecorderFlowV2;
  /**
   * spec plr-d10 (voice live words, 28 Nov 2026) — the farm this recording belongs to. With it AND the v2 flow on, the words he is
   * saying appear on the recording screen while he speaks (a phrase at a time). Absent = no live words, today's recorder.
   */
  liveWordsFarmId?: string;
}

async function blobToBase64NoPrefix(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const idx = result.indexOf(',');
      if (idx < 0) {
        reject(new Error('Unable to encode audio for upload.'));
        return;
      }
      resolve(result.slice(idx + 1));
    };
    reader.onerror = () => reject(new Error('FileReader failed while encoding audio.'));
    reader.readAsDataURL(blob);
  });
}

/** One recording, from the moment the mic starts opening until its sound is handed on or dropped. */
interface Session {
  recorder: StreamingPcmRecorder | null;
  trimmer: StreamingSilenceTrimmer | null;
  hasher: StreamingHasher | null;
  /** Lane V-1 — the same sound encoded while he speaks; a recording of LIVE_ENCODE_AFTER_SEC or more (today: every one) is sent from it. */
  liveEncoder: LiveEncoder | null;
  watch: CaptureWatch | null;
  releaseAwake: (() => void) | null;
  startedAt: number;
  /** The microphone opened (false while it is still opening). */
  open: boolean;
  /** He cancelled it, or the screen went away while it was opening: nothing of it is sent. */
  cancelled: boolean;
}

const newSession = (): Session => ({ recorder: null, trimmer: null, hasher: null, liveEncoder: null, watch: null, releaseAwake: null, startedAt: 0, open: false, cancelled: false });

/** A microphone that has not opened after this long no longer holds the app (an unanswered permission sheet, a phone that hangs). */
export const MIC_OPENING_HOLD_MS = 20_000;

const AudioRecorderStreaming: React.FC<AudioRecorderStreamingProps> = ({
  onAudioCaptured,
  onTextCaptured,
  disabled,
  externalError,
  transcript,
  suggestInteraction,
  onRequestContextSelection,
  onProcessingStart,
  onRecordingChange,
  onNothingHeard,
  flowV2,
  liveWordsFarmId,
}) => {
  const [isRecording, setIsRecording] = useState(false);
  const [duration, setDuration] = useState(0);
  // I12-V1-m3 — the mic's own failure, in Marathi whatever the app language; its technical cause
  // (`internalErrorCode`) is kept apart and never shown as words.
  const [internalError, setInternalError] = useState<string | null>(null);
  const [internalErrorCode, setInternalErrorCode] = useState<string | null>(null);
  // I12 — the recorder's own live stream, ONLY so the level meter can listen; and two facts the face needs.
  const [liveStream, setLiveStream] = useState<MediaStream | null>(null);
  const [micRefused, setMicRefused] = useState(false);
  const [lastInputTyped, setLastInputTyped] = useState(false);
  // S7: the last recording, when nothing was heard in it: said so, kept, and waiting for what he decides.
  const [unheard, setUnheard] = useState<UnheardRecording | null>(null);
  const currentFarmId = useOptionalFarmContext()?.currentFarmId;
  const level = useMicLevel(isRecording ? liveStream : null);
  // Voice live words: the words heard so far in what he is saying (display only; his recording and its parse never depend on it).
  const [liveWords, setLiveWords] = useState('');
  const liveWordsRef = useRef<LiveWordsSession | null>(null);
  // Founder 28 Nov: no live words for the pilot. With the build switch off (unset = off) no session starts, so no piece of his
  // sound leaves the phone for live words and the strip keeps its calm line.
  const liveWordsOn = isLiveWordsEnabled() && flowV2?.silenceHelp === true && !!liveWordsFarmId && liveWordsFarmId !== 'unknown-farm';
  const endLiveWords = () => {
    liveWordsRef.current?.stop();
    liveWordsRef.current = null;
    setLiveWords('');
  };
  // spec plr-d10 (part 03, A3): the final recording screen buzzes once per finished sentence. The sentences are cut on the phone
  // (`PhraseChunker`, the live-words lane's own cut, fed a COPY of each frame): nothing is sent anywhere and nothing recorded changes.
  const [phrases, setPhrases] = useState(0);
  const phraseRef = useRef<PhraseChunker | null>(null);
  const phrasesOn = flowV2?.listening === true;

  // An English message from the parse service is shown as plain Marathi (no English on this screen).
  const language = useOptionalLanguage()?.language;
  // P4: his words were kept (a server failure; in v2 also offline, once written): a calm line, not the red error box.
  const kept = useKeptInput(externalError);
  const keptNote = keptNoteOf(externalError, language, flowV2 !== undefined, kept);
  const answeredSilent = externalError === NOTHING_HEARD_ANSWER; // S7: the server heard nothing in it: its own card, no red box
  const parseError = answeredSilent ? null : externalError;
  const displayError = keptNote ? null : parseError ? readableError(parseError, language, kept?.typed) : internalError;

  const recordingChangeRef = useRef(onRecordingChange);
  recordingChangeRef.current = onRecordingChange;
  useEffect(() => { recordingChangeRef.current?.(isRecording); }, [isRecording]);

  const sessionRef = useRef<Session | null>(null); // the recording now opening or listening
  const finishingRef = useRef<Promise<void> | null>(null); // the one before it, still being handed on or dropped
  const mountedRef = useRef(true);
  const preprocessorRef = useRef<VoicePreprocessor | null>(null);
  const timerRef = useRef<number | null>(null);
  // Round 2: lost or possibly lost sound, as the watch reports it; the face says it at once.
  const [capture, setCapture] = useState<CaptureState | undefined>(undefined);
  const holdRef = useRef<(() => void) | null>(null);
  const protect = useCallback(() => { holdRef.current ??= holdMicOpen(); }, []);
  const unprotect = useCallback(() => { holdRef.current?.(); holdRef.current = null; }, []);
  const capturedRef = useRef(onAudioCaptured);
  capturedRef.current = onAudioCaptured;
  const processingRef = useRef(onProcessingStart);
  processingRef.current = onProcessingStart;
  const nothingHeardRef = useRef(onNothingHeard);
  nothingHeardRef.current = onNothingHeard;

  const ensurePreprocessor = (): VoicePreprocessor => {
    if (!preprocessorRef.current) {
      preprocessorRef.current = new VoicePreprocessor(DEFAULT_VOICE_CONFIG);
    }
    return preprocessorRef.current;
  };

  const startRecording = useCallback(async () => {
    if (sessionRef.current) return; // already opening or listening
    const session = newSession();
    sessionRef.current = session;
    protect(); // from the first moment: nothing may leave under an opening microphone
    const openingHold = window.setTimeout(() => { if (sessionRef.current === session && !session.open) unprotect(); }, MIC_OPENING_HOLD_MS);
    retireKeptInput(); // he starts something else: the earlier input's kept line and mark go (review B001)
    setInternalError(null);
    setInternalErrorCode(null);
    setMicRefused(false);

    const gone = () => !mountedRef.current || session.cancelled || sessionRef.current !== session;
    // Cancelled, or the screen went away, while it was opening: the microphone is closed and nothing is sent.
    const drop = async () => {
      session.watch?.stop();
      session.releaseAwake?.();
      void session.liveEncoder?.stop();
      await session.recorder?.stop().catch(() => undefined);
      if (sessionRef.current === session) sessionRef.current = null;
      if (!sessionRef.current) unprotect();
    };

    try {
      if (finishingRef.current) await finishingRef.current; // the recording before this one finishes first
      if (gone()) { await drop(); return; }
      setUnheard(null); // he is speaking again (the clip of the one before stays on the phone)
      const trimmer = new StreamingSilenceTrimmer(DEFAULT_VOICE_CONFIG.silence);
      const hasher = new StreamingHasher();
      const recorder = new StreamingPcmRecorder(DEFAULT_VOICE_CONFIG.streamingPcm);
      session.trimmer = trimmer;
      session.hasher = hasher;
      session.recorder = recorder;

      await recorder.start((frame) => {
        trimmer.feed(frame);
        hasher.feed(frame);
        session.watch?.frame();
        if (sessionRef.current !== session) return;
        liveWordsRef.current?.feed(frame); // a COPY is read; what is recorded is untouched
        if (phraseRef.current?.feed(frame)) setPhrases((n) => n + 1); // a COPY too: one finished sentence, counted on the phone
      });
      if (gone()) { await drop(); return; }

      // Voice live words (display only, never blocks): the session cuts his speech into phrases and shows each one's words.
      liveWordsRef.current?.stop();
      liveWordsRef.current = null;
      const rate = recorder.sampleRate;
      if (liveWordsOn && liveWordsFarmId && rate) {
        liveWordsRef.current = new LiveWordsSession({ farmId: liveWordsFarmId, sampleRate: rate, onWords: setLiveWords });
      }
      setPhrases(0);
      phraseRef.current = phrasesOn && rate ? new PhraseChunker({ sampleRate: rate }) : null;

      forgetRecordingEnding();
      session.open = true;
      protect();
      session.startedAt = Date.now();
      session.watch = watchCapture({
        stream: recorder.liveStream,
        context: typeof recorder.watchContext === 'function'
          ? { state: () => recorder.contextState, watch: (heard) => recorder.watchContext(heard), resume: () => recorder.resumeContext() }
          : undefined,
      }, (next) => { if (sessionRef.current === session) setCapture(next); });
      session.releaseAwake = holdScreenAwake();
      setCapture(session.watch.state());
      setIsRecording(true);
      setLastInputTyped(false);
      setLiveStream(recorder.liveStream ?? null);
      session.liveEncoder = startLiveEncoder(recorder.liveStream);

      timerRef.current = window.setInterval(() => {
        // The clock counts the sound being captured: it stands still while the microphone is lost (round 2).
        const currentDuration = Math.floor((session.watch?.capturedMs() ?? Date.now() - session.startedAt) / 1000);
        setDuration(currentDuration);
        if (currentDuration >= AUTO_STOP_SEC) {
          // The one LENGTH limit (never silence, never inactivity): warned for the whole last minute, and said after stop.
          noteRecordingLimitEnded();
          // Through the ref: this timer is made once, and a `stopRecording` of that first render never stopped (lane V-1, P5).
          void stopRecordingRef.current();
        }
      }, 1000);
    } catch (err) {
      session.watch?.stop();
      session.releaseAwake?.();
      void session.recorder?.stop().catch(() => undefined);
      if (sessionRef.current === session) sessionRef.current = null;
      if (!sessionRef.current) unprotect();
      if (!mountedRef.current) return;
      // Keep the precise cause. A worklet/module load failure (the addModule 404) shows a
      // non-permission error name here, which distinguishes it from a genuine getUserMedia
      // denial. I12-V1-m3: not appended to the farmer's words (no English on this screen);
      // it rides on the error box as `data-error-code` and in the console.
      const name = (err as { name?: string })?.name || 'Error';
      console.error('Error accessing microphone (streaming):', err);
      // A refusal is the farmer's/OS's decision, not a fault: say the typing route is open
      // (same wording as AudioRecorder). Tapping the mic again asks the OS again.
      setMicRefused(name === 'NotAllowedError');
      setInternalError(name === 'NotAllowedError' ? REC_WORDS.micDenied : REC_WORDS.micError);
      setInternalErrorCode(name);
      setIsRecording(false);
    } finally {
      window.clearTimeout(openingHold);
    }
  }, [liveWordsOn, liveWordsFarmId, phrasesOn, protect, unprotect]);

  /** Closes one recording and hands its sound on (or drops it, if he cancelled it). */
  const finish = async (session: Session): Promise<void> => {
    const watched = session.watch?.state();
    const capturedMs = session.watch?.capturedMs();
    session.watch?.stop();
    const { trimmer, hasher, liveEncoder } = session;
    session.liveEncoder = null;
    const spokenSec = (Date.now() - session.startedAt) / 1000;

    try {
      // Lane V-1 — the live encoding ends first, while the microphone is still open (the recorder's stop closes it).
      // Review B003: that stop answers within LIVE_STOP_TIMEOUT_MS or counts as failed, and the PCM recorder is
      // stopped whatever it did — the stop always completes.
      let liveBlob: Blob | null = null;
      try {
        liveBlob = liveEncoder ? await liveEncoder.stop() : null;
      } catch {
        liveBlob = null;
      }
      const recording = await session.recorder!.stop();

      if (session.cancelled) {
        // Cancel path: drop the recording, do not emit.
        return;
      }

      if (!trimmer || !hasher) {
        console.warn('[AudioRecorderStreaming] missing trimmer/hasher refs; aborting emit.');
        return;
      }

      // Round 2: a recording with sound missing is never passed off as whole: noted before the next screen is drawn.
      if (watched?.cut || watched?.maybeCut) noteRecordingCut(watched.cut ? 'certain' : 'possible');

      // With sound missing, the length said is the sound there is, not the time that passed.
      const durationMs = Math.round(watched?.cut && capturedMs !== undefined ? capturedMs : recording.durationMs || spokenSec * 1000);
      // His sound as it travels and as it is kept: encoded while he spoke, or (that failed) a complete WAV of the samples.
      const asRecorded = async (): Promise<AudioData> => {
        const blob = liveBlob ?? mulawWavOf(recording.pcm, recording.sampleRate);
        return { blob, base64: await blobToBase64NoPrefix(blob), mimeType: liveBlob ? 'audio/webm' : RAW_UPLOAD_MIME, encodedLive: true, durationMs };
      };

      // S7: nothing heard = nothing to turn into words (silence can come back as words he never said). Decided BEFORE the
      // waiting screen: nothing is being understood.
      if (nothingWasHeard(recording, liveBlob !== null)) {
        const cut = watched?.cut ? 'certain' : watched?.maybeCut ? 'possible' : null;
        setUnheard(await keepUnheard(await asRecorded(), liveWordsFarmId ?? currentFarmId ?? 'unknown-farm', cut));
        nothingHeardRef.current?.();
        return;
      }

      // BANNER LATENCY FIX (voice-live-captions-banner-2026-06-10): the recorder
      // has stopped and we're committed to emitting — paint the processing banner
      // NOW, before the heavy processStreamingResult (encode) + base64 below that
      // otherwise delay onAudioCaptured (and thus the banner) by the full finalize
      // time. Placed AFTER recorder.stop() so flipping status (which unmounts this
      // recorder block) cannot race the in-flight stop.
      processingRef.current?.();

      // Lane V-1 / voice-instant-phase-a (Task 1) — a recording is NEVER re-encoded in real time after the stop: it goes as
      // it was encoded while he spoke, or — review B002, the live encoding failed or returned nothing — as the recorder's
      // own sound (a complete mu-law WAV, written in one pass). Either way it is complete; a wall-clock-cut encode is
      // never sent as whole. (`>=`: with the limit at 0 even a recording stopped at once takes this path.)
      if (spokenSec >= LIVE_ENCODE_AFTER_SEC) {
        const audio = await asRecorded();
        await offerShorterWireCopy(recording, audio.blob, liveBlob !== null); // long dead stretches do not travel
        capturedRef.current(audio);
        return;
      }

      const sessionId = VoiceIdempotency.createSessionId();
      const farmId = 'unknown-farm'; // useVoiceRecorder downstream resolves the real farmId
      // processStreamingResult emits its own internal marks (voice:trim-finalize-done,
      // voice:encode-done, voice:hash-done) and matching span measures.
      const result = await ensurePreprocessor().processStreamingResult({
        recording,
        trimmer,
        hasher,
        sessionId,
        farmId,
      });

      const base64 = await blobToBase64NoPrefix(result.audioBlob);

      try { performance.mark('voice:emit'); } catch { /* observability-only */ }
      try { performance.measure('voice:streaming-emit', 'voice:hash-done', 'voice:emit'); } catch { /* duplicate-name in same session */ }
      try { performance.measure('voice:streaming-total', 'voice:stop', 'voice:emit'); } catch { /* duplicate-name in same session */ }

      // Match AudioRecorder.tsx's onAudioCaptured shape byte-for-byte:
      // { blob, base64, mimeType } where mimeType is 'audio/webm' (no codec suffix).
      // Lane V-1 fix pass (B002): an encode that could not finish in time falls back to a complete WAV — it is
      // labelled as the WAV it is, never as WebM.
      capturedRef.current({
        blob: result.audioBlob,
        base64,
        mimeType: result.mimeType.startsWith('audio/wav') ? 'audio/wav' : 'audio/webm',
      });
    } catch (err) {
      console.error('Error finalizing streaming recording:', err);
      setInternalError(REC_WORDS.micError);
    } finally {
      session.releaseAwake?.();
    }
  };
  const finishRef = useRef(finish);
  finishRef.current = finish;

  const stopRecording = useCallback(async () => {
    const session = sessionRef.current;
    if (!session || !session.open) return;
    sessionRef.current = null;

    // VOICE_LATENCY_PIPELINE_V2 perf instrumentation (Step 4) — streaming path entry mark.
    markVoice('stop'); // also the `voice:stop` performance mark; starts this recording's timing (voice_timing)

    endLiveWords(); // no more phrases leave the phone once he has stopped; the words shown go away with the screen
    phraseRef.current = null;
    setIsRecording(false);
    setLiveStream(null);
    setCapture(undefined);
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setDuration(0);

    const finishing: Promise<void> = finishRef.current(session).finally(() => {
      if (finishingRef.current === finishing) finishingRef.current = null;
      if (!sessionRef.current) unprotect();
    });
    finishingRef.current = finishing;
    await finishing;
  }, [unprotect]);
  // The latest stopRecording, for the timer made once in startRecording.
  const stopRecordingRef = useRef(stopRecording);
  stopRecordingRef.current = stopRecording;

  const cancelRecording = useCallback(() => {
    const session = sessionRef.current;
    if (!session) { setDuration(0); return; }
    session.cancelled = true;
    if (session.open) { void stopRecording(); return; }
    // Still opening: the start sees this and closes the microphone.
    sessionRef.current = null;
    unprotect();
    setDuration(0);
  }, [stopRecording, unprotect]);

  // "रद्द करून पुन्हा बोला" on the lost-sound warning: his choice to drop this one and begin again.
  const restartRecording = useCallback(() => {
    cancelRecording();
    void startRecording();
  }, [cancelRecording, startRecording]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current) clearInterval(timerRef.current);
      liveWordsRef.current?.stop();
      liveWordsRef.current = null;
      phraseRef.current = null;
      // A recording still opening or listening goes with the screen, and its microphone is closed. One already being handed
      // on (after Stop) is left to finish.
      const session = sessionRef.current;
      sessionRef.current = null;
      if (session) {
        session.cancelled = true;
        session.watch?.stop();
        session.releaseAwake?.();
        void session.liveEncoder?.stop();
        // Best-effort cleanup; recorder.stop() is async and we don't await on unmount.
        void session.recorder?.stop().catch(() => {});
      }
      unprotect();
    };
  }, [unprotect]);

  // "तरीही पाठवा" — his choice: that same sound, under the same clip, down the same road as any recording.
  const sendUnheard = () => {
    if (!unheard) return;
    setUnheard(null);
    markVoice('stop'); // this recording's timing starts at his tap
    if (unheard.cut) noteRecordingCut(unheard.cut); // noted afresh: the screen after this send says it too
    processingRef.current?.();
    capturedRef.current(unheard.audio);
  };

  const sendTyped = useCallback((text: string) => {
    forgetRecordingEnding();
    setUnheard(null);
    setLastInputTyped(true);
    onTextCaptured?.(text);
  }, [onTextCaptured]);

  const notHeard = isRecording ? null : unheard;
  return (
    <>
      {notHeard && <NothingHeard recording={notHeard} disabled={disabled} onSpeakAgain={() => { void startRecording(); }} onSendAnyway={sendUnheard} />}
      {answeredSilent && !isRecording && !notHeard && <NothingHeardAnswer recording={nothingHeardRecording()} disabled={disabled} onSpeakAgain={() => { void startRecording(); }} />}
      <RecorderFace
        isRecording={isRecording}
        seconds={duration}
        level={level}
        disabled={disabled}
        suggest={suggestInteraction}
        // While "nothing was heard" stands, nothing said about an EARLIER recording stands beside it.
        error={notHeard ? null : displayError}
        keptNote={notHeard ? null : keptNote}
        keptSaved={flowV2 !== undefined && kept?.saved === true}
        errorCode={parseError ? null : internalErrorCode}
        transcript={notHeard ? undefined : transcript}
        lastInputTyped={lastInputTyped}
        micRefused={micRefused}
        onStart={() => { void startRecording(); }}
        onStop={() => { void stopRecording(); }}
        onCancel={cancelRecording}
        capture={capture}
        onRestart={restartRecording}
        onRequestContextSelection={onRequestContextSelection}
        onTextCaptured={onTextCaptured ? sendTyped : undefined}
        flowV2={flowV2}
        liveWords={liveWords}
        phrases={phrases}
      />
    </>
  );
};

export default AudioRecorderStreaming;
