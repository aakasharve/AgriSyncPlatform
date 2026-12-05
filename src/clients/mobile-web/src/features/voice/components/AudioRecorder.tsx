/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * The batch (MediaRecorder) recorder (today switched off: `streamingPcm.enabled`). HOW audio is captured and handed on: one
 * MediaRecorder on the mic stream, chunks -> one audio/webm Blob -> base64 -> `onAudioCaptured`,
 * auto-stop at `AUTO_STOP_SEC` (the one limit, `recorder/recorderWords`), cancel empties the chunks
 * (the clip is discarded).
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I12, LP-04, LP-06) — what it SHOWS is the
 * founder-approved mic (`recorder/RecorderFace`): his sentence on the idle card, "ऐकत आहे" with a
 * LIVE level meter (an AnalyserNode that only listens to this same stream), the stop hint after 10 s,
 * cancel set apart, and the quiet "type instead" way in (same `onTextCaptured` parse as before).
 *
 * Voice repair round 2 (founder 4 Dec 2026), as in the streaming recorder: the app is told the mic is open from the start of
 * opening (`holdMicOpen`); leaving mid-start closes it; the screen is kept awake; lost sound is said (`captureWatch`), and a
 * microphone that dies waits for HIS stop before anything is sent, which the next screen then calls cut.
 *
 * S7 (founder test, 4 Dec 2026): the streaming recorder's rule, here too (`recorder/heardCheck`): nothing heard = not sent,
 * kept, and he decides. This recorder has no samples of its own, so they are read back from the recording; a phone that
 * cannot read them sends it as before.
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { AudioData } from '../../../types';
import { acquireMicStream } from '../../../infrastructure/voice/acquireMicStream';
import { markVoice } from '../../../infrastructure/voice/voiceTiming';
import { useMicLevel } from '../hooks/useMicLevel';
import RecorderFace from './recorder/RecorderFace';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { AUTO_STOP_SEC, LIVE_ENCODE_AFTER_SEC, REC_WORDS, keptNoteOf, readableError } from './recorder/recorderWords';
import { retireKeptInput, useKeptInput } from '../keptInput';
import { forgetRecordingEnding, noteRecordingCut, noteRecordingLimitEnded } from './recorder/recordingEndings';
import { NOTHING_LOST, watchCapture, type CaptureState, type CaptureWatch } from './recorder/captureWatch';
import { holdScreenAwake } from './recorder/wakeLock';
import { holdMicOpen } from '../../../shared/utils/recordingPathBusy';
import { keepUnheard, nothingWasHeard, offerShorterWireCopy, soundOfBlob, type UnheardRecording } from './recorder/heardCheck';
import { NothingHeard, NothingHeardAnswer } from './recorder/NothingHeard';
import { nothingHeardRecording } from '../noWorkAnswer';
import { NOTHING_HEARD_ANSWER } from '../../../core/domain/helpers/nothingHeardAnswer';
import { VoicePreprocessor } from '../../../infrastructure/voice/VoicePreprocessor';
import { useOptionalFarmContext } from '../../../core/session/FarmContext';
import type { RecorderFlowV2 } from './recorder/flowV2Types';

interface AudioRecorderProps {
  onAudioCaptured: (audioData: AudioData) => void;
  onTextCaptured?: (text: string) => void;
  disabled?: boolean;
  externalError?: string | null;
  transcript?: string;
  suggestInteraction?: boolean;
  onRequestContextSelection?: () => void;
  /** Told when the mic starts / stops listening (the entry flow hides its choices meanwhile). */
  onRecordingChange?: (recording: boolean) => void;
  /** Told when the PHONE itself judges a recording silent: nothing is sent, and the card stands here. */
  onNothingHeard?: () => void;
  /** spec voice-flow-v2-2026-11-23 — handed to RecorderFace as is. */
  flowV2?: RecorderFlowV2;
}

const AudioRecorder: React.FC<AudioRecorderProps> = ({ onAudioCaptured, onTextCaptured, disabled, externalError, transcript, suggestInteraction, onRequestContextSelection, onRecordingChange, onNothingHeard, flowV2 }) => {
  const nothingHeardRef = useRef(onNothingHeard);
  nothingHeardRef.current = onNothingHeard;
  const [isRecording, setIsRecording] = useState(false);
  const [duration, setDuration] = useState(0);
  // I12-V1-m3 — the mic's own failure, in Marathi whatever the app language; its technical cause
  // (`internalErrorCode`) is kept apart and never shown as words.
  const [internalError, setInternalError] = useState<string | null>(null);
  const [internalErrorCode, setInternalErrorCode] = useState<string | null>(null);
  // I12 — the open mic stream, ONLY so the level meter can listen to it; and two facts the face needs.
  const [liveStream, setLiveStream] = useState<MediaStream | null>(null);
  const [micRefused, setMicRefused] = useState(false);
  const [lastInputTyped, setLastInputTyped] = useState(false);
  const [opening, setOpening] = useState(false);
  const [capture, setCapture] = useState<CaptureState>(NOTHING_LOST);
  // S7: the last recording, when nothing was heard in it.
  const [unheard, setUnheard] = useState<UnheardRecording | null>(null);
  const takeRef = useRef(0); // which recording is the latest: a card for an older one is never put up
  const currentFarmId = useOptionalFarmContext()?.currentFarmId;
  const level = useMicLevel(isRecording ? liveStream : null);

  // Combine errors: External (from AI) takes precedence if present, otherwise internal (mic permission).
  // An English message from the parse service is shown as plain Marathi (no English on this screen).
  const language = useOptionalLanguage()?.language;
  // P4: his words were kept (a server failure; in v2 also offline, once written): a calm line, not the red error box.
  const kept = useKeptInput(externalError);
  const keptNote = keptNoteOf(externalError, language, flowV2 !== undefined, kept);
  const answeredSilent = externalError === NOTHING_HEARD_ANSWER; // S7: the server heard nothing in it: its own card, no red box
  const parseError = answeredSilent ? null : externalError;
  const displayError = keptNote ? null : parseError ? readableError(parseError, language, kept?.typed) : internalError;

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  // I12 — a cancelled recording must never be sent. MediaRecorder.stop() fires one LAST
  // `dataavailable` (with everything recorded, when no timeslice is used) and only then `stop`,
  // so emptying the chunks before stop() did not discard anything: the clip was still emitted.
  // The streaming recorder already guards with the same flag.
  const cancelledRef = useRef(false);
  const startedAtRef = useRef(0);
  const mountedRef = useRef(true);
  const openingRef = useRef(false);
  /** Someone (he, or the limit) asked this recording to stop. */
  const askedRef = useRef(false);
  /** The recorder stopped by itself (its microphone died): its sound, waiting for his stop. */
  const heldRef = useRef<(() => void) | null>(null);
  const watchRef = useRef<CaptureWatch | null>(null);
  const awakeRef = useRef<(() => void) | null>(null);

  const endWatch = useCallback(() => {
    watchRef.current?.stop();
    awakeRef.current?.();
    awakeRef.current = null;
  }, []);

  // The mic is opening or open: nothing but his stop or cancel may take the recording away.
  const micBusy = opening || isRecording;
  useEffect(() => (micBusy ? holdMicOpen() : undefined), [micBusy]);

  const recordingChangeRef = useRef(onRecordingChange);
  recordingChangeRef.current = onRecordingChange;
  useEffect(() => { recordingChangeRef.current?.(isRecording); }, [isRecording]);

  const startRecording = useCallback(async () => {
    retireKeptInput(); // he starts something else: the earlier input's kept line and mark go (review B001)
    setInternalError(null);
    setInternalErrorCode(null);
    setMicRefused(false);

    // Platform / secure-context guard: navigator.mediaDevices is undefined in insecure
    // contexts and some WebViews; without this it surfaces as a confusing generic
    // "permission" error even though it's really a context/availability problem.
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      setInternalError(REC_WORDS.micError);
      setInternalErrorCode('no-mediaDevices');
      return;
    }

    if (openingRef.current) return;
    openingRef.current = true;
    setOpening(true);
    takeRef.current += 1;
    setUnheard(null); // he is speaking again (the clip of the one before stays on the phone)
    try {
      const stream = await acquireMicStream({ audio: true });
      if (!mountedRef.current) {
        // He left while it was opening: the mic is closed again.
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      streamRef.current = stream;

      const mediaRecorder = new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;
      chunksRef.current = [];
      cancelledRef.current = false;
      askedRef.current = false;
      heldRef.current = null;
      setCapture(NOTHING_LOST);

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) {
          chunksRef.current.push(e.data);
        }
      };

      const finish = () => {
        const heard = watchRef.current?.state();
        endWatch();
        if (!cancelledRef.current && (heard?.cut || heard?.maybeCut)) noteRecordingCut(heard.cut ? 'certain' : 'possible');
        // VOICE_LATENCY_PIPELINE_V2 perf instrumentation (Step 4) — batch path.
        try { performance.mark('voice:processing-start'); } catch { /* observability-only */ }
        if (cancelledRef.current) {
          // Cancel path: drop the recording, do not emit (the clip is discarded).
          chunksRef.current = [];
        }
        if (chunksRef.current.length > 0) {
          const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
          const reader = new FileReader();
          reader.readAsDataURL(blob);
          reader.onloadend = () => {
            const base64String = reader.result as string;
            const base64 = base64String.split(',')[1];

            try { performance.mark('voice:processing-done'); } catch { /* observability-only */ }
            try { performance.measure('voice:batch-pipeline', 'voice:processing-start', 'voice:processing-done'); } catch { /* duplicate-name in same session */ }
            try { performance.measure('voice:batch-total', 'voice:stop', 'voice:processing-done'); } catch { /* duplicate-name in same session */ }

            // Lane V-1 — this recorder's sound is already encoded while he speaks: a recording of LIVE_ENCODE_AFTER_SEC or more
            // (today: every one) is sent as it is (never re-encoded in real time after the stop).
            const spokenMs = Date.now() - startedAtRef.current;
            const audio: AudioData = {
              blob,
              base64,
              mimeType: 'audio/webm',
              ...(spokenMs >= LIVE_ENCODE_AFTER_SEC * 1000 && { encodedLive: true, durationMs: spokenMs }),
            };
            const take = takeRef.current;
            void (async () => {
              const sound = VoicePreprocessor.isDecodeSupported() ? await soundOfBlob(blob) : null;
              if (sound && nothingWasHeard(sound, false)) {
                const cut = heard?.cut ? 'certain' : heard?.maybeCut ? 'possible' : null;
                const held = await keepUnheard(audio, currentFarmId ?? 'unknown-farm', cut);
                if (take === takeRef.current) { setUnheard(held); nothingHeardRef.current?.(); }
                return;
              }
              if (sound) await offerShorterWireCopy(sound, blob, false);
              onAudioCaptured(audio);
            })();
          };
        }

        // Stop all tracks
        if (streamRef.current) {
          streamRef.current.getTracks().forEach(track => track.stop());
          streamRef.current = null;
        }
        setLiveStream(null);
      };
      mediaRecorder.onstop = () => {
        // Nobody asked (its microphone died): what it heard waits for HIS stop or cancel.
        if (!askedRef.current && !cancelledRef.current) { heldRef.current = finish; return; }
        finish();
      };

      mediaRecorder.start();
      forgetRecordingEnding();
      watchRef.current = watchCapture({ stream }, next => setCapture(next));
      awakeRef.current = holdScreenAwake();
      setIsRecording(true);
      setLastInputTyped(false);
      setLiveStream(stream);

      // Timer
      const startTime = Date.now();
      startedAtRef.current = startTime;
      timerRef.current = window.setInterval(() => {
        const currentDuration = Math.floor((Date.now() - startTime) / 1000);
        setDuration(currentDuration);

        if (currentDuration >= AUTO_STOP_SEC) {
          noteRecordingLimitEnded();
          askedRef.current = true;
          if (mediaRecorder.state === 'recording') {
            mediaRecorder.stop();
          } else {
            heldRef.current?.();
            heldRef.current = null;
          }
          setIsRecording(false);
          if (timerRef.current) {
            clearInterval(timerRef.current);
            timerRef.current = null;
          }
        }
      }, 1000);

    } catch (err) {
      // Keep the precise failure code — it distinguishes denied (NotAllowedError) from
      // mic-busy (NotReadableError), no-device (NotFoundError) or recorder/codec
      // (NotSupportedError). I12-V1-m3: no longer appended to the farmer's words (no English
      // on this screen); it rides on the error box as `data-error-code` and in the console.
      const name = (err as { name?: string })?.name || 'Error';
      console.error("Error accessing microphone:", err);

      // spec: dfes-companion-2026-07-11 (wave-4.3) — REFUSING THE MICROPHONE MUST NOT
      // BLOCK MANUAL ENTRY. The typing way in has always stayed available through a mic
      // failure, and the message says so; I12 also lifts the "type instead" line to full
      // strength, because it is now the way in. A denial is an OS decision, never a
      // withdrawal of consent — nothing here touches the consent record.
      setMicRefused(name === 'NotAllowedError');
      setInternalError(name === 'NotAllowedError' ? REC_WORDS.micDenied : REC_WORDS.micError);
      setInternalErrorCode(name);
    } finally {
      openingRef.current = false;
      if (mountedRef.current) setOpening(false);
    }
  }, [onAudioCaptured, endWatch, currentFarmId]);

  /** Ends the MediaRecorder on his word; one that already stopped by itself hands on what it held. */
  const endRecorder = useCallback(() => {
    askedRef.current = true;
    const held = heldRef.current;
    heldRef.current = null;
    if (held) held();
    else mediaRecorderRef.current?.stop();
  }, []);

  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current && isRecording) {
      // VOICE_LATENCY_PIPELINE_V2 perf instrumentation (Step 4) — batch path entry mark.
      markVoice('stop'); // also the `voice:stop` performance mark; starts this recording's timing (voice_timing)
      endRecorder();
      setIsRecording(false);
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      setDuration(0);
    }
  }, [isRecording, endRecorder]);

  const cancelRecording = useCallback(() => {
    if (mediaRecorderRef.current && isRecording) {
      cancelledRef.current = true;
      chunksRef.current = [];
      endRecorder();
      setIsRecording(false);
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      setDuration(0);
      return;
    }

    setDuration(0);
  }, [isRecording, endRecorder]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      endWatch();
      if (timerRef.current) clearInterval(timerRef.current);
      if (streamRef.current) streamRef.current.getTracks().forEach(track => track.stop());
    };
  }, [endWatch]);

  const sendUnheard = () => {
    if (!unheard) return;
    setUnheard(null);
    markVoice('stop');
    if (unheard.cut) noteRecordingCut(unheard.cut); // noted afresh: the screen after this send says it too
    onAudioCaptured(unheard.audio);
  };

  const sendTyped = useCallback((text: string) => {
    setUnheard(null);
    setLastInputTyped(true);
    forgetRecordingEnding();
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
        error={notHeard ? null : displayError}
        keptNote={notHeard ? null : keptNote}
        keptSaved={flowV2 !== undefined && kept?.saved === true}
        errorCode={parseError ? null : internalErrorCode}
        transcript={notHeard ? undefined : transcript}
        lastInputTyped={lastInputTyped}
        micRefused={micRefused}
        onStart={() => { void startRecording(); }}
        onStop={stopRecording}
        onCancel={cancelRecording}
        capture={capture}
        onRequestContextSelection={onRequestContextSelection}
        onTextCaptured={onTextCaptured ? sendTyped : undefined}
        flowV2={flowV2}
      />
    </>
  );
};


export default AudioRecorder;
