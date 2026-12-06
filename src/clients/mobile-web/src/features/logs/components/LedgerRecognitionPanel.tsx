/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * LedgerRecognitionPanel — Ledger "Saved" recognition surface host. Owns the
 * single useFarmerEngagement fetch for the current farm and feeds both the
 * (understandingMeter-gated) question/gap surface — via MeterQuestionHost, which
 * additionally threads the Phase 5 combined D8 question in behind the
 * stageQuestions flag — and the (disciplineSystem-gated) DisciplineStrip.
 * Each child self-gates on its flag, and the fetches self-gate on the DFES
 * flags, so this panel renders unconditionally and is inert + network-silent
 * in production while all flags are OFF.
 *
 * 2026-07-19 (founder request): the Day Understanding Score + UnderstandingBar
 * were moved OUT of this panel into a farm-day card (DayUnderstandingCard). That
 * card was then deleted (founder decision D-122, 2026-11-09): the saved surface
 * shows no farm-day score, and the PLOT meter on the result screen (ResultHero)
 * is the only understanding number.
 *
 * Task 3B (spec: dfes-companion-2026-07-11): this is also where the
 * DailyQuestionInputs object is assembled, so it's the call site for
 * computeScheduleGap (Task 3A's pure "planned but not done today" signal) —
 * gated on the SAME stageQuestions+farmId condition MeterQuestionHost uses
 * for useDfesQuestion, so a flag-OFF build never runs the plan derivation.
 *
 * Task 4A (spec: dfes-companion-2026-07-11): same call site, same gate, now
 * also builds WeatherTriggerContext from the live `weather` (DetailedWeather)
 * prop — wakes the P1/P2 forward-looking safety/weather questions
 * (safety.spray_wind_high / weather.rain_before_spray), which were dormant
 * because `weather` was never populated on DailyQuestionInputs. Forward-
 * looking planning caution ("wind's high / rain likely before your spray"),
 * never a judgement of past work. `hasActiveAlert` is deliberately omitted —
 * threading the saved log's own weatherStamp `alerts` into this context is
 * out of scope here (KISS), even though Task 4B below widens `savedLog` to
 * the full `DailyLog` (so weatherStamp IS reachable from this panel now);
 * `hasActiveAlert` is optional on WeatherTriggerContext so omitting it is
 * honest, not a fabrication.
 *
 * Task 4B (spec: dfes-companion-2026-07-11): `savedLog` is widened from
 * `{ understanding? }` to the full `DailyLog` (mainView already passes the
 * full saved-log object — backward-compatible, same widening 3B already did
 * for `allLogs`), so this call site can also run reconcileWeather (the pure
 * "severe weather, no logged impact" care-check signal) under the SAME
 * questionsEnabled gate as scheduleContext/weatherContext.
 *
 * Task 7 (spec: dfes-farmer-facing-deploy-readiness-2026-08-14): same call
 * site, same gate, now also runs computePreviousLog over the SAME `allLogs`
 * ledger — the farmer's most recent prior working day, so the day's question
 * can refer back to real work ("{daysAgo} दिवसांपूर्वी {lastActivity}") instead of
 * asking in a vacuum. `resolvedDate` is the SAVED log's own date, so the log
 * just written is never cited as "last time". No prior working log means the
 * field stays undefined and the clause disappears (P4 — never invented).
 *
 * Task 8 (spec: dfes-companion-2026-07-11): this is also the fire-once
 * wire for "Sathi talks back" — the same live `engagement` this panel
 * already fetches carries `unlockStatus`, so a `useEffect` here speaks the
 * one warm Marathi unlock line (web speechSynthesis) the FIRST time this
 * panel observes `unlocked` for a given farm. Because this panel remounts
 * on every save (per Slice 3b's own doc above), the guard is a durable
 * localStorage flag (unlockSpeechStore), not a ref — a ref would reset on
 * every remount and re-speak on every subsequent save.
 */
import React, { useEffect, useState } from 'react';
import type { DailyLog } from '../../../domain/types/log.types';
import type { CropProfile } from '../../../types';
import type { DetailedWeather } from '../../../domain/types/weather.types';
import { FEATURE_FLAGS } from '../../../app/featureFlags';
import { t as translateForced } from '../../../i18n/translations';
import { useFarmerEngagement } from '../hooks/useFarmerEngagement';
import { computeScheduleGap } from '../services/dfesScheduleWindow';
import { findMissedCards } from '../services/dfesWhyNot';
import { computeStageQuestion } from '../services/dfesStageQuestion';
import { loadTaskStageState, type TaskStageState } from '../services/taskStageSource';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { reconcileWeather } from '../services/dfesWeatherReconcile';
import { computePreviousLog } from '../services/dfesPreviousLog';
import { computeTodayWork } from '../services/dfesTodayWork';
import {
    settlePendingQuestionAnswer, type PendingQuestionAnswer,
} from '../services/pendingQuestionAnswer';
import type { WeatherTriggerContext } from '../services/dfesQuestionEngine';
import { speakUnlockReward } from '../../../infrastructure/voice/speakUnlockReward';
import { wasUnlockSpoken, markUnlockSpoken } from '../../../infrastructure/storage/unlockSpeechStore';
import { MeterQuestionHost } from './MeterQuestionHost';
import { DisciplineStrip } from './DisciplineStrip';
import SurfaceSection from './shramsathi/SurfaceSection';
import { getDateKey } from '../../../core/domain/services/DateKeyService';
import { SathiAppreciation } from './SathiAppreciation';

/**
 * Task 4A: project the live WeatherWidget data (DetailedWeather) onto the
 * question engine's WeatherTriggerContext. Never fabricates a field — each
 * one is included only when the source data actually has it, and the whole
 * context collapses to `undefined` when NONE of them are present (mirrors
 * computeScheduleGap's `?? undefined` pattern above).
 */
function buildWeatherContext(weather: DetailedWeather | null | undefined): WeatherTriggerContext | undefined {
    const windKph = weather?.current?.current?.windKph;
    const rainProbNext6h = weather?.current?.forecast?.rainProb;
    const conditionText = weather?.current?.current?.conditionText;
    if (windKph === undefined && rainProbNext6h === undefined && conditionText === undefined) {
        return undefined;
    }
    return { windKph, rainProbNext6h, conditionText };
}

export interface LedgerRecognitionPanelProps {
    farmId: string | null;
    /** Phase 5: the saved log's plot, feeds the D8 question's plot-scoped telemetry. */
    plotId?: string | null;
    /** Phase 5: the saved log's crop name, resolves the D8 question's {crop} placeholder. */
    crop?: string;
    /** Phase 5: the saved log's local date ('YYYY-MM-DD'); falls back to today. */
    todayLocalDate?: string;
    /**
     * Task 3B: the farmer's crops/plots (same `crops` prop mainView hands its
     * other siblings, e.g. ReflectPage/ComparePage) — feeds computeScheduleGap's
     * plot-schedule lookup. Optional/defaulted so this panel keeps working
     * everywhere it's already mounted without crops in scope.
     */
    crops?: CropProfile[];
    /**
     * Task 4B: widened from `{ understanding? }` to the full DailyLog so this
     * panel can also read `weatherStamp`/`disturbance` for reconcileWeather.
     * mainView already passes the full saved-log object here (backward-compatible).
     */
    savedLog?: DailyLog;
    allLogs?: DailyLog[];
    /**
     * Task 4A: the live WeatherWidget data (mainView's `weatherData`, same
     * object the header widget renders) — feeds WeatherTriggerContext.
     * Optional/defaulted so this panel keeps working everywhere it's already
     * mounted without weather in scope (same pattern as `crops` in 3B).
     */
    weather?: DetailedWeather | null;
    /**
     * wave-3.7, founder decision 3 — the route to the microphone. Handed straight through
     * to MeterQuestionHost; the router (mainView) stashes the pending answer and switches
     * to voice mode. Optional, so every surface that mounts this panel without a router in
     * scope keeps the bare-acknowledgement behaviour unchanged.
     */
    onAnswerBySpeaking?: (pending: PendingQuestionAnswer) => void;
    /**
     * spec: plr-d10 (lane L6b) — 'sathi' on the ONE result screen: the question takes the founder's designed amber
     * card, which carries its own heading, so the "साथीला अजून हवं आहे" section frame and its "हे सांगितलं तर आकडा
     * वाढेल" note are not put around it (founder 2026-10-24: never "the number will rise"). Default: unchanged.
     */
    look?: 'card' | 'sathi';
    /**
     * Lane DFES-Q (founder D-D, D-H) - true for a person who plans the farm's work (the server's PlanWork answer, as the router's
     * `mayPlanWork`). Only such a person is asked "why wasn't this done?". Default false: never asked (fail closed).
     */
    mayPlanWork?: boolean;
    /** Lane DFES-Q - opens "त्या दिवसाचं काम सांगा" for a day; handed to the why-not card. */
    onTellPastDay?: (dateKey: string) => void;
    /**
     * Part 03 B4 — a product question holds the screen's ONE question slot (`ProductPurposeSlot`): the day's question waits (it is
     * neither picked nor fetched). Everything else in this panel (the spoken-answer settle, the streak) is unchanged. Default false.
     */
    holdQuestion?: boolean;
}

export function LedgerRecognitionPanel({
    farmId,
    plotId = null,
    crop = '',
    todayLocalDate,
    crops = [],
    savedLog,
    allLogs = [],
    weather = null,
    onAnswerBySpeaking,
    look = 'card',
    mayPlanWork = false,
    onTellPastDay,
    holdQuestion = false,
}: LedgerRecognitionPanelProps): React.ReactElement {
    const { engagement } = useFarmerEngagement(farmId);
    const resolvedDate = todayLocalDate ?? new Date().toISOString().slice(0, 10);

    // Task 3B: same gate MeterQuestionHost derives for useDfesQuestion — only
    // run the plan-derivation-backed gap lookup when the question surface can
    // actually use the result, so a flag-OFF (or farm-less) render does zero
    // extra work. Recomputed every render, same as `questionInputs`/`resolvedDate`
    // below (this component memoizes nothing today, so this follows suit).
    const questionsEnabled = FEATURE_FLAGS.stageQuestions && !!farmId;
    const scheduleContext = questionsEnabled
        ? computeScheduleGap(crops, allLogs, plotId, resolvedDate) ?? undefined
        : undefined;
    // Lane DFES-Q (founder D-H): SAME gate, plus only a person who plans the work (D-D). Counted against the real India today, never
    // the saved log's day: a log told for a past day must not make an open task look passed.
    const missedCards = questionsEnabled && mayPlanWork
        ? findMissedCards({ crops, history: allLogs, plotId, todayLocalDate: getDateKey() })
        : undefined;
    // Lane DFES-Q (task 6): SAME gate - the plot's stage question for the real India today (a log told for a past day must not ask
    // about that old day's stage). In English mode no look line is asked (no English twin yet).
    const language = useOptionalLanguage()?.language;
    // Slice 12 - the stage question is read from the TASK the plot follows or owns (the phone's copy of the schedule and of its own works, so it works with no
    // internet). The question card waits for that one read; a plot with no task format (or no plot) waits for nothing and uses the embedded schedule as before.
    const wantsTaskStage = questionsEnabled && !!plotId;
    // Review B005: the read is held WITH its plot. When the record moves to another plot, the old plot's tasks are never
    // offered for the new one: until the new read arrives the card is 'loading' again, and the question is chosen afresh.
    const [taskRead, setTaskRead] = useState<{ plotId: string; state: TaskStageState | null } | null>(null);
    const taskStage: TaskStageState | null | 'loading' = !wantsTaskStage ? null : taskRead?.plotId === plotId ? taskRead.state : 'loading';
    useEffect(() => {
        if (!wantsTaskStage || !plotId) { setTaskRead(null); return; }
        let cancelled = false;
        const plotStart = crops.flatMap(c => c.plots).find(p => p.id === plotId)?.startDate ?? null;
        void loadTaskStageState({ plotId, plotStartDate: plotStart, todayKey: getDateKey(), language })
            .then(state => { if (!cancelled) setTaskRead({ plotId, state }); })
            .catch(() => { if (!cancelled) setTaskRead({ plotId, state: null }); });
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [wantsTaskStage, plotId, language, savedLog?.id]);
    const stageQuestion = questionsEnabled
        // While the phone reads the plot's tasks no stage question is offered at all (never the embedded json for a plot that may use the task format).
        ? taskStage === 'loading' ? undefined : computeStageQuestion({ crops, plotId, todayLocalDate: getDateKey(), language, taskStage }) ?? undefined
        : undefined;
    // Task 4A: SAME gate — a flag-OFF (or farm-less) render builds no weather
    // context either, zero extra work.
    const weatherContext = questionsEnabled ? buildWeatherContext(weather) : undefined;
    // Task 4B: SAME gate — a flag-OFF (or farm-less) render never runs the
    // severe-weather-reconciliation check either, zero extra work.
    const weatherReconcileContext = questionsEnabled ? reconcileWeather(savedLog) ?? undefined : undefined;
    // Task 7: SAME gate — the farmer's most recent prior working day, read off
    // the same real `allLogs` ledger the schedule gap already uses, so a
    // question can refer back to actual work. `undefined` when there is no such
    // log (P4: never invented) — resolvePrompt then drops the clause entirely.
    const previousLog = questionsEnabled
        ? computePreviousLog(allLogs, plotId, resolvedDate) ?? undefined
        : undefined;
    // wave-3.6 (Ruling 4): SAME gate — what Sathi believes THIS log recorded, so his
    // question can acknowledge the work before asking. Category-level approved Marathi
    // only (CATEGORY_LABEL_MR), never a quoted free-text activity title. `undefined`
    // when the log recorded no executed work: the engine then asks neutrally (P4).
    const todayWork = questionsEnabled
        ? computeTodayWork(savedLog) ?? undefined
        : undefined;

    // Task 8: "Sathi talks back" — fires the spoken unlock reward EXACTLY
    // ONCE ever per farm. Flag OFF returns immediately: no speak, no
    // localStorage write, byte-equivalent no-op. The line is read from the
    // `mr` translation directly (translateForced(..., 'mr')), never the
    // UI-language-bound `t()` — Sathi's SPOKEN persona is always Marathi,
    // regardless of what language the farmer reads the app in.
    // wave-3.7, founder decision 3 — HE SPOKE, SO KEEP HIS WORDS.
    //
    // This panel remounts on every save with the new `savedLog`, which makes it the one
    // place that sees "a parse came back" with the transcript attached. If an answer was
    // pending, the farmer's own words land on `question_events.response` here — verbatim,
    // never synthesised (P4), and attributed to the log the QUESTION was about rather than
    // the one he just spoke.
    //
    // THE FOLLOW-UP NEVER BLOCKS THE SAVE (spec reliability rules): by the time this runs
    // the log is already stored, the promise is deliberately not awaited, and
    // settlePendingQuestionAnswer swallows its own failures. A telemetry write that fails
    // must never surface to the farmer as a failed save.
    //
    // Keyed on the saved log's id: one settle per saved log, and a re-render with the same
    // log cannot fire a second write (the stash is emptied synchronously inside settle
    // anyway, so this is belt AND braces).
    const savedLogId = savedLog?.id;
    // Lane DFES-Q bug 1: his words are on `fullTranscript`. `transcriptSnapshot` is written by no production path, so reading it
    // alone dropped every spoken answer; it stays as the fallback for an older log that carries one. Blank is no answer (P4).
    const spokenText = savedLog?.fullTranscript?.trim() || savedLog?.transcriptSnapshot?.raw?.trim() || undefined;
    useEffect(() => {
        if (!savedLogId || !spokenText) return;
        void settlePendingQuestionAnswer({ transcript: spokenText });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [savedLogId]);

    useEffect(() => {
        if (!FEATURE_FLAGS.spokenUnlockReward) return;
        if (!farmId) return;
        if (engagement?.unlockStatus !== 'unlocked') return;
        if (wasUnlockSpoken(farmId)) return;
        speakUnlockReward(translateForced('dfes.unlockSpokenLine', 'mr'));
        markUnlockSpoken(farmId);
    }, [engagement?.unlockStatus, farmId]);

    // REDESIGN 2026-08-13 — the two children are different KINDS of thing and now
    // say so. The question is marigold ("साथीला अजून हवं आहे" — it needs the farmer);
    // the streak is emerald ("तुमचं सातत्य" — it is a reward). Each child still
    // self-gates on its own flag and returns null when off, so the section wrapper
    // is gated on the same flag — otherwise an empty coloured box would render.
    const question = (
        <MeterQuestionHost
            key={taskStage === 'loading' ? 'stage-reading' : 'stage-read'}
            farmId={farmId}
            plotId={plotId}
            score={savedLog?.understanding}
            allLogs={allLogs}
            engagement={engagement}
            onAnswerBySpeaking={onAnswerBySpeaking}
            look={look}
            onTellPastDay={onTellPastDay}
            holdQuestion={holdQuestion}
            questionInputs={{
                crop,
                todayLocalDate: resolvedDate,
                // Lane DFES-Q bug 2: the one-a-day guard counts against the real India today, not the saved log's day.
                askedOnLocalDate: getDateKey(),
                score: savedLog?.understanding,
                scheduleContext,
                missedCards,
                stageQuestion,
                weather: weatherContext,
                weatherReconcileContext,
                previousLog,
                // wave-3.1 (spec: dfes-companion-2026-07-11) — WHICH log this question is
                // about. It is what lets wave-3.2 ask Monday's and Wednesday's spray logs
                // for a dose each, while never asking the same log twice. Undefined before
                // a log is saved; the engine then keeps day-scoped cooldowns.
                sourceLogId: savedLog?.id,
                todayWork,
                // wave-3.6 — UNDEFINED on a manual entry, and that is deliberate:
                // isWorkRecognitionConfident reads undefined as "no model guessed
                // anything", the most certain case there is. Never coalesce it to a
                // number here; a `?? 0` would give every manual-entry farmer the
                // unsure wording about something he typed himself.
                parseConfidence: savedLog?.meta?.provenance?.confidenceScore,
                // plr-d10-ai-s6 (D10): a model's parse with no stated confidence is "no opinion", never "manual".
                parsedByModel: savedLog?.meta?.provenance?.source === 'ai',
                engagement: {
                    totalRichDays: engagement?.totalRichDays ?? 0,
                    unlockStatus: engagement?.unlockStatus ?? 'locked',
                },
            }}
        />
    );

    return (
        <div data-testid="ledger-recognition-panel">
            {FEATURE_FLAGS.understandingMeter && look !== 'sathi' ? (
                <SurfaceSection tone="ask" labelKey="dfes.sectionAsk" noteKey="dfes.askRaisesScore" testId="section-ask">
                    {question}
                </SurfaceSection>
            ) : (
                <>
                    {/* Lane DFES-Q: on the result screen Sathi first names each piece of work he logged (hidden until the
                        founder ticks the wording), then asks the day's one question. */}
                    {look === 'sathi' && savedLog ? <SathiAppreciation record={savedLog} /> : null}
                    {question}
                </>
            )}

            {FEATURE_FLAGS.disciplineSystem && engagement ? (
                <SurfaceSection tone="streak" labelKey="dfes.sectionStreak" testId="section-streak">
                    <DisciplineStrip engagement={engagement} />
                </SurfaceSection>
            ) : <DisciplineStrip engagement={engagement} />}
        </div>
    );
}
