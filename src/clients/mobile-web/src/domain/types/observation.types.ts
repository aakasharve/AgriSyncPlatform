/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Observation, note and planned-task types.
 *
 * Extracted from `log.types.ts` to bring that file under the mobile-web
 * 800-line budget (`npm run check:file-sizes`). PURE CODE MOVE — every type
 * below is byte-identical to what it was, and `log.types.ts` re-exports the
 * whole module, so every existing `from ...log.types` import keeps working
 * and no call site changed.
 *
 * This is the seam the file already had: the block was fenced off under its
 * own "OBSERVATIONS & NOTES" banner, referenced nothing above it, and is the
 * one group here that a reader looks for on its own.
 */

import type { PlanHeard } from '../ai/contracts/PlanHeard';

// =============================================================================
// OBSERVATIONS & NOTES (Facts - immutable)
// =============================================================================

export type ObservationNoteType = 'observation' | 'issue' | 'tip' | 'reminder' | 'unknown';
export type ObservationSeverity = 'normal' | 'important' | 'urgent';
export type ObservationSource = 'voice' | 'manual';

export interface TaskCandidate {
    id: string;
    title: string;
    dueDate?: string;         // YYYY-MM-DD or null
    dueWindow?: { start: string; end: string };
    plotId: string;
    priority: 'normal' | 'high';
    status: 'suggested' | 'pending' | 'done';
    confidence: number;      // 0-100
    sourceNoteId: string;
    rawText?: string;       // Original text that triggered this
}

export interface ObservationNote {
    id: string;
    plotId: string;           // Required - always linked to a plot
    cropId?: string;          // Optional - crop if available
    dateKey: string;          // Required (YYYY-MM-DD)
    timestamp: string;        // ISO string

    // Content (IMMUTABLE - observations are facts, not mutable tasks)
    textRaw: string;          // Required - original voice/manual text (never lost)
    textCleaned?: string;     // Optional - AI cleaned/completed sentence with context

    // Classification
    noteType: ObservationNoteType;
    severity?: ObservationSeverity; // lane F1: absent = not stated (never 'normal')
    tags?: string[];          // e.g., ['leaf curl', 'wind', 'pump', 'weather']

    // Metadata
    source?: ObservationSource; // lane F1: absent = not stated (never 'manual')
    aiConfidence?: number;    // 0-100 (how confident AI was in classification)

    // @deprecated TASK TRACKING (TO BE REMOVED - use PlannedTask instead)
    status?: 'open' | 'resolved';
    resolvedAt?: string;
    extractedTasks?: TaskCandidate[];

    // Transparency
    sourceText?: string;
    systemInterpretation?: string;

    // ANTI-FABRICATION GUARDRAIL (spec: dfes-companion-2026-07-11) — see
    // CropActivityEvent.provenanceVerified for the contract. Missing = verified.
    provenanceVerified?: boolean;
}

// =============================================================================
// PLANNED TASKS (Intent - mutable)
// =============================================================================

/**
 * G33: `placeWords` / `assigneeWords` / `headcount` (`PlanHeard`) are what he SAID about a spoken plan, kept as the parse sent them.
 * They are words and a count only: `plotId` and `assigneeId` are never set from them by the record.
 */
export interface PlannedTask extends PlanHeard {
    id: string;
    title: string;
    description?: string;

    // Temporal bounds (future)
    dueHint?: string | null;   // Raw spoken/typed temporal cue ('उद्या', '३ दिवसांनी') — provenance for dueDate
    dueDate?: string;          // YYYY-MM-DD (resolved from dueHint via dueDateResolver for CLEAR cues)
    dueWindow?: { start: string; end: string };

    // Context binding
    plotId: string;
    /**
     * spec: plr-d10-s4p-5dec (G11, A14; doctrine P4, P7) - the item was said inside ONE record over several plots and
     * names none of them: it belongs to THOSE plots (`plotId` stays the no-single-plot value). Absent = `plotId` says it all.
     */
    plotIds?: string[];
    cropId?: string;

    // Task lifecycle (mutable - tasks can change status)
    priority: 'normal' | 'high' | 'urgent';
    status: 'suggested' | 'pending' | 'in_progress' | 'done' | 'cancelled';

    // Assignment (Layer 3)
    assigneeId?: string; // Link to Person.id

    // Source attribution (CRITICAL for event-driven model)
    sourceType: 'ai_extracted' | 'observation_derived' | 'manual' | 'schedule';
    sourceObservationId?: string;  // Link back to ObservationNote IF derived from observation
    aiConfidence?: number;         // 0-100 if AI-extracted

    // Metadata
    createdAt: string;
    updatedAt?: string;
    completedAt?: string;
    tags?: string[];

    // Transparency
    sourceText?: string;
    systemInterpretation?: string;

    // ANTI-FABRICATION GUARDRAIL (spec: dfes-companion-2026-07-11) — see
    // CropActivityEvent.provenanceVerified for the contract. Missing = verified.
    provenanceVerified?: boolean;

    // Audit 29 Nov, lane L4a - the server's tags on a planned item that is NOT a reminder (`core/domain/helpers/plannedTaskTags`):
    // his words say the work is already done, or the item is not in his words at all. Missing = an ordinary planned item (P11).
    saidAsDone?: boolean;
    taskWordsMissing?: boolean;

    /**
     * Lane L8c-4 (the ONE list): set ONLY on a task that is a VIEW of an item of the `plannedWork` store (what the server keeps), never
     * on the old local copy. `tickable`: this person may say "झाले" on it here (his own reminder); a task handed to someone is done
     * through the log (L8c-3). `scope`: where the work is, as the server keeps it ("Unspecified" shows no place).
     */
    listSource?: {
        scope: 'Plot' | 'MultiPlot' | 'Farm' | 'Unspecified';
        tickable: boolean;
        keptOnPhone: boolean;
        /** Lane REM-1: the farm the task belongs to (the original-voice door is asked for this farm). */
        farmId?: string;
        /**
         * Lane REM-1 (D-78, D-79, D-84 = 1): what the card says about a reminder of the server's list - who made it, when, which source,
         * the voice and the money answers. Absent on a task of the demo list.
         */
        reminder?: {
            category: 'FromPlanning' | 'FromSchedule' | 'FromLogs';
            kind: 'Typed' | 'PlanForm' | 'Spoken' | 'Leftover' | null;
            createdByUserId: string | null;
            createdByName: string | null;
            createdAtUtc: string | null;
            sourceDailyLogId: string | null;
            /** true = he may hear the source voice; false = a voice exists that he may not hear; null = no voice to speak of. */
            mayPlayVoice: boolean | null;
            wordsWithheld: boolean;
            makerAlwaysShown: boolean;
            fromChosenPeopleRecord: boolean;
        };
    };
}
