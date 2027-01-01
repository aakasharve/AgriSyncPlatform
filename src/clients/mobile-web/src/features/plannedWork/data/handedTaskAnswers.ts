/**
 * spec: r18-build-plan-2026-12-31 (F9 "the work given to him, marked done from his note") — what the SERVER said, in its answer
 * to a note's save, about the work given to the speaker that the note tells of (`create_daily_log` → `data.handedTask`). Kept in
 * `appMeta` (no database version change), by the note's log id, so the saved screen shows it whenever that answer arrives: at once
 * when he is online, or later when a kept note syncs. The phone never decides any of it: it shows only what the server said
 * (P10), and the undo goes through the server (`plannedwork.reopen`) and is said done only when the server answered it.
 *
 * The answer is read leniently: an unknown outcome, or a task missing a field, is dropped (nothing shown), never guessed. Its keys
 * are read in either case: the first answer comes camelCase, a repeated request's stored answer as the server stored it (PascalCase).
 */
import { useEffect, useState } from 'react';
import { systemClock } from '../../../core/domain/services/Clock';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';

export const HANDED_TASK_ANSWERS_META_KEY = 'agrisync_handed_task_answers_v1';
/** Fired (on `window`) after a kept answer changed. */
export const HANDED_TASK_ANSWER_EVENT = 'agrisync:handed-task-answer';
/** How many notes' answers this phone keeps (the newest). */
export const HANDED_TASK_ANSWERS_KEPT = 60;

export type HandedTaskSource = 'schedule' | 'planning' | 'note';

export interface HandedTaskView {
    plannedWorkId: string;
    title: string;
    /** The task's plots this note is the work of. */
    plotIds: string[];
    /** Where it came from; null = a word this build does not know (no source line is drawn). */
    source: HandedTaskSource | null;
    /** YYYY-MM-DD. */
    dueDate: string;
    status: string;
}

export interface HandedTaskAnswer {
    /** closed = the server marked it done from this note; ask = it marked nothing and the phone may ask him. */
    outcome: 'closed' | 'ask';
    tasks: HandedTaskView[];
}

export interface KeptHandedTaskAnswer extends HandedTaskAnswer {
    dailyLogId: string;
    farmId: string | null;
    /** The undo of a close: none, sent (waiting for the server), done (the server answered: pending again). */
    undo: 'none' | 'sent' | 'done';
    /** His answer to an "ask": none yet, yes (sent as plannedwork.complete), no. */
    asked: 'none' | 'yes' | 'no';
    keptAt: string;
}

const SOURCES: readonly HandedTaskSource[] = ['schedule', 'planning', 'note'];
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/** `obj.key`, or its PascalCase twin (a stored answer replayed for a repeated request). */
const field = (obj: unknown, key: string): unknown => {
    if (!obj || typeof obj !== 'object') return undefined;
    const o = obj as Record<string, unknown>;
    return o[key] !== undefined ? o[key] : o[key.charAt(0).toUpperCase() + key.slice(1)];
};

const taskFrom = (raw: unknown): HandedTaskView | null => {
    if (!raw || typeof raw !== 'object') return null;
    const [id, title, due, status, rawPlots, rawSource] = ['plannedWorkId', 'title', 'dueDate', 'status', 'plotIds', 'source'].map(k => field(raw, k));
    const plotIds = Array.isArray(rawPlots) ? rawPlots.filter(isText) : [];
    if (!isText(id) || !isText(title) || !isText(due) || plotIds.length === 0) return null;
    const source = SOURCES.find(s => s === rawSource) ?? null;
    return { plannedWorkId: id, title, plotIds, source, dueDate: due.slice(0, 10), status: isText(status) ? status : '' };
};

/** The server's `handedTask` in a save's answer (`result.data`), or null when it said nothing this build can read. */
export function readHandedTaskAnswer(data: unknown): HandedTaskAnswer | null {
    const raw = field(data, 'handedTask');
    if (!raw || typeof raw !== 'object') return null;
    const said = field(raw, 'outcome');
    const outcome = said === 'closed' || said === 'ask' ? said : null;
    const rawTasks = field(raw, 'tasks');
    const tasks = Array.isArray(rawTasks) ? rawTasks.map(taskFrom).filter((t): t is HandedTaskView => !!t) : [];
    if (!outcome || tasks.length === 0) return null;
    return { outcome, tasks: outcome === 'closed' ? tasks.slice(0, 1) : tasks };
}

type KeptMap = Record<string, KeptHandedTaskAnswer>;

const keptFrom = (value: unknown): KeptMap => (value && typeof value === 'object' ? value as KeptMap : {});

async function readKept(): Promise<KeptMap> {
    const row = await getDatabase().appMeta.get(HANDED_TASK_ANSWERS_META_KEY);
    return keptFrom(row?.value);
}

async function changeKept(change: (kept: KeptMap) => KeptMap): Promise<void> {
    const db = getDatabase();
    await db.transaction('rw', db.appMeta, async () => {
        const row = await db.appMeta.get(HANDED_TASK_ANSWERS_META_KEY);
        await db.appMeta.put({ key: HANDED_TASK_ANSWERS_META_KEY, value: change(keptFrom(row?.value)), updatedAt: systemClock.nowISO() });
    });
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(HANDED_TASK_ANSWER_EVENT));
}

const newestOnly = (kept: KeptMap): KeptMap => {
    const rows = Object.values(kept).sort((a, b) => (a.keptAt < b.keptAt ? 1 : a.keptAt > b.keptAt ? -1 : 0));
    return Object.fromEntries(rows.slice(0, HANDED_TASK_ANSWERS_KEPT).map(r => [r.dailyLogId, r]));
};

/**
 * The sync worker, after `create_daily_log` was applied (or replayed): keeps what the server said about the work given to him.
 * A replay of the same answer keeps the undo and the "ask" answer already given.
 */
export async function keepHandedTaskAnswerFromSave(payload: unknown, data: unknown): Promise<void> {
    const answer = readHandedTaskAnswer(data);
    if (!answer) return;
    const p = payload as { dailyLogId?: unknown; farmId?: unknown } | null | undefined;
    const answeredId = field(data, 'id');
    const dailyLogId = isText(p?.dailyLogId) ? p.dailyLogId : isText(answeredId) ? answeredId : null;
    if (!dailyLogId) return;
    const farmId = isText(p?.farmId) ? p.farmId : null;
    await changeKept(kept => newestOnly({
        ...kept,
        [dailyLogId]: {
            ...answer,
            dailyLogId,
            farmId,
            undo: kept[dailyLogId]?.undo ?? 'none',
            asked: kept[dailyLogId]?.asked ?? 'none',
            keptAt: kept[dailyLogId]?.keptAt ?? systemClock.nowISO(),
        },
    }));
}

/** The kept answers of these notes (in their order); an empty list when the server said nothing (yet). */
export async function handedTaskAnswersFor(dailyLogIds: readonly string[]): Promise<KeptHandedTaskAnswer[]> {
    const kept = await readKept();
    return dailyLogIds.map(id => kept[id]).filter((a): a is KeptHandedTaskAnswer => !!a);
}

/** He tapped "नाही, हे काम अजून बाकी आहे": the undo was queued (the server has not answered yet). */
export const markHandedTaskUndoSent = (dailyLogId: string): Promise<void> =>
    changeKept(kept => (kept[dailyLogId] ? { ...kept, [dailyLogId]: { ...kept[dailyLogId], undo: 'sent' } } : kept));

/** His answer to the server's "ask" (होय was queued as plannedwork.complete; नाही changes nothing anywhere). */
export const markHandedTaskAsked = (dailyLogId: string, asked: 'yes' | 'no'): Promise<void> =>
    changeKept(kept => (kept[dailyLogId] ? { ...kept, [dailyLogId]: { ...kept[dailyLogId], asked } } : kept));

/**
 * The sync worker, after `plannedwork.reopen` was applied: when it was the undo of a close from a note and the server's task is
 * no longer done, the card may say it is pending again. Anything else leaves the card as it is.
 */
export async function noteHandedTaskReopenAnswer(payload: unknown, data: unknown): Promise<void> {
    const plannedWorkId = (payload as { plannedWorkId?: unknown } | null | undefined)?.plannedWorkId;
    const status = field(data, 'status');
    if (!isText(plannedWorkId) || !isText(status) || status === 'Done') return;
    const kept = await readKept();
    if (!Object.values(kept).some(a => a.undo === 'sent' && a.tasks.some(t => t.plannedWorkId === plannedWorkId))) return;
    await changeKept(all => Object.fromEntries(Object.entries(all).map(([id, a]) => [
        id,
        a.undo === 'sent' && a.tasks.some(t => t.plannedWorkId === plannedWorkId) ? { ...a, undo: 'done' as const } : a,
    ])));
}

/** The kept answers of these notes, read again whenever one changes. */
export function useHandedTaskAnswers(dailyLogIds: readonly string[]): KeptHandedTaskAnswer[] {
    const key = dailyLogIds.join(',');
    const [answers, setAnswers] = useState<KeptHandedTaskAnswer[]>([]);
    useEffect(() => {
        let live = true;
        const ids = key ? key.split(',') : [];
        const read = () => {
            void handedTaskAnswersFor(ids).then(found => { if (live) setAnswers(found); }).catch((error: unknown) => {
                console.error('handedTaskAnswers: the server\'s answer about given work could not be read on this phone', error);
            });
        };
        read();
        if (typeof window === 'undefined') return () => { live = false; };
        window.addEventListener(HANDED_TASK_ANSWER_EVENT, read);
        return () => { live = false; window.removeEventListener(HANDED_TASK_ANSWER_EVENT, read); };
    }, [key]);
    return answers;
}
