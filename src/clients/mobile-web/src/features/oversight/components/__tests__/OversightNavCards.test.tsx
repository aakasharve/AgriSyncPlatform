// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: owner-oversight-loop (Task 13)
 *
 * Pins `OversightNavCards`'s replacement of `PageToggle` inside `AppHeader`:
 * three cards, founder-approved Marathi labels, one active tint + underline
 * at a time, `onChange` fired with the tapped card's real `PageView` — never
 * a hardcoded literal.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';

import OversightNavCards from '../OversightNavCards';
import type { OversightNavCardsProps } from '../OversightNavCards';
import { oversightTranslations } from '../../../../i18n/oversightTranslations';

afterEach(() => {
    cleanup();
});

function baseProps(overrides: Partial<OversightNavCardsProps> = {}): OversightNavCardsProps {
    return {
        language: 'mr',
        view: 'log',
        onChange: vi.fn(),
        ...overrides,
    };
}

describe('OversightNavCards — three cards replacing the segmented toggle (Task 13)', () => {
    it('renders the founder-approved Marathi label on all three cards', () => {
        render(<OversightNavCards {...baseProps()} />);

        expect(screen.getByText(oversightTranslations.mr.navToday)).toBeInTheDocument();
        // founder 2026-10-25: the middle card reads "पूर्ण शेतीचा आढावा" (it used to be "माझं शेत")
        expect(screen.getByText('पूर्ण शेतीचा आढावा')).toBeInTheDocument();
        expect(screen.getByText(oversightTranslations.mr.navMyFarm)).toBeInTheDocument();
        expect(screen.getByText(oversightTranslations.mr.navCompare)).toBeInTheDocument();
    });

    it('R17 more room B: ONE slim row - the picture and the word side by side in each tab, every tab at least 48 px to touch', () => {
        render(<OversightNavCards {...baseProps({ view: 'reflect' })} />);
        const row = screen.getByTestId('oversight-nav-cards');
        expect(row.className).toContain('grid-cols-3');
        expect([...row.children].map(c => c.getAttribute('data-testid'))).toEqual(['oversight-nav-card-log', 'oversight-nav-card-reflect', 'oversight-nav-card-compare']);
        for (const key of ['log', 'reflect', 'compare']) {
            const tab = screen.getByTestId(`oversight-nav-card-${key}`);
            // icon then word, in one line (not stacked in a column)
            expect(tab.className).toContain('flex-row');
            expect(tab.className).not.toContain('flex-col');
            expect(tab.className).toContain('min-h-[48px]');
            const icon = tab.querySelector('[data-nav-icon]')!;
            expect(icon.getAttribute('width')).toBe('18');
            expect(icon.nextElementSibling ?? icon.parentElement!.nextElementSibling).not.toBeNull();
        }
    });

    it('one line-icon set, and only the tab you are on is solid green', () => {
        render(<OversightNavCards {...baseProps({ view: 'reflect' })} />);
        expect([...document.querySelectorAll('[data-nav-icon]')].map(e => e.getAttribute('data-nav-icon'))).toEqual(['log', 'reflect', 'compare']);
        expect(screen.getByTestId('oversight-nav-card-reflect')).toHaveAttribute('aria-current', 'true');
        expect(screen.getByTestId('oversight-nav-card-reflect').className).toContain('bg-gradient-to-b');
        expect(screen.getByTestId('oversight-nav-card-log')).not.toHaveAttribute('aria-current');
        expect(screen.getByTestId('oversight-nav-card-log').className).not.toContain('bg-gradient-to-b');
    });

    it('english_language_resolves_the_english_labels_not_the_marathi', () => {
        render(<OversightNavCards {...baseProps({ language: 'en' })} />);

        expect(screen.getByText(oversightTranslations.en.navToday)).toBeInTheDocument();
        expect(screen.queryByText(oversightTranslations.mr.navToday)).not.toBeInTheDocument();
    });

    it('the_big_card_extras_are_gone: no underline, no ripple, no icon pill', () => {
        render(<OversightNavCards {...baseProps({ view: 'reflect' })} />);
        fireEvent.pointerDown(screen.getByTestId('oversight-nav-card-compare'), { clientX: 10, clientY: 10 });
        expect(screen.queryByTestId('oversight-nav-card-reflect-underline')).not.toBeInTheDocument();
        expect(screen.queryByTestId('nav-card-ripple')).not.toBeInTheDocument();
        expect(document.querySelector('[data-active-pill]')).toBeNull();
    });

    it('tapping_a_card_calls_onChange_with_its_real_PageView_never_a_literal', () => {
        const onChange = vi.fn();
        render(<OversightNavCards {...baseProps({ view: 'log', onChange })} />);

        fireEvent.click(screen.getByTestId('oversight-nav-card-compare'));
        expect(onChange).toHaveBeenCalledExactlyOnceWith('compare');

        fireEvent.click(screen.getByTestId('oversight-nav-card-reflect'));
        expect(onChange).toHaveBeenCalledWith('reflect');
    });

    it('disabled_prop_disables_every_card', () => {
        render(<OversightNavCards {...baseProps({ disabled: true })} />);

        expect(screen.getByTestId('oversight-nav-card-log')).toBeDisabled();
        expect(screen.getByTestId('oversight-nav-card-reflect')).toBeDisabled();
        expect(screen.getByTestId('oversight-nav-card-compare')).toBeDisabled();
    });
});
