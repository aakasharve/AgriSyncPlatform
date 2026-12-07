// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - the area under the three big buttons, look "D" picked by the founder
 * on 7 Dec 2026: a deep red box headed "तुमच्यासाठी बाकी" with two white buttons. Red appears only for something that
 * needs him. With nothing waiting it is one calm line; when the list cannot be read it says so. Never an all-clear (D-3).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const state = vi.hoisted(() => ({ unsent: 0, online: true }));
vi.mock('../../../approval/unsentRecords', async (orig) => ({
    ...(await orig<typeof import('../../../approval/unsentRecords')>()),
    useUnsentRecordCount: () => state.unsent,
    useHeldApprovalCount: () => 0,
}));
vi.mock('../../../compare/useOnline', () => ({ useOnline: () => state.online }));

import StripSignals from '../StripSignals';
import { publishApprovalQueue, resetApprovalQueueForTests } from '../../../approval/approvalQueue';
import { OPEN_REVIEW_INBOX_EVENT } from '../../oversightNavigationEvents';
import { attentionPartsMr, attentionSummaryMr } from '../../../attention/attentionItems';
import { EMPTY_LABOUR_DATA } from '../../../labour/labourMock';
import type { LabourData, ReviewItem } from '../../../labour/labourMock';

const FARM = 'f0f0f0f0-0000-4000-8000-0000000000aa';
const card = (id: string): ReviewItem => ({
    id, who: `who-${id}`, initial: 'र', tone: 'or', detail: '2026-10-30', status: 'Draft', version: 4,
    plot: 'प्लॉट A', plotScope: 'Plot', points: { count: 3, task: 'खुरपणी' },
});
const list = (n: number): LabourData => ({
    ...EMPTY_LABOUR_DATA, review: Array.from({ length: n }, (_, i) => card(`c${i}`)), canConfirm: true,
});

const counts = { lateSteps: 0, lateReminders: 9, todaySteps: 0, todayReminders: 0, decisions: 17 };
const attention = { total: 26, summary: attentionSummaryMr(counts), parts: attentionPartsMr(counts) };
const noAttention = { total: 0, summary: '', parts: [] };

const draw = (over: Partial<React.ComponentProps<typeof StripSignals>> = {}) => {
    const props: React.ComponentProps<typeof StripSignals> = {
        language: 'mr', farmId: FARM, needsYouCount: 0, attention,
        onOpenSync: vi.fn(), onOpenAttention: vi.fn(), onOpenWaiting: vi.fn(), ...over,
    };
    render(<StripSignals {...props} />);
    return props;
};

afterEach(() => { cleanup(); resetApprovalQueueForTests(); state.unsent = 0; state.online = true; });

describe('look D: the red box', () => {
    it('heads the box "तुमच्यासाठी बाकी"; the heading opens the same drawer as before', () => {
        publishApprovalQueue(FARM, list(47));
        const props = draw();
        const box = screen.getByTestId('strip-warning');
        const head = within(box).getByTestId('canonical-strip-waiting-button');
        expect(head).toHaveTextContent('तुमच्यासाठी बाकी');
        fireEvent.click(head);
        expect(props.onOpenWaiting).toHaveBeenCalledTimes(1);
    });

    it('has two buttons: the approvals (to the one review sheet) and the late work (to लक्ष द्या)', () => {
        publishApprovalQueue(FARM, list(47));
        const opened = vi.fn();
        window.addEventListener(OPEN_REVIEW_INBOX_EVENT, opened);
        const props = draw();

        const approve = screen.getByTestId('strip-approval');
        expect(approve.tagName).toBe('BUTTON');
        expect(approve).toHaveTextContent('४७');
        expect(approve).toHaveTextContent('मंजुरी बाकी');
        expect(approve).toHaveTextContent('दाबा आणि बघा');
        fireEvent.click(approve);
        expect(opened).toHaveBeenCalledTimes(1);

        const late = screen.getByTestId('strip-attention');
        expect(late).toHaveTextContent('९');
        expect(late).toHaveTextContent('आठवणी उशिराच्या');
        expect(late).toHaveTextContent('१७ निर्णय बाकी');
        fireEvent.click(late);
        expect(props.onOpenAttention).toHaveBeenCalledTimes(1);
        window.removeEventListener(OPEN_REVIEW_INBOX_EVENT, opened);
    });

    it('a single kind of late work still says what a tap does', () => {
        const one = { ...counts, decisions: 0 };
        draw({ attention: { total: 9, summary: attentionSummaryMr(one), parts: attentionPartsMr(one) } });
        expect(screen.getByTestId('strip-attention')).toHaveTextContent('दाबा आणि बघा');
        expect(screen.queryByTestId('strip-approval')).toBeNull();
    });

    it('records that failed to send are red too, inside the box, and open the sync sheet', () => {
        const props = draw({ needsYouCount: 2, attention: noAttention });
        const row = within(screen.getByTestId('strip-warning')).getByTestId('strip-needs-you');
        fireEvent.click(row);
        expect(props.onOpenSync).toHaveBeenCalledTimes(1);
    });
});

describe('look D: no red when nothing needs him', () => {
    it('records merely on their way are shown calmly, with the drawer one tap away', () => {
        publishApprovalQueue(FARM, list(0));
        state.unsent = 2;
        draw({ attention: noAttention });
        expect(screen.queryByTestId('strip-warning')).toBeNull();
        expect(screen.getByTestId('strip-unsent')).toHaveTextContent('पाठवणे बाकी २');
        expect(screen.getByTestId('canonical-strip-waiting-button')).toBeInTheDocument();
        expect(screen.queryByTestId('strip-rest')).toBeNull();
    });

    it('nothing waiting: one line, and the button "शेतात काय चाललं" opens the drawer', () => {
        publishApprovalQueue(FARM, list(0));
        const props = draw({ attention: noAttention });
        expect(screen.queryByTestId('strip-warning')).toBeNull();
        expect(screen.getByTestId('strip-rest')).toHaveTextContent('मंजुरीसाठी नोंदी बाकी नाहीत');
        const button = screen.getByTestId('canonical-strip-waiting-button');
        expect(button).toHaveTextContent('शेतात काय चाललं');
        fireEvent.click(button);
        expect(props.onOpenWaiting).toHaveBeenCalledTimes(1);
        expect(document.body.textContent).not.toMatch(/सर्व कामे पूर्ण/);
    });

    it('list not readable without internet: says so and why, and never "nothing waiting"', () => {
        state.online = false;
        draw({ farmId: 'unread-farm', attention: noAttention });
        const rest = screen.getByTestId('strip-rest');
        expect(rest).toHaveTextContent('यादी आत्ता दिसत नाही');
        expect(rest).toHaveTextContent('नेट आल्यावर पुन्हा उघडा.');
        expect(document.body.textContent).not.toContain('मंजुरीसाठी नोंदी बाकी नाहीत');
    });

    it('list not readable but online: no internet advice', () => {
        draw({ farmId: 'unread-farm', attention: noAttention });
        expect(screen.getByTestId('strip-rest')).toHaveTextContent('यादी आत्ता दिसत नाही');
        expect(screen.getByTestId('strip-rest')).not.toHaveTextContent('नेट आल्यावर');
    });
});
