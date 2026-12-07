/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I12) — the running-cost card of the old log
 * screen (commit c95afa1c), RE-HOMED on the work home. Same numbers, same scope label, from the same `costSnapshot` the router
 * derives — nothing is computed here.
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026: the founder's picture, colour "A", mint rupee circle with
 * white boxes; greens a shade brighter, approved the same day) — a deep green card: the label, the total so far, then
 * आज / काल / या आठवड्यात (Monday to today) in three white boxes.
 * A tap opens the money page; with nowhere to open, it is not a button and draws no chevron. Its text stays smaller than the
 * two doors' titles. Who sees it is unchanged (the caller hands in `cost` only to a person who may see the farm's money).
 *
 * Doctrine P4: a total of 0 is "nothing recorded" on this card, so it shows "—", never "₹ 0".
 */
import React from 'react';
import { CalendarDays, ChevronRight, IndianRupee } from 'lucide-react';
import { SANS, Tap } from '../../../../shared/components/ui/placeUi';
import { formatCurrencyINR } from '../../../../shared/utils/dayState';
import { COST_WORDS } from './entryWords';

export interface RunningCost {
    today: number;
    yesterday: number;
    /** Monday to today. */
    week: number;
    soFar: number;
    /** What the figures cover: a plot's name, a crop's name, or "संपूर्ण शेत". */
    scopeLabel?: string;
    /** The money page. Absent = the card is only read. */
    onOpen?: () => void;
}

const money = (value: number): string => (Number.isFinite(value) && value !== 0 ? `₹ ${formatCurrencyINR(value)}` : COST_WORDS.none);

/** "खर्च — संपूर्ण शेत · आजपर्यंत"; a card with no scope name says "खर्च · आजपर्यंत". */
const labelOf = (scopeLabel: string | undefined): string => {
    const scope = (scopeLabel ?? '').trim();
    return `${COST_WORDS.title}${scope ? ` — ${scope}` : ''} · ${COST_WORDS.untilToday}`;
};

const Box: React.FC<{ label: string; value: number; testId: string }> = ({ label, value, testId }) => (
    <span className="min-w-0 rounded-[12px] bg-white px-2 py-1.5">
        <span className="flex items-center gap-1 whitespace-nowrap text-[11px] font-bold leading-snug text-[#47594d]">
            <CalendarDays size={12} strokeWidth={2.2} className="shrink-0" aria-hidden="true" />{label}
        </span>
        <span data-testid={testId} className="block whitespace-nowrap text-[13.5px] font-extrabold leading-snug text-[#0b2813]">{money(value)}</span>
    </span>
);

export const RunningCostCard: React.FC<{ cost: RunningCost }> = ({ cost }) => {
    const look = 'block w-full rounded-[20px] bg-[#0b6a39] p-3 text-left text-white shadow-[0_4px_12px_rgba(15,77,42,0.22)]';
    const inside = (
        <>
            <span className="flex items-center gap-3">
                <span data-testid="running-cost-badge" className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#a7f3d0] text-[#065f46]"><IndianRupee size={22} strokeWidth={2.4} aria-hidden="true" /></span>
                <span className="min-w-0 flex-1">
                    <span data-testid="running-cost-scope" className="block text-[11.5px] font-semibold leading-snug text-emerald-100">{labelOf(cost.scopeLabel)}</span>
                    <span data-testid="running-cost-so-far" className="block text-[22px] font-extrabold leading-[1.2] text-white">{money(cost.soFar)}</span>
                </span>
                {cost.onOpen && <span data-testid="running-cost-open" className="shrink-0"><ChevronRight size={22} aria-hidden="true" /></span>}
            </span>
            <span data-testid="running-cost-recent" className="mt-2 grid grid-cols-[1fr_1fr_1.15fr] gap-1.5">
                <Box label={COST_WORDS.today} value={cost.today} testId="running-cost-today" />
                <Box label={COST_WORDS.yesterday} value={cost.yesterday} testId="running-cost-yesterday" />
                <Box label={COST_WORDS.week} value={cost.week} testId="running-cost-week" />
            </span>
        </>
    );
    return cost.onOpen ? (
        <Tap onClick={cost.onOpen} data-testid="running-cost-card" rippleColor="rgba(255,255,255,0.25)" style={{ fontFamily: SANS }} className={look}>{inside}</Tap>
    ) : (
        <section data-testid="running-cost-card" style={{ fontFamily: SANS }} className={look}>{inside}</section>
    );
};

export default RunningCostCard;
