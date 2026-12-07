/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - test helper for लक्ष द्या (founder, 7 Dec 2026): the work lists sit
 * behind the rows of the red box, one list at a time. Opens one (waiting for its row) and returns to the summary.
 */
import { fireEvent, screen } from '@testing-library/react';
import type { WaitingKey } from '../waitingSummary';

export async function openWaitingList(key: Extract<WaitingKey, 'first' | 'late' | 'today' | 'decide'>): Promise<void> {
    fireEvent.click(await screen.findByTestId(`waiting-row-${key}`));
}

export function backToSummary(): void {
    fireEvent.click(screen.getByTestId('page-back'));
}
