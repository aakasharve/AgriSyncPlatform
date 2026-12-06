/**
 * spec: S5 lane R (B13; doctrine P4) — the ledger defaults a brand-new farmer starts with.
 *
 * There is NO machine money here. It used to seed `machinery: { defaultRentalCost: 1000, defaultFuelCost: 100 }`: two numbers
 * nobody stated, one step away from a record. A machine's money is only what he said (rent, fuel) or, later, an estimate
 * from his own rate list that an owner-authority person confirms (D-206); absence means "no amount", never a default.
 */
import type { LedgerDefaults } from '../../types';

export const FIRST_LEDGER_DEFAULTS: LedgerDefaults = {
    irrigation: { method: 'Drip', source: 'Well', defaultDuration: 60 },
    labour: { defaultHours: 8, shifts: [] },
};
