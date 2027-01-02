// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (F10 माझी टीम "misaligned and overlapping parts"; real-browser check at 360 px, 2 Jan 2027):
 * on every row of कामगारांची नावं the yellow "पूर्ण करा — फोन व पिन" label (163 px, one line) sat in the 107 px name column
 * between the picture and "काढा", so it ran under the काढा button. The label now has its own line under the name, where
 * 190 px are free, and tapping it still opens the phone-and-PIN sheet like tapping the name.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const h = vi.hoisted(() => ({
    worker: { id: 'w1', displayName: 'बाळू', fullName: null, isActive: true, identityLevel: 'NameOnly', needsPhoneAndPin: true },
}));

vi.mock('../../hooks/useFarmWorkers', () => ({
    useFarmWorkers: () => ({
        workers: [h.worker], loading: false, loadFailed: false, removingId: null, adding: false,
        reload: vi.fn(), add: vi.fn(), remove: vi.fn(), replace: vi.fn(),
    }),
}));
vi.mock('../../../labour/data/workerIdentityClient', () => ({
    checkPhone: vi.fn().mockResolvedValue(null),
    fetchFarmPin: vi.fn().mockResolvedValue(null),
}));

import { FarmWorkersCard } from '../FarmWorkersCard';

afterEach(() => cleanup());

describe('कामगारांची नावं at 360 px: the level label never runs under "काढा"', () => {
    it('the label is not on the काढा line', () => {
        render(<FarmWorkersCard farmId="farm-1" />);
        const remove = screen.getByTestId('remove-w1');
        const label = screen.getByTestId('id-badge-complete');
        expect(remove.parentElement).not.toContainElement(label);
    });

    it('the label line starts under the name, not under the picture', () => {
        render(<FarmWorkersCard farmId="farm-1" />);
        const line = screen.getByTestId('worker-level-w1');
        expect(line).toContainElement(screen.getByTestId('id-badge-complete'));
        const spacer = line.firstElementChild;
        expect(spacer).toHaveAttribute('aria-hidden', 'true');
        expect((spacer?.getAttribute('class') ?? '').split(/\s+/)).toContain('w-11');
    });

    it('tapping the label still opens the phone-and-PIN sheet', () => {
        render(<FarmWorkersCard farmId="farm-1" />);
        expect(screen.queryByTestId('complete-identity')).not.toBeInTheDocument();
        fireEvent.click(screen.getByTestId('id-badge-complete'));
        expect(screen.getByTestId('complete-identity')).toBeInTheDocument();
    });
});
