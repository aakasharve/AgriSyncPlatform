/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Sub-plan 04 Task 8 — extracted from AppRouter.tsx.
 *
 * Honors `?nudge=close-day|review-summary` and strips the param from the URL
 * so back/forward cannot re-trigger it.
 *
 * THESE NUDGES ARE LIVE, NOT LEGACY (finding F3 — verified, not assumed).
 * `shared/services/NotificationService.ts:137` schedules a daily 19:00
 * notification whose `data.url` is `/?nudge=close-day`, and `public/sw.js`
 * (`notificationclick`, lines 136-144) turns its two action buttons into
 * `/?nudge=review-summary` and `/?nudge=close-day`. So whatever this hook
 * does IS what a farmer sees after tapping a notification.
 *
 * WHERE THEY LAND, AND WHY (finding F3)
 * --------------------------------------
 * Until this fix both branches wrote `showCloseDaySummary` /
 * `showCloseYesterdaySummary` — two booleans that NO component read any more.
 * Commit `0e4ad118` deleted their only readers from `mainView.tsx` when the
 * Daily Closure card and the yesterday-not-closed block moved into the
 * waiting drawer (spec §4.2's own table). Tapping the notification therefore
 * routed the farmer to the log screen and did nothing else.
 *
 *   close-day      -> लक्ष द्या. What is left of a day (approvals, late work,
 *                     decisions) is listed there since "one place for
 *                     warnings" (founder, 7 Dec 2026); before that it sat in
 *                     the waiting drawer, which now only tells what happened.
 *   review-summary -> the Reflect view. That is exactly where the deleted
 *                     block's own "Review summary" button went
 *                     (`setMainView('reflect')`, `mainView.tsx` before
 *                     `0e4ad118`) — the same destination, not a new one.
 *
 * `close-day` does not force-open the review inbox on top of the screen: the
 * approvals count is a row on लक्ष द्या, which opens that same inbox on tap.
 *
 * Any other nudge value (e.g. `open-today`, also produced by `sw.js`) keeps
 * the pre-existing behaviour: route to the log screen and nothing more.
 */

import React from 'react';
import type { AppRoute, PageView } from '../../../types';

interface UseNudgeRouteEffectInput {
    setCurrentRoute: (route: AppRoute) => void;
    setMainView: (view: PageView) => void;
}

export function useNudgeRouteEffect({
    setCurrentRoute,
    setMainView,
}: UseNudgeRouteEffectInput): void {
    React.useEffect(() => {
        if (typeof window === 'undefined') return;
        const params = new URLSearchParams(window.location.search);
        const nudge = params.get('nudge');
        if (!nudge) return;

        setCurrentRoute('main');
        setMainView(nudge === 'review-summary' ? 'reflect' : 'log');

        if (nudge === 'close-day') {
            setCurrentRoute('attention');
        }

        if (nudge === 'open-today') {
            // No additional modal — arriving on main/log (set above) is the
            // entire "open today" action.
        }

        params.delete('nudge');
        const nextQuery = params.toString();
        const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}`;
        window.history.replaceState({}, '', nextUrl);
    }, [setCurrentRoute, setMainView]);
}
