// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (founder D-205 = 1; audit 29 Nov A6, A7, A8; doctrine P1, P4, P7) - one record over several
 * plots on आढावा: each plot's card says it is ONE record of N plots, shows THAT plot's crop, stage, day and schedule
 * outcome from the server's row and nothing where the row says nothing, and never shows the record's amounts as the
 * plot's own. The card's weather is the record's stamp, of the record's day, said as the farm's weather.
 */
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('../../../core/session/FarmContext', () => ({ useOptionalFarmContext: () => null, useFarmContext: () => ({ currentFarmId: null }) }));
vi.mock('../../../shared/hooks/useUiPref', async () => {
    const { useState } = await import('react');
    return { useUiPref: <T,>(_key: string, fallback: T) => { const [v, set] = useState<T>(fallback); return [v, set, true] as const; } };
});
vi.mock('../../../services/harvestService', () => ({ getHarvestSessions: () => [], getOtherIncomeEntries: () => [] }));
vi.mock('../../attachments', () => ({ AttachmentList: () => null, useAttachmentRetry: () => ({ retryUpload: vi.fn() }) }));
vi.mock('../overview/useLogAttachmentCount', () => ({ useLogAttachmentCount: () => 0 }));
vi.mock('../../../core/telemetry/eventEmitters', () => ({ emitClosureSummaryViewed: vi.fn(), emitNextActionCreated: vi.fn() }));
vi.mock('../../logs/components/FarmWideTodayPanel', () => ({ default: () => null }));
vi.mock('../../finance/components/MoneyLensDrawer', () => ({ MoneyLensDrawer: () => null }));
vi.mock('../overview/useMoneyLedger', () => ({ useMoneyLedger: () => ({ entries: [], gaps: [], complete: true }) }));
vi.mock('../day/useDayListen', () => ({
    useDayListen: () => ({ kindOf: () => 'none', clipOf: () => undefined, playing: () => false, progress: 0, lengthOf: () => null, toggle: () => undefined, stop: () => undefined, farmOf: () => null }),
}));
vi.mock('../../../infrastructure/voice/logOriginalVoice', () => ({ fetchLogOriginalVoice: vi.fn() }));
const lang = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock('../../../i18n/LanguageContext', async (importActual) => ({
    ...(await importActual<typeof import('../../../i18n/LanguageContext')>()),
    useOptionalLanguage: () => (lang.value ? { language: lang.value } : null),
}));

import ReflectPage from '../ReflectPage';
import { buildCalendarDay } from '../overview/calendarModel';
import { selectAll, toViewScope } from '../overview/reflectSelection';
import { getDatabase, resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import type { CropProfile, DailyLog, WeatherStamp } from '../../../types';
import type { DailyLogPlotEntry } from '../../../domain/types/plotEntry.types';
import { TODAY, TODAY_KEY, crop, plot, log } from './reflectFixtures';

const CROPS: CropProfile[] = [
    crop('grape', 'द्राक्ष', 'Grapes', 'bg-purple-500', [plot('g1', 'सोनाका', { startDate: '2026-10-01' }), plot('g2', 'थॉम्पसन', { startDate: '2026-09-01' })]),
    crop('cane', 'ऊस', 'Sugarcane', 'bg-emerald-500', [plot('c1', 'ऊस १', { startDate: '2026-08-01' })]),
];

const stamp = (over: Partial<WeatherStamp> = {}): WeatherStamp => ({
    id: 'w', timestampLocal: '2026-10-25T09:00:00+05:30', timestampProvider: '2026-10-25T03:30:00Z', provider: 'tomorrow.io', tempC: 31,
    humidity: 70, windKph: 6, precipMm: 2, cloudCoverPct: 80, conditionText: 'Rain', iconCode: 'rain', rainProbNext6h: 60, ...over,
});

/** g1: a full row. g2: only what the server knows - a verdict against the schedule followed NOW, none covering the day. c1: no row. */
const ROWS: DailyLogPlotEntry[] = [
    {
        plotId: 'g1', recordDate: TODAY_KEY, cropName: 'द्राक्ष', stageName: 'फुलोरा', dayOfSeason: 40, scheduleTemplateId: 'template-then',
        scheduleChecks: [{ taskId: 't1', outcome: 'Late', scheduleSubscriptionId: 'sub-then', deltaDays: 2, workLine: 'Pruning' }], derivedAtUtc: 'x',
    },
    { plotId: 'g2', recordDate: TODAY_KEY, scheduleChecks: [{ taskId: 't1', outcome: 'OnTime', scheduleSubscriptionId: 'sub-now', workLine: 'Pruning' }], derivedAtUtc: 'x' },
];

const shared = (over: Partial<DailyLog> = {}): DailyLog => ({
    ...log({
        id: 's1', labour: [{ id: 'l', count: 8 }] as never, weatherStamp: stamp(), plotEntries: ROWS, sharedPlotCount: 3,
        meta: { createdAtISO: '2026-10-25T04:00:00.000Z', createdByOperatorId: 'me' },
    }),
    context: {
        selection: [
            { cropId: 'grape', cropName: 'द्राक्ष', selectedPlotIds: ['g1', 'g2'], selectedPlotNames: ['सोनाका', 'थॉम्पसन'] },
            { cropId: 'cane', cropName: 'ऊस', selectedPlotIds: ['c1'], selectedPlotNames: ['ऊस १'] },
        ],
    },
    ...over,
});

const ownWater = log({ id: 'own', plotIds: ['g1'], irrigation: [{ id: 'i', durationHours: 2 }] as never, meta: { createdAtISO: '2026-10-25T05:00:00.000Z' } });

beforeEach(async () => {
    await resetDatabase();
    const db = getDatabase();
    await db.scheduleSubscriptions.clear();
    for (const [id, templateId] of [['sub-then', 'template-then'], ['sub-now', 'template-now']]) {
        await db.scheduleSubscriptions.put({ id, farmId: 'f', plotId: 'g1', cropCycleId: 'c', templateId, referenceDate: null, state: 'Active', adoptedAtUtc: 'x' });
    }
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 25, 10, 0, 0));
    lang.value = undefined;
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const renderPage = (history: DailyLog[], crops: CropProfile[] = CROPS) => render(
    <ReflectPage history={history} crops={crops} tasks={[]} onUpdateTask={vi.fn()} navigate={vi.fn()} onOpenLog={vi.fn()} onSpeak={vi.fn()}
        sessionUserId="me" ownName="प्रकाश" farmRole="PrimaryOwner" operators={[]} />,
);
const card = (ref: string) => screen.getByTestId(`plot-card-${ref}`);
const box = (ref: string) => screen.getByTestId(`plot-shared-${ref}-s1`);
const ONE_RECORD = '३ प्लॉटची एकच नोंद · आकडे सगळ्यांचे मिळून';

describe('a plot card shows a shared record as ONE record of N plots, with that plot\'s own row', () => {
    it('keeps the shared record\'s amounts apart from the plot\'s own work, under the line that says whose they are', () => {
        renderPage([shared(), ownWater]);
        for (const ref of ['grape:g1', 'grape:g2', 'cane:c1']) {
            expect(within(box(ref)).getByTestId(`plot-shared-line-${ref}-s1`)).toHaveTextContent(ONE_RECORD);
            expect(box(ref)).toHaveTextContent('८ जण');
            expect(screen.getByTestId(`plot-chips-${ref}`)).not.toHaveTextContent('८ जण');
        }
        expect(screen.getByTestId('plot-chips-grape:g1')).toHaveTextContent('२ तास');
        expect(box('grape:g1')).not.toHaveTextContent('२ तास');
        expect(card('grape:g1')).not.toHaveTextContent(/२\.६|२\.७|३ जण/); // never a part of eight people for one plot
    });

    it('shows the plot\'s crop, stage, day and schedule outcome from its row, and the day in the title is the row\'s', async () => {
        renderPage([shared()]);
        const context = screen.getByTestId('plot-shared-context-grape:g1-s1');
        await waitFor(() => expect(context).toHaveTextContent('शेड्यूल: छाटणी २ दिवस उशिरा'));
        expect(context).toHaveTextContent('या प्लॉटवर: द्राक्ष · फुलोरा · दिवस ४१');
        expect(card('grape:g1').querySelector('[data-part="title-bar"]')).toHaveTextContent('दिवस ४१');
        expect(card('grape:g1').querySelector('[data-part="title-bar"]')).not.toHaveTextContent('दिवस २५');
    });

    it('leaves blank what the row does not say: no day, no stage, and never the schedule followed now as that day\'s', async () => {
        renderPage([shared()]);
        await waitFor(() => expect(screen.getByTestId('plot-shared-context-grape:g1-s1')).toHaveTextContent('शेड्यूल'));
        expect(screen.queryByTestId('plot-shared-context-grape:g2-s1')).toBeNull();
        expect(box('grape:g2')).not.toHaveTextContent(/शेड्यूल|वेळेवर|दिवस/);
        expect(card('grape:g2').querySelector('[data-part="title-bar"]')).not.toHaveTextContent('दिवस'); // not the plot's day of today's season
        expect(screen.queryByTestId('plot-shared-context-cane:c1-s1')).toBeNull();
    });

    it('a server that sends no rows: the record still says it is one of N plots, and nothing else is added or changed', () => {
        renderPage([shared({ plotEntries: undefined })]);
        expect(box('grape:g1')).toHaveTextContent(ONE_RECORD);
        expect(screen.queryByTestId('plot-shared-context-grape:g1-s1')).toBeNull();
        expect(card('grape:g1').querySelector('[data-part="title-bar"]')).toHaveTextContent('दिवस २५');
    });

    it('a record of one plot has no such line', () => {
        renderPage([ownWater]);
        expect(screen.queryByTestId(/^plot-shared-/)).toBeNull();
    });

    it('in English', async () => {
        lang.value = 'en';
        renderPage([shared()]);
        expect(box('grape:g1')).toHaveTextContent('One record for 3 plots · amounts are for all of them together');
        await waitFor(() => expect(screen.getByTestId('plot-shared-context-grape:g1-s1')).toHaveTextContent('Schedule: Pruning 2 days late'));
        expect(screen.getByTestId('plot-shared-context-grape:g1-s1')).toHaveTextContent('This plot: Grapes');
        expect(card('grape:g1')).toHaveTextContent('Farm weather: 31.0°C · Rain');
    });
});

describe('the plot\'s day view and the day\'s work screen say the same', () => {
    it('the opened day carries the line, the row\'s context, and marks the shared record\'s values and time', async () => {
        renderPage([shared(), ownWater]);
        fireEvent.click(card('grape:g1'));
        expect(screen.getByTestId('rf-day-shared-s1')).toHaveTextContent(ONE_RECORD);
        await waitFor(() => expect(screen.getByTestId('rf-day-shared-s1')).toHaveTextContent('शेड्यूल: छाटणी २ दिवस उशिरा'));
        expect(screen.getByTestId('rf-day-date')).toHaveTextContent('दिवस ४१');
        expect(screen.getByTestId('vr-day-labour')).toHaveTextContent('३ प्लॉट एकत्र');
        expect(screen.getByTestId('vr-day-irrigation')).not.toHaveTextContent('एकत्र');
        expect(screen.getByTestId('rf-time-s1')).toHaveTextContent('३ प्लॉट एकत्र');
        expect(screen.getByTestId('rf-time-own')).not.toHaveTextContent('एकत्र');
    });

    it('a day view whose row names no day shows none', () => {
        renderPage([shared()]);
        fireEvent.click(card('grape:g2'));
        expect(screen.getByTestId('rf-day-date')).not.toHaveTextContent('दिवस');
    });
});

describe('the card\'s weather (G8, A8)', () => {
    it('is the record\'s stamp, said as the farm\'s weather, in Marathi', () => {
        renderPage([shared()]);
        expect(card('grape:g1')).toHaveTextContent('शेताचं हवामान: ३१.०°C · पाऊस');
        expect(card('cane:c1')).toHaveTextContent('शेताचं हवामान');
        expect(card('grape:g1')).not.toHaveTextContent('Rain');
    });

    it('is not drawn from a reading of another day, a made-up one, or one recorded against another plot', () => {
        renderPage([shared({ weatherStamp: stamp({ timestampProvider: '2026-10-27T03:30:00Z' }) })]);
        expect(card('grape:g1')).not.toHaveTextContent('हवामान');
        cleanup();
        renderPage([shared({ weatherStamp: stamp({ provider: 'mock' }) })]);
        expect(card('grape:g1')).not.toHaveTextContent('हवामान');
        cleanup();
        renderPage([shared({ weatherStamp: stamp({ plotId: 'g2' }) })]);
        expect(card('grape:g1')).not.toHaveTextContent('हवामान');
        expect(card('grape:g2')).toHaveTextContent('हवामान');
    });
});

describe('the calendar chip', () => {
    const chipsOf = (record: DailyLog) => buildCalendarDay({ date: TODAY, history: [record], crops: CROPS, scope: toViewScope(CROPS, selectAll(CROPS)), dueTasks: [], today: TODAY }).chips;

    it('counts the record\'s plots, the server\'s count where this person was sent fewer', () => {
        expect(chipsOf(shared())[0].plotCount).toBe(3);
        const narrowed = shared({ context: { selection: [{ cropId: 'grape', cropName: 'द्राक्ष', selectedPlotIds: ['g1'], selectedPlotNames: ['सोनाका'] }] } });
        expect(chipsOf(narrowed)[0].plotCount).toBe(3);
        expect(chipsOf(ownWater)[0].plotCount).toBe(1);
    });

    // The chip is an approved drawing (D-175): it says how many plots in its own words, in either language, and no other.
    it('says how many plots in the approved chip\'s own words, with nothing added', () => {
        renderPage([shared()]); // the calendar is open from the start (founder 2026-11-19)
        expect(screen.getByTestId('cal-chip-s1')).toHaveTextContent('३ प्लॉट');
        expect(screen.getByTestId('cal-chip-s1')).not.toHaveTextContent('एकत्र');
        cleanup();
        lang.value = 'en';
        renderPage([shared()]);
        expect(screen.getByTestId('cal-chip-s1')).toHaveTextContent('3 plots');
        expect(screen.getByTestId('cal-chip-s1')).not.toHaveTextContent('together');
    });
});

describe('the to-do list (G11)', () => {
    it('places an item said inside the shared record on its plots, not on the whole farm', () => {
        renderPage([shared({ plannedTasks: [{ id: 'p1', title: 'पाणी द्यायचं', plotId: 'FARM_GLOBAL', priority: 'normal', status: 'pending', sourceType: 'ai_extracted', createdAt: '2026-10-25T04:00:00.000Z' }] })]);
        fireEvent.click(screen.getByTestId('todo-card-button')); // R16 P4: the list opens from the amber card
        const list = screen.getByTestId('rf-todo');
        expect(list).toHaveTextContent('पाणी द्यायचं');
        expect(list).toHaveTextContent('सोनाका, थॉम्पसन, ऊस १');
        expect(list).not.toHaveTextContent('पूर्ण शेत');
    });
});

describe('a crop with many plots (small cards)', () => {
    it('marks the plot whose day holds a shared record', () => {
        const many = [crop('grape', 'द्राक्ष', 'Grapes', 'bg-purple-500', ['g1', 'g2', 'g3', 'g4'].map((id, i) => plot(id, `बाग ${i + 1}`)))];
        renderPage([log({ id: 's2', plotIds: ['g1', 'g2'], labour: [{ id: 'l', count: 8 }] as never })], many);
        expect(card('grape:g1')).toHaveTextContent('२ प्लॉट एकत्र');
        expect(card('grape:g3')).not.toHaveTextContent('एकत्र');
    });
});
