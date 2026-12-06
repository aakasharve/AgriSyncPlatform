/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 — pilot lane RATE; S5 stage 1 (audit B12). The machine rules of the "अंदाजे" cost:
 *   - which farm machine a record line means: the same kind, the server's `machineKind` FIRST (a rotavator is normalised to
 *     `type: tractor, machineKind: rotavator` and must match the farm's rotavator, never its tractor); ownership never contradicted;
 *     several possible machines are never a pick;
 *   - a stated rent or fuel (even 0) is the truth;
 *   - the hours HE said (not unknown, not filled in by the system).
 * The estimate itself (rate x quantity, refusals, the double-count guard) is tested in `estimates/__tests__/recordEstimate.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import type { MachineryEvent } from '../../../../types';
import { estimateMachinesOf, machineOwnershipLookup, matchFarmMachine, ownershipAgrees, statedHours, statesMachineMoney, type EstimateMachine } from '../machineEstimate';

const tractor: EstimateMachine = { id: 't', name: 'जॉन डियर', machineType: 'tractor', ownership: 'owned' };
const tractor2: EstimateMachine = { id: 't2', name: 'महिंद्रा', machineType: 'tractor', ownership: 'owned' };
const rotavator: EstimateMachine = { id: 'r', name: 'रोटाव्हेटर', machineType: 'rotavator', ownership: 'owned' };
const blower: EstimateMachine = { id: 'b', name: 'मित्रा ब्लोअर', machineType: 'blower', ownership: 'owned' };
const sprayer: EstimateMachine = { id: 's', name: 'पंप', machineType: 'sprayer', ownership: 'owned' };

const line = (over: Partial<MachineryEvent> = {}): MachineryEvent => ({ id: 'm1', type: 'tractor', ownership: 'owned', hoursUsed: 3, ...over });
const FARM = [tractor, rotavator, blower, sprayer];

describe('which farm machine a record line means', () => {
    it('B12: a rotavator line matches the farm rotavator, and a tractor line the farm tractor', () => {
        expect(matchFarmMachine(line({ machineKind: 'rotavator', implement: 'rotavator' }), FARM)).toEqual({ kind: 'one', machine: rotavator });
        expect(matchFarmMachine(line({ machineKind: 'tractor' }), FARM)).toEqual({ kind: 'one', machine: tractor });
        expect(matchFarmMachine(line(), FARM), 'an older row with no machineKind reads type as before').toEqual({ kind: 'one', machine: tractor });
    });

    it('a rotavator line on a farm with no rotavator matches nothing (never the tractor that pulled it)', () => {
        expect(matchFarmMachine(line({ machineKind: 'rotavator' }), [tractor])).toEqual({ kind: 'none' });
    });

    it('he named a tractor AND a blower: either may be meant, so several (no pick)', () => {
        expect(matchFarmMachine(line({ type: 'tractor', implement: 'blower', machineKind: 'blower' }), FARM))
            .toEqual({ kind: 'several', machines: [tractor, blower] });
        expect(matchFarmMachine(line({ type: 'sprayer', implement: 'blower', machineKind: 'blower' }), FARM), 'a blower alone is the blower')
            .toEqual({ kind: 'one', machine: blower });
    });

    it('two tractors on the farm: several', () => {
        expect(matchFarmMachine(line(), [tractor, tractor2])).toEqual({ kind: 'several', machines: [tractor, tractor2] });
    });

    it('a sprayer line is the blower only when it names one; a kind with no farm machine type is never guessed', () => {
        expect(matchFarmMachine(line({ type: 'sprayer', implement: 'ब्लोअर' }), FARM)).toEqual({ kind: 'one', machine: blower });
        expect(matchFarmMachine(line({ type: 'sprayer' }), FARM)).toEqual({ kind: 'one', machine: sprayer });
        for (const over of [{ type: 'tiller' as const }, { type: 'drone' as const }, { type: 'unknown' as const }, { machineKind: 'drone' }, { machineKind: 'other' }]) {
            expect(matchFarmMachine(line(over), FARM)).toEqual({ kind: 'none' });
        }
    });

    it('ownership never contradicted: his own tractor is not the one he rented', () => {
        expect(matchFarmMachine(line({ ownership: 'rented' }), [tractor])).toEqual({ kind: 'none' });
        expect(matchFarmMachine(line({ ownership: 'unknown' }), [tractor])).toEqual({ kind: 'one', machine: tractor });
    });
});

describe('what the line states', () => {
    it('a stated rent or fuel, even 0, is machine money', () => {
        expect(statesMachineMoney(line({ rentalCost: 1200 }))).toBe(true);
        expect(statesMachineMoney(line({ fuelCost: 300 }))).toBe(true);
        expect(statesMachineMoney(line({ rentalCost: 0 }))).toBe(true);
        expect(statesMachineMoney(line())).toBe(false);
    });

    it('the hours he said; not said, unknown or not his = none', () => {
        expect(statedHours(line({ hoursUsed: 2.5 }))).toBe(2.5);
        expect(statedHours(line({ numbers: { hoursUsed: { certainty: 'approximate', quantity: 3 } } }))).toBe(3);
        const cases: Partial<MachineryEvent>[] = [
            { hoursUsed: undefined }, { hoursUsed: 0 }, { numbers: { hoursUsed: { certainty: 'unknown' } } },
            { provenance: 'assumed' }, { provenance: 'derived' }, { provenanceVerified: false },
        ];
        for (const over of cases) expect(statedHours(line(over))).toBeUndefined();
    });
});

describe('ownershipAgrees (lane E fix round 4)', () => {
    it('unknown or not said fits any; two stated ownerships must be the same', () => {
        expect(ownershipAgrees(undefined, 'owned')).toBe(true);
        expect(ownershipAgrees('rented', undefined)).toBe(true);
        expect(ownershipAgrees('unknown', 'rented')).toBe(true);
        expect(ownershipAgrees('owned', 'owned')).toBe(true);
        expect(ownershipAgrees('rented', 'owned')).toBe(false);
    });
});

describe('machineOwnershipLookup (lane E fix round 5)', () => {
    const setup = (received: boolean) => ({
        received,
        machines: [
            { item: { id: 'tr-own', name: 'महिंद्रा 575', machineType: 'tractor', ownership: 'owned' } },
            { item: { id: 'tr-hire', name: 'भाड्याचा', machineType: 'tractor', ownership: 'rented' } },
        ],
    }) as never;

    it('the machine id of the confirm (the rateLineId of the mark) answers its ownership; an unknown id answers nothing', () => {
        const of = machineOwnershipLookup(estimateMachinesOf(setup(true)));
        expect(of('tr-own')).toBe('owned');
        expect(of('tr-hire')).toBe('rented');
        expect(of('no-such-machine')).toBeUndefined();
    });

    it('the set not received yet (or none at all): every id answers nothing', () => {
        expect(machineOwnershipLookup(estimateMachinesOf(setup(false)))('tr-own')).toBeUndefined();
        expect(machineOwnershipLookup(estimateMachinesOf(null))('tr-own')).toBeUndefined();
    });
});
