/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (F7) — the log page's "आजची हजेरी" card: who of his people has today's हजेरी, who remains
 * (`teamAttendance`). Drawn only for a seat that may take हजेरी (the Home hands it only then), and only once his list of people is
 * known on this phone. "बाकीची हजेरी घ्या" opens the हजेरी screen; with everyone marked it says "सगळ्यांची हजेरी झाली" and has no
 * button. The button is part of the card (in the page's flow, never a floating layer), so the back strip never covers it: the
 * page's scroll area ends with the bottom bar's room.
 */
import React, { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { getDateKey } from '../../../../core/domain/services/DateKeyService';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import { getSessionUserId } from '../../../../infrastructure/storage/AuthTokenStore';
import { isFarmAccessRefused, purgeLabourCachesForFarm } from '../../../../infrastructure/storage/labourFarmAccess';
import { SANS } from '../../../../shared/components/ui/placeUi';
import { getLocalAttendanceMarks, type LocalAttendanceMark } from '../../../labour/data/attendanceLocal';
import { fetchFieldOperators, type FieldOperator } from '../../../labour/data/fieldOperatorClient';
import { readCachedRoster, writeCachedRoster } from '../../../labour/data/fieldOperatorRosterCache';
import { teamAttendanceOf, teamAttendanceWords, type TeamAttendance } from './teamAttendance';

/** His list of people (cached copy first, then the server's) and today's marks, read again after each sync. */
export function useTodayTeamAttendance(farmId: string | undefined, todayKey: string = getDateKey()): TeamAttendance | null {
    const language = useOptionalLanguage()?.language;
    const [roster, setRoster] = useState<FieldOperator[] | null>(() => (farmId ? readCachedRoster(farmId) : null));
    const [marks, setMarks] = useState<LocalAttendanceMark[]>([]);

    useEffect(() => {
        let live = true;
        setRoster(farmId ? readCachedRoster(farmId) : null);
        if (!farmId) return () => { live = false; };
        fetchFieldOperators(farmId).then(fresh => {
            if (!live) return;
            setRoster(fresh);
            writeCachedRoster(farmId, fresh);
        }).catch((error: unknown) => {
            if (!live) return;
            if (isFarmAccessRefused(error)) {
                // No longer his farm's people: the cached names go, as on the हजेरी screen.
                purgeLabourCachesForFarm(getSessionUserId(), farmId);
                setRoster(null);
                return;
            }
            console.warn('TeamAttendanceCard: the list of people could not be read now; the copy on this phone is shown', error);
        });
        return () => { live = false; };
    }, [farmId]);

    useEffect(() => {
        let live = true;
        if (!farmId) { setMarks([]); return () => { live = false; }; }
        const read = () => {
            getLocalAttendanceMarks(farmId).then(found => { if (live) setMarks(found); }).catch((error: unknown) => {
                console.error('TeamAttendanceCard: today\'s marks could not be read on this phone', error);
            });
        };
        read();
        if (typeof window === 'undefined') return () => { live = false; };
        window.addEventListener('agrisync:sync-reconciled', read);
        window.addEventListener('focus', read);
        return () => {
            live = false;
            window.removeEventListener('agrisync:sync-reconciled', read);
            window.removeEventListener('focus', read);
        };
    }, [farmId]);

    return teamAttendanceOf(roster, marks, todayKey, language);
}

export interface TeamAttendanceCardProps {
    team: TeamAttendance;
    /** Opens the हजेरी screen. */
    onTakeRest: () => void;
}

const NAME = 'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[13.5px] font-bold leading-snug';

/** Presentational. */
export const TeamAttendanceCard: React.FC<TeamAttendanceCardProps> = ({ team, onTakeRest }) => {
    const W = teamAttendanceWords(useOptionalLanguage()?.language);
    const allDone = team.remaining.length === 0;
    const percent = team.total === 0 ? 0 : Math.round((team.markedCount / team.total) * 100);
    return (
        <section data-testid="team-attendance" data-all-done={allDone ? 'yes' : 'no'} style={{ fontFamily: SANS }}
            className="w-full rounded-[20px] border border-amber-300 bg-white p-3 text-left shadow-[0_1px_3px_rgba(28,25,23,0.08)]">
            <p className="m-0 text-[17px] font-extrabold leading-tight text-[#0f3b20]" data-testid="team-attendance-title">{W.title}</p>
            <p className="m-0 mt-1 text-[14px] font-bold leading-snug text-stone-700" data-testid="team-attendance-count">
                {W.count(team.total, team.markedCount)}
            </p>
            <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-amber-100" aria-hidden="true">
                <div data-testid="team-attendance-bar" className="h-full rounded-full bg-emerald-600" style={{ width: `${percent}%` }} />
            </div>

            {team.marked.length > 0 && (
                <div className="mt-3" data-testid="team-attendance-marked">
                    <p className="m-0 text-[13px] font-extrabold text-emerald-800">{W.markedHead}</p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {team.marked.map(p => p.state === 'queued' ? (
                            <span key={p.fieldOperatorId} data-testid="team-attendance-queued" className={`${NAME} bg-stone-200 text-stone-700`}>
                                {p.name} · {W.remembered}
                            </span>
                        ) : (
                            <span key={p.fieldOperatorId} data-testid="team-attendance-done" className={`${NAME} bg-emerald-50 text-emerald-800`}>
                                <Check size={14} strokeWidth={3} className="shrink-0 text-emerald-600" aria-hidden="true" />{p.name}
                            </span>
                        ))}
                    </div>
                </div>
            )}

            {allDone ? (
                <p className="m-0 mt-3 text-[14.5px] font-extrabold text-emerald-800" data-testid="team-attendance-all-done">{W.allDone}</p>
            ) : (
                <div className="mt-3" data-testid="team-attendance-remaining">
                    <p className="m-0 text-[13px] font-extrabold text-amber-800">{W.remainingHead}</p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {team.remaining.map(p => (
                            <span key={p.fieldOperatorId} data-testid="team-attendance-left" className={`${NAME} bg-amber-50 text-amber-900`}>{p.name}</span>
                        ))}
                    </div>
                    <button type="button" onClick={onTakeRest} data-testid="team-attendance-take"
                        className="mt-3 min-h-[48px] w-full rounded-[14px] border border-[#fbb615] bg-[#fbb615] px-2 py-2 text-[15px] font-extrabold text-stone-900 active:scale-[0.98]">
                        {W.takeRest}
                    </button>
                </div>
            )}
        </section>
    );
};

/** The Home's slot: nothing until his list of people is known on this phone. */
export const TeamAttendanceSlot: React.FC<{ farmId: string; onTakeRest: () => void }> = ({ farmId, onTakeRest }) => {
    const team = useTodayTeamAttendance(farmId);
    return team ? <TeamAttendanceCard team={team} onTakeRest={onTakeRest} /> : null;
};

export default TeamAttendanceCard;
