// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane UI-6; founder D-150, notes 1.2 and 2.4) - the Home is the approved picture H1:
 * two big doors (solid green record door, solid blue plan door under it), the हजेरी book under them (founder 7 Dec 2026:
 * quieter than the doors, `WorkHome.quiet.test.tsx`), and the money as a deep green card that opens the money page. The WorkHome is drawn alone here, with its real children (`PlanDoor`, `TodayAttendanceCard`,
 * `RunningCostCard`); only the language, the update card and the planned-work store are stubbed.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const h = vi.hoisted(() => ({ language: 'mr' as 'mr' | 'en', open: 3 }));

vi.mock('../../../../../i18n/LanguageContext', () => ({ useOptionalLanguage: () => ({ language: h.language }) }));
vi.mock('../../../../appUpdate/AppUpdateCard', () => ({ AppUpdateCard: () => <div data-testid="app-update-card" /> }));
vi.mock('../../../../plannedWork/data/usePlannedWork', () => ({
    usePlannedWork: () => ({
        items: Array.from({ length: h.open }, (_, i) => ({
            id: `t${i}`, farmId: 'f', title: 'फवारणी', status: 'Accepted', assigneeUserId: 'u', createdByUserId: 'o', plots: [],
        })),
        loaded: true, parked: new Map(), reload: async () => undefined,
    }),
}));

import { WorkHome, type WorkHomeProps } from '../WorkHome';
import { homeAttendanceShape } from '../homeAttendanceShape';
import type { DayWork, TodayAttendance } from '../todayAttendance';

const WORK: DayWork = { names: ['खुरपणी'], parts: [], place: { cropId: 'grape', cropName: 'द्राक्ष', plotNames: ['G1'] } };
const NOTHING: TodayAttendance = { work: null, headcount: null, provisional: false };
const WORK_NO_COUNT: TodayAttendance = { work: WORK, headcount: null, provisional: false };
const COUNT_NO_WORK: TodayAttendance = { work: null, headcount: 5, provisional: true };
const REST_DAY: TodayAttendance = { work: null, headcount: null, provisional: false, restDay: true };
const WORK_AND_COUNT: TodayAttendance = { work: WORK, headcount: 8, provisional: false };

const full = (over: Partial<WorkHomeProps> = {}): WorkHomeProps => ({
    onTell: vi.fn(),
    onAttendance: vi.fn(),
    attendance: WORK_AND_COUNT,
    onAttendanceNames: vi.fn(),
    cost: { today: 0, yesterday: 0, week: 0, soFar: 132455, scopeLabel: 'संपूर्ण शेत', onOpen: vi.fn() },
    planDoor: { kind: 'plan', farmId: 'f', userId: 'u', onOpen: vi.fn() },
    ...over,
});

beforeEach(() => { h.language = 'mr'; h.open = 3; });
afterEach(cleanup);

const follows = (a: HTMLElement, b: HTMLElement) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('the order and weight of the Home (picture H1)', () => {
    it('top to bottom: update card, the small question, green door, blue door, हजेरी card, money', () => {
        render(<WorkHome {...full()} />);
        const order = ['app-update-card', 'home-title', 'home-tell', 'home-plan', 'attendance-card', 'running-cost-card'].map(id => screen.getByTestId(id));
        for (let i = 0; i < order.length - 1; i++) expect(follows(order[i], order[i + 1])).toBe(true);
    });

    it('the question is one small bold line, and the big Sathi banner is gone', () => {
        const { container } = render(<WorkHome {...full()} />);
        const title = screen.getByTestId('home-title');
        expect(title).toHaveTextContent('काय करायचं आहे?');
        expect(title.className).toContain('text-[15px]');
        expect(title.className).toContain('font-bold');
        expect(title.className).toContain('text-stone-600');
        expect(title.className).not.toContain('text-[22px]');
        expect(container.querySelector('img')).toBeNull();
    });
});

describe('the green record door', () => {
    it('is one solid colour (no gradient), 26 px title, small line, 52 px mic circle, and still calls onTell', () => {
        const onTell = vi.fn();
        render(<WorkHome {...full({ onTell })} />);
        const door = screen.getByTestId('home-tell');
        expect(door.className).toContain('bg-emerald-700');
        expect(door.className).not.toMatch(/gradient|from-|to-emerald/);
        expect(within(door).getByTestId('home-tell-title')).toHaveTextContent('झालेले काम सांगा');
        expect(within(door).getByTestId('home-tell-title').className).toContain('text-[26px]');
        expect(within(door).getByTestId('home-tell-title').className).toContain('font-extrabold');
        expect(within(door).getByTestId('home-tell-sub')).toHaveTextContent('आज शेतात काय काम झालं ते बोलून किंवा लिहून सांगा');
        expect(within(door).getByTestId('home-tell-sub').className).toMatch(/text-\[1[23]px\]/);
        expect(door.querySelector('.h-\\[52px\\].w-\\[52px\\]')).not.toBeNull();
        fireEvent.click(door);
        expect(onTell).toHaveBeenCalledTimes(1);
    });

    it('stays the biggest block: taller than the blue door, and the blue door has the smaller title', () => {
        render(<WorkHome {...full()} />);
        const minH = (el: HTMLElement) => Number(/min-h-\[(\d+)px\]/.exec(el.className)?.[1]);
        expect(minH(screen.getByTestId('home-tell'))).toBeGreaterThan(minH(screen.getByTestId('home-plan')));
        const px = (el: HTMLElement) => Number(/text-\[(\d+)px\]/.exec(el.className)?.[1]);
        expect(px(screen.getByTestId('home-tell-title'))).toBeGreaterThan(px(screen.getByTestId('home-plan-title')));
    });

    it('every tap target is at least 44 px high', () => {
        render(<WorkHome {...full()} />);
        for (const id of ['home-tell', 'home-plan']) {
            const min = Number(/min-h-\[(\d+)px\]/.exec(screen.getByTestId(id).className)?.[1]);
            expect(min).toBeGreaterThanOrEqual(44);
        }
    });
});

describe('the blue plan door', () => {
    it('kind plan: the title is exactly "नियोजन करा" (24 px, extra-bold), with the small line and the count pill', () => {
        const onOpen = vi.fn();
        render(<WorkHome {...full({ planDoor: { kind: 'plan', farmId: 'f', userId: 'u', onOpen } })} />);
        const door = screen.getByTestId('home-plan');
        expect(door).toHaveAttribute('data-kind', 'plan');
        expect(door.className).toContain('bg-[#1448E6]');
        const title = within(door).getByTestId('home-plan-title');
        expect(title.textContent).toBe('नियोजन करा');
        expect(title.className).toContain('text-[24px]');
        expect(title.className).toContain('font-extrabold');
        expect(within(door).getByTestId('home-plan-sub').textContent).toBe('पुढची कामे ठरवा आणि मुकादमाला सोपवा');
        const pill = within(door).getByTestId('home-plan-count');
        expect(pill).toHaveAttribute('data-count', '3');
        expect(pill).toHaveTextContent('3 कामे चालू');
        fireEvent.click(door);
        expect(onOpen).toHaveBeenCalledTimes(1);
    });

    it('kind mine (the worker): the same solid blue and size, and his own words unchanged', () => {
        render(<WorkHome {...full({ planDoor: { kind: 'mine', farmId: 'f', userId: 'u', onOpen: vi.fn() } })} />);
        const door = screen.getByTestId('home-plan');
        expect(door).toHaveAttribute('data-kind', 'mine');
        expect(door.className).toContain('bg-[#1448E6]');
        expect(within(door).getByTestId('home-plan-title').textContent).toBe('तुमच्यावर सोपवलेली कामे');
        expect(within(door).getByTestId('home-plan-title').className).toContain('text-[24px]');
        expect(within(door).getByTestId('home-plan-sub').textContent).toBe('तुम्हाला सोपवलेली कामे इथे दिसतात');
        expect(door.textContent).not.toContain('नियोजन करा');
    });

    it('English mode: English only, with the twin of the new title', () => {
        h.language = 'en';
        render(<WorkHome {...full()} />);
        const door = screen.getByTestId('home-plan');
        expect(within(door).getByTestId('home-plan-title').textContent).toBe('Plan the work');
        expect(door.textContent).not.toMatch(/[ऀ-ॿ]/);
    });

    it('no farm yet: no blue door', () => {
        render(<WorkHome {...full({ planDoor: undefined })} />);
        expect(screen.queryByTestId('home-plan')).toBeNull();
    });
});

describe('the हजेरी card only when a head count was said (founder D-150, note 2.4)', () => {
    it('a head count was said, with the work: the big card, its words and its "हजेरी वही बघा" link unchanged', () => {
        const onAttendance = vi.fn();
        const onAttendanceNames = vi.fn();
        render(<WorkHome {...full({ attendance: WORK_AND_COUNT, onAttendance, onAttendanceNames })} />);
        expect(screen.getByTestId('home-attendance')).toHaveAttribute('data-shape', 'card');
        expect(screen.getByTestId('attendance-card')).toHaveAttribute('data-state', 'ready');
        expect(screen.getByTestId('attendance-card-ready')).toHaveTextContent('इथे हजेरी घ्या — आज 8 जण');
        expect(screen.getByTestId('attendance-card-register')).toHaveTextContent('हजेरी वही बघा');
        fireEvent.click(screen.getByTestId('attendance-card-register'));
        expect(onAttendance).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByTestId('attendance-card'));
        expect(onAttendanceNames).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('home-attendance-ask')).toBeNull();
    });

    it('a head count was said but no work: the card is still drawn (it asks for the work, as before)', () => {
        render(<WorkHome {...full({ attendance: COUNT_NO_WORK })} />);
        expect(screen.getByTestId('attendance-card')).toHaveAttribute('data-state', 'count-told');
        expect(screen.getByTestId('attendance-card-tell')).toHaveTextContent('आधी आजचं काम सांगा');
    });

    it('work was logged but NO head count: the note echoes the work, says the head count comes next, and taps into the same step as the green door', () => {
        const onTell = vi.fn();
        const onAttendance = vi.fn();
        render(<WorkHome {...full({ attendance: WORK_NO_COUNT, onTell, onAttendance })} />);
        expect(screen.queryByTestId('attendance-card')).toBeNull();
        const wrap = screen.getByTestId('home-attendance');
        expect(wrap).toHaveAttribute('data-shape', 'ask');
        expect(within(wrap).getAllByRole('button')).toHaveLength(2);
        const note = screen.getByTestId('home-attendance-ask');
        expect(note).toHaveTextContent('हजेरी वही');
        expect(screen.getByTestId('home-attendance-told')).toHaveTextContent('काम सांगितलं — खुरपणी');
        expect(note).toHaveTextContent('किती जण होते ते सांगितल्यानंतर तुम्ही हजेरी घेऊ शकता — कोण आले, कोण नाही आणि त्यांचा पगार पक्का करू शकता.');
        expect(note).toHaveTextContent('किती जण होते ते सांगा');
        expect(note.className).toContain('border-dashed');
        fireEvent.click(note);
        expect(onTell).toHaveBeenCalledTimes(1); // the crop -> plot -> mic step, exactly the card's old button
        expect(onAttendance).not.toHaveBeenCalled();
    });

    it('nothing told yet: the हजेरी part is NOT gone - the note says it works only after the work is told (which crop, which plot); "हजेरी घ्या" waits', () => {
        const onTell = vi.fn();
        render(<WorkHome {...full({ attendance: NOTHING, onTell })} />);
        expect(screen.queryByTestId('attendance-card')).toBeNull();
        expect(screen.queryByTestId('home-attendance-ask')).toBeNull();
        const wrap = screen.getByTestId('home-attendance');
        expect(wrap).toHaveAttribute('data-shape', 'rule');
        const note = screen.getByTestId('home-attendance-rule');
        expect(note).toHaveTextContent('हजेरी वही');
        expect(note.textContent).toContain('झालेलं काम सांगितल्यानंतरच तुम्ही हजेरी घेऊ शकता — कोण आले, कोण नाही आणि त्यांचा पगार पक्का करू शकता.');
        expect(note.textContent).toContain('आधी कोणत्या पिकावर, कोणत्या प्लॉटवर काम झालं ते सांगा.');
        expect(note.className).toContain('border-dashed');
        // the green door above is the way in: "हजेरी घ्या" is greyed, and a tap on the note tells nothing
        expect(within(wrap).getByTestId('attendance-card-take')).toBeDisabled();
        fireEvent.click(note);
        expect(onTell).not.toHaveBeenCalled();
        // it is quiet next to the two doors: small text, and placed under the blue door and above the money
        expect(follows(screen.getByTestId('home-plan'), wrap)).toBe(true);
        expect(follows(wrap, screen.getByTestId('running-cost-card'))).toBe(true);
        expect(Array.from(note.querySelectorAll('span')).some(el => /text-\[13px\]/.test(el.className))).toBe(true);
    });

    it('a declared rest day and nothing else: one small line with the existing card sentence, opening the हजेरी place', () => {
        const onTell = vi.fn();
        const onAttendance = vi.fn();
        render(<WorkHome {...full({ attendance: REST_DAY, onTell, onAttendance })} />);
        expect(screen.queryByTestId('attendance-card')).toBeNull();
        const line = screen.getByTestId('home-attendance-rest');
        expect(line).toHaveTextContent('आज कामाला सुट्टी नोंदली आहे');
        fireEvent.click(line);
        expect(onAttendance).toHaveBeenCalledTimes(1);
        expect(onTell).not.toHaveBeenCalled();
    });

    it('someone who may not take हजेरी (no door) gets no हजेरी part, whatever was told', () => {
        render(<WorkHome {...full({ onAttendance: undefined, attendance: undefined })} />);
        expect(screen.queryByTestId('home-attendance')).toBeNull();
        cleanup();
        render(<WorkHome {...full({ onAttendance: undefined, attendance: WORK_AND_COUNT })} />);
        expect(screen.queryByTestId('home-attendance')).toBeNull();
    });

    it('English mode: the small line is English only', () => {
        h.language = 'en';
        render(<WorkHome {...full({ attendance: WORK_NO_COUNT })} />);
        const note = screen.getByTestId('home-attendance-ask');
        expect(note).toHaveTextContent('Tell how many people worked');
        expect(note.textContent).not.toMatch(/[ऀ-ॿ]/);
        cleanup();
        render(<WorkHome {...full({ attendance: NOTHING })} />);
        const rule = screen.getByTestId('home-attendance-rule');
        expect(rule).toHaveTextContent('You can take attendance only after you tell the work done');
        expect(rule).toHaveTextContent('which crop and which plot');
        expect(rule.textContent).not.toMatch(/[ऀ-ॿ]/);
    });

    it('the decision itself: head count -> card; work only -> ask; rest day only -> rest; nothing -> rule', () => {
        expect(homeAttendanceShape(WORK_AND_COUNT)).toBe('card');
        expect(homeAttendanceShape(COUNT_NO_WORK)).toBe('card');
        expect(homeAttendanceShape(WORK_NO_COUNT)).toBe('ask');
        expect(homeAttendanceShape(REST_DAY)).toBe('rest');
        expect(homeAttendanceShape(NOTHING)).toBe('rule');
        // a head count wins over a rest-day mark (the card's own rest branch then speaks, as before)
        expect(homeAttendanceShape({ ...REST_DAY, headcount: 3 })).toBe('card');
    });
});

describe('the money as a deep green card (founder, 7 Dec 2026: colour A, mint rupee circle, white boxes)', () => {
    it('has the mint rupee circle, the label, the total and the three boxes', () => {
        render(<WorkHome {...full({ cost: { today: 1200, yesterday: 0, week: 1500, soFar: 45000, scopeLabel: 'संपूर्ण शेत', onOpen: vi.fn() } })} />);
        const card = screen.getByTestId('running-cost-card');
        expect(card.className).toContain('bg-[#0b6a39]');
        expect(card.className).toContain('w-full');
        const circle = within(card).getByTestId('running-cost-badge');
        expect(circle.className).toContain('bg-[#a7f3d0]');
        expect(circle.querySelector('svg')).not.toBeNull();
        expect(within(card).getByTestId('running-cost-scope').textContent).toBe('खर्च — संपूर्ण शेत · आजपर्यंत');
        expect(within(card).getByTestId('running-cost-so-far')).toHaveTextContent('₹ 45,000');
        // nothing recorded is the app's own "—", never "₹ 0"
        expect(within(card).getByTestId('running-cost-today')).toHaveTextContent('₹ 1,200');
        expect(within(card).getByTestId('running-cost-yesterday').textContent).toBe('—');
        expect(within(card).getByTestId('running-cost-week')).toHaveTextContent('₹ 1,500');
        expect(card.textContent).not.toContain('₹ 0');
    });

    it('a plot or crop name goes in the label; no name says just "खर्च · आजपर्यंत"; no total shows "—" in the big place', () => {
        const { rerender } = render(<WorkHome {...full({ cost: { today: 0, yesterday: 0, week: 0, soFar: 0, scopeLabel: 'द्राक्ष G1' } })} />);
        expect(screen.getByTestId('running-cost-scope').textContent).toBe('खर्च — द्राक्ष G1 · आजपर्यंत');
        expect(screen.getByTestId('running-cost-so-far').textContent).toBe('—');
        rerender(<WorkHome {...full({ cost: { today: 0, yesterday: 0, week: 0, soFar: 10, scopeLabel: '' } })} />);
        expect(screen.getByTestId('running-cost-scope').textContent).toBe('खर्च · आजपर्यंत');
    });

    it('is drawn only when the caller hands the cost in (a person who may not see money is handed none)', () => {
        render(<WorkHome {...full({ cost: undefined })} />);
        expect(screen.queryByTestId('running-cost-card')).toBeNull();
    });
});

describe('contrast (WCAG AA, 4.5 : 1 for the small lines) of the text the picture puts on solid colours', () => {
    const HEX: Record<string, string> = {
        'text-white': '#ffffff', 'text-emerald-50': '#ecfdf5', 'bg-emerald-700': '#047857', 'bg-[#1448E6]': '#1448e6',
    };
    const lin = (c: number) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const lum = (hex: string) => { const n = parseInt(hex.slice(1), 16); return 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255); };
    const ratio = (fg: string, bg: string) => { const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x); return (a + 0.05) / (b + 0.05); };
    const textClass = (el: HTMLElement) => Object.keys(HEX).find(k => k.startsWith('text-') && el.className.split(/\s+/).includes(k));
    // text/90 on a solid: the picture's own "opacity .9" white, mixed into the blue
    const white90OnBlue = () => { const f = [255, 255, 255].map((c, i) => Math.round(0.9 * c + 0.1 * [20, 72, 230][i])); return '#' + f.map(c => c.toString(16).padStart(2, '0')).join(''); };

    it('the money card: white and pale green on the deep green, dark on the white boxes and the mint circle', () => {
        render(<WorkHome {...full()} />);
        expect(ratio('#ffffff', '#0b6a39')).toBeGreaterThanOrEqual(4.5);
        expect(ratio('#d1fae5', '#0b6a39')).toBeGreaterThanOrEqual(4.5);
        expect(ratio('#47594d', '#ffffff')).toBeGreaterThanOrEqual(4.5);
        expect(ratio('#0b2813', '#ffffff')).toBeGreaterThanOrEqual(4.5);
        expect(ratio('#065f46', '#a7f3d0')).toBeGreaterThanOrEqual(4.5);
        expect(screen.getByTestId('running-cost-card').className).toContain('text-white');
    });

    it('the हजेरी note: stone-700 and emerald-700 text on its warm box', () => {
        render(<WorkHome {...full({ attendance: WORK_NO_COUNT })} />);
        expect(screen.getByTestId('home-attendance-told').className).toContain('text-emerald-700');
        expect(ratio('#047857', '#fff0d1')).toBeGreaterThanOrEqual(4.5);
        expect(ratio('#44403c', '#fff0d1')).toBeGreaterThanOrEqual(4.5);
        // the one thing to do on this card is the amber part, in every state that has one
        expect(screen.getByTestId('home-attendance-tell').className).toContain('bg-[#fbb615]');
    });

    it('the हजेरी card in the brighter colours the founder approved (7 Dec 2026): warm card, amber part, green outline', () => {
        render(<WorkHome {...full()} />);
        const card = screen.getByTestId('attendance-card');
        expect(card.className).toContain('bg-[#fffaf0]');
        expect(card.className).toContain('border-amber-400');
        expect(screen.getByTestId('attendance-card-take').className).toContain('bg-[#fbb615]');
        expect(screen.getByTestId('attendance-card-register').className).toContain('border-[#14532d]');
        expect(ratio('#1c1917', '#fbb615')).toBeGreaterThanOrEqual(4.5);
        expect(ratio('#14532d', '#ffffff')).toBeGreaterThanOrEqual(4.5);
        expect(ratio('#0f3b20', '#fffaf0')).toBeGreaterThanOrEqual(4.5);
    });

    it('the green door: title and line on emerald-700; the blue door: title, line and pill on #1448E6', () => {
        render(<WorkHome {...full()} />);
        expect(ratio(HEX['text-white'], HEX['bg-emerald-700'])).toBeGreaterThanOrEqual(4.5);
        expect(textClass(screen.getByTestId('home-tell-sub'))).toBe('text-emerald-50');
        expect(ratio(HEX['text-emerald-50'], HEX['bg-emerald-700'])).toBeGreaterThanOrEqual(4.5);
        expect(ratio(HEX['text-white'], HEX['bg-[#1448E6]'])).toBeGreaterThanOrEqual(4.5);
        expect(screen.getByTestId('home-plan-sub').className).toContain('text-white/90');
        expect(ratio(white90OnBlue(), HEX['bg-[#1448E6]'])).toBeGreaterThanOrEqual(4.5);
        // the pill is blue on white
        expect(ratio(HEX['bg-[#1448E6]'], HEX['text-white'])).toBeGreaterThanOrEqual(4.5);
    });
});
