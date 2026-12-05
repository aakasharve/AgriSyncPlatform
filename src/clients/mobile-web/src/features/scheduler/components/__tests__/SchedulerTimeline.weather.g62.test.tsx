// @vitest-environment jsdom
/**
 * register G62 (a) - the day grid's weather is the farm weather a record of THAT day carries (its own stamp, observed on
 * its day). Never the phone's reading of "now" (`weatherSnapshot`), never a made-up one, never one recorded against
 * another plot.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { formatTemperature } from '../../../../shared/utils/weatherFormatter';
import type { CropScheduleTemplate, DailyLog } from '../../../../types';
import { buildScheduleModel, normalizeInstance } from '../../schedulePage/scheduleModel';
import SchedulerTimeline from '../SchedulerTimeline';

const TODAY = '2026-10-14';
const PLOT = 'p1';
const DAY = '2026-10-12';

const template = { id: 't', name: 't', stages: [], periodicExpectations: [], oneTimeExpectations: [] } as unknown as CropScheduleTemplate;
const instance = normalizeInstance(null, { plotId: PLOT, templateId: 't', referenceType: 'PLANTING', referenceDate: '2026-10-10' });

const stamp = (over: Record<string, unknown> = {}) => ({
    id: 'w', timestampLocal: `${DAY}T09:00:00+05:30`, timestampProvider: `${DAY}T03:30:00Z`, provider: 'tomorrow.io',
    tempC: 31, humidity: 60, windKph: 5, precipMm: 0, cloudCoverPct: 10, conditionText: 'Clear', iconCode: 'clear_day', ...over,
});

const record = (over: Record<string, unknown>): DailyLog => ({
    id: 'l', date: DAY, context: { selection: [{ cropId: 'grape', selectedPlotIds: [PLOT] }] },
    cropActivities: [], irrigation: [], inputs: [], labour: [], machinery: [], ...over,
}) as unknown as DailyLog;

const show = (log: DailyLog) => {
    render(<SchedulerTimeline model={buildScheduleModel({ template, instance, plotId: PLOT, logs: [log], todayKey: TODAY })} onOpenDay={vi.fn()} />);
    return screen.getByTestId(`grid-${DAY}`);
};

beforeAll(() => { Element.prototype.scrollIntoView = vi.fn(); });
afterEach(() => cleanup());

describe('G62 - the day grid shows only the weather of that day', () => {
    it('the farm weather a record of the day carries is shown, also one recorded against no single plot', () => {
        expect(show(record({ weatherStamp: stamp() }))).toHaveTextContent(formatTemperature(31));
    });

    it('the phone\'s reading of "now" kept on an old record is never that past day\'s weather', () => {
        const now = { current: { tempC: 44, humidity: 20, windKph: 3, precipMm: 0, conditionText: 'Clear', iconCode: 'clear_day' } };
        expect(show(record({ weatherSnapshot: now }))).not.toHaveTextContent(formatTemperature(44));
    });

    it.each([
        ['a made-up reading', { provider: 'mock' }],
        ['a reading recorded against another plot', { plotId: 'p2' }],
        ['a reading observed on another day', { timestampProvider: `${TODAY}T03:30:00Z` }],
    ])('%s is not drawn', (_what, over) => {
        expect(show(record({ weatherStamp: stamp(over) }))).not.toHaveTextContent(formatTemperature(31));
    });
});
