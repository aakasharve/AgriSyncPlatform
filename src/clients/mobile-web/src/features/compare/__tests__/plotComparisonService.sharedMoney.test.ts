/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (founder D-205 = 1; audit 29 Nov A5; doctrine P4, P7) - the money of ONE record over several
 * plots is counted once: a plot gets only its share of a split the money data holds; with no split it is "वाटणी बाकी"
 * and adds nothing to any plot.
 */
import { describe, expect, it } from 'vitest';

import { buildFertigationBucket, generatePlotComparison } from '../plotComparisonService';
import type { CropProfile, DailyLog, Plot } from '../../../types';
import { crop, log, money, plot } from '../../reflect/__tests__/reflectFixtures';

const G1 = plot('g1', 'सोनाका', { startDate: '2026-10-01' });
const G2 = plot('g2', 'थॉम्पसन', { startDate: '2026-10-01' });
const GRAPE: CropProfile = crop('grape', 'द्राक्ष', 'Grapes', 'bg-purple-500', [G1, G2]);

const shared = (over: Partial<DailyLog> = {}): DailyLog => log({ id: 's', plotIds: ['g1', 'g2'], financialSummary: money(3000), ...over });
const own = log({ id: 'own', plotIds: ['g1'], financialSummary: money(500) });

const spent = (p: Plot, logs: DailyLog[], held?: Parameters<typeof generatePlotComparison>[3]) => {
    const summary = generatePlotComparison(p, GRAPE, logs, held);
    return [summary.actualCostSpent, summary.sharedRecordsSplitPending];
};

describe('plot comparison - the cost of a record over several plots (A5)', () => {
    it('adds nothing to any plot while no split is known, and says one record\'s split is pending', () => {
        expect(spent(G1, [shared(), own])).toEqual([500, 1]);
        expect(spent(G2, [shared(), own])).toEqual([0, 1]);
    });

    it('adds each plot only its own share of a split that stands', () => {
        const held = [{ logId: 's', state: 'confirmed' as const, shares: [{ plotId: 'g1', amount: 2000.1 }, { plotId: 'g2', amount: 999.9 }] }];
        expect(spent(G1, [shared(), own], held)).toEqual([2500.1, undefined]);
        expect(spent(G2, [shared(), own], held)).toEqual([999.9, undefined]);
    });

    it.each(['pending', 'waiting', 'sent', 'refused', 'standing', 'outdated'] as const)('a split that is only "%s" puts nothing on a plot', state => {
        const held = [{ logId: 's', state, shares: [{ plotId: 'g1', amount: 2000 }, { plotId: 'g2', amount: 1000 }] }];
        expect(spent(G1, [shared()], held)).toEqual([0, 1]);
    });

    it('counts a record once as pending when only some of its money is split', () => {
        const held = [
            { logId: 's', state: 'confirmed' as const, shares: [{ plotId: 'g1', amount: 600 }, { plotId: 'g2', amount: 400 }] },
            { logId: 's', state: 'pending' as const },
        ];
        expect(spent(G1, [shared()], held)).toEqual([600, 1]);
    });

    it('is a shared record too when this person was sent only one of its plots', () => {
        expect(spent(G1, [shared({ plotIds: ['g1'], sharedPlotCount: 3 } as never)])).toEqual([0, 1]);
    });

    it('says nothing is pending for a shared record that holds no money', () => {
        expect(spent(G1, [shared({ financialSummary: money(0) })])).toEqual([0, undefined]);
    });

    it('puts the money of a record whose place is not decided on no plot', () => {
        const undecided = shared({ labour: [{ id: 'l', count: 4, placeKind: 'otherPlace', placeAnchor: ['g1', 'g2'] }] as never });
        expect(spent(G1, [undecided, own])).toEqual([500, undefined]);
    });

    it('lists a shared record\'s fertiliser without a cost of the plot\'s own', () => {
        const withInput = (id: string, plotIds: string[]) => log({ id, plotIds, inputs: [{ id: `i-${id}`, method: 'Drip', productName: '19:19:19', cost: 900, mix: [] }] as never });
        const bucket = buildFertigationBucket([], [withInput('s', ['g1', 'g2']), withInput('own', ['g1'])], '2026-10-01');
        expect(bucket.executed.map(item => [item.sourceLogId, item.cost])).toEqual([['s', undefined], ['own', 900]]);
    });
});
