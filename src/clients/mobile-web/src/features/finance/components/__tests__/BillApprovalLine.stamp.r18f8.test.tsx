// @vitest-environment jsdom
// spec: r18-build-plan-2026-12-31 (F8 a, founder's sketch "bills after मंजूर") - an approved bill shows the SERVER's own stamp,
// "मंजूर केलं · ‹who› · ‹when›" (today: "आज सकाळी ११:३२"), read from the server's record of the bill (`bill.approval`), never from what this
// phone queued. While the approval has not reached the server it says so in amber, "मंजुरी पाठवायची आहे", and no stamp; once the
// server's record arrives, the stamp.
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EffectiveMoneyEvent } from '../../finance.types';
import type { BillApprovalOutbox } from '../../billApproval';

const h = vi.hoisted(() => ({ approveBill: vi.fn() }));
vi.mock('../../billApproval', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../billApproval')>()),
    approveBill: h.approveBill,
}));

import { BillApprovalLine } from '../BillApprovalLine';
import { stampLine } from '../../billApprovalWords';

const FARM = '11111111-1111-4111-8111-111111111111';
const NONE: BillApprovalOutbox = { pending: new Set(), changed: new Map(), refused: new Map() };

const bill = (over: Partial<EffectiveMoneyEvent> = {}): EffectiveMoneyEvent => ({
    id: 'bill-1', farmId: FARM, dateTime: '2026-11-06T00:00:00Z', type: 'Expense', category: 'Input', amount: 450,
    sourceType: 'Manual', sourceId: 'bill-1', createdByUserId: 'u-1', trustStatus: 'Unverified', reviewStatus: 'NeedsReview',
    priceSource: 'Unknown', createdAt: '2026-11-06T00:00:00Z', effectiveAmount: 450, adjustments: [], billVersion: 1,
    ...over,
});
// 06:02 UTC = 11:32 on the farm's calendar (IST)
const approval = (approvedAtUtc: string, approvedByName: string | null = 'सुरेश पाटील') => ({
    id: 'a-1', approvedByUserId: 'u-2', approvedAtUtc, billVersion: 1, ...(approvedByName ? { approvedByName } : {}),
});

beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2027-01-02T09:00:00Z'), toFake: ['Date'] });
    h.approveBill.mockReset();
    h.approveBill.mockResolvedValue({});
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('F8 a - the server\'s stamp on an approved bill', () => {
    it('approved today: "मंजूर केलं · ‹who› · आज सकाळी ११:३२", in Marathi digits, no Latin letter or digit', () => {
        render(<BillApprovalLine bill={bill({ approval: approval('2027-01-02T06:02:00Z') })} mayApprove={true} outbox={NONE} language="mr" onQueued={vi.fn()} />);
        const line = screen.getByTestId('bill-stamp-bill-1');
        expect(line).toHaveTextContent(/^मंजूर केलं · सुरेश पाटील · आज सकाळी ११:३२$/);
        expect(line.textContent).not.toMatch(/[A-Za-z0-9]/);
        expect(screen.queryByTestId('bill-approve-bill-1')).toBeNull();
    });

    it('yesterday: "काल ‹time›"; an earlier day: the day itself; English: "Approved · ‹who› · today 11:32 AM"', () => {
        expect(stampLine(approval('2027-01-01T06:02:00Z'), false, 'mr')).toBe('मंजूर केलं · सुरेश पाटील · काल सकाळी ११:३२');
        expect(stampLine(approval('2026-11-07T05:30:00Z'), false, 'mr')).toMatch(/^मंजूर केलं · सुरेश पाटील · ७ नोव्हें\.?,? २०२६$/);
        expect(stampLine(approval('2027-01-02T06:02:00Z', 'Suresh'), false, 'en')).toBe('Approved · Suresh · today 11:32 AM');
        // a name the server did not send is left out, never guessed
        expect(stampLine(approval('2027-01-02T06:02:00Z', null), false, 'mr')).toBe('मंजूर केलं · आज सकाळी ११:३२');
    });

    it('offline: after मंजूर करा the bill says amber "मंजुरी पाठवायची आहे" and shows NO stamp until the server\'s record comes', async () => {
        const onQueued = vi.fn();
        const { rerender } = render(<BillApprovalLine bill={bill()} mayApprove={true} outbox={NONE} language="mr" onQueued={onQueued} />);
        fireEvent.click(screen.getByTestId('bill-approve-bill-1'));
        await waitFor(() => expect(onQueued).toHaveBeenCalled());

        // the approval is queued on this phone, the server has not answered: amber, no stamp, no second मंजूर करा
        rerender(<BillApprovalLine bill={bill()} mayApprove={true} outbox={{ ...NONE, pending: new Set(['bill-1']) }} language="mr" onQueued={onQueued} />);
        const waiting = screen.getByTestId('bill-pending-bill-1');
        expect(waiting).toHaveTextContent('मंजुरी पाठवायची आहे');
        expect(waiting).toHaveAttribute('data-tone', 'amber');
        expect(waiting.className).toMatch(/amber/);
        expect(screen.queryByTestId('bill-stamp-bill-1')).toBeNull();
        expect(screen.queryByTestId('bill-approve-bill-1')).toBeNull();

        // sent, and the pull brought the server's record of the bill: its stamp, and the amber line is gone
        rerender(<BillApprovalLine bill={bill({ approval: approval('2027-01-02T06:02:00Z'), trustStatus: 'Verified', reviewStatus: 'OK' })} mayApprove={true} outbox={NONE} language="mr" onQueued={onQueued} />);
        expect(screen.getByTestId('bill-stamp-bill-1')).toHaveTextContent('मंजूर केलं · सुरेश पाटील · आज सकाळी ११:३२');
        expect(screen.queryByTestId('bill-pending-bill-1')).toBeNull();
    });
});
