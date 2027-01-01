/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane RF) — the work of ONE DAY on आढावा, recording by recording,
 * read the way the voice result screen reads it. Pure.
 *
 * Founder 2026-10-30: "a clarity of what work has been done, who has done it, when it was done, where you can listen".
 * So every piece of work here is a RECORDING (one save — the logs it became share one clock reading, one speaker and
 * one parse, `recordingKeyOf`), seen through the result screen's own model (`recordingOf`): what was understood,
 * who spoke it (a real name - the phone holder's own name too, lane IT5; never "तुम्ही"), when, typed or spoken, confirmed or not, and whether the
 * server holds only its task lines (`legacyPartial`, lane F1).
 *
 * Rules kept (doctrine P4 / P7):
 *   - nothing is summed or worked out across recordings: each one keeps its own values, as said;
 *   - a recording that named several plots stays ONE recording; a plot's view of it shows what was understood FOR
 *     THAT PLOT (its own logs), with his words and his voice taken from the log that carries them;
 *   - a deleted log is not work done; a day with nothing told is empty, never zeros;
 *   - money the person holding this phone may not see is left out (`withMoneyShown`, `WhoDeps.hideMoney`), his OWN recording too
 *     (R18, founder 31 Dec: "money must not appear anywhere on a phone unless the owner allowed it").
 */
import type { CropProfile, DailyLog } from '../../../types';
import { isOpenPlaceLog } from '../../../domain/logs/openPlace';
import { headlineOf } from '../../../core/navigation/activityFeedEntries';
import { approvalTrailOf, type ApprovalTrail } from '../../approval/approvalTrail';
import {
    PARTS, groupByRecording, primaryOf, recordingKeyOf, recordingOf, withoutInventedStoppage,
    type PartEntry, type PartKey, type RecordingView, type WhoDeps,
} from '../../logs/components/voiceResult/resultModel';
import { HIDDEN_MONEY } from '../../logs/components/voiceResult/hiddenMoney';
import { isLogInScope, type PlotRef, type ViewScope } from '../overview/reflectSelection';

/** One recording of the day, as this page shows it. */
export interface DayRecording {
    /** The recording's own key (`recordingKeyOf`). */
    key: string;
    /** What the logs IN VIEW understood, who spoke, when, typed, confirmed, legacy — the result screen's view. */
    view: RecordingView;
    /** The log that carries his words: his voice (the clip on this phone, or the server's original) is asked by it. */
    voiceLog: DailyLog;
    /** The logs in view (one per plot it named, narrowed to the view). */
    logs: DailyLog[];
    /** The plots it is about, as named on the farm; empty = the whole farm. */
    plotNames: string[];
    cropColor: string;
    /**
     * The first thing understood (the feed card's own rule, `headlineOf`), read from `view.entries` — so after
     * `withMoneyShown` it can never carry a hidden amount (review B002); "—" when nothing.
     */
    headline: string;
    /** When it was saved (ms), for the day's time order; unknown times go last. */
    at: number;
    /** D-149 part 5 (register S10) - who approved it or raised a शंका, only from what the phone holds; null or absent = nothing to show. */
    approval?: ApprovalTrail | null;
}

const FARM_GLOBAL = 'FARM_GLOBAL';
const UNKNOWN_TIME = Number.POSITIVE_INFINITY;
/** Shown in place of an amount the person holding this phone may not see (the result model's one mark). */
export { HIDDEN_MONEY };

const createdMs = (log: DailyLog): number => {
    const ms = Date.parse(log.meta?.createdAtISO ?? '');
    return Number.isFinite(ms) ? ms : UNKNOWN_TIME;
};

// An older record kept only as task lines (lane F1): its bare water line is "water mentioned", never a stoppage —
// the result model's one rule (`withoutInventedStoppage`, register F63), shared with the result screen.

/** The day's logs (deleted ones are not work done). */
export const dayLogsOf = (history: readonly DailyLog[], dateKey: string): DailyLog[] =>
    history.filter(l => l?.date === dateKey && !l.deletion);

/**
 * The recordings of one day that touch the view, in TIME ORDER (morning first). `inView` narrows which of a
 * recording's logs are shown (a plot's own, or every one).
 */
export function dayRecordings(
    history: readonly DailyLog[],
    dateKey: string,
    inView: (log: DailyLog) => boolean,
    deps: WhoDeps,
    crops: readonly CropProfile[],
): DayRecording[] {
    const out: DayRecording[] = [];
    for (const group of groupByRecording(dayLogsOf(history, dateKey))) {
        const logs = group.filter(inView);
        if (logs.length === 0) continue;
        const voiceLog = primaryOf(group) as DailyLog;
        const base = withoutInventedStoppage(recordingOf(logs, deps), logs);
        const words = (voiceLog.fullTranscript ?? '').trim();
        // D-204: a log whose place is not decided names no plot and lends the recording no crop colour.
        const placed = logs.filter(l => !isOpenPlaceLog(l));
        const plotNames = [...new Set(placed.flatMap(l => l.context?.selection?.flatMap(s => s.selectedPlotNames ?? []) ?? []).filter(Boolean))];
        const cropId = placed[0]?.context?.selection?.[0]?.cropId;
        out.push({
            key: recordingKeyOf(voiceLog),
            view: words ? { ...base, transcript: words } : base,
            voiceLog,
            logs,
            plotNames,
            cropColor: crops.find(c => c.id === cropId)?.color ?? 'bg-slate-400',
            headline: headlineOf(base.entries, base.blockers.length > 0, deps.language),
            at: Math.min(...logs.map(createdMs), createdMs(voiceLog)),
            approval: approvalTrailOf(logs, deps),
        });
    }
    return out.sort((a, b) => a.at - b.at);
}

/** Every log of the day: the feed's view (the whole farm). */
export const anyLog = (): boolean => true;

/** D-204 — the day's records whose place is not decided: no plot's card and not the whole farm's; they get their own block. */
export const openLogFilter = (log: DailyLog): boolean => isOpenPlaceLog(log);

/** One plot card's view: the logs about that plot (or, for a crop with no plot, that crop's own logs). */
export const plotLogFilter = (ref: Pick<PlotRef, 'cropId' | 'plotId'>) => (log: DailyLog): boolean => {
    if (isOpenPlaceLog(log)) return false;
    const selection = log.context?.selection ?? [];
    if (ref.plotId) return selection.some(s => (s.selectedPlotIds ?? []).includes(ref.plotId as string));
    return selection.some(s => s.cropId === ref.cropId && (s.selectedPlotIds ?? []).length === 0);
};

/**
 * Lane RF2 — the "संपूर्ण शेत" card's view: every log of the day that no plot card takes (it names no plot, and it is
 * not the own log of a crop that has no plot — that crop has its own card). With the day's feed retired, this is where
 * whole-farm recordings live.
 */
export const farmLogFilter = (cropsWithOwnCard: ReadonlySet<string>) => (log: DailyLog): boolean => {
    if (isOpenPlaceLog(log)) return false;
    const selection = log.context?.selection ?? [];
    if (selection.some(s => (s.selectedPlotIds ?? []).length > 0)) return false;
    return !selection.some(s => cropsWithOwnCard.has(s.cropId));
};

/** The page's narrowed view (शेताची स्थिती), for the notes. */
export const scopeLogFilter = (scope: ViewScope) => (log: DailyLog): boolean => isLogInScope(log, scope);

/** A farm-wide log (no crop, no plot). */
export const isFarmWide = (log: DailyLog): boolean => log.context?.selection?.[0]?.cropId === FARM_GLOBAL;

/** Reads a recording again for its entries only: nobody is named. */
const NO_WHO: WhoDeps = { youIds: new Set(), nameOf: () => undefined, unknownLabel: '' };

/**
 * Money he may not see: it is left out, HIS OWN recording too (R18, founder 31 Dec: "money must not appear anywhere on a phone
 * unless the owner allowed it"; until then his own kept it, review B001). What was understood is read again from the same logs
 * with the money left out (`WhoDeps.hideMoney`): every खर्च line reads "—" and loses its phrase, and a machine's money (R15: shown
 * WITH the machine) leaves the machine's line. The headline is read again too (review B002): a recording that only said
 * "डिझेल 800 दिले" headlines as "इतर खर्च", never "डिझेल · ₹800". His transcript words are not touched here — who may hear them is
 * the server's D-31 gate.
 */
export function withMoneyShown(rec: DayRecording, mayShow: boolean, language?: string | null): DayRecording {
    if (mayShow) return rec;
    const read = withoutInventedStoppage(recordingOf(rec.logs, { ...NO_WHO, language: language ?? undefined, hideMoney: true }), rec.logs);
    const entries: PartEntry[] = read.entries;
    return { ...rec, headline: headlineOf(entries, rec.view.blockers.length > 0, language), view: { ...rec.view, entries } };
}

/** The day, part by part (the result screen's `DayRow`s): each entry stays tied to its recording, newest first. */
export interface DayParts {
    byPart: Record<PartKey, PartEntry[]>;
    byLog: ReadonlyMap<string, RecordingView>;
}

export function dayPartsOf(recordings: readonly DayRecording[]): DayParts {
    const byPart = Object.fromEntries(PARTS.map(p => [p.key, [] as PartEntry[]])) as Record<PartKey, PartEntry[]>;
    const byLog = new Map<string, RecordingView>();
    for (const r of [...recordings].reverse()) {
        for (const id of r.view.logIds) byLog.set(id, r.view);
        for (const e of r.view.entries) byPart[e.part].push(e);
    }
    return { byPart, byLog };
}

/** The recording a log belongs to, among the day's. */
export const recordingOfLog = (recordings: readonly DayRecording[], logId: string): DayRecording | undefined =>
    recordings.find(r => r.view.logIds.includes(logId) || r.voiceLog.id === logId);
