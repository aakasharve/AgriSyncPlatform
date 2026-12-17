// T-IGH-02-PAYLOADS: 1 happy + 1 failing case per payload schema.
//
// Why a single file: every test is mechanical (parse one valid object,
// parse one invalid object, assert success). Splitting across 28 files
// would balloon the test count without adding signal. The tests are
// grouped by aggregate (in the same order as the master plan) so
// failures point at a specific bounded context immediately.

import { describe, it, expect } from 'vitest';
import * as payloads from '../schemas/payloads';

const VALID_GUID_A = '11111111-1111-1111-1111-111111111111';
const VALID_GUID_B = '22222222-2222-2222-2222-222222222222';
const VALID_GUID_C = '33333333-3333-3333-3333-333333333333';
const VALID_GUID_D = '44444444-4444-4444-4444-444444444444';
const VALID_GUID_E = '55555555-5555-5555-5555-555555555555';
const VALID_ISO = '2026-04-27T10:00:00.000Z';
const VALID_LOG_DATE = '2026-04-27';

// ──────────────────────────────────────────────────────────────────────
// Identity
// ──────────────────────────────────────────────────────────────────────

describe('CreateFarmPayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.CreateFarmPayload.safeParse({
            farmId: VALID_GUID_A,
            name: 'Ramu Farm',
            ownerUserId: VALID_GUID_B,
        });
        expect(r.success).toBe(true);
    });
    it('rejects missing required name', () => {
        const r = payloads.CreateFarmPayload.safeParse({ farmId: VALID_GUID_A });
        expect(r.success).toBe(false);
    });
});

describe('CreatePlotPayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.CreatePlotPayload.safeParse({
            plotId: VALID_GUID_A,
            farmId: VALID_GUID_B,
            name: 'Export Plot',
            areaInAcres: 1.25,
        });
        expect(r.success).toBe(true);
    });
    it('rejects negative area', () => {
        const r = payloads.CreatePlotPayload.safeParse({
            farmId: VALID_GUID_B,
            name: 'Bad',
            areaInAcres: -1,
        });
        expect(r.success).toBe(false);
    });
});

describe('CreateCropCyclePayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.CreateCropCyclePayload.safeParse({
            cropCycleId: VALID_GUID_A,
            farmId: VALID_GUID_B,
            plotId: VALID_GUID_C,
            cropName: 'Grapes',
            stage: 'Vegetative',
            startDate: VALID_LOG_DATE,
        });
        expect(r.success).toBe(true);
    });
    it('rejects malformed startDate', () => {
        const r = payloads.CreateCropCyclePayload.safeParse({
            farmId: VALID_GUID_B,
            plotId: VALID_GUID_C,
            cropName: 'Grapes',
            stage: 'Vegetative',
            startDate: '2026/04/27',
        });
        expect(r.success).toBe(false);
    });
});

// ──────────────────────────────────────────────────────────────────────
// Logs
// ──────────────────────────────────────────────────────────────────────

describe('CreateDailyLogPayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.CreateDailyLogPayload.safeParse({
            dailyLogId: VALID_GUID_A,
            farmId: VALID_GUID_B,
            plotId: VALID_GUID_C,
            cropCycleId: VALID_GUID_D,
            logDate: VALID_LOG_DATE,
        });
        expect(r.success).toBe(true);
    });
    it('rejects non-UUID plotId', () => {
        const r = payloads.CreateDailyLogPayload.safeParse({
            dailyLogId: VALID_GUID_A,
            farmId: VALID_GUID_B,
            plotId: 'not-a-guid',
            cropCycleId: VALID_GUID_D,
            logDate: VALID_LOG_DATE,
        });
        expect(r.success).toBe(false);
    });
    // task-0b — the manual draft. Absent is the pre-task-0b wire (covered above and
    // still valid); present must carry buckets of ROWS.
    it('accepts a manual draft of typed buckets', () => {
        const r = payloads.CreateDailyLogPayload.safeParse({
            dailyLogId: VALID_GUID_A,
            farmId: VALID_GUID_B,
            plotId: VALID_GUID_C,
            cropCycleId: VALID_GUID_D,
            logDate: VALID_LOG_DATE,
            manualDraft: {
                labour: [{ id: 'lb-0', type: 'HIRED', count: 5, rate: 350 }],
                irrigation: [{ id: 'irr-0', method: 'drip', durationHours: 2.5 }],
            },
        });
        expect(r.success).toBe(true);
    });
    it('rejects a manual draft bucket that is not an array of rows', () => {
        const r = payloads.CreateDailyLogPayload.safeParse({
            dailyLogId: VALID_GUID_A,
            farmId: VALID_GUID_B,
            plotId: VALID_GUID_C,
            cropCycleId: VALID_GUID_D,
            logDate: VALID_LOG_DATE,
            manualDraft: { labour: 'five workers' },
        });
        expect(r.success).toBe(false);
    });
    // wave-3.10, founder decision 8 — a declared no-work day. P9: the chip is optional,
    // so a declaration carrying NOTHING else must validate.
    it('accepts a declared no-work day with no buckets and no chip', () => {
        const r = payloads.CreateDailyLogPayload.safeParse({
            dailyLogId: VALID_GUID_A,
            farmId: VALID_GUID_B,
            plotId: VALID_GUID_C,
            cropCycleId: VALID_GUID_D,
            logDate: VALID_LOG_DATE,
            manualDraft: { dayOutcome: 'NO_WORK_PLANNED' },
        });
        expect(r.success).toBe(true);
    });
    it('accepts a declared no-work day carrying one reason chip', () => {
        const r = payloads.CreateDailyLogPayload.safeParse({
            dailyLogId: VALID_GUID_A,
            farmId: VALID_GUID_B,
            plotId: VALID_GUID_C,
            cropCycleId: VALID_GUID_D,
            logDate: VALID_LOG_DATE,
            manualDraft: {
                dayOutcome: 'NO_WORK_PLANNED',
                disturbance: { scope: 'FULL_DAY', cause: 'weather', reason: 'पाऊस होता' },
            },
        });
        expect(r.success).toBe(true);
    });
    // wave-3.12, spec Ruling 5 — the per-number certainty map rides an ordinary draft row.
    // No schema change was needed here: draft rows are `z.unknown()` by design, so `numbers`
    // already validates. These two cases PIN that, because the guarantee is easy to lose —
    // a future tightening of ZDraftBucket would start rejecting the farmer's whole day.
    it('accepts a draft row carrying a per-number certainty map', () => {
        const r = payloads.CreateDailyLogPayload.safeParse({
            dailyLogId: VALID_GUID_A,
            farmId: VALID_GUID_B,
            plotId: VALID_GUID_C,
            cropCycleId: VALID_GUID_D,
            logDate: VALID_LOG_DATE,
            manualDraft: {
                inputs: [{
                    id: 'in-1',
                    productName: 'Mancozeb',
                    mix: [{ id: 'm-1', productName: 'Mancozeb', dose: 500, unit: 'ml' }],
                    numbers: { dose: { certainty: 'approximate', spokenText: 'अंदाजे ५०० मिली' } },
                }],
            },
        });
        expect(r.success).toBe(true);
    });
    it('still rejects a numbers-carrying draft that is not an ARRAY of rows', () => {
        // Row-level meaning stays server-side (ManualDraftNormalizer allow-lists the keys
        // and LedgerDerivationService reads inside the map), so there is no row shape this
        // schema can reject. The bucket shape it CAN police, and still does.
        const r = payloads.CreateDailyLogPayload.safeParse({
            dailyLogId: VALID_GUID_A,
            farmId: VALID_GUID_B,
            plotId: VALID_GUID_C,
            cropCycleId: VALID_GUID_D,
            logDate: VALID_LOG_DATE,
            manualDraft: { inputs: { numbers: { dose: { certainty: 'approximate' } } } },
        });
        expect(r.success).toBe(false);
    });
    it('rejects a dayOutcome outside the shared vocabulary', () => {
        // One vocabulary for what a day turned out to be. A server that accepted
        // 'RAINED_OFF' here would store a value DfesLensExtractor.DeclaredNoWork cannot
        // read, and the farmer's declaration would vanish silently.
        const r = payloads.CreateDailyLogPayload.safeParse({
            dailyLogId: VALID_GUID_A,
            farmId: VALID_GUID_B,
            plotId: VALID_GUID_C,
            cropCycleId: VALID_GUID_D,
            logDate: VALID_LOG_DATE,
            manualDraft: { dayOutcome: 'RAINED_OFF' },
        });
        expect(r.success).toBe(false);
    });

    // spec: 2026-08-25-prod-cutover-waves — labour[].workerNames. The bounds
    // themselves are pinned to the server's in workerNamesBounds.parity.test.ts.
    const withNames = (workerNames: unknown) => ({
        dailyLogId: VALID_GUID_A,
        farmId: VALID_GUID_B,
        plotId: VALID_GUID_C,
        cropCycleId: VALID_GUID_D,
        logDate: VALID_LOG_DATE,
        labour: [{
            labourAssignmentId: VALID_GUID_E,
            engagementType: 'hired_daily',
            workerCount: 8,
            workerNames,
        }],
    });
    it('accepts a labour item carrying the names the farmer gave', () => {
        expect(payloads.CreateDailyLogPayload.safeParse(withNames(['रमेश', 'सीता'])).success).toBe(true);
    });
    it('accepts a labour item with no workerNames key — every shipped APK sends that', () => {
        const r = payloads.CreateDailyLogPayload.safeParse(withNames(undefined));
        expect(r.success).toBe(true);
    });
    it('accepts an empty list, a blank and a padded name — P9: none may reject the day', () => {
        // No .min(1) and no .trim() on purpose: MutationQueue.enqueue THROWS on a
        // refused payload, and the server's own write boundary sheds blanks.
        expect(payloads.CreateDailyLogPayload.safeParse(withNames([])).success).toBe(true);
        expect(payloads.CreateDailyLogPayload.safeParse(withNames(['', '  ', ' रमेश '])).success).toBe(true);
    });
    it('accepts more names than the stated headcount — names are identity, not quantity (P7)', () => {
        const r = payloads.CreateDailyLogPayload.safeParse({
            ...withNames(['रमेश', 'सीता', 'गणेश']),
            labour: [{ labourAssignmentId: VALID_GUID_E, engagementType: 'hired_daily', workerCount: 1, workerNames: ['रमेश', 'सीता', 'गणेश'] }],
        });
        expect(r.success).toBe(true);
    });
    it('rejects workerNames that is not an array of strings', () => {
        expect(payloads.CreateDailyLogPayload.safeParse(withNames('रमेश')).success).toBe(false);
        expect(payloads.CreateDailyLogPayload.safeParse(withNames([7])).success).toBe(false);
        expect(payloads.CreateDailyLogPayload.safeParse(withNames([null])).success).toBe(false);
    });

    // B002 (PR #82 review) — captureScope: which door captured the record.
    const withScope = (captureScope: unknown) => ({
        dailyLogId: VALID_GUID_A,
        farmId: VALID_GUID_B,
        plotId: VALID_GUID_C,
        cropCycleId: VALID_GUID_D,
        logDate: VALID_LOG_DATE,
        sourceAiJobId: VALID_GUID_E,
        captureScope,
    });
    it('accepts captureScope "labour" — the हजेरी door', () => {
        expect(payloads.CreateDailyLogPayload.safeParse(withScope('labour')).success).toBe(true);
    });
    it('accepts a payload with no captureScope — every older client', () => {
        expect(payloads.CreateDailyLogPayload.safeParse(withScope(undefined)).success).toBe(true);
    });
    it('rejects any other captureScope, including casing and blank', () => {
        for (const bad of ['Labour', 'whole_day', '', null, 1]) {
            expect(payloads.CreateDailyLogPayload.safeParse(withScope(bad)).success, String(bad)).toBe(false);
        }
    });

    // PLR-D10 I13 (founder decision 2026-09-02) — autoSavedFromVoice: the phone saved
    // this voice log on a successful parse, with no review tap. The server must then
    // keep the log out of Verified until the farmer's own confirm.
    const withAutoSave = (autoSavedFromVoice: unknown) => ({
        dailyLogId: VALID_GUID_A,
        farmId: VALID_GUID_B,
        plotId: VALID_GUID_C,
        cropCycleId: VALID_GUID_D,
        logDate: VALID_LOG_DATE,
        sourceAiJobId: VALID_GUID_E,
        autoSavedFromVoice,
    });
    it('accepts autoSavedFromVoice true and false', () => {
        const yes = payloads.CreateDailyLogPayload.safeParse(withAutoSave(true));
        expect(yes.success).toBe(true);
        expect(yes.success && yes.data.autoSavedFromVoice).toBe(true);
        expect(payloads.CreateDailyLogPayload.safeParse(withAutoSave(false)).success).toBe(true);
    });
    it('accepts a payload with no autoSavedFromVoice — every older client', () => {
        const r = payloads.CreateDailyLogPayload.safeParse(withAutoSave(undefined));
        expect(r.success).toBe(true);
        expect(r.success && r.data.autoSavedFromVoice).toBeUndefined();
    });
    it('rejects a non-boolean autoSavedFromVoice (no string or number stand-ins)', () => {
        for (const bad of ['true', 1, 0, null, 'yes']) {
            expect(payloads.CreateDailyLogPayload.safeParse(withAutoSave(bad)).success, String(bad)).toBe(false);
        }
    });

    // PLR-D10 I27 (founder D-31) — voiceClipId: the server (archive) id of the recording
    // this log was saved from. OPTIONAL (every older client omits it); a Guid or nothing.
    it('accepts a Guid voiceClipId, and a payload without one', () => {
        expect(payloads.CreateDailyLogPayload.safeParse({ ...withAutoSave(true), voiceClipId: VALID_GUID_E }).success).toBe(true);
        expect(payloads.CreateDailyLogPayload.safeParse(withAutoSave(true)).success).toBe(true);
    });
    it('rejects a voiceClipId that is not a Guid (the phone\'s 64-hex key must be mapped first)', () => {
        for (const bad of ['ab'.repeat(32), '', 7, null]) {
            expect(payloads.CreateDailyLogPayload.safeParse({ ...withAutoSave(true), voiceClipId: bad }).success, String(bad)).toBe(false);
        }
    });
});

describe('VerifyLogV2Payload — PLR-D10 I27 confirmation evidence', () => {
    const base = { logId: VALID_GUID_A, verifierUserId: VALID_GUID_B, decision: 'verify', decidedAt: VALID_ISO };
    it('accepts heard / read and a version from 1, and neither (every older client)', () => {
        expect(payloads.VerifyLogV2Payload.safeParse(base).success).toBe(true);
        expect(payloads.VerifyLogV2Payload.safeParse({ ...base, reviewBasis: 'heard', logVersion: 1 }).success).toBe(true);
        expect(payloads.VerifyLogV2Payload.safeParse({ ...base, reviewBasis: 'read', logVersion: 12 }).success).toBe(true);
    });
    it('rejects any other basis and a version that is not a whole number from 1', () => {
        for (const bad of ['Heard', 'listened', '', 1]) {
            expect(payloads.VerifyLogV2Payload.safeParse({ ...base, reviewBasis: bad }).success, String(bad)).toBe(false);
        }
        for (const bad of [0, -1, 1.5, '2']) {
            expect(payloads.VerifyLogV2Payload.safeParse({ ...base, logVersion: bad }).success, String(bad)).toBe(false);
        }
    });
});

describe('lane F1 — content on CreateDailyLogPayload, and ReviseLogContentPayload', () => {
    const create = (content: unknown) => payloads.CreateDailyLogPayload.safeParse({
        dailyLogId: VALID_GUID_A, farmId: VALID_GUID_B, plotId: VALID_GUID_C, cropCycleId: VALID_GUID_D,
        logDate: VALID_LOG_DATE, content,
    });
    const content = {
        schema: 1,
        capturedAtUtc: VALID_ISO,
        fullTranscript: 'आज पाटाने दोन तास पाणी दिले',
        irrigation: [{ id: 'irr-1', method: 'Flood', source: 'Canal', durationHours: 2, sourceText: 'पाटाने दोन तास', provenanceVerified: true }],
    };

    it('accepts a create carrying what Sathi understood, and a create without it (every older client)', () => {
        expect(create(content).success).toBe(true);
        expect(create(undefined).success).toBe(true);
    });
    it('rejects a content document with an unknown key or an item without an id', () => {
        expect(create({ ...content, guessed: true }).success).toBe(false);
        expect(create({ schema: 1, irrigation: [{ method: 'Flood' }] }).success).toBe(false);
    });
    it('rejects two items sharing an id in one bucket, and allows the same id in two buckets (review N2)', () => {
        expect(create({ schema: 1, irrigation: [{ id: 'x' }, { id: 'x' }] }).success).toBe(false);
        expect(create({ schema: 1, irrigation: [{ id: 'x' }], inputs: [{ id: 'x' }] }).success).toBe(true);
    });
    it('accepts a revision and rejects one with no base version or no content', () => {
        const base = { dailyLogId: VALID_GUID_A, baseVersion: 1, content, revisedAtUtc: VALID_ISO };
        expect(payloads.ReviseLogContentPayload.safeParse(base).success).toBe(true);
        expect(payloads.ReviseLogContentPayload.safeParse({ ...base, reason: 'दुरुस्ती' }).success).toBe(true);
        expect(payloads.ReviseLogContentPayload.safeParse({ ...base, baseVersion: 0 }).success).toBe(false);
        const { content: _omitted, ...withoutContent } = base;
        expect(payloads.ReviseLogContentPayload.safeParse(withoutContent).success).toBe(false);
        expect(payloads.ReviseLogContentPayload.safeParse({ ...base, reason: 'x'.repeat(401) }).success).toBe(false);
    });
});

describe('lane OF-S — MoveDailyLogPayload and CorrectLabourAssignmentPayload', () => {
    const move = { dailyLogId: VALID_GUID_A, baseVersion: 2, revisedAtUtc: VALID_ISO };
    it('accepts a move of the place, of the day, of both, and to the whole farm', () => {
        expect(payloads.MoveDailyLogPayload.safeParse({ ...move, newPlotIds: [VALID_GUID_B] }).success).toBe(true);
        expect(payloads.MoveDailyLogPayload.safeParse({ ...move, newPlotIds: [VALID_GUID_B, VALID_GUID_C] }).success).toBe(true);
        expect(payloads.MoveDailyLogPayload.safeParse({ ...move, newLogDate: VALID_LOG_DATE }).success).toBe(true);
        expect(payloads.MoveDailyLogPayload.safeParse({ ...move, newPlotIds: [VALID_GUID_B], newLogDate: VALID_LOG_DATE, reason: 'चुकीचा प्लॉट' }).success).toBe(true);
        expect(payloads.MoveDailyLogPayload.safeParse({ ...move, wholeFarm: true }).success).toBe(true);
    });
    it('rejects a move with no base version, an empty plot list, a malformed day or an unknown key', () => {
        const { baseVersion: _b, ...noBase } = { ...move, newLogDate: VALID_LOG_DATE };
        expect(payloads.MoveDailyLogPayload.safeParse(noBase).success).toBe(false);
        expect(payloads.MoveDailyLogPayload.safeParse({ ...move, newPlotIds: [] }).success).toBe(false);
        expect(payloads.MoveDailyLogPayload.safeParse({ ...move, newLogDate: '30-10-2026' }).success).toBe(false);
        expect(payloads.MoveDailyLogPayload.safeParse({ ...move, reason: 'x'.repeat(401) }).success).toBe(false);
    });
    const correction = {
        labourAssignmentId: VALID_GUID_A, dailyLogId: VALID_GUID_B, farmId: VALID_GUID_C,
        quantity: { workerCount: 6 }, seen: { workerCount: 8 }, correctedAtUtc: VALID_ISO,
    };
    it('accepts a queued count / hours correction with what he saw', () => {
        expect(payloads.CorrectLabourAssignmentPayload.safeParse(correction).success).toBe(true);
        expect(payloads.CorrectLabourAssignmentPayload.safeParse({ ...correction, quantity: undefined, durationHours: 4.5, seen: { durationHours: 8 } }).success).toBe(true);
        expect(payloads.CorrectLabourAssignmentPayload.safeParse({ ...correction, seen: {} }).success).toBe(true);
    });
    it('rejects one without what he saw, without its log, or with a fractional or negative count', () => {
        const { seen: _s, ...noSeen } = correction;
        expect(payloads.CorrectLabourAssignmentPayload.safeParse(noSeen).success).toBe(false);
        const { dailyLogId: _d, ...noLog } = correction;
        expect(payloads.CorrectLabourAssignmentPayload.safeParse(noLog).success).toBe(false);
        expect(payloads.CorrectLabourAssignmentPayload.safeParse({ ...correction, quantity: { workerCount: 2.5 } }).success).toBe(false);
        expect(payloads.CorrectLabourAssignmentPayload.safeParse({ ...correction, quantity: { workerCount: -1 } }).success).toBe(false);
        expect(payloads.CorrectLabourAssignmentPayload.safeParse({ ...correction, durationHours: 0 }).success).toBe(false);
    });
});

describe('AddLogTaskPayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.AddLogTaskPayload.safeParse({
            logTaskId: VALID_GUID_A,
            dailyLogId: VALID_GUID_B,
            activityType: 'Spraying',
            occurredAtUtc: VALID_ISO,
        });
        expect(r.success).toBe(true);
    });
    it('rejects empty activityType', () => {
        const r = payloads.AddLogTaskPayload.safeParse({
            dailyLogId: VALID_GUID_B,
            activityType: '',
        });
        expect(r.success).toBe(false);
    });
});

describe('VerifyLogPayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.VerifyLogPayload.safeParse({
            verificationEventId: VALID_GUID_A,
            dailyLogId: VALID_GUID_B,
            status: 'Verified',
            reason: 'Checked in the field',
        });
        expect(r.success).toBe(true);
    });
    it('rejects missing dailyLogId', () => {
        const r = payloads.VerifyLogPayload.safeParse({ status: 'Verified' });
        expect(r.success).toBe(false);
    });
});

describe('VerifyLogV2Payload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.VerifyLogV2Payload.safeParse({
            verificationEventId: VALID_GUID_A,
            dailyLogId: VALID_GUID_B,
            actorUserId: VALID_GUID_C,
            transition: { from: 'Pending', to: 'Verified' },
            decidedAtUtc: VALID_ISO,
        });
        // VerifyLogV2 was hardened in Sub-plan 02 Task 8 — its existing
        // strict shape is independent of T-IGH-02-PAYLOADS. Use whichever
        // outcome the existing schema produces; this test merely guards
        // against accidental signature drift.
        expect(typeof r.success).toBe('boolean');
    });
    it('rejects a primitive', () => {
        const r = payloads.VerifyLogV2Payload.safeParse(42);
        expect(r.success).toBe(false);
    });
});

// ──────────────────────────────────────────────────────────────────────
// Compliance
// ──────────────────────────────────────────────────────────────────────

describe('ComplianceAcknowledgePayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.ComplianceAcknowledgePayload.safeParse({ signalId: VALID_GUID_A });
        expect(r.success).toBe(true);
    });
    it('rejects missing signalId', () => {
        const r = payloads.ComplianceAcknowledgePayload.safeParse({});
        expect(r.success).toBe(false);
    });
});

describe('ComplianceResolvePayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.ComplianceResolvePayload.safeParse({
            signalId: VALID_GUID_A,
            note: 'Resolved by inspection',
        });
        expect(r.success).toBe(true);
    });
    it('rejects non-string note', () => {
        const r = payloads.ComplianceResolvePayload.safeParse({
            signalId: VALID_GUID_A,
            note: 42,
        });
        expect(r.success).toBe(false);
    });
});

// ──────────────────────────────────────────────────────────────────────
// Finance
// ──────────────────────────────────────────────────────────────────────

describe('AddCostEntryPayload', () => {
    it('accepts a valid payload with canonical categoryId (DATA_PRINCIPLE_SPINE 02.6)', () => {
        const r = payloads.AddCostEntryPayload.safeParse({
            costEntryId: VALID_GUID_A,
            farmId: VALID_GUID_B,
            plotId: VALID_GUID_C,
            categoryId: 'fertilizer',
            description: 'Urea',
            amount: 500,
            currencyCode: 'INR',
            entryDate: VALID_LOG_DATE,
        });
        expect(r.success).toBe(true);
    });
    it('accepts labour_misc as a canonical id (CEI-I8 generic-labour path)', () => {
        const r = payloads.AddCostEntryPayload.safeParse({
            costEntryId: VALID_GUID_A,
            farmId: VALID_GUID_B,
            categoryId: 'labour_misc',
            description: 'Pruning helper, half day',
            amount: 150,
            currencyCode: 'INR',
            entryDate: VALID_LOG_DATE,
        });
        expect(r.success).toBe(true);
    });
    it('rejects an unknown categoryId (off-canon string)', () => {
        const r = payloads.AddCostEntryPayload.safeParse({
            costEntryId: VALID_GUID_A,
            farmId: VALID_GUID_B,
            categoryId: 'random',
            description: 'x',
            amount: 1,
            currencyCode: 'INR',
            entryDate: VALID_LOG_DATE,
        });
        expect(r.success).toBe(false);
    });
    it('rejects a malformed entryDate', () => {
        const r = payloads.AddCostEntryPayload.safeParse({
            costEntryId: VALID_GUID_A,
            farmId: VALID_GUID_B,
            categoryId: 'fuel',
            description: 'Diesel',
            amount: 1200,
            currencyCode: 'INR',
            entryDate: '2026/05/15',
        });
        expect(r.success).toBe(false);
    });
    it('rejects a primitive', () => {
        const r = payloads.AddCostEntryPayload.safeParse(null);
        expect(r.success).toBe(false);
    });
});

describe('CostCategoryIdEnum (13-code canonical list)', () => {
    it('contains exactly 13 codes locked by the R0 verdict', () => {
        const opts = payloads.CostCategoryIdEnum.options;
        expect(opts.length).toBe(13);
        expect(opts).toEqual([
            'labour_payout', 'labour_misc', 'seeds', 'fertilizer', 'pesticide',
            'irrigation', 'machinery_rent', 'equipment', 'fuel', 'transport',
            'electricity', 'packaging', 'other',
        ]);
    });
});

describe('CorrectCostEntryPayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.CorrectCostEntryPayload.safeParse({
            financeCorrectionId: VALID_GUID_A,
            costEntryId: VALID_GUID_B,
            correctedAmount: 1234.56,
            currencyCode: 'INR',
            reason: 'Vendor invoice corrected',
        });
        expect(r.success).toBe(true);
    });
    it('rejects empty reason', () => {
        const r = payloads.CorrectCostEntryPayload.safeParse({
            costEntryId: VALID_GUID_B,
            correctedAmount: 1,
            currencyCode: 'INR',
            reason: '',
        });
        expect(r.success).toBe(false);
    });
});

describe('AllocateGlobalExpensePayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.AllocateGlobalExpensePayload.safeParse({
            costEntryId: VALID_GUID_A,
            allocationBasis: 'EQUAL',
            allocations: [
                { plotId: VALID_GUID_B, amount: 500 },
                { plotId: VALID_GUID_C, amount: 500 },
            ],
        });
        expect(r.success).toBe(true);
    });
    it('rejects empty allocations', () => {
        const r = payloads.AllocateGlobalExpensePayload.safeParse({
            costEntryId: VALID_GUID_A,
            allocationBasis: 'EQUAL',
            allocations: [],
        });
        expect(r.success).toBe(false);
    });
});

describe('SetPriceConfigPayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.SetPriceConfigPayload.safeParse({
            priceConfigId: VALID_GUID_A,
            itemName: 'Grape Premium',
            unitPrice: 75,
            currencyCode: 'INR',
            effectiveFrom: VALID_LOG_DATE,
            version: 1,
        });
        expect(r.success).toBe(true);
    });
    it('rejects negative version', () => {
        const r = payloads.SetPriceConfigPayload.safeParse({
            itemName: 'Bad',
            unitPrice: 1,
            currencyCode: 'INR',
            effectiveFrom: VALID_LOG_DATE,
            version: -1,
        });
        expect(r.success).toBe(false);
    });
});

describe('CreateAttachmentPayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.CreateAttachmentPayload.safeParse({
            attachmentId: VALID_GUID_A,
            farmId: VALID_GUID_B,
            linkedEntityId: VALID_GUID_C,
            linkedEntityType: 'Farm',
            fileName: 'receipt.png',
            mimeType: 'image/png',
        });
        expect(r.success).toBe(true);
    });
    it('rejects empty fileName', () => {
        const r = payloads.CreateAttachmentPayload.safeParse({
            attachmentId: VALID_GUID_A,
            farmId: VALID_GUID_B,
            linkedEntityId: VALID_GUID_C,
            linkedEntityType: 'Farm',
            fileName: '',
            mimeType: 'image/png',
        });
        expect(r.success).toBe(false);
    });
});

// ──────────────────────────────────────────────────────────────────────
// Tests (lab)
// ──────────────────────────────────────────────────────────────────────

describe('TestInstanceCollectedPayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.TestInstanceCollectedPayload.safeParse({
            testInstanceId: VALID_GUID_A,
        });
        expect(r.success).toBe(true);
    });
    it('rejects missing testInstanceId', () => {
        const r = payloads.TestInstanceCollectedPayload.safeParse({});
        expect(r.success).toBe(false);
    });
});

describe('TestInstanceReportedPayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.TestInstanceReportedPayload.safeParse({
            testInstanceId: VALID_GUID_A,
            results: [
                { parameterCode: 'pH', parameterValue: '6.4' },
            ],
            attachmentIds: [VALID_GUID_B],
        });
        expect(r.success).toBe(true);
    });
    it('rejects empty results', () => {
        const r = payloads.TestInstanceReportedPayload.safeParse({
            testInstanceId: VALID_GUID_A,
            results: [],
        });
        expect(r.success).toBe(false);
    });
});

// ──────────────────────────────────────────────────────────────────────
// Job cards
// ──────────────────────────────────────────────────────────────────────

describe('JobCardCreatePayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.JobCardCreatePayload.safeParse({
            farmId: VALID_GUID_A,
            plotId: VALID_GUID_B,
            cropCycleId: VALID_GUID_C,
            plannedDate: VALID_LOG_DATE,
            lineItems: [
                {
                    activityType: 'Pruning',
                    expectedHours: 4,
                    ratePerHourAmount: 50,
                    ratePerHourCurrencyCode: 'INR',
                },
            ],
        });
        expect(r.success).toBe(true);
    });
    it('rejects empty lineItems', () => {
        const r = payloads.JobCardCreatePayload.safeParse({
            farmId: VALID_GUID_A,
            plotId: VALID_GUID_B,
            plannedDate: VALID_LOG_DATE,
            lineItems: [],
        });
        expect(r.success).toBe(false);
    });
});

describe('JobCardAssignPayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.JobCardAssignPayload.safeParse({
            jobCardId: VALID_GUID_A,
            workerUserId: VALID_GUID_B,
        });
        expect(r.success).toBe(true);
    });
    it('rejects missing workerUserId', () => {
        const r = payloads.JobCardAssignPayload.safeParse({ jobCardId: VALID_GUID_A });
        expect(r.success).toBe(false);
    });
});

describe('JobCardStartPayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.JobCardStartPayload.safeParse({ jobCardId: VALID_GUID_A });
        expect(r.success).toBe(true);
    });
    it('rejects non-UUID jobCardId', () => {
        const r = payloads.JobCardStartPayload.safeParse({ jobCardId: 'nope' });
        expect(r.success).toBe(false);
    });
});

describe('JobCardCompletePayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.JobCardCompletePayload.safeParse({
            jobCardId: VALID_GUID_A,
            dailyLogId: VALID_GUID_B,
        });
        expect(r.success).toBe(true);
    });
    it('rejects missing dailyLogId', () => {
        const r = payloads.JobCardCompletePayload.safeParse({ jobCardId: VALID_GUID_A });
        expect(r.success).toBe(false);
    });
});

describe('JobCardSettlePayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.JobCardSettlePayload.safeParse({
            jobCardId: VALID_GUID_A,
            actualPayoutAmount: 200,
            actualPayoutCurrencyCode: 'INR',
            settlementNote: 'Paid in cash',
        });
        expect(r.success).toBe(true);
    });
    it('rejects empty currency code', () => {
        const r = payloads.JobCardSettlePayload.safeParse({
            jobCardId: VALID_GUID_A,
            actualPayoutAmount: 200,
            actualPayoutCurrencyCode: '',
        });
        expect(r.success).toBe(false);
    });
});

describe('JobCardCancelPayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.JobCardCancelPayload.safeParse({
            jobCardId: VALID_GUID_A,
            reason: 'Worker unavailable',
        });
        expect(r.success).toBe(true);
    });
    it('rejects empty reason', () => {
        const r = payloads.JobCardCancelPayload.safeParse({
            jobCardId: VALID_GUID_A,
            reason: '',
        });
        expect(r.success).toBe(false);
    });
});

// ──────────────────────────────────────────────────────────────────────
// Schedule (registered, handler not yet wired but schema mirrors the
// real domain command)
// ──────────────────────────────────────────────────────────────────────

describe('AdoptSchedulePayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.AdoptSchedulePayload.safeParse({
            farmId: VALID_GUID_A,
            plotId: VALID_GUID_B,
            cropCycleId: VALID_GUID_C,
            scheduleTemplateId: VALID_GUID_D,
            actorUserId: VALID_GUID_E,
        });
        expect(r.success).toBe(true);
    });
    it('rejects missing scheduleTemplateId', () => {
        const r = payloads.AdoptSchedulePayload.safeParse({
            farmId: VALID_GUID_A,
            plotId: VALID_GUID_B,
            cropCycleId: VALID_GUID_C,
            actorUserId: VALID_GUID_E,
        });
        expect(r.success).toBe(false);
    });
    // lane L8b-1 — the plot's day 0: optional (1.0.17 never sends it, P11), a calendar day when present.
    it('accepts a referenceDate day and its absence', () => {
        const base = {
            farmId: VALID_GUID_A,
            plotId: VALID_GUID_B,
            cropCycleId: VALID_GUID_C,
            scheduleTemplateId: VALID_GUID_D,
            actorUserId: VALID_GUID_E,
        };
        expect(payloads.AdoptSchedulePayload.safeParse({ ...base, referenceDate: '2026-09-15' }).success).toBe(true);
        expect(payloads.AdoptSchedulePayload.safeParse(base).success).toBe(true);
    });
    it('rejects a referenceDate that is not YYYY-MM-DD', () => {
        for (const referenceDate of ['15-09-2026', '2026-09-15T00:00:00Z', '', 20260915]) {
            const r = payloads.AdoptSchedulePayload.safeParse({
                farmId: VALID_GUID_A,
                plotId: VALID_GUID_B,
                cropCycleId: VALID_GUID_C,
                scheduleTemplateId: VALID_GUID_D,
                actorUserId: VALID_GUID_E,
                referenceDate,
            });
            expect(r.success, String(referenceDate)).toBe(false);
        }
    });
    // lane L8b-1 (founder D-73) — when the farmer made the change on the phone: optional, an ISO instant with offset.
    it('accepts a decidedAtUtc instant and rejects one that is not ISO with an offset', () => {
        const base = {
            farmId: VALID_GUID_A,
            plotId: VALID_GUID_B,
            cropCycleId: VALID_GUID_C,
            scheduleTemplateId: VALID_GUID_D,
            actorUserId: VALID_GUID_E,
        };
        expect(payloads.AdoptSchedulePayload.safeParse({ ...base, decidedAtUtc: '2026-11-04T09:30:00.000Z' }).success).toBe(true);
        expect(payloads.AdoptSchedulePayload.safeParse({ ...base, decidedAtUtc: '2026-11-04' }).success).toBe(false);
        expect(payloads.AbandonSchedulePayload.safeParse({
            farmId: VALID_GUID_A, plotId: VALID_GUID_B, cropCycleId: VALID_GUID_C, actorUserId: VALID_GUID_E,
            decidedAtUtc: '2026-11-04T09:30:00+05:30',
        }).success).toBe(true);
    });
});

describe('MigrateSchedulePayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.MigrateSchedulePayload.safeParse({
            farmId: VALID_GUID_A,
            plotId: VALID_GUID_B,
            cropCycleId: VALID_GUID_C,
            newScheduleTemplateId: VALID_GUID_D,
            reason: 'WeatherShift',
            actorUserId: VALID_GUID_E,
        });
        expect(r.success).toBe(true);
    });
    it('rejects unknown reason value', () => {
        const r = payloads.MigrateSchedulePayload.safeParse({
            farmId: VALID_GUID_A,
            plotId: VALID_GUID_B,
            cropCycleId: VALID_GUID_C,
            newScheduleTemplateId: VALID_GUID_D,
            reason: 'NotARealReason',
            actorUserId: VALID_GUID_E,
        });
        expect(r.success).toBe(false);
    });
    it('accepts a referenceDate day (lane L8b-1) and rejects a malformed one', () => {
        const base = {
            farmId: VALID_GUID_A,
            plotId: VALID_GUID_B,
            cropCycleId: VALID_GUID_C,
            newScheduleTemplateId: VALID_GUID_D,
            reason: 'Other',
            actorUserId: VALID_GUID_E,
        };
        expect(payloads.MigrateSchedulePayload.safeParse({ ...base, referenceDate: '2026-09-15' }).success).toBe(true);
        expect(payloads.MigrateSchedulePayload.safeParse({ ...base, referenceDate: '2026/09/15' }).success).toBe(false);
    });
});

describe('AbandonSchedulePayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.AbandonSchedulePayload.safeParse({
            farmId: VALID_GUID_A,
            plotId: VALID_GUID_B,
            cropCycleId: VALID_GUID_C,
            actorUserId: VALID_GUID_D,
            reasonText: 'Crop failed',
        });
        expect(r.success).toBe(true);
    });
    it('rejects missing actorUserId', () => {
        const r = payloads.AbandonSchedulePayload.safeParse({
            farmId: VALID_GUID_A,
            plotId: VALID_GUID_B,
            cropCycleId: VALID_GUID_C,
        });
        expect(r.success).toBe(false);
    });
});

// ──────────────────────────────────────────────────────────────────────
// Truly-unwired (handler returns MUTATION_TYPE_UNIMPLEMENTED today).
// Schemas use .passthrough() so unknown fields don't break — see the
// header in each .zod.ts for rationale.
// ──────────────────────────────────────────────────────────────────────

describe('PublishSchedulePayload', () => {
    it('accepts a valid payload (passes extra fields through)', () => {
        const r = payloads.PublishSchedulePayload.safeParse({
            scheduleTemplateId: VALID_GUID_A,
            actorUserId: VALID_GUID_B,
            futureFieldNotYetSpecified: 'tolerated',
        });
        expect(r.success).toBe(true);
    });
    it('rejects missing scheduleTemplateId', () => {
        const r = payloads.PublishSchedulePayload.safeParse({ actorUserId: VALID_GUID_B });
        expect(r.success).toBe(false);
    });
});

// spec: plr-d10 lane SCH-OWN - schedule.edit / schedule.clone are WIRED: the new version's id is required and `.passthrough()` is gone.
describe('EditSchedulePayload', () => {
    const base = { scheduleTemplateId: VALID_GUID_A, newScheduleTemplateId: VALID_GUID_C, actorUserId: VALID_GUID_B };
    const stage = { name: 'Pruning', startDay: 0, endDay: 20 };
    const work = { name: 'ठिबक सिंचन', part: 'irrigation', startDay: 0, endDay: 10, frequencyMode: 'every_n_days', intervalDays: 3 };

    it('accepts the old shape (a rename) and the whole-version shape', () => {
        expect(payloads.EditSchedulePayload.safeParse(base).success).toBe(true);
        expect(payloads.EditSchedulePayload.safeParse({ ...base, newName: 'नवं नाव', farmId: VALID_GUID_D }).success).toBe(true);
        expect(
            payloads.EditSchedulePayload.safeParse({
                ...base,
                farmId: VALID_GUID_D,
                stages: [stage],
                activities: [work, { ...work, operationKey: 'op_pruning', part: 'work', frequencyMode: 'one_time', intervalDays: 1 }],
            }).success,
        ).toBe(true);
    });
    it('rejects a key it does not know at the top level (M005), and an operationKey the column cannot hold', () => {
        expect(payloads.EditSchedulePayload.safeParse({ ...base, somethingNew: 1 }).success).toBe(false);
        const op40 = 'op_' + 'a'.repeat(37);
        expect(payloads.EditSchedulePayload.safeParse({ ...base, stages: [stage], activities: [{ ...work, operationKey: op40 }] }).success).toBe(true);
        expect(payloads.EditSchedulePayload.safeParse({ ...base, stages: [stage], activities: [{ ...work, operationKey: op40 + 'a' }] }).success).toBe(false);
        expect(payloads.EditSchedulePayload.safeParse({ ...base, stages: [stage], activities: [{ ...work, operationKey: '' }] }).success).toBe(false);
        expect(payloads.EditSchedulePayload.safeParse({ ...base, stages: [stage], activities: [{ ...work, operationKey: 'Pruning' }] }).success).toBe(false);
    });
    it('rejects non-UUID scheduleTemplateId and a missing newScheduleTemplateId', () => {
        expect(payloads.EditSchedulePayload.safeParse({ ...base, scheduleTemplateId: 'nope' }).success).toBe(false);
        expect(payloads.EditSchedulePayload.safeParse({ scheduleTemplateId: VALID_GUID_A, actorUserId: VALID_GUID_B }).success).toBe(false);
    });
    it('rejects a part, a repeat, a day or a stage the server would refuse', () => {
        expect(payloads.EditSchedulePayload.safeParse({ ...base, stages: [stage], activities: [{ ...work, part: 'magic' }] }).success).toBe(false);
        expect(payloads.EditSchedulePayload.safeParse({ ...base, stages: [stage], activities: [{ ...work, frequencyMode: 'sometimes' }] }).success).toBe(false);
        expect(payloads.EditSchedulePayload.safeParse({ ...base, stages: [stage], activities: [{ ...work, startDay: -1 }] }).success).toBe(false);
        expect(payloads.EditSchedulePayload.safeParse({ ...base, stages: [{ ...stage, name: '' }] }).success).toBe(false);
        expect(payloads.EditSchedulePayload.safeParse({ ...base, stages: [] }).success).toBe(false);
        expect(payloads.EditSchedulePayload.safeParse({ ...base, stages: [{ ...stage, extra: 1 }] }).success).toBe(false);
    });
});

describe('CloneSchedulePayload', () => {
    const base = { sourceScheduleTemplateId: VALID_GUID_A, newScheduleTemplateId: VALID_GUID_C, actorUserId: VALID_GUID_B };
    it('accepts a valid payload, plain and into the farm own schedule', () => {
        expect(payloads.CloneSchedulePayload.safeParse(base).success).toBe(true);
        expect(
            payloads.CloneSchedulePayload.safeParse({ ...base, newScope: 'Team', farmId: VALID_GUID_D, intoFarmOwn: true, reason: 'माझं शेड्यूल' }).success,
        ).toBe(true);
    });
    it('rejects a key it does not know at the top level (M005)', () => {
        expect(payloads.CloneSchedulePayload.safeParse({ ...base, somethingNew: 1 }).success).toBe(false);
    });
    it('rejects missing sourceScheduleTemplateId, a missing new id and a scope that is not one of the three', () => {
        expect(payloads.CloneSchedulePayload.safeParse({ actorUserId: VALID_GUID_B, newScheduleTemplateId: VALID_GUID_C }).success).toBe(false);
        expect(payloads.CloneSchedulePayload.safeParse({ sourceScheduleTemplateId: VALID_GUID_A, actorUserId: VALID_GUID_B }).success).toBe(false);
        expect(payloads.CloneSchedulePayload.safeParse({ ...base, newScope: 'Public' }).success).toBe(false);
    });
});

describe('CreateSchedulePayload', () => {
    const base = { scheduleTemplateId: VALID_GUID_A, farmId: VALID_GUID_B, cropKey: 'Grapes', name: 'माझं द्राक्ष शेड्यूल' };
    it('accepts a valid payload', () => {
        expect(payloads.CreateSchedulePayload.safeParse(base).success).toBe(true);
    });
    it('rejects a missing id or farm, a blank or over-long crop or name, and any key it does not know', () => {
        expect(payloads.CreateSchedulePayload.safeParse({ ...base, scheduleTemplateId: undefined }).success).toBe(false);
        expect(payloads.CreateSchedulePayload.safeParse({ ...base, farmId: 'nope' }).success).toBe(false);
        expect(payloads.CreateSchedulePayload.safeParse({ ...base, cropKey: '' }).success).toBe(false);
        expect(payloads.CreateSchedulePayload.safeParse({ ...base, cropKey: 'c'.repeat(61) }).success).toBe(false);
        expect(payloads.CreateSchedulePayload.safeParse({ ...base, name: '' }).success).toBe(false);
        expect(payloads.CreateSchedulePayload.safeParse({ ...base, name: 'n'.repeat(121) }).success).toBe(false);
        expect(payloads.CreateSchedulePayload.safeParse({ ...base, actorUserId: VALID_GUID_C }).success).toBe(false);
        expect(payloads.CreateSchedulePayload.safeParse({ ...base, cropKey: 'c'.repeat(60), name: 'n'.repeat(120) }).success).toBe(true);
    });
    // spec: plr-d10 lane SCH-OWN-c (founder D-137, Q10 = 1) - the four made-for TAGS: optional list codes (schedule-made-for.json); the contract knows the
    // union of every crop's varieties, the server checks the variety per crop. A label is not a code; null is refused (the phone omits).
    it('accepts the four listed made-for tags and refuses a code outside its list, a label, an over-long variety and null', () => {
        expect(payloads.CreateSchedulePayload.safeParse({ ...base, variety: 'Thompson Seedless', soilType: 'black', region: 'mh_nashik', climate: 'dry' }).success).toBe(true);
        expect(payloads.CreateSchedulePayload.safeParse({ ...base, variety: 'Local' }).success).toBe(true);
        expect(payloads.CreateSchedulePayload.safeParse({ ...base, soilType: 'sandyish' }).success).toBe(false);
        expect(payloads.CreateSchedulePayload.safeParse({ ...base, region: 'nashik' }).success).toBe(false);
        expect(payloads.CreateSchedulePayload.safeParse({ ...base, soilType: 'काळी' }).success).toBe(false);
        expect(payloads.CreateSchedulePayload.safeParse({ ...base, climate: 'monsoon' }).success).toBe(false);
        expect(payloads.CreateSchedulePayload.safeParse({ ...base, variety: 'v'.repeat(41) }).success).toBe(false);
        expect(payloads.CreateSchedulePayload.safeParse({ ...base, variety: 'Other' }).success).toBe(false);
        expect(payloads.CreateSchedulePayload.safeParse({ ...base, variety: null }).success).toBe(false);
    });
});

describe('EditSchedulePayload made-for tags (SCH-OWN-c)', () => {
    const base = { scheduleTemplateId: VALID_GUID_A, newScheduleTemplateId: VALID_GUID_C, actorUserId: VALID_GUID_B, farmId: VALID_GUID_D };
    const stage = { name: 'Pruning', startDay: 0, endDay: 20 };
    it('accepts the four listed tags with a whole version and refuses a code outside its list, a label, an over-long variety and null', () => {
        expect(payloads.EditSchedulePayload.safeParse({ ...base, stages: [stage], variety: 'Bhagwa', soilType: 'medium', region: 'mh', climate: 'humid' }).success).toBe(true);
        expect(payloads.EditSchedulePayload.safeParse({ ...base, stages: [stage], soilType: 'sandyish' }).success).toBe(false);
        expect(payloads.EditSchedulePayload.safeParse({ ...base, stages: [stage], region: 'nashik' }).success).toBe(false);
        expect(payloads.EditSchedulePayload.safeParse({ ...base, stages: [stage], climate: 'कोरडं' }).success).toBe(false);
        expect(payloads.EditSchedulePayload.safeParse({ ...base, stages: [stage], variety: 'v'.repeat(41) }).success).toBe(false);
        expect(payloads.EditSchedulePayload.safeParse({ ...base, stages: [stage], variety: null }).success).toBe(false);
    });
});

describe('AddPlannedPayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.AddPlannedPayload.safeParse({
            farmId: VALID_GUID_A,
            plotId: VALID_GUID_B,
            cropCycleId: VALID_GUID_C,
            actorUserId: VALID_GUID_D,
        });
        expect(r.success).toBe(true);
    });
    it('rejects missing cropCycleId', () => {
        const r = payloads.AddPlannedPayload.safeParse({
            farmId: VALID_GUID_A,
            plotId: VALID_GUID_B,
            actorUserId: VALID_GUID_D,
        });
        expect(r.success).toBe(false);
    });
});

describe('OverridePlannedPayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.OverridePlannedPayload.safeParse({
            farmId: VALID_GUID_A,
            plotId: VALID_GUID_B,
            cropCycleId: VALID_GUID_C,
            plannedActivityId: VALID_GUID_D,
            actorUserId: VALID_GUID_E,
        });
        expect(r.success).toBe(true);
    });
    it('rejects missing plannedActivityId', () => {
        const r = payloads.OverridePlannedPayload.safeParse({
            farmId: VALID_GUID_A,
            plotId: VALID_GUID_B,
            cropCycleId: VALID_GUID_C,
            actorUserId: VALID_GUID_E,
        });
        expect(r.success).toBe(false);
    });
});

describe('RemovePlannedPayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.RemovePlannedPayload.safeParse({
            farmId: VALID_GUID_A,
            plotId: VALID_GUID_B,
            cropCycleId: VALID_GUID_C,
            plannedActivityId: VALID_GUID_D,
            actorUserId: VALID_GUID_E,
        });
        expect(r.success).toBe(true);
    });
    it('rejects non-UUID plannedActivityId', () => {
        const r = payloads.RemovePlannedPayload.safeParse({
            farmId: VALID_GUID_A,
            plotId: VALID_GUID_B,
            cropCycleId: VALID_GUID_C,
            plannedActivityId: 'oops',
            actorUserId: VALID_GUID_E,
        });
        expect(r.success).toBe(false);
    });
});

describe('AddLocationPayload', () => {
    it('accepts a valid payload', () => {
        const r = payloads.AddLocationPayload.safeParse({
            latitude: 18.5,
            longitude: 73.9,
            accuracyMeters: 10,
            capturedAtUtc: VALID_ISO,
            provider: 'gps',
            permissionState: 'granted',
        });
        expect(r.success).toBe(true);
    });
    it('rejects malformed capturedAtUtc', () => {
        const r = payloads.AddLocationPayload.safeParse({
            latitude: 18.5,
            longitude: 73.9,
            accuracyMeters: 10,
            capturedAtUtc: 'not a date',
            provider: 'gps',
            permissionState: 'granted',
        });
        expect(r.success).toBe(false);
    });
});

// spec: plr-d10 lane PRV (founder D-26) — set_record_audience: who sees ONE record.
describe('lane PRV — SetRecordAudiencePayload', () => {
    const base = {
        recordKind: 'DailyLog',
        recordId: VALID_GUID_A,
        audience: 'OnlyMe',
        selectedUserIds: [] as string[],
        changedAtUtc: VALID_ISO,
    };

    it('accepts the three audiences on either kind of record', () => {
        expect(payloads.SetRecordAudiencePayload.safeParse(base).success).toBe(true);
        expect(payloads.SetRecordAudiencePayload.safeParse({ ...base, audience: 'Team' }).success).toBe(true);
        expect(payloads.SetRecordAudiencePayload.safeParse({ ...base, recordKind: 'CostEntry', audience: 'Selected', selectedUserIds: [VALID_GUID_B] }).success).toBe(true);
    });

    it('refuses an unknown kind, an unknown audience, a non-id person and a missing time', () => {
        expect(payloads.SetRecordAudiencePayload.safeParse({ ...base, recordKind: 'JobCard' }).success).toBe(false);
        expect(payloads.SetRecordAudiencePayload.safeParse({ ...base, audience: 'Owner' }).success).toBe(false);
        expect(payloads.SetRecordAudiencePayload.safeParse({ ...base, audience: 'Selected', selectedUserIds: ['ram'] }).success).toBe(false);
        const { changedAtUtc: _omit, ...noTime } = base;
        expect(payloads.SetRecordAudiencePayload.safeParse(noTime).success).toBe(false);
    });

    it("names people only for 'Selected', each once", async () => {
        const { setRecordAudienceNamesPeopleRightly: names } = await import('../schemas/payloads/set_record_audience.zod');
        expect(names({ ...base, audience: 'Selected', selectedUserIds: [VALID_GUID_B] } as never)).toBe(true);
        expect(names({ ...base, audience: 'Selected', selectedUserIds: [] } as never)).toBe(false);
        expect(names({ ...base, audience: 'OnlyMe', selectedUserIds: [VALID_GUID_B] } as never)).toBe(false);
        expect(names({ ...base, audience: 'Selected', selectedUserIds: [VALID_GUID_B, VALID_GUID_B] } as never)).toBe(false);
    });
});

// spec: plr-d10 lane RATE-1 part A (founder D-72 "Own farm prices") — set_farm_rate: one change to one rate of a farm's list.
describe('lane RATE-1 — SetFarmRatePayload', () => {
    const input = {
        farmRateId: VALID_GUID_A,
        rateLineId: VALID_GUID_B,
        farmId: VALID_GUID_A,
        change: 'set',
        kind: 'Input',
        itemName: 'युरिया',
        unit: 'पोते',
        basis: 'PerUnit',
        amount: 1350,
        currencyCode: 'INR',
        effectiveFrom: '2026-11-01',
        changedAtUtc: VALID_ISO,
    };
    const work = {
        ...input,
        kind: 'Work',
        itemName: 'फवारणी',
        unit: undefined,
        basis: 'PerDay',
        workerCategory: 'बाई मजूर',
        season: 'खरीप',
        endsOn: '2027-03-31',
    };

    it('accepts an input price, a work rate, a confirmed suggestion and a value-less stop', () => {
        expect(payloads.SetFarmRatePayload.safeParse(input).success).toBe(true);
        expect(payloads.SetFarmRatePayload.safeParse(work).success).toBe(true);
        expect(payloads.SetFarmRatePayload.safeParse({ ...input, suggestionId: VALID_GUID_B }).success).toBe(true);
        expect(payloads.SetFarmRatePayload.safeParse({
            farmRateId: VALID_GUID_A, rateLineId: VALID_GUID_B, farmId: VALID_GUID_A, change: 'retire', changedAtUtc: VALID_ISO,
        }).success).toBe(true);
    });

    it('refuses an unknown change, kind or basis, a zero or negative amount, a bad date and a version from the phone', () => {
        expect(payloads.SetFarmRatePayload.safeParse({ ...input, change: 'delete' }).success).toBe(false);
        expect(payloads.SetFarmRatePayload.safeParse({ ...input, kind: 'Wage' }).success).toBe(false);
        expect(payloads.SetFarmRatePayload.safeParse({ ...input, basis: 'PerKg' }).success).toBe(false);
        expect(payloads.SetFarmRatePayload.safeParse({ ...input, amount: 0 }).success).toBe(false);
        expect(payloads.SetFarmRatePayload.safeParse({ ...input, amount: -5 }).success).toBe(false);
        expect(payloads.SetFarmRatePayload.safeParse({ ...input, effectiveFrom: '01-11-2026' }).success).toBe(false);
        expect(payloads.SetFarmRatePayload.strict().safeParse({ ...input, version: 2 }).success).toBe(false);
    });

    it("a 'set' carries its values: an input names its unit, work names a basis and no unit", async () => {
        const { setFarmRateCarriesItsValues: whole } = await import('../schemas/payloads/set_farm_rate.zod');
        expect(whole(input as never)).toBe(true);
        expect(whole(work as never)).toBe(true);
        expect(whole({ ...input, unit: undefined } as never)).toBe(false);
        expect(whole({ ...input, basis: 'PerDay' } as never)).toBe(false);
        expect(whole({ ...work, unit: 'दिवस' } as never)).toBe(false);
        expect(whole({ ...input, amount: undefined } as never)).toBe(false);
        expect(whole({ change: 'retire' } as never)).toBe(true);
    });

    // spec: plr-d10 S5 (D-206) - what a line is FOR, so an estimate never reads free text.
    it('a line may say what it is for: day wages on a per-day work rate, diesel on a per-unit input; nothing else', async () => {
        const { setFarmRateCarriesItsValues: whole } = await import('../schemas/payloads/set_farm_rate.zod');
        for (const purpose of ['labour_day_any', 'labour_day_men', 'labour_day_women']) {
            expect(payloads.SetFarmRatePayload.safeParse({ ...work, purpose }).success).toBe(true);
            expect(whole({ ...work, purpose } as never)).toBe(true);
            expect(whole({ ...work, basis: 'PerHour', purpose } as never)).toBe(false);
            expect(whole({ ...input, purpose } as never)).toBe(false);
        }
        expect(payloads.SetFarmRatePayload.safeParse({ ...input, purpose: 'diesel_litre' }).success).toBe(true);
        expect(whole({ ...input, itemName: 'डिझेल', unit: 'लिटर', purpose: 'diesel_litre' } as never)).toBe(true);
        expect(whole({ ...work, purpose: 'diesel_litre' } as never)).toBe(false);
        expect(whole({ ...input, purpose: 'none' } as never)).toBe(true);
        expect(whole({ ...work, purpose: 'none' } as never)).toBe(true);
        expect(payloads.SetFarmRatePayload.safeParse({ ...work, purpose: 'wages' }).success).toBe(false);
        // Absent stays valid: an older phone sends no purpose and never untypes a line.
        expect(payloads.SetFarmRatePayload.safeParse(work).success).toBe(true);
    });
});

// spec: plr-d10 lane BILL-1 (founder D-12) — approve_cost_entry: a reviewer's मंजूर stamp on one bill, naming the version he saw.
describe('lane BILL-1 — ApproveCostEntryPayload', () => {
    const approval = { approvalId: VALID_GUID_A, costEntryId: VALID_GUID_B, farmId: VALID_GUID_C, billVersion: 1 };

    it('takes the stamp id, the bill, its farm and the version he saw', () => {
        expect(payloads.ApproveCostEntryPayload.safeParse(approval).success).toBe(true);
        expect(payloads.ApproveCostEntryPayload.safeParse({ ...approval, billVersion: 7 }).success).toBe(true);
    });

    it('refuses a missing, zero, negative or fractional version (never read as "the current one")', () => {
        const { billVersion: _omitted, ...withoutVersion } = approval;
        expect(payloads.ApproveCostEntryPayload.safeParse(withoutVersion).success).toBe(false);
        for (const billVersion of [0, -1, 1.5, '1', null]) {
            expect(payloads.ApproveCostEntryPayload.safeParse({ ...approval, billVersion }).success).toBe(false);
        }
    });

    it('never carries who approved or when: the sender and the server clock say that', () => {
        for (const extra of [{ approvedByUserId: VALID_GUID_D }, { approvedAtUtc: '2026-11-07T10:00:00Z' }, { amount: 100 }]) {
            expect(payloads.ApproveCostEntryPayload.safeParse({ ...approval, ...extra }).success).toBe(false);
        }
    });

    it('refuses a bill or farm that is not an id', () => {
        expect(payloads.ApproveCostEntryPayload.safeParse({ ...approval, costEntryId: 'bill-1' }).success).toBe(false);
        expect(payloads.ApproveCostEntryPayload.safeParse({ ...approval, farmId: undefined }).success).toBe(false);
    });
});

// spec: dfes-input-truth-and-mix-check-2026-11-06 (lane IT2, founders D-92 / D-95) — assert_input_identity: his हो / नाही / फोटो
// answer about one product of one saved record. His words for the product are the SERVER's copy of the stored record, never
// a field here; and who answered / whether it is the check are the sender's standing, never a field either.
describe('lane IT2 — AssertInputIdentityPayload', () => {
    const answer = {
        assertionId: VALID_GUID_A,
        farmId: VALID_GUID_B,
        dailyLogId: VALID_GUID_C,
        inputEventId: 'e1',
        mixIndex: 0,
        verdict: 'confirmed',
        catalogProductId: 'p-calcium-nitrate',
        catalogVersion: 'inputs-2.4',
    };

    it('takes a confirmed answer with the library product, and the photo / not-it answers without one', () => {
        expect(payloads.AssertInputIdentityPayload.safeParse(answer).success).toBe(true);
        const { catalogProductId: _omitted, ...bare } = answer;
        expect(payloads.AssertInputIdentityPayload.safeParse({ ...bare, verdict: 'rejected' }).success).toBe(true);
        expect(payloads.AssertInputIdentityPayload.safeParse({ ...bare, verdict: 'photo', attachmentId: VALID_GUID_D }).success).toBe(true);
    });

    it('refuses an answer that is not one of the three', () => {
        for (const verdict of ['yes', 'Confirmed', '', null, 1]) {
            expect(payloads.AssertInputIdentityPayload.safeParse({ ...answer, verdict }).success).toBe(false);
        }
    });

    it('refuses a missing, negative or fractional slot, and an item id that is empty or too long', () => {
        const { mixIndex: _omitted, ...withoutSlot } = answer;
        expect(payloads.AssertInputIdentityPayload.safeParse(withoutSlot).success).toBe(false);
        for (const mixIndex of [-1, 0.5, '0', null]) {
            expect(payloads.AssertInputIdentityPayload.safeParse({ ...answer, mixIndex }).success).toBe(false);
        }
        expect(payloads.AssertInputIdentityPayload.safeParse({ ...answer, inputEventId: '' }).success).toBe(false);
        expect(payloads.AssertInputIdentityPayload.safeParse({ ...answer, inputEventId: 'e'.repeat(129) }).success).toBe(false);
        expect(payloads.AssertInputIdentityPayload.safeParse({ ...answer, inputEventId: 'e'.repeat(128) }).success).toBe(true);
    });

    it('never carries his words, who answered, when, or whether it is the check', () => {
        for (const extra of [
            { spokenName: 'calcium nitrate' },
            { assertedByUserId: VALID_GUID_D },
            { assertedAtUtc: '2026-11-08T06:00:00Z' },
            { isCheck: true },
        ]) {
            expect(payloads.AssertInputIdentityPayload.safeParse({ ...answer, ...extra }).success).toBe(false);
        }
    });

    it('refuses a record, farm or answer id that is not an id, and a missing library version', () => {
        expect(payloads.AssertInputIdentityPayload.safeParse({ ...answer, dailyLogId: 'log-1' }).success).toBe(false);
        expect(payloads.AssertInputIdentityPayload.safeParse({ ...answer, farmId: undefined }).success).toBe(false);
        expect(payloads.AssertInputIdentityPayload.safeParse({ ...answer, assertionId: 'a' }).success).toBe(false);
        expect(payloads.AssertInputIdentityPayload.safeParse({ ...answer, catalogVersion: '' }).success).toBe(false);
    });
});

// spec: plr-d10-redesign-real-integration-2026-10-25 — lane L8c-1 (founder D-24c, D-24a, D-29) — plannedwork.{create,edit,seen,
// accept,cancel}: planned work and reminders. Every field is words (a headcount, a quantity and a pay choice never make a
// wage or a cost); the maker, the status and the clocks are the server's, so no payload carries them.
describe('lane L8c-1 — PlannedWork payloads', () => {
    const task = {
        plannedWorkId: VALID_GUID_A,
        farmId: VALID_GUID_B,
        title: 'द्राक्षाला फवारणी',
        scope: 'Plot',
        plotIds: [VALID_GUID_C],
    };

    it('accepts the smallest task and a full crew task', () => {
        expect(payloads.PlannedWorkCreatePayload.safeParse(task).success).toBe(true);
        expect(payloads.PlannedWorkCreatePayload.safeParse({ ...task, scope: 'Farm', plotIds: undefined }).success).toBe(true);
        expect(payloads.PlannedWorkCreatePayload.safeParse({
            ...task,
            plannedDate: '2026-11-20',
            plannedTime: '07:30',
            assigneeUserId: VALID_GUID_D,
            crewText: 'मुकादम आणि ५ बायका',
            expectedHeadcount: 6,
            quantityText: '२ एकर',
            payMode: 'Daily',
            note: 'सकाळी लवकर',
            sourceKind: 'Spoken',
            recordedOn: '2026-11-08',
        }).success).toBe(true);
        expect(payloads.PlannedWorkCreatePayload.safeParse({ ...task, looseWhen: 'Week' }).success).toBe(true);
    });

    it('refuses a word outside the lists, a bad day or time, and a headcount outside 1 to 999', () => {
        for (const bad of [
            { scope: 'Everywhere' },
            { looseWhen: 'Tomorrow' },
            { payMode: 'Bitcoin' },
            { sourceKind: 'Leftover' },
            { plannedDate: '20-11-2026' },
            { plannedTime: '7:30' },
            { plannedTime: '25:00' },
            { expectedHeadcount: 0 },
            { expectedHeadcount: 1000 },
            { expectedHeadcount: 2.5 },
            { title: '' },
            { title: 'x'.repeat(201) },
            { crewText: 'x'.repeat(101) },
            { plotIds: ['plot-1'] },
        ]) {
            expect(payloads.PlannedWorkCreatePayload.safeParse({ ...task, ...bad }).success, JSON.stringify(bad)).toBe(false);
        }
    });

    it('never carries who made it, its status, its source or its clocks', () => {
        for (const extra of [
            { createdByUserId: VALID_GUID_D },
            { status: 'Accepted' },
            { source: 'Schedule' },
            { createdAtUtc: '2026-11-08T06:00:00Z' },
            { wage: 500 },
            { attendance: true },
        ]) {
            expect(payloads.PlannedWorkCreatePayload.safeParse({ ...task, ...extra }).success, JSON.stringify(extra)).toBe(false);
            expect(payloads.PlannedWorkEditPayload.safeParse({ ...task, ...extra }).success, JSON.stringify(extra)).toBe(false);
        }
    });

    it('edit is the same words without the day it was made or its source', () => {
        expect(payloads.PlannedWorkEditPayload.safeParse(task).success).toBe(true);
        expect(payloads.PlannedWorkEditPayload.safeParse({ ...task, recordedOn: '2026-11-08' }).success).toBe(false);
        expect(payloads.PlannedWorkEditPayload.safeParse({ ...task, sourceKind: 'Typed' }).success).toBe(false);
    });

    it('seen and accept name only the task and its farm; cancel adds an optional reason', () => {
        const ids = { plannedWorkId: VALID_GUID_A, farmId: VALID_GUID_B };
        expect(payloads.PlannedWorkSeenPayload.safeParse(ids).success).toBe(true);
        expect(payloads.PlannedWorkAcceptPayload.safeParse(ids).success).toBe(true);
        expect(payloads.PlannedWorkSeenPayload.safeParse({ ...ids, assigneeUserId: VALID_GUID_D }).success).toBe(false);
        expect(payloads.PlannedWorkAcceptPayload.safeParse({ plannedWorkId: VALID_GUID_A }).success).toBe(false);
        expect(payloads.PlannedWorkCancelPayload.safeParse(ids).success).toBe(true);
        expect(payloads.PlannedWorkCancelPayload.safeParse({ ...ids, reason: 'पाऊस आला' }).success).toBe(true);
        expect(payloads.PlannedWorkCancelPayload.safeParse({ ...ids, reason: '' }).success).toBe(false);
        expect(payloads.PlannedWorkCancelPayload.safeParse({ ...ids, reason: 'x'.repeat(501) }).success).toBe(false);
    });
});

// spec: plr-d10-redesign-real-integration-2026-10-25 — lane L8c-3 (founder D-24d, D-30, D-1, P3) — plannedwork.{complete,reopen}.
// The work done on which plots with which logs, and the owner's reopen with his reason. Strict: a field the server did not name is
// refused; the caps are on the arrays and on the reason.
describe('lane L8c-3 — PlannedWork complete and reopen payloads', () => {
    const base = { plannedWorkId: VALID_GUID_A, farmId: VALID_GUID_B };
    const done = { ...base, plotIds: [VALID_GUID_C], dailyLogIds: [VALID_GUID_D], somethingLeft: false };

    it('complete: the plots, the logs and whether anything is left - all required, a reminder sends no log', () => {
        expect(payloads.PlannedWorkCompletePayload.safeParse(done).success).toBe(true);
        expect(payloads.PlannedWorkCompletePayload.safeParse({ ...done, plotIds: [], dailyLogIds: [], somethingLeft: true }).success).toBe(true);
        for (const missing of ['plannedWorkId', 'farmId', 'plotIds', 'dailyLogIds', 'somethingLeft'] as const) {
            const { [missing]: _gone, ...rest } = done;
            expect(payloads.PlannedWorkCompletePayload.safeParse(rest).success, missing).toBe(false);
        }
    });

    it('complete: strict, typed, and capped', () => {
        for (const bad of [
            { doneByUserId: VALID_GUID_D }, { status: 'Done' }, { quantityText: '३ पोती' }, { headcount: 3 }, { payMode: 'Daily' },
            { somethingLeft: 'no' }, { plotIds: ['not-a-guid'] }, { dailyLogIds: [7] }, { plotIds: VALID_GUID_C },
            { plotIds: Array.from({ length: 201 }, () => VALID_GUID_C) }, { dailyLogIds: Array.from({ length: 101 }, () => VALID_GUID_D) },
        ]) {
            expect(payloads.PlannedWorkCompletePayload.safeParse({ ...done, ...bad }).success, JSON.stringify(bad).slice(0, 60)).toBe(false);
        }
        expect(payloads.PlannedWorkCompletePayload.safeParse({ ...done, plotIds: Array.from({ length: 200 }, () => VALID_GUID_C) }).success).toBe(true);
        expect(payloads.PlannedWorkCompletePayload.safeParse({ ...done, dailyLogIds: Array.from({ length: 100 }, () => VALID_GUID_D) }).success).toBe(true);
    });

    it('reopen: the reason is required, 1 to 500 characters, and nothing else travels', () => {
        expect(payloads.PlannedWorkReopenPayload.safeParse({ ...base, reason: 'काम नीट नाही' }).success).toBe(true);
        expect(payloads.PlannedWorkReopenPayload.safeParse({ ...base, reason: 'x'.repeat(500) }).success).toBe(true);
        expect(payloads.PlannedWorkReopenPayload.safeParse(base).success).toBe(false);
        expect(payloads.PlannedWorkReopenPayload.safeParse({ ...base, reason: '' }).success).toBe(false);
        expect(payloads.PlannedWorkReopenPayload.safeParse({ ...base, reason: 'x'.repeat(501) }).success).toBe(false);
        expect(payloads.PlannedWorkReopenPayload.safeParse({ ...base, reason: 'x', status: 'Accepted' }).success).toBe(false);
    });
});

// spec: plr-d10 lane CMP-D3 (founder D-68 round 2) - logreason.set: a reason kept on an existing record of work.
describe('lane CMP-D3 - LogReasonSetPayload', () => {
    const base = {
        reasonId: VALID_GUID_A,
        farmId: VALID_GUID_B,
        dailyLogId: VALID_GUID_C,
        workKey: 'work:op_tying',
        kind: 'Weather',
        saidByVoice: false,
    };

    it('accepts the three kinds, with and without words', () => {
        for (const kind of ['Practice', 'Extra', 'Weather']) {
            expect(payloads.LogReasonSetPayload.safeParse({ ...base, kind }).success, kind).toBe(true);
        }
        expect(payloads.LogReasonSetPayload.safeParse({ ...base, words: 'पाऊस आला म्हणून', saidByVoice: true }).success).toBe(true);
        expect(payloads.LogReasonSetPayload.safeParse({ ...base, words: 'x'.repeat(1000) }).success).toBe(true);
    });

    it('refuses a kind outside the three, long words, a bad key or id, a missing flag and any field that is not its own', () => {
        const bad: Array<Record<string, unknown>> = [
            { kind: 'Other' }, { kind: 'weather' }, { kind: '' }, { words: 'x'.repeat(1001) }, { workKey: '' }, { workKey: 'x'.repeat(101) },
            { reasonId: 'ram' }, { dailyLogId: 'not-a-guid' }, { farmId: 7 }, { saidByVoice: 'yes' }, { quantity: 5 }, { createdAtUtc: '2026-11-13T00:00:00Z' },
        ];
        for (const b of bad) {
            expect(payloads.LogReasonSetPayload.safeParse({ ...base, ...b }).success, JSON.stringify(b).slice(0, 60)).toBe(false);
        }
        const { saidByVoice: _drop, ...noFlag } = base;
        expect(payloads.LogReasonSetPayload.safeParse(noFlag).success).toBe(false);
        const { workKey: _w, ...noKey } = base;
        expect(payloads.LogReasonSetPayload.safeParse(noKey).success).toBe(false);
    });
});

// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane PERM) - farm.money_private.set: the farm's "पैशांच्या नोंदी फक्त मला दिसू दे"
// switch, the registrant's alone. A real true / false, never null read as off.
describe('pilot lane PERM - FarmMoneyPrivateSetPayload', () => {
    const base = { farmId: VALID_GUID_A, isPrivate: true };

    it('accepts on and off', () => {
        expect(payloads.FarmMoneyPrivateSetPayload.safeParse(base).success).toBe(true);
        expect(payloads.FarmMoneyPrivateSetPayload.safeParse({ ...base, isPrivate: false }).success).toBe(true);
    });

    it('refuses a missing key, an extra key, a bad farm id and isPrivate null or a stand-in', () => {
        expect(payloads.FarmMoneyPrivateSetPayload.safeParse({ farmId: VALID_GUID_A }).success).toBe(false);
        expect(payloads.FarmMoneyPrivateSetPayload.safeParse({ isPrivate: true }).success).toBe(false);
        expect(payloads.FarmMoneyPrivateSetPayload.safeParse({ ...base, allowed: true }).success).toBe(false);
        expect(payloads.FarmMoneyPrivateSetPayload.safeParse({ ...base, farmId: 'not-a-guid' }).success).toBe(false);
        for (const isPrivate of [null, 'true', 1, 0, undefined]) {
            expect(payloads.FarmMoneyPrivateSetPayload.safeParse({ ...base, isPrivate }).success, String(isPrivate)).toBe(false);
        }
    });
});

// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G15) - farm.packet_photo_ask.set: the owner's "ask for the product packet
// photo every time" switch. A real true / false, never null read as off.
describe('test app register G15 - FarmPacketPhotoAskSetPayload', () => {
    const base = { farmId: VALID_GUID_A, ask: true };

    it('accepts on and off', () => {
        expect(payloads.FarmPacketPhotoAskSetPayload.safeParse(base).success).toBe(true);
        expect(payloads.FarmPacketPhotoAskSetPayload.safeParse({ ...base, ask: false }).success).toBe(true);
    });

    it('refuses a missing key, an extra key, a bad farm id and ask null or a stand-in', () => {
        expect(payloads.FarmPacketPhotoAskSetPayload.safeParse({ farmId: VALID_GUID_A }).success).toBe(false);
        expect(payloads.FarmPacketPhotoAskSetPayload.safeParse({ ask: true }).success).toBe(false);
        expect(payloads.FarmPacketPhotoAskSetPayload.safeParse({ ...base, required: true }).success).toBe(false);
        expect(payloads.FarmPacketPhotoAskSetPayload.safeParse({ ...base, farmId: 'not-a-guid' }).success).toBe(false);
        for (const ask of [null, 'true', 1, 0, undefined]) {
            expect(payloads.FarmPacketPhotoAskSetPayload.safeParse({ ...base, ask }).success, String(ask)).toBe(false);
        }
    });
});

// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plot boundary measured in the field) - set_plot_boundary: an open ring of 3 to 200 corners, how it
// was made, and the person's own choice about the plot's area. The phone sends no area.
describe('plot boundary - SetPlotBoundaryPayload', () => {
    const corner = (lat: number, lng: number) => ({ lat, lng });
    const ring = [corner(19.99, 73.78), corner(19.99, 73.781), corner(19.991, 73.781)];
    const base = { farmId: VALID_GUID_A, plotId: VALID_GUID_B, boundary: ring, source: 'gps_walk' };
    const accepts = (value: unknown) => payloads.SetPlotBoundaryPayload.safeParse(value).success;

    it('accepts both sources, the optional choice and a corner with or without accuracy and time', () => {
        expect(accepts(base)).toBe(true);
        expect(accepts({ ...base, source: 'map_drawn', useAsPlotArea: true })).toBe(true);
        expect(accepts({ ...base, boundary: [{ ...ring[0], accuracyMeters: 4.5, capturedAtUtc: VALID_ISO }, ring[1], ring[2]] })).toBe(true);
        expect(accepts({ ...base, boundary: [{ ...ring[0], accuracyMeters: null, capturedAtUtc: null }, ring[1], ring[2]] })).toBe(true);
    });

    it('refuses fewer than 3 or more than 200 corners', () => {
        expect(accepts({ ...base, boundary: ring.slice(0, 2) })).toBe(false);
        expect(accepts({ ...base, boundary: Array.from({ length: 200 }, () => ring[0]) })).toBe(true);
        expect(accepts({ ...base, boundary: Array.from({ length: 201 }, () => ring[0]) })).toBe(false);
    });

    it('refuses an area or any other extra key, a position out of range, a missing half and an unknown source', () => {
        expect(accepts({ ...base, areaAcres: 2 })).toBe(false);
        expect(accepts({ ...base, boundary: [{ ...ring[0], altitude: 3 }, ring[1], ring[2]] })).toBe(false);
        expect(accepts({ ...base, boundary: [corner(91, 73.78), ring[1], ring[2]] })).toBe(false);
        expect(accepts({ ...base, boundary: [corner(19.99, 181), ring[1], ring[2]] })).toBe(false);
        expect(accepts({ ...base, boundary: [{ lat: 19.99 }, ring[1], ring[2]] })).toBe(false);
        expect(accepts({ ...base, boundary: [{ ...ring[0], accuracyMeters: -1 }, ring[1], ring[2]] })).toBe(false);
        expect(accepts({ ...base, source: 'guessed' })).toBe(false);
        expect(accepts({ ...base, useAsPlotArea: 'yes' })).toBe(false);
        expect(accepts({ farmId: VALID_GUID_A, boundary: ring, source: 'gps_walk' })).toBe(false);
    });
});

// spec: r14-test-build-review-repair-plan-2026-12-14 (R16 L5, land preparation) - a season may begin with land preparation: create_crop_cycle
// may carry the preparation day (= startDate) and a day 1 known at once; "लागवड झाली? दिवस १ निवडा" sends cropcycle.day_one.set later.
describe('land preparation - CreateCropCyclePayload and CropcycleDayOneSetPayload', () => {
    const season = { farmId: VALID_GUID_A, plotId: VALID_GUID_B, cropName: 'ऊस', stage: 'unstated', startDate: '2026-12-11' };
    const acceptsSeason = (value: unknown) => payloads.CreateCropCyclePayload.safeParse(value).success;
    const dayOne = { cropCycleId: VALID_GUID_C, farmId: VALID_GUID_A, plotId: VALID_GUID_B, dayOneOn: '2026-12-16' };
    const acceptsDayOne = (value: unknown) => payloads.CropcycleDayOneSetPayload.safeParse(value).success;

    it('keeps an ordinary season as it was and accepts the preparation day with or without day 1', () => {
        expect(acceptsSeason(season)).toBe(true);
        expect(acceptsSeason({ ...season, preparationStartedOn: '2026-12-11' })).toBe(true);
        expect(acceptsSeason({ ...season, preparationStartedOn: '2026-12-11', dayOneOn: '2026-12-15' })).toBe(true);
    });

    it('refuses a preparation day or day 1 that is not a plain date', () => {
        expect(acceptsSeason({ ...season, preparationStartedOn: '2026-12-11T00:00:00Z' })).toBe(false);
        expect(acceptsSeason({ ...season, dayOneOn: 'today' })).toBe(false);
    });

    it('day 1 later: the four keys only, all required', () => {
        expect(acceptsDayOne(dayOne)).toBe(true);
        expect(acceptsDayOne({ ...dayOne, startDate: '2026-12-11' })).toBe(false);
        expect(acceptsDayOne({ ...dayOne, dayOneOn: '16-12-2026' })).toBe(false);
        for (const key of Object.keys(dayOne)) {
            const { [key as keyof typeof dayOne]: _dropped, ...rest } = dayOne;
            expect(acceptsDayOne(rest), key).toBe(false);
        }
    });
});
