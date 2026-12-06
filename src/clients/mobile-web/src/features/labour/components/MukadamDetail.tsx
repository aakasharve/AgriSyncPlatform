/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * MukadamDetail — a मुकादम (head or task-scoped/temporary sub-मुकादम): their
 * running उचल balance + the people they manage (a sub-मुकादम appears as one
 * row, drill-in optional). The delegation tree, kept simple.
 *
 * Decision 4b (2026-07-19, screen honesty): `onAdvance`/`onSettle` both fire a
 * "— नमुना" placeholder toast only (no server write) — same underlying issue
 * as `PersonDetail`'s worker page, so the same fix applies here: the actions
 * are hidden (not deleted) via `BalanceCard`'s `showActions` prop until a
 * real advance/settle endpoint exists.
 */
import React from 'react';
import type { LabourData } from '../labourMock';
import { Avatar, BalanceCard, GroupLabel, MukadamBadge, TaskBadge, TempBadge, PersonRow } from './LabourUiKit';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { personInitialIn, personIsNameless, personNameIn, unknownPersonIn } from '../labourNames';

const SHOW_MONEY_ACTIONS = false;

interface Props {
    data: LabourData;
    personId: string;
    onOpenPerson: (id: string) => void;
    onOpenMukadam: (id: string) => void;
    onAdvance: () => void;
    onSettle: () => void;
}

const MukadamDetail: React.FC<Props> = ({ data, personId, onOpenPerson, onOpenMukadam, onAdvance, onSettle }) => {
    const language = useOptionalLanguage()?.language; // register G27 - in Marathi, the Marathi name he saved
    const m = data.people[personId];
    const sub = m.role === 'submukadam';
    const appointer = m.appointedById ? data.people[m.appointedById] : undefined;
    // A person the server could not name (or one this phone does not hold) is "an unknown person", never a blank or "undefined".
    const appointedBy = !m.appointedById ? 'तुम्ही'
        : appointer && !personIsNameless(appointer, language) ? personNameIn(appointer, language)
            : unknownPersonIn(language); // the app's one word for a person nobody named (अज्ञात / Unknown), as the rest of the screen
    const members = m.memberIds ?? [];
    return (
        <div className="flex flex-col gap-2.5 px-4 pb-24 pt-2">
            <div className={`flex items-center gap-3.5 rounded-[26px] border p-4 ${sub ? 'border-blue-100 bg-gradient-to-br from-blue-50 to-white' : 'border-violet-100 bg-gradient-to-br from-violet-50 to-white'}`}>
                <Avatar tone={m.tone} initial={personInitialIn(m, language)} size="lg" />
                <div className="min-w-0">
                    <div className="text-[19px] font-black leading-tight text-slate-800">{personNameIn(m, language)}</div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <MukadamBadge sub={sub} />
                        {m.taskScope && <TaskBadge task={m.taskScope} />}
                        {m.temporary && <TempBadge />}
                    </div>
                    <div className="mt-1.5 text-[11px] text-slate-500">{sub ? `${appointedBy}नी नेमला` : 'सगळं काम · तुम्ही नेमला'}</div>
                </div>
            </div>

            <BalanceCard
                balance={m.balance}
                settleLabel="पैसे द्या"
                onAdvance={onAdvance}
                onSettle={onSettle}
                showActions={SHOW_MONEY_ACTIONS}
                // Task 7b (labour-v2-release-1) — उचल (advance) does not
                // exist as a system: no table, no write path, no engine
                // (GetLabourDataHandler.cs:205 hardcodes `advance = 0m`
                // server-side). This branch asserted "तुम्ही ₹0 उचल दिली"
                // (you gave ₹0 advance) as a narrative fact about a real
                // farmer action. Same treatment as `PersonDetail.tsx`'s
                // `recorded === null` branch: `undefined` lets `BalanceCard`
                // skip the line entirely, rather than inventing new copy.
                why={sub ? 'फक्त छाटणीसाठी · काम संपलं की बंद' : undefined}
            />

            {/*
              * TASK 22 (spec: 2026-08-28-labour-v2-release-1) — this used to
              * read `his team ({members.length})` unconditionally, with
              * `members = m.memberIds ?? []` coalescing an UNKNOWN team into
              * a confident "(0)". `GetLabourDataHandler.cs` hardcodes
              * `MemberIds: null` for every worker today, so on a real farm
              * this is never a genuine zero — it is an absent record, same
              * as every other "no evidence yet" field this release fixed.
              * `LabourUiKit.tsx`'s own `PersonRow` already gets this right
              * for the exact same field (`teamCount != null`) two lines
              * away in `LabourHub.tsx` — this header just hadn't matched
              * it. The parenthetical count is now shown only when the value
              * is actually known; no new word is introduced.
              */}
            <GroupLabel>याच्यासोबत आलेली माणसं{m.memberIds != null ? ` (${members.length})` : ''}</GroupLabel>
            {members.filter((id) => data.people[id] != null).map((id) => {
                const person = data.people[id];
                const isMukadam = person.role !== 'worker';
                return (
                    <PersonRow
                        key={id}
                        person={person}
                        teamCount={person.memberIds?.length}
                        onOpen={() => (isMukadam ? onOpenMukadam(id) : onOpenPerson(id))}
                    />
                );
            })}
        </div>
    );
};

export default MukadamDetail;
