/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane MIC-1) — THE log recorder and THE waiting screen, as one
 * piece each, so the log tab (`mainView.renderLogView`) and every other speak entry point (`core/speak/SpeakHost`)
 * show the very same thing: the legacy green mic (`RecorderFace`, through `AudioRecorderStreaming` / `AudioRecorder`,
 * wired to the app's one voice pipeline) and, after he speaks, the founder-approved श्रम साथी waiting screen.
 *
 * Moved here VERBATIM from `mainView.tsx` (same components, same props, same flag checks); the waiting screen's own
 * component is untouched.
 */
import React from 'react';
import { Leaf } from 'lucide-react';
import AudioRecorder from '../../features/voice/components/AudioRecorder';
import AudioRecorderStreaming from '../../features/voice/components/AudioRecorderStreaming';
import LiveCaption from '../../features/voice/components/LiveCaption';
import { ClarificationAsk } from '../../features/voice/components/ClarificationCard';
import { DEFAULT_VOICE_CONFIG } from '../../infrastructure/voice/types';
import { FEATURE_FLAGS } from '../../app/featureFlags';
import { ShramSathiUnderstanding } from '../../features/logs/components/shramsathi/ShramSathiUnderstanding';
import { RingWaitScreen } from '../../features/logs/components/voiceFlowV2/RingWaitScreen';
import { AfterStopNotice } from '../../features/voice/components/recorder/AfterStopNotice';
import { ShramSathiUnderstanding as ShramSathiUnderstandingLine } from './mainViewComponents';
import type { AppRouterContext } from './routeContext';
import type { RecorderFlowV2 } from '../../features/voice/components/recorder/flowV2Types';
import { placeLabelOf } from './placeLabel';
import { resultStr } from '../../features/logs/components/voiceResult/resultStrings';

export interface LogRecorderHooks {
    /** The recorder says when it starts and stops listening. */
    onRecordingChange?: (recording: boolean) => void;
    /** spec voice-flow-v2-2026-11-23 — bumps on each plot tap on this screen (the mic card's 7 s ring). Absent = no card. */
    armSeq?: number;
}

/** The recorder's own "choose a plot first" nudge: scroll to (and briefly ring) the crop/plot choice. */
const focusRecorder = () => {
    const el = document.getElementById('crop-selector-container');
    if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.add('ring-4', 'ring-emerald-200', 'rounded-xl');
        setTimeout(() => el.classList.remove('ring-4', 'ring-emerald-200', 'rounded-xl'), 1500);
    }
};

/**
 * spec plr-d10 (voice live words, 28 Nov 2026) — the farm of this recording, as `useVoiceRecorder.resolveFarmId` finds it (the first
 * selection that names one); undefined when none does. The live words need it for the server's trial / plan check.
 */
export const liveWordsFarmIdOf = (selection: ReadonlyArray<{ farmId?: string }> | undefined): string | undefined =>
    selection?.find(s => typeof s.farmId === 'string' && s.farmId.trim().length > 0)?.farmId?.trim();

/** THE log recorder (and its live caption), bound to the app's one voice pipeline. */
export const renderLogRecorder = (ctx: AppRouterContext, { onRecordingChange, armSeq }: LogRecorderHooks = {}): React.ReactNode => {
    const { handleAudioReady, handleTextReady, setStatus, isContextReady, error, errorTranscript, liveCaption, voiceStreamingPhase } = ctx;
    // spec voice-flow-v2-2026-11-23 — OFF: undefined, today's recorder byte for byte.
    const flowV2: RecorderFlowV2 | undefined = FEATURE_FLAGS.voiceFlowV2 ? {
        silenceHelp: true,
        card: armSeq !== undefined
            ? { armSeq, placeLabel: (language: string | undefined) => placeLabelOf(ctx.logScope, ctx.crops, language, resultStr(language).wholeFarm) ?? '' }
            : undefined,
        // spec plr-d10 (part 03, A3): the founder's final recording screen, for the log tab's own flow only (where the mic card is).
        ...(armSeq !== undefined && { listening: true }),
    } : undefined;
    return (
        <>
            {/* D-204 (test app S3): the server's question when it could place nothing he said. The mic below is his answer. */}
            {ctx.clarificationNeeded && <ClarificationAsk question={ctx.clarificationNeeded} onSkip={ctx.handleReset} />}
            {DEFAULT_VOICE_CONFIG.streamingPcm.enabled ? (
                <AudioRecorderStreaming
                    onAudioCaptured={handleAudioReady}
                    onProcessingStart={() => setStatus('processing')}
                    onTextCaptured={handleTextReady}
                    disabled={!isContextReady}
                    externalError={error}
                    transcript={errorTranscript}
                    suggestInteraction={isContextReady}
                    onRequestContextSelection={focusRecorder}
                    onRecordingChange={onRecordingChange}
                    flowV2={flowV2}
                    liveWordsFarmId={flowV2 ? liveWordsFarmIdOf(ctx.currentLogContext?.selection) : undefined}
                />
            ) : (
                <AudioRecorder
                    onAudioCaptured={handleAudioReady}
                    onTextCaptured={handleTextReady}
                    disabled={!isContextReady}
                    externalError={error}
                    transcript={errorTranscript}
                    suggestInteraction={isContextReady}
                    onRequestContextSelection={focusRecorder}
                    onRecordingChange={onRecordingChange}
                    flowV2={flowV2}
                />
            )}
            {/* SARVAM_PRIMARY_VOICE_PIPELINE_2026-05-28 — LiveCaption Way-2.
                Cost-safe: consumes the same Sarvam transcribe-stream that
                useVoiceRecorder.runTranscribeStage already opened; no
                additional Sarvam call. Self-hides when there are no
                partials AND the stream isn't open. */}
            <LiveCaption
                text={liveCaption}
                isTranscribing={voiceStreamingPhase === 'transcribing'}
            />
        </>
    );
};

/** THE waiting screen after he speaks, the same after every mic door (founder-approved components; not touched here). */
export const renderProcessingScreen = (ctx: AppRouterContext): React.ReactNode => {
    // spec plr-d10 (part 03, A4); voice repair round 2 (4 Dec): the brain screen, for the हजेरी door and the ONE mic too.
    if (FEATURE_FLAGS.voiceFlowV2) return <RingWaitScreen />;
    const { liveCaption, voiceStreamingPhase } = ctx;
    // The old waiting screens say the same about the recording just handed on (nothing is drawn when there is nothing to say).
    return <><AfterStopNotice />{FEATURE_FLAGS.dailyLoop ? (
        /* dfes-companion loop v1 (spec: dfes-companion-2026-07-11) —
           founder-approved श्रम साथी video-character processing screen.
           Flag-gated: dailyLoop OFF renders the exact legacy spinner
           below (byte-equivalent no-op). */
        <ShramSathiUnderstanding />
    ) : (
        <div className="bg-white rounded-3xl shadow-xl shadow-stone-200/50 border border-stone-100 p-16 text-center">
            <div className="flex justify-center mb-8">
                <div className="relative">
                    <div className="w-24 h-24 border-4 border-stone-100 border-t-emerald-500 rounded-full animate-spin"></div>
                    <div className="absolute top-0 left-0 w-full h-full flex items-center justify-center"><Leaf size={32} className="text-emerald-600 animate-pulse" /></div>
                </div>
            </div>
            <ShramSathiUnderstandingLine />
            {/* SARVAM_PRIMARY_VOICE_PIPELINE — live transcript, placed right below the
                recorder/banner so the farmer sees their words appear as Sarvam transcribes
                the clip (post-Stop, cost-safe: reuses the single transcribe-stream that
                runTranscribeStage already opened; no extra Sarvam call). Self-hides when
                empty; the static placeholder below shows only until the first words land. */}
            <LiveCaption
                text={liveCaption}
                isTranscribing={voiceStreamingPhase === 'transcribing'}
            />
            {!liveCaption && voiceStreamingPhase !== 'transcribing' && (
                <div className="text-sm text-stone-400 max-w-xs mx-auto mt-2 italic">श्रम साथी तुम्ही जे बोललात ते समजून घेत आहे</div>
            )}
        </div>
    )}</>;
};
