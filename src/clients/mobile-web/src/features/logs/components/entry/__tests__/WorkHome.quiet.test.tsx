// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026) - the Home below the two doors. The core product is
 * "झालेले काम सांगा" and "नियोजन करा": the हजेरी book, the money and प्रयोग are drawn the same way but quieter, so nothing under
 * the doors uses text as big as theirs. The हजेरी book has its two parts side by side, the money opens the money page, and
 * प्रयोग is its own section after the daily work.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const h = vi.hoisted(() => ({ language: 'mr' as 'mr' | 'en' }));

vi.mock('../../../../../i18n/LanguageContext', () => ({ useOptionalLanguage: () => ({ language: h.language }) }));
vi.mock('../../../../appUpdate/AppUpdateCard', () => ({ AppUpdateCard: () => null }));
vi.mock('../../../../plannedWork/data/usePlannedWork', () => ({
    usePlannedWork: () => ({ items: [], loaded: true, parked: new Map(), reload: async () => undefined }),
}));

import { WorkHome, type WorkHomeProps } from '../WorkHome';
import type { DayWork, TodayAttendance } from '../todayAttendance';

const WORK: DayWork = { names: ['खुरपणी'], parts: [], place: { cropId: 'grape', cropName: 'द्राक्ष', plotNames: ['G1'] } };
const NOTHING: TodayAttendance = { work: null, headcount: null, provisional: false };
const WORK_NO_COUNT: TodayAttendance = { work: WORK, headcount: null, provisional: false };
const COUNT_NO_WORK: TodayAttendance = { work: null, headcount: 5, provisional: false };
const READY: TodayAttendance = { work: WORK, headcount: 41, provisional: true };

const full = (over: Partial<WorkHomeProps> = {}): WorkHomeProps => ({
    onTell: vi.fn(),
    onAttendance: vi.fn(),
    attendance: READY,
    onAttendanceNames: vi.fn(),
    cost: { today: 12800, yesterday: 8450, week: 56200, soFar: 132455, scopeLabel: 'संपूर्ण शेत', onOpen: vi.fn() },
    planDoor: { kind: 'plan', farmId: 'f', userId: 'u', onOpen: vi.fn() },
    experimentCard: { farmId: 'f', onOpen: vi.fn() },
    ...over,
});

beforeEach(() => { h.language = 'mr'; });
afterEach(cleanup);

const follows = (a: HTMLElement, b: HTMLElement) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
const sizes = (root: HTMLElement): number[] =>
    [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))]
        .flatMap(el => Array.from((el.getAttribute('class') ?? '').matchAll(/(?:^|\s)text-\[(\d+(?:\.\d+)?)px\]/g), m => Number(m[1])));

describe('the two doors stay the loudest thing on the Home', () => {
    it.each([['ready', READY], ['nothing told', NOTHING], ['work only', WORK_NO_COUNT], ['count only', COUNT_NO_WORK]] as const)(
        'हजेरी (%s): no text over 18 px', (_name, attendance) => {
            render(<WorkHome {...full({ attendance })} />);
            expect(Math.max(...sizes(screen.getByTestId('home-attendance')))).toBeLessThanOrEqual(18);
        });

    it('money and प्रयोग: no text over 22 px, so both stay under "नियोजन करा" (24 px)', () => {
        render(<WorkHome {...full()} />);
        expect(Math.max(...sizes(screen.getByTestId('running-cost-card')))).toBeLessThanOrEqual(22);
        expect(Math.max(...sizes(screen.getByTestId('home-experiments-section')))).toBeLessThanOrEqual(18);
    });
});

describe('the हजेरी book and its two parts', () => {
    it('is headed "हजेरी वही — आजची नोंद" with "हजेरी घ्या" and "हजेरी वही बघा" side by side', () => {
        const onAttendance = vi.fn();
        const onAttendanceNames = vi.fn();
        render(<WorkHome {...full({ onAttendance, onAttendanceNames })} />);
        const card = screen.getByTestId('attendance-card');
        expect(card).toHaveTextContent('हजेरी वही — आजची नोंद');
        expect(card).toHaveTextContent('शेतातील मजूर, कामे आणि उपस्थितीची नोंद येथे ठेवा.');
        const parts = within(card).getByTestId('attendance-parts');
        expect(parts.className).toContain('grid-cols-2');
        expect(within(parts).getAllByRole('button').map(b => b.textContent)).toEqual(['हजेरी घ्या', 'हजेरी वही बघा']);
        fireEvent.click(within(parts).getByTestId('attendance-card-take'));
        expect(onAttendanceNames).toHaveBeenCalledTimes(1);
        fireEvent.click(within(parts).getByTestId('attendance-card-register'));
        expect(onAttendance).toHaveBeenCalledTimes(1);
        expect(onAttendanceNames).toHaveBeenCalledTimes(1);
    });

    it('nothing told: the same rule note, "हजेरी घ्या" waits greyed, the register still opens', () => {
        const onTell = vi.fn();
        const onAttendance = vi.fn();
        render(<WorkHome {...full({ attendance: NOTHING, onTell, onAttendance })} />);
        const note = screen.getByTestId('home-attendance-rule');
        expect(note).toHaveTextContent('झालेलं काम सांगितल्यानंतरच तुम्ही हजेरी घेऊ शकता');
        expect(within(note).getByTestId('attendance-card-take')).toBeDisabled();
        fireEvent.click(note);
        fireEvent.click(within(note).getByTestId('attendance-card-register'));
        expect(onAttendance).toHaveBeenCalledTimes(1);
        expect(onTell).not.toHaveBeenCalled();
    });

    it('work only: the same echo and rule; "किती जण होते ते सांगा" is one part, the register the other', () => {
        const onTell = vi.fn();
        const onAttendance = vi.fn();
        render(<WorkHome {...full({ attendance: WORK_NO_COUNT, onTell, onAttendance })} />);
        const note = screen.getByTestId('home-attendance-ask');
        expect(note).toHaveTextContent('काम सांगितलं — खुरपणी');
        fireEvent.click(within(note).getByRole('button', { name: 'किती जण होते ते सांगा' }));
        expect(onTell).toHaveBeenCalledTimes(1);
        fireEvent.click(within(note).getByTestId('attendance-card-register'));
        expect(onAttendance).toHaveBeenCalledTimes(1);
        expect(onTell).toHaveBeenCalledTimes(1);
    });

    it('English mode: English only', () => {
        h.language = 'en';
        render(<WorkHome {...full({ attendance: NOTHING })} />);
        const part = screen.getByTestId('home-attendance');
        expect(part).toHaveTextContent('Attendance register');
        expect(part.textContent).not.toMatch(/[ऀ-ॿ]/);
    });
});

describe('the money card opens the money page', () => {
    it('shows the total, today, yesterday and this week, and a tap opens it', () => {
        const onOpen = vi.fn();
        render(<WorkHome {...full({ cost: { today: 12800, yesterday: 8450, week: 56200, soFar: 132455, scopeLabel: 'संपूर्ण शेत', onOpen } })} />);
        const card = screen.getByTestId('running-cost-card');
        expect(screen.getByTestId('running-cost-so-far')).toHaveTextContent('₹ 1,32,455');
        expect(screen.getByTestId('running-cost-today')).toHaveTextContent('₹ 12,800');
        expect(screen.getByTestId('running-cost-yesterday')).toHaveTextContent('₹ 8,450');
        expect(screen.getByTestId('running-cost-week')).toHaveTextContent('₹ 56,200');
        expect(card).toHaveTextContent('या आठवड्यात');
        fireEvent.click(card);
        expect(onOpen).toHaveBeenCalledTimes(1);
    });

    it('with nowhere to open it is not a button and draws no chevron', () => {
        render(<WorkHome {...full({ cost: { today: 0, yesterday: 0, week: 0, soFar: 0 } })} />);
        const card = screen.getByTestId('running-cost-card');
        expect(card.tagName).toBe('SECTION');
        expect(screen.queryByTestId('running-cost-open')).toBeNull();
        expect(screen.getByTestId('running-cost-week').textContent).toBe('—');
    });
});

describe('प्रयोग is its own section after the daily work', () => {
    it('comes after the money card, under "रोजच्या कामाच्या पुढे"', () => {
        render(<WorkHome {...full()} />);
        const section = screen.getByTestId('home-experiments-section');
        expect(follows(screen.getByTestId('running-cost-card'), section)).toBe(true);
        expect(section).toHaveTextContent('रोजच्या कामाच्या पुढे');
        expect(section).toHaveTextContent('प्रयोगसिद्ध शेतकरीही व्हा.');
    });

    it('is not drawn at all when the caller hands none', () => {
        render(<WorkHome {...full({ experimentCard: undefined })} />);
        expect(screen.queryByTestId('home-experiments-section')).toBeNull();
    });
});
