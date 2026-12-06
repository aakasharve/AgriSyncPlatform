/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * What a parse of his words answers with: the response, the stretches it could not read and the questions it asks.
 * `log.types.ts` re-exports every name, so importers keep importing from there. The two modules reference each other
 * for TYPES ONLY, which erases at compile time.
 *
 * Layer: Domain (can only import from other domain types)
 */

import type {
    ActivityExpenseEvent, CropActivityEvent, DayOutcome, DisturbanceEvent, InputEvent, IrrigationEvent, LogSegment, MachineryEvent,
} from './log.types';
import type { LabourEvent } from './log.labour.types';
import type { ObservationNote } from './observation.types';
import type { PlanHeard } from '../ai/contracts/PlanHeard';

// =============================================================================
// QUESTIONS FOR USER (AI clarification requests)
// =============================================================================

export interface QuestionForUser {
    id: string;
    type: 'LABOUR_SOURCE_CHECK' | 'CONTEXT_CHECK';
    target: 'LABOUR' | 'CONTEXT';
    text: string;
    options?: string[]; // For Context Check (e.g. ["Plot A", "Plot B"])
}

// =============================================================================
// AI RESPONSE TYPES
// =============================================================================

export type UnclearReason =
    | 'ambiguous_verb'           // Can't determine past vs future
    | 'unknown_vocabulary'       // Word not recognized
    | 'incomplete_sentence'      // Fragment
    | 'conflicting_markers'      // Past + Future mixed
    | 'no_actionable_content'    // Filler
    | 'audio_quality'            // Noise
    | 'mixed_languages'          // Code switching
    | 'unknown';                 // Fallback

export interface UnclearSegment {
    id: string;
    rawText: string;
    highlightRange?: number[]; // [start, end] indices in fullTranscript
    confidence: number;
    reason: UnclearReason;

    // Empathetic messaging
    userMessage: string;
    userMessageEn?: string;

    // Suggestions
    suggestedRephrase?: string;
}

export type ObservationNoteDraft = Partial<ObservationNote> & { textRaw: string };

export type UnclearSegmentDraft = Partial<UnclearSegment>;

export interface AgriLogResponse {
    summary: string;
    /**
     * spec: plr-d10-ai-s6 (D10, doctrine P4) — what the model said about the day, ONLY when it said it. The server no longer
     * invents one, so absent is a real answer ("not said"): scoring reads it as UNKNOWN-capable (no work = UNKNOWN), a saved
     * log carries `null`, and no reader may default it to WORK_RECORDED or to a disturbance.
     */
    dayOutcome?: DayOutcome;
    cropActivities: CropActivityEvent[];
    irrigation: IrrigationEvent[];
    labour: LabourEvent[];
    inputs: InputEvent[];
    machinery: MachineryEvent[];
    activityExpenses: ActivityExpenseEvent[];
    observations?: ObservationNoteDraft[];
    // G33: each planned item may carry what he said of its place, its person and how many (`PlanHeard`). Absent = not heard.
    plannedTasks?: Array<PlanHeard & {
        title: string;
        dueHint?: string | null;
        category: 'maintenance' | 'procurement' | 'coordination' | 'general';
        sourceText: string;
        systemInterpretation: string;
        // ANTI-FABRICATION GUARDRAIL (spec: dfes-companion-2026-07-11) — see
        // CropActivityEvent.provenanceVerified for the contract. Missing = verified.
        provenanceVerified?: boolean;
        // Audit 29 Nov, lane L4a - the server's tags on a planned item that is NOT a reminder (`core/domain/helpers/plannedTaskTags`):
        // his words say the work is already done, or the item is not in his words at all. Missing = an ordinary planned item (P11).
        saidAsDone?: boolean;
        taskWordsMissing?: boolean;
    }>;
    disturbance?: DisturbanceEvent;
    missingSegments: LogSegment[];
    confidence?: Record<string, number>;

    // Phase 7: Unclear Segment Handling
    unclearSegments?: UnclearSegmentDraft[];

    questionsForUser?: QuestionForUser[];
    fullTranscript?: string;

    // Transparency Support
    aiSourceSummary?: string;
    originalLogId?: string;

    // Global Voice Context Suggestion
    suggestedContext?: {
        cropId?: string;
        plotId?: string;
        reason?: string;
    };
}
