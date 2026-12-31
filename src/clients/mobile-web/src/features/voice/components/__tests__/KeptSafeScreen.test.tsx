// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W3.5; P4) — the kept-safe screen says how long he spoke only when the stored job holds it: an
 * unknown length is left out, never guessed. The rest of the screen is layout and is checked by the final gates (pre-flight test policy).
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { KeptSafeScreen } from '../KeptSafeScreen';

afterEach(cleanup);

describe('kept-safe screen', () => {
    it('unknown length is left out', () => {
        const at = '2026-12-31T04:45:00.000Z'; // सकाळी 10:15 (India)
        const first = render(<KeptSafeScreen spokenAtUtc={at} seconds={null} placeLabel="द्राक्ष · प्लॉट १" onHome={vi.fn()} />);
        expect(screen.getByTestId('kept-safe-meta').textContent).toBe('सकाळी १०:१५ · द्राक्ष · प्लॉट १');
        expect(screen.getByTestId('kept-safe-screen').textContent).not.toMatch(/[0-9०-९]+:[0-9०-९]{2} चा आवाज/); // no length anywhere, none guessed
        first.unmount();

        render(<KeptSafeScreen spokenAtUtc={at} seconds={33} placeLabel="द्राक्ष · प्लॉट १" onHome={vi.fn()} />);
        expect(screen.getByTestId('kept-safe-meta').textContent).toBe('सकाळी १०:१५ · ००:३३ चा आवाज · द्राक्ष · प्लॉट १');
    });
});
