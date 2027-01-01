// @vitest-environment jsdom
// spec: plr-d10-redesign-real-integration-2026-10-25 (I8) — the money drawer behind a tapped amount speaks
// Marathi, and a cleared amount box can never save the entry as ₹ 0.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

const { applyAdjustment } = vi.hoisted(() => ({ applyAdjustment: vi.fn() }));
vi.mock('../../financeCommandService', () => ({ financeCommandService: { applyAdjustment } }));
// The "same purchase" flow behind "दुहेरी नोंद" is proven on the real phone store in `questions/__tests__/reviewFixesUi`;
// here only what the drawer hands to it.
vi.mock('../../questions/MarkDoubleButton', () => ({
    MarkDoubleButton: ({ entryId }: { entryId: string }) => <button type="button" data-testid="mark-double" data-entry={entryId}>दुहेरी नोंद म्हणून काढा</button>,
}));
vi.mock('../../financeSelectors', () => ({
    financeSelectors: {
        peekBreakdown: () => ({
            totals: { totalExpense: 1250, totalIncome: 0, unverifiedTotal: 1250 },
            lines: [{
                id: 'm1', category: 'Input', sourceType: 'Procurement', vendorName: 'कृषी सेवा केंद्र',
                dateTime: '2026-10-25T06:00:00.000Z', effectiveAmount: 1250, notes: '',
                trustStatus: 'Unverified', reviewStatus: 'None',
            }],
        }),
    },
}));

import { MoneyLensDrawer } from '../MoneyLensDrawer';

describe('the money drawer', () => {
    beforeEach(() => { cleanup(); applyAdjustment.mockReset(); });

    it('has no English words', () => {
        render(<MoneyLensDrawer isOpen onClose={() => {}} />);
        fireEvent.click(screen.getByText('दुरुस्त करा'));
        const text = document.body.textContent ?? '';
        expect(text.match(/[A-Za-z]{2,}/g) ?? []).toEqual([]);
        expect(text).toContain('₹ 1,250');
        expect(text).toContain('खत-औषध');
    });

    it('a cleared amount box cannot save the entry as ₹ 0', () => {
        render(<MoneyLensDrawer isOpen onClose={() => {}} />);
        fireEvent.click(screen.getByText('दुरुस्त करा'));
        fireEvent.change(screen.getByPlaceholderText('बरोबर रक्कम'), { target: { value: '' } });
        const save = screen.getByText('दुरुस्ती जतन करा');
        expect(save).toBeDisabled();
        fireEvent.click(save);
        expect(applyAdjustment).not.toHaveBeenCalled();
    });

    it('a stated amount is saved as the difference from the current one, with the reason he typed (R18)', () => {
        render(<MoneyLensDrawer isOpen onClose={() => {}} />);
        fireEvent.click(screen.getByText('दुरुस्त करा'));
        fireEvent.change(screen.getByPlaceholderText('बरोबर रक्कम'), { target: { value: '1000' } });
        fireEvent.change(screen.getByPlaceholderText('कारण / टीप'), { target: { value: 'बिल पाहिले' } });
        fireEvent.click(screen.getByText('दुरुस्ती जतन करा'));
        expect(applyAdjustment).toHaveBeenCalledWith(expect.objectContaining({ adjustsMoneyEventId: 'm1', deltaAmount: -250, reason: 'बिल पाहिले' }));
    });
});

describe('marking an entry as a duplicate (plr-d10 G-MONEY review fix B001)', () => {
    beforeEach(() => { cleanup(); applyAdjustment.mockReset(); });

    it('the drawer writes nothing of its own: it hands the opened entry to the "same purchase" flow', () => {
        render(<MoneyLensDrawer isOpen onClose={() => {}} />);
        fireEvent.click(screen.getByText('दुरुस्त करा'));
        expect(screen.getByTestId('mark-double')).toHaveAttribute('data-entry', 'm1');
        fireEvent.click(screen.getByTestId('mark-double'));
        expect(applyAdjustment).not.toHaveBeenCalled();
        expect(screen.queryByTestId('duplicate-confirm')).toBeNull();
    });
});
