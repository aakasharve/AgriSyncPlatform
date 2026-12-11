import { describe, expect, it } from 'vitest';
import { MIS_ITEMS, PILOT_FARMS_ITEM } from '@/features/mis/misItems';

/**
 * Pilot measurement plan 2026-12-10, Task T1 (note wording from plan v2 §5, 2026-12-11): the pilot-farms box and its
 * number note (what the number is, how it is counted, how to improve it),
 * beside its "not measured yet" reason. The box is not one of the 73 Company
 * MIS items; the Pilot Overview page (T9) draws it.
 */

const EMOJI = /\p{Extended_Pictographic}/u;
const BANNED = [/\bAI\b/, /matview/i, /\bRLS\b/, /\bDTO\b/];

describe('the pilot-farms box (pilot plan T1)', () => {
  it('Pilot_farms_box_has_all_three_note_lines', () => {
    expect(PILOT_FARMS_ITEM.key).toBe('pilot.farms');
    expect(PILOT_FARMS_ITEM.note).toEqual({
      what: 'Farms whose owner joined with one of our pilot codes.',
      how: 'Farms with a code holder as owner, each counted once; team, test and demo farms left out.',
      improve: 'Give codes to farmers who will really use the app, and help each one finish joining.',
    });
    expect(Object.keys(PILOT_FARMS_ITEM.note)).toEqual(['what', 'how', 'improve']);
  });

  it('Pilot_farms_box_says_why_it_shows_no_number_yet', () => {
    expect(PILOT_FARMS_ITEM.why.trim().length).toBeGreaterThan(0);
    const words = [PILOT_FARMS_ITEM.label, PILOT_FARMS_ITEM.why, ...Object.values(PILOT_FARMS_ITEM.note)];
    for (const text of words) {
      for (const re of BANNED) expect([text, re.test(text)]).toEqual([text, false]);
      expect([text, EMOJI.test(text)]).toEqual([text, false]);
    }
  });

  it('Stays_outside_the_73_company_items', () => {
    expect(MIS_ITEMS).toHaveLength(73);
    expect(MIS_ITEMS.some((i) => i.key === PILOT_FARMS_ITEM.key)).toBe(false);
    expect(MIS_ITEMS.every((i) => i.note === undefined)).toBe(true);
  });
});
