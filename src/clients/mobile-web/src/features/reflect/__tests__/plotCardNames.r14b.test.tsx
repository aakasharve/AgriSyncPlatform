// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: R14 B4b (merge-gate ruling "A3 and B4 review"; founder Decision 9 = B) - the plot card's "सांगितलं:" names follow the one rule
 * of the page: only when two or more people recorded that day (form entries too). On a day he alone recorded, no card names him; on
 * a day two people recorded, every card names who told it - the same decision the plot day, the day's work screen and the notes take.
 * The whole आढावा page on real-shaped records; only the infrastructure edges are mocked, as in ReflectPage.render.test.tsx.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('../../../core/session/FarmContext', () => ({ useOptionalFarmContext: () => null, useFarmContext: () => ({ currentFarmId: null }) }));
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
vi.mock('../../finance/components/MoneyLensDrawer', () => ({ MoneyLensDrawer: () => null }));
vi.mock('../overview/useMoneyLedger', () => ({ useMoneyLedger: () => ({ entries: [], gaps: [], complete: true }) }));
vi.mock('../day/useDayListen', () => ({
    useDayListen: () => ({ kindOf: () => 'none', clipOf: () => undefined, playing: () => false, progress: 0, lengthOf: () => null, toggle: () => undefined, stop: () => undefined, farmOf: () => null }),
}));
vi.mock('../../../infrastructure/voice/logOriginalVoice', () => ({ fetchLogOriginalVoice: vi.fn() }));
vi.mock('../../../infrastructure/sync/PayloadValidator', () => ({ validatePayload: () => ({ ok: true }) }));
vi.mock('../../../i18n/LanguageContext', async (importActual) => ({
    ...(await importActual<typeof import('../../../i18n/LanguageContext')>()),
    useOptionalLanguage: () => null,
}));

import type { DailyLog } from '../../../types';
import ReflectPage from '../ReflectPage';
import { CROPS, TODAY_KEY, log } from './reflectFixtures';

const ME = 'me';
const SUNIL = 'op-sunil';
const said = (id: string, hhmm: string, by: string, extra: Partial<DailyLog> = {}): DailyLog => log({
    id, plotIds: ['g1'], cropActivities: [{ id: `a-${id}`, title: 'छाटणी' }],
    meta: { createdAtISO: `${TODAY_KEY}T${hhmm}:00.000Z`, createdByOperatorId: by }, ...extra,
});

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
const namesOn = (key: string) => Array.from(screen.getByTestId(`plot-who-${key}`).querySelectorAll('[data-testid^="plot-who-name-"]')).map(e => e.textContent);

describe('R14 B4b: the plot card\'s "सांगितलं:" names follow the one rule', () => {
    it('one person recorded all day (twice): no card names him', () => {
        renderPage([said('g1-a', '03:00', ME), said('g1-b', '06:00', ME)]);
        expect(screen.getByTestId('plot-card-grape:g1')).toBeInTheDocument();
        expect(screen.queryByTestId('plot-who-grape:g1')).toBeNull();
        expect(screen.getByTestId('plot-card-grape:g1')).not.toHaveTextContent('प्रकाश');
    });

    it('two people recorded that day: the card names who told it - even a plot only one of them told', () => {
        const farmWide = log({ id: 'farm-sunil', cropId: 'FARM_GLOBAL', plotIds: [], labour: [{ id: 'l', type: 'HIRED', count: 3 }],
            meta: { createdAtISO: `${TODAY_KEY}T04:00:00.000Z`, createdByOperatorId: SUNIL } });
        renderPage([said('g1-a', '03:00', ME), farmWide]);
        expect(namesOn('grape:g1')).toEqual(['प्रकाश']);
    });

    it('a form entry is a person too: he spoke, Sunil filled in the form on the same plot - both named', () => {
        const form = said('g1-form', '05:00', SUNIL, { meta: { createdAtISO: `${TODAY_KEY}T05:00:00.000Z`, createdByOperatorId: SUNIL, provenance: { source: 'manual' } } } as Partial<DailyLog>);
        renderPage([said('g1-a', '03:00', ME), form]);
        expect(namesOn('grape:g1')).toEqual(expect.arrayContaining(['प्रकाश', 'सुनील']));
    });
});
