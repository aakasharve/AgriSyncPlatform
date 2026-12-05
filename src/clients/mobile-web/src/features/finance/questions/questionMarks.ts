/**
 * spec: plr-d10 lane G-MONEY (founder D-39, D-18) - what this PHONE remembers about the money questions, in `appMeta`
 * (no database version change). NOT on the server, and every screen that depends on it says so where it matters:
 *   - which questions were already put to him once (so नंतर ठरवू is not asked again on its own);
 *   - a split someone proposed who may not confirm it (the server has no place for a proposal yet);
 *   - "these are two separate purchases" answers (the server has no place for that answer yet);
 *   - the server's own "may be a repeat" answers to our pushes (the server does not keep or send that flag again);
 *   - which corrections of an expense were already here when a split of it was sent: a later one that moved the amount
 *     is how this phone knows the server has since undone that split.
 */
import { systemClock } from '../../../core/domain/services/Clock';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import type { Share } from '../confirmedSplits';

export const MONEY_QUESTIONS_META_KEY = 'agrisync_money_questions_v1';

export interface SplitProposal { shares: Share[]; byUserId?: string; byName?: string; atUtc: string }

export interface QuestionMarks {
    asked: string[];
    proposals: Record<string, SplitProposal>;
    separate: string[];
    /** Entry id → when the server answered `isPotentialDuplicate` for it. */
    serverRepeat: Record<string, string>;
    /** A split send's request id → the corrections of its expense this phone held when it was queued. */
    splitSeen: Record<string, string[]>;
    /** When a question last opened by itself: only money newer than this may open the next one (review fix B007). */
    askedOnItsOwnAt?: string;
}

const marksFrom = (value: unknown): QuestionMarks => {
    const v = (value ?? {}) as Partial<QuestionMarks>;
    return {
        asked: Array.isArray(v.asked) ? v.asked : [],
        proposals: v.proposals ?? {},
        separate: Array.isArray(v.separate) ? v.separate : [],
        serverRepeat: v.serverRepeat ?? {},
        splitSeen: v.splitSeen ?? {},
        ...(typeof v.askedOnItsOwnAt === 'string' ? { askedOnItsOwnAt: v.askedOnItsOwnAt } : {}),
    };
};

export async function readQuestionMarks(): Promise<QuestionMarks> {
    const row = await getDatabase().appMeta.get(MONEY_QUESTIONS_META_KEY);
    return marksFrom(row?.value);
}

async function changeMarks(change: (marks: QuestionMarks) => QuestionMarks): Promise<void> {
    const db = getDatabase();
    await db.transaction('rw', db.appMeta, async () => {
        const row = await db.appMeta.get(MONEY_QUESTIONS_META_KEY);
        await db.appMeta.put({ key: MONEY_QUESTIONS_META_KEY, value: change(marksFrom(row?.value)), updatedAt: systemClock.nowISO() });
    });
}

const once = (list: string[], item: string): string[] => (list.includes(item) ? list : [...list, item]);

export const markAsked = (key: string): Promise<void> => changeMarks(m => ({ ...m, asked: once(m.asked, key) }));

export const markAskedOnItsOwn = (atUtc: string = systemClock.nowISO()): Promise<void> =>
    changeMarks(m => ({ ...m, askedOnItsOwnAt: atUtc }));

export const markSeparate = (pairKey: string): Promise<void> => changeMarks(m => ({ ...m, separate: once(m.separate, pairKey) }));

export const saveProposal = (costEntryId: string, proposal: SplitProposal): Promise<void> =>
    changeMarks(m => ({ ...m, proposals: { ...m.proposals, [costEntryId]: proposal } }));

export const noteSplitSeen = (clientRequestId: string, correctionIds: string[]): Promise<void> =>
    changeMarks(m => ({ ...m, splitSeen: { ...m.splitSeen, [clientRequestId]: correctionIds } }));

export const dropProposal = (costEntryId: string): Promise<void> => changeMarks(m => {
    const proposals = { ...m.proposals };
    delete proposals[costEntryId];
    return { ...m, proposals };
});

/** D-18 - the server flags a possible repeat only in its answer to the push; keep it, or it is gone. */
export async function noteServerRepeatFlag(payload: unknown, data: unknown): Promise<void> {
    if ((data as { isPotentialDuplicate?: unknown } | null | undefined)?.isPotentialDuplicate !== true) return;
    const costEntryId = (payload as { costEntryId?: unknown } | null | undefined)?.costEntryId;
    if (typeof costEntryId !== 'string' || !costEntryId) return;
    await changeMarks(m => ({ ...m, serverRepeat: { ...m.serverRepeat, [costEntryId]: systemClock.nowISO() } }));
}
