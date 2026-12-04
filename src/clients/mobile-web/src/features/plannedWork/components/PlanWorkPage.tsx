/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane L8c-2; founder D-24, D-24c, D-26, D-79, P5, P10) - "कामांचे नियोजन करा" /
 * "तुमच्यावर सोपवलेली कामे", ported from the 25 Oct preview (`postVoiceResult/PlanWork.tsx`) onto the real task record
 * (`features/plannedWork/data`: what the server let THIS person see, plus his unanswered changes).
 *
 *   A PLANNER (the primary owner, or a holder of PlanWork or AssignWork - the door decides, from the server's authorities):
 *     the form, then "ठरलेली कामे" - every task he may see.
 *   EVERYONE ELSE: no form; only the work handed to HIM, with "ठीक आहे, करतो".
 *
 * Opening the list sends `seen` once for each task handed to him that he has not been seen to open (the outbox key makes a second
 * open the same one change). "ठीक आहे, करतो" sends `accept`. "काम झालं" (lane L8c-3, D-24d) opens the normal recording on the task's
 * plot(s) - a reminder of his own is done with no log (D-1) - and the primary owner can reopen a done task with a reason. Every step works with no net and says "फोनवर ठेवलं — नेट आल्यावर पाठवलं जाईल" until the server answers; a step the server
 * parked says its own words and opens the conflict page, and never shows as done.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, ChevronRight, Plus, Sprout } from 'lucide-react';
import type { AudioData, CropProfile, FarmerProfile } from '../../../types';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import type { PlannedWorkAssigneeDto } from '../../../infrastructure/api/plannedWorkDtos';
import { PlannedWorkCommands } from '../data/plannedWorkCommands';
import type { LocalPlannedWork } from '../data/plannedWorkStore';
import { loadAssignees, type AssigneeList } from '../data/plannedWorkAssignees';
import type { PlanSpeechResult } from '../data/planVoice';
import { usePlannedWork } from '../data/usePlannedWork';
import { isOpenTask, isReminderTask } from '../planCardModel';
import { sortByWhen, startOfDay } from '../planDates';
import { plannedWorkWords } from '../plannedWorkWords';
import { PlanCard, fontFor } from './PlanCard';
import { PlanDoneActions } from './PlanDoneActions';
import { PlanForm, type PlanSavedInfo } from './PlanForm';
import { ScheduleAsk } from '../../scheduler/schedulePage/ScheduleAsk';
import { useScheduleGate } from '../../scheduler/schedulePage/useScheduleGate';
import { defaultScheduleForCrop } from '../../scheduler/planning/followableDefault';
import { cropNameIn } from '../../../shared/names/namesIn';
import { OwnScheduleFlow, type OwnFlow } from '../../scheduler/ownSchedule/OwnScheduleFlow';
import { OWN_WORDS } from '../../scheduler/ownSchedule/ownScheduleWords';
import { OwnScheduleLibrary } from '../../scheduler/ownSchedule/OwnScheduleLibrary';
import { takeOwnScheduleMakerRequest } from '../../scheduler/ownSchedule/makerHandoff';
import { useScheduleMechanism } from '../../../core/session/scheduleMechanism';
import { OwnWorkList } from '../../scheduler/ownSchedule/OwnWorkList';
import { useOwnWorkPlace } from '../../scheduler/ownSchedule/ownWorkPlace';
import { WORK_MAKER_WORDS } from '../../scheduler/ownSchedule/form/workMakerWords';
import { refuseTapWhileMicOpen } from '../../../shared/utils/recordingPathBusy';

export interface PlanWorkPageProps {
    farmId: string | null;
    userId: string | null;
    /** Absent = the app's chosen language (the language context). */
    language?: string | null;
    crops: CropProfile[];
    farmerProfile: FarmerProfile;
    /** The primary owner or a holder of PlanWork or AssignWork: the form and the whole list. */
    mayPlan: boolean;
    /** The primary owner or a holder of AssignWork: the people are offered. */
    mayAssign: boolean;
    /** Lane L8c-3 - the PRIMARY account holder: the only one who may reopen a done task (the server decides). */
    isPrimaryOwner?: boolean;
    /** Lane L8c-3 - "काम झालं" on handed-out work: opens the recording on the task's plot(s). */
    onStartDone?: (task: LocalPlannedWork) => 'opened' | 'waiting';
    /**
     * spec: plr-d10 lane SCH-OWN-b (founder D-88 = 2, D-132 Q1 = 1) - this seat may make and change a person's own schedule (the owner or a holder of
     * ScheduleTemplates, from the server's authorities; absent = no, fail closed). The maker and the library of his own schedules are drawn ONLY for such a
     * seat - no card, no control, nothing greyed for anyone else - whether or not it may plan work.
     */
    mayMakeOwnSchedule?: boolean;
    onBack: () => void;
    /** Opens the conflict page (route `offline-conflicts`). */
    onOpenConflicts: () => void;
    /** Injected so the day never looks stale and tests are stable. */
    today?: Date;
    understand?: (audio: AudioData) => Promise<PlanSpeechResult>;
    /** Injected for tests; absent = the server, then the list kept on the phone. */
    loadAssigneeList?: (userId: string, farmId: string) => Promise<AssigneeList>;
}

const NO_ASSIGNEES: readonly PlannedWorkAssigneeDto[] = [];

export const PlanWorkPage: React.FC<PlanWorkPageProps> = ({
    farmId, userId, language: languageProp, crops, farmerProfile, mayPlan, mayAssign, isPrimaryOwner = false, onStartDone, mayMakeOwnSchedule = false, onBack, onOpenConflicts, today: todayProp, understand, loadAssigneeList,
}) => {
    const contextLanguage = useOptionalLanguage()?.language;
    const language = languageProp ?? contextLanguage;
    const words = plannedWorkWords(language);
    const today = useMemo(() => startOfDay(todayProp ?? new Date()), [todayProp]);
    const { items, parked, loaded, reload } = usePlannedWork(farmId);
    const [assignees, setAssignees] = useState<AssigneeList>({ assignees: [], source: 'none', receivedAtUtc: null });
    const [banner, setBanner] = useState<string | null>(null);
    // After a work is saved the form folds away so the new card is right there under the confirmation; one button opens it again.
    const [formOpen, setFormOpen] = useState(true);
    const sentSeen = useRef(new Set<string>());
    // spec: plr-d10 lane SCH-GATE-b (D-83 = 1, open point 9 (b)) - the ask stands in front of the new-planning FORM only: for a CHOSEN plot
    // whose state says NeedsSchedule. Farm-wide work, a place not yet chosen, the list of handed-out work and "काम झालं" are never asked.
    const gate = useScheduleGate();
    const [place, setPlace] = useState<{ plotIds: readonly string[]; whole: boolean }>({ plotIds: [], whole: false });
    const onPlaceChanged = useCallback((next: { plotIds: readonly string[]; whole: boolean }) => setPlace(next), []);
    // spec: plr-d10 lane SCH-OWN-b (Q1 = 1: the maker is entered ONLY from planning) - the screens that replace the page body while he makes or looks at one of
    // his own schedules. The शेड्यूल page's live button only asks to come here (`makerHandoff`); a seat that may not make ignores the ask (fail closed).
    const [ownFlow, setOwnFlow] = useState<OwnFlow | null>(null);
    const [ownFromSchedulePage, setOwnFromSchedulePage] = useState(false);
    // UI-4 (D-146): the own-schedule card is the SECOND item and closed until he taps it; the hand-off from the schedule tab opens it by itself.
    const [ownOpen, setOwnOpen] = useState(false);
    useEffect(() => {
        const request = takeOwnScheduleMakerRequest();
        if (!request || !mayMakeOwnSchedule) return;
        setOwnFlow({ page: 'start', cropId: request.cropId });
        setOwnFromSchedulePage(true);
        setOwnOpen(true);
    }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, on arrival
    const ownLanguage = language === 'en' ? 'en' : 'mr';
    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (slice 4) - for a farm the schedule mechanism is switched ON for (the server's last word; off and
    // unknown = today's page, nothing new), a seat that may make his own schedule also gets "माझं शेड्यूल" of ONE plot-season: the plot chosen in the form's
    // own crop -> plot selector (CTX-1), else the farm's only plot. Its "काम जोडा" / "बदला" open the same maker, one work at a time.
    const mechanismOn = useScheduleMechanism(farmId);
    const allPlotIds = useMemo(() => crops.flatMap(c => c.plots.map(p => p.id)), [crops]);
    // The plot last opened in the maker stays the card's plot when he comes back (the form below starts empty again after the maker closes).
    const [lastWorkPlotId, setLastWorkPlotId] = useState<string | null>(null);
    const workPlotId = !place.whole && place.plotIds.length === 1 ? place.plotIds[0] : lastWorkPlotId ?? (allPlotIds.length === 1 ? allPlotIds[0] : null);
    const ownWork = useOwnWorkPlace(mechanismOn && mayMakeOwnSchedule ? farmId : null, workPlotId, crops);

    // The people he may hand work to: the server's list, kept on the phone for the times there is no net.
    useEffect(() => {
        if (!mayPlan || !mayAssign || !farmId || !userId) return;
        let live = true;
        void (loadAssigneeList ?? loadAssignees)(userId, farmId).then(list => { if (live) setAssignees(list); });
        return () => { live = false; };
    }, [mayPlan, mayAssign, farmId, userId, loadAssigneeList]);

    // Opening the list: "पाहिलं" once for each task handed to him. The outbox key (`plannedwork.seen:<id>`) makes a repeat the same change.
    useEffect(() => {
        if (!loaded || !farmId || !userId) return;
        const fresh = items.filter(t => t.assigneeUserId === userId && !isReminderTask(t, userId) && t.status === 'Assigned' && !t.refused
            && !(t.source === 'queue' && t.ownItemId) // slice 6: a plan of his own work still on this phone is not on the server yet
            && !t.pendingSteps.includes('seen') && !parked.has(t.id) && !sentSeen.current.has(t.id));
        if (fresh.length === 0) return;
        fresh.forEach(t => sentSeen.current.add(t.id));
        void Promise.all(fresh.map(t => PlannedWorkCommands.seen(t.id, farmId))).then(() => reload()).catch(() => undefined);
    }, [loaded, items, parked, farmId, userId, reload]);

    const nameOf = useCallback((id: string | null): { name: string | null; role: string | null } => {
        const found = id ? assignees.assignees.find(a => a.userId === id) : undefined;
        return { name: found?.displayName ?? null, role: found?.role ?? null };
    }, [assignees.assignees]);

    const plotName = useMemo(() => {
        const map = new Map<string, string>();
        crops.forEach(c => c.plots.forEach(p => map.set(p.id, p.name)));
        return map;
    }, [crops]);
    const whereOf = (task: LocalPlannedWork): string => {
        if (task.scope === 'Farm' || task.scope === 'Unspecified') return words.scope[task.scope];
        const named = task.plotIds.map(id => plotName.get(id)).filter((n): n is string => !!n);
        return named.length > 0 ? named.join(', ') : words.scope[task.scope];
    };

    const accept = async (task: LocalPlannedWork) => {
        if (!farmId) return;
        await PlannedWorkCommands.accept(task.id, farmId);
        await reload();
    };

    const shown = useMemo(() => {
        // Lane L8c-4 fix 1 (L002): a non-planner also sees his OWN refused creates here (and only here), so a refusal is never silent (P10).
        const visible = mayPlan ? items : items.filter(t => (t.assigneeUserId !== null && t.assigneeUserId === userId && !isReminderTask(t, userId))
            || (t.refused && (t.createdByUserId ?? userId) === userId));
        const open = sortByWhen(visible.filter(isOpenTask));
        return [...open, ...sortByWhen(visible.filter(t => !isOpenTask(t)))];
    }, [items, mayPlan, userId]);

    // The chosen plots to ask about, with the crop that decides what can be offered; a plot the phone has nothing to offer for is not asked.
    const askAbout = useMemo(() => {
        if (!mayPlan || !formOpen || place.whole) return [];
        const out: Array<{ plotId: string; cropId: string; cropName: string; label: string }> = [];
        for (const plotId of place.plotIds) {
            const crop = crops.find(c => c.plots.some(p => p.id === plotId));
            const plot = crop?.plots.find(p => p.id === plotId);
            if (!crop || !plot || !gate.needsSchedule(plotId) || !defaultScheduleForCrop(crop.name)) continue;
            out.push({ plotId, cropId: crop.id, cropName: crop.name, label: `${cropNameIn(crop.name, language === 'en' ? 'en' : 'mr', crop.masterId)} · ${plot.name}` });
        }
        return out;
    }, [mayPlan, formOpen, place, crops, gate, language]);

    const saved = (info: PlanSavedInfo) => {
        setBanner(info.reminder || !info.assignedTo ? words.remindedDone : words.assignedDone(info.assignedTo));
        setFormOpen(false);
        void reload();
    };

    if (ownFlow && mayMakeOwnSchedule && farmId) {
        return (
            <div onClickCapture={refuseTapWhileMicOpen} className="space-y-3 px-3 pb-6 pt-3" style={{ fontFamily: fontFor(language) }} data-testid="plan-work" data-can-plan={mayPlan ? 'yes' : 'no'} data-own-schedule={ownFlow.page}>
                <OwnScheduleFlow flow={ownFlow} setFlow={next => { setOwnFlow(next); if (!next) setOwnFromSchedulePage(false); }} farmId={farmId} userId={userId}
                    language={ownLanguage} crops={crops} farmerProfile={farmerProfile} understand={understand}
                    onLeave={() => { if (ownFromSchedulePage) onBack(); else { setOwnFlow(null); setOwnFromSchedulePage(false); } }}
                    onSaved={note => setBanner(note)} />
            </div>
        );
    }

    return (
        // Voice repair round 2 (4 Dec): while a mic on this page is open, no tap outside the recorder leaves or replaces it.
        <div onClickCapture={refuseTapWhileMicOpen} className="space-y-3 px-3 pb-6 pt-3" style={{ fontFamily: fontFor(language) }} data-testid="plan-work" data-can-plan={mayPlan ? 'yes' : 'no'}>
            <div className="flex items-center gap-2">
                <button type="button" onClick={onBack} data-testid="plan-back" data-mic-exit aria-label={words.back}
                    className="inline-flex min-h-[52px] shrink-0 items-center gap-2 rounded-full border border-stone-300 bg-white pl-2 pr-5 text-stone-800 shadow-md active:scale-95">
                    <span className="grid h-9 w-9 place-items-center rounded-full bg-stone-100"><ArrowLeft size={22} strokeWidth={2.75} aria-hidden="true" /></span>
                    <span className="text-[17px] font-extrabold">{words.back}</span>
                </button>
                <h3 className="m-0 min-w-0 flex-1 text-[20px] font-extrabold leading-tight text-stone-900" data-testid="plan-title">{mayPlan ? words.planTitle : words.mineTitle}</h3>
            </div>

            {banner && <div role="status" data-testid="plan-banner" className="rounded-2xl border-2 border-emerald-600 bg-emerald-50 p-3 text-[15px] font-extrabold text-emerald-900">{banner}</div>}

            {mayPlan && farmId && (
                <>
                    {!formOpen && (
                        <button type="button" onClick={() => { setFormOpen(true); setBanner(null); }} data-testid="plan-new"
                            className="flex min-h-[56px] w-full items-center justify-center gap-2 rounded-2xl border-2 border-[#1448E6] bg-white text-[18px] font-extrabold text-[#1448E6] active:scale-[0.98]">
                            <Plus size={22} strokeWidth={3} aria-hidden="true" />{words.moreWork}
                        </button>
                    )}
                    {formOpen && askAbout.map(a => (
                        <ScheduleAsk key={a.plotId} cropName={a.cropName} plotId={a.plotId} plotLabel={a.label} where="planning" language={language}
                            mayMakeOwn={mayMakeOwnSchedule} onMakeOwn={() => setOwnFlow({ page: 'start', cropId: a.cropId })} />
                    ))}
                    {formOpen && (
                        <PlanForm farmId={farmId} userId={userId} language={language} crops={crops} farmerProfile={farmerProfile}
                            mayAssign={mayAssign} assignees={mayAssign ? assignees.assignees : NO_ASSIGNEES} assigneesFromCache={assignees.source === 'cache'}
                            today={today} understand={understand} onSaved={saved} onPlaceChanged={onPlaceChanged} saveHeld={askAbout.length > 0} mayAdvise={mayPlan} />
                    )}
                </>
            )}

            {mechanismOn && mayMakeOwnSchedule && farmId && (
                <section data-testid="own-work-section">
                    {ownWork.place
                        ? <OwnWorkList place={ownWork.place} language={ownLanguage} onOpenConflicts={onOpenConflicts}
                            planning={mayPlan ? { mayAssign, assignees: mayAssign ? assignees.assignees : NO_ASSIGNEES, myUserId: userId ?? null } : undefined}
                            onAdd={() => { const p = ownWork.place; if (p) { setLastWorkPlotId(p.plotId); setOwnFlow({ page: 'work', place: p, taskKey: null }); } }}
                            onEdit={taskKey => { const p = ownWork.place; if (p) { setLastWorkPlotId(p.plotId); setOwnFlow({ page: 'work', place: p, taskKey }); } }} />
                        : ownWork.reason !== 'loading' && (
                            // "Only when" parts never vanish: the card says when it works (one plot chosen, its season on the phone).
                            <div className="rounded-3xl border-2 border-amber-300 bg-amber-50 p-3.5" data-testid="own-work-waiting">
                                <b className="block text-[18px] font-extrabold leading-tight text-amber-950">{WORK_MAKER_WORDS[ownLanguage].makerTitle}</b>
                                <span className="mt-0.5 block text-[14px] font-bold leading-snug text-stone-700">{ownWork.reason === 'noSeason' ? WORK_MAKER_WORDS[ownLanguage].noSeason : WORK_MAKER_WORDS[ownLanguage].noPlot}</span>
                            </div>
                        )}
                </section>
            )}

            {mayMakeOwnSchedule && farmId && (
                <section data-testid="own-door-section">
                    <button type="button" onClick={() => setOwnOpen(o => !o)} aria-expanded={ownOpen} data-testid="own-door" data-open={ownOpen ? 'yes' : 'no'}
                        className="flex min-h-[72px] w-full items-center gap-3 rounded-3xl border-2 border-amber-300 bg-amber-50 p-3.5 text-left active:scale-[0.99]">
                        <span className="grid h-[48px] w-[48px] shrink-0 place-items-center rounded-full bg-amber-700 text-white"><Sprout size={26} aria-hidden="true" /></span>
                        <span className="min-w-0 flex-1">
                            <span className="block text-[19px] font-extrabold leading-tight text-stone-900">{OWN_WORDS[ownLanguage].doorTitle}</span>
                            <span className="block text-[14px] font-bold text-stone-700">{OWN_WORDS[ownLanguage].doorSub}</span>
                        </span>
                        {ownOpen ? <ChevronDown size={24} className="shrink-0 text-amber-800" aria-hidden="true" /> : <ChevronRight size={24} className="shrink-0 text-amber-800" aria-hidden="true" />}
                    </button>
                    {ownOpen && (
                        <div className="mt-2">
                            <OwnScheduleLibrary farmId={farmId} language={ownLanguage} crops={crops} farmerProfile={farmerProfile}
                                onMake={() => setOwnFlow({ page: 'start', cropId: null })} onOpen={chainId => setOwnFlow({ page: 'detail', chainId })} />
                        </div>
                    )}
                </section>
            )}

            <section data-testid={mayPlan ? 'plan-list' : 'plan-mine'}>
                {mayPlan && <h4 className="m-0 mb-2 text-[17px] font-extrabold text-stone-800">{words.list} <span className="text-[13px] font-bold text-stone-600">({shown.length})</span></h4>}
                {shown.length === 0 && <p className="m-0 text-[14px] font-semibold text-stone-600" data-testid="plan-empty">{mayPlan ? words.empty : words.emptyMine}</p>}
                <ul className="m-0 space-y-2 p-0">
                    {shown.map(task => {
                        const who = nameOf(task.assigneeUserId);
                        const parkedStep = parked.get(task.id);
                        const mine = task.assigneeUserId !== null && task.assigneeUserId === userId;
                        const canAccept = mine && !task.refused && !isReminderTask(task, userId) && (task.status === 'Assigned' || task.status === 'Seen')
                            && !task.pendingSteps.includes('accept') && !(parkedStep && parkedStep.verb === 'accept');
                        return (
                            <PlanCard key={task.id} task={task} today={today} me={userId} language={language} whereText={whereOf(task)}
                                assigneeName={who.name} assigneeRole={who.role}
                                makerName={task.createdByUserId && task.createdByUserId === userId ? words.you : nameOf(task.createdByUserId).name}
                                parked={parkedStep} onOpenConflicts={onOpenConflicts} plotNames={plotName}
                                actions={(
                                    <>
                                        {task.sourceKind === 'Spoken' && !task.refused && isReminderTask(task, userId) && isOpenTask(task) && farmId && (
                                            // Lane L8c-4 (D-78 = 1): a reminder made from what he said is removed with ONE tap (it is cancelled, never deleted).
                                            <button type="button" data-testid={`plan-remove-${task.id}`} onClick={() => { void PlannedWorkCommands.cancel(task.id, farmId).then(() => reload()); }}
                                                className="min-h-[48px] rounded-full border-2 border-stone-400 bg-white px-5 text-[15px] font-extrabold text-stone-800 active:scale-95">{words.removeSpoken}</button>
                                        )}
                                        {canAccept && (
                                            <button type="button" data-testid={`plan-accept-${task.id}`} onClick={() => { void accept(task); }}
                                                className="min-h-[48px] rounded-full bg-[#1448E6] px-5 text-[15px] font-extrabold text-white active:scale-95">{words.accept}</button>
                                        )}
                                        <PlanDoneActions task={task} me={userId} words={words} isPrimaryOwner={isPrimaryOwner} parked={parkedStep}
                                            onStartDone={onStartDone} onQueued={() => { void reload(); }} onNote={setBanner} />
                                    </>
                                )} />
                        );
                    })}
                </ul>
            </section>
        </div>
    );
};

export default PlanWorkPage;
