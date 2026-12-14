import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import PilotOverviewPage from '@/pages/pilot/PilotOverviewPage';
import { GROUP_ORDER, NAV } from '@/app/nav';
import { PILOT_ITEMS, reasonSentence } from '@/features/mis/misItems';
import {
  PILOT_OVERVIEW_PATH, PILOT_REASONS, pilotReason,
  type PilotAlertBox, type PilotLine, type PilotOverview, type PilotTile,
} from '@/features/pilot/pilotOverview';
import { renderWithProviders } from '@/test/renderWithProviders';
import { installAdapter, type StubbedAdapter } from '@/test/stubAdapter';

/**
 * Pilot measurement plan v2 (frozen 11 Dec 2026), Task T10, the page: the Pilot Overview draws the server's answer in plan §4
 * order (main number, Today, the alert rows 5/4/4, the 12 tiles under four questions), every box opens its §5 note, every share
 * carries its count, and a box without a number says why in the register's words, never 0.
 */

const FARM_A = 'aaaaaaaa-0000-0000-0000-00000000000a';
const OWNER = 'c3a6e000-0000-0000-0000-000000000001';

const counted = (key: string, value: number, of: number | null = null): PilotLine => ({ key, value, of, notMeasuredReason: null });
const blank = (key: string, reason: string): PilotLine => ({ key, value: null, of: null, notMeasuredReason: reason });

function alert(key: string, over: Partial<PilotAlertBox> = {}): PilotAlertBox {
  return { key, shows: 'counted', on: false, count: 0, farms: [], farmsNotReadable: 0, notMeasuredReason: null, partsNotMeasured: {}, ...over };
}

function tile(number: number, key: string, over: Partial<PilotTile> = {}): PilotTile {
  return { number, key, count: null, of: null, assessed: null, notMeasuredReason: null, lines: [], ...over };
}

/** A whole answer: every box counted where the server can count it today, and the three boxes that cannot say why. */
function answer(): PilotOverview {
  return {
    main: {
      strict: 1.5, estimate: 2.25, notMeasuredReason: null, weekStart: '2026-12-07', eligibleFarms: 2, farmsChecked: 1, settled: true,
      changedSinceSettled: 0, testGoalDays: 4,
      lines: [
        counted('farmDaysWeKnow', 3, 2), counted('afterAppReminder', 1), counted('confirmedByAnotherPerson', 0),
        counted('farmDaysSeem', 2), counted('farmerLed', 1), counted('stepByStepOrEnteredByOurTeam', 0), counted('notKnown', 4),
        counted('noFarmWork', 1), counted('joinedThisWeek', 1), counted('phoneTimeMissingOrDoubtful', 0),
      ],
    },
    today: {
      notMeasuredReason: null,
      counts: [
        { kind: 'urgentProblem', count: 0, notMeasuredReason: null, farmsNotReadable: 0 },
        { kind: 'farmerToContact', count: 1, notMeasuredReason: null, farmsNotReadable: 0 },
        { kind: 'readyForVisit', count: 1, notMeasuredReason: null, farmsNotReadable: 0 },
        { kind: 'followUpDue', count: 0, notMeasuredReason: null, farmsNotReadable: 0 },
        { kind: 'researchCheckDue', count: null, notMeasuredReason: 'release_checks_not_recorded_yet', farmsNotReadable: 0 },
      ],
      items: [
        {
          itemKey: `alert.signInFailed/${FARM_A}`, kind: 'farmerToContact', source: 'alert.signInFailed', farmId: FARM_A,
          ownerPersonId: null, ownerName: null, due: null, status: 'open', whatHappened: null, latestActionId: null,
        },
        {
          itemKey: `visit/${FARM_A}`, kind: 'readyForVisit', source: 'visit', farmId: FARM_A, ownerPersonId: OWNER,
          ownerName: 'Sunita', due: '2026-12-15', status: 'open', whatHappened: 'Called, visiting Tuesday', latestActionId: OWNER,
        },
      ],
    },
    alertRows: [
      {
        row: 'trustBroken',
        alerts: [
          alert('alert.refusedWaiting'), alert('alert.doubleMoney'),
          alert('alert.lostOnPhone', { shows: 'notMeasured', on: null, count: null, notMeasuredReason: 'lost_on_phone_not_seen' }),
          alert('alert.otherFarmSeen', { shows: 'provenByTests', on: null, count: null, notMeasuredReason: 'proven_by_tests' }),
          alert('alert.eventsNotRecorded', { on: true, count: null }),
        ],
      },
      {
        row: 'farmerStuck',
        alerts: [
          alert('alert.signInFailed', { on: true, count: 1, farms: [FARM_A] }),
          alert('alert.failedTwice', { partsNotMeasured: { uploads: 'events_not_recorded' } }),
          alert('alert.noFirstRecord'), alert('alert.crash', { on: null, count: null, notMeasuredReason: 'events_not_recorded' }),
        ],
      },
      {
        row: 'friction',
        alerts: [
          alert('alert.startedNotSaved', { partsNotMeasured: { typed: 'events_not_recorded' } }), alert('alert.slowVoice'),
          alert('alert.quiet3'), alert('alert.neededHelp'),
        ],
      },
    ],
    tiles: [
      tile(1, 'pilot.farms', { count: 2, lines: [counted('newThisWeek', 1), counted('leftOutAsTest', 3), counted('codesCancelled', 0)] }),
      tile(2, 'pilot.firstConfirmed', { count: 1, of: 2 }),
      tile(3, 'pilot.onTheirOwn', { count: 1, of: 2, assessed: 1, lines: [counted('onlySeem', 1), counted('farmerLed', 0), counted('notKnown', 0)] }),
      tile(4, 'pilot.realWorkDays', {
        lines: [counted('daysUsed', 2.5), counted('workDaysRecorded', 3), blank('tried', 'events_not_recorded'), counted('saved', 2), counted('confirmed', 1.5)],
      }),
      tile(5, 'pilot.cameBack', { lines: [counted('week2', 1, 2), blank('week3', 'no_farm_old_enough')] }),
      tile(6, 'pilot.lookedBack', {
        assessed: 1,
        lines: [blank('openedPastInformation', 'events_not_recorded'), counted('usedForDecision', 1, 1), counted('replacedNotebook', 0, 1)],
      }),
      tile(7, 'pilot.workFound', { count: 3, of: 4, assessed: 2, lines: [counted('seen', 2, 3), counted('told', 1, 1)] }),
      tile(8, 'pilot.voiceChecked', { notMeasuredReason: 'voice_checks_not_entered' }),
      tile(9, 'pilot.voiceToRecord', {
        count: 4, of: 5,
        lines: [counted('failed', 1), counted('notSaved', 0), counted('savedNotConfirmed', 0), blank('correctedLater', 'not_counted_yet'), counted('usualWaitSeconds', 12)],
      }),
      tile(10, 'pilot.needHelp', { count: 1, of: 2, lines: [counted('neededHelp', 0), counted('alertsNotMeasured', 0)] }),
      tile(11, 'pilot.paying', { notMeasuredReason: 'no_payments_in_pilot' }),
      tile(12, 'pilot.costPerFarm', { notMeasuredReason: 'costs_not_entered' }),
    ],
    countedAtUtc: '2026-12-14T06:30:00Z',
    settledAtUtc: '2026-12-09T18:30:00Z',
  };
}

let stub: StubbedAdapter | null = null;
afterEach(() => {
  stub?.restore();
  stub = null;
});

function serve(body: unknown, status = 200) {
  stub = installAdapter(async (req) => {
    if (req.url.includes(PILOT_OVERVIEW_PATH)) return { status, data: body };
    if (req.url.includes('/farms/contacts')) return { status: 200, data: [{ farmId: FARM_A, name: 'Mohite Farm', ownerPhone: '**redacted**' }] };
    return { status: 200, data: { data: null, meta: { source: 'live', window: '', lastRefreshedUtc: null, ttlSeconds: 0 } } };
  });
}

async function shown(body: unknown = answer()) {
  serve(body);
  const view = renderWithProviders(<PilotOverviewPage />, { route: '/pilot' });
  await screen.findByText(/^Read from the test app: \d/, undefined, { timeout: 10_000 });
  return view;
}

const PAGE_GROUPS = new Set(['main', 'today', 'trustBroken', 'farmerStuck', 'friction', 'joining', 'comingBack', 'working', 'cost']);
const EMOJI = /\p{Extended_Pictographic}/u;
const BANNED = [/\bAI\b/, /matview/i, /\bRLS\b/, /\bDTO\b/, /\bnull\b/, /\bundefined\b/, /\bNaN\b/];

describe('the Pilot Overview page (plan v2 T10)', () => {
  it('Pilot_is_the_first_page_and_its_group_comes_first', () => {
    expect(GROUP_ORDER[0]).toBe('Pilot');
    expect(NAV[0]).toMatchObject({ to: '/pilot', label: 'Pilot Overview', group: 'Pilot' });
    // Company MIS stays one click away.
    expect(NAV.find((n) => n.to === '/MIS/overview')?.group).toBe('Company MIS');
  });

  it('Renders_every_section5_key_in_section4_order_each_with_its_note_opener', async () => {
    const { container } = await shown();
    const boxes = [...container.querySelectorAll<HTMLElement>('[data-box]')];
    const expected = PILOT_ITEMS.filter((i) => PAGE_GROUPS.has(i.group)).map((i) => i.key);
    expect(boxes.map((b) => b.dataset.box)).toEqual(expected);
    expect(expected).toHaveLength(1 + 1 + 13 + 12);

    for (const box of boxes) {
      const key = box.dataset.box!;
      const item = PILOT_ITEMS.find((i) => i.key === key)!;
      expect(within(box).getAllByText(item.name).length, key).toBeGreaterThan(0);
      const note = box.querySelector<HTMLElement>(`details[data-note="${key}"]`);
      expect(note, `${key} opens its note`).not.toBeNull();
      expect(note!.querySelector('summary')?.textContent).toBe(key === 'today.actions' ? 'About this list' : 'About this number');
      const text = note!.textContent ?? '';
      for (const line of [item.note.what, item.note.how, item.note.improve]) expect(text, key).toContain(line);
    }
    // Three alert rows of 5, 4 and 4 boxes.
    const rows = [...container.querySelectorAll<HTMLElement>('[data-alert-row]')];
    expect(rows.map((r) => r.querySelectorAll('[data-box]').length)).toEqual([5, 4, 4]);
    // The four questions, in order.
    expect([...container.querySelectorAll<HTMLElement>('[data-question]')].map((q) => q.dataset.question))
      .toEqual(['joining', 'comingBack', 'working', 'cost']);
  });

  it('Every_share_has_its_count_beside_it', async () => {
    const { container } = await shown();
    const text = container.textContent ?? '';
    const shares = text.match(/\d+%/g) ?? [];
    expect(shares.length).toBeGreaterThan(0);
    const withCounts = text.match(/\d+ of \d+ \(\d+%\)/g) ?? [];
    expect(withCounts).toHaveLength(shares.length);
    expect(text).toContain('1 of 2 (50%)');
    expect(text).toContain('3 of 4 (75%)');
  });

  it('A_not_measured_box_shows_its_reason_in_the_register_words', async () => {
    const { container } = await shown();
    const box = (key: string) => container.querySelector<HTMLElement>(`[data-box="${key}"]`)!;
    expect(box('pilot.paying').textContent).toContain('Not measured: no payments in the pilot.');
    expect(box('pilot.voiceChecked').textContent).toContain(`Not measured yet: ${PILOT_REASONS.voice_checks_not_entered}`);
    expect(box('pilot.costPerFarm').textContent).toContain("Not measured yet: counts once the month's costs are entered.");
    // T21: a box fed by app events while they are not recorded.
    expect(box('alert.crash').textContent).toContain('Not measured: events are not being recorded.');
    expect(box('pilot.lookedBack').textContent).toContain('Not measured: events are not being recorded.');
    expect(box('pilot.realWorkDays').textContent).toContain('Not measured: events are not being recorded.');
    // The register's own words for the two the server can never count.
    const lost = PILOT_ITEMS.find((i) => i.key === 'alert.lostOnPhone')!.notMeasured!;
    expect(box('alert.lostOnPhone').textContent).toContain(`Not measured yet: ${lost}`);
    const tests = PILOT_ITEMS.find((i) => i.key === 'alert.otherFarmSeen')!.notMeasured!;
    expect(box('alert.otherFarmSeen').textContent).toContain(`Not an alarm: ${tests}`);
    // Refused uploads are counted since T8: the old "not which farm's" sentence is gone.
    expect(box('alert.refusedWaiting').textContent).not.toContain("not which farm's");
    expect(box('alert.refusedWaiting').textContent).toContain('real count from the test app');
    // A part of a counted alert that cannot be counted says so beside the count.
    expect(box('alert.failedTwice').textContent).toContain('Uploads part: not measured: events are not being recorded.');
  });

  it('A_missing_reason_never_prints_zero', async () => {
    const a = answer();
    a.main = { ...a.main, strict: null, estimate: null, notMeasuredReason: 'pilot_rows_not_readable', farmsChecked: null, changedSinceSettled: null,
      lines: a.main.lines.map((l) => blank(l.key, 'pilot_rows_not_readable')) };
    a.tiles = a.tiles.map((t) => ({ ...t, count: null, of: null, assessed: null, notMeasuredReason: t.notMeasuredReason ?? 'some_new_code',
      lines: t.lines.map((l) => blank(l.key, 'some_new_code')) }));
    a.alertRows = a.alertRows.map((r) => ({ ...r, alerts: r.alerts.map((x) => ({ ...x, on: null, count: null, notMeasuredReason: x.notMeasuredReason ?? 'alert_rows_not_readable' })) }));
    const { container } = await shown(a);

    expect(container.querySelector('[data-figure]')).toBeNull();
    for (const v of container.querySelectorAll<HTMLElement>('[data-alert-value]')) {
      expect(['—', 'Tests'], v.dataset.alertValue).toContain(v.textContent);
    }
    const main = container.querySelector<HTMLElement>('[data-box="pilot.main"]')!;
    expect(main.textContent).toContain(`Not measured yet: ${PILOT_REASONS.pilot_rows_not_readable}`);
    for (const row of main.querySelectorAll<HTMLElement>('[data-main-lines] b')) expect(row.textContent).not.toMatch(/^0\b/);
    // A reason the page does not know fails closed to words that say so, never a zero.
    const unknown = reasonSentence('some_new_code');
    expect(pilotReason('some_new_code')).toBe(unknown);
    expect(container.querySelector<HTMLElement>('[data-box="pilot.farms"]')!.textContent).toContain(unknown);
    for (const t of container.querySelectorAll<HTMLElement>('[data-question] [data-box]')) {
      expect(t.textContent, t.dataset.box).toMatch(/Not measured|Not an alarm/);
    }
  });

  it('Tile_12_shows_whole_rupees_in_Indian_grouping_with_research_apart', async () => {
    const a = answer();
    a.tiles = a.tiles.map((t) => (t.number === 12
      ? tile(12, 'pilot.costPerFarm', {
        count: 123457,
        lines: [
          counted('monthCosts', 370371), counted('pilotFarms', 3), counted('perActiveFarm', 185186), counted('activeFarms', 2, 3),
          counted('perActiveAcre', 61729), counted('activeAcres', 6.5), counted('plotsWithoutArea', 1), counted('researchCosts', 250000),
        ],
      })
      : t));
    const { container } = await shown(a);
    const box = container.querySelector<HTMLElement>('[data-box="pilot.costPerFarm"]')!;
    expect(box.querySelector('[data-figure="pilot.costPerFarm"]')!.textContent).toContain('₹1,23,457 per farm this month');
    expect(box.textContent).toContain('₹1,85,186 per active farm · ₹61,729 per active acre · ₹2,50,000 one-off pilot research, kept apart');
    expect(box.querySelector('[data-cost-base]')!.textContent)
      .toBe('Farms active this month: 2 of 3 (67%) · their plots: 6.5 acres · 1 plot with no area, left out of the acres');
    expect(box.textContent).not.toContain('Not measured');
  });

  it('Tile_12_says_why_never_zero', async () => {
    const a = answer();
    a.tiles = a.tiles.map((t) => (t.number === 12
      ? tile(12, 'pilot.costPerFarm', {
        count: 3000,
        lines: [
          counted('monthCosts', 9000), counted('pilotFarms', 3), blank('perActiveFarm', 'no_active_farm_this_month'), counted('activeFarms', 0, 3),
          blank('perActiveAcre', 'no_active_farm_this_month'), counted('activeAcres', 0), counted('plotsWithoutArea', 0),
          blank('researchCosts', 'no_research_cost_this_month'),
        ],
      })
      : t));
    const { container } = await shown(a);
    const box = container.querySelector<HTMLElement>('[data-box="pilot.costPerFarm"]')!;
    expect(box.textContent).toContain('₹3,000 per farm this month');
    expect(box.textContent).toContain('₹— per active farm · ₹— per active acre · ₹— one-off pilot research, kept apart');
    expect(box.textContent).toContain(`Not measured yet: ${PILOT_REASONS.no_active_farm_this_month}`);
    expect(box.textContent).toContain(`Not measured yet: ${PILOT_REASONS.no_research_cost_this_month}`);
    expect(box.textContent).not.toMatch(/₹0(?![\d,])/);
  });

  it('Tile_12_with_nothing_entered_is_a_dash_never_zero', async () => {
    const { container } = await shown();
    const box = container.querySelector<HTMLElement>('[data-box="pilot.costPerFarm"]')!;
    expect(box.querySelector('[data-figure]')).toBeNull();
    expect(box.textContent).toContain('₹— per farm this month');
    expect(box.textContent).toContain("Not measured yet: counts once the month's costs are entered.");
    expect(box.textContent).not.toMatch(/₹0(?![\d,])/);
  });

  it('No_pilot_farm_yet_says_so', async () => {
    const a = answer();
    // Tiles 8 and 11 keep their own reasons; tile 12 shares the month's costs over the pilot farms, so it says there are none (T13).
    a.tiles = a.tiles.map((t) => (t.number === 8 || t.number === 11
      ? t : { ...t, count: null, of: null, assessed: null, notMeasuredReason: 'no_pilot_farm_yet', lines: [] }));
    const { container } = await shown(a);
    expect(container.querySelector<HTMLElement>('[data-box="pilot.farms"]')!.textContent)
      .toContain('Not measured yet: no farmer has joined with a pilot code yet.');
    const cost = container.querySelector<HTMLElement>('[data-box="pilot.costPerFarm"]')!;
    expect(cost.textContent).toContain('₹— per farm this month');
    expect(cost.textContent).toContain('Not measured yet: no farmer has joined with a pilot code yet.');
  });

  it('The_Today_list_shows_owner_due_status_and_what_happened', async () => {
    const { container } = await shown();
    const today = container.querySelector<HTMLElement>('[data-box="today.actions"]')!;
    const call = today.querySelector<HTMLElement>(`[data-today-item="alert.signInFailed/${FARM_A}"]`)!;
    expect(call.textContent).toContain('Call: sign-in code failed');
    expect(call.textContent).toContain('No owner yet');
    expect(await within(call).findByText('Mohite Farm')).toBeInTheDocument();
    const visit = today.querySelector<HTMLElement>(`[data-today-item="visit/${FARM_A}"]`)!;
    expect(visit.textContent).toContain('Visit: ready after 8 days of real use');
    expect(visit.textContent).toContain('Sunita');
    expect(visit.textContent).toContain('2026-12-15');
    expect(visit.textContent).toContain('Called, visiting Tuesday');
    // A count that cannot be made says why, not 0.
    const checks = today.querySelector<HTMLElement>('[data-today-count="researchCheckDue"]')!;
    expect(checks.textContent).toContain('—');
    expect(checks.textContent).toContain(PILOT_REASONS.release_checks_not_recorded_yet);
  });

  it('Tile_8_counts_checks_with_every_detail_right_and_shows_how_many_were_checked', async () => {
    const body = answer();
    body.tiles = body.tiles.map((t) => (t.number === 8
      ? tile(8, 'pilot.voiceChecked', {
        count: 3, of: 4,
        lines: [counted('checked', 4), counted('heardWrong', 1), counted('understoodWrong', 0), counted('added', 0), counted('missing', 0)],
      })
      : t));
    const { container } = await shown(body);
    const box = container.querySelector<HTMLElement>('[data-box="pilot.voiceChecked"]')!;
    expect(box.querySelector('[data-figure="pilot.voiceChecked"]')!.textContent).toContain('3 of 4 (75%)');
    const lines = box.querySelector<HTMLElement>('[data-voice-checks]')!;
    expect(lines.textContent).toContain('4 checked');
    expect(lines.textContent).toContain('heard wrong 1');
    expect(lines.textContent).toContain('understood wrong 0');
    expect(box.textContent).toContain('Team test recordings only');
    expect(box.textContent).not.toContain('Not measured');
  });

  it('Tile_8_says_why_when_the_voice_checks_cannot_be_read', async () => {
    const body = answer();
    body.tiles = body.tiles.map((t) => (t.number === 8 ? tile(8, 'pilot.voiceChecked', { notMeasuredReason: 'voice_checks_not_readable' }) : t));
    const { container } = await shown(body);
    const box = container.querySelector<HTMLElement>('[data-box="pilot.voiceChecked"]')!;
    expect(box.textContent).toContain(`Not measured yet: ${PILOT_REASONS.voice_checks_not_readable}`);
    expect(box.querySelector('[data-figure]')).toBeNull();
  });

  it('Banned_words_are_absent', async () => {
    const { container } = await shown();
    const text = container.textContent ?? '';
    for (const re of BANNED) expect([re.source, re.test(text)]).toEqual([re.source, false]);
    expect(EMOJI.test(text)).toBe(false);
    for (const words of Object.values(PILOT_REASONS)) {
      for (const re of BANNED) expect([words, re.test(words)]).toEqual([words, false]);
    }
  });

  it('An_answer_that_is_not_the_overview_draws_no_box', async () => {
    serve({ data: null, meta: {} });
    const { container } = renderWithProviders(<PilotOverviewPage />, { route: '/pilot' });
    expect(await screen.findByText(/Nothing on this page is a zero/, undefined, { timeout: 10_000 })).toBeInTheDocument();
    expect(container.querySelector('[data-box]')).toBeNull();
  });

  it('A_failed_read_draws_no_box_and_says_nothing_is_a_zero', async () => {
    serve({ title: 'boom' }, 500);
    const { container } = renderWithProviders(<PilotOverviewPage />, { route: '/pilot' });
    expect(await screen.findByText(/Nothing on this page is a zero/, undefined, { timeout: 10_000 })).toBeInTheDocument();
    expect(container.querySelector('[data-box]')).toBeNull();
  });
});
