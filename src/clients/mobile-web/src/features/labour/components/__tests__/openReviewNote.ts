/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W6.2 / W6.3) - test kit for the shorter तपासणी. The sheet now draws one row per waiting note and opens ONE
 * note on a tap (the door's note, or the only one, opens by itself); ticking several notes sits behind "अनेक एकदम मंजूर करा". A test that
 * reads or acts on a note opens it first, as he would.
 */
import { fireEvent, screen } from '@testing-library/react';

/** Opens note `id`: from the list by its row, or back to the list first when another note is open. Already open = nothing. */
export function openReviewNote(id: string): void {
    if (screen.queryByTestId(`review-card-${id}`)) return;
    if (!screen.queryByTestId(`review-row-${id}`)) {
        const back = screen.queryByTestId('review-sheet-back');
        if (back) fireEvent.click(back);
    }
    fireEvent.click(screen.getByTestId(`review-row-${id}`));
}

/** Back from an open note to the list (nothing when the list is already shown). */
export function backToReviewList(): void {
    if (screen.queryByTestId('review-sheet')?.getAttribute('data-view') === 'note') fireEvent.click(screen.getByTestId('review-sheet-back'));
}

/** Turns on the ticking of several notes ("अनेक एकदम मंजूर करा"), from the list. */
export function startReviewBulk(): void {
    backToReviewList();
    const button = screen.getByTestId('review-bulk-open');
    if (button.getAttribute('aria-pressed') !== 'true') fireEvent.click(button);
}
