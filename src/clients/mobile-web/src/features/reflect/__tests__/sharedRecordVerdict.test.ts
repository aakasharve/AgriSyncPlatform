/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (founder D-205 = 1; review 5 Dec; doctrine P1, P4) - a shared record's schedule verdict for one
 * plot says WHICH work it is about, in the record's own work words, so one on-time line never reads as a verdict on the
 * whole record. A work line with no check gets no verdict; a verdict whose work cannot be named is not shown.
 */
import { describe, expect, it } from 'vitest';

import { plotRowContext, type TemplateOfSubscription } from '../shared/plotRecordContext';
import type { DailyLog } from '../../../types';
import type { DailyLogPlotEntry, PlotScheduleCheck } from '../../../domain/types/plotEntry.types';
import { TODAY_KEY, log } from './reflectFixtures';

const templateOf: TemplateOfSubscription = id => (id === 'sub' ? 'tpl' : undefined);
const check = (workLine: string | undefined, outcome: string, deltaDays?: number): PlotScheduleCheck =>
    ({ taskId: `t-${workLine ?? 'unknown'}-${outcome}`, outcome, scheduleSubscriptionId: 'sub', ...(deltaDays !== undefined && { deltaDays }), ...(workLine && { workLine }) });
const row = (checks: PlotScheduleCheck[]): DailyLogPlotEntry =>
    ({ plotId: 'g1', recordDate: TODAY_KEY, scheduleTemplateId: 'tpl', scheduleChecks: checks, derivedAtUtc: 'x' });
const said = (record: DailyLog, checks: PlotScheduleCheck[], language = 'mr') => plotRowContext(row(checks), templateOf, language, record)?.scheduleLine;
const record = (over: Partial<DailyLog>) => log({ id: 's1', ...over });

describe('a verdict names its work, in the record\'s own words', () => {
    const day = record({
        cropActivities: [{ id: 'c1', title: 'पानं खुडणे', workTypes: ['Topping'] }] as never,
        irrigation: [{ id: 'i1', durationHours: 2 }] as never,
        labour: [{ id: 'l1', count: 8 }] as never,
    });

    it('says the work beside each verdict, and nothing for a line with no check', () => {
        expect(said(day, [check('Topping', 'Late', 2), check('Irrigation', 'OnTime')])).toBe('शेड्यूल: पानं खुडणे २ दिवस उशिरा · पाणी वेळेवर');
        expect(said(day, [check('Irrigation', 'OnTime')])).toBe('शेड्यूल: पाणी वेळेवर'); // the crop work has no check: no verdict for it
    });

    it('a line judged "Unscheduled" gets no verdict', () => {
        expect(said(day, [check('Topping', 'Unscheduled'), check('Irrigation', 'Early', -1)])).toBe('शेड्यूल: पाणी १ दिवस लवकर');
    });

    it('a work the app knows is said with the app\'s word, even when the record holds no such item', () => {
        expect(said(record({}), [check('Pruning', 'OnTime')])).toBe('शेड्यूल: छाटणी वेळेवर');
        expect(said(record({}), [check('Pruning', 'OnTime')], 'en')).toBe('Schedule: Pruning on time');
    });

    it('a spray or fertiliser names itself and, where it can be said in this language, its product', () => {
        const inputs = record({ inputs: [{ id: 'n1', productName: 'बोर्डो', type: 'pesticide' }, { id: 'n2', productName: 'M45', type: 'pesticide' }] as never });
        expect(said(inputs, [check('Spray बोर्डो', 'OnTime')])).toBe('शेड्यूल: फवारणी (बोर्डो) वेळेवर');
        expect(said(inputs, [check('Spray M45', 'OnTime')])).toBe('शेड्यूल: फवारणी वेळेवर'); // Marathi mode: no Latin-only label
        expect(said(inputs, [check('Spray M45', 'OnTime')], 'en')).toBe('Schedule: Spraying (M45) on time');
        expect(said(record({}), [check('Fertilizer Input', 'Late', 1)])).toBe('शेड्यूल: खत देणे १ दिवस उशिरा'); // "Input" is no product
    });

    it('his own word for the product stands, as the record shows it', () => {
        const spoken = record({ inputs: [{ id: 'n1', productName: 'Mancozeb', rawProductName: 'एम पंचेचाळीस', type: 'pesticide' }] as never });
        expect(said(spoken, [check('Spray Mancozeb', 'OnTime')])).toBe('शेड्यूल: फवारणी (एम पंचेचाळीस) वेळेवर');
    });

    it('a machine line says the machine', () => {
        const machine = record({ machinery: [{ id: 'm1', type: 'tractor' }] as never });
        expect(said(machine, [check('Machinery tractor', 'OnTime')])).toBe('शेड्यूल: ट्रॅक्टर वेळेवर');
        expect(said(record({}), [check('Machinery blower', 'OnTime')])).toBe('शेड्यूल: यंत्र वेळेवर');
    });

    it('a verdict whose work cannot be named is not shown: never a bare "on time"', () => {
        const english = record({ cropActivities: [{ id: 'c1', title: 'Topping' }] as never });
        expect(said(english, [check('Topping', 'OnTime')])).toBeUndefined(); // Marathi mode has no word for it
        expect(said(english, [check('Topping', 'OnTime')], 'en')).toBe('Schedule: Topping on time');
        expect(said(day, [check(undefined, 'OnTime')])).toBeUndefined(); // the phone does not hold the line the check is about
    });
});
