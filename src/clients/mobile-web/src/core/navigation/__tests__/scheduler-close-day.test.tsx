// spec: owner-oversight-loop (finding F3)
// @vitest-environment jsdom
//
// SchedulerPage's "Close Day" button used to route to the log screen and set
// `showCloseDaySummary` — a flag whose only readers commit `0e4ad118` deleted
// when spec §4.2 moved the Daily Closure card into the waiting drawer. The
// button navigated away from the scheduler and then rendered nothing.
//
// `scheduler_close_day_opens_lakshya_dya` pins its real destination. One place
// for warnings (founder, 7 Dec 2026) moved what is left of a day - approvals,
// late work, decisions - from the drawer to the लक्ष द्या page, so "Close Day"
// goes there; the drawer now only tells what happened.
//
// Same technique as `settings-migration-routes.test.tsx` beside this file —
// call the route render function and invoke the prop off the returned
// element, rather than mounting the whole lazy `SchedulerPage`.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import type { AppRouterContext } from '../routeContext';
import { renderScheduleRoute } from '../simpleRoutes';
import { OPEN_WAITING_DRAWER_EVENT } from '../../../features/oversight/oversightNavigationEvents';

let drawerRequests: number;
const countDrawerRequest = () => { drawerRequests += 1; };

beforeEach(() => {
    drawerRequests = 0;
    window.addEventListener(OPEN_WAITING_DRAWER_EVENT, countDrawerRequest);
});

afterEach(() => {
    window.removeEventListener(OPEN_WAITING_DRAWER_EVENT, countDrawerRequest);
});

describe('SchedulerPage "Close Day" (F3)', () => {
    it('scheduler_close_day_opens_lakshya_dya', () => {
        const setCurrentRoute = vi.fn();
        const setMainView = vi.fn();
        const ctx = {
            currentRoute: 'schedule',
            setCurrentRoute,
            setMainView,
            crops: [],
            history: [],
            plannedTasks: [],
            userResources: [],
            handleUpdateCrops: vi.fn(),
            setUserResources: vi.fn(),
            setShowTaskCreationSheet: vi.fn(),
        } as unknown as AppRouterContext;

        const node = renderScheduleRoute(ctx) as React.ReactElement<{
            children: React.ReactElement<{ onCloseDay: () => void }>;
        }>;
        expect(node).not.toBeNull();

        node.props.children.props.onCloseDay();

        expect(setCurrentRoute).toHaveBeenCalledWith('attention');
        expect(drawerRequests).toBe(0);
        expect(setMainView).not.toHaveBeenCalled();
    });
});
