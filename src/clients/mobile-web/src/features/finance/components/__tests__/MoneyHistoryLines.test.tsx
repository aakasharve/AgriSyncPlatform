// @vitest-environment jsdom
/**
 * spec: S5 lane R (D-206; plan S5 section 5 "Later owner edit", slice 6) — a money entry's changes in the money drawer, read by
 * the REAL reader from this phone's own tables (fake-indexeddb: the record held, the pulled cost entry, the pulled corrections):
 *   - a confirmed rate-list estimate: "पक्का केला ₹x · दर आवृत्ती v · अंदाज होता ₹e"; who and when ONLY from the mark
 *     (`confirmedByUserId` / `confirmedAtUtc`), never the money entry's maker (fix round 1, B004);
 *   - a wage line's rate version and estimate are hidden from a seat without see wages (B003);
 *   - corrections, oldest first: was → is, who, when, and the reason he wrote or "कारण लिहिलेलं नाही";
 *   - the two reasons the system stores ("Changed with its record", "Duplicate of <ids>") are said in the screen's words,
 *     with no id and no English in Marathi mode (B001);
 *   - a field the phone does not hold is left out (never "unknown", never today);
 *   - an entry with no change draws nothing; a seat that does not see money gets nothing.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getDatabase, type AgriLogDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { moneyEntryIdFor } from '../../moneyEntryIdentity';
import { recordMoneySourceKey } from '../../recordMoneyLines';
import { readMoneyHistories, type MoneyHistory } from '../../moneyHistory';
import { dayIn } from '../../questions/questionWords';
import { MoneyHistoryLines } from '../MoneyHistoryLines';

const FARM = 'aaaaaaaa-0000-4000-8000-00000000000a';
const OWNER = '11111111-1111-4111-8111-111111111111';
const MUNIM = '22222222-2222-4222-8222-222222222222';
const STRANGER = '33333333-3333-4333-8333-333333333333';
const KEPT_A = 'eeeeeeee-0000-4000-8000-00000000000e';
const KEPT_B = 'ffffffff-0000-4000-8000-00000000000f';
const LOG = 'log-rate-1';
const LINE = 'exp-rate-1';
const MONEY = moneyEntryIdFor(recordMoneySourceKey(LOG, 'activity-expense', LINE));
const PLAIN = 'dddddddd-0000-4000-8000-00000000000d';

const names = new Map([[OWNER, 'अशोक'], [MUNIM, 'सुनील']]);
const nameOf = (id: string) => names.get(id);

let db: AgriLogDatabase;

async function holdRecordWithMark(mark: Record<string, unknown> | undefined) {
    await db.logs.put({
        id: LOG, schemaVersion: 1, date: '2026-12-02', isDeleted: 0,
        log: {
            id: LOG, date: '2026-12-02', meta: { farmId: FARM },
            activityExpenses: [{ id: LINE, reason: 'ट्रॅक्टर — दरपत्रकातून', category: 'Machinery', items: [], totalAmount: 1750, provenance: 'confirmed', ...(mark ? { rateConfirmed: mark } : {}) }],
        },
    } as never);
}

async function holdEntry(id: string, over: Record<string, unknown> = {}) {
    await db.costEntries.put({
        id, farmId: FARM,
        payload: { id, farmId: FARM, amount: 1750, categoryId: 'machinery_rent', createdByUserId: OWNER, createdAtUtc: '2026-12-02T09:30:00Z', ...over },
        updatedAt: '2026-12-02T09:30:00Z',
    } as never);
}

async function holdCorrection(id: string, costEntryId: string, over: Record<string, unknown>) {
    await db.financeCorrections.put({
        id, costEntryId, payload: { id, costEntryId, currencyCode: 'INR', ...over }, updatedAt: '2026-12-05T00:00:00Z',
    } as never);
}

const day = (iso: string, lang: 'mr' | 'en' = 'mr') => dayIn(iso.slice(0, 10), lang);
const draw = (history: MoneyHistory | undefined, opts: { maySeeMoney?: boolean; seesWages?: boolean; language?: 'mr' | 'en' } = {}) =>
    render(<MoneyHistoryLines history={history} language={opts.language ?? 'mr'} nameOf={nameOf} maySeeMoney={opts.maySeeMoney ?? true}
        seesWages={opts.seesWages ?? true} testId="h" />);
const historyOf = async (id: string) => (await readMoneyHistories([id], db)).get(id.toLowerCase());

beforeEach(async () => {
    db = getDatabase();
    await db.open();
    await Promise.all(db.tables.map(t => t.clear()));
});
afterEach(() => cleanup());

describe('a confirmed rate-list estimate', () => {
    it('the mark names no confirmer: amount, rate version and estimate only — never the money entry\'s maker or day', async () => {
        await holdRecordWithMark({ forBucket: 'machinery', rateLineId: 'rl-1', rateVersion: 3, estimate: 1800, rateAmount: 900, basis: 'PerHour' });
        await holdEntry(MONEY); // made by OWNER on 2 Dec: not the confirmer
        draw(await historyOf(MONEY));
        expect(screen.getByTestId('h')).toHaveTextContent('या खर्चातले बदल');
        expect(screen.getByTestId('h-confirm').textContent).toBe('पक्का केला ₹१,७५० · दर आवृत्ती ३ · अंदाज होता ₹१,८००');
    });

    it('the mark names who confirmed and when (a later server stamp): both are shown', async () => {
        await holdRecordWithMark({ rateVersion: 3, estimate: 1800, confirmedByUserId: MUNIM, confirmedAtUtc: '2026-12-04T06:00:00Z' });
        await holdEntry(MONEY);
        draw(await historyOf(MONEY));
        expect(screen.getByTestId('h-confirm').textContent).toBe(`पक्का केला ₹१,७५० · सुनील · ${day('2026-12-04')} · दर आवृत्ती ३ · अंदाज होता ₹१,८००`);
    });

    it('English mode: the English twins', async () => {
        await holdRecordWithMark({ rateVersion: 3, estimate: 1800, confirmedByUserId: OWNER, confirmedAtUtc: '2026-12-04T06:00:00Z' });
        await holdEntry(MONEY);
        draw(await historyOf(MONEY), { language: 'en' });
        expect(screen.getByTestId('h')).toHaveTextContent('Changes to this cost');
        expect(screen.getByTestId('h-confirm').textContent).toBe(`Confirmed ₹1,750 · अशोक · ${day('2026-12-04', 'en')} · rate version 3 · The estimate was ₹1,800`);
    });

    it('a confirmer the phone cannot name is left out — never "unknown", never an id', async () => {
        await holdRecordWithMark({ rateVersion: 1, estimate: 1800, confirmedByUserId: STRANGER, confirmedAtUtc: '2026-12-04T06:00:00Z' });
        await holdEntry(MONEY);
        draw(await historyOf(MONEY));
        const text = screen.getByTestId('h-confirm').textContent ?? '';
        expect(text).toBe(`पक्का केला ₹१,७५० · ${day('2026-12-04')} · दर आवृत्ती १ · अंदाज होता ₹१,८००`);
        expect(text).not.toContain(STRANGER);
        expect(text).not.toMatch(/unknown/i);
    });

    it('a WAGE line: a seat without see wages gets no rate version and no estimate (amount, who, when stay)', async () => {
        await holdRecordWithMark({ forBucket: 'labour', rateVersion: 2, estimate: 2800, confirmedByUserId: OWNER, confirmedAtUtc: '2026-12-04T06:00:00Z' });
        await holdEntry(MONEY, { amount: 2800, categoryId: 'labour_misc' });
        draw(await historyOf(MONEY), { seesWages: false });
        expect(screen.getByTestId('h-confirm').textContent).toBe(`पक्का केला ₹२,८०० · अशोक · ${day('2026-12-04')}`);
        cleanup();
        draw(await historyOf(MONEY), { seesWages: true });
        expect(screen.getByTestId('h-confirm').textContent).toBe(`पक्का केला ₹२,८०० · अशोक · ${day('2026-12-04')} · दर आवृत्ती २ · अंदाज होता ₹२,८००`);
    });

    it('a machine line keeps its rate version for a seat without see wages (only wages are pay)', async () => {
        await holdRecordWithMark({ forBucket: 'machinery', rateVersion: 2, estimate: 1800 });
        await holdEntry(MONEY);
        draw(await historyOf(MONEY), { seesWages: false });
        expect(screen.getByTestId('h-confirm').textContent).toBe('पक्का केला ₹१,७५० · दर आवृत्ती २ · अंदाज होता ₹१,८००');
    });

    it('fix round 2: only a "machinery" mark is known not to be pay; "labour", an unknown word or no word hide the rate (fail closed)', async () => {
        const cases: [Record<string, unknown>, string][] = [
            [{ forBucket: 'machinery' }, 'पक्का केला ₹१,७५० · दर आवृत्ती २ · अंदाज होता ₹१,८००'],
            [{ forBucket: 'labour' }, 'पक्का केला ₹१,७५०'],
            [{ forBucket: 'tankers' }, 'पक्का केला ₹१,७५०'],
            [{ forBucket: 'Machinery' }, 'पक्का केला ₹१,७५०'],
            [{}, 'पक्का केला ₹१,७५०'],
        ];
        await holdEntry(MONEY);
        for (const [bucket, expected] of cases) {
            await holdRecordWithMark({ rateVersion: 2, estimate: 1800, ...bucket });
            draw(await historyOf(MONEY), { seesWages: false });
            expect([bucket, screen.getByTestId('h-confirm').textContent]).toEqual([bucket, expected]);
            cleanup();
        }
    });

    it('a deleted record is not read for a mark', async () => {
        await holdRecordWithMark({ rateVersion: 1, estimate: 1800 });
        await db.logs.update(LOG, { isDeleted: 1 });
        await holdEntry(MONEY);
        const { container } = draw(await historyOf(MONEY));
        expect(container).toBeEmptyDOMElement();
    });
});

describe('later corrections', () => {
    it('two corrections, oldest first: was → is, who, when, and the reason he wrote or "कारण लिहिलेलं नाही"', async () => {
        await holdRecordWithMark({ rateVersion: 2, estimate: 1800 });
        await holdEntry(MONEY);
        // Stored newest first on purpose: the list must sort by when, not by table order.
        await holdCorrection('c2', MONEY, { originalAmount: 1700, correctedAmount: 2000, correctedByUserId: OWNER, correctedAtUtc: '2026-12-05T06:00:00Z', reason: '' });
        await holdCorrection('c1', MONEY, { originalAmount: 1750, correctedAmount: 1700, correctedByUserId: MUNIM, correctedAtUtc: '2026-12-03T06:00:00Z', reason: 'तास कमी झाले' });
        draw(await historyOf(MONEY));
        const items = screen.getAllByRole('listitem').map(li => li.getAttribute('data-testid'));
        expect(items).toEqual(['h-confirm', 'h-correction-c1', 'h-correction-c2']);
        expect(screen.getByTestId('h-correction-c1').textContent).toBe(`₹१,७५० → ₹१,७०० · सुनील · ${day('2026-12-03')} · कारण: तास कमी झाले`);
        expect(screen.getByTestId('h-correction-c2').textContent).toBe(`₹१,७०० → ₹२,००० · अशोक · ${day('2026-12-05')} · कारण लिहिलेलं नाही`);
    });

    it('fix round 2 (m3): letter case never hides a correction (stored upper-case, asked lower-case)', async () => {
        await holdEntry(PLAIN, { amount: 500 });
        await holdCorrection('cu', PLAIN.toUpperCase(), { originalAmount: 500, correctedAmount: 450, reason: 'बिल' });
        draw(await historyOf(PLAIN));
        expect(screen.getByTestId('h-correction-cu').textContent).toBe('₹५०० → ₹४५० · कारण: बिल');
    });

    it('an ordinary entry (no estimate) lists only its corrections; a missing time or was-amount is left out', async () => {
        await holdEntry(PLAIN, { amount: 500 });
        await holdCorrection('c9', PLAIN, { correctedAmount: 450, correctedByUserId: MUNIM, reason: 'बिल पाहिले' });
        draw(await historyOf(PLAIN));
        expect(screen.queryByTestId('h-confirm')).toBeNull();
        expect(screen.getByTestId('h-correction-c9').textContent).toBe('₹४५० · सुनील · कारण: बिल पाहिले');
    });
});

describe('B001 — a reason the system stored is said in the screen\'s words, never printed', () => {
    async function holdSystemReasons() {
        await holdEntry(PLAIN, { amount: 500 });
        await holdCorrection('edit', PLAIN, { originalAmount: 500, correctedAmount: 600, correctedByUserId: OWNER, correctedAtUtc: '2026-12-03T06:00:00Z', reason: 'Changed with its record' });
        await holdCorrection('dup', PLAIN, { originalAmount: 600, correctedAmount: 0, correctedByUserId: MUNIM, correctedAtUtc: '2026-12-04T06:00:00Z', reason: `Duplicate of ${KEPT_A},${KEPT_B}` });
        await holdCorrection('fix', PLAIN, { originalAmount: 0, correctedAmount: 550, correctedByUserId: OWNER, correctedAtUtc: '2026-12-05T06:00:00Z', reason: 'Owner correction' });
    }

    it('Marathi: "नोंद बदलल्यावर", "हाच खर्च दुसऱ्या नोंदीत धरला", and no reason for the drawer\'s fixed words — no id, no English', async () => {
        await holdSystemReasons();
        draw(await historyOf(PLAIN));
        expect(screen.getByTestId('h-correction-edit').textContent).toBe(`₹५०० → ₹६०० · अशोक · ${day('2026-12-03')} · नोंद बदलल्यावर`);
        expect(screen.getByTestId('h-correction-dup').textContent).toBe(`₹६०० → ₹० · सुनील · ${day('2026-12-04')} · हाच खर्च दुसऱ्या नोंदीत धरला`);
        expect(screen.getByTestId('h-correction-fix').textContent).toBe(`₹० → ₹५५० · अशोक · ${day('2026-12-05')} · कारण लिहिलेलं नाही`);
        const text = screen.getByTestId('h').textContent ?? '';
        expect(text).not.toContain(KEPT_A);
        expect(text).not.toContain(KEPT_B);
        expect(text.match(/[A-Za-z]{2,}/g) ?? []).toEqual([]);
    });

    it('English: "Changed with its record", "Counted in another entry instead", "No reason written" — no id', async () => {
        await holdSystemReasons();
        draw(await historyOf(PLAIN), { language: 'en' });
        expect(screen.getByTestId('h-correction-edit').textContent).toBe(`₹500 → ₹600 · अशोक · ${day('2026-12-03', 'en')} · Changed with its record`);
        expect(screen.getByTestId('h-correction-dup').textContent).toBe(`₹600 → ₹0 · सुनील · ${day('2026-12-04', 'en')} · Counted in another entry instead`);
        expect(screen.getByTestId('h-correction-fix').textContent).toBe(`₹0 → ₹550 · अशोक · ${day('2026-12-05', 'en')} · No reason written`);
        const text = screen.getByTestId('h').textContent ?? '';
        expect(text).not.toContain(KEPT_A);
        expect(text).not.toMatch(/Duplicate of|Owner correction/);
    });
});

describe('nothing new where there is nothing to say, or nobody to say it to', () => {
    it('an entry with no estimate and no correction draws nothing', async () => {
        await holdEntry(PLAIN);
        const history = await historyOf(PLAIN);
        expect(history).toEqual({ corrections: [] });
        const { container } = draw(history);
        expect(container).toBeEmptyDOMElement();
    });

    it('a seat that does not see money gets nothing, even with a confirmation and a correction held', async () => {
        await holdRecordWithMark({ rateVersion: 2, estimate: 1800 });
        await holdEntry(MONEY);
        await holdCorrection('c1', MONEY, { originalAmount: 1750, correctedAmount: 1700, correctedByUserId: MUNIM, correctedAtUtc: '2026-12-03T06:00:00Z', reason: 'x' });
        const { container } = draw(await historyOf(MONEY), { maySeeMoney: false });
        expect(container).toBeEmptyDOMElement();
    });
});
