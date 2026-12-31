/**
 * PILOT OVERVIEW — the answer of `GET /shramsafal/admin/pilot/overview` (pilot measurement plan v2, frozen 11 Dec 2026, T10)
 * and the words the page says for it.
 *
 * Every box prints a real count or "Not measured yet:" and the server's reason. A reason code this page does not know fails
 * closed to a sentence that says so; it never turns into a zero. The box names and their notes are the register's
 * (`PILOT_ITEMS`, plan §5); the reason sentences below are the plan's own words where §5 has them.
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { adminApi } from '@/lib/api';
import { useOrgKey } from '@/lib/orgQuery';
import { PILOT_ITEMS, reasonSentence } from '@/features/mis/misItems';

export const PILOT_OVERVIEW_PATH = '/shramsafal/admin/pilot/overview';

export interface PilotLine {
  key: string;
  value: number | null;
  of: number | null;
  notMeasuredReason: string | null;
}

export interface PilotMain {
  strict: number | null;
  estimate: number | null;
  notMeasuredReason: string | null;
  weekStart: string;
  eligibleFarms: number | null;
  farmsChecked: number | null;
  settled: boolean;
  changedSinceSettled: number | null;
  testGoalDays: number;
  lines: PilotLine[];
}

export interface PilotTile {
  number: number;
  key: string;
  count: number | null;
  of: number | null;
  assessed: number | null;
  notMeasuredReason: string | null;
  lines: PilotLine[];
}

export interface PilotAlertBox {
  key: string;
  shows: 'counted' | 'notMeasured' | 'provenByTests';
  on: boolean | null;
  count: number | null;
  farms: string[];
  farmsNotReadable: number;
  notMeasuredReason: string | null;
  partsNotMeasured: Record<string, string>;
}

export interface PilotAlertRow {
  row: 'trustBroken' | 'farmerStuck' | 'friction';
  alerts: PilotAlertBox[];
}

export type PilotTodayKind = 'urgentProblem' | 'farmerToContact' | 'readyForVisit' | 'followUpDue' | 'researchCheckDue';

export interface PilotTodayItem {
  itemKey: string;
  kind: PilotTodayKind;
  source: string;
  farmId: string | null;
  /** The team person who owns the item; null when nobody has it yet or when the founder has it (`ownerIsFounder`). */
  ownerPersonId: string | null;
  /** T14 (the CTO's decision of 15 Dec): the founder has the item (the founder has no team row, so no person id). */
  ownerIsFounder?: boolean;
  /** The owner's name (the founder's display name when the founder has it), or null. */
  ownerName: string | null;
  due: string | null;
  status: string;
  whatHappened: string | null;
  latestActionId: string | null;
  /** T14 (15 Dec): the release a voice check after a release is about (its app version, else e.g. "typed entry"); null on every other item. */
  releaseName?: string | null;
}

export interface PilotTodayCount {
  kind: PilotTodayKind;
  count: number | null;
  notMeasuredReason: string | null;
  farmsNotReadable: number;
}

export interface PilotToday {
  notMeasuredReason: string | null;
  counts: PilotTodayCount[];
  items: PilotTodayItem[];
}

export interface PilotOverview {
  main: PilotMain;
  today: PilotToday;
  tiles: PilotTile[];
  alertRows: PilotAlertRow[];
  countedAtUtc: string;
  settledAtUtc: string;
}

/** An answer without every part fails closed (the page says it could not be counted), never draws a box from nothing. */
export function isPilotOverview(x: unknown): x is PilotOverview {
  if (typeof x !== 'object' || x === null) return false;
  const o = x as Record<string, unknown>;
  const main = o.main as Record<string, unknown> | null | undefined;
  const today = o.today as Record<string, unknown> | null | undefined;
  return typeof main === 'object' && main !== null && Array.isArray(main.lines)
    && typeof today === 'object' && today !== null && Array.isArray(today.counts) && Array.isArray(today.items)
    && Array.isArray(o.tiles) && Array.isArray(o.alertRows) && typeof o.countedAtUtc === 'string';
}

/** Counted live on each load (one cross-farm audit row each time): loaded once per visit, refreshed only on request. */
export function usePilotOverview({ enabled = true }: { enabled?: boolean } = {}): UseQueryResult<PilotOverview> {
  const org = useOrgKey();
  return useQuery<PilotOverview>({
    enabled,
    queryKey: ['pilot', 'overview', org],
    queryFn: async () => {
      const { data } = await adminApi.get<unknown>(PILOT_OVERVIEW_PATH);
      if (!isPilotOverview(data)) throw new Error('The pilot answer did not have the expected shape.');
      return data;
    },
    staleTime: Infinity,
    gcTime: 1_800_000,
    refetchInterval: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: 0,
  });
}

/**
 * THE ONE RULE for "a pilot farmer to contact" (founder, 31 Dec 2026: Home and Pilot Overview must never disagree). The server's
 * Today list decides who; both pages read the same cached answer (`usePilotOverview`) through this function, so a farmer the
 * Overview asks the team to call is on Home's call list too, and Home can say "No farm to call today" only when this is empty.
 */
export interface PilotFarmersToContact {
  items: PilotTodayItem[];
  /** Why nobody can be listed at all (a server reason code), or null. */
  notMeasuredReason: string | null;
  /** Farmer-stuck checks the server could not finish, in whole or in part: a farmer may be missing (P4). */
  uncounted: PilotAlertBox[];
}

export function pilotFarmersToContact(overview: PilotOverview): PilotFarmersToContact {
  const count = overview.today.counts.find((c) => c.kind === 'farmerToContact');
  const notMeasuredReason = overview.today.notMeasuredReason ?? count?.notMeasuredReason ?? null;
  return {
    items: overview.today.items.filter((i) => i.kind === 'farmerToContact'),
    notMeasuredReason,
    uncounted: notMeasuredReason !== null ? [] : overview.alertRows
      .filter((r) => r.row === 'farmerStuck')
      .flatMap((r) => r.alerts)
      .filter((a) => a.shows !== 'provenByTests'
        && (a.on === null || a.farmsNotReadable > 0 || Object.keys(a.partsNotMeasured).length > 0)),
  };
}

const NAME_OF_CHECK: ReadonlyMap<string, string> = new Map(PILOT_ITEMS.map((i) => [i.key, i.name]));

/** Why a pilot farmer should be called, in the register's own words ("No first record yet"). */
export function contactReason(item: PilotTodayItem): string {
  return NAME_OF_CHECK.get(item.source) ?? 'Needs a call, see Pilot Overview';
}

/** "Not fully counted yet: App crashed.", or null when every farmer-stuck check was counted. */
export function uncountedContactChecks(uncounted: PilotAlertBox[]): string | null {
  if (uncounted.length === 0) return null;
  return `Not fully counted yet: ${uncounted.map((a) => NAME_OF_CHECK.get(a.key) ?? 'one more check').join(', ')}.`;
}

/**
 * Why a pilot box shows no number, after "Not measured yet:". The §5 words where the register has them (events not recorded,
 * a record lost on a phone, the cross-farm tests, no payments, voice checks, costs); plain words for the reasons the reading
 * itself gives.
 */
export const PILOT_REASONS: Readonly<Record<string, string>> = {
  events_not_recorded: 'events are not being recorded.',
  lost_on_phone_not_seen: 'our system cannot see a record that never left the phone.',
  proven_by_tests: 'the cross-farm tests must pass on every build; no alarm is not proof.',
  no_payments_in_pilot: 'no payments in the pilot.',
  voice_checks_not_readable: "the team's voice checks could not be read just now. This is not a zero.",
  voice_checks_not_entered:
    "counts once voice checks are entered; farmers' own recordings wait for the legal check of the consent notice.",
  costs_not_entered: "counts once the month's costs are entered.",
  checks_not_recorded_yet: 'counts once farm starting profiles and voice checks are entered.',
  change_log_not_readable: 'the change log could not be read just now. This is not a zero.',
  starting_profiles_not_readable: "the farms' starting profiles could not be read just now. This is not a zero.",
  no_test_accounts_listed:
    'test, staff and demo accounts are not listed yet, so pilot farmers cannot be told apart from our own phones.',
  no_pilot_farm_yet: 'no farmer has joined with a pilot code yet.',
  no_farm_started_by_monday: "no pilot farm had started by last week's Monday.",
  no_farm_old_enough: 'no pilot farm is old enough to count this yet.',
  no_farm_assessed: 'no farm has been assessed by our team yet.',
  no_job_noted: 'our team noted no farm jobs in the last 14 days.',
  no_recording_in_window: 'no voice recording from the last 7 days is more than a day old yet.',
  no_samples: 'no voice recording in this period finished with a time to average.',
  farms_not_readable: 'some pilot farms could not be read, so this is not counted. This is not a zero.',
  pilot_rows_not_readable: 'the pilot codes or farms could not be read just now. This is not a zero.',
  work_rows_not_readable: "the farms' records could not be read just now. This is not a zero.",
  alert_rows_not_readable: 'the sign-in codes, money entries or crash reports could not be read just now. This is not a zero.',
  event_store_not_readable: "the app's event store could not be checked just now. This is not a zero.",
  research_events_not_readable: "the team's research events could not be read just now. This is not a zero.",
  actions_not_readable: 'the Today items or the team list could not be read just now.',
  invitations_not_readable: "the farm's personal invitations could not be read just now. This is not a zero.",
  refused_uploads_not_readable: 'the refused uploads could not be read just now. This is not a zero.',
  alerts_not_measured: 'some alerts in the first two rows are not measured, so no farm can be called fine.',
  not_counted_yet: 'not counted yet.',
  costs_not_readable: "the team's monthly costs could not be read just now. This is not a zero.",
  plots_not_readable: "the farms' plots could not be read just now. This is not a zero.",
  no_active_farm_this_month: 'no pilot farm has used the app on any day this month yet.',
  no_plot_area: 'no plot of the farms active this month has an area yet, so there is nothing to share the cost over.',
  no_research_cost_this_month: 'no one-off research cost is entered for this month.',
};

/** The words after the prefix for any reason code; an unknown code says so (fails closed, never a zero). */
export function pilotReason(code: string | null): string {
  if (code !== null && Object.prototype.hasOwnProperty.call(PILOT_REASONS, code)) return PILOT_REASONS[code];
  return reasonSentence(code);
}

/** "Not measured:" for the two that are not a matter of time (§5, T21); "Not an alarm:" for the tests box; else "Not measured yet:". */
export function pilotReasonPrefix(code: string | null): string {
  if (code === 'proven_by_tests') return 'Not an alarm:';
  if (code === 'no_payments_in_pilot' || code === 'events_not_recorded') return 'Not measured:';
  return 'Not measured yet:';
}

/** The main number's lines, in the picture's order, with the plan's "phone time missing or doubtful" line (T7, §3). */
export const MAIN_LINE_LABELS: Readonly<Record<string, string>> = {
  farmDaysWeKnow: 'Farm-days we know',
  afterAppReminder: 'of them, after an app reminder',
  confirmedByAnotherPerson: 'of them, confirmed by another person',
  farmDaysSeem: 'Farm-days that seem on their own (in the estimate)',
  farmerLed: 'With a small tip or our reminder (farmer-led, not counted)',
  stepByStepOrEnteredByOurTeam: 'Step-by-step help or entered by our team (left out)',
  notKnown: 'Not known (left out)',
  noFarmWork: 'No farm work (not missed)',
  joinedThisWeek: 'Farms that joined during the week (shown apart)',
  phoneTimeMissingOrDoubtful: 'Phone time missing or doubtful (server time used)',
};

export const TODAY_COUNT_LABELS: Readonly<Record<PilotTodayKind, string>> = {
  urgentProblem: 'Urgent problems',
  farmerToContact: 'Farmers to contact',
  readyForVisit: 'Farms ready for a visit (8 to 10 days of real use)',
  followUpDue: 'Follow-ups due',
  researchCheckDue: 'Research checks due',
};

export const ALERT_ROW_TITLES: Readonly<Record<PilotAlertRow['row'], { title: string; when: string }>> = {
  trustBroken: { title: 'Trust broken', when: 'act now' },
  farmerStuck: { title: 'Farmer stuck', when: 'today' },
  friction: { title: 'Friction', when: 'this week' },
};

/** "n of m (p%)": the count always beside the share. */
export function share(count: number, of: number): string {
  const pct = of === 0 ? null : Math.round((count / of) * 100);
  return pct === null ? `${count} of ${of}` : `${count} of ${of} (${pct}%)`;
}

/** Whole rupees with Indian digit grouping (1,23,456): the team's own cost on tile 12, never a price. */
export function rupees(value: number): string {
  return Math.round(value).toLocaleString('en-IN', { maximumFractionDigits: 0 });
}

/** Acres as the plots store them: at most two decimals, Indian digit grouping. */
export function acres(value: number): string {
  return value.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

/** A per-farm figure: one decimal, no trailing ".0" noise kept (2.0 is "2.0" so the reader sees it is an average). */
export function perFarm(value: number): string {
  return value.toFixed(1);
}
