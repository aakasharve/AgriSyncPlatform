/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - one place for warnings (founder, 7 Dec 2026, choice 1). THE ONE
 * NUMBER behind "तुमच्यासाठी बाकी": the home line, the bottom-bar badge and the लक्ष द्या page all read this. Pure.
 *
 * number = wrong mixes + records that need him (failed sends and records nothing will send) + approvals (only for a
 * person who may confirm) + late + today + decide. The last four come from `buildAttentionModel` unchanged. A count that
 * could not be read is never added up: the total is then `null` (words, no number).
 */
import type { AppRoute, PageView } from '../../types';
import { resolveOversightString } from '../../i18n/oversightTranslations';
import { approvalWords } from '../approval/approvalWords';
import type { AttentionCounts } from './attentionItems';

export type WaitingKey = 'first' | 'needsYou' | 'unsendable' | 'approvals' | 'late' | 'today' | 'decide';

export interface WaitingRow {
    key: WaitingKey;
    count: number;
    title: string;
    hint: string;
}

export interface WaitingApprovals {
    /** May he confirm on this farm: the server's answer once read, else his seat's. `null` = neither is known. */
    mayConfirm: boolean | null;
    /** The records waiting for his मंजूर. `null` = never read. */
    count: number | null;
    /** The last read of the list succeeded. */
    current: boolean;
}

/** This phone's records that need him: failed sends, and records nothing will ever send. */
export interface NeedsYou {
    failed: number;
    unsendable: number;
}

export interface WaitingInput {
    attention: AttentionCounts;
    /** The server's attention board has reached this phone and was read. */
    boardRead: boolean;
    /** `null` = this phone's queue is not read yet. */
    needsYou: NeedsYou | null;
    approvals: WaitingApprovals;
}

export interface WaitingSummary {
    /** The kinds that are there, most urgent first. */
    rows: WaitingRow[];
    /** `null` = something could not be read, so no number is shown. */
    total: number | null;
    /** `waiting`: something is known to wait. `quiet`: all read, nothing. `unknown`: nothing known, not all read. */
    state: 'waiting' | 'quiet' | 'unknown';
}

/** The screens that carry the home line; the bottom badge stays off them. */
export const showsWaitingLine = (route: AppRoute, view: PageView | undefined): boolean =>
    route === 'main' && (view === 'log' || view === 'reflect');

function lateTitle({ lateSteps, lateReminders }: AttentionCounts): string {
    if (lateSteps > 0 && lateReminders > 0) return 'कामे आणि आठवणी उशिराच्या';
    if (lateReminders > 0) return lateReminders === 1 ? 'आठवण उशिराची' : 'आठवणी उशिराच्या';
    return lateSteps === 1 ? 'काम उशिराचे' : 'कामे उशिराची';
}

export function buildWaitingSummary({ attention, boardRead, needsYou, approvals }: WaitingInput): WaitingSummary {
    const rows: WaitingRow[] = [];
    const add = (key: WaitingKey, count: number, title: string, hint: string) => {
        if (count > 0) rows.push({ key, count, title, hint });
    };
    // The page is Marathi, so are its rows.
    const first = attention.firstAlerts ?? 0;
    add('first', first, first === 1 ? 'चुकीचं मिश्रण' : 'चुकीची मिश्रणं', 'आधी हे पाहा');
    // Two rows, never one: "मी मदत करतो" promises a retry, which is untrue of records nothing will ever send (P5).
    const stuckWords = (key: 'failedSends' | 'unsendableRecordsLine') => resolveOversightString('mr', key).replace('{count}', '').trim();
    add('needsYou', needsYou?.failed ?? 0, stuckWords('failedSends'), 'उघडून पाहा');
    add('unsendable', needsYou?.unsendable ?? 0, stuckWords('unsendableRecordsLine'), 'उघडून पाहा');
    add('approvals', approvals.mayConfirm ? approvals.count ?? 0 : 0, approvalWords('mr').approvalTileTitle, 'नोंदी तपासून मंजूर करा');
    add('late', attention.lateSteps + attention.lateReminders, lateTitle(attention), 'वेळ निघून गेली');
    add('today', attention.todaySteps + attention.todayReminders, 'आज करायचे', 'आजची कामे आणि आठवणी');
    add('decide', attention.decisions, 'निर्णय बाकी', 'राहिलेल्या कामांचं काय करायचं');

    const unread = !boardRead || needsYou === null || (approvals.mayConfirm !== false && approvals.count === null);
    const total = unread ? null : rows.reduce((sum, row) => sum + row.count, 0);
    // An older "no approvals" after a failed re-read is not "none now".
    const stale = approvals.mayConfirm === true && !approvals.current;
    const state = rows.length > 0 ? 'waiting' : total === null || stale ? 'unknown' : 'quiet';
    return { rows, total, state };
}
