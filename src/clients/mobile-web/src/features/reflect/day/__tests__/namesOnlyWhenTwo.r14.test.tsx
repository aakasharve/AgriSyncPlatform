// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: R14 B4 (founder round 1, card 9 = B) - a speaker's name stands on the day's lines ONLY when two or more people recorded
 * that day (`namesWorthShowing`, form entries included). A day he alone recorded shows no name on any line: आढावा's plot day (its
 * parts and the recording opened under a time), the day's work screen, the notes; the saved screen's "आजची बोलणी" and the result
 * screen's earlier recordings take the same decision from their parent. The whole आढावा page is rendered on real-shaped records;
 * only the infrastructure edges are mocked, as in ReflectPage.render.test.tsx.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

vi.mock('../../../../core/session/FarmContext', () => ({ useFarmContext: () => ({ currentFarmId: null }) }));
const prefs = vi.hoisted(() => new Map<string, unknown>());
vi.mock('../../../../shared/hooks/useUiPref', async () => {
    const { useState } = await import('react');
    return {
        useUiPref: <T,>(key: string, fallback: T) => {
            const [value, setValue] = useState<T>(prefs.has(key) ? prefs.get(key) as T : fallback);
            const update = (next: T) => { prefs.set(key, next); setValue(next); };
            return [value, update, true] as const;
        },
    };
});
vi.mock('../../../../services/harvestService', () => ({ getHarvestSessions: () => [], getOtherIncomeEntries: () => [] }));
vi.mock('../../../attachments', () => ({ AttachmentList: () => null, useAttachmentRetry: () => ({ retryUpload: vi.fn() }) }));
vi.mock('../../overview/useLogAttachmentCount', () => ({ useLogAttachmentCount: () => 0 }));
vi.mock('../../../../core/telemetry/eventEmitters', () => ({ emitClosureSummaryViewed: vi.fn() }));
vi.mock('../../../logs/components/FarmWideTodayPanel', () => ({ default: () => null }));
vi.mock('../../../finance/components/MoneyLensDrawer', () => ({ MoneyLensDrawer: () => null }));
vi.mock('../../overview/useMoneyLedger', () => ({ useMoneyLedger: () => ({ entries: [], gaps: [], complete: true }) }));
vi.mock('../useDayListen', () => ({
    useDayListen: () => ({ kindOf: () => 'none', clipOf: () => undefined, playing: () => false, progress: 0, lengthOf: () => null, toggle: () => undefined, stop: () => undefined, farmOf: () => null }),
}));
vi.mock('../../../../infrastructure/voice/logOriginalVoice', () => ({ fetchLogOriginalVoice: vi.fn() }));
vi.mock('../../../../infrastructure/sync/PayloadValidator', () => ({ validatePayload: () => ({ ok: true }) }));
vi.mock('../../../../i18n/LanguageContext', async (importActual) => ({
    ...(await importActual<typeof import('../../../../i18n/LanguageContext')>()),
    useOptionalLanguage: () => null,
}));

import type { DailyLog } from '../../../../types';
import ReflectPage from '../../ReflectPage';
import { EarlierRecording } from '../../../logs/components/voiceResult/DayParts';
import { buildDayView, dayWhos, namesWorthShowing, type WhoDeps } from '../../../logs/components/voiceResult/resultModel';
import TalkList from '../../../logs/components/voiceFlowV2/TalkList';
import SavedEarlier from '../../../logs/components/voiceFlowV2/SavedEarlier';
import { CROPS, TODAY_KEY, log } from '../../__tests__/reflectFixtures';

const ME = 'me';
const SUNIL = 'op-sunil';
const said = (id: string, hhmm: string, by: string, extra: Partial<DailyLog> = {}): DailyLog => log({
    id, plotIds: ['g1'], cropActivities: [{ id: `a-${id}`, title: 'छाटणी' }],
    meta: { createdAtISO: `${TODAY_KEY}T${hhmm}:00.000Z`, createdByOperatorId: by }, ...extra,
});
/** His recording with a note in it (the notes section reads it). */
const mine = () => said('g1-me', '03:40', ME, {
    observations: [{ id: 'o1', plotId: 'g1', dateKey: TODAY_KEY, timestamp: `${TODAY_KEY}T03:40:00.000Z`, textRaw: 'कीड दिसली', noteType: 'issue', severity: 'normal', source: 'voice' }],
} as Partial<DailyLog>);
const sunils = () => said('g1-sunil', '05:00', SUNIL);

const deps: WhoDeps = { youIds: new Set([ME]), nameOf: id => (id === SUNIL ? 'सुनील' : undefined), ownName: 'प्रकाश', unknownLabel: 'माहीत नाही' };

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 25, 10, 0, 0));
    prefs.clear();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const renderPage = (history: DailyLog[]) => render(
    <ReflectPage history={history} crops={CROPS} tasks={[]} onUpdateTask={vi.fn()} onAddTask={vi.fn()} navigate={vi.fn()} onOpenLog={vi.fn()} onSpeak={vi.fn()}
        sessionUserId={ME} ownName="प्रकाश" farmRole="PrimaryOwner" operators={[{ id: SUNIL, name: 'सुनील' }] as React.ComponentProps<typeof ReflectPage>['operators']} />,
);
/** Every speaker chip inside one part of the screen. */
const chipsIn = (el: HTMLElement) => Array.from(el.querySelectorAll('[data-you]')).map(c => c.textContent);

describe('namesWorthShowing', () => {
    it('nobody, or one person however many times he recorded: no names', () => {
        expect(namesWorthShowing([])).toBe(false);
        expect(namesWorthShowing([{ name: 'प्रकाश', you: true }, { name: 'प्रकाश', you: true }, { name: 'प्रकाश', you: true }])).toBe(false);
    });

    it('two people: names; a form entry counts, and the same written name on and off this phone is two people', () => {
        expect(namesWorthShowing([{ name: 'प्रकाश', you: true }, { name: 'सुनील', you: false }])).toBe(true);
        expect(namesWorthShowing([{ name: 'रमेश', you: true }, { name: 'रमेश', you: false }])).toBe(true);
        // the result screen's day: he spoke, Sunil filled in the form - two people recorded that day
        const form = said('g1-form', '05:00', SUNIL, { meta: { createdAtISO: `${TODAY_KEY}T05:00:00.000Z`, createdByOperatorId: SUNIL, provenance: { source: 'manual' } } } as Partial<DailyLog>);
        const day = buildDayView([mine()], [form], deps);
        expect(day.speakers).toHaveLength(1); // "who told Sathi" leaves the form entry out ...
        expect(namesWorthShowing(dayWhos(day))).toBe(true); // ... the names do not
    });
});

describe('R14 B4: names only when two or more people recorded that day', () => {
    it('one speaker all day: no name on any line', () => {
        renderPage([mine(), said('g1-me-2', '06:00', ME)]);
        // the plot's day: its parts, then a recording opened under its time
        fireEvent.click(screen.getByTestId('plot-card-grape:g1'));
        const day = screen.getByTestId('rf-day');
        expect(within(day).getAllByTestId(/^vr-day-entry-/).length).toBeGreaterThan(1);
        fireEvent.click(screen.getByTestId('rf-time-g1-me'));
        expect(screen.getByTestId('rf-rec-g1-me-state')).toBeInTheDocument();
        expect(screen.queryByTestId('rf-rec-g1-me-who')).toBeNull();
        expect(chipsIn(day)).toEqual([]);
        expect(day).not.toHaveTextContent('प्रकाश');
        fireEvent.click(screen.getByTestId('rf-day-back'));
        // the day's work screen (R14 B10: one card per voice note, opened under its card)
        fireEvent.click(screen.getByTestId('activity-feed-button'));
        fireEvent.click(screen.getByTestId('rf-note-g1-me-open'));
        expect(within(screen.getByTestId('rf-note-g1-me')).getByTestId('rf-feed-rec-g1-me-state')).toBeInTheDocument();
        expect(screen.queryByTestId('rf-note-g1-me-who')).toBeNull();
        expect(chipsIn(screen.getByTestId('rf-feed'))).toEqual([]);
        fireEvent.click(screen.getByTestId('rf-feed-back'));
        // the notes
        fireEvent.click(screen.getByTestId('reflect-section-notes-toggle'));
        expect(screen.getByTestId('note-o1-state')).toBeInTheDocument();
        expect(screen.queryByTestId('note-o1-who')).toBeNull();
        expect(screen.getByTestId('note-o1')).not.toHaveTextContent('प्रकाश');
    });

    it('two speakers: each line shows its name', () => {
        renderPage([mine(), sunils()]);
        fireEvent.click(screen.getByTestId('plot-card-grape:g1'));
        const day = screen.getByTestId('rf-day');
        expect(chipsIn(within(day).getByTestId('rf-day-parts'))).toEqual(expect.arrayContaining(['प्रकाश', 'सुनील']));
        fireEvent.click(screen.getByTestId('rf-time-g1-me'));
        expect(screen.getByTestId('rf-rec-g1-me-who')).toHaveTextContent('प्रकाश');
        fireEvent.click(screen.getByTestId('rf-time-g1-sunil'));
        expect(screen.getByTestId('rf-rec-g1-sunil-who')).toHaveTextContent('सुनील');
        fireEvent.click(screen.getByTestId('rf-day-back'));
        fireEvent.click(screen.getByTestId('activity-feed-button'));
        expect(screen.getByTestId('rf-note-g1-me-who')).toHaveTextContent('प्रकाश');
        fireEvent.click(screen.getByTestId('rf-note-g1-sunil-open'));
        expect(within(screen.getByTestId('rf-note-g1-sunil')).getByTestId('rf-feed-rec-g1-sunil-who')).toHaveTextContent('सुनील');
        fireEvent.click(screen.getByTestId('rf-feed-back'));
        fireEvent.click(screen.getByTestId('reflect-section-notes-toggle'));
        expect(screen.getByTestId('note-o1-who')).toHaveTextContent('प्रकाश');
    });

    it('a day two people recorded counts on every plot of it: one plot told by one of them still names him', () => {
        // Sunil recorded on the whole farm, he on सोनाका: two people recorded that day
        const farmWide = log({ id: 'farm-sunil', cropId: 'FARM_GLOBAL', plotIds: [], labour: [{ id: 'l', type: 'HIRED', count: 3 }],
            meta: { createdAtISO: `${TODAY_KEY}T04:00:00.000Z`, createdByOperatorId: SUNIL } });
        renderPage([mine(), farmWide]);
        fireEvent.click(screen.getByTestId('plot-card-grape:g1'));
        fireEvent.click(screen.getByTestId('rf-time-g1-me'));
        expect(screen.getByTestId('rf-rec-g1-me-who')).toHaveTextContent('प्रकाश');
    });

    it('the saved screen\'s "आजची बोलणी" and the result screen\'s earlier recordings draw a name only when told to', () => {
        const day = buildDayView([mine()], [said('g1-me-2', '02:00', ME)], deps);
        const rows = [...day.current, ...day.earlier].map((rec, i) => ({ rec, now: i === 0, parts: [], blocker: false, lengthSec: null }));
        expect(namesWorthShowing(dayWhos(day))).toBe(false);
        const off = render(<TalkList rows={rows} title="आजची बोलणी" onOpen={vi.fn()} showWho={false} />);
        expect(screen.queryAllByTestId(/^vr2-talk-who-/)).toHaveLength(0);
        expect(screen.queryAllByTestId(/^vr2-talk-initial-/)).toHaveLength(0);
        expect(screen.getByTestId('vr2-talks')).not.toHaveTextContent('प्रकाश');
        off.unmount();
        render(<TalkList rows={rows} title="आजची बोलणी" onOpen={vi.fn()} showWho />);
        expect(screen.getAllByTestId(/^vr2-talk-who-/).map(e => e.textContent)).toEqual(['प्रकाश', 'प्रकाश']);
        expect(screen.getAllByTestId(/^vr2-talk-initial-/).map(e => e.textContent)).toEqual(['प्र', 'प्र']);
        cleanup();

        const earlier = day.earlier[0];
        const quiet = render(<EarlierRecording rec={earlier} playing={false} progress={0} lengthSec={null} onToggle={vi.fn()} showWho={false} />);
        expect(screen.queryByTestId(`vr-earlier-who-${earlier.id}`)).toBeNull();
        expect(screen.getByTestId(`vr-earlier-state-${earlier.id}`)).toBeInTheDocument();
        quiet.unmount();
        render(<EarlierRecording rec={earlier} playing={false} progress={0} lengthSec={null} onToggle={vi.fn()} showWho />);
        expect(screen.getByTestId(`vr-earlier-who-${earlier.id}`)).toHaveTextContent('प्रकाश');
        cleanup();

        // the saved screen's earlier fold (the plan names it too)
        const fold = (showWho: boolean) => render(
            <SavedEarlier earlier={day.earlier} onDay={null} clips={new Map()} playingId={null} lengthOf={() => null} onTogglePlay={vi.fn()} showWho={showWho} />,
        );
        const shut = fold(false);
        expect(screen.getByTestId(`vr-earlier-state-${earlier.id}`)).toBeInTheDocument();
        expect(screen.queryByTestId(`vr-earlier-who-${earlier.id}`)).toBeNull();
        shut.unmount();
        fold(true);
        expect(screen.getByTestId(`vr-earlier-who-${earlier.id}`)).toHaveTextContent('प्रकाश');
    });
});
