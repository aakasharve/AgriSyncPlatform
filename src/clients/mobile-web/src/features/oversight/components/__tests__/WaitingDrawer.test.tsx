// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: owner-oversight-loop
 *
 * Task 5 — pins `WaitingDrawer`'s locked behaviours (design doc §3, task-5
 * brief). Presentational component: every test renders with a hand-built
 * `OversightModel`, no providers, no Dexie. §9.4 and §9.5 of the spec are
 * proven here — the two rules this component exists to enforce:
 *
 *   RULE 1 (spec §P-A) — Seeing is never approving. Pinned by
 *   `acknowledging_only_writes_the_checkpoint`: clicking Seen must call ONLY
 *   `onAcknowledge`, must never mutate the `model` object, and what is shown
 *   before the click is shown, byte-identical, after it.
 *
 *   RULE 2 (spec §P-G) — The Seen control is never emerald. Pinned by
 *   `the_seen_control_is_not_emerald`.
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (one place for warnings, founder 7 Dec 2026): the drawer is
 * information only. Its decision rows are gone (what they named is a row on लक्ष द्या), even when the model still
 * works decisions out.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';

import WaitingDrawer from '../WaitingDrawer';
import type { WaitingDrawerProps } from '../WaitingDrawer';
import type { OversightDecision, OversightModel, OversightPerson } from '../../oversightSelectors';
import { oversightTranslations } from '../../../../i18n/oversightTranslations';

afterEach(() => {
    cleanup();
});

function makePerson(overrides: Partial<OversightPerson> = {}): OversightPerson {
    return {
        operatorId: 'op-1',
        name: 'Rokade',
        recordCount: 6,
        plotNames: ['Grapes A', 'Grapes B', 'Sugarcane B'],
        workCategories: ['irrigation', 'labour'],
        ...overrides,
    };
}

function baseModel(overrides: Partial<OversightModel> = {}): OversightModel {
    return {
        people: [],
        unattributed: null,
        totalRecords: 0,
        totalPlots: 0,
        decisions: [],
        waitingCount: 0,
        sinceDays: 3,
        boundaryApproximate: true,
        ...overrides,
    };
}

function baseProps(overrides: Partial<WaitingDrawerProps> = {}): WaitingDrawerProps {
    return {
        language: 'mr',
        model: baseModel(),
        status: 'idle',
        onAcknowledge: vi.fn(),
        ...overrides,
    };
}

describe('WaitingDrawer', () => {
    it('acknowledging_only_writes_the_checkpoint', () => {
        // Spec §P-A: "Seeing must never change decision state." Seen is
        // clicked; only the checkpoint writer is called, the model is not
        // touched and what he read stays as it was.
        const model = baseModel({
            people: [makePerson()], totalRecords: 6, totalPlots: 3,
            decisions: [{ kind: 'approval', count: 6, holderName: null }], waitingCount: 1,
        });
        const modelSnapshotBefore = JSON.stringify(model);

        const onAcknowledge = vi.fn();
        const onOpenPerson = vi.fn();
        render(<WaitingDrawer {...baseProps({ model, onAcknowledge, onOpenPerson })} />);

        const briefingBefore = screen.getByTestId('waiting-drawer').textContent;
        fireEvent.click(screen.getByTestId('waiting-drawer-seen-button'));

        expect(onAcknowledge).toHaveBeenCalledTimes(1);
        expect(onOpenPerson).not.toHaveBeenCalled();
        expect(JSON.stringify(model)).toBe(modelSnapshotBefore);
        expect(screen.getByTestId('waiting-drawer').textContent).toBe(briefingBefore);
    });

    it('the_drawer_holds_no_decision_rows_even_when_the_model_carries_some', () => {
        // One place for warnings: approvals and stuck records are rows on लक्ष द्या, so they are not said again here.
        const decisions: OversightDecision[] = [
            { kind: 'approval', count: 6, holderName: null },
            { kind: 'dayNotClosed', count: 1, holderName: null },
            { kind: 'unqueueable', count: 2, holderName: null },
            { kind: 'failedSend', count: 2, holderName: null },
        ];
        render(<WaitingDrawer {...baseProps({ model: baseModel({ decisions, waitingCount: 4 }) })} />);

        expect(screen.queryByTestId(/^waiting-drawer-decision-/)).not.toBeInTheDocument();
        // (the Seen hint itself says seeing is not approving, so only the stuck words are ruled out by text)
        expect(screen.getByTestId('waiting-drawer')).not.toHaveTextContent('अडकली');
        // The one control of the sheet is "मी हे पाहिलं".
        expect(screen.getAllByRole('button')).toEqual([screen.getByTestId('waiting-drawer-seen-button')]);
    });

    it('the_seen_control_is_not_emerald', () => {
        // Spec §P-G: "The Seen control is never emerald ... White with a
        // 2px neutral (stone-400) border." bg-emerald-600 already means
        // Approve elsewhere in this app (ReviewInbox.tsx:97,
        // AttentionCard.tsx:121).
        render(<WaitingDrawer {...baseProps()} />);
        const seenButton = screen.getByTestId('waiting-drawer-seen-button');

        expect(seenButton.className).not.toContain('emerald');
        expect(seenButton.className).toMatch(/border-stone-400/);
        expect(seenButton.className).toMatch(/bg-white/);
    });

    it('the_unattributed_row_renders_and_is_excluded_from_the_people_tally', () => {
        // Spec §P-F: "The people tally counts named people only." A model
        // with 2 named people + 1 unattributed bucket must tally 2, not 3.
        const people = [
            makePerson({ operatorId: 'op-1', name: 'Rokade' }),
            makePerson({ operatorId: 'op-2', name: 'Jadhav' }),
        ];
        const unattributed = makePerson({
            operatorId: null,
            name: '',
            recordCount: 2,
            plotNames: ['Plot 1'],
        });
        const model = baseModel({
            people,
            unattributed,
            totalRecords: people[0].recordCount + people[1].recordCount + unattributed.recordCount,
            totalPlots: 4,
        });

        render(<WaitingDrawer {...baseProps({ model })} />);

        // Tally reads people.length (2), never people.length + 1.
        expect(screen.getByTestId('waiting-drawer-tally-people')).toHaveTextContent('2');
        expect(screen.getByTestId('waiting-drawer-tally-people')).not.toHaveTextContent('3');

        // The unattributed row itself still renders, separately, named अज्ञात.
        const unattributedRow = screen.getByTestId('waiting-drawer-unattributed-row');
        expect(unattributedRow).toBeInTheDocument();
        expect(unattributedRow).toHaveTextContent(oversightTranslations.mr.unknown);

        // Only 2 named person rows exist (op-1, op-2) — the unattributed
        // row is not a third "person" row.
        expect(screen.getByTestId('waiting-drawer-person-row-op-1')).toBeInTheDocument();
        expect(screen.getByTestId('waiting-drawer-person-row-op-2')).toBeInTheDocument();
        expect(screen.queryByTestId('waiting-drawer-person-row-op-3')).not.toBeInTheDocument();
    });

    it('a_failed_acknowledgement_shows_a_retry_affordance', () => {
        // Spec §P-D: "On failure ... a small, clear retry state appears."
        // `retryAffordance` graduated to founder-approved Marathi 2026-08-23
        // (oversightTranslations.ts header, "OVERSIGHT-LOOP STRING
        // GRADUATION") — `baseProps`'s default `language: 'mr'` now renders
        // the real mr copy, not the en fallback.
        const { rerender } = render(<WaitingDrawer {...baseProps({ status: 'idle' })} />);
        expect(screen.queryByTestId('waiting-drawer-seen-retry')).not.toBeInTheDocument();

        rerender(<WaitingDrawer {...baseProps({ status: 'failed' })} />);
        const retry = screen.getByTestId('waiting-drawer-seen-retry');
        expect(retry).toBeInTheDocument();
        expect(retry).toHaveTextContent(oversightTranslations.mr.retryAffordance);

        // The Seen button itself must stay clickable while failed (only
        // 'saving' disables it) so retrying is possible.
        expect(screen.getByTestId('waiting-drawer-seen-button')).not.toBeDisabled();
    });

    it('the_seen_button_is_disabled_only_while_saving', () => {
        const { rerender } = render(<WaitingDrawer {...baseProps({ status: 'saving' })} />);
        expect(screen.getByTestId('waiting-drawer-seen-button')).toBeDisabled();

        rerender(<WaitingDrawer {...baseProps({ status: 'idle' })} />);
        expect(screen.getByTestId('waiting-drawer-seen-button')).not.toBeDisabled();
    });

    // TRIPWIRE, UPDATED — NOT DELETED, AND NOT LOOSENED.
    //
    // Three revisions, and the reason for each is why the assertions below
    // are shaped the way they are:
    //
    //   1. Originally it required the tail to be PRESENT and to carry the
    //      number.
    //   2. Commit `aacdd16c` inverted it to require the tail to be ABSENT,
    //      because the day count is measured from each record's CREATION
    //      time, not from when it reached the owner's phone
    //      (`oversightSelectors.ts`'s `effectiveArrivalISO()` is
    //      `meta.createdAtISO`), so a record written offline on Tuesday and
    //      synced on Friday is classified already-seen and never listed.
    //   3. THE FOUNDER OVERRULED THAT DELETION (2026-08-26): he wants the
    //      line back, softened — *"we can't be always true for this too"*.
    //
    // So the tripwire now guards the SOFTENING rather than the absence. The
    // regression it exists to catch is unchanged in spirit: a future edit
    // that re-states a CONFIDENT day count. That is why the approximation
    // word is asserted in the same breath as the number, and why the exact
    // form is asserted to appear ONLY when the model itself says the
    // boundary is exact — which `oversightSelectors.ts:316` never does today.
    //
    // Doctrine P4 — no fabricated numbers. A number the app cannot stand
    // behind may be shown as an approximation; it may never be shown as a
    // fact.
    it('never states how many days since the owner last looked — the boundary is approximate', () => {
        // The wording comes from the translations table, never a literal here,
        // so a tail re-added under a different testid is still measured
        // against the founder's own copy.
        const tailPrefixMr = oversightTranslations.mr.sinceLastLookedTail.split('{days}')[0].trim();
        const tailPrefixEn = oversightTranslations.en.sinceLastLookedTail.split('{days}')[0].trim();
        const approxMr = oversightTranslations.mr.approximately;
        const approxEn = oversightTranslations.en.approximately;

        const { rerender } = render(<WaitingDrawer {...baseProps({ model: baseModel({ sinceDays: 3 }) })} />);
        const tail = screen.getByTestId('waiting-drawer-since-tail');
        // The founder's sentence, his number, and the softening word — all three.
        expect(tail).toHaveTextContent(tailPrefixMr);
        expect(tail).toHaveTextContent('3');
        expect(tail).toHaveTextContent(approxMr);
        // THE REGRESSION THIS CATCHES: the approximation word immediately
        // PRECEDES the count. `अंदाजे` after the number, or anywhere else in
        // the sentence, is a different claim from the one the founder ruled on.
        expect(tail.textContent).toContain(`${approxMr} 3`);

        // ENGLISH CARRIES THE SAME SOFTENING. A tail that hedges in one
        // language and asserts in the other is the exact two-languages-one-key
        // defect `restState`'s English was reconciled for.
        rerender(<WaitingDrawer {...baseProps({ language: 'en', model: baseModel({ sinceDays: 12 }) })} />);
        const tailEn = screen.getByTestId('waiting-drawer-since-tail');
        expect(tailEn).toHaveTextContent(tailPrefixEn);
        expect(tailEn.textContent).toContain(`${approxEn} 12`);

        // THE ONLY WAY TO THE EXACT FORM is a model that says the boundary is
        // exact. `oversightSelectors.ts:316` hardcodes `true`, so nothing in
        // production reaches this branch today — it is asserted so the flag
        // has a proven meaning the day a server-received timestamp exists,
        // and so `boundaryApproximate` cannot quietly become decorative again.
        rerender(
            <WaitingDrawer
                {...baseProps({ language: 'en', model: baseModel({ sinceDays: 12, boundaryApproximate: false }) })}
            />,
        );
        const tailExact = screen.getByTestId('waiting-drawer-since-tail');
        expect(tailExact).toHaveTextContent('12');
        expect(tailExact.textContent).not.toContain(approxEn);

        // NO CHECKPOINT, NO TAIL. "0 days since you last looked" is a
        // fabricated number, and `अंदाजे` does not make a fabricated number
        // honest.
        rerender(<WaitingDrawer {...baseProps({ model: baseModel({ sinceDays: null }) })} />);
        expect(screen.queryByTestId('waiting-drawer-since-tail')).not.toBeInTheDocument();
    });
});
