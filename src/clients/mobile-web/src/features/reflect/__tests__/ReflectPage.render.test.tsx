// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I6; lane RF)
 *
 * The whole "पूर्ण शेतीचा आढावा" page on real-shaped records: the six sections in their first-use order, folded
 * and ordered as the founder's D-4 asks (remembered on this phone — `useUiPref` is an in-memory store here, so a
 * remount is a reopen), every section fed from the page's real props, and the page's actions wired to the real callbacks
 * (task tick → `onUpdateTask` with the whole task; in-hand card → the income page; the ledger link; a plot card
 * → that plot's day sheet; the money pill → the money lens). Lane RF: the day's work follows the chosen day; the
 * money comes from the server's ledger (`useMoneyLedger`, a fixture here) and is "—" for a role that may not see it;
 * "बदला" takes the result screen's path; a note opens its recording. Lane RF2: the plot cards show only what happened
 * (chips), a "संपूर्ण शेत" card holds whole-farm work, the day's feed button and sheet are retired, a card opens the
 * plot's day (buckets + time chips that open a recording inline), and "आणखी सांगा" asks THE ONE mic (`onSpeak`), the
 * new work highlighted when it lands. Only infrastructure edges are mocked (farm
 * context, harvest storage, the ledger read, the clip player, Dexie attachment counts, telemetry, the money lens).
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

vi.mock('../../../core/session/FarmContext', () => ({ useFarmContext: () => ({ currentFarmId: null }) }));
// spec: plr-d10 (I22, D-4) — the remembered folds / order, in memory: survives a remount (a reopen), cleared per test.
const prefs = vi.hoisted(() => new Map<string, unknown>());
vi.mock('../../../shared/hooks/useUiPref', async () => {
    const { useState } = await import('react');
    return {
        useUiPref: <T,>(key: string, fallback: T) => {
            const [value, setValue] = useState<T>(prefs.has(key) ? prefs.get(key) as T : fallback);
            const update = (next: T) => { prefs.set(key, next); setValue(next); };
            return [value, update, true] as const;
        },
    };
});
vi.mock('../../../services/harvestService', () => ({ getHarvestSessions: () => [], getOtherIncomeEntries: () => [] }));
vi.mock('../../attachments', () => ({ AttachmentList: () => null, useAttachmentRetry: () => ({ retryUpload: vi.fn() }) }));
vi.mock('../overview/useLogAttachmentCount', () => ({ useLogAttachmentCount: () => 0 }));
vi.mock('../../../core/telemetry/eventEmitters', () => ({ emitClosureSummaryViewed: vi.fn() }));
vi.mock('../../logs/components/FarmWideTodayPanel', () => ({ default: () => null }));
vi.mock('../../finance/components/MoneyLensDrawer', () => ({
    MoneyLensDrawer: ({ isOpen, filters }: { isOpen: boolean; filters: object }) => (isOpen ? <div data-testid="money-lens">{JSON.stringify(filters)}</div> : null),
}));
// lane RF — the server's ledger as this phone holds it (₹ 1,500 spent on सोनाका today), and no player behind ▶.
const SPENT_TODAY = { id: 'e1', plotId: 'g1', dateKey: '2026-10-25', direction: 'Expense', category: 'Labour', amount: 1500 };
const ledger = vi.hoisted(() => ({ entries: [] as unknown[] }));
vi.mock('../overview/useMoneyLedger', () => ({ useMoneyLedger: () => ({ entries: ledger.entries, gaps: [], complete: true }) }));
vi.mock('../day/useDayListen', () => ({
    useDayListen: () => ({ kindOf: () => 'none', clipOf: () => undefined, playing: () => false, progress: 0, lengthOf: () => null, toggle: () => undefined, stop: () => undefined, farmOf: () => null }),
}));
vi.mock('../../../infrastructure/voice/logOriginalVoice', () => ({ fetchLogOriginalVoice: vi.fn() }));
vi.mock('../../../infrastructure/sync/PayloadValidator', () => ({ validatePayload: () => ({ ok: true }) }));
// spec: plr-d10 lane MU-4 fix pass 1 (L5) — the page's one language, set per test (Marathi unless a test says English).
const lang = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock('../../../i18n/LanguageContext', async (importActual) => ({
    ...(await importActual<typeof import('../../../i18n/LanguageContext')>()),
    useOptionalLanguage: () => (lang.value ? { language: lang.value } : null),
}));

import ReflectPage from '../ReflectPage';
import { requestReflectDay } from '../reflectOpening';
import { CROPS, TODAY_KEY, crop, log, money, plot, task } from './reflectFixtures';

const history = [
    log({
        id: 'g1-today', plotIds: ['g1'], cropActivities: [{ id: 'a', title: 'छाटणी' }], financialSummary: money(9999),
        meta: { createdAtISO: '2026-10-25T03:40:00.000Z', createdByOperatorId: 'me' },
        observations: [{ id: 'o1', plotId: 'g1', dateKey: TODAY_KEY, timestamp: '2026-10-25T03:40:00.000Z', textRaw: 'कीड दिसली', noteType: 'issue', severity: 'normal', source: 'voice' }],
    }),
    log({ id: 'c1-old', date: '2026-10-21', cropId: 'cane', plotIds: ['c1'], irrigation: [{ id: 'i', method: 'drip', source: 'Well' }], meta: { createdAtISO: '2026-10-21T05:00:00.000Z', createdByOperatorId: 'op-sunil' } }),
];

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 25, 10, 0, 0));
    prefs.clear();
    ledger.entries = [SPENT_TODAY];
    lang.value = undefined;
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const renderPage = (over: Partial<React.ComponentProps<typeof ReflectPage>> = {}) => {
    const props = {
        history, crops: CROPS,
        tasks: [task('t1', 'फवारणी', { dueDate: TODAY_KEY })],
        onUpdateTask: vi.fn(), onAddTask: vi.fn(), navigate: vi.fn(), onOpenLog: vi.fn(), onSpeak: vi.fn(),
        // lane IT5 (Task 2): his records read by his real name, from his profile - never "तुम्ही"
        sessionUserId: 'me', ownName: 'प्रकाश', farmRole: 'PrimaryOwner',
        operators: [{ id: 'op-sunil', name: 'सुनील' }] as React.ComponentProps<typeof ReflectPage>['operators'],
        ...over,
    };
    render(<ReflectPage {...props} />);
    return props;
};

/** Open every folded section (the content tests below read all five). */
/** R16 P4: the to-do list is no longer a section: the amber card opens it in a sheet. */
const openTodo = () => fireEvent.click(screen.getByTestId('todo-card-button'));
const openAll = () => {
    for (const id of ['status', 'day', 'notes', 'calendar', 'cost']) {
        const toggle = screen.getByTestId(`reflect-section-${id}-toggle`);
        if (toggle.getAttribute('aria-expanded') === 'false') fireEvent.click(toggle);
    }
};

/** R14 B4: Sunil's whole-farm work today - a second person recorded that day, so names stand on its lines. */
const sunilOnFarmToday = () => log({ id: 'farm-today', cropId: 'FARM_GLOBAL', plotIds: [], labour: [{ id: 'l', type: 'HIRED', count: 3 }],
    meta: { createdAtISO: '2026-10-25T04:00:00.000Z', createdByOperatorId: 'op-sunil' } });

const sectionOrder = () => Array.from(document.querySelectorAll('section[data-testid^="reflect-section-"]')).map(s => s.getAttribute('data-testid'));
const pickOct21 = () => {
    // 25 Oct 2026 is a Sunday: the calendar's week (Sunday first) is 25–31; the 21st is one week back
    fireEvent.click(screen.getByTestId('cal-prev'));
    fireEvent.click(screen.getByTestId('cal-day-2026-10-21'));
};

describe('ReflectPage (redesigned, real data)', () => {
    it('five sections in their first-use order (R16 P4: the to-do list left them); no move buttons until "क्रम बदला" is on', () => {
        renderPage();
        expect(sectionOrder()).toEqual([
            'reflect-section-status', 'reflect-section-calendar', 'reflect-section-day',
            'reflect-section-notes', 'reflect-section-cost',
        ]);
        expect(screen.queryByTestId('reflect-section-todo')).toBeNull();
        expect(document.querySelector('[data-testid$="-reorder"]')).toBeNull();
        expect(screen.queryByRole('button', { name: /move (up|down)/i })).toBeNull();
        // folding a section hides its body; the section stays where it is
        fireEvent.click(screen.getByTestId('reflect-section-day-toggle'));
        expect(screen.queryAllByTestId(/^plot-card-/)).toHaveLength(0);
        expect(sectionOrder()[2]).toBe('reflect-section-day');
    });

    it('D-4 first use: शेताची स्थिती, प्लॉटनिहाय काम, the calendar open; notes and money folded — their headers keep the count; the to-do card says how many are left', () => {
        renderPage();
        const expanded = (id: string) => screen.getByTestId(`reflect-section-${id}-toggle`).getAttribute('aria-expanded');
        expect(['status', 'day', 'notes', 'calendar', 'cost'].map(expanded)).toEqual(['true', 'true', 'false', 'true', 'false']); // founder 2026-11-19: the calendar is the day chooser, open from the start
        expect(screen.queryByTestId('notes-list')).toBeNull();
        expect(screen.getByTestId('notes-count')).toHaveTextContent('1'); // the folded section still says how many
        expect(screen.getByTestId('todo-card-count')).toHaveTextContent('बाकी');
    });

    it('D-4 reopening: his folds and his order are remembered', () => {
        renderPage();
        fireEvent.click(screen.getByTestId('reflect-section-notes-toggle')); // open notes
        fireEvent.click(screen.getByTestId('reflect-section-day-toggle')); // fold the plots' day
        fireEvent.click(screen.getByTestId('reflect-reorder-toggle'));
        expect(screen.queryByTestId('reflect-section-status-reorder')).toBeNull(); // शेताची स्थिती never moves
        expect(screen.getByTestId('reflect-section-calendar-up')).toBeDisabled(); // already first of the movable ones
        fireEvent.click(screen.getByTestId('reflect-section-cost-up'));
        expect(sectionOrder().slice(-2)).toEqual(['reflect-section-cost', 'reflect-section-notes']);
        cleanup();

        renderPage(); // the page opened again
        expect(screen.getByTestId('notes-list')).toBeInTheDocument();
        expect(screen.getByTestId('reflect-section-day-toggle')).toHaveAttribute('aria-expanded', 'false');
        expect(sectionOrder()).toEqual([
            'reflect-section-status', 'reflect-section-calendar', 'reflect-section-day',
            'reflect-section-cost', 'reflect-section-notes',
        ]);
    });

    it('R16 P4: an order remembered from before (it still holds the to-do list) does not break the page; the other sections keep his order', () => {
        prefs.set('reflect-section-order', ['todo', 'cost', 'calendar', 'day', 'notes']);
        prefs.set('reflect-folds', { todo: false, notes: true });
        renderPage();
        expect(sectionOrder()).toEqual([
            'reflect-section-status', 'reflect-section-cost', 'reflect-section-calendar', 'reflect-section-day', 'reflect-section-notes',
        ]);
        expect(screen.getByTestId('reflect-section-notes-toggle')).toHaveAttribute('aria-expanded', 'true');
    });

    it('D-4 upgrade from LIVE (P11): his LIVE fold and order choices are kept until he makes new ones', () => {
        prefs.set('collapsible-daily-logs', false);
        prefs.set('collapsible-notes', true);
        prefs.set('reflect-block-order', ['farm-status', 'notes', 'daily-logs']);
        renderPage();
        expect(screen.getByTestId('reflect-section-day-toggle')).toHaveAttribute('aria-expanded', 'false');
        expect(screen.getByTestId('reflect-section-notes-toggle')).toHaveAttribute('aria-expanded', 'true');
        expect(sectionOrder()).toEqual(['reflect-section-status', 'reflect-section-calendar', 'reflect-section-notes', 'reflect-section-day', 'reflect-section-cost']);
    });

    it('founder 2026-11-19: the test-only layout switch with its "नमुना" owner block is gone, and so are the duplicate approval and लक्ष द्या blocks (the header chips and the लक्ष द्या page hold them)', () => {
        renderPage();
        expect(screen.queryByTestId('reflect-owner-preview-label')).toBeNull();
        expect(screen.queryByTestId('reflect-layout-v1')).toBeNull();
        expect(screen.queryByTestId('reflect-layout-v3')).toBeNull();
        expect(screen.queryByTestId('reflect-approval-chip')).toBeNull();
        expect(screen.queryByTestId('attention-strip')).toBeNull();
        expect(document.body.textContent).not.toContain('मालकाचा आढावा');
    });

    it('feeds every section from the real props — the money from the server ledger, never the log\'s own total', () => {
        renderPage();
        openAll();
        // three plots, and the whole farm's own card (lane RF2)
        expect(screen.getAllByTestId(/^plot-card-/).map(c => c.getAttribute('data-testid'))).toEqual(['plot-card-grape:g1', 'plot-card-grape:g2', 'plot-card-cane:c1', 'plot-card-farm']);
        expect(screen.getByTestId('plot-card-grape:g1')).toHaveAttribute('data-status', 'worked');
        expect(screen.getByTestId('plot-card-grape:g1').querySelector('[data-kind="crop"]')).toHaveTextContent('छाटणी');
        expect(screen.getByTestId('notes-count')).toHaveTextContent('1');
        expect(within(screen.getByTestId('notes-list')).getByText('कीड दिसली')).toBeInTheDocument();
        openTodo();
        expect(within(screen.getByTestId('todo-group-today')).getByText('फवारणी')).toBeInTheDocument();
        expect(screen.getByTestId('cal-chip-g1-today')).toBeInTheDocument();
        expect(screen.getByTestId('week-total')).toHaveTextContent('₹ 1,500');
        expect(screen.getByTestId('plot-money-grape:g1')).toHaveTextContent('₹ १,५००'); // IT-D2: the card's chip; the week total is not on the plot card
        expect(document.body.textContent).not.toContain('9,999'); // the log's own guessed total is gone
        expect(screen.getByTestId('plot-state-grape:g1')).toHaveTextContent('पक्कं नाही');
        // R16 P4 (founder: "completely remove the हातात आलेलं उत्पन्न, उत्पन्न आणि खर्च is below"): no in-hand card any more
        expect(screen.queryByTestId('in-hand-amount')).toBeNull();
        expect(screen.queryByTestId('overview-money')).toBeNull();
    });

    it('picking a crop narrows every section', () => {
        renderPage();
        openAll();
        fireEvent.click(screen.getByTestId('farm-crop-all-photo-cane'));
        expect(screen.getAllByTestId(/^plot-card-/).map(c => c.getAttribute('data-testid'))).toEqual(['plot-card-cane:c1']);
        expect(screen.getByTestId('notes-empty')).toBeInTheDocument();
        expect(screen.queryByTestId('cal-chip-g1-today')).toBeNull();
        expect(screen.getByTestId('cost-empty')).toBeInTheDocument();
    });

    it('a calendar day shows that day in the plot cards', () => {
        renderPage();
        openAll();
        pickOct21();
        expect(screen.getByTestId('day-label')).toHaveTextContent('बुधवार, 21 ऑक्टो');
        expect(screen.getByTestId('plot-card-cane:c1')).toHaveAttribute('data-status', 'worked');
        expect(screen.getByTestId('plot-empty-grape:g1')).toHaveTextContent('या दिवशी काही सांगितलं नाही');
        expect(screen.getByTestId('plot-empty-grape:g1').textContent).not.toContain('नोंद');
    });

    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 — repair R1-g Part 2: the day-3 card opens आढावा on THAT day, once.
    it('opened from Home\'s day card on a day: it opens on that day, and the next opening is today again', () => {
        requestReflectDay('2026-10-21');
        renderPage();
        openAll();
        expect(screen.getByTestId('day-label')).toHaveTextContent('बुधवार, 21 ऑक्टो');
        expect(screen.getByTestId('plot-card-cane:c1')).toHaveAttribute('data-status', 'worked');
        cleanup();
        renderPage();
        openAll();
        expect(screen.getByTestId('day-label')).toHaveTextContent('आज');
    });

    it('ticking a to-do hands the whole updated task to onUpdateTask (what the app\'s task store expects)', () => {
        const props = renderPage();
        openTodo();
        fireEvent.click(screen.getByTestId('todo-tick-t1'));
        expect(props.onUpdateTask).toHaveBeenCalledWith(expect.objectContaining({ id: 't1', title: 'फवारणी', status: 'done', completedAt: expect.any(String) }));
        fireEvent.click(screen.getByTestId('todo-add'));
        expect(props.onAddTask).toHaveBeenCalled();
    });

    it('the ledger link opens the finance ledger', () => {
        const props = renderPage();
        openAll();
        fireEvent.click(screen.getByTestId('open-finance'));
        expect(props.navigate).toHaveBeenCalledWith('finance-ledger');
    });

    it('a farm with no crop yet: honest empty lines, no invented figures', () => {
        ledger.entries = [];
        renderPage({ history: [], crops: [], tasks: [] });
        openAll();
        expect(screen.getByTestId('farm-status-empty')).toBeInTheDocument();
        expect(screen.getByTestId('plot-cards-empty')).toBeInTheDocument();
        openTodo();
        expect(screen.getByTestId('todo-empty')).toBeInTheDocument();
        expect(screen.getByTestId('season-cost')).toHaveTextContent('—');
        expect(document.body.textContent).not.toContain('₹ 0');
    });
});

describe('ReflectPage — lane RF: every piece of work, the result screen\'s way', () => {
    it('a plot card opens that plot day: buckets, then the time chips; a chip opens its recording inline; बदला takes the result screen path', () => {
        // R14 B4: a name stands on a recording only when two or more people recorded that day - Sunil worked the whole farm today too
        const props = renderPage({ history: [...history, sunilOnFarmToday()] });
        fireEvent.click(screen.getByTestId('plot-card-grape:g1'));
        expect(screen.getByTestId('rf-day-title')).toHaveTextContent('सोनाका · द्राक्ष');
        expect(screen.getByTestId('rf-day-date')).toHaveTextContent('आज');
        expect(screen.getByTestId('vr-day-crop')).toHaveAttribute('data-open', 'yes');
        expect(screen.getByTestId('rf-day')).not.toHaveTextContent('Edit This Log');
        fireEvent.click(screen.getByTestId('rf-time-g1-today'));
        expect(screen.getByTestId('rf-rec-g1-today-who')).toHaveTextContent('प्रकाश');
        expect(screen.getByTestId('rf-rec-g1-today-who')).not.toHaveTextContent('तुम्ही');
        fireEvent.click(screen.getByTestId('rf-rec-g1-today-edit-g1-today'));
        expect(props.onOpenLog).toHaveBeenCalledWith(expect.objectContaining({ id: 'g1-today' }));
    });

    it('a plot day nothing was told for says so; "आणखी सांगा" asks THE ONE mic for that plot, and the new work is highlighted when it lands', () => {
        const props = renderPage();
        fireEvent.click(screen.getByTestId('plot-card-grape:g2'));
        expect(screen.getByTestId('rf-day-empty')).toHaveTextContent('आज अजून काही सांगितलं नाही');
        expect(screen.queryByTestId('rf-day-add')).toBeNull(); // the old hand-filled "add" is gone (lane E1)
        fireEvent.click(screen.getByTestId('rf-day-tell'));
        expect(props.onSpeak).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'addToDay', context: { place: { cropId: 'grape', plotId: 'g2' } } }));
        expect(screen.getByTestId('rf-day')).toBeInTheDocument(); // he stays on this plot day
    });

    it('a past day offers no "आणखी सांगा" (a recording is always today): no dead button', () => {
        renderPage();
        pickOct21();
        fireEvent.click(screen.getByTestId('plot-card-cane:c1'));
        expect(screen.queryByTestId('rf-day-tell')).toBeNull();
    });

    it('founder 2026-11-19: a plot day opens with one summary line that says how many times it was told (Devanagari digits)', () => {
        renderPage();
        fireEvent.click(screen.getByTestId('plot-card-grape:g1'));
        const line = screen.getByTestId('rf-day-synopsis');
        expect(line.textContent).toMatch(/[०-९]/);
        expect(line.textContent).not.toMatch(/[0-9]/);
    });

    it('the money pill opens the money lens for that plot\'s day, by the plot (the ledger has no phone crop label)', () => {
        renderPage();
        fireEvent.click(screen.getByTestId('plot-money-grape:g1'));
        const lens = JSON.parse(screen.getByTestId('money-lens').textContent ?? '{}');
        expect(lens).toEqual({ fromDate: TODAY_KEY, toDate: TODAY_KEY, plotId: 'g1' });
    });

    it('R16 P4: the green card says "आज बोलून सांगितलेली कामे / आणि त्यांचा आढावा" with the count, and follows the chosen day with its past-day titles', () => {
        renderPage();
        expect(screen.getByTestId('activity-feed-button')).toHaveTextContent('आज बोलून सांगितलेली कामे');
        expect(screen.getByTestId('activity-feed-button')).toHaveTextContent('आणि त्यांचा आढावा');
        expect(screen.getByTestId('activity-feed-count')).toHaveTextContent('१');
        pickOct21();
        expect(screen.getByTestId('activity-feed-button')).toHaveTextContent('दिवसाचा आढावा');
        expect(screen.getByTestId('activity-feed-button')).toHaveTextContent('बुधवार, 21 ऑक्टो');
        fireEvent.click(screen.getByTestId('activity-feed-button'));
        expect(screen.getByTestId('rf-feed-title')).toHaveTextContent('दिवसाचा आढावा');
        // R14 B10: that day's one voice note as a card (was: the ऊस १ block)
        expect(screen.getByTestId('rf-note-c1-old')).toBeInTheDocument();
        expect(screen.queryByTestId('rf-note-g1-today')).toBeNull();
    });

    it('R14 B10 — the screen inside it: one card per voice note (a plot\'s and the whole farm\'s alike); a tap opens that recording under its card', () => {
        const farmWide = log({ id: 'farm-today', cropId: 'FARM_GLOBAL', plotIds: [], labour: [{ id: 'l', type: 'HIRED', count: 3 }],
            meta: { createdAtISO: '2026-10-25T04:00:00.000Z', createdByOperatorId: 'op-sunil' } });
        const props = renderPage({ history: [...history, farmWide] });
        expect(screen.getByTestId('activity-feed-count')).toHaveTextContent('२');
        fireEvent.click(screen.getByTestId('activity-feed-button'));
        const cards = within(screen.getByTestId('rf-notes')).getAllByRole('article').map(a => a.getAttribute('data-testid'));
        expect(cards).toEqual(['rf-note-g1-today', 'rf-note-farm-today']); // only the day's notes, in time order
        expect(screen.getByTestId('rf-note-farm-today-place')).toHaveTextContent('संपूर्ण शेत');
        // a tap opens that recording under its card: its work as rows, and one small line
        fireEvent.click(screen.getByTestId('rf-note-g1-today-open'));
        const card = screen.getByTestId('rf-note-g1-today');
        expect(within(card).getByTestId('rf-feed-rec-g1-today-who')).toHaveTextContent('प्रकाश');
        expect(within(card).getByTestId('rf-feed-rec-g1-today-state')).toHaveTextContent('पक्कं नाही');
        expect(within(card).getByTestId('rf-feed-rec-g1-today-parts')).toHaveTextContent('छाटणी');
        expect(within(card).queryByTestId('vr-words')).toBeNull(); // no source-words panel
        fireEvent.click(within(card).getByTestId('rf-feed-rec-g1-today-edit-g1-today'));
        expect(props.onOpenLog).toHaveBeenCalledWith(expect.objectContaining({ id: 'g1-today' }));
        fireEvent.click(screen.getByTestId('rf-note-farm-today-open'));
        expect(screen.getByTestId('rf-feed-rec-farm-today-who')).toHaveTextContent('सुनील');
        expect(screen.getByTestId('rf-feed-rec-farm-today-parts')).toHaveTextContent('3 जण');
    });

    it('the plot cards stay as built: whole-farm work also has its "संपूर्ण शेत" card', () => {
        const farmWide = log({ id: 'farm-today', cropId: 'FARM_GLOBAL', plotIds: [], labour: [{ id: 'l', type: 'HIRED', count: 3 }],
            meta: { createdAtISO: '2026-10-25T04:00:00.000Z', createdByOperatorId: 'op-sunil' } });
        renderPage({ history: [...history, farmWide] });
        expect(screen.getByTestId('plot-card-farm').querySelector('[data-kind="labour"]')).toHaveTextContent('३ जण');
        expect(screen.getByTestId('plot-card-grape:g1').querySelector('[data-kind="labour"]')).toBeNull();
    });

    it('B006: a crop with no plot opens "आणखी सांगा" with the crop → plot pickers (no place it cannot record on)', () => {
        const props = renderPage({ crops: [...CROPS, { id: 'flowers', name: 'Flowers', iconName: '', color: 'bg-pink-500', plots: [], supportedTasks: [], workflow: [] } as never] });
        fireEvent.click(screen.getByTestId('plot-card-flowers'));
        fireEvent.click(screen.getByTestId('rf-day-tell'));
        expect(props.onSpeak).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'addToDay', context: {} }));
    });

    it('a note opens its recording through the same plot-day view', () => {
        renderPage({ history: [...history, sunilOnFarmToday()] }); // R14 B4: two people recorded today, so the note names its teller
        fireEvent.click(screen.getByTestId('reflect-section-notes-toggle'));
        expect(screen.getByTestId('note-o1-who')).toHaveTextContent('प्रकाश');
        fireEvent.click(screen.getByTestId('note-o1-source'));
        expect(screen.getByTestId('rf-day-title')).toHaveTextContent('सोनाका');
        expect(screen.getByTestId('rf-rec-g1-today')).toBeInTheDocument();
        expect(screen.queryByTestId('rf-glance')).toBeNull();
        expect(screen.queryByTestId('rf-rec-g1-today-play-listen')).toBeNull(); // ▶ only where it may be offered
    });

    it('money a worker may not see: "—", one line saying why, no money doors anywhere', () => {
        const props = renderPage({ farmRole: 'Worker' });
        openAll();
        expect(screen.getByTestId('season-cost')).toHaveTextContent('—');
        expect(screen.getByTestId('season-hidden')).toBeInTheDocument();
        expect(screen.queryByTestId('in-hand-amount')).toBeNull();
        expect(screen.queryByTestId('week-total')).toBeNull();
        expect(screen.queryByTestId('plot-money-grape:g1')).toBeNull();
        expect(screen.queryByTestId('open-finance')).toBeNull();
        expect(document.body.textContent).not.toContain('1,500');
        expect(document.body.textContent).not.toContain('१,५००'); // IT-D2: nor in the card's Devanagari digits
        expect(props.navigate).not.toHaveBeenCalled();
    });

    it('a role the server has not told this phone yet stays closed (never shown money by default)', () => {
        renderPage({ farmRole: null });
        openAll();
        expect(screen.getByTestId('season-hidden')).toBeInTheDocument();
    });
});

describe('ReflectPage — lane OF (founder D-60 = 4A): any past day can be filled', () => {
    it('today: no "त्या दिवसाचं काम सांगा" (today\'s work is told from the home page)', () => {
        renderPage();
        openAll();
        expect(screen.queryByTestId('past-day-tell')).toBeNull();
        expect(screen.queryByTestId('past-day-tell-cal')).toBeNull();
    });

    it('a past day reached through "कामाचं कॅलेंडर": "त्या दिवसाचं काम सांगा · <date>" asks THE ONE mic for THAT day, with no place (crop → plot first)', () => {
        const props = renderPage();
        pickOct21();
        const tell = screen.getByTestId('past-day-tell-cal');
        expect(tell).toHaveTextContent('त्या दिवसाचं काम सांगा');
        expect(screen.getByTestId('past-day-tell-cal-day')).toHaveTextContent('21 ऑक्टो');
        fireEvent.click(tell);
        expect(props.onSpeak).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'addToDay', context: { date: '2026-10-21' } }));
    });

    it('a past day chosen in the calendar shows its label with one way back to today, and offers its "त्या दिवसाचं काम सांगा" in the day section too', () => {
        const props = renderPage();
        openAll();
        pickOct21();
        expect(screen.getByTestId('day-label')).toHaveTextContent('21 ऑक्टो');
        fireEvent.click(screen.getByTestId('past-day-tell'));
        expect(props.onSpeak).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'addToDay', context: { date: '2026-10-21' } }));
        fireEvent.click(screen.getByTestId('day-today'));
        expect(screen.queryByTestId('day-today')).toBeNull();
        expect(screen.getByTestId('day-label')).toHaveTextContent('आज');
    });
});

describe('ReflectPage — lane OF fix 1 (H1): no work can be told for a day after today', () => {
    it('a FUTURE day in "कामाचं कॅलेंडर" can be looked at, but offers no "त्या दिवसाचं काम सांगा"', () => {
        const props = renderPage();
        fireEvent.click(screen.getByTestId('cal-day-2026-10-27')); // two days after today (25 Oct)
        expect(screen.getByTestId('cal-day-2026-10-27')).toHaveAttribute('aria-pressed', 'true');
        expect(screen.queryByTestId('past-day-tell-cal')).toBeNull();
        expect(screen.queryByTestId('past-day-tell')).toBeNull();
        expect(props.onSpeak).not.toHaveBeenCalled();
    });
});

describe('ReflectPage — lane MU-4 fix pass 1 (L5): one language at a time', () => {
    it('in English mode the money section\'s hint is English only', () => {
        lang.value = 'en';
        renderPage();
        const section = screen.getByTestId('reflect-section-cost');
        const hint = within(section).getByText('Totals so far and the spending chart');
        expect(hint.textContent).not.toMatch(/[\u0900-\u097F]/);
    });

    it('in Marathi mode it keeps its words', () => {
        renderPage();
        expect(within(screen.getByTestId('reflect-section-cost')).getByText('आतापर्यंतचा हिशोब आणि खर्चाचा आलेख')).toBeTruthy();
    });
});

// ── lane UI-9a (founder D-172 = B, 2026-11-22): the day in one sentence, above शेताची स्थिती ───────────────────────────────────────────────
describe('the day card on the page', () => {
    /** The founder's pilot farm shape: 14 plots over 4 crops, no crop of 7. */
    const mk = (id: string, name: string, icon: string, color: string, letter: string, n: number) =>
        crop(id, name, icon, color, Array.from({ length: n }, (_, i) => plot(`${id}${i + 1}`, `${name} ${letter}${i + 1}`)));
    const ABK = [mk('g', 'द्राक्ष', 'Grapes', 'bg-green-500', 'G', 6), mk('p', 'डाळिंब', 'Pomegranate', 'bg-red-500', 'P', 4), mk('s', 'ऊस', 'Sugarcane', 'bg-pink-500', 'S', 2), mk('o', 'कांदा', 'Onion', 'bg-amber-500', 'O', 2)];
    const told = ['g1', 'g2', 'g3', 'p1', 'p2', 's1', 'o1'].map(id => log({ id: `t-${id}`, cropId: id[0], plotIds: [id], cropActivities: [{ id: `a-${id}`, title: 'काम' }] }));

    it('R16 P4: शेताची स्थिती has a solid green header (white words, the grid icon, its hint) and the day card sits INSIDE it, above the picker', () => {
        renderPage({ crops: ABK, history: told });
        const section = screen.getByTestId('reflect-section-status');
        const header = screen.getByTestId('reflect-section-status-toggle');
        expect(header.className).toContain('bg-emerald-700');
        expect(header.className).toContain('text-white');
        expect(header).toHaveTextContent('शेताची स्थिती');
        expect(header).toHaveTextContent('कोणत्या पिकाचं, कोणत्या प्लॉटचं पाहायचं ते निवडा');
        const card = within(section).getByTestId('day-count-card');
        const picker = within(section).getByTestId('farm-status');
        expect(card.compareDocumentPosition(picker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('14 plots over 4 crops: the sentence, the bar and the two buttons, inside शेताची स्थिती (R16 P4)', () => {
        renderPage({ crops: ABK, history: told });
        expect(screen.getByTestId('day-count-sentence')).toHaveTextContent('आज १४ पैकी ७ सांगितले');
        expect(screen.getByTestId('farm-quick-todayLeft')).toHaveTextContent('आज बाकी ७');
        expect(screen.getByTestId('farm-quick-toldToday')).toHaveTextContent('आज सांगितलेले ७');
        expect(within(screen.getByTestId('reflect-section-status')).getByTestId('day-count-card')).toBeInTheDocument();
        // the buttons left the picker: the picker holds no quick row of its own
        expect(within(screen.getByTestId('farm-status')).queryByTestId('plot-quick-row')).toBeNull();
    });

    it('a tap on "आज बाकी" narrows every section to the 7 plots not yet told', () => {
        renderPage({ crops: ABK, history: told });
        fireEvent.click(screen.getByTestId('farm-quick-todayLeft'));
        expect(screen.getByTestId('farm-quick-todayLeft').getAttribute('aria-pressed')).toBe('true');
        // the plots not yet told are the chosen ones (a small crop draws chips, each pressed or not), the told ones are not
        for (const id of ['g4', 'g5', 'g6', 'p3', 'p4', 's2', 'o2']) expect(screen.getByTestId(`farm-plot-${id}`).getAttribute('aria-pressed')).toBe('true');
        for (const id of ['g1', 'g2', 'g3', 'p1', 'p2', 's1', 'o1']) expect(screen.getByTestId(`farm-plot-${id}`).getAttribute('aria-pressed')).toBe('false');
        // the sentence did not change as he tapped
        expect(screen.getByTestId('day-count-sentence')).toHaveTextContent('आज १४ पैकी ७ सांगितले');
    });

    it('a small farm (the fixture farm: 3 plots) gets no card at all', () => {
        renderPage();
        expect(screen.queryByTestId('day-count-card')).toBeNull();
    });
});
