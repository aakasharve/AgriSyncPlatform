import type { PilotAlertBox, PilotOverview, PilotTodayItem } from '@/features/pilot/pilotOverview';

/** A counted alert with nobody on it; `over` changes what the test is about. */
export function pilotAlert(key: string, over: Partial<PilotAlertBox> = {}): PilotAlertBox {
  return { key, shows: 'counted', on: false, count: 0, farms: [], farmsNotReadable: 0, notMeasuredReason: null, partsNotMeasured: {}, ...over };
}

/** One "Farmers to contact" item of the Today list, as the server raises it from an open farmer-stuck alert. */
export function toContactItem(source: string, farmId: string | null, over: Partial<PilotTodayItem> = {}): PilotTodayItem {
  return {
    itemKey: `${source}/${farmId ?? 'none'}`, kind: 'farmerToContact', source, farmId, ownerPersonId: null, ownerName: null,
    due: null, status: 'open', whatHappened: null, latestActionId: null, ...over,
  };
}

const FARMER_STUCK = ['alert.signInFailed', 'alert.failedTwice', 'alert.noFirstRecord', 'alert.crash'];

/** A real Pilot Overview answer in which only the farmers to contact matter; with no items, nobody has to be called. */
export function pilotAnswer(
  items: PilotTodayItem[] = [],
  { notMeasuredReason = null, alerts = {} }: { notMeasuredReason?: string | null; alerts?: Record<string, Partial<PilotAlertBox>> } = {},
): PilotOverview {
  return {
    main: {
      strict: null, estimate: null, notMeasuredReason: 'no_pilot_farm_yet', weekStart: '2026-08-31', eligibleFarms: 0, farmsChecked: 0,
      settled: false, changedSinceSettled: 0, testGoalDays: 4, lines: [],
    },
    today: {
      notMeasuredReason,
      counts: [{ kind: 'farmerToContact', count: notMeasuredReason ? null : items.length, notMeasuredReason, farmsNotReadable: 0 }],
      items,
    },
    alertRows: [{ row: 'farmerStuck', alerts: FARMER_STUCK.map((key) => pilotAlert(key, alerts[key])) }],
    tiles: [],
    countedAtUtc: '2026-09-01T08:30:00Z',
    settledAtUtc: '2026-08-31T18:30:00Z',
  };
}
