/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Log verification (the trust layer): its states, the V1 -> V2 mapping and the records of who confirmed what.
 * `log.types.ts` re-exports every name, so importers keep importing from there.
 *
 * Layer: Domain (can only import from other domain types)
 */

/**
 * LogVerificationStatus — the 5-state DFES verification model.
 *
 * V2 states (DFES MVP):
 *   DRAFT → CONFIRMED → VERIFIED → DISPUTED → CORRECTION_PENDING
 *
 * V1 states (deprecated, kept for migration compatibility):
 *   PENDING, APPROVED, REJECTED, AUTO_APPROVED
 *
 * Migration mapping (V1 → V2):
 *   PENDING      → DRAFT
 *   AUTO_APPROVED → CONFIRMED
 *   APPROVED     → VERIFIED
 *   REJECTED     → DISPUTED
 */
export enum LogVerificationStatus {
    // ── V2 (DFES MVP) ──────────────────────────────────
    DRAFT = 'DRAFT',                         // AI-parsed or manually entered, not yet reviewed
    CONFIRMED = 'CONFIRMED',                 // Operator saved/confirmed (or auto-confirmed by high-confidence AI)
    VERIFIED = 'VERIFIED',                   // Owner confirmed "this matches"
    DISPUTED = 'DISPUTED',                   // Owner flagged an issue
    CORRECTION_PENDING = 'CORRECTION_PENDING', // Transient: correction in progress after dispute

    // ── V1 (deprecated — kept for stored data migration) ──
    /** @deprecated Use DRAFT instead. Will be removed after migration. */
    PENDING = 'PENDING',
    /** @deprecated Use VERIFIED instead. Will be removed after migration. */
    APPROVED = 'APPROVED',
    /** @deprecated Use DISPUTED instead. Will be removed after migration. */
    REJECTED = 'REJECTED',
    /** @deprecated Use CONFIRMED instead. Will be removed after migration. */
    AUTO_APPROVED = 'AUTO_APPROVED',
}

/**
 * Maps V1 status values to their V2 equivalents.
 * Used during schema migration (V1→V2) and runtime normalization.
 */
export function migrateVerificationStatus(status: LogVerificationStatus): LogVerificationStatus {
    switch (status) {
        case LogVerificationStatus.PENDING: return LogVerificationStatus.DRAFT;
        case LogVerificationStatus.AUTO_APPROVED: return LogVerificationStatus.CONFIRMED;
        case LogVerificationStatus.APPROVED: return LogVerificationStatus.VERIFIED;
        case LogVerificationStatus.REJECTED: return LogVerificationStatus.DISPUTED;
        // V2 values pass through unchanged
        case LogVerificationStatus.DRAFT:
        case LogVerificationStatus.CONFIRMED:
        case LogVerificationStatus.VERIFIED:
        case LogVerificationStatus.DISPUTED:
        case LogVerificationStatus.CORRECTION_PENDING:
            return status;
        default:
            return LogVerificationStatus.DRAFT;
    }
}

/**
 * Check if a status is a V1 (deprecated) value that needs migration.
 */
export function isV1Status(status: LogVerificationStatus): boolean {
    return status === LogVerificationStatus.PENDING
        || status === LogVerificationStatus.APPROVED
        || status === LogVerificationStatus.REJECTED
        || status === LogVerificationStatus.AUTO_APPROVED;
}

/**
 * VerificationRecord — DFES V2 replacement for LogVerification.
 * Tracks the full verification lifecycle with actor attribution and history.
 */
export interface VerificationRecord {
    status: LogVerificationStatus;
    required: boolean;
    confirmedByActorId?: string;
    confirmedAtISO?: string;
    verifiedByActorId?: string;
    verifiedAtISO?: string;
    disputedByActorId?: string;
    disputedAtISO?: string;
    disputeReason?: string;
    notes?: string;
    statusHistory?: VerificationTransition[];
}

/**
 * A single state transition in the verification lifecycle.
 */
export interface VerificationTransition {
    from: LogVerificationStatus;
    to: LogVerificationStatus;
    actorId: string;
    timestamp: string;
    reason?: string;
}

/**
 * @deprecated Use VerificationRecord instead. Kept for backward compatibility during migration.
 */
export interface LogVerification {
    status: LogVerificationStatus;
    required: boolean;
    verifiedByOperatorId?: string;
    verifiedAtISO?: string;
    notes?: string;
}
