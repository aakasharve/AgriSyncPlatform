/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane L8c-2, founder TAP-1) - the plan form's mic: the log's OWN recorder
 * (`AudioRecorderStreaming`, or `AudioRecorder` where the streaming one is off - the same flag `core/navigation/logRecorder.tsx`
 * reads), not a copy. It only hands the finished sound to the form; it is given no typing sheet of its own (the form's work box is
 * always there, so voice is first and never the only way). Voice repair round 2: it says so when that sound was cut or the
 * length limit ended it.
 */
import React from 'react';
import type { AudioData } from '../../../types';
import AudioRecorder from '../../voice/components/AudioRecorder';
import AudioRecorderStreaming from '../../voice/components/AudioRecorderStreaming';
import { DEFAULT_VOICE_CONFIG } from '../../../infrastructure/voice/types';
import { AfterStopNotice } from '../../voice/components/recorder/AfterStopNotice';

export const PlanMic: React.FC<{
    onAudio: (audio: AudioData) => void;
    onProcessingStart?: () => void;
    /** The phone judged this recording silent (nothing is sent): the form drops what it says about an earlier one. */
    onNothingHeard?: () => void;
    disabled?: boolean;
}> = ({ onAudio, onProcessingStart, onNothingHeard, disabled }) => (
    <div data-testid="plan-mic">
        {DEFAULT_VOICE_CONFIG.streamingPcm.enabled
            ? <AudioRecorderStreaming onAudioCaptured={onAudio} onProcessingStart={onProcessingStart} onNothingHeard={onNothingHeard} disabled={disabled} suggestInteraction />
            : <AudioRecorder onAudioCaptured={onAudio} onNothingHeard={onNothingHeard} disabled={disabled} suggestInteraction />}
        {/* Voice repair round 2 (4 Dec): the words that come back may be from a cut or limit-ended recording. */}
        <AfterStopNotice />
    </div>
);

export default PlanMic;
