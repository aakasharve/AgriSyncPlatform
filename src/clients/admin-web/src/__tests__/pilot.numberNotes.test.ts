import { describe, expect, it } from 'vitest';
import raw from './fixtures/pilot-number-notes.json?raw';
import { PILOT_FARMS_ITEM, PILOT_ITEMS } from '@/features/mis/misItems';

/**
 * Pilot measurement plan v2 (2026-12-11), Task T2 - the number notes of the Pilot Overview, pinned from the plan.
 * The plan lives outside the repo, so its §5 table is pinned here as a fixture (`fixtures/pilot-number-notes.json`, every
 * cell copied byte for byte by a script from the plan's markdown; the B24 pattern of `b24.metricLines.test.ts`). Expected
 * text is never read from the code under test.
 */

interface Row { key: string; name: string; what: string; how: string; improve: string; today: string }
const ROWS = JSON.parse(raw) as Row[];
const byKey = new Map(ROWS.map((r) => [r.key, r] as const));

/**
 * The founder's final audit (PILOT-DESIGN-AUDIT-3-FINAL, 11 Dec 2026, correction 9) overrides the plan's §5 for tile 6: it
 * becomes "are farmers benefiting from their records?" with three signals (opened past information from the app; used it
 * for a real decision and replaced a notebook or memory from the team's research). The fixture stays a byte copy of the
 * plan; the override is written out here and the plan's own row is checked to still differ, so it is never silent.
 */
const AUDIT3: Record<string, Pick<Row, 'name' | 'what' | 'how' | 'improve'>> = {
  'pilot.lookedBack': {
    name: 'Benefiting from their records',
    what: "Farms that get value from their own records: they open past information, use it for a real decision, or no longer need a notebook or memory.",
    how: "Opening a past day's record is counted from the app; a real decision and a replaced notebook come from the team's research events, and an unknown answer never counts as no. Shows how many farms were assessed.",
    improve: 'Make past labour, sprays and money easy to find, and ask farmers which decision their records helped with.',
  },
};
const expected = (key: string) => AUDIT3[key] ?? byKey.get(key)!;

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
const EMOJI = /\p{Extended_Pictographic}/u;

/** Plan §4: words that never appear on screen. */
const BANNED: readonly RegExp[] = [
  /\bcohort/i, /\bretention\b/i, /\bdenominator/i, /\btelemetry\b/i, /\bWICFD\b/, /\bANR\b/, /\bOCR\b/, /\bLLM\b/, /\bAI\b/,
];

/** Plan §4, written out here (never read from the code): the main number, the 3 alert rows of 4, the 12 tiles by question. */
const MAIN = ['pilot.main'];
const TRUST_BROKEN = ['alert.refusedWaiting', 'alert.doubleMoney', 'alert.lostOnPhone', 'alert.otherFarmSeen'];
const FARMER_STUCK = ['alert.signInFailed', 'alert.failedTwice', 'alert.noFirstRecord', 'alert.crash'];
const FRICTION = ['alert.startedNotSaved', 'alert.slowVoice', 'alert.quiet3', 'alert.neededHelp'];
const JOINING = ['pilot.farms', 'pilot.firstConfirmed'];
const COMING_BACK = ['pilot.onTheirOwn', 'pilot.realWorkDays', 'pilot.cameBack', 'pilot.lookedBack'];
const WORKING = ['pilot.workFound', 'pilot.voiceChecked', 'pilot.voiceToRecord', 'pilot.needHelp'];
const COST = ['pilot.paying', 'pilot.costPerFarm'];
const FEATURE_TABLE = ['matrix.found', 'matrix.used', 'matrix.usedAgain', 'matrix.helped'];
const TILES = [...JOINING, ...COMING_BACK, ...WORKING, ...COST];
const ALERTS = [...TRUST_BROKEN, ...FARMER_STUCK, ...FRICTION];
const IN_ORDER = [...MAIN, ...ALERTS, ...TILES, ...FEATURE_TABLE];

/**
 * The boxes that show no number when the pilot starts, and the reason each one gives. Every reason is quoted from the
 * plan: from its §5 "Today" or "How we count it" cell, from the `CRASH` reason §5 names, or from T14 ("Comes in the next
 * step").
 */
const REASONS: Record<string, string> = {
  'pilot.voiceChecked': "the voice check list comes next; farmers' own recordings wait for the legal check of the consent notice.",
  'pilot.paying': 'no payments in the pilot.',
  'alert.refusedWaiting': "the server keeps how many uploads it refused, not which farm's.",
  'alert.lostOnPhone': 'our system cannot see a record that never left the phone.',
  'alert.otherFarmSeen': 'the cross-farm tests must pass on every build; no alarm is not proof.',
  'alert.crash': 'No crash record reaches the server.',
  'matrix.found': 'Comes in the next step.',
  'matrix.used': 'Comes in the next step.',
  'matrix.usedAgain': 'Comes in the next step.',
  'matrix.helped': 'Comes in the next step.',
};

describe('the plan §5 fixture itself', () => {
  it('Fixture_holds_main_12_tiles_12_alerts_and_the_4_feature_table_boxes', () => {
    expect(ROWS.map((r) => r.key).sort()).toEqual([...IN_ORDER].sort());
    expect(new Set(ROWS.map((r) => r.key)).size).toBe(29);
  });
});

describe('the pilot box register (plan v2, T2)', () => {
  it('Holds_main_12_tiles_12_alerts', () => {
    expect(PILOT_ITEMS.map((i) => i.key)).toEqual(IN_ORDER);
    const inGroup = (g: string) => PILOT_ITEMS.filter((i) => i.group === g).map((i) => i.key);
    expect(inGroup('main')).toEqual(MAIN);
    expect(inGroup('trustBroken')).toEqual(TRUST_BROKEN);
    expect(inGroup('farmerStuck')).toEqual(FARMER_STUCK);
    expect(inGroup('friction')).toEqual(FRICTION);
    expect(inGroup('joining')).toEqual(JOINING);
    expect(inGroup('comingBack')).toEqual(COMING_BACK);
    expect(inGroup('working')).toEqual(WORKING);
    expect(inGroup('cost')).toEqual(COST);
    expect(inGroup('featureTable')).toEqual(FEATURE_TABLE);
    expect(TILES).toHaveLength(12);
    expect(ALERTS).toHaveLength(12);
  });

  it('Every_pilot_box_has_what_how_improve', () => {
    for (const item of PILOT_ITEMS) {
      expect(Object.keys(item.note), item.key).toEqual(['what', 'how', 'improve']);
      for (const line of [item.note.what, item.note.how, item.note.improve]) {
        expect(typeof line, item.key).toBe('string');
        expect(line.trim().length, `${item.key}: a blank note line`).toBeGreaterThan(0);
        expect(EMOJI.test(line), item.key).toBe(false);
      }
    }
  });

  it('Notes_match_the_plan_verbatim', () => {
    for (const item of PILOT_ITEMS) {
      expect(byKey.get(item.key), item.key).toBeDefined();
      const row = expected(item.key);
      expect(item.name, item.key).toBe(row.name);
      expect(item.note, item.key).toEqual({ what: row.what, how: row.how, improve: row.improve });
    }

    // The audit-3 override is deliberate: the plan's row still carries the old tile 6.
    expect(byKey.get('pilot.lookedBack')!.name).toBe('Looked back at past work');
    expect(PILOT_ITEMS.find((i) => i.key === 'pilot.lookedBack')!.name).toBe('Benefiting from their records');

    // T1's pilot-farms box is the same box: the same name and the same note.
    expect(PILOT_FARMS_ITEM.label).toBe(byKey.get('pilot.farms')!.name);
    expect(PILOT_FARMS_ITEM.note).toEqual(PILOT_ITEMS.find((i) => i.key === 'pilot.farms')!.note);
  });

  it('Names_at_most_5_words_except_main', () => {
    const others = PILOT_ITEMS.filter((i) => i.key !== 'pilot.main');
    expect(others).toHaveLength(28);
    for (const item of others) {
      expect(words(item.name), `${item.key}: "${item.name}"`).toBeLessThanOrEqual(5);
    }
  });

  it('No_banned_word_on_screen', () => {
    const screen = PILOT_ITEMS.flatMap((i) => [i.name, ...(i.notMeasured === null ? [] : [i.notMeasured])]);
    expect(screen.length).toBe(29 + Object.keys(REASONS).length);
    for (const text of screen) {
      for (const re of BANNED) expect([text, re.test(text)]).toEqual([text, false]);
      expect([text, EMOJI.test(text)]).toEqual([text, false]);
    }

    // The note lines open on screen too. One banned word is in the plan's own §5 text, which the notes copy verbatim:
    // "(the audit calls it WICFD)" in the main number's first line. It is pinned here so that no second one slips in;
    // §4 bans the word on screen, so the plan contradicts itself there (reported, not resolved by this test).
    const KNOWN = '(the audit calls it WICFD)';
    for (const item of PILOT_ITEMS) {
      for (const line of [item.note.what, item.note.how, item.note.improve]) {
        const text = line.replace(KNOWN, '');
        for (const re of BANNED) expect([item.key, text, re.test(text)]).toEqual([item.key, text, false]);
      }
    }
    expect(PILOT_ITEMS[0].note.what.includes(KNOWN)).toBe(true);
  });

  it('Not_measured_boxes_give_a_reason', () => {
    for (const item of PILOT_ITEMS) {
      const today = byKey.get(item.key)!.today;
      const notCounted = today.startsWith('Not measured') || today.startsWith('Proven by tests') || today === 'P1-5';
      if (notCounted) {
        expect(item.notMeasured, `${item.key} shows no number, so it must say why`).toBe(REASONS[item.key]);
        expect(item.notMeasured!.trim().length).toBeGreaterThan(0);
      } else {
        expect([item.key, item.notMeasured]).toEqual([item.key, null]);
      }
    }
    expect(Object.keys(REASONS).sort()).toEqual(PILOT_ITEMS.filter((i) => i.notMeasured !== null).map((i) => i.key).sort());

    // Each reason is the plan's own words.
    const planText = ROWS.map((r) => `${r.today} ${r.how}`).join('\n');
    for (const [key, reason] of Object.entries(REASONS)) {
      if (key === 'alert.crash') {
        expect(byKey.get(key)!.today).toContain('`CRASH`');
      } else if (key.startsWith('matrix.')) {
        expect(byKey.get(key)!.today).toBe('P1-5');
      } else {
        expect([key, planText.includes(reason)]).toEqual([key, true]);
      }
    }

    // "Proven by tests" is not a count either: the box says so instead of a number.
    expect(PILOT_ITEMS.find((i) => i.key === 'alert.otherFarmSeen')!.shows).toBe('tests');
    expect(PILOT_ITEMS.filter((i) => i.shows === 'tests').map((i) => i.key)).toEqual(['alert.otherFarmSeen']);
  });
});
