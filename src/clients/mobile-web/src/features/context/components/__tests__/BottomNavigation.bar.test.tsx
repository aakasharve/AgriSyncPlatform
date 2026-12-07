// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * The bottom bar (founder-approved 2026-10-25): the same five places in the same order, one line-icon set, even columns, a green pill for where
 * you are, and the raised शेड्यूल button in its own cradle.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import BottomNavigation from '../BottomNavigation';

const lang = vi.hoisted(() => ({ current: 'mr' as 'mr' | 'en' }));
vi.mock('../../../../i18n/LanguageContext', () => ({ useLanguage: () => ({ t: (k: string) => k, language: lang.current }) }));
vi.mock('../../../../shared/utils/haptics', () => ({ hapticFeedback: { medium: () => undefined } }));

afterEach(() => { cleanup(); lang.current = 'mr'; });
const props = (over = {}) => ({ currentRoute: 'main' as never, currentView: 'log' as never, onNavigate: vi.fn(), onViewChange: vi.fn(), ...over });

describe('bottom bar', () => {
    it('shows the five places in the same order, each with a line icon from the one set', () => {
        render(<BottomNavigation {...props()} />);
        expect(screen.getByTestId('bottom-nav')).toBeTruthy();
        expect([...document.querySelectorAll('[data-nav-icon]')].map(e => e.getAttribute('data-nav-icon')))
            .toEqual(['attention', 'procure', 'schedule', 'income', 'tests']);
    });

    it('each button goes where it always went', () => {
        const onNavigate = vi.fn();
        render(<BottomNavigation {...props({ onNavigate })} />);
        fireEvent.click(screen.getByTestId('procurement-nav-btn'));
        fireEvent.click(screen.getByTestId('nav-schedule'));
        fireEvent.click(screen.getByTestId('nav-income'));
        expect(onNavigate.mock.calls.map(c => c[0])).toEqual(['procurement', 'schedule', 'income']);
    });

    it('marks the current place with the green pill', () => {
        render(<BottomNavigation {...props({ currentRoute: 'income' as never })} />);
        expect(screen.getByTestId('nav-income').getAttribute('aria-current')).toBe('page');
        expect(screen.getByTestId('nav-income').querySelector('.bg-emerald-100')).toBeTruthy();
        expect(screen.getByTestId('procurement-nav-btn').querySelector('.bg-emerald-100')).toBeNull();
        expect(screen.getByTestId('nav-schedule').getAttribute('aria-current')).toBeNull();
    });

    it('the raised शेड्यूल button sits in its own white cradle (it never floats over the page)', () => {
        render(<BottomNavigation {...props()} />);
        expect(screen.getByTestId('nav-cradle')).toBeTruthy();
    });


    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (one place for warnings, founder 7 Dec): the badge is the same one
    // number as the home line and लक्ष द्या, and is not drawn where one of those already shows it.
    const count = (total: number | null, state = 'waiting') => ({ waiting: { total, state } as never });
    const away = (over = {}) => props({ currentRoute: 'schedule' as never, ...over });

    it('लक्ष द्या carries the one number, in Devanagari digits in Marathi', () => {
        render(<BottomNavigation {...away(count(73))} />);
        expect(screen.getByTestId('nav-attention-count').textContent).toBe('७३');
        expect(screen.getByTestId('nav-attention').getAttribute('aria-label')).toBe('लक्ष द्या, ७३');
        cleanup();
        render(<BottomNavigation {...away(count(150))} />);
        expect(screen.getByTestId('nav-attention-count').textContent).toBe('१५०');
        cleanup();
        lang.current = 'en';
        render(<BottomNavigation {...away(count(73))} />);
        expect(screen.getByTestId('nav-attention-count').textContent).toBe('73');
    });

    it('no badge on the screens that show the home line, nor on लक्ष द्या itself', () => {
        for (const over of [{ currentView: 'log' }, { currentView: 'reflect' }, { currentRoute: 'attention' }]) {
            render(<BottomNavigation {...props({ ...count(73), ...over })} />);
            expect(screen.queryByTestId('nav-attention-count')).toBeNull();
            expect(screen.queryByTestId('nav-attention-dot')).toBeNull();
            cleanup();
        }
        render(<BottomNavigation {...props({ ...count(73), currentView: 'compare' })} />);
        expect(screen.getByTestId('nav-attention-count').textContent).toBe('७३');
    });

    it('a plain dot, no number, when something waits and not all could be read', () => {
        render(<BottomNavigation {...away(count(null))} />);
        expect(screen.getByTestId('nav-attention-dot')).toBeTruthy();
        expect(screen.queryByTestId('nav-attention-count')).toBeNull();
        expect(screen.getByTestId('nav-attention').getAttribute('aria-label')).toBe('लक्ष द्या, तुमच्यासाठी बाकी');
    });

    it('nothing when nothing waits, or when nothing is known', () => {
        for (const over of [count(0, 'quiet'), count(null, 'unknown'), count(0, 'unknown'), {}]) {
            render(<BottomNavigation {...away(over)} />);
            expect(screen.queryByTestId('nav-attention-count')).toBeNull();
            expect(screen.queryByTestId('nav-attention-dot')).toBeNull();
            expect(screen.getByTestId('nav-attention')).toBeTruthy();
            cleanup();
        }
    });
});
