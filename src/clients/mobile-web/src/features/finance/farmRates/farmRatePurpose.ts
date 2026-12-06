/**
 * spec: S5 lane R (D-206; plan S5 section 3 "Phone") — what a rate line is FOR, so an estimate never matches free text (P4).
 *
 * A small fixed list, the wire's `FarmRatePurposeEnum` (`sync-contract/schemas/payloads/set_farm_rate.zod.ts`) word for word:
 * three day wages (Work + PerDay only) and diesel per litre (Input + PerUnit only). `none` is only a wire value ("clear the
 * type"); on a row it reads as untyped, exactly like absent. A value this phone does not know (a future word) also reads as
 * untyped and NEVER drops the row (P11): the row keeps the raw text, so a later app that knows it reads it again.
 *
 * Machines need none of this: a machine's rate line id IS the machine id (`machineRateModel.ts`).
 */
import type { FarmRateBasis, FarmRateKind } from './farmRateSchema';

export const FARM_RATE_PURPOSES = ['labour_day_any', 'labour_day_men', 'labour_day_women', 'diesel_litre'] as const;
export type FarmRatePurpose = (typeof FARM_RATE_PURPOSES)[number];
/** What a change may carry: a type, or `none` = clear the type the line had. */
export type FarmRatePurposeWire = FarmRatePurpose | 'none';

const KNOWN = new Set<string>(FARM_RATE_PURPOSES);

/** The row's type when this phone knows it; `none`, absent and any unknown word = untyped (`undefined`). */
export function purposeOf(row: { purpose?: string | null }): FarmRatePurpose | undefined {
    return typeof row.purpose === 'string' && KNOWN.has(row.purpose) ? (row.purpose as FarmRatePurpose) : undefined;
}

/** The contract's rule: a day wage only on Work + PerDay, diesel only on Input + PerUnit. */
export function purposeFits(purpose: FarmRatePurposeWire, kind: FarmRateKind | undefined, basis: FarmRateBasis | undefined): boolean {
    if (purpose === 'none') return true;
    if (purpose === 'diesel_litre') return kind === 'Input' && basis === 'PerUnit';
    return kind === 'Work' && basis === 'PerDay';
}

/**
 * The types a line of this kind and basis may take (none for any other line: no chips are offered there). A machine's line
 * takes none (fix round 1, B002): a machine's day rate is Work + PerDay but it is never a wage.
 */
export function purposesFor(kind: FarmRateKind, basis: FarmRateBasis, machine = false): FarmRatePurpose[] {
    return machine ? [] : FARM_RATE_PURPOSES.filter(p => purposeFits(p, kind, basis));
}

/**
 * What a 'set' sends, from what he picked and what the line had:
 *   - a type that fits the line = that type;
 *   - no type (he picked "दुसरं काही", or the line's kind/basis no longer fits the type) on a line that HAD a type = `none`
 *     (he untyped it, said explicitly);
 *   - otherwise nothing: a new untyped line, or a line this phone reads as untyped (perhaps a future word it does not know),
 *     sends no `purpose`, and the server keeps the previous version's — so this phone never untypes a line by accident;
 *   - a machine's line: nothing, ever (fix round 1, B002) — a machine's day rate is never typed as a wage.
 */
export function purposeToSend(
    picked: FarmRatePurpose | undefined,
    had: FarmRatePurpose | undefined,
    kind: FarmRateKind,
    basis: FarmRateBasis,
    machine = false,
): FarmRatePurposeWire | undefined {
    if (machine) return undefined;
    if (picked && purposeFits(picked, kind, basis)) return picked;
    return had ? 'none' : undefined;
}
