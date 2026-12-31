import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import PilotOverviewPage from '@/pages/pilot/PilotOverviewPage';
import { GROUP_ORDER, NAV } from '@/app/nav';
import { PILOT_ITEMS, reasonSentence } from '@/features/mis/misItems';
import {
  PILOT_OVERVIEW_PATH, PILOT_REASONS, pilotReason,
  type PilotAlertBox, type PilotLine, type PilotOverview, type PilotTile,
} from '@/features/pilot/pilotOverview';
import { NEEDS_WRITE_TICK, NOT_ON_TEAM, TEAM_PEOPLE_PATH, dayText, type TeamPerson } from '@/features/pilot/teamRecords';
import { ModuleKeys } from '@/lib/moduleKeys';
import { todayActionText } from '@/features/pilot/PilotUi';
import { renderWithProviders } from '@/test/renderWithProviders';
import { installAdapter, type CapturedRequest, type StubbedAdapter } from '@/test/stubAdapter';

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
        { kind: 'researchCheckDue', count: null, notMeasuredReason: 'change_log_not_readable', farmsNotReadable: 0 },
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

/** The founder's seat: reads company numbers and holds the Visits write tick the Today buttons need. */
const SCOPE = {
  outcome: 'Resolved',
  scope: {
    userId: 'u0000000-0000-0000-0000-0000000000aa', orgId: 'o1', orgType: 'Platform', orgRole: 'Owner', isPlatformAdmin: true,
    modules: [
      { key: ModuleKeys.MetricsNsm, canRead: true, canExport: false, canWrite: false },
      { key: ModuleKeys.VisitsMine, canRead: true, canExport: false, canWrite: true },
    ],
  },
  memberships: [],
};

function serve(body: unknown, status = 200) {
  stub = installAdapter(async (req) => {
    if (req.url.includes(PILOT_OVERVIEW_PATH)) return { status, data: body };
    if (req.url.includes('/me/scope')) return { status: 200, data: SCOPE };
    if (req.url.includes(TEAM_PEOPLE_PATH)) return { status: 200, data: { people: TEAM } };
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

  it('The_Today_list_shows_who_and_a_readable_due_day_and_one_button', async () => {
    const { container } = await shown();
    const today = container.querySelector<HTMLElement>('[data-box="today.actions"]')!;
    // T14 picture (15 Dec): What to do / Farm / Who / Due / button; no Status column.
    expect([...today.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual(['What to do', 'Farm', 'Who', 'Due', 'Buttons']);
    expect(today.textContent).toContain('Every item has someone and a day');
    const call = today.querySelector<HTMLElement>(`[data-today-item="alert.signInFailed/${FARM_A}"]`)!;
    expect(call.textContent).toContain('Call: sign-in code failed');
    expect(call.querySelector('[data-who]')!.textContent).toBe('Nobody yet');
    expect(within(call).getByRole('button', { name: 'Take' })).toBeInTheDocument();
    expect(within(call).getByRole('button', { name: 'Not needed' })).toBeInTheDocument();
    expect(await within(call).findByText('Mohite Farm')).toBeInTheDocument();
    const visit = today.querySelector<HTMLElement>(`[data-today-item="visit/${FARM_A}"]`)!;
    expect(visit.textContent).toContain('Visit: ready after 8 days of real use');
    await waitFor(() => expect(visit.querySelector('[data-who]')!.textContent).toBe('Sunita'));
    expect(visit.querySelector('[data-due]')!.textContent).toBe('Tue, 15 Dec');
    expect(within(visit).getByRole('button', { name: 'Done' })).toBeInTheDocument();
    expect(today.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    // A count that cannot be made says why, not 0.
    const checks = today.querySelector<HTMLElement>('[data-today-count="researchCheckDue"]')!;
    expect(checks.textContent).toContain('—');
    expect(checks.textContent).toContain(PILOT_REASONS.change_log_not_readable);
  });

  it('A_voice_check_after_a_release_names_the_release', () => {
    const base = answer().today.items[0];
    const item = { ...base, kind: 'researchCheckDue' as const, source: 'check.voice', farmId: null };
    expect(todayActionText({ ...item, releaseName: '1.0.18-test' })).toBe('Check: voice after version 1.0.18-test');
    expect(todayActionText({ ...item, releaseName: 'typed entry' })).toBe('Check: voice after a release (typed entry)');
    expect(todayActionText({ ...item, releaseName: null })).toBe('Check: voice after a release');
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

// ── T14: the Today buttons (picture of 15 Dec, screen 1) ─────────────────────

const ME = 'c3a6e000-0000-0000-0000-0000000000aa';
const TEAM: TeamPerson[] = [
  { personId: OWNER, displayName: 'Sunita', isYou: false },
  { personId: ME, displayName: 'Ravi', isYou: true },
];

type Answer = { status: number; data: unknown };

/**
 * The overview, the team people and the farm names; a POST to /actions answers with `onPost` (201 by default). `people` may be
 * an answer of its own (a failed read) or a promise that never settles (still reading); `reads` answers the overview reads
 * after the first (the list read again after a save); `scope` is the signed-in seat.
 */
function serveToday(
  people: TeamPerson[] | (() => Answer | Promise<Answer>) = TEAM,
  onPost: (req: CapturedRequest) => Answer | Promise<Answer> = () => ({ status: 201, data: {} }),
  { body = todayAnswer(), reads, scope = SCOPE }: {
    body?: PilotOverview; reads?: () => Promise<Answer>; scope?: unknown;
  } = {},
) {
  let overviewReads = 0;
  stub = installAdapter(async (req) => {
    if (req.method === 'post' && req.url.includes('/admin/pilot/actions')) return onPost(req);
    if (req.url.includes('/me/scope')) return { status: 200, data: scope };
    if (req.url.includes(PILOT_OVERVIEW_PATH)) {
      overviewReads += 1;
      return overviewReads > 1 && reads ? reads() : { status: 200, data: body };
    }
    if (req.url.includes(TEAM_PEOPLE_PATH)) return typeof people === 'function' ? people() : { status: 200, data: { people } };
    if (req.url.includes('/farms/contacts')) return { status: 200, data: [{ farmId: FARM_A, name: 'Mohite Farm', ownerPhone: '**redacted**' }] };
    return { status: 200, data: { data: null, meta: { source: 'live', window: '', lastRefreshedUtc: null, ttlSeconds: 0 } } };
  });
  return stub;
}

/** The overview the Today tests read: the first item (nobody has it) is due on Wed, 16 Dec. */
function todayAnswer(): PilotOverview {
  const body = answer();
  body.today.items[0] = { ...body.today.items[0], due: '2026-12-16' };
  return body;
}

/** The founder (the Platform Owner seat): one entry first, no person id. */
const FOUNDER: TeamPerson = { personId: null, displayName: 'Example: Founder name', isYou: false, isFounder: true };

/** The page and one Today row; with `ready`, once the seat is read and the row's buttons can be pressed. */
async function todayRow(itemKey: string, ready = true) {
  renderWithProviders(<PilotOverviewPage />, { route: '/pilot' });
  await screen.findByText(/^Read from the test app: \d/, undefined, { timeout: 10_000 });
  const row = document.querySelector<HTMLElement>(`[data-today-item="${itemKey}"]`)!;
  if (ready) await waitFor(() => expect(row.querySelector('button:not([disabled])')).not.toBeNull());
  return row;
}

const posts = (s: StubbedAdapter) => s.requests.filter((r) => r.method === 'post');
const overviewReads = (s: StubbedAdapter) => s.requests.filter((r) => r.method === 'get' && r.url.includes(PILOT_OVERVIEW_PATH));
const TAKE_KEY = `alert.signInFailed/${FARM_A}`;
const DONE_KEY = `visit/${FARM_A}`;

describe('the Today buttons (plan v2 T14, picture of 15 Dec)', () => {
  it('Take_is_one_tap_owned_by_my_team_row_and_due_on_the_items_own_day', async () => {
    const s = serveToday();
    const row = await todayRow(TAKE_KEY);
    await waitFor(() => expect(s.requests.some((r) => r.url.includes(TEAM_PEOPLE_PATH))).toBe(true));
    await userEvent.click(within(row).getByRole('button', { name: 'Take' }));

    await waitFor(() => expect(posts(s)).toHaveLength(1));
    expect(posts(s)[0].body).toEqual({
      itemKey: TAKE_KEY, farmId: FARM_A, ownerPersonId: ME, ownerIsFounder: false, dueDate: '2026-12-16', status: 'open',
    });
    // The list is read again after the save (a taken item then shows Done, a closed one leaves).
    await waitFor(() => expect(overviewReads(s)).toHaveLength(2));
  });

  it('Take_without_my_own_team_row_is_refused_and_never_given_to_another_person', async () => {
    const s = serveToday(TEAM.map((p) => ({ ...p, isYou: false })));
    const row = await todayRow(TAKE_KEY);
    await waitFor(() => expect(s.requests.some((r) => r.url.includes(TEAM_PEOPLE_PATH))).toBe(true));
    await userEvent.click(within(row).getByRole('button', { name: 'Take' }));

    expect(await screen.findByText(NOT_ON_TEAM)).toBeInTheDocument();
    expect(NOT_ON_TEAM).toBe('You are not on the team list yet. Ask the founder to add you in People and access.');
    expect(posts(s)).toHaveLength(0);
  });

  it('Done_needs_what_happened_and_posts_done_with_the_items_owner_and_due', async () => {
    const s = serveToday();
    const row = await todayRow(DONE_KEY);
    await userEvent.click(within(row).getByRole('button', { name: 'Done' }));
    const box = document.querySelector<HTMLElement>('[data-close-box="done"]')!;
    expect(within(box).getByText('Done')).toBeInTheDocument();
    const words = within(box).getByLabelText('What happened');
    expect(words).toHaveAttribute('maxlength', '500');
    expect(words).toHaveAttribute('placeholder', 'Short is fine.');

    await userEvent.click(within(box).getByRole('button', { name: 'Save' }));
    expect(within(box).getByRole('status').textContent).toBe('Say what happened before marking it done.');
    expect(posts(s)).toHaveLength(0);

    await userEvent.type(words, 'Visited, the owner used the voice diary.');
    await userEvent.click(within(box).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posts(s)).toHaveLength(1));
    expect(posts(s)[0].body).toEqual({
      itemKey: DONE_KEY, farmId: FARM_A, ownerPersonId: OWNER, ownerIsFounder: false, dueDate: '2026-12-15', status: 'done',
      resolution: 'Visited, the owner used the voice diary.',
    });
  });

  it('Not_needed_needs_why_and_posts_dropped_as_my_own_step_on_an_item_nobody_has', async () => {
    const s = serveToday();
    const row = await todayRow(TAKE_KEY);
    await waitFor(() => expect(s.requests.some((r) => r.url.includes(TEAM_PEOPLE_PATH))).toBe(true));
    await userEvent.click(within(row).getByRole('button', { name: 'Not needed' }));
    const box = document.querySelector<HTMLElement>('[data-close-box="dropped"]')!;
    expect(within(box).getByText('Not needed')).toBeInTheDocument();
    const why = within(box).getByLabelText('Why');
    expect(why).toHaveAttribute('placeholder', 'For example: the farmer called back.');

    await userEvent.type(why, '   ');
    await userEvent.click(within(box).getByRole('button', { name: 'Save' }));
    expect(within(box).getByRole('status').textContent).toBe('Say why it is not needed before saving.');
    expect(posts(s)).toHaveLength(0);

    await userEvent.type(why, 'The farmer called back.');
    await userEvent.click(within(box).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posts(s)).toHaveLength(1));
    expect(posts(s)[0].body).toMatchObject({
      itemKey: TAKE_KEY, ownerPersonId: ME, ownerIsFounder: false, dueDate: '2026-12-16', status: 'dropped', resolution: 'The farmer called back.',
    });
  });

  it('A_refusal_shows_the_servers_plain_words_never_a_code', async () => {
    serveToday(TEAM, () => ({ status: 400, data: { code: 'pilot.owner_not_on_team', message: 'The owner must be a person on the team.' } }));
    const row = await todayRow(TAKE_KEY);
    await waitFor(() => expect(stub!.requests.some((r) => r.url.includes(TEAM_PEOPLE_PATH))).toBe(true));
    await userEvent.click(within(row).getByRole('button', { name: 'Take' }));
    const said = await screen.findByRole('alert');
    expect(said.textContent).toBe('The owner must be a person on the team.');
    expect(document.body.textContent).not.toContain('pilot.owner_not_on_team');
  });

  it('A_refusal_whose_words_carry_a_code_is_said_plainly', async () => {
    serveToday(TEAM, () => ({ status: 409, data: { code: 'pilot.action_item_changed', message: 'pilot.action_item_changed' } }));
    const row = await todayRow(TAKE_KEY);
    await waitFor(() => expect(stub!.requests.some((r) => r.url.includes(TEAM_PEOPLE_PATH))).toBe(true));
    await userEvent.click(within(row).getByRole('button', { name: 'Take' }));
    const said = await screen.findByRole('alert');
    expect(said.textContent).toBe('Someone changed this just now. Nothing was saved; reload and try again.');
    expect(document.body.textContent).not.toContain('pilot.action_item_changed');
    expect(said.textContent).not.toMatch(/\b[a-z]+(?:[._][a-z0-9]+)+\b/);
  });

  it('A_farm_whose_name_cannot_be_read_says_Open_farm_and_links_to_its_page_never_its_id', async () => {
    const FARM_B = 'bbbbbbbb-0000-0000-0000-00000000000b';
    const body = answer();
    body.today.items = [{ ...body.today.items[0], itemKey: `alert.signInFailed/${FARM_B}`, farmId: FARM_B }];
    stub = installAdapter(async (req) => {
      if (req.url.includes(PILOT_OVERVIEW_PATH)) return { status: 200, data: body };
      if (req.url.includes(TEAM_PEOPLE_PATH)) return { status: 200, data: { people: TEAM } };
      if (req.url.includes('/farms/contacts')) return { status: 200, data: [] };
      return { status: 200, data: { data: null, meta: { source: 'live', window: '', lastRefreshedUtc: null, ttlSeconds: 0 } } };
    });
    const row = await todayRow(`alert.signInFailed/${FARM_B}`, false);
    const link = await within(row).findByRole('link', { name: 'Open farm' });
    expect(link).toHaveAttribute('href', `/farmer-health/${FARM_B}`);
    expect(row.textContent).not.toContain(FARM_B.slice(0, 8));
  });

  // ── review fixes of 15 Dec ──────────────────────────────────────────────────

  it('The_founder_takes_as_the_founder_with_no_person_id_and_Not_needed_on_an_item_nobody_has_is_the_founders_step', async () => {
    const s = serveToday([{ ...FOUNDER, isYou: true }, ...TEAM.map((p) => ({ ...p, isYou: false }))]);
    const row = await todayRow(TAKE_KEY);
    await waitFor(() => expect(s.requests.some((r) => r.url.includes(TEAM_PEOPLE_PATH))).toBe(true));
    await userEvent.click(within(row).getByRole('button', { name: 'Take' }));
    await waitFor(() => expect(posts(s)).toHaveLength(1));
    expect(posts(s)[0].body).toEqual({
      itemKey: TAKE_KEY, farmId: FARM_A, ownerPersonId: null, ownerIsFounder: true, dueDate: '2026-12-16', status: 'open',
    });
    expect(document.body.textContent).not.toContain(NOT_ON_TEAM);

    await waitFor(() => expect(within(row).getByRole('button', { name: 'Not needed' })).toBeEnabled());
    await userEvent.click(within(row).getByRole('button', { name: 'Not needed' }));
    await userEvent.type(within(document.querySelector<HTMLElement>('[data-close-box="dropped"]')!).getByLabelText('Why'), 'Not ours.');
    await userEvent.click(within(document.querySelector<HTMLElement>('[data-close-box="dropped"]')!).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posts(s)).toHaveLength(2));
    expect(posts(s)[1].body).toMatchObject({ ownerPersonId: null, ownerIsFounder: true, status: 'dropped' });
  });

  it('An_item_the_founder_has_says_You_to_the_founder_and_the_founders_name_to_others_and_Done_keeps_the_founder', async () => {
    const body = todayAnswer();
    body.today.items[1] = { ...body.today.items[1], ownerPersonId: null, ownerIsFounder: true, ownerName: 'Example: Founder name' };

    const s = serveToday([{ ...FOUNDER, isYou: true }, ...TEAM.map((p) => ({ ...p, isYou: false }))], undefined, { body });
    const row = await todayRow(DONE_KEY);
    await waitFor(() => expect(row.querySelector('[data-who]')!.textContent).toBe('You'));
    await userEvent.click(within(row).getByRole('button', { name: 'Done' }));
    const box = document.querySelector<HTMLElement>('[data-close-box="done"]')!;
    await userEvent.type(within(box).getByLabelText('What happened'), 'Visited.');
    await userEvent.click(within(box).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posts(s)).toHaveLength(1));
    expect(posts(s)[0].body).toEqual({
      itemKey: DONE_KEY, farmId: FARM_A, ownerPersonId: null, ownerIsFounder: true, dueDate: '2026-12-15', status: 'done', resolution: 'Visited.',
    });
    cleanup();
    s.restore();

    serveToday([FOUNDER, ...TEAM], undefined, { body });
    const other = await todayRow(DONE_KEY);
    await waitFor(() => expect(other.querySelector('[data-who]')!.textContent).toBe('Example: Founder name'));
  });

  it('A_second_tap_sends_nothing_and_the_row_stays_off_until_the_list_is_read_again', async () => {
    let answerPost: (a: Answer) => void = () => {};
    let answerRead: (a: Answer) => void = () => {};
    const s = serveToday(
      TEAM,
      () => new Promise<Answer>((r) => { answerPost = r; }),
      { reads: () => new Promise<Answer>((r) => { answerRead = r; }) },
    );
    const row = await todayRow(TAKE_KEY);
    await waitFor(() => expect(s.requests.some((r) => r.url.includes(TEAM_PEOPLE_PATH))).toBe(true));
    const take = within(row).getByRole('button', { name: 'Take' });
    await waitFor(() => expect(take).toBeEnabled());

    // Two taps before the screen redraws: one post.
    fireEvent.click(take);
    fireEvent.click(take);
    await waitFor(() => expect(posts(s)).toHaveLength(1));
    expect(take).toBeDisabled();
    expect(within(row).getByRole('button', { name: 'Not needed' })).toBeDisabled();
    await userEvent.click(take);
    expect(posts(s)).toHaveLength(1);

    // Saved: still off while the list is being read again.
    answerPost({ status: 201, data: {} });
    await waitFor(() => expect(overviewReads(s)).toHaveLength(2));
    expect(take).toBeDisabled();
    expect(posts(s)).toHaveLength(1);

    answerRead({ status: 200, data: todayAnswer() });
    await waitFor(() => expect(within(document.querySelector<HTMLElement>(`[data-today-item="${TAKE_KEY}"]`)!)
      .getByRole('button', { name: 'Take' })).toBeEnabled());
    expect(posts(s)).toHaveLength(1);
  });

  it('A_step_that_repeats_where_the_item_stands_is_said_plainly_and_the_list_is_read_again', async () => {
    const s = serveToday(TEAM, () => ({
      status: 409,
      data: { code: 'pilot.action_no_change', message: 'This item already stands like this, so nothing was saved. The list now shows it as it is.' },
    }));
    const row = await todayRow(TAKE_KEY);
    await waitFor(() => expect(s.requests.some((r) => r.url.includes(TEAM_PEOPLE_PATH))).toBe(true));
    await userEvent.click(within(row).getByRole('button', { name: 'Take' }));
    expect((await screen.findByRole('alert')).textContent)
      .toBe('This item already stands like this, so nothing was saved. The list now shows it as it is.');
    await waitFor(() => expect(overviewReads(s)).toHaveLength(2));
  });

  it('While_the_team_list_is_being_read_or_could_not_be_read_Who_says_a_dash_never_a_name', async () => {
    serveToday(() => ({ status: 500, data: {} }));
    let visit = await todayRow(DONE_KEY);
    await waitFor(() => expect(stub!.requests.some((r) => r.url.includes(TEAM_PEOPLE_PATH))).toBe(true));
    await waitFor(() => expect(visit.querySelector('[data-who]')!.textContent).toBe('—'));
    expect(document.body.textContent).not.toContain('Not on the team list now');
    expect(visit.textContent).not.toContain('Sunita');
    cleanup();
    stub!.restore();

    // Still reading: a dash too (a name could be "You").
    serveToday(() => new Promise<Answer>(() => {}));
    visit = await todayRow(DONE_KEY);
    expect(visit.querySelector('[data-who]')!.textContent).toBe('—');
  });

  it('Without_the_Visits_write_tick_every_button_is_off_and_one_line_says_why', async () => {
    const noTick = { ...SCOPE, scope: { ...SCOPE.scope, modules: [SCOPE.scope.modules[0]] } };
    const s = serveToday(TEAM, undefined, { scope: noTick });
    const row = await todayRow(TAKE_KEY, false);
    const today = document.querySelector<HTMLElement>('[data-box="today.actions"]')!;
    await waitFor(() => expect(today.querySelectorAll('[data-write-tick-note]')).toHaveLength(1));
    expect(today.querySelector('[data-write-tick-note]')!.textContent).toBe(NEEDS_WRITE_TICK);
    expect(NEEDS_WRITE_TICK).toBe('Saving needs the Visits write tick. Ask the founder in People and access.');
    for (const b of within(today).getAllByRole('button', { name: /^(Take|Done|Not needed)$/ })) expect(b).toBeDisabled();
    await userEvent.click(within(row).getByRole('button', { name: 'Take' }));
    expect(posts(s)).toHaveLength(0);
  });

  it('Which_farms_under_an_alert_shows_the_name_or_Open_farm_never_a_piece_of_the_id', async () => {
    const FARM_B = 'bbbbbbbb-0000-0000-0000-00000000000b';
    const body = answer();
    body.alertRows[1].alerts[0] = { ...body.alertRows[1].alerts[0], count: 2, farms: [FARM_A, FARM_B] };
    const { container } = await shown(body);
    const box = container.querySelector<HTMLElement>('[data-box="alert.signInFailed"]')!;
    await userEvent.click(within(box).getByText('Which farms'));
    const list = box.querySelector<HTMLElement>('details ul')!;
    expect(await within(list).findByText('Mohite Farm')).toBeInTheDocument();
    expect(within(list).getByRole('link', { name: 'Open farm' })).toHaveAttribute('href', `/farmer-health/${FARM_B}`);
    expect(box.textContent).not.toContain(FARM_B.slice(0, 8));
  });

  it('Dates_read_like_Tue_16_Dec_never_ISO', () => {
    expect(dayText('2026-12-16')).toBe('Wed, 16 Dec');
    expect(dayText('2026-12-15')).toBe('Tue, 15 Dec');
    expect(dayText('2027-01-01')).toBe('Fri, 1 Jan');
    expect(dayText(null)).toBe('—');
    expect(dayText('not a day')).toBe('—');
  });
});
