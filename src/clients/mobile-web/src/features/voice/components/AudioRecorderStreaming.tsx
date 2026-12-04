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
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { AudioData } from '../../../types';
import { useMicLevel } from '../hooks/useMicLevel';
import RecorderFace from './recorder/RecorderFace';
import { forgetRecordingLimitEnd, noteRecordingLimitEnded } from './recorder/RecordingLimit';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { AUTO_STOP_SEC, LIVE_ENCODE_AFTER_SEC, REC_WORDS, keptNoteOf, readableError } from './recorder/recorderWords';
import { startLiveEncoder, type LiveEncoder } from './recorder/liveEncoder';
import { mulawWavOf, RAW_UPLOAD_MIME } from './recorder/rawSoundUpload';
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
  // P4: his words were kept after a server failure: a calm line (the v2 flow's own words in v2), not the red error box.
  const keptNote = keptNoteOf(externalError, language, flowV2 !== undefined);
  const displayError = keptNote ? null : externalError ? readableError(externalError, language) : internalError;

  const recordingChangeRef = useRef(onRecordingChange);
  recordingChangeRef.current = onRecordingChange;
  useEffect(() => { recordingChangeRef.current?.(isRecording); }, [isRecording]);

  const recorderRef = useRef<StreamingPcmRecorder | null>(null);
  const trimmerRef = useRef<StreamingSilenceTrimmer | null>(null);
  const hasherRef = useRef<StreamingHasher | null>(null);
  const preprocessorRef = useRef<VoicePreprocessor | null>(null);
  const timerRef = useRef<number | null>(null);
  const cancelledRef = useRef(false);
  // Lane V-1 — the same sound encoded while he speaks; a recording of LIVE_ENCODE_AFTER_SEC or more (today: every one) is sent from it.
  const liveEncoderRef = useRef<LiveEncoder | null>(null);
  const startedAtRef = useRef(0);

  const ensurePreprocessor = (): VoicePreprocessor => {
    if (!preprocessorRef.current) {
      preprocessorRef.current = new VoicePreprocessor(DEFAULT_VOICE_CONFIG);
    }
    return preprocessorRef.current;
  };

  const startRecording = useCallback(async () => {
    setInternalError(null);
    setInternalErrorCode(null);
    setMicRefused(false);
    cancelledRef.current = false;

    try {
      const trimmer = new StreamingSilenceTrimmer(DEFAULT_VOICE_CONFIG.silence);
      const hasher = new StreamingHasher();
      const recorder = new StreamingPcmRecorder(DEFAULT_VOICE_CONFIG.streamingPcm);

      trimmerRef.current = trimmer;
      hasherRef.current = hasher;
      recorderRef.current = recorder;

      await recorder.start((frame) => {
        trimmer.feed(frame);
        hasher.feed(frame);
        liveWordsRef.current?.feed(frame); // a COPY is read; what is recorded is untouched
        if (phraseRef.current?.feed(frame)) setPhrases((n) => n + 1); // a COPY too: one finished sentence, counted on the phone
      });

      // Voice live words (display only, never blocks): the session cuts his speech into phrases and shows each one's words.
      liveWordsRef.current?.stop();
      liveWordsRef.current = null;
      const rate = recorder.sampleRate;
      if (liveWordsOn && liveWordsFarmId && rate) {
        liveWordsRef.current = new LiveWordsSession({ farmId: liveWordsFarmId, sampleRate: rate, onWords: setLiveWords });
      }
      setPhrases(0);
      phraseRef.current = phrasesOn && rate ? new PhraseChunker({ sampleRate: rate }) : null;

      forgetRecordingLimitEnd();
      setIsRecording(true);
      setLastInputTyped(false);
      setLiveStream(recorder.liveStream ?? null);
      liveEncoderRef.current = startLiveEncoder(recorder.liveStream);

      const startTime = Date.now();
      startedAtRef.current = startTime;
      timerRef.current = window.setInterval(() => {
        const currentDuration = Math.floor((Date.now() - startTime) / 1000);
        setDuration(currentDuration);
        if (currentDuration >= AUTO_STOP_SEC) {
          // The one LENGTH limit (never silence, never inactivity): warned for the whole last minute, and said after stop.
          noteRecordingLimitEnded();
          // Auto-stop at the one limit — same as AudioRecorder.tsx. Through the ref: this timer is made
          // once, and the `stopRecording` of that first render still believed nothing was recording, so
          // the stop never came while the face counted down to "0 सेकंदात आपोआप थांबेल" (lane V-1, P5).
          void stopRecordingRef.current();
        }
      }, 1000);
    } catch (err) {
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
    }
  }, [liveWordsOn, liveWordsFarmId, phrasesOn]);

  const stopRecording = useCallback(async () => {
    if (!recorderRef.current || !isRecording) return;

    // VOICE_LATENCY_PIPELINE_V2 perf instrumentation (Step 4) — streaming path entry mark.
    markVoice('stop'); // also the `voice:stop` performance mark; starts this recording's timing (voice_timing)

    endLiveWords(); // no more phrases leave the phone once he has stopped; the words shown go away with the screen
    phraseRef.current = null;
    setIsRecording(false);
    setLiveStream(null);
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setDuration(0);

    const recorder = recorderRef.current;
    const trimmer = trimmerRef.current;
    const hasher = hasherRef.current;
    const liveEncoder = liveEncoderRef.current;
    liveEncoderRef.current = null;
    const spokenSec = (Date.now() - startedAtRef.current) / 1000;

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
      const recording = await recorder.stop();

      if (cancelledRef.current) {
        // Cancel path: drop the recording, do not emit.
        return;
      }

      if (!trimmer || !hasher) {
        console.warn('[AudioRecorderStreaming] missing trimmer/hasher refs; aborting emit.');
        return;
      }

      // BANNER LATENCY FIX (voice-live-captions-banner-2026-06-10): the recorder
      // has stopped and we're committed to emitting — paint the processing banner
      // NOW, before the heavy processStreamingResult (encode) + base64 below that
      // otherwise delay onAudioCaptured (and thus the banner) by the full finalize
      // time. Placed AFTER recorder.stop() so flipping status (which unmounts this
      // recorder block) cannot race the in-flight stop.
      onProcessingStart?.();

      // Lane V-1 / voice-instant-phase-a (Task 1) — a recording is NEVER re-encoded in real time after the stop: it goes as
      // it was encoded while he spoke, or — review B002, the live encoding failed or returned nothing — as the recorder's
      // own sound (a complete mu-law WAV, written in one pass). Either way it is complete; a wall-clock-cut encode is
      // never sent as whole. (`>=`: with the limit at 0 even a recording stopped at once takes this path.)
      if (spokenSec >= LIVE_ENCODE_AFTER_SEC) {
        const durationMs = Math.round(recording.durationMs || spokenSec * 1000);
        const blob = liveBlob ?? mulawWavOf(recording.pcm, recording.sampleRate);
        onAudioCaptured({
          blob,
          base64: await blobToBase64NoPrefix(blob),
          mimeType: liveBlob ? 'audio/webm' : RAW_UPLOAD_MIME,
          encodedLive: true,
          durationMs,
        });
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
      onAudioCaptured({
        blob: result.audioBlob,
        base64,
        mimeType: result.mimeType.startsWith('audio/wav') ? 'audio/wav' : 'audio/webm',
      });
    } catch (err) {
      console.error('Error finalizing streaming recording:', err);
      setInternalError(REC_WORDS.micError);
    } finally {
      recorderRef.current = null;
      trimmerRef.current = null;
      hasherRef.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onProcessingStart is optional + behavior-stable (parent's setStatus from useState is stable); omitting it keeps stopRecording stable for the unmount-cleanup effect
  }, [isRecording, onAudioCaptured]);
  // The latest stopRecording, for the timer made once in startRecording.
  const stopRecordingRef = useRef(stopRecording);
  stopRecordingRef.current = stopRecording;

  const cancelRecording = useCallback(() => {
    if (recorderRef.current && isRecording) {
      cancelledRef.current = true;
      void stopRecording();
      return;
    }
    setDuration(0);
  }, [isRecording, stopRecording]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      liveWordsRef.current?.stop();
      liveWordsRef.current = null;
      phraseRef.current = null;
      void liveEncoderRef.current?.stop();
      liveEncoderRef.current = null;
      // Best-effort cleanup; recorder.stop() is async and we don't await on unmount.
      const r = recorderRef.current;
      if (r) {
        void r.stop().catch(() => {});
      }
    };
  }, []);

  const sendTyped = useCallback((text: string) => {
    setLastInputTyped(true);
    onTextCaptured?.(text);
  }, [onTextCaptured]);

  return (
    <RecorderFace
      isRecording={isRecording}
      seconds={duration}
      level={level}
      disabled={disabled}
      suggest={suggestInteraction}
      error={displayError}
      keptNote={keptNote}
      errorCode={externalError ? null : internalErrorCode}
      transcript={transcript}
      lastInputTyped={lastInputTyped}
      micRefused={micRefused}
      onStart={() => { void startRecording(); }}
      onStop={() => { void stopRecording(); }}
      onCancel={cancelRecording}
      onRequestContextSelection={onRequestContextSelection}
      onTextCaptured={onTextCaptured ? sendTyped : undefined}
      flowV2={flowV2}
      liveWords={liveWords}
      phrases={phrases}
    />
  );
};

export default AudioRecorderStreaming;
