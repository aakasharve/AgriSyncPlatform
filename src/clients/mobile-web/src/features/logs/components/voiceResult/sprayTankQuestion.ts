/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L3, founder decision D-227; R15 sheet A2 r15-pic-tanks) - after a spray
 * note with no tank count, "किती टाक्या मारल्या?". Pure.
 *
 * Asked about a spray release of the talk he just made that states no tank count (`tankCountOf`: not on its row, not in his words)
 * and no water (no litres on its row, no spray water of its own), and where he did not say he does not know it. The tank size comes
 * from his farm's setup (each machine in सेट-अप केंद्र has a tank-litres field): the farm's spray machine the record names, else the
 * farm's ONE spray machine with a tank size; anything else (none, or several, never a pick between them, P4) asks the litres of water
 * instead. The count is never guessed: the box starts empty.
 *
 * His answer is written on the release's own row, in the keys the sorting itself writes, so every reader already knows them:
 *   - a tank count: `tankCount` (his count), with the setup's tank size kept beside it as `carrierCapacity` ("a snapshot of capacity
 *     at the time of the log" - shown on this card with where it came from, never shown as said in his note);
 *   - litres of water: `carrierVolume` + `carrierUnit: 'L'` (the row's own water, as the sorting writes "५०० लिटर पाणी").
 * Nothing is multiplied (no water worked out from tanks, P4).
 */
import type { FarmMachineType, FarmSetupMachine } from '../../../../domain/types/farmSetup.types';
import type { DailyLog, InputEvent } from '../../../../types';
import { matchFarmMachine, type EstimateMachine } from '../../../finance/machineRates/machineEstimate';
import { tankCountOf } from '../voiceFlowV2/tankFacts';
import { productBoxesOf } from './productModel';

const SPRAY_MACHINES: ReadonlySet<FarmMachineType> = new Set<FarmMachineType>(['blower', 'sprayer']);

export interface SprayTankQuestion {
    /** Stable for this talk: `tanks:<the row's id before its plot mark>`. */
    key: string;
    /** The spray rows asked about, per record (one per plot record of the talk). */
    targets: Array<{ logId: string; rowIds: string[] }>;
}

/** The tank the question is asked with: his machine's name and its tank litres, from his setup. */
export interface SprayTank { machineName: string; litres: number }

export type SprayTankAnswer = { kind: 'tanks'; count: number; litres: number } | { kind: 'litres'; litres: number };

const baseIdOf = (id: string): string => (id.includes('::') ? id.slice(0, id.indexOf('::')) : id);
const unknownSaid = (e: InputEvent): boolean =>
    e.numbers?.tankCount?.certainty === 'unknown' || e.numbers?.carrierCount?.certainty === 'unknown' || e.numbers?.carrierVolume?.certainty === 'unknown';

export function sprayTankQuestionsOf(logs: readonly DailyLog[]): SprayTankQuestion[] {
    const byKey = new Map<string, SprayTankQuestion>();
    for (const log of logs) {
        if (log.deletion) continue;
        const inputs = log.inputs ?? [];
        productBoxesOf(log).forEach((box, i) => {
            const row = inputs[i];
            if (box.kind !== 'spray' || !row?.id || box.water.length > 0 || unknownSaid(row)) return;
            if (tankCountOf(log, box.id, log.fullTranscript ?? '') !== null) return;
            const key = `tanks:${baseIdOf(row.id)}`;
            const known = byKey.get(key);
            if (!known) { byKey.set(key, { key, targets: [{ logId: log.id, rowIds: [row.id] }] }); return; }
            const target = known.targets.find(t => t.logId === log.id);
            if (target) target.rowIds.push(row.id); else known.targets.push({ logId: log.id, rowIds: [row.id] });
        });
    }
    return [...byKey.values()];
}

const asEstimate = (m: FarmSetupMachine): EstimateMachine => ({ id: m.id, name: m.name, machineType: m.machineType, ownership: m.ownership });

/**
 * The tank of a spray, from his setup: the farm spray machine (with a tank size) the record's machine lines name - exactly one - else,
 * when the record names none, the farm's one spray machine with a tank size. Null = no tank size can be told without a guess.
 */
export function sprayTankOf(logs: readonly DailyLog[], machines: readonly FarmSetupMachine[]): SprayTank | null {
    const withTank = machines.filter(m => SPRAY_MACHINES.has(m.machineType) && typeof m.tankLitres === 'number' && m.tankLitres > 0);
    if (withTank.length === 0) return null;
    const named = new Set<string>();
    let namesAny = false;
    for (const line of logs.flatMap(l => l.machinery ?? [])) {
        const match = matchFarmMachine(line, machines.filter(m => SPRAY_MACHINES.has(m.machineType)).map(asEstimate));
        if (match.kind === 'none') continue;
        namesAny = true;
        if (match.kind === 'one') named.add(match.machine.id);
        else match.machines.forEach(m => named.add(m.id));
    }
    const pick = namesAny ? withTank.filter(m => named.has(m.id)) : withTank;
    if (pick.length !== 1 || (namesAny && named.size !== 1)) return null;
    return { machineName: pick[0].name, litres: pick[0].tankLitres as number };
}

/** His answer on ONE record's rows; `{}` when none of them is there any more, or each already holds what he said. */
export function sprayTankUpdates(log: DailyLog, rowIds: readonly string[], answer: SprayTankAnswer): Partial<DailyLog> {
    const inputs = log.inputs ?? [];
    let changed = false;
    const next = inputs.map(e => {
        if (!rowIds.includes(e.id)) return e;
        const row = e as InputEvent & Record<string, unknown>;
        if (answer.kind === 'tanks') {
            if (row.tankCount === answer.count && row.carrierCapacity === answer.litres) return e;
            changed = true;
            return { ...e, tankCount: answer.count, carrierCapacity: answer.litres } as InputEvent;
        }
        if (row.carrierVolume === answer.litres && row.carrierUnit === 'L') return e;
        changed = true;
        return { ...e, carrierVolume: answer.litres, carrierUnit: 'L' } as InputEvent;
    });
    return changed ? { inputs: next } : {};
}
