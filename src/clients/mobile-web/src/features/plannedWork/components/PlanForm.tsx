/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane L8c-2; founder D-24, D-24a, D-24c, D-26, D-29, D-30, TAP-1, CTX-1, R15) -
 * "कामाचे नियोजन": the form, ported from the 25 Oct preview (`postVoiceResult/PlanWork.tsx`) onto the real task record.
 *
 *   1. काम काय आहे?   the mic FIRST (the log's own recorder, `PlanMic`); what he says is understood by the log's own parse and the
 *                     first planned item fills the work and the "when" cue; with none, his words fill the box. Then "बोलता येत
 *                     नसेल तर इथे लिहा" (the box is always there: voice first, never voice only), then the five work chips.
 *   2. कुठे?          THE crop -> plot selector the log flow uses (`CropSelector`, layout stepper; rule CTX-1): several plots,
 *                     "संपूर्ण शेत" alone. The form asks; a place left unchosen blocks the button (D-30: only speech may save
 *                     "अजून ठरवलेलं नाही", and that is not this form).
 *   3. कधी?           आज / उद्या / 8 दिवसांनी / तारीख निवडा, or तारीख ठरलेली नाही: या आठवड्यात / या महिन्यात / जमेल तेव्हा.
 *   4. कोणाला?        "स्वतः", "फक्त आठवण", and - only for the primary owner or an AssignWork holder - the people the server listed.
 *   5. तपशील          प्रमाण, मजुरी / कसं करायचं (words only), सूचना; for a मुकादम also the "टीम" words and "किती जण".
 *
 * Nothing here makes a हजेरी, a wage or a cost (P4). The task goes to the outbox through `PlannedWorkCommands.create` and works
 * with no net; the server decides who may do what (D-26). A task made here is `PlanForm`, whether he spoke or typed; the form keeps
 * no audio of its own and sends no voice reference (R15).
 *
 * spec: plr-d10-schedule-approved-spec-2026-11-23 + its approved drawing - once he has spoken, कुठे / कधी / कोणाला carry the card's
 * marks (`planHeard.ts`).
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (G33, phone half) - the parse also sends his own words for the place and the person,
 * and a number of people he said (the server keeps each only when his words held it). A plot or a person is chosen only when exactly one
 * fits (`planHeardMatch.ts`, CTX-1); otherwise his words stand on the row and he chooses. "संपूर्ण शेत" said plainly chooses the
 * selector's own whole-farm card, where the selector offers one; speech owns only what it put there itself (`planPlace.ts`). "किती
 * माणसं" is drawn only when a number was heard, and is never counted from names. The place and person WORDS are shown here only: the
 * saved task has no field for them.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import type { AudioData, CropProfile, FarmerProfile } from '../../../types';
import CropSelector from '../../context/components/CropSelector';
import { STEPPER_LABELS } from '../../logs/components/entry/entryWords';
import { resolveDueDate } from '../../../core/domain/dueDateResolver';
import { idGenerator } from '../../../core/domain/services/IdGenerator';
import type { PlannedWorkAssigneeDto } from '../../../infrastructure/api/plannedWorkDtos';
import type { PlannedWorkPayModeName } from '../../../infrastructure/storage/plannedWorkRow';
import { PlannedWorkCommands, type CreatePlannedWorkInput } from '../data/plannedWorkCommands';
import { understandPlanSpeech, type PlanSpeechResult } from '../data/planVoice';
import { pickForDate, toIso, whenFields, type WhenPick } from '../planDates';
import { daySaid, planRowMark, type FilledDay, type PlanRowMark } from '../planHeard';
import { matchAssigneeWords, matchPlaceWords, saysWholeFarm } from '../planHeardMatch';
import { NO_PLACE, WHOLE_FARM, isChosen, placeAfterSpeech, placeIdOf, type NamedPlace, type PlanPlace } from '../planPlace';
import { useOptionalFarmContext } from '../../../core/session/FarmContext';
import { plotsOnlyOnFarm, useStoredAccessScopes } from '../../../core/session/storedFarmScope';
import { plannedWorkWords } from '../plannedWorkWords';
import { fontFor } from './PlanCard';
import { PlanAssigneeChips, sameChoice, type AssigneeChoice } from './PlanAssigneeChips';
import { PlanChip, PlanQuestion, PlanRow } from './PlanChip';
import { PlanCountRow, PlanSaidLine } from './PlanHeardRows';
import { PlanMic } from './PlanMic';
import { ScheduleAdviceCard } from './ScheduleAdviceCard';
import { nothingHeardLine } from '../../voice/components/recorder/recorderWords';

/** The server's role name of the seat the crew fields are for (display only; the server decides). */
const CREW_ROLE = 'Mukadam';

/** The most the server takes in each box (the zod twin of `plannedwork.create`): longer words are never cut for him, they block the button. */
export const LIMITS = { title: 200, crewText: 100, quantityText: 200, note: 1000, headcountDigits: 3 } as const;

const PAY_ORDER: readonly PlannedWorkPayModeName[] = ['Cash', 'Daily', 'Contract', 'Later'];

export interface PlanSavedInfo {
    reminder: boolean;
    /** The person's name as entered, when the work went to another person. */
    assignedTo: string | null;
}

export interface PlanFormProps {
    farmId: string;
    /** The signed-in person's user id (for "स्वतः"). */
    userId: string | null;
    language: string | null | undefined;
    crops: CropProfile[];
    farmerProfile: FarmerProfile;
    /** The primary owner or a holder of AssignWork - from the server's authorities, never a label. */
    mayAssign: boolean;
    assignees: readonly PlannedWorkAssigneeDto[];
    assigneesFromCache?: boolean;
    /** The farm-local day; injected so tests are stable. */
    today: Date;
    /** Understands what he said. Absent = the log's own pipeline (`understandPlanSpeech`). */
    understand?: (audio: AudioData) => Promise<PlanSpeechResult>;
    onSaved: (info: PlanSavedInfo) => void;
    /**
     * spec: plr-d10 lane SCH-GATE-b (D-83 = 1, open point 9 (b)) - told every time the chosen place changes: the plots chosen, or the whole
     * farm. The page in front of the form uses it to ask "आधी शेड्यूल निवडा" for a chosen plot that needs a schedule. Absent = nobody listens.
     */
    onPlaceChanged?: (place: { plotIds: readonly string[]; whole: boolean }) => void;
    /** While true the work cannot be saved (the ask in front of the form is standing); nothing else about the form changes. */
    saveHeld?: boolean;
    /**
     * spec: plr-d10 lane SCH-ADV - this seat may plan (the primary owner or a holder of PlanWork / AssignWork, from the server's authorities,
     * never a label): the card "तुमची शेड्यूल ... काय सांगतात" is offered. Absent / false = no card and no request (the server refuses anyone
     * else anyway). The card is advice only; nothing in it is ever copied into the saved task (D-24d).
     */
    mayAdvise?: boolean;
}

type VoiceState = 'idle' | 'working' | 'offline' | 'failed' | 'nothingHeard';

/** The last recording that was understood: what the rows quote and mark. */
interface Spoken {
    /** His words as the parse heard them ('' = none). */
    said: string;
    /** The day those words held (null = none). */
    day: FilledDay | null;
    /** His words for the place, and the one plot or whole farm they name (id null = neither). Null = no place words came. */
    place: { words: string; id: string | null } | null;
    /** A planned item was read from his words and held no place, so the drawing's "जागा सांगितली नाही" is true. */
    placeNotSaid: boolean;
    person: { words: string; choice: AssigneeChoice } | null;
    /** The number of people this recording held (null = none). */
    count: number | null;
    /** Whether the "किती माणसं" row is drawn: a number was heard, or he has since typed over one. */
    countRow: boolean;
}

/** After a recording with nothing in it, no line about an earlier one stays on the screen; what that one filled keeps its mark. */
const unquoted = (s: Spoken): Spoken => ({ ...s, said: '', placeNotSaid: false, place: s.place && { ...s.place, words: '' }, person: s.person && { ...s.person, words: '' } });

export const PlanForm: React.FC<PlanFormProps> = ({
    farmId, userId, language, crops, farmerProfile, mayAssign, assignees, assigneesFromCache, today, understand, onSaved, onPlaceChanged, saveHeld = false, mayAdvise = false,
}) => {
    const words = plannedWorkWords(language);
    const font = fontFor(language);
    const [work, setWork] = useState('');
    // The selector's selection and step, controlled here. The ref holds it as it is NOW, for the answer that arrives after he has tapped.
    const [place, setPlace] = useState<PlanPlace>(NO_PLACE);
    const placeNow = useRef<PlanPlace>(NO_PLACE);
    const putPlace = useCallback((next: PlanPlace) => { placeNow.current = next; setPlace(next); }, []);
    const { crops: cropIds, plots: plotsByCrop } = place;
    // The selector offers "संपूर्ण शेत" to every seat but one limited to chosen plots (F03); speech may choose only what it offers.
    const farmCtx = useOptionalFarmContext();
    const farmOffered = !plotsOnlyOnFarm(useStoredAccessScopes(), farmCtx?.currentFarmId, farmCtx?.currentFarm);
    const [whenPick, setWhenPick] = useState<WhenPick>(null);
    const [dateText, setDateText] = useState('');
    const [assignee, setAssignee] = useState<AssigneeChoice>(null);
    const [qty, setQty] = useState('');
    const [pay, setPay] = useState<PlannedWorkPayModeName | null>(null);
    const [note, setNote] = useState('');
    const [crewText, setCrewText] = useState('');
    const [headcount, setHeadcount] = useState('');
    const [voice, setVoice] = useState<VoiceState>('idle');
    const [spoken, setSpoken] = useState<Spoken | null>(null);
    const [saving, setSaving] = useState(false);
    const [failed, setFailed] = useState(false);
    const alive = useRef(true);
    useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
    // What on the form was put there by speech and not by his own tap or typing: a later recording takes that back unless it names it
    // again. For the place it is the ONE plot (or the whole farm) speech put there, whatever he taps beside it.
    const bySpeech = useRef<{ place: string | null; person: boolean; count: boolean }>({ place: null, person: false, count: false });
    // The people this seat may hand work to, as they are when the answer comes (the list can arrive while he speaks).
    const team = useRef<readonly PlannedWorkAssigneeDto[]>([]);
    useEffect(() => { team.current = mayAssign ? assignees : []; }, [mayAssign, assignees]);

    const whole = cropIds.includes(WHOLE_FARM);
    const plotIds = [...new Set(Object.values(plotsByCrop).flat())];
    const placeChosen = whole || plotIds.length > 0;
    // spec: plr-d10 lane SCH-GATE-b - the page in front of the form hears which place is chosen (keyed, so it hears a change only once).
    const placeKey = `${whole ? 'W' : 'P'}:${plotIds.join('|')}`;
    useEffect(() => { onPlaceChanged?.({ plotIds, whole }); }, [placeKey]); // eslint-disable-line react-hooks/exhaustive-deps
    const when = whenFields(whenPick, dateText, today);
    // "ऐकलं" only while what is on the form is still what his words named: that day, that one plot (or the farm), that person, that number.
    const dayHeard = !!spoken?.day && !!when && spoken.day.plannedDate === when.plannedDate && spoken.day.looseWhen === when.looseWhen;
    const placeHeard = spoken?.place?.id === WHOLE_FARM ? whole : !whole && plotIds.length === 1 && plotIds[0] === spoken?.place?.id;
    const personHeard = sameChoice(assignee, spoken?.person?.choice ?? null);
    const people = Number.parseInt(headcount, 10);
    const markOf = (filled: boolean, heard = false): PlanRowMark | null => (spoken ? planRowMark(filled, heard) : null);
    const markWords: Record<PlanRowMark, string> = { heard: words.markHeard, say: words.markSay, change: words.markChange };
    const saidLine = (said: string, ask: string | null): string => `${words.heard}: “${said}”${ask ? ` · ${ask}` : ''}`;
    // spec: plr-d10 lane SCH-ADV - the question the advice card asks once the work, ONE plot and the day are there (the server reads one
    // plot's schedules; the whole farm or several plots ask nothing). Only the plain words and the day go to the server; the result never comes back here.
    const adviceWords = work.trim();
    const advicePlot = !whole && plotIds.length === 1 ? plotIds[0] : null;
    const advicePlannedDate = when?.plannedDate;
    const adviceLoose = when?.looseWhen;
    const adviceAsk = useMemo(() => (
        mayAdvise && userId && advicePlot && adviceWords.length >= 2 && (advicePlannedDate || adviceLoose)
            ? { farmId, plotId: advicePlot, userId, words: adviceWords, plannedDate: advicePlannedDate, looseWhen: adviceLoose }
            : null
    ), [mayAdvise, userId, farmId, advicePlot, adviceWords, advicePlannedDate, adviceLoose]);

    const person = assignee?.kind === 'person' ? assignees.find(a => a.userId === assignee.userId) ?? null : null;
    // Display only (the server decides): the crew fields open for a chosen person whose seat the server lists as मुकादम.
    const crewFields = person?.role === CREW_ROLE;
    const reminder = assignee !== null && assignee.kind !== 'person';

    // Over a limit the server would refuse the task for good after it was queued: say so now, cut nothing.
    const over = ((): { box: string; max: number } | null => {
        if (work.trim().length > LIMITS.title) return { box: words.what, max: LIMITS.title };
        if (crewFields && crewText.trim().length > LIMITS.crewText) return { box: words.crew, max: LIMITS.crewText };
        if (qty.trim().length > LIMITS.quantityText) return { box: words.quantity, max: LIMITS.quantityText };
        if (note.trim().length > LIMITS.note) return { box: words.note, max: LIMITS.note };
        return null;
    })();
    const ready = work.trim().length >= 2 && placeChosen && when !== null && assignee !== null && over === null && !saving && !saveHeld;

    const hear = useCallback(async (audio: AudioData) => {
        setVoice('working');
        const result = await (understand ?? ((a: AudioData) => understandPlanSpeech(a, { crops, profile: farmerProfile })))(audio);
        if (!alive.current) return;
        if (!result.ok) {
            setVoice(result.reason);
            // Nothing was heard in THIS recording: an earlier one's quote must not stand beside that line (what it filled stays).
            if (result.reason === 'nothingHeard') setSpoken(s => s && unquoted(s));
            return;
        }
        setVoice('idle');
        // `words` is only what was heard as words (empty = none); `transcript` can fall back to the task's title, which is not a quote.
        const said = result.speech.words ?? result.speech.transcript;
        setWork(result.speech.title);
        let day: FilledDay | null = null;
        if (result.speech.dueHint) {
            const iso = resolveDueDate(result.speech.dueHint, toIso(today));
            const filled: { pick: WhenPick; dateText: string } | null = iso ? pickForDate(iso, today)
                : /आठवड्यात|week/i.test(result.speech.dueHint) ? { pick: 'Week', dateText: '' }
                    : /महिन्यात|month/i.test(result.speech.dueHint) ? { pick: 'Month', dateText: '' }
                        : null;
            if (filled) {
                setWhenPick(filled.pick);
                setDateText(filled.dateText);
                const fields = whenFields(filled.pick, filled.dateText, today);
                if (fields && daySaid(said, result.speech.dueHint, fields)) day = fields;
            }
        }
        // CTX-1: a plot or a person is chosen only when exactly one fits. What an earlier recording chose or filled is taken back
        // unless this one names it too: nothing stands on this plan that was not heard in it or entered by his own hand.
        const heard = result.speech.heard ?? {};
        const earlier = bySpeech.current;
        const named: NamedPlace | null = heard.placeWords
            ? matchPlaceWords(heard.placeWords, crops) ?? (farmOffered && saysWholeFarm(heard.placeWords) ? 'farm' : null)
            : null;
        const after = placeAfterSpeech(placeNow.current, earlier.place, named);
        putPlace(after.place);
        const choice = heard.assigneeWords ? matchAssigneeWords(heard.assigneeWords, team.current, userId) : null;
        if (choice || earlier.person) setAssignee(choice);
        // A number longer than the server takes is not put in the box (it is never cut to fit).
        const count = heard.headcount !== undefined && String(heard.headcount).length <= LIMITS.headcountDigits ? heard.headcount : null;
        if (count !== null || earlier.count) setHeadcount(count === null ? '' : String(count));
        bySpeech.current = { place: after.bySpeech, person: !!choice, count: count !== null };
        setSpoken(before => ({
            said, day, count,
            countRow: count !== null || (!earlier.count && !!before?.countRow),
            place: heard.placeWords ? { words: heard.placeWords, id: named ? placeIdOf(named) : null } : null,
            // Not claimed when the server took the place off, or when no planned item was found (the box then holds his words themselves).
            placeNotSaid: !heard.placeWords && !result.speech.placeNotKept && !!said && said !== result.speech.title,
            person: heard.assigneeWords ? { words: heard.assigneeWords, choice } : null,
        }));
    }, [understand, crops, farmerProfile, today, userId, farmOffered, putPlace]);
    // The phone itself judged a recording silent: its card stands alone - no line or quote of an earlier one (what that filled stays).
    const heardNothing = useCallback(() => { setVoice('idle'); setSpoken(s => s && unquoted(s)); }, []);

    const submit = async () => {
        if (!ready || when === null || assignee === null) return;
        setSaving(true);
        setFailed(false);
        const toPerson = assignee.kind === 'person' ? assignee.userId : assignee.kind === 'self' ? userId ?? undefined : undefined;
        // A number is sent only from a box he saw, and only with a person: the server keeps none for "फक्त आठवण".
        const countSeen = crewFields || !!spoken?.countRow;
        const input: CreatePlannedWorkInput = {
            plannedWorkId: idGenerator.generate(),
            farmId,
            title: work.trim(),
            scope: whole ? 'Farm' : plotIds.length === 1 ? 'Plot' : 'MultiPlot',
            plotIds: whole ? undefined : plotIds,
            ...when,
            assigneeUserId: toPerson,
            crewText: crewFields ? crewText.trim() || undefined : undefined,
            expectedHeadcount: countSeen && toPerson && people > 0 ? people : undefined,
            quantityText: qty.trim() || undefined,
            payMode: pay ?? undefined,
            note: note.trim() || undefined,
            sourceKind: 'PlanForm',
            recordedOn: toIso(today),
        };
        try {
            await PlannedWorkCommands.create(input);
        } catch {
            if (alive.current) { setFailed(true); setSaving(false); }
            return;
        }
        if (!alive.current) return;
        onSaved({ reminder, assignedTo: person?.displayName ?? null });
        setWork(''); putPlace(NO_PLACE); setWhenPick(null); setDateText(''); setAssignee(null);
        setQty(''); setPay(null); setNote(''); setCrewText(''); setHeadcount(''); setSpoken(null); setVoice('idle');
        bySpeech.current = { place: null, person: false, count: false };
        setSaving(false);
    };

    return (
        <section className="space-y-3.5 rounded-3xl border-2 border-[#1448E6]/30 bg-white p-3.5" data-testid="plan-form" style={{ fontFamily: font }}>
            <h4 className="m-0 text-[19px] font-extrabold text-[#1448E6]">{words.newWork}</h4>

            <div>
                <PlanQuestion>{words.q1}</PlanQuestion>
                <PlanMic onAudio={audio => { void hear(audio); }} onProcessingStart={() => setVoice('working')} onNothingHeard={heardNothing} disabled={voice === 'working'} />
                {voice === 'working' && <p className="m-0 mt-1 text-[13px] font-bold text-stone-700" role="status" data-testid="plan-voice-working">{words.understanding}</p>}
                {voice === 'offline' && <p className="m-0 mt-1 text-[13px] font-bold text-amber-900" role="status" data-testid="plan-voice-offline">{words.voiceOffline}</p>}
                {voice === 'failed' && <p className="m-0 mt-1 text-[13px] font-bold text-amber-900" role="status" data-testid="plan-voice-failed">{words.voiceFailed}</p>}
                {voice === 'nothingHeard' && <p className="m-0 mt-1 text-[13px] font-bold text-amber-900" role="status" data-testid="plan-voice-nothing-heard">{nothingHeardLine(language)}</p>}
                {spoken?.said && <p className="m-0 mt-1 rounded-xl bg-emerald-50 px-3 py-2 text-[13px] font-bold leading-snug text-emerald-900" data-testid="plan-heard">{words.heard}: &ldquo;{spoken.said}&rdquo;</p>}
                <label htmlFor="plan-work-input" className="mb-1 mt-2 block text-[13px] font-extrabold text-stone-700">{words.typeHere}</label>
                <input id="plan-work-input" maxLength={LIMITS.title} value={work} onChange={e => setWork(e.target.value)} placeholder={words.workPh} data-testid="plan-work-input"
                    className="min-h-[52px] w-full rounded-2xl border-2 border-stone-300 bg-white px-3 text-[18px] font-bold text-stone-900 outline-none focus:border-[#1448E6]" />
                <div className="mt-2 flex flex-wrap gap-2">
                    {words.commonWork.map(c => <PlanChip key={c} on={work === c} onClick={() => setWork(c)} testId={`plan-work-${c}`}>{c}</PlanChip>)}
                </div>
            </div>

            <PlanRow name="where" testId="plan-where" question={words.q2} mark={markOf(placeChosen, placeHeard)} markWords={markWords}>
                {spoken?.place?.words && <PlanSaidLine testId="plan-said-where">{saidLine(spoken.place.words, placeChosen ? null : words.chooseSaidPlot)}</PlanSaidLine>}
                {spoken?.placeNotSaid && !placeChosen && <PlanSaidLine testId="plan-where-not-said">{words.placeNotSaid}</PlanSaidLine>}
                {/* THE crop -> plot selector (rule CTX-1): the one the log flow uses, not a second picker. */}
                <CropSelector
                    mode="log" layout="stepper" crops={crops}
                    selectedCrops={cropIds} selectedPlots={plotsByCrop}
                    onSelectionChange={(newCrops, newPlots) => {
                        putPlace({ ...placeNow.current, crops: newCrops, plots: newPlots });
                        // Taken off by his hand, speech's one is no longer speech's: if he puts it back, it is his.
                        if (bySpeech.current.place && !isChosen(placeNow.current, bySpeech.current.place)) bySpeech.current.place = null;
                    }}
                    stepper={{ step: place.step, onStepChange: step => putPlace({ ...placeNow.current, step }), labels: STEPPER_LABELS }}
                />
                {!placeChosen && <p className="m-0 mt-1 text-[12px] font-semibold text-stone-600" data-testid="plan-where-hint">{words.noWhere}</p>}
            </PlanRow>

            <PlanRow name="when" question={words.q3} mark={markOf(when !== null, dayHeard)} markWords={markWords}>
                <div className="flex flex-wrap gap-2">
                    <PlanChip on={whenPick === 'today'} onClick={() => setWhenPick('today')} testId="plan-when-today">{words.today}</PlanChip>
                    <PlanChip on={whenPick === 'tomorrow'} onClick={() => setWhenPick('tomorrow')} testId="plan-when-tomorrow">{words.tomorrow}</PlanChip>
                    <PlanChip on={whenPick === 'in8'} onClick={() => setWhenPick('in8')} testId="plan-when-in8">{words.in8}</PlanChip>
                    <PlanChip on={whenPick === 'date'} onClick={() => setWhenPick('date')} testId="plan-when-date">{words.pickDate}</PlanChip>
                </div>
                {whenPick === 'date' && (
                    <input type="date" value={dateText} min={toIso(today)} onChange={e => setDateText(e.target.value)} data-testid="plan-date-input"
                        className="mt-2 min-h-[52px] w-full rounded-2xl border-2 border-stone-300 bg-white px-3 text-[17px] font-bold text-stone-900 outline-none focus:border-[#1448E6]" />
                )}
                <p className="m-0 mb-1 mt-2.5 text-[13px] font-extrabold text-stone-700">{words.noDate}:</p>
                <div className="flex flex-wrap gap-2">
                    {(['Week', 'Month', 'Anytime'] as const).map(l => (
                        <PlanChip key={l} tone="amber" on={whenPick === l} onClick={() => setWhenPick(l)} testId={`plan-when-${l.toLowerCase()}`}>{words.looseWhen[l]}</PlanChip>
                    ))}
                </div>
            </PlanRow>

            {spoken?.countRow && (
                <PlanCountRow value={headcount} onChange={next => { bySpeech.current.count = false; setHeadcount(next); }} maxDigits={LIMITS.headcountDigits} language={language} words={words} markWords={markWords}
                    mark={people > 0 ? planRowMark(true, people === spoken.count) : null} notKept={people > 0 && assignee?.kind === 'none'} />
            )}

            <ScheduleAdviceCard ask={adviceAsk} language={language} />

            <PlanRow name="who" question={words.q4} mark={markOf(assignee !== null, personHeard)} markWords={markWords}>
                {spoken?.person?.words && <PlanSaidLine testId="plan-said-who">{saidLine(spoken.person.words, assignee ? null : words.chooseSaidPerson)}</PlanSaidLine>}
                <PlanAssigneeChips value={assignee} onChange={next => { bySpeech.current.person = false; setAssignee(next); }} mayAssign={mayAssign} assignees={assignees}
                    myUserId={userId} language={language} fromCache={assigneesFromCache} />
            </PlanRow>

            <div>
                <PlanQuestion>{words.q5}</PlanQuestion>
                <label className="mb-1 block text-[13px] font-extrabold text-stone-700" htmlFor="plan-qty">{words.quantity}</label>
                <input id="plan-qty" maxLength={LIMITS.quantityText} value={qty} onChange={e => setQty(e.target.value)} placeholder={words.qtyPh} data-testid="plan-qty"
                    className="mb-2 min-h-[48px] w-full rounded-2xl border-2 border-stone-300 bg-white px-3 text-[16px] font-bold text-stone-900 outline-none focus:border-[#1448E6]" />
                <p className="m-0 mb-1 text-[13px] font-extrabold text-stone-700">{words.pay}</p>
                <div className="mb-2 flex flex-wrap gap-2">
                    {PAY_ORDER.map(k => <PlanChip key={k} on={pay === k} onClick={() => setPay(pay === k ? null : k)} testId={`plan-pay-${k.toLowerCase()}`}>{words.payMode[k]}</PlanChip>)}
                </div>
                {pay && <p className="m-0 mb-2 text-[12px] font-semibold text-stone-600" data-testid="plan-pay-words-only">{words.payIsWordsOnly}</p>}
                {crewFields && (
                    <div className="mb-2 space-y-2 rounded-2xl bg-stone-50 p-2.5" data-testid="plan-crew-fields">
                        <label className="block text-[13px] font-extrabold text-stone-700" htmlFor="plan-crew">{words.crew}</label>
                        <input id="plan-crew" maxLength={LIMITS.crewText} value={crewText} onChange={e => setCrewText(e.target.value)} placeholder={words.crewPh} data-testid="plan-crew"
                            className="min-h-[48px] w-full rounded-2xl border-2 border-stone-300 bg-white px-3 text-[16px] font-bold text-stone-900 outline-none focus:border-[#1448E6]" />
                        {/* One box for the number: once a number was heard it is the "किती माणसं" row above. */}
                        {!spoken?.countRow && (
                            <>
                                <label className="block text-[13px] font-extrabold text-stone-700" htmlFor="plan-headcount">{words.expectedHeadcount}</label>
                                <input id="plan-headcount" inputMode="numeric" value={headcount} onChange={e => setHeadcount(e.target.value.replace(/[^0-9]/g, '').slice(0, LIMITS.headcountDigits))} data-testid="plan-headcount"
                                    className="min-h-[48px] w-full rounded-2xl border-2 border-stone-300 bg-white px-3 text-[16px] font-bold text-stone-900 outline-none focus:border-[#1448E6]" />
                            </>
                        )}
                    </div>
                )}
                <label className="mb-1 block text-[13px] font-extrabold text-stone-700" htmlFor="plan-note">{words.note}</label>
                <textarea id="plan-note" maxLength={LIMITS.note} value={note} onChange={e => setNote(e.target.value)} placeholder={words.notePh} rows={2} data-testid="plan-note"
                    className="w-full resize-none rounded-2xl border-2 border-stone-300 bg-white p-3 text-[16px] font-semibold text-stone-900 outline-none focus:border-[#1448E6]" />
            </div>

            {over && <p className="m-0 text-[13px] font-bold text-red-800" role="alert" data-testid="plan-too-long">{words.tooLong(over.box, over.max)}</p>}
            {failed && <p className="m-0 text-[13px] font-bold text-red-800" role="alert" data-testid="plan-save-failed">{words.sendFailed}</p>}
            <button type="button" disabled={!ready} onClick={() => { void submit(); }} data-testid="plan-submit"
                className="flex min-h-[58px] w-full items-center justify-center gap-2 rounded-2xl bg-[#1448E6] text-[19px] font-extrabold text-white active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-stone-200 disabled:text-stone-500">
                <Plus size={22} strokeWidth={3} aria-hidden="true" />{reminder ? words.submitRemind : words.submitAssign}
            </button>
        </section>
    );
};

export default PlanForm;
