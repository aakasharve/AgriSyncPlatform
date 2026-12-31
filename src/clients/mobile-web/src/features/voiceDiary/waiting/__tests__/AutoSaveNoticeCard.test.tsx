// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W3.3; plan Decisions, CTO call 31 Dec) — a boundary refusal offers "हद्द आखा" only to a seat that
 * may draw a boundary; any other seat is told "मालकाला सांगा" and its one button opens आवाज नोंदी. The rest of the card is layout and
 * is checked by the final gates (pre-flight test policy).
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AutoSaveNoticeCard } from '../AutoSaveNoticeCard';
import type { AutoSaveNotice } from '../autoSaveNotices';
import type { CropProfile } from '../../../../types';

const crops = [{ id: 'crop-grapes', name: 'द्राक्ष', plots: [{ id: 'plot-b', name: 'प्लॉट २' }] }] as unknown as CropProfile[];
const refused: AutoSaveNotice = {
    id: 'refused:7', farmId: 'farm-1', kind: 'refused', jobId: 7, spokenAtUtc: '2026-12-31T04:45:00.000Z', noticedAtUtc: '2026-12-31T05:30:00.000Z',
    scope: { selectedCropIds: ['crop-grapes'], selectedPlotIds: ['plot-b'], mode: 'single', applyPolicy: 'broadcast' },
    reason: 'boundary', plots: [{ cropId: 'crop-grapes', plotId: 'plot-b', plotName: 'द्राक्ष प्लॉट २' }],
};

afterEach(cleanup);

const draw = (mayDrawBoundary: boolean) => {
    const handlers = { onLook: vi.fn(), onClose: vi.fn(), onOpenNotes: vi.fn(), onDraw: vi.fn(), onWholeFarm: vi.fn() };
    render(<AutoSaveNoticeCard notice={refused} crops={crops} language="mr" mayDrawBoundary={mayDrawBoundary} {...handlers} />);
    return handlers;
};

describe('boundary refusal', () => {
    it('no draw right: ask the owner, and the button opens आवाज नोंदी', () => {
        const h = draw(false);
        expect(screen.getByTestId('auto-save-notice-refused-reason').textContent).toBe(
            'कारण: द्राक्ष प्लॉट २ ची हद्द अजून आखलेली नाही. हद्दीशिवाय या प्लॉटवर नोंद होत नाही. मालकाला सांगा.',
        );
        expect(screen.queryByTestId('auto-save-notice-refused-draw')).toBeNull();
        expect(screen.queryByText('हद्द आखा')).toBeNull();
        fireEvent.click(screen.getByTestId('auto-save-notice-refused-open-notes'));
        expect(h.onOpenNotes).toHaveBeenCalledTimes(1);
        expect(h.onDraw).not.toHaveBeenCalled();
    });

    it('a seat that may draw gets "हद्द आखा" and is not told to ask the owner', () => {
        const h = draw(true);
        expect(screen.getByTestId('auto-save-notice-refused-reason').textContent).not.toContain('मालकाला सांगा');
        fireEvent.click(screen.getByTestId('auto-save-notice-refused-draw'));
        expect(h.onDraw).toHaveBeenCalledWith(refused);
    });
});
