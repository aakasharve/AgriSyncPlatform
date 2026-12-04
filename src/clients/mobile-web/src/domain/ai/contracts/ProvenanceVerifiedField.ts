/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Moved out of `AgriLogResponseSchema.ts` (800-line size budget). Pure move.
 */
import { z } from 'zod';

/**
 * ANTI-FABRICATION GUARDRAIL (spec: dfes-companion-2026-07-11).
 *
 * Backend `AiResponseNormalizer.NormalizeVoiceJson` stamps this on every
 * extracted item after checking whether `sourceText` actually appears in
 * the parse's `fullTranscript` (a real founder-caught bug: the model
 * fabricated a phrase inside `sourceText` and extracted a whole activity
 * from its own invention). `false` = could not verify; the item is
 * rendered with a gentle "not certain I heard this" flag on the review
 * screen so the farmer can confirm or remove it — never auto-deleted,
 * never blocking save. A MISSING key (item predates this field, is a
 * manual entry, or survived a later normalization pass) MUST be treated
 * as verified — never coerce absence to `false`. Every nested schema
 * that spreads it is `.passthrough()` so this would survive even
 * unlisted, but it is declared explicitly for type-safety and
 * documentation.
 */
export const ProvenanceVerifiedField = {
    provenanceVerified: z.boolean().optional(),
} as const;
