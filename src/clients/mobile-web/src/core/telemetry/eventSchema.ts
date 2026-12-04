/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Daily Work Closure (DWC v2) — frozen Zod registry for the 12 client-emitted
 * events (8 closure-loop, 4 pilot measurement). Mirrors the C# `EventVocabulary` registry at
 * `src/apps/Analytics/Analytics.Domain/Vocabulary/EventVocabulary.cs`. The
 * CI gate `event-vocabulary-parity` (Plan §2.7) enforces lockstep between
 * the two registries — adding a vocabulary entry requires a new ADR
 * (`ADR-2026-05-02_event-vocabulary.md`, extended by ADR 0029).
 *
 * The 5 non-client-emitted events (`log.created`, `ai.invocation`,
 * `api.error`, `worker.named`, `admin.farmer_lookup`) live exclusively
 * on the backend / server-side and therefore do not appear here.
 *
 * @module core/telemetry/eventSchema
 */

import { z } from 'zod';

const Method = z.enum(['voice', 'manual', 'wizard', 'harvest']);
const ProofType = z.enum(['photo', 'voice', 'gps']);
const Source = z.enum(['reflect_mount', 'drawer_open', 'card_focus']);
const VerifyStatus = z.enum(['Confirmed', 'Verified', 'Disputed']);
const Screen = z.enum(['aadhava', 'niyojan', 'hajeri', 'team', 'home']);
const ReminderCategory = z.enum(['FromPlanning', 'FromSchedule', 'FromLogs']);
const Milliseconds = z.number().int().nonnegative();
const NetworkClass = z.enum(['slow-2g', '2g', '3g', '4g', '5g', 'wifi', 'cellular', 'ethernet', 'bluetooth', 'wimax', 'other', 'none', 'unknown']);
const MemoryClass = z.enum(['low', 'mid', 'high', 'unknown']);

export const EventSchemas = {
    'closure.started': z.object({
        farmId: z.string().uuid(),
        method: Method,
        ts: z.number(),
    }),
    'closure.submitted': z.object({
        farmId: z.string().uuid(),
        logId: z.string().uuid(),
        method: Method,
        durationMs: z.number().int().nonnegative(),
        fields_used: z.number().int().nonnegative(),
    }),
    'closure.abandoned': z.object({
        farmId: z.string().uuid(),
        method: Method,
        durationMs: z.number().int().nonnegative(),
        lastStep: z.string(),
    }),
    'proof.attached': z.object({
        farmId: z.string().uuid(),
        logId: z.string().uuid(),
        type: ProofType,
        sizeBytes: z.number().int().optional(),
    }),
    'closure_summary.viewed': z.object({
        farmId: z.string().uuid(),
        dateKey: z.string(),
        logsCount: z.number().int().nonnegative(),
        source: Source,
    }),
    'closure.verified': z.object({
        farmId: z.string().uuid(),
        logId: z.string().uuid(),
        verifierId: z.string().uuid(),
        status: VerifyStatus,
    }),
    'next_action.created': z.object({
        farmId: z.string().uuid(),
        taskId: z.string().uuid(),
        parentLogId: z.string().uuid().optional(),
    }),
    'client.error': z.object({
        farmId: z.string().uuid().optional(),
        message: z.string(),
        stack: z.string().optional(),
    }),
    // ADR 0029 — pilot measurement. Ids, fixed codes and whole milliseconds only.
    // An older server answers 400 to these and the outbox drops the whole batch,
    // so a server that knows them must be live before any phone sends them.
    'screen.viewed': z.object({
        farmId: z.string().uuid(),
        screen: Screen,
        ts: z.number(),
    }),
    'voice.timing': z.object({
        farmId: z.string().uuid(),
        recordingId: z.string().uuid(),
        stopToResultMs: Milliseconds,
        ts: z.number(),
        jobId: z.string().uuid().optional(),
        stopToAckMs: Milliseconds.optional(),
        uploadMs: Milliseconds.optional(),
        serverMs: Milliseconds.optional(),
        recordingMs: Milliseconds.optional(),
        net: NetworkClass.optional(),
        mem: MemoryClass.optional(),
    }),
    'reminder.shown': z.object({
        farmId: z.string().uuid(),
        taskId: z.string().uuid(),
        category: ReminderCategory,
        ts: z.number(),
    }),
    'reminder.opened': z.object({
        farmId: z.string().uuid(),
        taskId: z.string().uuid(),
        category: ReminderCategory,
        ts: z.number(),
    }),
} as const;

export type EventName = keyof typeof EventSchemas;
export type EventPayload<E extends EventName> = z.infer<typeof EventSchemas[E]>;
