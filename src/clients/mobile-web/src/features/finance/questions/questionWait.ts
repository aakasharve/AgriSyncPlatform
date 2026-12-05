/**
 * spec: plr-d10 lane G-MONEY (founder D-39) - on which pages a money question may come up on its own. He saves first;
 * the question never covers the recording, the review, the saved result he is reading, a form, a task's own
 * "कोणत्या प्लॉटवर झालं?" or a sheet he opened. Review fix B007: only the log tab, आढावा and the money pages. (What is
 * open over the page, and the open microphone, are looked at separately: `quietScreen` and the host.)
 */
import type { AppRouterContext } from '../../../core/navigation/routeContext';

export type WaitFacts = Pick<AppRouterContext,
    'status' | 'currentRoute' | 'mainView' | 'completingTask' | 'showReviewInbox' | 'showQuickLog' | 'showNoWorkReason'>
    & Partial<Pick<AppRouterContext, 'mode' | 'draftLog' | 'recordingSegment' | 'hasActiveLogContext' | 'logIntent'>>;

export function moneyQuestionsMustWait(app: WaitFacts): boolean {
    if (app.completingTask || app.showReviewInbox || app.showQuickLog || app.showNoWorkReason) return true;
    if (app.status !== 'idle' && app.status !== 'success') return true;
    if (app.currentRoute === 'finance-manager' || app.currentRoute === 'finance-ledger') return false;
    if (app.currentRoute !== 'main') return true;
    if (app.mainView === 'reflect') return false;
    if (app.mainView !== 'log') return true;
    // The log tab: the saved result he is reading, or a form of it, comes first.
    if (app.status === 'success') return true;
    return !!app.draftLog || !!app.recordingSegment || app.logIntent === 'labour'
        || (app.mode === 'manual' && !!app.hasActiveLogContext);
}
