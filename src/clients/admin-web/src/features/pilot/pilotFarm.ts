/**
 * ONE FARM'S PILOT BLOCK — the answer of `GET /shramsafal/admin/pilot/farms/{farmId}` (pilot measurement plan v2, frozen 11 Dec
 * 2026, T16 and T11) and the words the farm research page says for it. Every line prints a real count with what it is counted of,
 * or "Not measured yet:" and the server's reason; an unknown part is never drawn as 0.
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { adminApi } from '@/lib/api';
import { useOrgKey } from '@/lib/orgQuery';
import type { PilotAlertBox, PilotLine, PilotTile, PilotTodayItem } from '@/features/pilot/pilotOverview';

export function pilotFarmPath(farmId: string): string {
  return `/shramsafal/admin/pilot/farms/${encodeURIComponent(farmId)}`;
}

/** pilot: the block is drawn. notPilot / excluded: no block. notMeasured: the reason, no block. */
export type PilotFarmStatus = 'pilot' | 'notPilot' | 'excluded' | 'notMeasured';

export interface PilotPeople {
  /** The first and last India day the record lines count (the last 14 days, or since the pilot began). */
  from: string;
  to: string;
  lines: PilotLine[];
}

export type PilotDayKind =
  | 'weKnow' | 'seems' | 'farmerLed' | 'stepByStep' | 'enteredByOurTeam' | 'notKnown'
  | 'savedNotConfirmed' | 'noFarmWork' | 'onlyPractice' | 'noEntry' | 'notYet';

export interface PilotDayCell {
  day: string;
  pilotDay: number;
  kind: PilotDayKind;
}

export interface PilotDays {
  pilotDays: number;
  notMeasuredReason: string | null;
  lines: PilotLine[];
  strip: PilotDayCell[];
}

/** One research event as the server stores it: every closed answer as its stored word. */
export interface PilotResearchEvent {
  eventId: string;
  farmId: string;
  eventDate: string;
  interactionAtUtc: string | null;
  kind: string;
  recordId: string | null;
  personRole: string | null;
  personUserId: string | null;
  aboutUse: boolean;
  workDay: string | null;
  trigger: string | null;
  assistance: string | null;
  evidence: string | null;
  jobsNoted: number | null;
  jobsFound: number | null;
  usedForDecision: boolean | null;
  replacedNotebookMemoryOrCalls: boolean | null;
  part: string;
  teamMinutes: number | null;
  reason: string;
  outcome: string | null;
  helped: string;
  whatHappened: string | null;
  followUp: string | null;
  followUpOwnerUserId: string | null;
  followUpDue: string | null;
  wordsErased: boolean;
  enteredByUserId: string;
  enteredAtUtc: string;
  replacesEventId: string | null;
}

export interface PilotFarmEvent {
  event: PilotResearchEvent;
  enteredByName: string | null;
  followUpOwnerName: string | null;
}

export interface PilotFarm {
  farmId: string;
  status: PilotFarmStatus;
  notMeasuredReason: string | null;
  startDay: string | null;
  people: PilotPeople | null;
  pilotDay: number | null;
  days: PilotDays | null;
  app: { tiles: PilotTile[]; alerts: PilotAlertBox[] } | null;
  events: { items: PilotFarmEvent[]; notMeasuredReason: string | null } | null;
  nextAction: { item: PilotTodayItem | null; notMeasuredReason: string | null } | null;
  countedAtUtc: string;
}

const STATUSES: readonly string[] = ['pilot', 'notPilot', 'excluded', 'notMeasured'];

/** An answer without its parts fails closed (the block says it could not be counted), never draws a line from nothing. */
export function isPilotFarm(x: unknown): x is PilotFarm {
  if (typeof x !== 'object' || x === null) return false;
  const o = x as Record<string, unknown>;
  if (typeof o.status !== 'string' || !STATUSES.includes(o.status) || typeof o.countedAtUtc !== 'string') return false;
  if (o.status !== 'pilot') return true;
  const obj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
  return obj(o.people) && Array.isArray(o.people.lines)
    && obj(o.days) && Array.isArray(o.days.lines) && Array.isArray(o.days.strip)
    && obj(o.app) && Array.isArray(o.app.tiles) && Array.isArray(o.app.alerts)
    && obj(o.events) && Array.isArray(o.events.items)
    && obj(o.nextAction);
}

/** Counted live on each load (one cross-farm audit row each time): loaded once per visit, refreshed only on request. */
export function usePilotFarm(farmId: string | undefined, enabled: boolean): UseQueryResult<PilotFarm> {
  const org = useOrgKey();
  return useQuery<PilotFarm>({
    queryKey: ['pilot', 'farm', org, farmId],
    queryFn: async () => {
      const { data } = await adminApi.get<unknown>(pilotFarmPath(farmId ?? ''));
      if (!isPilotFarm(data)) throw new Error('The pilot answer did not have the expected shape.');
      return data;
    },
    enabled: enabled && !!farmId,
    staleTime: Infinity,
    gcTime: 1_800_000,
    refetchInterval: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: 0,
  });
}

/** The People rows in the picture's order (v2.1, the farm page): each row pairs the server's lines it shows. */
export const PEOPLE_ROWS: readonly { label: string; source: 'app' | 'team'; keys: readonly string[] }[] = [
  { label: 'Taking part (made or confirmed a record)', source: 'app', keys: ['takingPart'] },
  { label: 'Invited · invited who then took part', source: 'app', keys: ['invited', 'invitedTookPart'] },
  // The T16 decision of 14 Dec: "invited" counts the farm's open personal invitations too; they are said on their own line.
  { label: 'Invited, not joined yet', source: 'app', keys: ['invitedNotJoined'] },
  { label: 'Records by another person · approved by the owner', source: 'app', keys: ['byAnotherPerson', 'approvedByOwner'] },
  { label: 'Waiting for confirmation · disputed', source: 'app', keys: ['waiting', 'disputed'] },
  { label: 'Made for the owner because he could not', source: 'team', keys: ['becauseOwnerCouldNot'] },
];

/** The strip's squares: the legend's words for each kind of day (picture v2.1). */
export const DAY_KIND_LABELS: Readonly<Record<PilotDayKind, string>> = {
  weKnow: 'We know: on their own',
  seems: 'Seems on their own',
  farmerLed: 'With our help: small tip or our reminder',
  stepByStep: 'With our help: step-by-step',
  enteredByOurTeam: 'With our help: entered by our team',
  notKnown: 'Not known',
  savedNotConfirmed: 'Saved, not confirmed',
  noFarmWork: 'No farm work',
  onlyPractice: 'Only practice that day',
  noEntry: 'No entry',
  notYet: 'Not yet',
};

/** The stored words of a research event, in plain English (the team's form uses the same answers). */
export const EVENT_WORDS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  kind: {
    call: 'Call', visit: 'Visit', reminder_from_us: 'Reminder from us', watched_use: 'Watched them use it',
    farmer_told: 'Farmer told us', demo: 'Demo',
  },
  personRole: { owner: 'owner', family: 'family', worker: 'worker', mukadam: 'mukadam', other: 'someone else' },
  trigger: {
    they_did: 'they did it themselves', app_reminder: "the app's reminder", our_reminder: 'our reminder',
    family_or_mukadam: 'family or the mukadam', dont_know: "don't know",
  },
  assistance: {
    alone: 'alone', small_tip: 'a small tip', team_reminded: 'we reminded them', step_by_step: 'step-by-step help',
    team_completed: 'our team entered it', unknown: 'not known',
  },
  evidence: { observed: 'we saw it', farmer_report: 'farmer told us', inferred: 'we think so' },
  part: {
    voice_diary: 'voice diary', attendance: 'attendance', labour_payment: 'labour payment', expense: 'expense',
    bill_photo: 'bill photo', work_schedule: 'work schedule', past_days: 'past days', worker_invite: 'worker invite',
    approval: 'approval', sign_in: 'sign-in', none: 'none',
  },
  outcome: { solved: 'solved', partly: 'partly solved', not_solved: 'not solved', observation_only: 'only seen' },
  reason: {
    not_established: 'not found out', could_not_find: 'could not find it', did_not_understand: 'did not understand it',
    app_failed: 'the app failed', phone_or_network: 'phone or network', no_farm_work: 'no farm work',
    voice_misunderstood: 'voice heard wrong', farmer_forgot: 'farmer forgot', farmer_saw_no_value: 'farmer saw no value',
    other: 'something else',
  },
};

/** A stored word in plain English; a word this page does not know is shown as stored, never dropped. */
export function eventWord(field: keyof typeof EVENT_WORDS, word: string | null): string {
  if (word === null) return '—';
  return EVENT_WORDS[field]?.[word] ?? word;
}
