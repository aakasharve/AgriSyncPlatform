// @vitest-environment jsdom
/**
 * register G62 (b) - the schedule verdicts on a record's per-plot rows are the SERVER's, about the work lines as it held
 * them. After an edit made on the phone changes the work, a verdict may be about work the record no longer says, so none
 * is shown until the server sends the rows again. What the rows say about the plot and the day stays. Real edit path.
 */
import 'fake-indexeddb/auto';
import { cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { plotEntryOf } from '../../../domain/logs/sharedRecord';
import { G1, G2, PROFILE, mixedNote, save } from '../../../domain/logs/__tests__/openPlaceFixtures';
import type { DailyLogPlotEntry } from '../../../domain/types/plotEntry.types';
import { RowContext } from '../../../features/reflect/shared/SharedRecordParts';
import { useSubscriptionTemplates } from '../../../features/reflect/shared/useSubscriptionTemplates';
import { plotRowContext } from '../../../features/reflect/shared/plotRecordContext';
import { getDatabase, resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { DexieLogsRepository } from '../../../infrastructure/storage/DexieLogsRepository';
import type { DailyLog, LogScope } from '../../../types';
import { updateLog } from '../UpdateLog';

vi.mock('../../../infrastructure/storage/SessionStore', () => ({
    SessionStore: { getCurrentFarmId: () => '0f5e2000-0000-4000-8000-0000000000f1', setCurrentFarmId: vi.fn(), clearCurrentFarmId: vi.fn() },
}));

const TWO: LogScope = { selectedPlotIds: [G1, G2], selectedCropIds: ['crop-g'], mode: 'multi', applyPolicy: 'broadcast' };

const rowOf = (plotId: string, recordDate: string): DailyLogPlotEntry => ({
    plotId, recordDate, cropName: 'Grapes', dayOfSeason: 40, scheduleTemplateId: 'template-then', derivedAtUtc: 'x',
    scheduleChecks: [{ taskId: 't1', outcome: 'Late', scheduleSubscriptionId: 'sub-then', deltaDays: 2, workLine: 'Pruning' }],
});

/** One record over two plots (pruning and water), with the server's row for each, as a pull leaves it. */
async function keptOnPhone(over: Partial<DailyLogPlotEntry> = {}): Promise<DailyLog> {
    const [built] = save(mixedNote({
        cropActivities: [{ id: 'act-prune', title: 'Pruning', workTypes: ['Pruning'] }],
        inputs: [], labour: [],
    }), TWO);
    const log: DailyLog = { ...built, contentVersion: 1, sharedPlotCount: 2, plotEntries: [G1, G2].map(plotId => ({ ...rowOf(plotId, built.date), ...over })) };
    await getDatabase().logs.put({ id: log.id, schemaVersion: 2, log, date: log.date, createdByOperatorId: 'owner', isDeleted: 0 });
    return log;
}

const edit = async (log: DailyLog, updatedData: Partial<DailyLog>): Promise<DailyLog> => {
    const result = await updateLog({ logId: log.id, updatedData, actorId: 'owner', reason: 'चूक' }, DexieLogsRepository.getInstance(), PROFILE);
    expect(result.success).toBe(true);
    return (await getDatabase().logs.get(log.id))!.log;
};

/** The row's words while the edit made on this phone is still waiting to be sent. */
const shownOn = (log: DailyLog, plotId: string) => plotRowContext(plotEntryOf(log, plotId), () => 'template-then', 'mr', log, true);

beforeEach(async () => {
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
});
afterEach(() => cleanup());

describe('G62 - a schedule verdict after an edit made on the phone', () => {
    it('before any edit the verdict is shown beside its work', async () => {
        const log = await keptOnPhone();
        expect(shownOn(log, G1)?.scheduleLine).toBeDefined();
    });

    it.each<[string, (log: DailyLog) => Partial<DailyLog>]>([
        ['the work he says is changed', log => ({ cropActivities: log.cropActivities.map(a => ({ ...a, title: 'Weeding', workTypes: ['Weeding'] })) })],
        ['the work is taken out', () => ({ cropActivities: [] })],
        ['the water is taken out', () => ({ irrigation: [] })],
    ])('is not shown once %s, on any plot; the plot and the day stay', async (_what, change) => {
        const log = await keptOnPhone();

        const saved = await edit(log, change(log));

        for (const plotId of [G1, G2]) {
            expect(plotEntryOf(saved, plotId)).toMatchObject({ cropName: 'Grapes', dayOfSeason: 40 });
            expect(plotEntryOf(saved, plotId)!.scheduleChecks).toBeUndefined();
            expect(shownOn(saved, plotId)?.plotLine).toBeDefined();
            expect(shownOn(saved, plotId)?.scheduleLine).toBeUndefined();
        }
    });

    it('stays when the edit touches nothing a verdict is about', async () => {
        const log = await keptOnPhone();

        const saved = await edit(log, { activityExpenses: [{ id: 'e1', reason: 'चहा', items: [], totalAmount: 60 } as never] });

        expect(plotEntryOf(saved, G1)!.scheduleChecks).toHaveLength(1);
        expect(shownOn(saved, G1)?.scheduleLine).toBeDefined();
        expect(shownOn(saved, G1)?.scheduleNote).toBeUndefined();
    });
});

const NOTE_MR = 'शेड्यूल: बदल सर्व्हरवर पोहोचल्यावर पुन्हा दिसेल.';
const NOTE_EN = 'Schedule: shows again after your change reaches the server.';

describe('G62 - the note where a schedule line is held back after an edit made on the phone', () => {
    it('stands in the line\'s place on every plot that had one, in his language, and is drawn', async () => {
        const log = await keptOnPhone();

        const saved = await edit(log, { irrigation: [] }); // the judged pruning is still said

        for (const plotId of [G1, G2]) {
            expect(shownOn(saved, plotId)?.scheduleNote).toBe(NOTE_MR);
            expect(shownOn(saved, plotId)?.scheduleLine).toBeUndefined();
        }
        expect(plotRowContext(plotEntryOf(saved, G1), () => 'template-then', 'en', saved, true)?.scheduleNote).toBe(NOTE_EN);
        expect(plotRowContext(plotEntryOf(saved, G1), () => 'template-then', 'mr', saved)?.scheduleNote).toBeUndefined(); // nothing waiting
        render(createElement(RowContext, { context: shownOn(saved, G1), testId: 'row' }));
        expect(screen.getByTestId('row').textContent).toContain(NOTE_MR);
    });

    it('stays through a second edit while that work is still said', async () => {
        const log = await keptOnPhone();
        const once = await edit(log, { irrigation: [] });

        const twice = await edit(once, { observations: [{ id: 'obs-1', textRaw: 'पानं पिवळी', noteType: 'observation' } as never] });

        expect(shownOn(twice, G1)?.scheduleNote).toBe(NOTE_MR);
    });

    it.each<[string, (log: DailyLog) => Partial<DailyLog>]>([
        ['the judged work is changed to another', log => ({ cropActivities: log.cropActivities.map(a => ({ ...a, title: 'Weeding', workTypes: ['Weeding'] })) })],
        ['the judged work is taken out', () => ({ cropActivities: [] })],
    ])('is not said when %s: nothing of that line will come back', async (_what, change) => {
        const log = await keptOnPhone();

        const saved = await edit(log, change(log));

        expect(shownOn(saved, G1)?.scheduleNote).toBeUndefined();
        expect(shownOn(saved, G1)?.plotLine).toBeDefined();
    });

    it.each<[string, Partial<DailyLogPlotEntry>]>([
        ['no verdict at all', { scheduleChecks: undefined }],
        ['only "unscheduled"', { scheduleChecks: [{ taskId: 't1', outcome: 'Unscheduled', scheduleSubscriptionId: 'sub-then', workLine: 'Pruning' }] }],
        ['no schedule covering that day', { scheduleTemplateId: undefined }],
    ])('is never said on a row that showed no schedule line: %s', async (_what, over) => {
        const log = await keptOnPhone({ ...over });

        const saved = await edit(log, { irrigation: [] });

        expect(shownOn(saved, G1)?.scheduleLine).toBeUndefined();
        expect(shownOn(saved, G1)?.scheduleNote).toBeUndefined();
    });

    it('the schedule the verdict is of is still looked up while only the note is due', async () => {
        const log = await keptOnPhone();
        const saved = await edit(log, { irrigation: [] });
        await getDatabase().scheduleSubscriptions.put({ id: 'sub-then', templateId: 'template-then' } as never);

        const { result } = renderHook(() => useSubscriptionTemplates([saved]));

        await waitFor(() => expect(result.current('sub-then')).toBe('template-then'));
    });
});
