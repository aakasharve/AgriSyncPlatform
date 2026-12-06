/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 — pilot lane RATE (founder 27 Nov, answer 7: "the machine cost reads the rate card");
 * S5 stage 1 (D-206, 29 Nov; audit B12).
 *
 * The machine rules of the "अंदाजे" (estimated) cost of a record's machine line (the estimate itself: `estimates/recordEstimate.ts`):
 *   - which farm machine a line means (`matchFarmMachine`): the same kind (the server's `machineKind` first), the ownership not
 *     contradicted. Exactly one, or none, or several - several is never a pick between them (P4);
 *   - the line states machine money (`statesMachineMoney`): a stated rent or fuel amount (even 0) is the truth, never estimated over;
 *   - the hours HE said (`statedHours`).
 * Pure: no React, no storage, no clock.
 */
import type { MachineryEvent } from '../../../types';
import type { FarmMachineOwnership, FarmMachineType } from '../../../domain/types/farmSetup.types';
import type { LocalFarmSetup } from '../../profile/farmSetup/farmSetupLocal';

/** One machine of the farm as the estimate needs it (from the farm's set, `farmsetup.machine.*`). */
export interface EstimateMachine {
    id: string;
    name: string;
    machineType: FarmMachineType;
    ownership: FarmMachineOwnership;
}

/** A blower is parsed as a sprayer that names its implement (`AgriLogResponseSchema` machinery.implement). */
const NAMES_A_BLOWER = /blower|ब्लोअर|ब्लोवर|ब्लोव्हर/i;

/**
 * S5 stage 1 (audit B12) - the server's fuller word for the machine (`machineKind`: tractor | blower | sprayer | drone | rotavator | tiller |
 * harvester | other) is read FIRST: a rotavator is normalised to `type: tractor, implement: rotavator, machineKind: rotavator`, and reading
 * `type` alone matched the farm's tractor, never its rotavator.
 *   - rotavator: the farm's rotavator only (`type: tractor` is the server's carrier default for a rotavator, not a second machine he named);
 *   - blower with `type: tractor`: he named BOTH (a blower alone is normalised to `type: sprayer`): either machine may be meant;
 *   - drone, tiller, other: no farm machine type, never guessed.
 * A row with no `machineKind` (every row before 29 Nov, P11) reads `type` as before.
 */
function farmTypesOf(line: MachineryEvent): readonly FarmMachineType[] {
    const kind = typeof line.machineKind === 'string' ? line.machineKind.trim().toLowerCase() : '';
    switch (kind) {
        case 'rotavator': return ['rotavator'];
        case 'blower': return line.type === 'tractor' ? ['blower', 'tractor'] : ['blower'];
        case 'tractor': return ['tractor'];
        case 'sprayer': return ['sprayer'];
        case 'harvester': return ['harvester'];
        case 'drone': case 'tiller': case 'other': return [];
        default: break;
    }
    switch (line.type) {
        case 'tractor': return ['tractor'];
        case 'harvester': return ['harvester'];
        case 'sprayer': return line.implement && NAMES_A_BLOWER.test(line.implement) ? ['blower'] : ['sprayer'];
        default: return [];
    }
}

/**
 * The ONE ownership rule (also used by a voice correction to tell a restated machine from another one, `correctionModel.restatementsOf`):
 * a side that says 'unknown', or says nothing (`undefined`), fits any; otherwise both must be the same. A farm machine is always owned or rented,
 * so for the estimator's typed rows this is exactly its old rule (the line's 'unknown' fits, else the same ownership).
 */
export const ownershipAgrees = (said: string | undefined, other: string | undefined): boolean => {
    const a = said ?? 'unknown';
    const b = other ?? 'unknown';
    return a === 'unknown' || b === 'unknown' || a === b;
};

const ownershipFits = (line: MachineryEvent, machine: EstimateMachine): boolean => ownershipAgrees(line.ownership, machine.ownership);

const stated = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v);

/** The line states machine money (rent or fuel, even 0): that is the truth, never estimated over. */
export const statesMachineMoney = (line: MachineryEvent): boolean => stated(line.rentalCost) || stated(line.fuelCost);

/** The hours HE said on the line, or undefined (not said, "आठवत नाही", or a value the system filled in). */
export function statedHours(line: MachineryEvent): number | undefined {
    const hours = line.hoursUsed;
    if (typeof hours !== 'number' || !Number.isFinite(hours) || hours <= 0) return undefined;
    if (line.numbers?.hoursUsed?.certainty === 'unknown') return undefined;
    if (line.provenance === 'derived' || line.provenance === 'assumed' || line.provenanceVerified === false) return undefined;
    return hours;
}

/** Which farm machine a record line means: exactly one, none, or several (then no estimate: never a pick between them, P4). */
export type MachineMatch =
    | { kind: 'one'; machine: EstimateMachine }
    | { kind: 'none' }
    | { kind: 'several'; machines: EstimateMachine[] };

export function matchFarmMachine(line: MachineryEvent, machines: readonly EstimateMachine[]): MachineMatch {
    const types = farmTypesOf(line);
    const candidates = machines.filter(m => types.includes(m.machineType) && ownershipFits(line, m));
    if (candidates.length === 0) return { kind: 'none' };
    return candidates.length === 1 ? { kind: 'one', machine: candidates[0] } : { kind: 'several', machines: candidates };
}

/** The farm's machines as the estimator sees them: the farm's set once the server has sent it, else none (never the phone-only setup). */
export function estimateMachinesOf(setup: Pick<LocalFarmSetup, 'received' | 'machines'> | null | undefined): EstimateMachine[] {
    return setup?.received
        ? setup.machines.map(({ item }) => ({ id: item.id, name: item.name, machineType: item.machineType, ownership: item.ownership }))
        : [];
}

/**
 * Lane E fix round 5 - owned / rented of the farm machine a confirm was made against, for a voice correction (`mergeCorrection`'s
 * `machineOwnershipOf`). A mark's `rateLineId` IS the machine's id (a machine's rate line is keyed by it, `machineRateLine`), so no rates are
 * read. A machine not in the list (or no list yet: the set not received) answers `undefined`.
 */
export function machineOwnershipLookup(machines: readonly EstimateMachine[]): (rateLineId: string) => FarmMachineOwnership | undefined {
    const byId = new Map(machines.map(m => [m.id, m.ownership]));
    return rateLineId => byId.get(rateLineId);
}
