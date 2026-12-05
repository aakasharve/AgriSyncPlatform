// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (G49 review 5 Dec; doctrine P1, P4, P10) - the schedule editor's day box on the real page over a
 * real (fake-indexeddb) phone database:
 *   (a) it shows only the day the server will count from - never an older date stored in the phone's crop list - and shows
 *       none where the phone cannot know it; the crop list is never given a different day;
 *   (b) a day he typed while the choice could not be sent is sent as typed when the choice is later sent.
 * A pre-filled day he did not touch is never sent as his.
 */
import { autoOpenFolds } from '../../features/scheduler/schedulePage/__tests__/foldTestKit';
import 'fake-indexeddb/auto';
import React, { useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../features/scheduler/schedulePage/usePlotClips', () => ({ usePlotClips: () => new Map() }));
vi.mock('../../features/finance/components/MoneyLensDrawer', () => ({ MoneyLensDrawer: () => null }));
vi.mock('../../features/finance/financeSelectors', () => ({ financeSelectors: { getTotalCost: () => 0 } }));
vi.mock('../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn(async () => undefined) } }));

import SchedulerPage from '../SchedulerPage';
import { setScheduleTemplatesFromReferenceData } from '../../infrastructure/reference/TemplateCatalog';
import { getDatabase, resetDatabase } from '../../infrastructure/storage/DexieDatabase';
import type { CropProfile } from '../../types';
import { SPRAY_TEMPLATE, SPRAY_TEMPLATE_ID, SERVER_TEMPLATE, TEMPLATE_ID, crop, plot } from '../../features/scheduler/schedulePage/__tests__/scheduleFixtures';
import { SyncMutationName } from '../../infrastructure/sync/SyncMutationCatalog';

const FARM = '11111111-1111-4111-8111-111111111111';
const PLOT = 'aaaaaaaa-0000-4000-8000-000000000001';
const CYCLE = 'cccccccc-0000-4000-8000-000000000001';
const SUB = 'dddddddd-0000-4000-8000-000000000001';
/** The current season's start (the server counts from it when no day is named). Today is 2026-10-26. */
const SEASON = '2026-10-20';
/** An older day left in the phone's crop list. */
const OLD = '2026-09-01';
const TYPED = '2026-10-18';
const WAIT = { timeout: 10000 };

const crops = (): CropProfile[] => [crop([plot({ id: PLOT, startDate: SEASON, schedule: { ...plot().schedule, plotId: PLOT, referenceDate: OLD } })])];

async function seedSeason() {
    const db = getDatabase();
    await db.plots.put({ id: PLOT, farmId: FARM, payload: { id: PLOT, farmId: FARM, name: 'A' }, updatedAt: '2026-10-01T00:00:00Z' });
    await db.cropCycles.put({
        id: CYCLE, farmId: FARM, plotId: PLOT, updatedAt: '2026-10-01T00:00:00Z',
        payload: { id: CYCLE, farmId: FARM, plotId: PLOT, cropName: 'Grapes', stage: 'x', startDate: SEASON },
    });
}

const queued = async () => (await getDatabase().mutationQueue.toArray())
    .filter(r => r.mutationType === SyncMutationName.AdoptSchedule || r.mutationType === SyncMutationName.MigrateSchedule)
    .map(r => ({ type: r.mutationType, payload: r.payload as Record<string, unknown> }));
const rows = () => getDatabase().scheduleSubscriptions.toArray();

let kept: CropProfile[] = [];
function mount(initial: CropProfile[] = crops()) {
    kept = initial;
    const Harness = () => {
        const [list, setList] = useState(initial);
        return <SchedulerPage crops={list} logs={[]} tasks={[]} onUpdateCrops={next => { kept = next; setList(next); }} onBack={() => undefined} onCloseDay={() => undefined} />;
    };
    render(<Harness />);
    autoOpenFolds();
}
const keptDay = () => (kept[0].plots[0].schedule as { referenceDate: string }).referenceDate;
const box = () => screen.getByTestId('editor-date') as HTMLInputElement;
const openEditor = async () => { fireEvent.click(await screen.findByTestId('open-editor')); };
const shows = (value: string) => waitFor(() => expect(box().value).toBe(value), WAIT);
const backHome = () => waitFor(() => expect(screen.getByTestId('schedule-page')).toHaveAttribute('data-view', 'HOME'), WAIT);
const pickSpray = () => fireEvent.click(screen.getByTestId(`editor-schedule-${SPRAY_TEMPLATE_ID}`));
const save = () => fireEvent.click(screen.getByTestId('editor-save'));

beforeAll(() => setScheduleTemplatesFromReferenceData([SERVER_TEMPLATE, SPRAY_TEMPLATE]));
beforeEach(async () => {
    await resetDatabase();
    const db = getDatabase();
    await Promise.all([db.mutationQueue.clear(), db.scheduleSubscriptions.clear(), db.plots.clear(), db.cropCycles.clear(), db.appMeta.clear()]);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-26T06:00:00Z'));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('(a) the box shows only the day the server will count from', () => {
    it('nothing followed this season: the season\'s start, not the older day in the crop list; saved untouched, no day is sent', async () => {
        await seedSeason();
        mount();
        await openEditor();
        await shows(SEASON);
        expect(screen.getByTestId('editor-today-day')).toHaveTextContent('म्हणजे आज दिवस ७');
        pickSpray();
        save();

        await waitFor(async () => expect(await queued()).toHaveLength(1), WAIT);
        expect((await queued())[0].payload).not.toHaveProperty('referenceDate');
        expect(keptDay()).toBe(SEASON);
    });

    it('a followed schedule: its own day; where the server holds none, the season\'s start', async () => {
        await seedSeason();
        await getDatabase().scheduleSubscriptions.put({ id: SUB, farmId: FARM, plotId: PLOT, cropCycleId: CYCLE, templateId: TEMPLATE_ID, referenceDate: '2026-10-17', state: 'Active', adoptedAtUtc: '2026-10-17T00:00:00Z' });
        mount();
        await openEditor();
        await shows('2026-10-17');
        cleanup();

        await getDatabase().scheduleSubscriptions.update(SUB, { referenceDate: null });
        mount();
        await openEditor();
        await shows(SEASON);
    });

    it('the phone holds no season for the plot: no day is shown; he can still save; no day is sent, and the crop list is given none', async () => {
        mount();
        await openEditor();
        await new Promise(resolve => setTimeout(resolve, 200));
        expect(box().value).toBe('');
        expect(screen.queryByTestId('editor-today-day')).toBeNull();
        pickSpray();
        expect(screen.getByTestId('editor-save')).toBeEnabled();
        save();

        await backHome();
        await waitFor(async () => expect(await rows()).toHaveLength(1), WAIT);
        expect((await rows())[0]).toMatchObject({ templateId: SPRAY_TEMPLATE_ID, referenceDate: null, cropCycleId: '' });
        expect(await queued()).toHaveLength(0);
        expect(keptDay()).toBe(OLD); // left as it was: no shown day to write
        expect(kept[0].plots[0].schedule.templateId).toBe(SPRAY_TEMPLATE_ID);
    });

    it('a day he cleared is not a day: the button waits', async () => {
        await seedSeason();
        mount();
        await openEditor();
        await shows(SEASON);
        fireEvent.change(box(), { target: { value: '' } });
        expect(screen.getByTestId('editor-save')).toBeDisabled();
    });
});

describe('(b) a day he typed that could not be sent then is sent as typed later', () => {
    async function typeWithNoSeason() {
        mount();
        await openEditor();
        pickSpray();
        fireEvent.change(box(), { target: { value: TYPED } });
        save();
        await waitFor(async () => expect(await rows()).toHaveLength(1), WAIT);
        expect(await queued()).toHaveLength(0);
        cleanup();
    }

    it('saved again in the editor without touching the box: the box shows his day and it goes up', async () => {
        await typeWithNoSeason();
        const [held] = await rows();
        await seedSeason();
        mount();
        await openEditor();
        await shows(TYPED);
        save(); // the same schedule, the box untouched

        await waitFor(async () => expect(await queued()).toHaveLength(1), WAIT);
        const [sent] = await queued();
        expect(sent.type).toBe(SyncMutationName.AdoptSchedule);
        expect(sent.payload).toMatchObject({ plotId: PLOT, cropCycleId: CYCLE, scheduleTemplateId: SPRAY_TEMPLATE_ID, referenceDate: TYPED, subscriptionId: held.id });
        await waitFor(async () => expect((await rows()).map(r => [r.cropCycleId, r.referenceDate])).toEqual([[CYCLE, TYPED]]), WAIT);
    });

    it('another schedule taken from the library, which has no day box: his day goes up with that one', async () => {
        await typeWithNoSeason();
        await seedSeason();
        mount();
        fireEvent.click(await screen.findByTestId('open-library'));
        fireEvent.click(screen.getByTestId(`library-pick-${TEMPLATE_ID}`));
        fireEvent.click(screen.getByTestId('library-confirm'));

        await waitFor(async () => expect(await queued()).toHaveLength(1), WAIT);
        expect((await queued())[0].payload).toMatchObject({ scheduleTemplateId: TEMPLATE_ID, referenceDate: TYPED });
    });

    it('a day he never typed is still not sent on the later send', async () => {
        mount();
        await openEditor();
        pickSpray();
        save();
        await waitFor(async () => expect(await rows()).toHaveLength(1), WAIT);
        cleanup();
        await seedSeason();
        mount();
        await openEditor();
        await shows(SEASON);
        save();

        await waitFor(async () => expect(await queued()).toHaveLength(1), WAIT);
        expect((await queued())[0].payload).not.toHaveProperty('referenceDate');
    });
});
