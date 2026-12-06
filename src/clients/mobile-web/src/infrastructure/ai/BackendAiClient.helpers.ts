// Module-level helpers and types extracted from BackendAiClient.ts to keep that
// file under the 800-line mobile-web size budget (Sub-plan 04 §DoD). Pure code
// move — no behavior change. BackendAiClient re-exports `safeTrim` for the
// existing `__tests__/safeTrim.test.ts` import.
import { getDatabase } from '../storage/DexieDatabase';
import { SessionStore } from '../storage/SessionStore';
import { getAuthSession } from '../storage/AuthTokenStore';
import { getLastCachedMeContext } from '../../core/session/MeContextService';
import { AgriLogResponseSchema } from '../../domain/ai/contracts/AgriLogResponseSchema';
import { normalizePlanHeard } from '../../domain/ai/contracts/PlanHeard';
import { readVoiceSuggestedAction } from './voiceSuggestedActions';
import { noteVoiceJourney } from '../voice/voiceJourneySignal';
import { endVoiceTiming } from '../voice/voiceTiming';
import type { LogScope } from '../../domain/types/log.types';
import type { AgriLogResponse } from '../../types';

// voice-safetrim-harden-2026-06-10 — a .trim() on a non-string (response/input
// field that's unexpectedly a number/object) was throwing "x.trim is not a
// function" and blocking voice logs. Coerce safely + log the culprit so the
// real offending field is visible in the console for a precise follow-up.
export function safeTrim(value: unknown, label: string): string {
    if (typeof value === 'string') return value.trim();
    if (value !== null && value !== undefined) {
        console.warn(`[voice-safetrim] non-string passed to .trim() at "${label}":`, typeof value, value);
    }
    return '';
}

export type VoiceUploadMaterial = {
    audioBlob: Blob;
    mimeType: string;
    idempotencyKey: string;
    requestPayloadHash: string;
    inputSpeechDurationMs?: number;
    inputRawDurationMs?: number;
    segmentMetadataJson?: string;
    // SARVAM_PRIMARY_VOICE_PIPELINE_2026-05-21 founder fix (Option B):
    // forwarded as the multipart `recorded_at` form field by
    // agriSyncClient.parseVoiceLog. ISO-8601 UTC. Omitted when the
    // input carried no recording timestamp — server falls back to
    // null and the structurer prompt substitutes "unknown".
    recordedAtUtc?: string;
};

/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (audit A9; founder D-205: one record shown on each plot) — the
 * server's single `plotId` can name one plot only. With several picked none of them is "the" plot, so none is named
 * (never the first): every picked plot already travels in the parse context (`farmContext.selection[].selectedPlotIds`).
 */
export function onlyPlotId(scope: LogScope): string | undefined {
    return scope.selectedPlotIds.length === 1 ? scope.selectedPlotIds[0] : undefined;
}

/**
 * The screen's 'kept' ("जतन झालं") for words that now WAIT on this phone. Call it only after the write has finished.
 * No request follows, so this recording's timing is dropped: a job sent hours later must never be measured from this
 * stop (`voice_timing`). Display only: it never throws into the save path.
 */
export function noteKeptForLater(input: 'audio' | 'text', durationMs?: number): void {
    try {
        noteVoiceJourney({ kind: 'kept', input, durationMs });
        endVoiceTiming();
    } catch { /* display only */ }
}

/**
 * spec: plr-d10-ai-s6 (D13) - the three-word reading `ConfidenceAssessment.suggestedAction` can still carry (the port's type
 * is not widened yet): `auto_confirm` or `manual_review`. `ask_clarification` is gone - no server ever sent it. NOTE what this
 * collapses: `review_flagged` and `save_as_draft` also read `manual_review` here, and a missing or unknown word reads
 * `manual_review` too. Whatever DECIDES the save from the suggestion must read `readVoiceSuggestedAction` (the four words,
 * `undefined` = no opinion = today's behaviour), never this.
 */
export function normalizeSuggestedAction(action?: string): 'auto_confirm' | 'manual_review' {
    return readVoiceSuggestedAction(action) === 'auto_confirm' ? 'auto_confirm' : 'manual_review';
}

// ROBUSTNESS_2026-06-10 (Option A — unblock; proper contract alignment = follow-up B).
// The backend's legacy-prompt parsedLog (promptVersion legacy-2026-02-22) drifts from
// the strict AgriLogResponseSchema: event items omit `id`, `confidence` is a scalar, and
// extra `_meta`/`fieldConfidences` keys are present. Discarding the whole parse blocks the
// farmer entirely. This generates the missing event ids so the parse can be used; it is
// PURE shape-normalization (never invents/changes content) and leaves a MISSING list
// missing, so readers must take an absent list as empty. There is no longer always a human
// confirm-step: since PLR-D10 I13 a recording's parse is saved at once (founder decision
// 2026-09-02), and the integrity gate is that it is saved UNCONFIRMED (`autoSavedFromVoice`:
// a draft until his own "पक्कं आहे") and shown to him on the result screen. Since lane L6b what he
// types to Sathi is saved the same way (unconfirmed, marked typed). Does NOT touch the schema (shared contract).
export function normalizeDriftedParsedLog(raw: unknown): unknown {
    if (!raw || typeof raw !== 'object') return raw;
    const genId = (): string =>
        (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
            ? crypto.randomUUID()
            : `gen-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const withIds = (value: unknown): unknown =>
        Array.isArray(value)
            ? value.map(item =>
                (item && typeof item === 'object' && !(item as { id?: unknown }).id)
                    ? { ...(item as object), id: genId() }
                    : item)
            : value;
    const out: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
    for (const key of ['cropActivities', 'irrigation', 'labour', 'inputs', 'machinery', 'activityExpenses', 'observations', 'plannedTasks']) {
        if (key in out) out[key] = withIds(out[key]);
    }
    return out;
}

/**
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane L6b fix) — the parser names an input row's numbers
 * differently from one parse to the next (two real responses, 2026-10-30): the dose as `quantity`/`unit` or as
 * `dosePerLitre`/`doseUnit`, the spray water's unit as `carrierUnit` or `unitCarrier`. They are read here, ONCE,
 * into the names the app already reads (`quantity`, `unit`, `carrierUnit`), for every parse on every path.
 *
 * Pure re-shaping, like `normalizeDriftedParsedLog`: a value is copied under the app's name only when that name is
 * empty; nothing is removed, computed or invented. `dosePerLitre` itself stays as the parser wrote it — whether the
 * dose really was per litre is decided from HIS words where it is shown (the parser put "250 ml in 500 L" there).
 */
export function normalizeInputDrift<T>(parsed: T): T {
    const inputs = parsed && typeof parsed === 'object' ? (parsed as { inputs?: unknown }).inputs : undefined;
    if (!Array.isArray(inputs)) return parsed;
    const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
    const isText = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
    const rows = inputs.map((row: unknown) => {
        if (!row || typeof row !== 'object') return row;
        const r = row as Record<string, unknown>;
        const out: Record<string, unknown> = { ...r };
        if (!isNumber(r.quantity)) {
            const dose = isNumber(r.dosePerLitre) ? r.dosePerLitre : isNumber(r.dose) ? r.dose : undefined;
            if (dose !== undefined) out.quantity = dose;
        }
        if (!isText(r.unit) && isText(r.doseUnit)) out.unit = r.doseUnit;
        if (!isText(r.carrierUnit) && isText(r.unitCarrier)) out.carrierUnit = r.unitCarrier;
        return out;
    });
    return { ...(parsed as object), inputs: rows } as T;
}

// PURE MOVE — extracted verbatim from `BackendAiClient.parseInput` (the live
// online-parse path). Behavior is unchanged: `.safeParse` first, and on drift
// fall back to `normalizeDriftedParsedLog` (never discard a usable parse).
//
// THIS IS THE ONE READING of a raw `parsedLog` payload into the strict
// `AgriLogResponse` shape the rest of the app consumes. `PendingAiJobRecord.result`
// (DexieDatabase.ts) stores the API payload verbatim precisely so both the live
// path and the offline-drafts reviewing surface (`PendingAiResultsReader.ts`)
// normalize through this SAME function — never a second parser that could drift
// from this one.
export function normalizeParsedLog(rawParsedLog: unknown): AgriLogResponse {
    // DATA_PRINCIPLE_SPINE 02.6 — strict Zod validation at the wire boundary.
    // The shallow `isAgriLogResponse` typeof check accepted any object with the
    // eight expected array keys, letting hallucinated fields and off-canon enum
    // values (e.g. `categoryId: "made_up"`) corrupt the trust ledger silently.
    // The schema enforces `.strict()` top-level keys, canonical `categoryId`
    // codes, typed enums, and YYYY-MM-DD / ISO-8601 shaped fields.
    const parseResult = AgriLogResponseSchema.safeParse(rawParsedLog);
    // We cast back to the structural `AgriLogResponse` from log.types.ts
    // because that interface (with its concrete event-event union shapes) is
    // what the rest of the app consumes. The schema and the TS interface are
    // kept in lockstep by the AgriLogResponseSchema header invariant.
    if (parseResult.success) {
        return normalizePlanHeard(normalizeInputDrift(parseResult.data as unknown as AgriLogResponse));
    }

    // ROBUSTNESS_2026-06-10 (Option A): the server parsed the log fine, but its
    // legacy-prompt shape fails the strict schema (missing event ids, scalar
    // confidence, extra _meta keys). Don't discard a usable parse — log the
    // drift for telemetry and normalize the raw payload so it renders on the
    // confirm screen (the human review is the integrity gate).
    console.warn(
        '[voice-parse] AgriLogResponse schema drift — using normalized raw parse instead of discarding.',
        parseResult.error?.issues,
    );
    return normalizePlanHeard(normalizeInputDrift(normalizeDriftedParsedLog(rawParsedLog) as unknown as AgriLogResponse));
}

export async function resolveFarmIdFromCache(): Promise<string | undefined> {
    // 1) Authoritative source: the current farm from the session. It is set when
    //    the farm context loads on login and persists to localStorage. The
    //    LogContext selection objects do NOT carry a farmId, and the sync-pull
    //    payload cache below is empty for a freshly-linked user — so without this
    //    the parse failed with "No farm context available for AI parsing." even
    //    with a crop + plot selected. (2026-06-08 root-cause fix.)
    const sessionFarmId = safeTrim(SessionStore.getCurrentFarmId(), 'sessionFarmId');
    if (sessionFarmId.length > 0) {
        return sessionFarmId;
    }

    // 2) The /user/auth/me/context aggregate (the caller's farms), cached in memory.
    //    spec: plr-d7-m1-multiuser-2026-10-26 (step 1) — Active seats only: /me/context also
    //    lists a typed-code join request waiting for the owner, and the server refuses a parse
    //    against that farm (same rule as core/session/seatStatus; no status = older server).
    const meFarmId = getLastCachedMeContext()?.farms?.find(
        farm => typeof farm.farmId === 'string' && farm.farmId.trim().length > 0
            && (!farm.status || farm.status === 'Active'),
    )?.farmId;
    if (meFarmId) {
        return meFarmId;
    }

    const db = getDatabase();

    const cachedPayload = await db.appMeta.get('shramsafal_last_pull_payload');
    const farms = (cachedPayload?.value as { farms?: Array<{ id?: string }> } | undefined)?.farms ?? [];
    const firstFarmId = farms.find(farm => typeof farm.id === 'string' && farm.id.length > 0)?.id;
    if (firstFarmId) {
        return firstFarmId;
    }

    const firstDayLedger = await db.dayLedgers.toCollection().first();
    return firstDayLedger?.farmId;
}

// DATA_PRINCIPLE_SPINE 02.6 — the legacy `isRecord` / `isAgriLogResponse`
// shallow type guards previously gated the parse boundary here. They
// were removed in favor of `AgriLogResponseSchema.safeParse` (Zod,
// strict + enum-checked). `GeminiClient` still uses its own copy of
// the legacy guard during the transitional period — once that path
// is also migrated, the guard can be deleted from this codebase.

export function base64ToBlob(base64: string, mimeType: string): Blob {
    const normalized = base64.includes(',') ? base64.split(',')[1] : base64;
    const binaryString = atob(normalized);
    const length = binaryString.length;
    const bytes = new Uint8Array(length);

    for (let i = 0; i < length; i++) {
        bytes[i] = binaryString.charCodeAt(i);
    }

    return new Blob([bytes], { type: mimeType });
}

export function resolveUserIdFromSession(): string {
    const session = getAuthSession();
    const userId = safeTrim(session?.userId, 'userId');
    if (userId.length > 0) {
        return userId;
    }

    return 'unknown-user';
}

function getAudioContextCtor(): typeof AudioContext | null {
    if (typeof AudioContext !== 'undefined') {
        return AudioContext;
    }

    const maybeWindow = typeof window !== 'undefined'
        ? (window as unknown as { webkitAudioContext?: typeof AudioContext })
        : undefined;
    return maybeWindow?.webkitAudioContext ?? null;
}

export async function estimateAudioDurationMs(audioBlob: Blob): Promise<number | undefined> {
    const AudioContextCtor = getAudioContextCtor();
    if (!AudioContextCtor) {
        return undefined;
    }

    const audioContext = new AudioContextCtor();
    try {
        const audioBuffer = await audioContext.decodeAudioData(await audioBlob.arrayBuffer());
        return Math.round((audioBuffer.length / audioBuffer.sampleRate) * 1000);
    } catch {
        return undefined;
    } finally {
        await audioContext.close().catch(() => {});
    }
}

export function buildVoiceSessionMetadataJson(params: {
    sessionId: string;
    farmId: string;
    inputSpeechDurationMs?: number;
    inputRawDurationMs?: number;
}): string | undefined {
    const speech = params.inputSpeechDurationMs ?? params.inputRawDurationMs;
    const raw = params.inputRawDurationMs ?? params.inputSpeechDurationMs;
    if (speech === undefined && raw === undefined) {
        return undefined;
    }

    const safeSpeech = speech ?? 0;
    const safeRaw = raw ?? safeSpeech;
    const metadata = {
        sessionId: params.sessionId,
        farmId: params.farmId,
        totalSegments: 1,
        totalSpeechDurationMs: safeSpeech,
        totalRawDurationMs: safeRaw,
        totalSilenceRemovedMs: Math.max(0, safeRaw - safeSpeech),
        compressionRatio: 1,
        deviceTimestamp: new Date().toISOString(),
        clientTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };

    return JSON.stringify(metadata);
}
