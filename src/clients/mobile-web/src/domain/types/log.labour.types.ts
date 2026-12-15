/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Domain Log Types — LABOUR.
 *
 * SPLIT OUT OF `log.types.ts`, not newly invented (LABOUR_PHASE2 Phase 3).
 * `log.types.ts` stood at 799 of the 800-line cap `scripts/check-file-sizes.mjs`
 * enforces in CI, so the labour read-back could not add a field to `LabourEvent`
 * without tripping that gate. The block moved is exactly the one this phase
 * extends — labour — and every declaration is re-exported from `log.types.ts`,
 * so no import anywhere in the app changes.
 *
 * Layer: Domain (can only import from other domain types).
 */

import type { BucketIssue, FieldProvenance, NumericFacts } from './log.types';

// =============================================================================
// LABOUR EVENTS
// =============================================================================

/**
 * LABOUR_PHASE2 Phase 3 — one person attributed to a labour engagement, read
 * back from the server's live attribution set (`AttributedOperatorDto`).
 *
 * `displayNameAtAttach` is the SNAPSHOT taken when the person was attached, NOT
 * their current name: a payout approved for "बाळू" must still read "बाळू" after
 * a rename. There is no `fullName` here because the server never snapshots one
 * onto a work row, and no count, wage or money of any kind — see
 * `LabourEvent.attributedOperators` for why that absence is load-bearing.
 */
export interface AttributedOperator {
    fieldOperatorId: string;
    displayNameAtAttach: string;
}

/**
 * spec: R14-TEST-BUILD-REVIEW-REPAIR-PLAN-2026-12-14 (A0 / A1b-phone) - one PART of a labour total he said ("15 जण होती.
 * त्यातल्या 5 जणांनी नाती लावली. 10 जणांनी सरी काढल्या." = the row of 15 with parts 5 and 10). An overlay on the row, never a row
 * of its own and never a headcount (P7): the row's `count` stays what he said, and the parts are never summed into it. `count`
 * only when he said a whole number above 0 (P4); `activity` is the Marathi job title; `sourceText` is HIS words.
 */
export interface LabourPart {
    id?: string;
    count?: number;
    activity?: string;
    sourceText?: string;
}

export interface LabourEvent {
    id: string;
    /** A1b-phone - the parts of this row's total, as the sorting answered them (`labourPartsFrom` keeps them to the contract). */
    parts?: LabourPart[];
    /**
     * wave-3.12, spec Ruling 5 — how sure the farmer was of each number on this row,
     * keyed by the sibling field it qualifies. A DIFFERENT axis from provenance (P8).
     */
    numbers?: NumericFacts;
    linkedActivityId?: string;
    type: 'HIRED' | 'CONTRACT' | 'SELF';
    shiftId?: string;
    maleCount?: number;
    femaleCount?: number;
    count?: number;
    wagePerPerson?: number;
    /** lane MU-3 fix 1 (F10) — a wage WAS stated and is withheld from this person by rule: shown as such, never "not stated". */
    wageWithheld?: true;
    contractUnit?: 'Tree' | 'Acre' | 'Row' | 'Lump Sum';
    contractQuantity?: number;
    operatorId?: string;
    totalCost?: number;
    /** lane MU-3 fix 1 (F10) — a crew total WAS stated and is withheld from this person by rule. */
    totalCostWithheld?: true;
    notes?: string;
    detectedCrop?: string;
    whoWorked?: 'OWNER' | 'OPERATOR' | 'HIRED_LABOUR' | 'UNKNOWN';
    activity?: string;
    targetPlotName?: string;

    // Track B Wave-2 (B2.4) — richer labour capture (all optional, back-compat;
    // legacy fields above retained; NO totalCost auto-derivation from rate×count).
    gender?: 'male' | 'female' | 'mixed' | 'unknown';                                  // §3.2d
    engagementType?: 'hired_daily' | 'contract_piece' | 'self' | 'exchange';          // §3.2d
    // A RATE IS NOT A WAGE (register S6, audit 29 Nov D7): `rate` is read beside its basis, never as `wagePerPerson`, never
    // into a cost or total. `'other'` = the server's word for a basis he stated that it does not know (no unit is guessed).
    rate?: number;                                                                     // §3.2d (per the rateBasis)
    rateBasis?: 'per_person_day' | 'per_vine' | 'per_row' | 'per_acre' | 'lump_sum' | 'other'; // §3.2d

    // Labour V1 Task 7 — the first REAL producer of duration. Deliberately named
    // `durationHours`, NOT `hoursWorked`: `hoursWorked` on LabourSummary is the
    // FABRICATED constant (`settings.labour.defaultHours || 8`) that Task 8
    // deletes. This one is only ever set when a farmer states it. Absent means
    // "not stated" — the server then records its own assumed default rather
    // than treating silence as a measurement.
    durationHours?: number;

    /**
     * LABOUR_PHASE2 Phase 3 — THE PROVENANCE OF `durationHours`, and the reason
     * that field can be trusted (doctrine P8: hours alone are a lie; hours plus
     * their basis are a record).
     *
     * 'Explicit' — the farmer stated the hours. 'Assumed' — the SERVER filled
     * them in from its own default, and the farmer said nothing about time.
     *
     * Absent means no server statement, which is every locally-created event:
     * `durationHours` on this device has only ever been written from something
     * the farmer typed or spoke, so absence of a basis and presence of hours
     * already reads as Explicit there.
     *
     * THE ONE RULE FOR ANY CODE THAT WRITES THIS PAIR: an ASSUMED duration must
     * never be copied into `durationHours`. `durationHours` is read all over
     * this app as "what the farmer said" — `buildLabourPayloads` forwards it to
     * the server as an Explicit time, `buildLabourCorrections` treats a change
     * in it as a farmer correction, and `DetailSheet` pre-selects the matching
     * hour chip — and none of those readers consult this field. Putting the
     * server's assumed 8 there would resurrect exactly the constant-dressed-up-
     * as-a-measurement that Labour V1 Task 8.4 deleted from `LabourHub` and
     * `DailyWorkSummaryView` (`settings.labour.defaultHours || 8`), only this
     * time inside the canonical record instead of the view. So the read-back
     * carries the basis ALWAYS and the hours ONLY when the basis is 'Explicit'.
     */
    timeBasis?: 'Explicit' | 'Assumed';

    /**
     * LABOUR_PHASE2 Phase 3 — worker names AS STATED, free text, read back from
     * the server (`LabourEngagementDto.workerNames`).
     *
     * NOT attribution: these names resolve to no identity and carry no id.
     * `attributedOperators` below is the identified overlay. An EMPTY list is a
     * complete record (P9) — the farmer named nobody — not a gap to fill, and
     * it is never a headcount: "रमेश आणि सीता" alongside `count: 8` means eight
     * people worked, two of whom were named.
     */
    workerNames?: string[];

    /**
     * LABOUR_PHASE2 Phase 3 — the LIVE attribution set: who is attributed to
     * this engagement right now, after every correction.
     *
     * DOCTRINE P7, AND IT IS THE INVARIANT THIS FEATURE BREAKS MOST OFTEN:
     * attaching a person NEVER changes the reported quantity. This list's
     * length is not a headcount and must never be summed into, substituted for
     * or used to change one. Eight workers with three people attributed is
     * still eight — `count` is the only headcount, and `resolveLabourHeadcount`
     * (domain/logs/labourHeadcount.ts) is the only derivation of it. Founder
     * D-34 (PLR-D10 L3b) permits exactly one READ against it: "3 named · 5
     * anonymous" and no more names than `count` (features/labour/workAttribution.ts).
     *
     * Empty is normal and complete. Absent means no server statement.
     */
    attributedOperators?: AttributedOperator[];

    /**
     * Repair FIX-1 item 8 (R2-B 19-E step 1, founder 27 Nov) — "कोणामार्फत?": THROUGH WHOM this crew came (a field
     * operator id of THIS farm), chosen by the farmer on a NEW entry before it is saved. Sent as the contract's
     * `labour[].engagedThroughFieldOperatorId` on create_daily_log. Absent = nobody said ("कोणी नाही" / "माहीत नाही"
     * included) — never guessed from the role or from who typed it. Engagement-scoped, never a count (P7). Not read
     * back by the pull yet, and not changeable on a saved entry yet (the server has no door for that).
     */
    engagedThroughFieldOperatorId?: string;

    // Labour V1 Task 7 — client-minted, stable engagement id (A9). Minted once at
    // the single shared write boundary (`ensureLabourAssignmentIds`, called from
    // `LogCommandServiceImpl.confirmAndSave`) so the same engagement keeps one
    // identity across offline replay, retries and later corrections.
    labourAssignmentId?: string;

    // Transparency
    sourceText?: string;
    systemInterpretation?: string;

    // Per-Bucket Issue (Phase 22)
    issue?: BucketIssue;

    // W1.P2 — per-field provenance (how was this value determined?)
    provenance?: FieldProvenance;

    // ANTI-FABRICATION GUARDRAIL (spec: dfes-companion-2026-07-11) — see
    // CropActivityEvent.provenanceVerified for the contract. Missing = verified.
    provenanceVerified?: boolean;
}
