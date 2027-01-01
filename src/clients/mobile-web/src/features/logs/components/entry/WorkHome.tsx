/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I12, H08, H10 / H-13) — the आजची कामे tab opens
 * HERE (preview `postVoiceResult/WorkHome.tsx`, founder-approved look), on real data:
 *   - one big door "झालेले काम सांगा" (the founder's own words) -> crop, then plots, then the mic;
 *   - ONLY for someone who may manage labour (owner tier, or the owner's labour grant): a second
 *     door "आजची हजेरी" that opens the REAL हजेरी screen (route 'labour').
 * A worker gets the one door to tell work, and his own plan door (lane L8c-2).
 *
 * Lane L8c-2 (founder 2026-10-26: the log page has THREE sections - work done, plan, daily wage and attendance): the plan door
 * is drawn now that the server keeps the tasks and the authorities (L8c-1), so it promises only what the server keeps (P5).
 * For the primary owner or a holder of PlanWork or AssignWork it reads "कामांची जबाबदारी सोपवा / कामांचे नियोजन करा" with
 * "N कामे चालू"; for everyone else "तुमच्यावर सोपवलेली कामे" with his own count (`planDoor.kind`, decided by the caller from the
 * server's authorities, never from a label). It opens the route 'plan-work'.
 *
 * Below the doors, the running-cost card that sat on the old log screen (re-homed, not dropped).
 *
 * Lane UPD-1 (D-53): above the title, the calm "नवीन आवृत्ती आली आहे" card — drawn only when the server
 * names a newer app version than this one (`features/appUpdate`); otherwise nothing at all.
 *
 * Lane FX-1 (founder ATT-LOG, 2026-10-31): the "आजची हजेरी" door became the हजेरी CARD (`TodayAttendanceCard`) — empty,
 * with the rule in big text, until today's work and the headcount are both told; its button is this page's own
 * "झालेले काम सांगा" step (crop → plot → mic, rule CTX-1). Once both are told it opens the names. The old door's way to
 * the हजेरी place (वही, आढावा, people) stays as the card's small "हजेरी वही बघा" link. Same people as before.
 *
 * Lane UI-6 (founder D-150): the Home is TWO big doors and nothing louder. Founder, 7 Dec 2026: "झालेले काम सांगा" and
 * "नियोजन करा" are the core of the product. Top to bottom: the update card; the question "काय करायचं आहे?"; the green record door;
 * the blue plan door; the हजेरी book (`HomeAttendanceCard`: quieter, its two parts side by side; the same notes until work and
 * head count are told); the day card; the money (deep green, opens the money page); then, apart from the daily work, "शेतीतील
 * प्रयोग" as its own section (`ExperimentHomeDoor`), only when the caller hands `experimentCard` (switch VITE_FIS_EXPERIMENTS on
 * and a farm open).
 */
import React from 'react';
import { ChevronRight, Users } from 'lucide-react';
import { Mic, MIC_ORB_IDLE } from '../../../../shared/components/ui/MicIcon';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import { SANS, Tap } from '../../../../shared/components/ui/placeUi';
import { AppUpdateCard } from '../../../appUpdate/AppUpdateCard';
import { HOME_WORDS } from './entryWords';
import { RunningCostCard, type RunningCost } from './RunningCostCard';
import { HomeAttendanceCard } from './HomeAttendanceCard';
import { attendanceCardWords } from './attendanceCardWords';
import { homeAttendanceShape } from './homeAttendanceShape';
import { TeamAttendanceSlot } from './TeamAttendanceCard';
import { PlanDoor, type PlanDoorProps } from '../../../plannedWork/components/PlanDoor';
import type { TodayAttendance } from './todayAttendance';
import { ExperimentHomeDoor, type ExperimentHomeDoorProps } from '../../../experiments/components/ExperimentHomeCard';

export interface WorkHomeProps {
    onTell: () => void;
    /** Present only when this person may manage labour; absent = no हजेरी part at all. Opens the हजेरी place (its वही). */
    onAttendance?: () => void;
    /** Today's work and headcount as told (the हजेरी card's state). The big card is drawn only once a head count was said (lane UI-6). */
    attendance?: TodayAttendance;
    /** Both told: open the हजेरी screen's names. */
    onAttendanceNames?: () => void;
    /**
     * spec: r18-build-plan-2026-12-31 (F7) - the farm whose people's हजेरी today the "आजची हजेरी" card shows (who is marked, who
     * remains). Drawn only with `onAttendance` (a seat that may take हजेरी); absent = no such card.
     */
    attendanceFarmId?: string;
    /** The running-cost card; absent = not shown to this person. */
    cost?: RunningCost;
    /** Lane L8c-2 - the plan door (which kind, and its farm and person); absent = no door (no farm yet). */
    planDoor?: PlanDoorProps;
    /**
     * Repair R1-g Part 2 - the day card (day 3, 7, 14 or 18 of the farm; `features/farmDays`). Drawn UNDER the two doors and the
     * हजेरी part, above the money card: never louder than the doors (lane UI-6), never over anything. Absent = nothing in its place.
     */
    dayCard?: React.ReactNode;
    /** FIS - the "शेतीतील प्रयोग" section after the daily work; absent = not drawn (switch off, or no farm). */
    experimentCard?: ExperimentHomeDoorProps;
}

/** A declared rest day (D-62): the card's own one sentence as ONE small line, opening the हजेरी place (its वही). */
const RestDayLine: React.FC<{ onTap: () => void }> = ({ onTap }) => {
    const W = attendanceCardWords(useOptionalLanguage()?.language);
    return (
        <button type="button" onClick={onTap} data-testid="home-attendance-rest"
            className="flex min-h-[44px] w-full items-center gap-2 rounded-xl px-1 text-left text-[13.5px] font-bold leading-snug text-stone-600">
            <Users size={16} strokeWidth={2.2} className="shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1">{W.restDay}</span>
            <ChevronRight size={16} className="shrink-0 text-stone-400" aria-hidden="true" />
        </button>
    );
};

export const WorkHome: React.FC<WorkHomeProps> = ({ onTell, onAttendance, attendance, onAttendanceNames, attendanceFarmId, cost, planDoor, dayCard, experimentCard }) => {
    // Only a person handed the हजेरी door (and its state) gets any हजेरी part; the others get none at all.
    const shape = onAttendance && attendance ? homeAttendanceShape(attendance) : null;
    // F7: "बाकीची हजेरी घ्या" opens the names once today's work and head count are told (the हजेरी rule, as the card above);
    // before that, the हजेरी place, whose own door keeps the rule.
    const namesReady = shape === 'card' && !!attendance?.work && attendance.headcount !== null && !!onAttendanceNames;
    return (
        <div className="space-y-3 px-3 pb-6 pt-3" style={{ fontFamily: SANS }} data-testid="work-home">
            <AppUpdateCard />
            <h2 className="m-0 px-1 text-[15px] font-bold leading-snug text-stone-600" data-testid="home-title">{HOME_WORDS.title}</h2>

            <Tap onClick={onTell} data-testid="home-tell" rippleColor="rgba(255,255,255,0.35)"
                className="flex min-h-[144px] w-full items-center gap-3 rounded-[20px] bg-emerald-700 px-4 py-5 text-left text-white shadow-[0_8px_20px_rgba(4,120,87,0.28)]">
                <span className={`grid h-[52px] w-[52px] shrink-0 place-items-center rounded-full text-white ring-2 ring-white/70 ${MIC_ORB_IDLE}`}><Mic size={28} aria-hidden="true" /></span>
                <span className="min-w-0 flex-1">
                    <span className="block text-[26px] font-extrabold leading-[1.15]" data-testid="home-tell-title">{HOME_WORDS.tell}</span>
                    <span className="mt-1 block text-[13px] font-semibold leading-snug text-emerald-50" data-testid="home-tell-sub">{HOME_WORDS.tellSub}</span>
                </span>
                <ChevronRight size={24} className="shrink-0" aria-hidden="true" />
            </Tap>

            {planDoor && <PlanDoor {...planDoor} />}

            {onAttendance && attendance && shape && (
                <div data-testid="home-attendance" data-shape={shape}>
                    {shape === 'rest'
                        ? <RestDayLine onTap={onAttendance} />
                        : <HomeAttendanceCard shape={shape} state={attendance} onTell={onTell} onOpenNames={onAttendanceNames} onOpenRegister={onAttendance} />}
                </div>
            )}

            {onAttendance && attendanceFarmId && (
                <TeamAttendanceSlot farmId={attendanceFarmId} onTakeRest={namesReady ? onAttendanceNames! : onAttendance} />
            )}

            {dayCard}

            {cost && <RunningCostCard cost={cost} />}

            {experimentCard && <ExperimentHomeDoor {...experimentCard} />}
        </div>
    );
};

export default WorkHome;
