// G1 — CONTRACT-PARITY GATE.
//
// The server's payload allow-list is HAND-WRITTEN, once per mutation, as a
// `PayloadHasOnly(payload, "a", "b", ...)` call inside
// `PushSyncBatchHandler`. The canonical payload shape is a Zod object under
// `sync-contract/schemas/payloads/`. Until this file existed, nothing
// compiled the two against each other: a key could be added to one side and
// silently refused (or silently accepted) by the other, and the only thing
// standing between a farmer's record and a whole-mutation rejection was a
// prose comment in the producer. That asymmetry is the mechanism behind the
// money-correction defect, and it was unguarded across every mutation.
//
// This test needs no database, no server and no network. It reads the .cs
// file as text, reads the Zod objects as values, and asserts set equality of
// the key names. It fails the moment either side drifts.
//
// Anything asserted here is measured from the repo, not remembered:
//   - the allow-list count is asserted, so a parser that silently reads 3 of
//     14 sites cannot report green;
//   - the covered mutation names are asserted, so a mutation whose allow-list
//     disappears is a failure, not a gap.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import * as payloads from '../schemas/payloads';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../..');

const HANDLER_PATH = resolve(
    repoRoot,
    'src/apps/ShramSafal/ShramSafal.Application/UseCases/Sync/PushSyncBatch/PushSyncBatchHandler.cs',
);

// Measured 2026-08-27 against PushSyncBatchHandler.cs: FOURTEEN call sites
// (lines 667, 699, 746, 800, 1254, 1304, 1393, 1454, 1576, 1649, 1698, 1750,
// 1807, 1862) plus the helper's own declaration at 1959, which is NOT a call
// site. If a mutation gains or loses an allow-list this number must move
// deliberately, in the same commit, with the mutation named below.
//
// 13 -> 14 on 2026-08-27, and the reason is the whole point of asserting a
// count. This gate was authored on `main`, where `verify_log_v2` was a
// dispatch case that answered MUTATION_TYPE_UNIMPLEMENTED and therefore
// carried no allow-list at all. `feat/dfes-companion` WIRED that handler
// (HandleVerifyLogV2Async), which is a fourteenth server-side key contract
// that had never once been compared against its Zod object — the gate had
// never run on this branch. Raising the number is correct BECAUSE a real
// fourteenth allow-list exists and its parity now holds; lowering it, or
// deleting the assertion, would be the exact "green check becomes
// meaningless" failure the comment below names.
// 16 -> 18 on 2026-10-31 (lane OF-S): move_daily_log and correct_labour_assignment are two NEW
// server-side key contracts, each guarded by its own PayloadHasOnly and named below.
// 18 -> 19 on 2026-11-01 (lane PRV, founder D-26): set_record_audience, its own PayloadHasOnly.
// 19 -> 20 on 2026-11-06 (lane RATE-1 part A, founder D-72): set_farm_rate, its own PayloadHasOnly.
// 20 -> 23 on 2026-11-07 (lane L8b-1, merged): adopt_schedule, migrate_schedule and abandon_schedule are WIRED (they
// answered MUTATION_TYPE_UNIMPLEMENTED before), each guarded by its own PayloadHasOnly and named below.
// 23 -> 24 on 2026-11-07 (lane BILL-1, founder D-12): approve_cost_entry, its own PayloadHasOnly.
// 24 -> 25 on 2026-11-08 (lane IT2, founders D-92 / D-95): assert_input_identity, its own PayloadHasOnly.
// 25 -> 30 on 2026-11-08 (lane L8c-1, founder D-24c): plannedwork.create / .edit / .seen / .accept / .cancel, each its own PayloadHasOnly.
// 30 -> 32 on 2026-11-08 (lane L8c-3, founder D-24d): plannedwork.complete and plannedwork.reopen, each its own PayloadHasOnly.
// 32 -> 35 on 2026-11-09 (lane SCH-OWN, founder D-74 / D-82 = 3): schedule.create (new), schedule.clone and schedule.edit (WIRED: they answered
// MUTATION_TYPE_UNIMPLEMENTED before), each its own PayloadHasOnly. schedule.publish stays unwired.
// 35 -> 36 on 2026-11-13 (lane CMP-D3, founder D-68 round 2): logreason.set, its own PayloadHasOnly.
// 36 -> 39 on 2026-11-23 (schedule mechanism slice 3): ownschedule.item.save, ownschedule.item.remove and ownschedule.make_main, each its own PayloadHasOnly.
// 39 -> 41 on 2026-11-23 (schedule mechanism slice 5): ownschedule.item.plan and schedule.task_event, each its own PayloadHasOnly.
// 41 -> 42 on 2026-11-24 (schedule mechanism slice 9): schedule.take_task, its own PayloadHasOnly.
// 42 -> 43 on 2026-11-25 (schedule mechanism slice 11): ownschedule.carry_forward, its own PayloadHasOnly.
// 43 -> 46 on 2026-11-25 (schedule mechanism slice 12b): schedule.owner_message.heard / .decide / .answer, each its own PayloadHasOnly.
// 46 -> 53 on 2026-11-27 (repair D-9 + D-177): six farmsetup.* names and farm.own_bill_approval.set, each its own PayloadHasOnly.
// 53 -> 54 on 2026-11-27 (pilot lane PERM): farm.money_private.set, its own PayloadHasOnly.
// 54 -> 63 on 2026-11-30 (FIS Task S4, farmer-experiments-fis-2026-11-30): the nine experiment.* names, each its own PayloadHasOnly.
// 63 -> 64 on 2026-12-06 (test app register G15): farm.packet_photo_ask.set, its own PayloadHasOnly.
// 64 -> 65 on 2026-12-07 (plot boundary measured in the field): set_plot_boundary, its own PayloadHasOnly.
// 65 -> 66 on 2026-12-16 (R16 L5 land preparation): cropcycle.day_one.set, its own PayloadHasOnly.
const EXPECTED_ALLOWLIST_COUNT = 66;

// The mutations that carry a server allow-list today. A mutation dispatched
// to a handler with no `PayloadHasOnly` guard (jobcard.*, compliance.*) is
// not in scope for parity — it has no server-side key contract to compare
// against — and a mutation that silently drops out of this list is a
// regression in server-side strictness, so the list is asserted exactly.
const EXPECTED_GUARDED_MUTATIONS = [
    'create_farm',
    'create_plot',
    'create_crop_cycle',
    'create_daily_log',
    'add_log_task',
    'revise_log_content',
    // lane OF-S — a saved record moved to another place / day, and a queued worker-count correction.
    'move_daily_log',
    'correct_labour_assignment',
    // lane PRV — the primary account holder chooses who sees one record.
    'set_record_audience',
    // lane RATE-1 part A — one change to one rate of a farm's own price and rate list.
    'set_farm_rate',
    // lane BILL-1 — a reviewer's मंजूर stamp on one bill (who, when, which version).
    'approve_cost_entry',
    // lane IT2 — his हो / नाही / फोटो answer about one product of one saved record (an append-only overlay, never an edit).
    'assert_input_identity',
    'verify_log',
    // Wired by feat/dfes-companion. On `main` this mutation dispatches to a
    // stub that returns MUTATION_TYPE_UNIMPLEMENTED and has no allow-list, so
    // it is guarded HERE and not there — hence the count move above.
    'verify_log_v2',
    'add_cost_entry',
    'attendance.mark',
    'allocate_global_expense',
    'correct_cost_entry',
    'set_price_config',
    'create_attachment',
    'testinstance.collected',
    'testinstance.reported',
    // lane L8b-1 — a plot's schedule choice (on the same handlers as the REST routes).
    'adopt_schedule',
    'migrate_schedule',
    'abandon_schedule',
    // lane L8c-1 - planned work and reminders: make, change, the assignee's two answers, and stop.
    'plannedwork.create',
    'plannedwork.edit',
    'plannedwork.seen',
    'plannedwork.accept',
    'plannedwork.cancel',
    // lane L8c-3 - the work done through the real log, and the owner's reopen.
    'plannedwork.complete',
    'plannedwork.reopen',
    // lane SCH-OWN - the farm's own schedule: make it empty, copy a checked schedule into it, write its next version.
    'schedule.create',
    'schedule.clone',
    'schedule.edit',
    // lane CMP-D3 - a reason kept on an existing record of work ("का केलं"); an append-only overlay, never an edit of the record.
    'logreason.set',
    // schedule mechanism slice 3 - a farmer's own schedule built one work at a time, and "make main".
    'ownschedule.item.save',
    'ownschedule.item.remove',
    'ownschedule.make_main',
    // schedule mechanism slice 5 - an own work feeds planning ("plan", then who) and an answer about a work's sign.
    'ownschedule.item.plan',
    'schedule.task_event',
    // schedule mechanism slice 9 - one tap takes a work of a followed schedule into the own schedule, origin kept.
    'schedule.take_task',
    'ownschedule.carry_forward',
    // schedule mechanism slice 12b - the schedule owner's voice.
    'schedule.owner_message.heard',
    'schedule.owner_message.decide',
    'schedule.owner_message.answer',
    // repair D-9 - the farm's setup on the server, per farm; repair D-177 - the owner's own-bill switch.
    'farmsetup.water_source.save',
    'farmsetup.water_source.remove',
    'farmsetup.power_times.set',
    'farmsetup.machine.save',
    'farmsetup.machine.remove',
    'farmsetup.plot_water.set',
    'farm.own_bill_approval.set',
    // pilot lane PERM - the farm's money-private switch, the registrant's alone.
    'farm.money_private.set',
    // test app register G15 - the farm's packet-photo ask, the owner's alone.
    'farm.packet_photo_ask.set',
    // plot boundary measured in the field.
    'set_plot_boundary',
    // R16 L5 - land preparation: the crop's day 1 told later, once.
    'cropcycle.day_one.set',
    // FIS Task S4 - शेतीतील प्रयोग: the nine experiment mutations, each its own allow-list (the 0a keys).
    'experiment.create',
    'experiment.answer.save',
    'experiment.confirm',
    'experiment.plan.update',
    'experiment.objective.add',
    'experiment.observation.add',
    'experiment.observation.structure',
    'experiment.observation.review',
    'experiment.close',
].sort();

interface CatalogEntry {
    name: string;
    payloadSchema: string;
}

const catalog = (
    JSON.parse(
        readFileSync(resolve(here, '../schemas/mutation-types.json'), 'utf8'),
    ) as { mutationTypes: CatalogEntry[] }
).mutationTypes;

const source = readFileSync(HANDLER_PATH, 'utf8');

// ── Parse 1: handler method → allow-list keys ─────────────────────────
// Walks the file line by line, remembering the most recent handler
// declaration, so each `PayloadHasOnly` call is attributed to the method it
// guards. `PayloadHasOnly(JsonElement payload, ...)` — the helper's own
// declaration — does not match, because a call site passes the bare
// identifier `payload`.
const METHOD_DECL =
    /^\s*private\s+(?:static\s+)?async\s+Task<MutationExecutionOutcome>\s+(Handle\w+Async)\s*\(/;
const ALLOWLIST_CALL = /PayloadHasOnly\(\s*payload\s*,\s*([^)]*)\)/;

const allowlistByMethod = new Map<string, string[]>();
let currentMethod: string | null = null;

for (const line of source.split(/\r?\n/)) {
    const decl = METHOD_DECL.exec(line);
    if (decl) {
        currentMethod = decl[1];
        continue;
    }
    const call = ALLOWLIST_CALL.exec(line);
    if (!call) continue;
    if (currentMethod === null) {
        throw new Error(
            `PayloadHasOnly call found outside any handler method: ${line.trim()}`,
        );
    }
    const keys = [...call[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    allowlistByMethod.set(currentMethod, keys);
}

// ── Parse 2: mutation type → handler method (the dispatch switch) ─────
const DISPATCH =
    /case\s+"([^"]+)"\s*:\s*(?:\r?\n\s*\/\/[^\r\n]*)*\s*return\s+await\s+(Handle\w+Async)\s*\(/g;

const methodByMutation = new Map<string, string>();
for (const m of source.matchAll(DISPATCH)) {
    methodByMutation.set(m[1], m[2]);
}

const mutationByMethod = new Map<string, string>();
for (const [mutation, method] of methodByMutation) {
    mutationByMethod.set(method, mutation);
}

const schemaByMutation = new Map(
    catalog.map((entry) => [entry.name, `${entry.payloadSchema}Payload`]),
);

const zodExports = payloads as unknown as Record<
    string,
    { shape?: Record<string, unknown> } | undefined
>;

function zodKeysFor(schemaKey: string): string[] {
    const schema = zodExports[schemaKey];
    if (!schema || typeof schema.shape !== 'object' || schema.shape === null) {
        throw new Error(
            `No Zod object exported as '${schemaKey}' from sync-contract/schemas/payloads`,
        );
    }
    return Object.keys(schema.shape);
}

// ── The gate ──────────────────────────────────────────────────────────

describe('G1 contract parity — server allow-list vs canonical Zod shape', () => {
    it(`parses exactly ${EXPECTED_ALLOWLIST_COUNT} PayloadHasOnly allow-lists`, () => {
        // A gate that silently parses 3 of 14 and passes is how a green check
        // becomes meaningless. Assert the count before asserting anything else.
        expect(
            allowlistByMethod.size,
            `Parsed ${allowlistByMethod.size} allow-list(s) from ${HANDLER_PATH}: ` +
                `[${[...allowlistByMethod.keys()].join(', ')}]`,
        ).toBe(EXPECTED_ALLOWLIST_COUNT);
    });

    it('resolves every allow-list to a dispatched mutation type', () => {
        const unresolved = [...allowlistByMethod.keys()].filter(
            (method) => !mutationByMethod.has(method),
        );
        expect(
            unresolved,
            'Handler methods carrying an allow-list but reachable from no ' +
                '`case "<mutation>":` in ExecuteMutationAsync',
        ).toEqual([]);
    });

    it('guards exactly the expected set of mutations', () => {
        const guarded = [...allowlistByMethod.keys()]
            .map((method) => mutationByMethod.get(method) as string)
            .sort();
        expect(guarded).toEqual(EXPECTED_GUARDED_MUTATIONS);
    });

    it('maps every guarded mutation onto an exported Zod object', () => {
        for (const mutation of EXPECTED_GUARDED_MUTATIONS) {
            const schemaKey = schemaByMutation.get(mutation);
            expect(schemaKey, `no catalog entry for '${mutation}'`).toBeTruthy();
            expect(zodKeysFor(schemaKey as string).length).toBeGreaterThan(0);
        }
    });

    // One case per mutation, so a failure names the mutation AND the exact
    // keys that drifted, in which direction.
    for (const mutation of EXPECTED_GUARDED_MUTATIONS) {
        it(`${mutation}: Zod key set equals the server allow-list`, () => {
            const method = methodByMutation.get(mutation);
            expect(method, `'${mutation}' has no dispatch case`).toBeTruthy();

            const serverKeys = allowlistByMethod.get(method as string);
            expect(
                serverKeys,
                `'${mutation}' → ${method} has no PayloadHasOnly allow-list`,
            ).toBeTruthy();

            const schemaKey = schemaByMutation.get(mutation) as string;
            const zodKeys = zodKeysFor(schemaKey);

            const serverSet = new Set(serverKeys as string[]);
            const zodSet = new Set(zodKeys);

            const permittedByClientRefusedByServer = zodKeys
                .filter((k) => !serverSet.has(k))
                .sort();
            const requiredByServerAbsentFromClient = (serverKeys as string[])
                .filter((k) => !zodSet.has(k))
                .sort();

            expect({
                mutation,
                schema: schemaKey,
                permittedByClientRefusedByServer,
                requiredByServerAbsentFromClient,
            }).toEqual({
                mutation,
                schema: schemaKey,
                permittedByClientRefusedByServer: [],
                requiredByServerAbsentFromClient: [],
            });
        });
    }
});
