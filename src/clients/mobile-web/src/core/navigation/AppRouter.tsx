import React from 'react';
import type { DailyLog, LogScope } from '../../types';
import {
    useAppCommandsState,
    useAppDataState,
    useAppLogState,
    useAppNavigationState,
    useAppUiRuntime,
    useAppViewHelpers,
    useAppVoiceState,
    useAppWeatherState,
} from '../../app/context/AppFeatureContexts';

import { FirstRecordCard, WelcomeScreen, WelcomeStory, RouteLoader } from './lazyComponents';
import { toWelcomeRole } from '../../features/onboarding/firstRun/roleWelcome';
import { FIRST_RECORD_CARD_FALLBACK, mayOfferFirstRecord } from '../../features/onboarding/firstRun/firstRecord';
import { FIRST_RUN_SEEN_KEYS, onFirstRunMarked } from '../../features/onboarding/firstRun/returningUser';
import { clearFarmJustCreated, peekFarmJustCreated } from '../../features/onboarding/firstRun/justCreated';
import { startFirstRecord } from './firstRecordStart';
import { AppRouterContext } from './routeContext';
import { SimpleRoutes } from './simpleRoutes';
import { renderReflectView, renderCompareView, renderLogView } from './mainView';
import { renderGlobalSheets } from './globalSheets';
import { KeptSafeHost } from './keptSafeHost';
import MainViewTransition from './MainViewTransition';
import { useUiPref } from '../../shared/hooks/useUiPref';
import { useFarmContext } from '../session/FarmContext';
import { mayChangeRecordedMoney } from '../session/farmPermissions';
import { plotsOnlyOnFarm, seeMoneyDoor, useStoredAccessScopes } from '../session/storedFarmScope';
import { AUTHORITY, holdsAuthority, isPrimaryAccountHolderRole } from '../session/farmAuthorities';
import { useAppRouterDerivations } from './hooks/useAppRouterDerivations';
import { useNudgeRouteEffect } from './hooks/useNudgeRouteEffect';
import { useReminderTap } from '../../features/experiments/reminders/useReminderTap';
import { useLabourLogArrivalScroll } from './hooks/useLabourLogArrivalScroll';
// spec: owner-oversight-loop (§P-I) — the SAME predicate `AppContent.tsx`
// hands the tap path as `disabled`. Never re-write the expression here.
import { isRecordingPathBusy } from '../../shared/utils/recordingPathBusy';
// Finding F2 — the waiting drawer's `approval` row's destination arrives
// here as a window event; see that module's header for why.
import { OPEN_REVIEW_INBOX_EVENT } from '../../features/oversight/oversightNavigationEvents';
import { OPEN_TEAM_SETTING_EVENT } from '../../features/recordAudience/teamSettingLink';
import { useOpenSurfaceRequest } from '../../features/oversight/useOpenSurfaceRequest';
import FirstRunWait from '../../features/onboarding/firstRun/FirstRunWait';
// spec: plr-d10 (I14, CMP-3) — the one role → hidden-tab rule (a worker gets no तुलना).
import { hiddenMainViewsFor } from './hiddenViews';
import { mayMakeOwnSchedule } from '../session/ownScheduleAuthority';
import { useSeatForTabs } from '../session/lastKnownSeats';
import { useHomeAttendanceDoor } from '../../features/labour/useHomeAttendanceDoor';
// Lanes MIC-1 + E1 — the ONE mic and the "बदला" screen, over every screen.
import { SpeakHost, type CorrectionSaveDeps } from '../speak/SpeakHost';
import { queueSavedEntryMove } from '../../features/logs/components/correction/correctionCapabilities';
import { openCorrection } from '../speak/speakStore';
// Lane G-MONEY (founder D-39, D-18) - the money questions put once after a save: a possible repeat, a several-plot split.
import { MoneyQuestionsHost } from '../../features/finance/questions/MoneyQuestionsHost';
import { moneyQuestionsMustWait } from '../../features/finance/questions/questionWait';
// Lane L8c-3 (founder D-24d) - the question after the recording made for a task: which plots, and is any left.
import { TaskDoneHost } from '../../features/plannedWork/components/TaskDoneSheet';
// Lane B2 (pilot APK day) - the plot doors (add-plot cards, sample plots, the boundary stop sheet) land in this one host.
import { PlotsHost } from '../../features/plots/PlotsHost';
import { taskReferenceHolds, type CompletingTask } from '../../features/plannedWork/doneFlow/completingTask';
import { setTaskBeingDoneProvider } from '../../features/plannedWork/doneFlow/taskBeingDone';
import { setRateConfirmSaver } from '../../features/finance/estimates/rateConfirmSaver';

// Sub-plan 04 Task 8 — Routes-as-data decomposition.
// AppRouter is a thin orchestrator that wires hooks, builds an
// AppRouterContext snapshot, and delegates rendering to:
//   ./simpleRoutes        (every settings/finance/admin page)
//   ./mainView            (log / reflect / compare main views)
//   ./globalSheets        (modals + bottom sheets that float over routes)
// Memo derivations live in ./hooks/useAppRouterDerivations.
// URL nudge handling lives in ./hooks/useNudgeRouteEffect.

/**
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I16 — FR-6, FR-7, FR-8). The first run's
 * last two steps — फोनच्या परवानग्या, then the welcome written for the role — come AFTER the farm
 * is created or joined (PLR-D9 T8), so they need the farm the person is now IN. `AppContent` owns
 * that list (/farms/mine, Active seats only) and hands the open one down. Optional, so a caller
 * that passes nothing gets exactly the router body (no farm → no first-run step).
 */
export interface FirstRunFarm {
    name: string;
    role: string;
}

interface AppRouterProps {
    firstRunFarm?: FirstRunFarm | null;
    /** False while the farm lists have not answered yet (so "no farm" is not yet known). */
    farmsKnown?: boolean;
}

const AppRouter: React.FC<AppRouterProps> = ({ firstRunFarm = null, farmsKnown = true }) => {
    const navigation = useAppNavigationState();
    const context = useAppLogState();
    const data = useAppDataState();
    const voice = useAppVoiceState();
    const commands = useAppCommandsState();
    const weather = useAppWeatherState();
    const { handleReset, lastSavedLogSummary, lastSavedLogIds } = useAppUiRuntime();

    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane B1, 10 Dec - the shorter startup): the permissions
    // explainer (`OnboardingPermissionsPage`, once-only key `shramsafal_permissions_granted`) is no longer a first-run step. The
    // permission list (microphone, camera, location, files, internet) is a paragraph of the notice he reads before his number
    // leaves the phone, and the phone asks for each permission when it is first used. The key is neither read nor written here
    // any more: a phone that holds it is unaffected (P11), and the page's own file stays for the day it is wanted again.
    // The welcome written for the role — the LAST first-run step (it was the first, right after login).
    // R14 B2: the three keys are `FIRST_RUN_SEEN_KEYS`, and each is read again when they are written for a returning person
    // after his first farm list (`markFirstRunSeen`): a read taken before that write would keep showing the first run.
    const [welcomeKey, voiceKey, firstRecordCardKey] = FIRST_RUN_SEEN_KEYS;
    const [welcomeSeen, setWelcomeSeen, welcomeLoaded] = useUiPref<boolean>(
        welcomeKey,
        typeof window === 'undefined',
        { rereadOn: onFirstRunMarked },
    );
    // The founder's welcome voice note, between the permissions and the role welcome. Founder decision
    // 2026-11-26: compulsory for EACH user, the gentle skip kept — so it has its own once-only key, and an
    // installed user who passed both steps above long ago hears it once (the one deliberate exception to
    // "sees neither again", P11; it adds a screen, it changes nothing he already has).
    const [voiceSeen, setVoiceSeen, voiceLoaded] = useUiPref<boolean>(
        voiceKey,
        typeof window === 'undefined',
        { rereadOn: onFirstRunMarked },
    );
    // ONE "finished" callback for the voice note's whole life (R1 04-A): the background sync redraws
    // this router every 15 s, and a new callback on each redraw used to restart the note's player.
    // Above every early return (rules of hooks).
    const setVoiceSeenRef = React.useRef(setVoiceSeen);
    React.useEffect(() => { setVoiceSeenRef.current = setVoiceSeen; });
    const onWelcomeVoiceDone = React.useCallback(() => setVoiceSeenRef.current(true), []);
    // Repair R1-g 1a (founder Q5, 27 Nov; CTO ruling 1) — the first-record card after "चला, सुरुवात करूया": its OWN
    // once-only key, written "due" (false) only when a co-owner seat leaves the role welcome; for the primary owner (who no longer
    // gets the role welcome, lane S2) it is due while the welcome is not marked seen. No row reads "seen", so an installed phone
    // that passed the first run long ago never sees it (P11).
    const [firstRecordCardSeen, setFirstRecordCardSeen, firstRecordCardLoaded] = useUiPref<boolean>(
        firstRecordCardKey,
        FIRST_RECORD_CARD_FALLBACK,
        { rereadOn: onFirstRunMarked },
    );
    // 10 Dec (pilot lane B1): true once a first-run step was PASSED in this visit. The welcome story is offered on a LATER
    // visit - never in the same visit as the farm-ready screen, which is where the first record is asked for.
    const [passedFirstRunStepThisVisit, setPassedFirstRunStepThisVisit] = React.useState(false);
    const { getTodayCounts, getContextColorIndicator } = useAppViewHelpers();
    // Session's active farm — threaded into ctx so the hook-free route render
    // functions (mainView) can reach it. See AppRouterContext.activeFarmId.
    // `currentFarm` (its role) decides the hidden tabs (a worker gets no तुलना) and the work home's
    // हजेरी door; the first run's welcome reads its role from `firstRunFarm` instead.
    const { currentFarmId, currentFarm, meContext } = useFarmContext();
    // lane MU-3 fix 1 (F11) — the money doors read the same answer the pull's purge applied.
    const storedAccessScopes = useStoredAccessScopes();
    const userId = meContext?.me?.userId ?? null;

    const { currentRoute, setCurrentRoute, mainView, setMainView, logIntent, setLogIntent, lastLabourLogIds } = navigation;
    // lane CMP-D1 (founder D-81): from the seat's authorities, live or last known for this farm; unknown hides it.
    const seatForTabs = useSeatForTabs(currentFarmId, currentFarm);
    const hiddenViews = hiddenMainViewsFor(seatForTabs);
    // lane SCH-OWN-b (founder D-88 = 2): the own-schedule maker is shown from the same seat, by the same fail-closed rule.
    const maySeeOwnScheduleMaker = mayMakeOwnSchedule(seatForTabs);
    // A tab this person may not open is never left on screen (e.g. a farm switch from an owner seat to a
    // worker seat while तुलना was open): back to आजची कामे. Above every early return (rules of hooks).
    const onHiddenView = hiddenViews.includes(mainView);
    React.useEffect(() => {
        if (onHiddenView) setMainView('log');
    }, [onHiddenView, setMainView]);

    // spec: plr-d10-redesign-real-integration-2026-10-25 (I12, H10) — the work home's हजेरी door.
    // Owner tier by the server-told role; anyone else (never a worker, never an unknown role) only
    // with the owner's labour grant AS THE SERVER ANSWERS IT: asked when the tab opens online, so a
    // मुकादम on a fresh phone sees the door on first use (I12-V1-M2). Hidden while unknown.
    const farmRole = currentFarm?.role ?? null;
    const canOpenAttendanceFromHome = useHomeAttendanceDoor({
        role: farmRole, userId, farmId: currentFarmId, active: currentRoute === 'main' && mainView === 'log',
    });
    const { logScope, setLogScope, currentLogContext, hasActiveLogContext, isContextReady } = context;
    const {
        isDemoMode, setIsDemoMode,
        farmerProfile, setFarmerProfile, farmPeople,
        crops, mockHistory, realHistory,
        handleUpdateCrops, handleAddPerson, handleDeletePerson,
        setLedgerDefaults, ledgerDefaults,
        userResources, setUserResources,
        plannedTasks, handleSaveTask, handleUpdateTask,
        showTaskCreationSheet, setShowTaskCreationSheet,
    } = data;
    const {
        status, setStatus, mode, setMode,
        recordingSegment, setRecordingSegment,
        handleAudioReady, handleTextReady,
        error, errorTranscript,
        draftLog, setDraftLog, provenance,
        // SARVAM_PRIMARY_VOICE_PIPELINE_2026-05-28 — LiveCaption Way-2.
        voiceStreamingPhase, liveCaption, clarificationNeeded,
        continuityLevel, savedPendingCaptureId,
        voiceResult, saveCheckedDraft,
    } = voice;

    const weatherData = weather.weatherData;
    const weatherStatus = weather.weatherStatus;
    const boundaryUnset = weather.boundaryUnset;
    const refetchWeather = weather.refetchWeather;
    const handleManualSubmit = commands.handleManualSubmit;
    const handleUpdateNote = commands.handleUpdateNote;
    const history = isDemoMode ? mockHistory : realHistory;

    // DFES Phase 0: Review Inbox / QuickLog / Reflect-focus modals.
    //
    // FINDING F3 — `showCloseDaySummary` / `showCloseYesterdaySummary` used
    // to live here too. Commit `0e4ad118` deleted their only readers from
    // `mainView.tsx` (spec §4.2 moved the Daily Closure card and the
    // yesterday-not-closed block into the waiting drawer), leaving two
    // booleans that three live code paths still WROTE and nothing rendered.
    // They are gone rather than re-read: the drawer is the destination now,
    // and a flag no component reads is a promise the UI cannot keep.
    const [showReviewInbox, setShowReviewInbox] = React.useState(false);
    const [showQuickLog, setShowQuickLog] = React.useState(false);
    // wave-3.10, founder decision 8 — the optional reason chips after he declares a
    // no-work day. Lifted here alongside showQuickLog because the two hand off to
    // each other and both live in renderGlobalSheets.
    const [showNoWorkReason, setShowNoWorkReason] = React.useState(false);
    const [reflectFocusRequest, setReflectFocusRequest] = React.useState<{ logId: string; date: string; plotId?: string } | null>(null);
    // spec: plr-d10 (I14, H16) — लक्ष द्या's "तुकडा पहा" opens the overview on that plot.
    const [reflectFocusPlotId, setReflectFocusPlotId] = React.useState<string | null>(null);
    // Lane L8c-3 - the task the open recording is being made for (kept here, above the tab boundary, like the recording itself).
    const [completingTaskState, setCompletingTask] = React.useState<CompletingTask | null>(null);
    // Fix round 1 (L001): ONE mechanism. The reference is bound to the visit its door opened (the log view of the home tabs, on the
    // farm it was tapped on - `taskReferenceHolds`). Once he has been there, the moment he is anywhere else - the bottom bar, another
    // screen, another farm - the router drops it, whichever way he left (no caller has to remember to), and it is never handed on in
    // that render. Before he has arrived (the door's own navigation lands a render later) it is kept. A different person signing in
    // drops it too. A later recording is therefore an ordinary one.
    const [visitReached, setVisitReached] = React.useState(false);
    const inVisit = taskReferenceHolds(completingTaskState, { route: currentRoute, mainView, farmId: currentFarmId });
    const completingTask = completingTaskState !== null && (inVisit || !visitReached) ? completingTaskState : null;
    React.useEffect(() => {
        if (completingTaskState === null) { if (visitReached) setVisitReached(false); return; }
        if (inVisit && !visitReached) setVisitReached(true);
        else if (!inVisit && visitReached) { setCompletingTask(null); setVisitReached(false); }
    }, [completingTaskState, inVisit, visitReached]);
    React.useEffect(() => { setCompletingTask(null); }, [userId, currentFarmId]);
    // register S9 / G65 — the one save path reads the task in force here, so the record says it is that task's done-record.
    const taskInForce = React.useRef(completingTask);
    taskInForce.current = completingTask;
    React.useEffect(() => { setTaskBeingDoneProvider(() => taskInForce.current); return () => setTaskBeingDoneProvider(null); }, []);

    // Lane E1 (founder 2026-10-30: "I don't want this [old] UI anywhere in the app") — "बदला" on any saved entry (the
    // result screen, आढावा, the saved card) opens the speak-the-change screen over the screen he is on
    // (`core/speak/SpeakHost`). The English MULCHING / PRUNING form (`ManualEntry` in 'manual' mode) is no longer
    // reached from here.
    const handleEditLog = (log: DailyLog) => { openCorrection(log.id); };
    // What "जतन करा" on that screen saves through: the old form's own edit path (new content version, P3).
    const correctionSave: CorrectionSaveDeps = {
        updateLog: (logId, updates, profile, reason) => commands.service.updateLog(logId, updates, profile, reason),
        setHistory: data.setHistory,
        profile: farmerProfile,
        toast: (message, type) => window.dispatchEvent(new CustomEvent('agrisync:toast', { detail: { message, type } })),
        // In-app test 30 Nov (item 2): demo data never reaches the reminder store (as `rememberLogTasks`).
        ...(isDemoMode && { followReminders: () => undefined }),
    };
    // S5 (D-206) — a rate-list estimate is confirmed through this same edit path (one new expense line, a new content version).
    const latestCorrectionSave = React.useRef(correctionSave);
    latestCorrectionSave.current = correctionSave;
    React.useEffect(() => {
        setRateConfirmSaver({
            updateLog: (...args) => latestCorrectionSave.current.updateLog(...args),
            setHistory: update => latestCorrectionSave.current.setHistory(update),
            get profile() { return latestCorrectionSave.current.profile; },
        });
        return () => setRateConfirmSaver(null);
    }, []);
    // Lane OF-S — the result screen's day chip moves the recording's entries through the SAME queued move as "दिवस बदला".
    const moveSavedDay = async (logs: readonly DailyLog[], dateKey: string): Promise<void> => {
        for (const log of logs) {
            await queueSavedEntryMove(log, { dateKey }, { crops, updateLog: correctionSave.updateLog, setHistory: correctionSave.setHistory, profile: farmerProfile });
        }
    };
    // D-204 — "which crop was this?" answered on the result screen: the record goes to the place he picked, by that same move.
    const answerOpenPlace = (log: DailyLog, scope: LogScope): Promise<DailyLog> =>
        queueSavedEntryMove(log, { scope }, { crops, updateLog: correctionSave.updateLog, setHistory: correctionSave.setHistory, profile: farmerProfile });

    const selectedScopeCropIds = React.useMemo(
        () => (logScope.selectedCropIds || [])
            .filter(cropId => cropId && cropId !== 'FARM_GLOBAL'),
        [logScope.selectedCropIds],
    );
    const selectedScopePlotIds = React.useMemo(
        () => (logScope.selectedPlotIds || []).filter(Boolean),
        [logScope.selectedPlotIds],
    );

    const derivations = useAppRouterDerivations({
        farmerProfile,
        crops,
        history,
        plannedTasks,
        selectedCropIds: selectedScopeCropIds,
        selectedPlotIds: selectedScopePlotIds,
    });

    useNudgeRouteEffect({
        setCurrentRoute,
        setMainView,
    });
    useReminderTap({ setCurrentRoute });

    // FINDING F2 — the waiting drawer's `approval` row opens THIS router's
    // `ReviewInboxSheet` (mounted in `globalSheets.tsx`). The row lives in
    // `AppHeader`, which renders as a sibling of `<AppFeatureProviders>` in
    // `AppContent.tsx` and has no prop path to `setShowReviewInbox` — so the
    // hop arrives as a window event. See
    // `features/oversight/oversightNavigationEvents.ts` for why, and for the
    // effect-ordering check.
    useOpenSurfaceRequest(OPEN_REVIEW_INBOX_EVENT, () => setShowReviewInbox(true));
    // pilot lane PERM (S5.3) — the saved screen's "सेटिंग बदला": the setup hub (it opens माझी टीम from the key the button left).
    useOpenSurfaceRequest(OPEN_TEAM_SETTING_EVENT, () => setCurrentRoute('profile'));

    // spec: 2026-07-13-labour-attendance-approval-design (Task 3.6) —
    // arriving at the log page with logIntent === 'labour' auto-scrolls the
    // labour banner + crop/plot picker into view. See
    // ./hooks/useLabourLogArrivalScroll.ts for the full rationale.
    // NOTE: this hook call must stay ABOVE every conditional return below —
    // React hooks must run unconditionally on every render.
    useLabourLogArrivalScroll({ currentRoute, mainView, logIntent });

    // Labour V2 R1 Task 3.4a — the labour auto-submit that lived here was
    // DELETED. A labour parse now lands on features/labour/components/
    // AttendanceResult.tsx and is saved ONLY by the farmer pressing बरोबर
    // (trust rule 5; useVoiceRecorder.ts's "never skip to auto-save" holds
    // on this door again). The 2026-08-31 ruling it implemented is
    // superseded by the founder's 2026-09-01 final direction §7 / D1–D3.

    // spec: plr-d10-redesign-real-integration-2026-10-25 (I16). A mocked pref without a third
    // element reads as loaded. Until both prefs have answered, nothing first-run is decided — an
    // installed user must not see a flash of a step he passed long ago. The farm list's wait is
    // bounded by `useFarmContextState` (FARM_LIST_WAIT_MS): a list that has not answered by then
    // reads as "not known to have a farm", and a late answer still lands.
    // 10 Dec (pilot lane B1): the story (`WelcomeStory`) is due only after the role welcome / farm-ready screen were passed - on
    // a later visit for a new farmer, as before for an installed phone that never heard it (the one deliberate exception, P11).
    const storyDue = !voiceSeen && welcomeSeen && firstRecordCardSeen && !passedFirstRunStepThisVisit;
    const firstRunPending = !welcomeSeen || storyDue || !firstRecordCardSeen || firstRecordCardLoaded === false;
    // R1-g 1a — the card's two answers. "बोलायला सुरुवात करा": the farm's own voice entry (`firstRecordStart.ts`: on a farm
    // with no crop, "संपूर्ण शेत" and the mic; with crops, the crop step). "नंतर सांगेन": Home. Either way it is answered for good.
    const onFirstRecordStart = () => {
        setFirstRecordCardSeen(true);
        clearFarmJustCreated();
        startFirstRecord(
            { status, draftLog, handleReset, setLogScope, setMode, setMainView, setCompletingTask, currentRoute, setCurrentRoute },
            { cropCount: crops.length, wholeFarmOffered: !plotsOnlyOnFarm(storedAccessScopes, currentFarmId, currentFarm) },
        );
    };
    const onFirstRecordLater = () => {
        setFirstRecordCardSeen(true);
        clearFarmJustCreated();
        if (currentRoute !== 'main') setCurrentRoute('main');
        if (mainView !== 'log') setMainView('log');
    };
    // The farm-ready screen's two doors ("नमुना पहा", "तुमच्या शेतातला खरा प्लॉट जोडा"): the card's own button already left the request
    // with lane B2's `plotDoors` (`openAddPlot()` / `startSampleTour()`). The card is answered for good and he lands on Home;
    // `PlotsHost` (mounted below, in the normal body) takes the waiting request the moment it mounts and opens the cards or the tour.
    const onFirstRecordDoor = onFirstRecordLater;
    if (firstRunPending) {
        if (welcomeLoaded === false || voiceLoaded === false || firstRecordCardLoaded === false
            || (!firstRunFarm && !farmsKnown)) {
            // Round-2 review WAIT-1: a spinner and "उघडत आहे…" after a beat, not an empty area.
            return <FirstRunWait />;
        }
        // With no farm yet the 0-farm doors (MinimalOnboarding, drawn by AppContent) are on top;
        // a person whose only seat is a request still waiting stays there ("विनंती पाठवली").
        if (firstRunFarm) {
            // The welcome story: offered on a visit AFTER the first one (see `storyDue`). Plays by itself after a short live intro;
            // skip asks once, then moves on. The same plain welcome for every seat: nothing here says who owns the farm.
            if (storyDue) {
                return (
                    <React.Suspense fallback={<RouteLoader />}>
                        <WelcomeStory onDone={onWelcomeVoiceDone} />
                    </React.Suspense>
                );
            }
            // Repair R3 lane S2 (V6a-B; R1 plan §05): the PRIMARY owner does not get the old "अभिनंदन! … चला, सुरुवात करूया"
            // screen ("तुम्ही … चे मालक आहात" — an ownership claim the founder does not want). 10 Dec (pilot lane B1): the
            // congratulation and the farm's board now sit on his first-record card (the "farm ready" screen) with the first
            // question and the two plot doors. An existing owner on a new phone goes straight on to it (R1 §06). Every joiner
            // (सहमालक, मुकादम, worker, adviser) keeps the role welcome with its "‹शेत› वर तुम्ही ‹भूमिका› आहात" line.
            const primaryOwner = toWelcomeRole(firstRunFarm.role) === 'owner';
            if (!welcomeSeen && !primaryOwner) {
                return (
                    <React.Suspense fallback={<RouteLoader />}>
                        <WelcomeScreen
                            onContinue={() => {
                                // R1-g 1a: an owner or co-owner seat gets the first-record card next; anyone else lands as today.
                                if (mayOfferFirstRecord(firstRunFarm.role)) setFirstRecordCardSeen(false);
                                setPassedFirstRunStepThisVisit(true);
                                setWelcomeSeen(true);
                            }}
                            farmRole={firstRunFarm.role}
                            farmName={firstRunFarm.name}
                        />
                    </React.Suspense>
                );
            }
            const ownerCardDue = primaryOwner && !welcomeSeen;
            if ((ownerCardDue || !firstRecordCardSeen) && mayOfferFirstRecord(firstRunFarm.role)) {
                // Its "← मागे" re-opens the role welcome for a co-owner. The primary owner has none: the step before it is his
                // farm's name, already saved on the server (round-1 review F1 / FR-8-a: a back there would offer a change the app cannot make).
                const answered = (go: () => void) => () => {
                    setPassedFirstRunStepThisVisit(true);
                    if (!welcomeSeen) setWelcomeSeen(true);
                    go();
                };
                return (
                    <React.Suspense fallback={<RouteLoader />}>
                        <FirstRecordCard onStart={answered(onFirstRecordStart)} onLater={answered(onFirstRecordLater)}
                            onBack={primaryOwner ? undefined : () => setWelcomeSeen(false)}
                            farmName={primaryOwner ? firstRunFarm.name : undefined}
                            congratulate={primaryOwner && currentFarmId !== null && peekFarmJustCreated() === currentFarmId}
                            doors={primaryOwner}
                            onAddPlot={answered(onFirstRecordDoor)} onSample={answered(onFirstRecordDoor)} />
                    </React.Suspense>
                );
            }
        }
    }

    // Snapshot ctx every route render-function consumes. Keeps the route
    // modules free of hook calls (which would violate rules-of-hooks if
    // invoked conditionally).
    const ctx: AppRouterContext = {
        activeFarmId: currentFarmId,
        currentRoute, setCurrentRoute, mainView, setMainView,
        hiddenViews,
        goBackOr: navigation.goBackOr,
        openPlace: navigation.openPlace,
        logIntent, setLogIntent, lastLabourLogIds,
        logHomePending: navigation.logHomePending,
        consumeLogHome: navigation.consumeLogHome,
        requestLogHome: navigation.requestLogHome,
        farmRole,
        // S5 review minor 3: not known (no server permissions yet) stays `undefined` - a confirmed line is locked until it is known.
        mayReviewMoney: currentFarm && Array.isArray(currentFarm.permissions) ? mayChangeRecordedMoney(currentFarm) : undefined,
        // lane MU-3 — the money doors follow the server's see-money answer, never the label: the pull's stored answer
        // (fix 1, F11), `/me/context` only before it.
        maySeeMoney: seeMoneyDoor(storedAccessScopes, currentFarmId, currentFarm),
        // lane L8b-1 (founder D-73) — the planning doors follow the server's PlanWork answer, never the label.
        mayPlanWork: holdsAuthority(currentFarm, AUTHORITY.planWork),
        // lane L8c-2 (D-24, D-26) - the plan door and form follow the server's PlanWork / AssignWork answers (the primary account
        // holder holds both by definition); another person may be chosen only with AssignWork.
        meUserId: userId,
        isPrimaryOwner: isPrimaryAccountHolderRole(currentFarm?.role),
        completingTask, setCompletingTask,
        mayAssignWork: isPrimaryAccountHolderRole(currentFarm?.role) || holdsAuthority(currentFarm, AUTHORITY.assignWork),
        mayOpenPlanner: isPrimaryAccountHolderRole(currentFarm?.role)
            || holdsAuthority(currentFarm, AUTHORITY.planWork) || holdsAuthority(currentFarm, AUTHORITY.assignWork),
        mayMakeOwnSchedule: maySeeOwnScheduleMaker,
        canOpenAttendanceFromHome,
        logScope, setLogScope, currentLogContext, hasActiveLogContext, isContextReady,
        isDemoMode, setIsDemoMode,
        farmerProfile, setFarmerProfile, farmPeople,
        crops, handleUpdateCrops, handleAddPerson, handleDeletePerson,
        setLedgerDefaults, ledgerDefaults,
        userResources, setUserResources,
        plannedTasks, handleSaveTask, handleUpdateTask,
        showTaskCreationSheet, setShowTaskCreationSheet,
        history, mockHistory,
        status, setStatus, mode, setMode,
        recordingSegment, setRecordingSegment,
        handleAudioReady, handleTextReady,
        error, errorTranscript,
        draftLog, setDraftLog, provenance,
        voiceStreamingPhase, liveCaption, clarificationNeeded,
        continuityLevel, savedPendingCaptureId,
        voiceResult, saveCheckedDraft,
        weatherData,
        weatherStatus,
        boundaryUnset,
        refetchWeather,
        handleManualSubmit, handleUpdateNote,
        handleReset, lastSavedLogSummary, lastSavedLogIds,
        getTodayCounts, getContextColorIndicator,
        showReviewInbox, setShowReviewInbox,
        showQuickLog, setShowQuickLog,
        showNoWorkReason, setShowNoWorkReason,
        reflectFocusRequest, setReflectFocusRequest,
        reflectFocusPlotId, setReflectFocusPlotId,
        ownerDisplayName: derivations.ownerDisplayName,
        operatorNameById: derivations.operatorNameById,
        todayDateKey: derivations.todayDateKey,
        yesterdayDate: derivations.yesterdayDate,
        todayLogs: derivations.todayLogs,
        todayDayState: derivations.todayDayState,
        yesterdayDayState: derivations.yesterdayDayState,
        costSnapshot: derivations.costSnapshot,
        yesterdayCost: derivations.yesterdayCost,
        handleEditLog,
        moveSavedDay,
        answerOpenPlace,
        getLogContextSnapshot: derivations.getLogContextSnapshot,
    };

    return (
        <React.Suspense fallback={<RouteLoader />}>
            <div className="relative w-full">
                {/* spec: plr-d10-redesign-real-integration-2026-10-25 (I17) — re-tapping the place he is in
                    (bottom bar / सेट-अप केंद्र) bumps `placeResetKey`, which remounts it at its first screen. */}
                <SimpleRoutes ctx={ctx} resetKey={navigation.placeResetKey} />

                {/* Task 14, change 5 — the slide transition + swipe every
                    other route already has, extended to Log/Reflect/Compare.
                    `disabled` (spec §P-I): `renderLogView` returns null the
                    moment `mainView !== 'log'`, so an unguarded swipe unmounts
                    the live recorder. `status` here is the SAME `voice.status`
                    `AppContent.tsx` reads for the tap path's `disabled`, put
                    through the SAME predicate. */}
                <MainViewTransition
                    view={mainView}
                    onChangeView={setMainView}
                    disabled={isRecordingPathBusy(status)}
                    hiddenViews={hiddenViews}
                >
                    {renderReflectView(ctx)}
                    {renderCompareView(ctx)}
                    {renderLogView(ctx)}
                </MainViewTransition>

                {renderGlobalSheets(ctx)}
                <SpeakHost ctx={ctx} save={correctionSave} />
                {/* R18 W3.5 / phone test T11 — the calm kept-safe screen, once for every mic path (the log tab and the one mic). */}
                <KeptSafeHost ctx={ctx} />
                <TaskDoneHost ctx={ctx} />
                <PlotsHost ctx={ctx} />
                <MoneyQuestionsHost busy={moneyQuestionsMustWait(ctx)} nameOf={id => ctx.operatorNameById.get(id)} />
            </div>
        </React.Suspense>
    );
};

export default AppRouter;
