// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - one place for warnings (founder, 7 Dec 2026, choice 1; it replaces
 * look "D"). Under the three big buttons there is ONE line: red with one number when something waits, a calm white line
 * when nothing does, a dashed one when it cannot be checked. Tapping any of them opens लक्ष द्या. Never an all-clear (D-3).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const state = vi.hoisted(() => ({ unsent: 0, held: 0, online: true }));
vi.mock('../../../approval/unsentRecords', async (orig) => ({
    ...(await orig<typeof import('../../../approval/unsentRecords')>()),
    useUnsentRecordCount: () => state.unsent,
    useHeldApprovalCount: () => state.held,
}));
vi.mock('../../../compare/useOnline', () => ({ useOnline: () => state.online }));

import StripSignals from '../StripSignals';
import { publishApprovalQueue, resetApprovalQueueForTests } from '../../../approval/approvalQueue';
import type { WaitingSummary } from '../../../attention/waitingSummary';
import { EMPTY_LABOUR_DATA } from '../../../labour/labourMock';

const FARM = 'f0f0f0f0-0000-4000-8000-0000000000aa';
const read = (canConfirm: boolean) => publishApprovalQueue(FARM, { ...EMPTY_LABOUR_DATA, review: [], canConfirm });

const waiting = (total: number | null): WaitingSummary => ({
    rows: [{ key: 'late', count: 9, title: 'आठवणी उशिराच्या', hint: 'वेळ निघून गेली' }], total, state: 'waiting',
});
const quiet: WaitingSummary = { rows: [], total: 0, state: 'quiet' };
const unknown: WaitingSummary = { rows: [], total: null, state: 'unknown' };

const draw = (summary: WaitingSummary, over: Partial<React.ComponentProps<typeof StripSignals>> = {}) => {
    const props: React.ComponentProps<typeof StripSignals> = {
        language: 'mr', farmId: FARM, waiting: summary, onOpenAttention: vi.fn(), ...over,
    };
    render(<StripSignals {...props} />);
    return props;
};
const line = () => within(screen.getByTestId('strip-signals')).getByRole('button');

afterEach(() => { cleanup(); resetApprovalQueueForTests(); state.unsent = 0; state.held = 0; state.online = true; });

describe('something waits: one red line, one number', () => {
    it('says "तुमच्यासाठी बाकी" with the number, as one button that opens लक्ष द्या', () => {
        state.unsent = 2;
        state.held = 1;
        const props = draw(waiting(73));
        expect(line()).toHaveAttribute('data-state', 'waiting');
        expect(line()).toHaveTextContent('तुमच्यासाठी बाकी');
        expect(line()).toHaveTextContent('७३');
        // Nothing is said a second time here: the kinds are rows on लक्ष द्या.
        expect(screen.getByTestId('strip-signals').textContent).toBe('तुमच्यासाठी बाकी७३');
        fireEvent.click(line());
        expect(props.onOpenAttention).toHaveBeenCalledTimes(1);
    });

    it('with something unread it shows the words and no number', () => {
        draw(waiting(null));
        expect(screen.getByTestId('strip-signals').textContent).toBe('तुमच्यासाठी बाकी');
        expect(line()).toHaveAttribute('data-state', 'waiting');
    });

    it('English mode keeps English words and digits', () => {
        draw(waiting(73), { language: 'en' });
        expect(screen.getByTestId('strip-signals').textContent).toBe('Waiting for you73');
    });
});

describe('nothing waits: the calm line', () => {
    it('says the held मंजूर first, then what is still being sent, then that no approvals wait', () => {
        read(true);
        state.held = 1;
        state.unsent = 2;
        draw(quiet);
        expect(screen.getByTestId('strip-rest').textContent).toBe('मंजुरीसाठी सदस्यता सुरू असावी लागते');
        cleanup();
        state.held = 0;
        draw(quiet);
        expect(screen.getByTestId('strip-rest').textContent).toBe('पाठवणे बाकी २');
        cleanup();
        state.unsent = 0;
        draw(quiet);
        expect(screen.getByTestId('strip-rest').textContent).toBe('मंजुरीसाठी नोंदी बाकी नाहीत');
        expect(line()).toHaveAttribute('data-state', 'quiet');
        expect(document.body.textContent).not.toMatch(/सर्व कामे पूर्ण/);
    });

    it('a person who may not confirm is told nothing about approvals', () => {
        read(false);
        draw(quiet);
        expect(screen.getByTestId('strip-rest').textContent).toBe('लक्ष द्या');
    });

    it('opens लक्ष द्या', () => {
        read(true);
        const props = draw(quiet);
        fireEvent.click(line());
        expect(props.onOpenAttention).toHaveBeenCalledTimes(1);
    });
});

describe('cannot be checked: the dashed line', () => {
    // Offline is exactly when records wait on the phone: that is known, so it is said (review, 7 Dec).
    it('records still on this phone, or a held मंजूर, are said before "cannot check"', () => {
        state.online = false;
        state.unsent = 2;
        draw(unknown);
        expect(screen.getByTestId('strip-rest')).toHaveTextContent('पाठवणे बाकी');
        expect(line().className).not.toContain('border-dashed');
        expect(document.body.textContent).not.toContain('मंजुरीसाठी नोंदी बाकी नाहीत');
        cleanup();

        state.held = 1;
        draw(unknown);
        expect(line().className).not.toContain('border-dashed');
        expect(screen.getByTestId('strip-rest')).not.toHaveTextContent('यादी आत्ता दिसत नाही');
        expect(screen.getByTestId('strip-rest')).not.toHaveTextContent('पाठवणे बाकी');
    });

    it('without internet says so and why, never "nothing waiting", and still opens लक्ष द्या', () => {
        state.online = false;
        const props = draw(unknown);
        const rest = screen.getByTestId('strip-rest');
        expect(rest).toHaveTextContent('यादी आत्ता दिसत नाही');
        expect(rest).toHaveTextContent('नेट आल्यावर पुन्हा उघडा.');
        expect(document.body.textContent).not.toContain('मंजुरीसाठी नोंदी बाकी नाहीत');
        expect(line().className).toContain('border-dashed');
        fireEvent.click(line());
        expect(props.onOpenAttention).toHaveBeenCalledTimes(1);
    });

    it('online: no internet advice', () => {
        draw(unknown);
        expect(screen.getByTestId('strip-rest')).toHaveTextContent('यादी आत्ता दिसत नाही');
        expect(screen.getByTestId('strip-rest')).not.toHaveTextContent('नेट आल्यावर');
    });
});
