/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I6, WP-3) — "पूर्ण शेतीचा आढावा" on real data.
 *
 * The founder-approved redesign (PLR-D9 preview), fed from the stores this page has always read: `history`
 * (the logs), `crops` (crops and plots), `tasks` (the planned-task store), the harvest store, and the farm's
 * operators. Founder, 2026-10-25: keep every real part, fix their order, make reminders the
 * to-do list. So, top to bottom, in this first-use order:
 *
 *   आजचा आढावा button (the day's records) · review inbox (verifiers, when something waits) · the whole-farm
 *   panel (today) → शेताची स्थिती (crop + plots: narrows every section below) → करायची कामे (tasks +
 *   reminders) → प्लॉटनिहाय काम (in-hand income, the day bar, one card per plot with the 8 colour-coded
 *   counts) → निरीक्षणं व नोंदी → कामाचं कॅलेंडर (week / month) → उत्पन्न आणि खर्च (+ the finance ledger).
 *
 * spec: plr-d10 (I22) — founder D-1: the आढावा strip (लक्ष द्या's preview, `AttentionStrip`) sits above the
 * sections, so what is urgent stays in sight whatever is folded. Founder D-4 (26 Oct, later than the 25 Oct
 * "fixed places"): remembered folds and section order are existing behaviour and come back
 * (`overview/useSectionLayout.ts`): first use opens शेताची स्थिती, करायची कामे and प्लॉटनिहाय काम and folds the
 * rest (their headers keep a count or a line); his folds and order are remembered after that; "क्रम बदला" moves
 * a section; शेताची स्थिती always stays first. A TEST build also shows the three-version comparison.
 * Where nothing was recorded the page says so ("—", "नोंद नाही"); no number is invented (P4). The pure adapters
 * live in `./overview/*Model.ts`.
 *
 * Lane RF (founder 2026-10-30: "a clarity of what work has been done, who has done it, when it was done, where you
 * can listen") — every piece of work on this page reads the way the voice result screen reads it (`./day/*`): who
 * (a real name - the phone holder's own name too, lane IT5; never "तुम्ही"), when, typed or spoken, the ONE status wording, ▶ only where it may be
 * offered. The money section reads the SERVER's cost ledger (`overview/useMoneyLedger.ts`), never a log's own total;
 * money this person may not see is "—" (founder D-22), and a total made from an incomplete set says so.
 *
 * Lane UI-7 (founder D-150, 2026-11-17): शेताची स्थिती is the ONE crop -> plot picker every page uses (`context/components/CropPlotPicker.tsx`; the page still
 * starts on every crop and every plot: `sel === null`), and the closed "उत्पन्न आणि खर्च" header is a dark money strip with the spent-so-far figure
 * (`overview/CostSection.tsx` `MoneyStripFace`), absent for a seat that may not see money. Folds, order and reorder are untouched (D-4).
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L1, P4, founder 16 Dec 2026) — the top of the page: the "हातात आलेलं उत्पन्न" card is GONE
 * (उत्पन्न आणि खर्च below already says it); two cards side by side replace the full-width button — the green "आज बोलून सांगितलेली कामे" (opens
 * आजचा आढावा) and the amber "करायची कामे" (opens the to-do list in a sheet; it is no longer a section); शेताची स्थिती has a solid green header and the day
 * card moved inside it; the whole-farm panel moved to the top of आजचा आढावा.
 *
 * Lane RF2 (the founder's screen 1, 2026-10-30): the plot cards show only what happened, as chips in the result
 * screen's colours (no numbered squares, no colour key), plus a "संपूर्ण शेत" card for whole-farm work; a card opens
 * the plot's day (`day/DaySheets.PlotDayView`: buckets, then the time chips, each opening its recording inline). The
 * one-recording glance is retired; a note opens its recording through the same plot-day view.
 * RF2 fix pass (founder 2026-10-30: "put it as it is, I asked you to rebuild the screen inside it"): the "आजचा आढावा"
 * button is back exactly as it was (title, subtitle, count, it follows the chosen day); only the screen inside it is
 * rebuilt (`DayFeedSheet`, the founder's screen 2: one block per place, its time chips). "बदला" opens the speak-the-change screen (lane E1); "आणखी सांगा" and
 * करायची कामे's "बोलून सांगा" go through THE ONE mic and come back here, the new work highlighted (lane MIC-1).
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, CalendarRange, LayoutGrid, PieChart, StickyNote } from 'lucide-react';
import type { DailyLog } from '../../types';
import { isWholeFarmSelection } from '../analysis/components/costAnalysisHelpers';
import { getHarvestSessions } from '../../services/harvestService';
import { MoneyLensDrawer } from '../finance/components/MoneyLensDrawer';
import { PlotSplitNotice } from '../finance/questions/PlotSplitNotice';
import type { FinanceFilters } from '../finance/finance.types';
import { mayShowFarmMoney } from '../labour/homeAttendanceDoor';
import { getPhaseAndDay } from '../../shared/utils/timelineUtils';
import { formatCurrencyINR } from '../../shared/utils/dayState';
import { getDateKey } from '../../core/domain/services/DateKeyService';
import { useFarmContext } from '../../core/session/FarmContext';
import { AUTHORITY, holdsAuthority } from '../../core/session/farmAuthorities';
import { ProductCheckAuthority } from './day/CheckProducts';
import { useStoredAccessScopes } from '../../core/session/storedFarmScope';
import { scopeForFarm } from '../../infrastructure/storage/accessScopeStore';
import { plotScopeCopy } from '../profile/team/plotScopeCopy';
import { emitClosureSummaryViewed, emitNextActionCreated } from '../../core/telemetry/eventEmitters';
import FarmWideTodayPanel from '../logs/components/FarmWideTodayPanel';
import { getFarmWideDaySummary } from '../../app/helpers/appContentDailyCounts';
// The stylesheet this page has always loaded (the analysis cards are styled by it). Kept: lane RF only replaced the
// English log drawer, and nothing here proves no other analysis card still needs it.
import '../analysis/components/DailyWorkSummary.css';

import type { ReflectPageProps } from './ReflectPageProps';
import DwcReminderChip from './components/DwcReminderChip';
import { useConfirmedLineStates } from '../finance/estimates/confirmState';
import { anyLog, dayRecordings, farmLogFilter, openLogFilter, plotLogFilter, recordingOfLog, withMoneyShown, type DayRecording } from './day/dayRecordings';
import { DayFeedSheet, PlotDayView } from './day/DaySheets';
import type { Viewer } from './day/listenModel';
import { useReflectCopy } from './day/RecordingParts';
import { useDayListen } from './day/useDayListen';
import { ActivityCalendar, type CalendarMode } from './overview/ActivityCalendar';
import { buildCalendarDay } from './overview/calendarModel';
import { CostSection, MoneyStripFace } from './overview/CostSection';
import { PastDayTell } from './overview/PastDayTell';
import { isBeforeFarmToday } from '../../core/domain/services/farmDay';
import { DayCountCard } from './overview/DayCountCard';
import { FarmStatus } from './overview/FarmStatus';
import { plotIdsWithWorkOn } from '../context/components/plotSelectorRules';
import { buildSeasonTotals, buildSpend, farmWideDayMoney, plotDayMoney, spendRange, type MoneyFigure } from './overview/moneyModel';
import { buildDayNotes } from './overview/notesModel';
import { NotesList } from './overview/NotesList';
import { groupNotesByPlace } from './day/dayGroupModel';
import { buildDayCardCore, buildPlotDayCard, placeDayLogs, withNextHint } from './overview/plotDayModel';
import { plotDayLabelOf } from './shared/plotRecordContext';
import { useSubscriptionTemplates } from './shared/useSubscriptionTemplates';
import { useEditsOnTheirWay } from './shared/useEditsOnTheirWay';
import { usePlotUnderstanding } from './overview/usePlotUnderstanding';
import { ownNameOf } from '../../shared/utils/ownName';
import { useFarmOwnerUserId } from '../recordAudience/recordHolder';
import { PlotDayCards } from './overview/PlotDayCards';
import { atNoon, dateLabel, fromDateKey, relLabel, weekdayOf } from './overview/reflectDates';
import { clearReflectDay, peekReflectDay } from './reflectOpening';
import { isLogInScope, plotRefsInScope, selectAll, toViewScope, type PlotRef, type ReflectSelection } from './overview/reflectSelection';
import { buildTodoList, isHeldByList, mergeTasks, newTodoTask, tickableIds, toggledTask, type NewTodo, type TodoItem } from './overview/todoModel';
import { spokenTaskId } from '../plannedWork/data/plannedWorkIds';
import { reminderTasksOf } from '../../core/domain/helpers/plannedTaskTags';
import { taskOnRecordPlots } from '../../domain/logs/sharedRecord';
import { TodoSheet } from './overview/TodoSheet';
import { TopCards } from './overview/TopCards';
import { Num, SANS, SectionBlock, Tap } from './overview/ui';
import { useMoneyLedger } from './overview/useMoneyLedger';
import { namesWorthShowing } from '../logs/components/voiceResult/resultModel';
import { useSectionLayout } from './overview/useSectionLayout';
import { FIXED_FIRST, type SectionId } from './overview/sectionLayout';
import { useOptionalLanguage } from '../../i18n/LanguageContext';
import { digitsFor } from '../../shared/utils/marathiDigits';
import { cropNameIn } from '../logs/components/voiceResult/partNames';


const FARM_GLOBAL = 'FARM_GLOBAL';

/** Which day view is open: a plot card's, or the whole farm's. */
type DayPlace = { ref: PlotRef } | { farm: true };

const ReflectPage: React.FC<ReflectPageProps> = ({
    history,
    crops,
    onOpenLog,
    onSpeak,
    tasks,
    onUpdateTask,
    onAddTask,
    onSaveTask,
    operators = [],
    sessionUserId = null,
    farmRole = null,
    maySeeMoney,
    ownName,
    navigate,
    focusPlotId,
    onFocusPlotConsumed,
}) => {
    const { currentFarmId, currentFarm } = useFarmContext();
    // lane IT5 (Task 2b) - "औषधं तपासा" is offered to whoever the server says may confirm records (owner or a trusted person), by authority, not label
    const mayCheckProducts = holdsAuthority(currentFarm, AUTHORITY.confirmRecords);
    const copy = useReflectCopy();
    const language = useOptionalLanguage()?.language;
    // spec: plr-d10 lane MU-4 (§11.6) — a person who covers chosen plots holds only his plots' work and money (the
    // server sends nothing else), so his totals say whose they are.
    const storedScopes = useStoredAccessScopes();
    const plotsOnly = scopeForFarm(storedScopes, currentFarmId)?.plotScope === 'ChosenPlots';

    // ── page state ──────────────────────────────────────────────────────────────────────────────
    const [sel, setSel] = useState<ReflectSelection | null>(null); // null = every crop, every plot
    // Repair R1-g Part 2 - Home's day-3 card opens this page on THAT day (a one-shot note, read once when the page mounts).
    const [openOn] = useState<Date>(() => { const key = peekReflectDay(); return atNoon(key ? fromDateKey(key) : new Date()); });
    useEffect(() => { clearReflectDay(); }, []);
    const [date, setDate] = useState<Date>(openOn);
    const [calView, setCalView] = useState<Date>(openOn);
    const [calMode, setCalMode] = useState<CalendarMode>('week');
    // Lane RF2 — the open day view (a plot card's, or the whole farm's), the recording it opens on (a note's), and the
    // logs just told through the ONE mic from it (highlighted on landing).
    const [dayPlace, setDayPlace] = useState<DayPlace | null>(null);
    const [feedOpen, setFeedOpen] = useState(false);
    /** R16 P6: the note "आढाव्यात ऐका" sent him to (its recording key) - the day review opens scrolled to it. */
    const [feedFocus, setFeedFocus] = useState<string | null>(null);
    const [todoOpen, setTodoOpen] = useState(false);
    const [openKey, setOpenKey] = useState<string | null>(null);
    const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());
    const [moneyLensOpen, setMoneyLensOpen] = useState(false);
    const [moneyLensFilters, setMoneyLensFilters] = useState<FinanceFilters>({});
    const layout = useSectionLayout();
    const [reordering, setReordering] = useState(false);

    // spec plr-d10 (I14, H16) — लक्ष द्या's "तुकडा पहा": narrow the page to that one plot (its crop + the plot), once
    // the farm's crops are here; a plot this phone does not hold leaves the whole farm. Either way it is read once.
    useEffect(() => {
        if (!focusPlotId) return;
        const owner = crops.find(c => (c.plots ?? []).some(p => p.id === focusPlotId));
        if (!owner && crops.length === 0) return; // crops not loaded yet: wait for them
        if (owner) setSel({ crop: owner.id, plotIds: [focusPlotId] });
        onFocusPlotConsumed?.();
    }, [focusPlotId, crops, onFocusPlotConsumed]);

    // ── what the page shows (pure adapters over the real stores) ───────────────────────────────
    // a picked crop that is no longer on the farm falls back to everything, never to an empty page
    const selection = useMemo(
        () => (sel && (sel.crop === 'all' || crops.some(c => c.id === sel.crop)) ? sel : selectAll(crops)),
        [sel, crops],
    );
    const scope = useMemo(() => toViewScope(crops, selection), [crops, selection]);
    const wholeFarm = isWholeFarmSelection(crops, scope.viewCrops, scope.viewPlots);
    const dateKey = getDateKey(date);
    const todayKey = getDateKey();
    const isToday = dateKey === todayKey;
    // Lane UI-9a — the plots told today, for the picker's true quick buttons: the same records the plot cards count, and only while the page is on today.
    const toldTodayPlotIds = useMemo(() => (isToday ? plotIdsWithWorkOn(history, todayKey) : null), [isToday, history, todayKey]);

    // ── who is looking (lane RF): his own records, his money, his ▶ ────────────────────────────────────
    const moneyVisible = mayShowFarmMoney(farmRole, maySeeMoney);
    // "He said it" is the SIGNED-IN user only (review B001) — never the profile's active operator.
    const viewer = useMemo<Viewer>(() => ({ sessionUserId, farmRole, farmId: currentFarmId ?? null }), [sessionUserId, farmRole, currentFarmId]);
    const operatorNameById = useMemo(() => Object.fromEntries(operators.map(o => [o.id, o.name])), [operators]);
    // S5 review B001: a confirmed rate-list line in a headline reads "पक्का" only once the server holds it.
    const confirms = useConfirmedLineStates(history);
    // R18: an approval by the farm's owner whose name this phone does not hold says "मालकाने मंजूर केलं" (the pulled farm row's owner).
    const farmOwnerId = useFarmOwnerUserId(currentFarmId);
    const whoDeps = useMemo(() => ({
        // lane IT5 (founder 2026-11-06): "who told it" is a real name - the phone holder's own name from his profile too, never
        // "तुम्ही"; nobody known reads the unknown word.
        youIds: new Set(sessionUserId ? [sessionUserId] : []), nameOf: (id: string) => operatorNameById[id], ownName: ownNameOf(ownName), unknownLabel: copy.unknownPerson,
        language: language ?? undefined, // spec I18 — what was understood, in his language
        confirms,
        // R18 (founder 31 Dec): money he may not see is left out everywhere on this page - the plot cards' chips too - his own notes included.
        hideMoney: !moneyVisible,
        farmOwnerId,
    }), [sessionUserId, operatorNameById, ownName, copy, language, confirms, moneyVisible, farmOwnerId]);
    const shown = useCallback((r: DayRecording) => withMoneyShown(r, moneyVisible, language), [moneyVisible, language]);
    // The chosen day's recordings, farm-wide (the notes' links, the one player).
    const dayRecs = useMemo(() => dayRecordings(history, dateKey, anyLog, whoDeps, crops).map(shown), [history, dateKey, whoDeps, crops, shown]);
    // R14 B4 (founder card 9 = B): names on the day's lines only when two or more people recorded that day - decided once, from ALL
    // of the day's recordings (form entries too), for the plot day, the day's work screen and the notes alike (B4b: the plot cards too).
    const showWho = useMemo(() => namesWorthShowing(dayRecs.map(r => r.view.who)), [dayRecs]);
    const listen = useDayListen(dayRecs, viewer);

    // ── money: the server's ledger (lane RF) ──────────────────────────────────────────────────
    const ledger = useMoneyLedger(currentFarmId ?? null, history);
    const money = useMemo(() => {
        const range = spendRange(calMode, date, calView);
        return {
            totals: buildSeasonTotals(ledger, crops, scope, getHarvestSessions, moneyVisible),
            range,
            spend: buildSpend(ledger, crops, scope, range, moneyVisible),
        };
    }, [ledger, crops, scope, calMode, date, calView, moneyVisible]);

    const refs = useMemo(() => plotRefsInScope(crops, scope), [crops, scope]);
    const templateOf = useSubscriptionTemplates(history); // D-205: a shared record's verdict is shown only against the schedule of its day
    const editOnItsWay = useEditsOnTheirWay(history); // G62: a held-back schedule line is promised only while his change waits
    const cards = useMemo(
        () => refs.map(ref => buildPlotDayCard(ref, history, scope, dateKey, date, plotDayMoney(ledger, ref.plotId, dateKey, moneyVisible), language, whoDeps, templateOf, editOnItsWay)),
        [refs, history, scope, dateKey, date, ledger, moneyVisible, language, whoDeps, templateOf, editOnItsWay],
    );
    // lane IT5 (Task 2) - the server's one "tell more" line per plot (words only; never a number), for today's cards that have
    // something told. Asked again when the day's records change.
    const hintKey = cards.map(c => `${c.recordings}${c.confirmed ? 'y' : 'n'}`).join(',');
    const { hintFor } = usePlotUnderstanding(currentFarmId ?? null, dateKey, isToday && Boolean(onSpeak), hintKey);
    // R14 B4b, one rule everywhere: a card's "सांगितलं:" names only when two or more people recorded that day (the page's `showWho`).
    const hintedCards = useMemo(
        () => cards.map(c => withNextHint(showWho ? c : { ...c, speakers: [] }, hintFor(c.ref.plotId, language))),
        [cards, hintFor, language, showWho],
    );
    // Lane RF2 — whole-farm work (no plot card takes it) gets its own card, when the page shows the whole farm.
    const farmFilter = useMemo(() => farmLogFilter(new Set(crops.filter(c => (c.plots ?? []).length === 0).map(c => c.id))), [crops]);
    const farmCard = useMemo(
        () => (wholeFarm ? buildDayCardCore(placeDayLogs(history, dateKey, farmFilter), farmWideDayMoney(ledger, dateKey, moneyVisible), language, undefined, !moneyVisible) : undefined),
        [wholeFarm, history, dateKey, farmFilter, ledger, moneyVisible, language],
    );
    // R14 B10 — the "आजचा आढावा" screen: ONE card per voice note, each recording once (one over two plots is one card). It takes
    // exactly the logs the old one-block-per-place screen took (a plot of the farm, the whole farm, or not placed yet, D-204), so
    // nothing new is shown. Farm-wide, as the button always was (it follows the chosen day).
    const feedNotes = useMemo<DayRecording[]>(() => {
        if (!feedOpen) return [];
        const plotFilters = plotRefsInScope(crops, toViewScope(crops, selectAll(crops))).map(ref => plotLogFilter(ref));
        const inFeed = (log: DailyLog): boolean => plotFilters.some(onPlot => onPlot(log)) || farmFilter(log) || openLogFilter(log);
        return dayRecordings(history, dateKey, inFeed, whoDeps, crops).map(shown);
    }, [feedOpen, crops, history, dateKey, whoDeps, shown, farmFilter]);
    const placeRecs = useMemo(() => {
        if (!dayPlace) return [];
        const inView = 'farm' in dayPlace ? farmFilter : plotLogFilter(dayPlace.ref);
        return dayRecordings(history, dateKey, inView, whoDeps, crops).map(shown);
    }, [dayPlace, farmFilter, history, dateKey, whoDeps, crops, shown]);
    const notes = useMemo(
        () => buildDayNotes({ history, dateKey, scope, crops, operatorNameById, whoDeps }),
        [history, dateKey, scope, crops, operatorNameById, whoDeps],
    );

    const todoList = useMemo(() => {
        const store = tasks ?? [];
        // Lane L8c-4: a log's planned item the one list already holds (under the id it is made with) is not listed a second time.
        const fromLogs = history.filter(l => l.date === dateKey && isLogInScope(l, scope))
            // Audit 29 Nov, lane L4a: an item tagged "said as done" / "not in his words" has no reminder, so it is not listed from the log either.
            // In-app test 30 Nov (item 2): nor an item whose words the list holds as a reminder of the same log (re-keyed by a correction).
            .flatMap(l => reminderTasksOf(l.plannedTasks).filter(t => !isHeldByList(store, l.id, t, spokenTaskId(l.id, t.id)))
                .map(t => taskOnRecordPlots(l, t))); // plr-d10-s4p-5dec (G11): an item of a record over several plots stays with those plots
        return buildTodoList({ tasks: mergeTasks(store, fromLogs), storeIds: tickableIds(store), crops, scope, wholeFarm, todayKey, language });
    }, [tasks, history, dateKey, scope, crops, wholeFarm, todayKey, language]);
    const openTasks = useMemo(() => [...todoList.late, ...todoList.today, ...todoList.later].map(i => i.task), [todoList]);
    const dayOf = useCallback((d: Date) => buildCalendarDay({ date: d, history, crops, scope, dueTasks: openTasks }), [history, crops, scope, openTasks]);

    // ── trust inbox (verifiers only, when something waits) ─────────────────────────────────────

    // DWC v2 §2.8 #6 — closure_summary.viewed once on mount (+ farm resolution); date scrubbing does not re-emit.
    useEffect(() => {
        if (!currentFarmId) return;
        const key = getDateKey(date);
        emitClosureSummaryViewed({ farmId: currentFarmId, dateKey: key, logsCount: history.filter(l => l.date === key).length, source: 'reflect_mount' });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentFarmId]);

    // ── actions ────────────────────────────────────────────────────────────────────────────────
    const pickDay = (d: Date) => { setDate(atNoon(d)); setCalView(atNoon(d)); };
    const toggleTask = (t: TodoItem) => { if (t.canToggle) onUpdateTask?.(toggledTask(t.task)); };
    // Lane L8c-4 (D-78 = 1): one tap removes a reminder made from what he said - it is cancelled, never deleted (P3).
    const removeTask = (t: TodoItem) => { if (t.canRemove) onUpdateTask?.({ ...t.task, status: 'cancelled' }); };
    // spec plr-d10 (I14, T2) — a to-do typed in place: the one plot the page is narrowed to, else the whole farm.
    // Same record and the same `next_action.created` event the task sheet emits (`TaskCreationSheet.handleSave`).
    const addTodo = onSaveTask ? (todo: Omit<NewTodo, 'place'>) => {
        const refs = wholeFarm ? [] : plotRefsInScope(crops, scope);
        const only = refs.length === 1 && refs[0].plotId ? { plotId: refs[0].plotId, cropId: refs[0].cropId } : undefined;
        const task = newTodoTask({ ...todo, place: only }, todayKey, crypto.randomUUID());
        onSaveTask(task);
        if (currentFarmId) emitNextActionCreated({ farmId: currentFarmId, taskId: task.id });
    } : undefined;
    // The money lens for one plot's day, by the server's own place for money (the plot) — not the phone's crop label,
    // which the ledger's entries do not carry (they hold the crop SEASON). Only for money he may see.
    // Review B008: only a plot's money opens the lens — the lens can show that plot's day, the very figure on the chip.
    // The whole farm's chip is not a button: the lens has no "no plot" view, so it would land on a different number.
    const openPlotMoney = moneyVisible ? (ref: PlotRef) => {
        if (!ref.plotId) return;
        setMoneyLensFilters({ fromDate: dateKey, toDate: dateKey, plotId: ref.plotId });
        setMoneyLensOpen(true);
    } : undefined;
    const openLog = (log: DailyLog) => { listen.stop(); onOpenLog?.(log); };
    const openPlace = (place: DayPlace, recordingKey: string | null = null) => { listen.stop(); setFresh(new Set()); setOpenKey(recordingKey); setDayPlace(place); };
    // R16 P6: an observation's "आढाव्यात ऐका ›" opens the day review at its note (the one place voice notes play), highlighted.
    const hearNote = (rec: DayRecording) => { listen.stop(); setFeedFocus(rec.key); setFeedOpen(true); };
    const noteTag = useMemo(() => groupNotesByPlace(dayRecs, crops, language, copy.wholeFarm).tagOf, [dayRecs, crops, language, copy.wholeFarm]);
    // "आणखी सांगा" from a day view: THE ONE mic for that place (a recording is always today's: today only), landing back
    // on this view with the new work highlighted.
    // Review B006: a crop with no plot cannot be the recorder's place (it records on a plot or the whole farm), so its day
    // opens the mic with the crop → plot pickers — never a mic that cannot start (P5).
    const tellMoreFor = (place: DayPlace): (() => void) | undefined => (isToday && onSpeak ? () => {
        listen.stop();
        const where = 'farm' in place ? { cropId: FARM_GLOBAL } : place.ref.plotId ? { cropId: place.ref.cropId, plotId: place.ref.plotId } : undefined;
        onSpeak({
            purpose: 'addToDay',
            context: where ? { place: where } : {},
            onLanded: landing => { if (landing.kind === 'saved') setFresh(new Set(landing.logIds)); },
        });
    } : undefined);
    // करायची कामे's "बोलून सांगा": THE ONE mic, for the one plot the page is narrowed to, else the whole farm (the same
    // place a typed to-do gets); a spoken reminder becomes a to-do there (LogFactory).
    const tellTodo = onSpeak ? () => {
        const only = !wholeFarm && refs.length === 1 && refs[0].plotId ? refs[0] : undefined;
        onSpeak({ purpose: 'addTodo', context: { place: only ? { cropId: only.cropId, plotId: only.plotId } : { cropId: FARM_GLOBAL } } });
    } : undefined;
    // Lane OF (founder D-60) — a past day: "त्या दिवसाचं काम सांगा" opens the normal crop → plot steps with that date in
    // the question, then THE one mic; what he says is saved on that day (never today's).
    // Lane OF fix 1 (H1): only a day BEFORE today (the farm's day) — a future day can be looked at, never told for.
    const tellPastDay = isBeforeFarmToday(dateKey, todayKey) && onSpeak ? () => {
        listen.stop();
        onSpeak({ purpose: 'addToDay', context: { date: dateKey }, onLanded: landing => { if (landing.kind === 'saved') setFresh(new Set(landing.logIds)); } });
    } : undefined;
    const dayLabel = copy.dayName(date);

    const legendCrops = crops.filter(c => scope.viewCrops.includes(c.id)).map(c => ({ id: c.id, name: c.name, color: c.color }));
    const countBadge = (n: number, tone: string, testId: string) => (n > 0
        ? <span className={`shrink-0 rounded-full px-2.5 py-1 text-[13px] font-extrabold ${tone}`} data-testid={testId}><Num>{n}</Num></span>
        : null);

    type Fold = { open: boolean; onToggle: () => void; reorder?: { onMoveUp?: () => void; onMoveDown?: () => void } };
    // One renderer per section id: the page draws them in the remembered order (founder D-4).
    const section = (id: SectionId, fold: Fold): React.ReactNode => {
        switch (id) {
            case 'status':
                return (
                    <SectionBlock id="status" title="शेताची स्थिती" icon={<LayoutGrid size={22} aria-hidden="true" />} tone="green" solid hint="कोणत्या पिकाचं, कोणत्या प्लॉटचं पाहायचं ते निवडा" {...fold}>
                        <div className="space-y-3">
                            {/* Lane UI-9a (founder D-172 = B): how the day stands in one sentence. R16 P4: it moved INSIDE the green header, above the picker;
                                its own show / hide rule is unchanged (nothing for fewer plots; no "today" facts on another day). */}
                            <DayCountCard crops={crops} sel={selection} onSel={setSel} toldTodayPlotIds={toldTodayPlotIds} />
                            <FarmStatus crops={crops} sel={selection} onSel={setSel} />
                        </div>
                    </SectionBlock>
                );
            case 'day':
                return (
                    <SectionBlock id="day" title="प्लॉटनिहाय काम" icon={<CalendarDays size={22} aria-hidden="true" />} tone="blue" hint={`${relLabel(date)} — प्रत्येक प्लॉटवर काय झालं`} {...fold}>
                        <div className="space-y-3">
                            {/* DWC v2 §2.9 — renders nothing unless FEATURE_FLAGS.DwcChip is on. */}
                            {currentFarmId && <DwcReminderChip farmId={currentFarmId} history={history} />}
                            {/* Founder 2026-11-19: the day is chosen in the calendar above; here is only which day is on show, and one way back to today. */}
                            <div data-testid="day-bar" className="flex items-center justify-between gap-2 rounded-2xl bg-white px-3 py-2 ring-1 ring-stone-200">
                                <span className="min-w-0 text-[17px] font-extrabold text-stone-900" data-testid="day-label">{weekdayOf(date)}, {digitsFor(dateLabel(date), language)}{isToday ? ' · आज' : ''}</span>
                                {!isToday && (
                                    <Tap onClick={() => pickDay(new Date())} data-testid="day-today" className="flex min-h-[44px] shrink-0 items-center rounded-full bg-emerald-700 px-4 text-[15px] font-extrabold text-white">आजचा दिवस</Tap>
                                )}
                            </div>
                            {tellPastDay && <PastDayTell dateKey={dateKey} onTell={tellPastDay} />}
                            {cards.length > 0
                                ? <PlotDayCards cards={hintedCards} farm={farmCard} isToday={isToday} onOpen={ref => openPlace({ ref })} onOpenFarm={() => openPlace({ farm: true })}
                                    onCost={openPlotMoney} onTell={isToday && onSpeak ? ref => tellMoreFor({ ref })?.() : undefined} dayKey={dateKey} />
                                : <p className="m-0 rounded-2xl bg-stone-50 p-3 text-center text-[14.5px] font-bold text-stone-600" data-testid="plot-cards-empty">पीक आणि प्लॉट जोडले की इथे रोजचं काम दिसेल.</p>}
                        </div>
                    </SectionBlock>
                );
            case 'notes':
                return (
                    <SectionBlock id="notes" title="निरीक्षणं व नोंदी" icon={<StickyNote size={22} aria-hidden="true" />} tone="violet" hint={relLabel(date)}
                        count={countBadge(notes.length, 'bg-violet-100 text-violet-800', 'notes-count')} {...fold}>
                        <NotesList notes={notes} sources={{ recordingOf: logId => recordingOfLog(dayRecs, logId), tagOf: noteTag, onHear: hearNote }} showWho={showWho} />
                    </SectionBlock>
                );
            case 'calendar':
                return (
                    <SectionBlock id="calendar" title="कामाचं कॅलेंडर" icon={<CalendarRange size={22} aria-hidden="true" />} tone="green" hint="आठवडा किंवा महिना — रंग म्हणजे पीक" {...fold}>
                        <ActivityCalendar date={date} onDate={d => setDate(atNoon(d))} mode={calMode} onMode={setCalMode} view={calView} onView={setCalView} dayOf={dayOf} legendCrops={legendCrops} />
                        {tellPastDay && <div className="mt-3"><PastDayTell dateKey={dateKey} onTell={tellPastDay} testId="past-day-tell-cal" /></div>}
                    </SectionBlock>
                );
            case 'cost': {
                const costHint = plotsOnly ? `${plotScopeCopy(language).totalsLabel} · ${plotScopeCopy(language).costHint}` : plotScopeCopy(language).costHint;
                return (
                    // Lane UI-7 (founder D-150) — the header is a dark money strip with the spent-so-far figure (the section's first card), for a seat that may
                    // see money; for one that may not (`totals.cost.hidden`) it stays the plain header, exactly as before. Fold, order and reorder are the section's own.
                    <SectionBlock id="cost" title="उत्पन्न आणि खर्च" icon={<PieChart size={22} aria-hidden="true" />} tone="rose" hint={costHint}
                        strip={money.totals.cost.hidden ? undefined : <MoneyStripFace figure={money.totals.cost} hint={costHint} />} {...fold}>
                        <CostSection totals={money.totals} spend={money.spend} range={money.range} onOpenFinance={navigate ? () => navigate('finance-ledger') : undefined} />
                        {/* Lane G-MONEY (founder D-39) — narrowed to plots, these figures leave out an expense naming them that is not split yet; say so. */}
                        {!wholeFarm && moneyVisible && currentFarmId && <div className="mt-3 empty:hidden"><PlotSplitNotice plotIds={refs.flatMap(r => (r.plotId ? [r.plotId] : []))} /></div>}
                    </SectionBlock>
                );
            }
        }
    };

    return (
        <ProductCheckAuthority.Provider value={mayCheckProducts}>
        <div className="space-y-3 pb-20" style={{ fontFamily: SANS }} data-testid="reflect-page">
            {/* THE TOP — two cards side by side (R16 P4). Green: the day's voice notes; it follows the day the page is on (lane RF) and opens
                आजचा आढावा (R14 B10: one card per voice note, now grouped by crop · plot, R16 P5). Amber: करायची कामे, in a sheet. */}
            <div className="px-3 pt-4">
                <TopCards voiceCount={dayRecs.length} voiceTitle={copy.feedCardTitle(isToday)} voiceSubtitle={copy.feedCardSubtitle(isToday, dayLabel)} onOpenVoice={() => setFeedOpen(true)}
                    todoList={todoList} onOpenTodo={() => setTodoOpen(true)} />
            </div>
            {feedOpen && (
                <DayFeedSheet notes={feedNotes} crops={crops} isToday={isToday} dayLabel={dayLabel} listen={listen} onEdit={onOpenLog ? openLog : undefined} showWho={showWho} focusKey={feedFocus} onClose={() => { setFeedOpen(false); setFeedFocus(null); }}
                    // LABOUR_PHASE2 P2.4 — the whole-farm day, now at the top of this sheet (R16 P4). Only when the chosen day IS today: its line reads "आज: …".
                    // Review B004 — its money is the server ledger's whole-farm spend that day, for whoever may see money; "—" otherwise. Never the records' own totals.
                    farmWide={isToday ? <FarmWideTodayPanel summary={getFarmWideDaySummary(history, dateKey)} cost={panelCost(farmWideDayMoney(ledger, dateKey, moneyVisible), copy.partialTag)} /> : undefined} />
            )}
            {todoOpen && (
                <TodoSheet list={todoList} onToggle={toggleTask} onAdd={onAddTask} onAddTodo={addTodo} onTell={tellTodo} onRemove={removeTask} onClose={() => setTodoOpen(false)} />
            )}

            <div className="space-y-3 px-3">
                {[FIXED_FIRST, ...layout.order].map(id => {
                    const at = layout.order.indexOf(id);
                    const reorder = reordering && layout.move && id !== FIXED_FIRST ? {
                        onMoveUp: at > 0 ? () => layout.move!(id, -1) : undefined,
                        onMoveDown: at < layout.order.length - 1 ? () => layout.move!(id, 1) : undefined,
                    } : undefined;
                    return <React.Fragment key={id}>{section(id, { open: layout.isOpen(id), onToggle: () => layout.toggle(id), reorder })}</React.Fragment>;
                })}
                {layout.move && (
                    <Tap onClick={() => setReordering(r => !r)} aria-pressed={reordering} data-testid="reflect-reorder-toggle"
                        className="flex min-h-[46px] w-full items-center justify-center rounded-full border-2 border-stone-300 bg-white/80 text-[14.5px] font-extrabold text-stone-700">
                        {/* PROPOSED (Marathi) */}
                        {reordering ? 'क्रम झाला' : 'विभागांचा क्रम बदला'}
                    </Tap>
                )}
            </div>

            {/* A PLACE'S DAY (lanes RF, RF2) — a plot card's, the whole farm's, or a note's recording. */}
            {dayPlace && (
                <PlotDayView
                    title={'farm' in dayPlace ? copy.wholeFarm : [dayPlace.ref.plotName, cropNameIn(dayPlace.ref.cropName, language)].filter(Boolean).join(' · ')}
                    subtitle={'farm' in dayPlace ? undefined : plotDayLabelOf(placeRecs.flatMap(r => r.logs), dayPlace.ref.plotId, seasonDayOf(dayPlace.ref, date, copy.seasonDay), language)}
                    shared={'farm' in dayPlace ? undefined : cards.find(c => c.ref.key === dayPlace.ref.key)?.shared}
                    dayLabel={dayLabel}
                    dateKey={dateKey}
                    isToday={isToday}
                    recordings={placeRecs}
                    listen={listen}
                    openKey={openKey}
                    fresh={fresh}
                    onEdit={onOpenLog ? openLog : undefined}
                    onTellMore={tellMoreFor(dayPlace)}
                    showWho={showWho}
                    onClose={() => { setDayPlace(null); setOpenKey(null); setFresh(new Set()); }}
                />
            )}

            <MoneyLensDrawer isOpen={moneyLensOpen} onClose={() => setMoneyLensOpen(false)} filters={moneyLensFilters} />
        </div>
        </ProductCheckAuthority.Provider>
    );
};

/** The whole-farm panel's cost, as the ledger has it ("—" when there is none, or it is not his to see). */
function panelCost(figure: MoneyFigure, partialTag: string): string {
    if (figure.amount === null) return '—';
    const amount = formatCurrencyINR(figure.amount);
    return figure.partial.length > 0 ? `${amount} (${partialTag})` : amount;
}

/** The day of the plot's season (the old drawer's timeline), when the plot is in one. */
function seasonDayOf(ref: PlotRef, date: Date, word: (n: number) => string): string | undefined {
    const plot = ref.plot ?? ref.crop.plots?.[0];
    if (!plot) return undefined;
    const t = getPhaseAndDay(plot, date);
    return t.phase === 'CROP_CYCLE' && t.day != null ? word(t.day) : undefined;
}

export default ReflectPage;
