// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - one place for warnings (founder, 7 Dec 2026, choice 1). लक्ष द्या is
 * the page where the one number is broken down: a red box with a row for each kind, each row leading to the thing; the
 * lists open inside the page and come back with "मागे" or the phone's back button.
 * Only the edges are mocked: Dexie (the board), the sync worker, this phone's queues and the farm context.
 */
import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { CropProfile, PlannedTask } from '../../../../types';

const state = vi.hoisted(() => ({
    cards: [] as unknown[], synced: true, meta: {} as Record<string, unknown>,
    failed: 0, failedUploads: 0, unsendable: 0, unsent: 0, held: 0, role: 'Mukadam', authorities: [{ name: 'ConfirmRecords' }] as { name: string }[],
}));

vi.mock('../../../../infrastructure/storage/DexieDatabase', () => ({
    getDatabase: () => ({
        attentionCards: { orderBy: () => ({ toArray: async () => state.cards }) },
        syncCursors: { get: async () => (state.synced ? { tableName: 'shramsafal', lastSyncAt: '2026-10-26T03:30:00.000Z', version: 1 } : undefined) },
        appMeta: { get: async (key: string) => (key in state.meta ? { key, value: state.meta[key] } : undefined) },
    }),
}));
vi.mock('../../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn().mockResolvedValue(undefined) } }));
vi.mock('../../../../infrastructure/api/apiFetch', () => ({ apiFetch: vi.fn() }));
vi.mock('../../../labour/data/labourClient', () => ({ fetchLabourData: vi.fn().mockRejectedValue(new Error('offline')) }));
vi.mock('../../../sync', () => ({
    useSyncQueueStatus: () => ({ hasLoaded: true, failedCount: state.failed, failedUploads: state.failedUploads }),
    useUnqueueableLogCount: () => state.unsendable,
}));
vi.mock('../../../approval/unsentRecords', () => ({
    useUnsentRecordCount: () => state.unsent,
    useHeldApprovalCount: () => state.held,
}));
vi.mock('../../../../core/session/FarmContext', async (orig) => ({
    ...(await orig<typeof import('../../../../core/session/FarmContext')>()),
    useOptionalFarmContext: () => ({
        currentFarmId: 'f1', currentFarm: { farmId: 'f1', role: state.role, authorities: state.authorities },
    }),
}));

import AttentionPage from '../AttentionPage';
import { publishApprovalQueue, resetApprovalQueueForTests } from '../../../approval/approvalQueue';
import { EMPTY_LABOUR_DATA } from '../../../labour/labourMock';
import { SCHEDULED_WORK_META_KEY, clearRescheduledForTests } from '../../scheduledWork';
import { __resetBackStackForTests, dismissTopOverlay } from '../../../../core/navigation/backStack';
import { OPEN_REVIEW_INBOX_EVENT, OPEN_SYNC_DRAWER_EVENT, OPEN_WAITING_DRAWER_EVENT } from '../../../oversight/oversightNavigationEvents';

const approvals = (n: number, canConfirm = true) => publishApprovalQueue('f1', {
    ...EMPTY_LABOUR_DATA,
    canConfirm,
    review: Array.from({ length: n }, (_, i) => ({ id: `r${i}`, who: 'w', initial: 'w', tone: 'or' as const, detail: '2026-10-30', status: 'Draft' as const, points: {} })),
});

const CROPS = [{ id: 'grape', name: 'द्राक्ष', color: 'bg-purple-500', plots: [{ id: 'g1', name: 'सोनाका' }] }] as unknown as CropProfile[];
const reminder = (id: string, title: string, dueDate: string): PlannedTask => ({
    id, title, dueDate, plotId: 'g1', cropId: 'grape', priority: 'normal', status: 'pending', sourceType: 'manual', createdAt: '2026-10-20T05:00:00.000Z',
});
const LATE = reminder('late', 'ठिबकची नळी तपासायची', '2026-10-24');
const TODAY = reminder('today', 'फवारणी', '2026-10-26');
const step = (id: string, daysLate: number, isMissed = false) => ({
    plannedActivityId: id, farmId: 'f1', plotId: 'g1', plotName: 'सोनाका', cropCycleId: 'cc1', activityName: 'Foliar Spray', stage: 'Flowering',
    plannedDate: `2026-10-${String(26 - daysLate).padStart(2, '0')}`, daysLate, isMissed,
});
const withSteps = (items: unknown[]) => { state.meta[SCHEDULED_WORK_META_KEY] = { items, asOfUtc: '2026-10-26T03:30:00.000Z' }; };

const Page: React.FC<{ tasks?: PlannedTask[]; onBack?: () => void; onOpenTodos?: () => void }> = ({ tasks: initial = [], ...rest }) => {
    const [tasks, setTasks] = useState(initial);
    return <AttentionPage {...rest} tasks={tasks} crops={CROPS} onUpdateTask={task => setTasks(prev => prev.map(t => (t.id === task.id ? task : t)))} />;
};
const settled = () => waitFor(() => expect(screen.queryByTestId('attention-loading')).toBeNull());
const heard = (eventName: string) => {
    const listener = vi.fn();
    window.addEventListener(eventName, listener);
    return listener;
};
const rowKeys = () => Array.from(document.querySelectorAll('[data-testid^="waiting-row-"]')).map(e => e.getAttribute('data-testid')!.slice('waiting-row-'.length));

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-26T06:00:00.000Z'));
    Object.assign(state, { cards: [], synced: true, meta: {}, failed: 0, failedUploads: 0, unsendable: 0, unsent: 0, held: 0, role: 'Mukadam', authorities: [{ name: 'ConfirmRecords' }] });
    withSteps([]);
    clearRescheduledForTests();
});
afterEach(() => { cleanup(); vi.useRealTimers(); resetApprovalQueueForTests(); __resetBackStackForTests(); });

describe('the red box: one number, one row for each kind', () => {
    it('heads it "तुमच्यासाठी बाकी" with the number, and the rows add up to it, in the approved order', async () => {
        approvals(3);
        state.failed = 1;
        state.failedUploads = 1; // a record and a photo that failed are both stuck: 2
        withSteps([step('s-missed', 6, true)]);
        render(<Page tasks={[LATE, TODAY]} />);
        await waitFor(() => expect(screen.getByTestId('waiting-total')).toHaveTextContent('८'));
        expect(screen.getByTestId('waiting-box')).toHaveTextContent('तुमच्यासाठी बाकी');
        expect(rowKeys()).toEqual(['needsYou', 'approvals', 'late', 'today', 'decide']);
        expect(screen.getByTestId('waiting-row-needsYou')).toHaveTextContent('२कामे अडकली आहेत — मी मदत करतोउघडून पाहा');
        expect(screen.getByTestId('waiting-row-approvals')).toHaveTextContent('३मंजुरी बाकीनोंदी तपासून मंजूर करा');
        expect(screen.getByTestId('waiting-row-late')).toHaveTextContent('१आठवण उशिराचीवेळ निघून गेली');
        expect(screen.getByTestId('waiting-row-today')).toHaveTextContent('१आज करायचेआजची कामे आणि आठवणी');
        expect(screen.getByTestId('waiting-row-decide')).toHaveTextContent('१निर्णय बाकीराहिलेल्या कामांचं काय करायचं');
    });

    it('nothing is said twice: no intro line, no items on the summary, no chips', async () => {
        approvals(1);
        render(<Page tasks={[LATE]} />);
        await settled();
        expect(screen.queryByText(/आज ज्याकडे पाहायला हवं/)).toBeNull();
        expect(screen.queryByTestId('attention-reminder-late')).toBeNull();
        expect(screen.queryByTestId('attention-chips')).toBeNull();
        expect(screen.getByTestId('attention-as-of')).toBeInTheDocument();
    });

    it('the approvals row opens the one review sheet; the stuck row opens the sync sheet', async () => {
        approvals(3);
        state.unsendable = 2;
        const review = heard(OPEN_REVIEW_INBOX_EVENT);
        const sync = heard(OPEN_SYNC_DRAWER_EVENT);
        render(<Page />);
        await settled();
        // Records nothing will ever send keep their own words: no promise of a retry (P5).
        expect(screen.getByTestId('waiting-row-unsendable')).toHaveTextContent('२श्रम सफल पर्यन्त पोहचू शकले नाहीत');
        expect(screen.queryByTestId('waiting-row-needsYou')).toBeNull();
        fireEvent.click(screen.getByTestId('waiting-row-approvals'));
        expect(review).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByTestId('waiting-row-unsendable'));
        expect(sync).toHaveBeenCalledTimes(1);
    });

    it('a person who may not confirm gets no approvals row and no approvals in the number', async () => {
        state.authorities = [];
        approvals(3, false);
        render(<Page tasks={[LATE]} />);
        await waitFor(() => expect(screen.getByTestId('waiting-total')).toHaveTextContent('१'));
        expect(rowKeys()).toEqual(['late']);
        expect(document.body.textContent).not.toContain('मंजुरी बाकी');
    });

    it('approvals never read: the words and what is known, no number', async () => {
        render(<Page tasks={[LATE]} />);
        await settled();
        expect(screen.getByTestId('waiting-box')).toHaveTextContent('तुमच्यासाठी बाकी');
        expect(screen.queryByTestId('waiting-total')).toBeNull();
        expect(rowKeys()).toEqual(['late']);
    });

    it('nothing known and not all read: says it cannot be seen, never "nothing to look at"', async () => {
        render(<Page />);
        await settled();
        expect(screen.queryByTestId('waiting-box')).toBeNull();
        expect(screen.getByTestId('attention-unknown')).toHaveTextContent('यादी आत्ता दिसत नाही');
        expect(screen.queryByTestId('attention-all-clear')).toBeNull();
    });

    it('nothing waiting and all read: the all-clear, and no red box', async () => {
        approvals(0);
        render(<Page />);
        await waitFor(() => expect(screen.getByTestId('attention-all-clear')).toBeInTheDocument());
        expect(screen.queryByTestId('waiting-box')).toBeNull();
    });
});

describe('below the box', () => {
    it('the farm\'s work opens the drawer', async () => {
        approvals(0);
        const drawer = heard(OPEN_WAITING_DRAWER_EVENT);
        render(<Page />);
        await settled();
        const row = screen.getByTestId('attention-farm-work');
        expect(row).toHaveTextContent('शेतात काय चाललं');
        expect(row).toHaveTextContent('कोणी काय काम केलं (फक्त माहिती)');
        fireEvent.click(row);
        expect(drawer).toHaveBeenCalledTimes(1);
    });

    it('the held मंजूर is a line with no button; what is still being sent opens the sync sheet; neither is counted', async () => {
        approvals(1);
        state.held = 1;
        state.unsent = 2;
        const sync = heard(OPEN_SYNC_DRAWER_EVENT);
        render(<Page />);
        await waitFor(() => expect(screen.getByTestId('waiting-total')).toHaveTextContent('१'));
        const held = screen.getByTestId('attention-held');
        expect(held).toHaveTextContent('मंजुरीसाठी सदस्यता सुरू असावी लागते');
        expect(held.closest('button')).toBeNull();
        expect(within(held).queryByRole('button')).toBeNull();
        const unsent = screen.getByTestId('attention-unsent');
        expect(unsent).toHaveTextContent('पाठवणे बाकी २');
        fireEvent.click(unsent);
        expect(sync).toHaveBeenCalledTimes(1);
    });
});

describe('a list, inside the same page', () => {
    it('a row opens its list under the row\'s title; "मागे" returns to the summary, not out of लक्ष द्या', async () => {
        const onBack = vi.fn();
        approvals(0);
        render(<Page tasks={[LATE, TODAY]} onBack={onBack} />);
        await settled();
        fireEvent.click(screen.getByTestId('waiting-row-late'));
        expect(screen.getByTestId('page-title')).toHaveTextContent('आठवण उशिराची');
        expect(screen.getByTestId('attention-group-late')).toHaveTextContent('वेळ निघून गेली (१)');
        expect(screen.getByTestId('attention-reminder-late')).toBeInTheDocument();
        expect(screen.queryByTestId('attention-reminder-today')).toBeNull();
        expect(screen.getByTestId('attention-as-of')).toBeInTheDocument();
        expect(screen.queryByTestId('waiting-box')).toBeNull();
        fireEvent.click(screen.getByTestId('page-back'));
        expect(screen.getByTestId('page-title')).toHaveTextContent('लक्ष द्या');
        expect(screen.getByTestId('waiting-box')).toBeInTheDocument();
        expect(onBack).not.toHaveBeenCalled();
    });

    it('the phone\'s back button does the same', async () => {
        approvals(0);
        render(<Page tasks={[LATE]} />);
        await settled();
        expect(dismissTopOverlay()).toBe(false);
        fireEvent.click(screen.getByTestId('waiting-row-late'));
        let used = false;
        act(() => { used = dismissTopOverlay(); });
        expect(used).toBe(true);
        expect(screen.getByTestId('page-title')).toHaveTextContent('लक्ष द्या');
    });

    it('chips only when the list\'s items come from two or more sources', async () => {
        approvals(0);
        withSteps([step('s-late', 1)]);
        render(<Page tasks={[LATE, TODAY]} />);
        await settled();
        fireEvent.click(screen.getByTestId('waiting-row-today'));
        expect(screen.queryByTestId('attention-chips')).toBeNull();
        fireEvent.click(screen.getByTestId('page-back'));
        fireEvent.click(screen.getByTestId('waiting-row-late'));
        const chips = screen.getByTestId('attention-chips');
        expect(within(chips).getByTestId('attention-chips-all')).toHaveTextContent('सगळ्या (२)');
        fireEvent.click(within(chips).getByTestId('attention-chips-schedule'));
        expect(screen.getByTestId('attention-step-s-late')).toBeInTheDocument();
        expect(screen.queryByTestId('attention-reminder-late')).toBeNull();
    });

    it('"सगळी करायची कामं पाहा" is on the late and today lists that hold reminders', async () => {
        approvals(0);
        withSteps([step('s-missed', 6, true)]);
        const onOpenTodos = vi.fn();
        render(<Page tasks={[LATE]} onOpenTodos={onOpenTodos} />);
        await settled();
        expect(screen.queryByTestId('attention-open-todos')).toBeNull();
        fireEvent.click(screen.getByTestId('waiting-row-decide'));
        expect(screen.queryByTestId('attention-open-todos')).toBeNull();
        fireEvent.click(screen.getByTestId('page-back'));
        fireEvent.click(screen.getByTestId('waiting-row-late'));
        fireEvent.click(screen.getByTestId('attention-open-todos'));
        expect(onOpenTodos).toHaveBeenCalledTimes(1);
    });

    it('a list whose last item is done closes itself', async () => {
        approvals(0);
        render(<Page tasks={[LATE]} />);
        await settled();
        fireEvent.click(screen.getByTestId('waiting-row-late'));
        fireEvent.click(screen.getByTestId('attention-done-late'));
        expect(screen.getByTestId('page-title')).toHaveTextContent('लक्ष द्या');
        await waitFor(() => expect(screen.getByTestId('attention-all-clear')).toBeInTheDocument());
    });
});
