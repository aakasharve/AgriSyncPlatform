/**
 * TEAM RECORDS (pilot measurement plan v2, T14; approved picture of 15 Dec 2026, "approved and simplified"): the six read lists of
 * `GET /shramsafal/admin/pilot/team-records/{kind}`, the team people, the add routes, and the words the Team records page, its forms
 * and the Today buttons say.
 *
 * Every list is newest first, at most the newest 200 with the total beside it; every row carries the row it replaces and the later
 * row that replaces it, and who entered it (a team name and whether it was you: the console never reads a user id for it). The page
 * shows current rows (nothing replaces them) and keeps the replaced ones one tap away. A refusal is shown in the server's own plain
 * words, never as a code. Dates read like "Tue, 16 Dec" (India days), never ISO.
 */
import { useQuery, type QueryClient, type UseQueryResult } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { adminApi } from '@/lib/api';
import { describeAdminDenial } from '@/lib/adminErrors';
import { ModuleKeys } from '@/lib/moduleKeys';
import { useOrgKey } from '@/lib/orgQuery';
import { useAdminScope } from '@/hooks/useAdminScope';
import type { PilotResearchEvent } from '@/features/pilot/pilotFarm';

export const TEAM_RECORDS_PATH = '/shramsafal/admin/pilot/team-records';
export const TEAM_PEOPLE_PATH = `${TEAM_RECORDS_PATH}/people`;
/** The current pilot farms (ids only) for the farm pickers: the farms the Pilot Overview counts, excluded farms left out. */
export const TEAM_FARMS_PATH = `${TEAM_RECORDS_PATH}/farms`;

/** The add routes (one new row per call; a correction names the row it replaces). */
export const PILOT_WRITE_PATHS = {
  researchEvents: '/shramsafal/admin/pilot/research-events',
  actions: '/shramsafal/admin/pilot/actions',
  costs: '/shramsafal/admin/pilot/costs',
  profiles: '/shramsafal/admin/pilot/profiles',
  voiceChecks: '/shramsafal/admin/pilot/voice-checks',
  changes: '/shramsafal/admin/pilot/changes',
  changesFromManifest: '/shramsafal/admin/pilot/changes/from-manifest',
} as const;

/** The six lists, in the order the page's tabs show them (the route's last segment). */
export const TEAM_KINDS = ['research-events', 'actions', 'costs', 'profiles', 'voice-checks', 'changes'] as const;
export type TeamKind = (typeof TEAM_KINDS)[number];

// ── the rows ────────────────────────────────────────────────────────────────

export type ResearchEventRow = PilotResearchEvent;

export interface ActionRow {
  actionId: string;
  itemKey: string;
  farmId: string | null;
  /** The team person who owns the item, or null when the founder owns it (`ownerIsFounder`). */
  ownerPersonId: string | null;
  /** T14 (the CTO's decision of 15 Dec): the founder owns the item (the founder has no team row, so no person id). */
  ownerIsFounder?: boolean;
  dueDate: string;
  status: string;
  resolution: string | null;
  resolutionErased: boolean;
  enteredAtUtc: string;
  replacesActionId: string | null;
}

export interface CostRow {
  costId: string;
  month: string;
  kind: string;
  rupees: number;
  oneOffResearch: boolean;
  note: string | null;
  enteredAtUtc: string;
  replacesCostId: string | null;
}

/** The ten answers of a starting profile, in the picture's order (the server's field names). */
export const PROFILE_ANSWERS = [
  ['ageGroup', 'Age group'],
  ['phoneComfort', 'Comfort with the phone'],
  ['readingComfortAndLanguage', 'Reading comfort and language'],
  ['mainCropAndStage', 'Main crop and its stage'],
  ['plotsUsed', 'Plots used'],
  ['labourDependency', 'How much the farm depends on labour'],
  ['recordsKeptBefore', 'How records were kept before'],
  ['whoManagesTheFarm', 'Who manages the farm'],
  ['networkAtTheFarm', 'Phone network at the farm'],
  ['whyTheyTriedIt', 'Why they tried the app'],
] as const;

export type ProfileAnswerKey = (typeof PROFILE_ANSWERS)[number][0];

export type ProfileRow = {
  profileId: string;
  farmId: string;
  recordedOn: string;
  farmerSaidYes: boolean;
  answersErased: boolean;
  enteredAtUtc: string;
  replacesProfileId: string | null;
} & Record<ProfileAnswerKey, string | null>;

export interface VoiceCheckRow {
  checkId: string;
  checkedOn: string;
  recordingFrom: string;
  recordingLabel: string;
  speechModel: string;
  speechModelVersion: string;
  understandingModel: string;
  understandingModelVersion: string;
  promptVersion: string;
  whatWasSaid: string;
  whatTheAppGot: string;
  plot: string;
  workers: string;
  amount: string;
  money: string;
  everyDetailRight: boolean;
  kindOfMiss: string | null;
  waitSeconds: number | null;
  costUnits: number | null;
  enteredAtUtc: string;
  replacesCheckId: string | null;
}

export interface ChangeRow {
  changeId: string;
  source: string;
  appVersion: string | null;
  versionCode: number | null;
  gitSha: string | null;
  builtAtUtc: string | null;
  buildMode: string | null;
  flags: Record<string, boolean> | null;
  voiceModel: string | null;
  sortingModel: string | null;
  promptVersion: string | null;
  reachedFarmersOn: string | null;
  hopedToImprove: string | null;
  partAffected: string | null;
  whatWeSaw: string | null;
  enteredAtUtc: string;
  replacesChangeId: string | null;
}

export interface TeamRow<T> {
  record: T;
  replacesId: string | null;
  replacedById: string | null;
  /** The team's name for whoever entered the row (active or removed), or null when no team row names them. */
  enteredByName: string | null;
  /** True when the signed-in person entered it. */
  enteredByYou: boolean;
}

/** Who entered a row, as a cell says it: "You", the team's name for them, or "Team member". Never a user id. */
export function enteredByText(row: Pick<TeamRow<unknown>, 'enteredByName' | 'enteredByYou'>): string {
  if (row.enteredByYou) return 'You';
  const name = row.enteredByName?.trim();
  return name ? name : 'Team member';
}

export interface TeamList<T> {
  kind: string;
  total: number;
  cap: number;
  shown: number;
  items: TeamRow<T>[];
}

export interface TeamRowsByKind {
  'research-events': ResearchEventRow;
  actions: ActionRow;
  costs: CostRow;
  profiles: ProfileRow;
  'voice-checks': VoiceCheckRow;
  changes: ChangeRow;
}

/**
 * One person of the team: id, the name the founder gave, and whether it is the signed-in person's own row. The founder (the
 * Platform Owner seat, who can own a Today item but has no team row) is one entry first, with no person id and `isFounder`.
 */
export interface TeamPerson {
  personId: string | null;
  displayName: string;
  isYou: boolean;
  isFounder?: boolean;
}

/** The owner of a Today item or an action row: a team person, or the founder (no person id). */
export interface Owner {
  ownerPersonId: string | null;
  ownerIsFounder?: boolean;
}

/** True when someone owns the item (a team person or the founder). */
export function hasOwner(o: Owner): boolean {
  return o.ownerIsFounder === true || o.ownerPersonId !== null;
}

/** Said in a "Who" cell when the owner is not on the team list now (removed, or the founder's seat given up). */
export const NOT_ON_LIST_NOW = 'Not on the team list now';

/**
 * Who owns an item, as a "Who" cell says it: "You" for the signed-in person's own items (the founder's too), else the name.
 * While the team list is being read or could not be read it says "—": it never guesses a name, and never shows a name where
 * "You" belongs. "Not on the team list now" only when the list was read and the owner is not on it. `ownerName` is the name the
 * server gave with the item (Today), if any.
 */
export function ownerWho(owner: Owner & { ownerName?: string | null }, people: TeamPerson[] | undefined): string {
  if (people === undefined || !hasOwner(owner)) return '—';
  const entry = owner.ownerIsFounder === true
    ? people.find((p) => p.isFounder === true)
    : people.find((p) => p.personId !== null && p.personId === owner.ownerPersonId);
  if (entry?.isYou) return 'You';
  return owner.ownerName ?? entry?.displayName ?? NOT_ON_LIST_NOW;
}

/** An answer without its parts fails closed (the list says it could not be read), never draws a row from nothing. */
export function isTeamList(x: unknown): x is TeamList<unknown> {
  if (typeof x !== 'object' || x === null) return false;
  const o = x as Record<string, unknown>;
  return typeof o.total === 'number' && typeof o.shown === 'number' && Array.isArray(o.items)
    && o.items.every((i) => typeof i === 'object' && i !== null && typeof (i as Record<string, unknown>).record === 'object');
}

export function useTeamList<K extends TeamKind>(kind: K, enabled = true): UseQueryResult<TeamList<TeamRowsByKind[K]>> {
  const org = useOrgKey();
  return useQuery<TeamList<TeamRowsByKind[K]>>({
    queryKey: ['pilot', 'team-records', org, kind],
    queryFn: async () => {
      const { data } = await adminApi.get<unknown>(`${TEAM_RECORDS_PATH}/${kind}`);
      if (!isTeamList(data)) throw new Error('The team list did not have the expected shape.');
      return data as TeamList<TeamRowsByKind[K]>;
    },
    enabled,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    retry: 0,
  });
}

export function useTeamPeople(): UseQueryResult<TeamPerson[]> {
  const org = useOrgKey();
  return useQuery<TeamPerson[]>({
    queryKey: ['pilot', 'team-records', org, 'people'],
    queryFn: async () => {
      const { data } = await adminApi.get<unknown>(TEAM_PEOPLE_PATH);
      const people = (data as { people?: unknown } | null)?.people;
      if (!Array.isArray(people)) throw new Error('The team list did not have the expected shape.');
      return people.map((p): TeamPerson => {
        const o = (typeof p === 'object' && p !== null ? p : {}) as Record<string, unknown>;
        return {
          personId: typeof o.personId === 'string' ? o.personId : null,
          displayName: typeof o.displayName === 'string' ? o.displayName : '',
          isYou: o.isYou === true,
          isFounder: o.isFounder === true,
        };
      });
    },
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: 0,
  });
}

/** The current pilot farms for the farm pickers: ids, or why they cannot be listed (never an empty list for "not known"). */
export interface TeamFarms {
  farms: { farmId: string }[] | null;
  notMeasuredReason: string | null;
}

export function useTeamFarms(enabled = true): UseQueryResult<TeamFarms> {
  const org = useOrgKey();
  return useQuery<TeamFarms>({
    // Its own key: a save refreshes the team lists, never this (each read is the overview's audited cross-farm read).
    queryKey: ['pilot', 'team-farms', org],
    queryFn: async () => {
      const { data } = await adminApi.get<unknown>(TEAM_FARMS_PATH);
      const o = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;
      const farms = o.farms;
      const reason = typeof o.notMeasuredReason === 'string' ? o.notMeasuredReason : null;
      if (farms === null && reason !== null) return { farms: null, notMeasuredReason: reason };
      if (!Array.isArray(farms) || !farms.every((f) => typeof (f as { farmId?: unknown } | null)?.farmId === 'string')) {
        throw new Error('The pilot farms did not have the expected shape.');
      }
      return { farms: (farms as { farmId: string }[]).map((f) => ({ farmId: f.farmId })), notMeasuredReason: null };
    },
    enabled,
    staleTime: 300_000,
    refetchOnWindowFocus: false,
    retry: 0,
  });
}

/** The rows nothing replaces yet (what the page shows), and the replaced ones (shown on request, greyed). */
export function splitRows<T>(list: TeamList<T> | undefined): { current: TeamRow<T>[]; replaced: TeamRow<T>[] } {
  const items = list?.items ?? [];
  return { current: items.filter((i) => i.replacedById === null), replaced: items.filter((i) => i.replacedById !== null) };
}

// ── posting ─────────────────────────────────────────────────────────────────

/**
 * What a team-records save makes stale: the team lists (and people), the Pilot Overview (Today, the tiles fed by team records)
 * and every pilot farm page. Each is read again if it is on screen, else when it is next opened.
 */
export const AFTER_SAVE_KEYS = [['pilot', 'team-records'], ['pilot', 'overview'], ['pilot', 'farm']] as const;

/** Marks what a save changed as stale and waits for whatever is on screen to be read again. */
export async function refreshAfterSave(queryClient: QueryClient): Promise<void> {
  await Promise.all(AFTER_SAVE_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey: [...queryKey] })));
}

/** Said once where saving is switched off because the signed-in person lacks the write tick the add routes need. */
export const NEEDS_WRITE_TICK = 'Saving needs the Visits write tick. Ask the founder in People and access.';

/**
 * Whether the signed-in person may save team records: the add routes (Take, Done, Not needed, every Add and Correct, the farm
 * page's "Add a note") need write on tick `visits.mine`. `note` is the one line to show when they may not (none while the
 * access is still being read).
 */
export function useTeamWrite(): { canSave: boolean; note: string | null } {
  const access = useAdminScope();
  const canSave = access.canWrite(ModuleKeys.VisitsMine);
  return { canSave, note: !canSave && access.scope !== null ? NEEDS_WRITE_TICK : null };
}

export async function postTeamRecord<T>(path: string, body: unknown): Promise<T> {
  const { data } = await adminApi.post<T>(path, body);
  return data;
}

/**
 * The build file, sent as its exact text: no parse, no re-encoding (the server reads the file's own keys and refuses any other).
 * The default request transform would trim the text and turn text that is not JSON into a quoted string; this one sends it as read.
 */
export async function postManifest(text: string): Promise<ChangeRow> {
  const { data } = await adminApi.post<ChangeRow>(PILOT_WRITE_PATHS.changesFromManifest, text, {
    headers: { 'Content-Type': 'application/json' },
    transformRequest: [(body: unknown) => body],
  });
  return data;
}

/** A code-like word (`team_test`, `pilot.word_unknown`): a server sentence carrying one is not shown as it is. */
const CODE_LIKE = /\b[a-z]+(?:[._][a-z0-9]+)+\b/;

/**
 * Why the server refused, in plain words: its own sentence when it is plain English, the console's denial words for a seat or tick
 * refusal, otherwise a plain sentence for the kind of refusal. Never a code.
 */
export function refusalText(error: unknown): string {
  const denial = describeAdminDenial(error);
  if (denial) return `${denial.message} ${denial.remedy}`;
  if (isAxiosError(error) && error.response) {
    const data = error.response.data as { message?: unknown } | null | undefined;
    const message = data && typeof data === 'object' ? data.message : undefined;
    // A key or switch name in quotes is the file's own word, not a code: it may stay in the sentence.
    if (typeof message === 'string' && message.trim() !== '' && !CODE_LIKE.test(message.replace(/"[^"]*"/g, ''))) return message.trim();
    switch (error.response.status) {
      case 400: return 'The server refused this entry as it was sent. Nothing was saved.';
      case 403: return 'Your access does not include saving team records. Nothing was saved.';
      case 404: return 'What this entry refers to was not found. Nothing was saved.';
      case 409: return 'Someone changed this just now. Nothing was saved; reload and try again.';
      default: break;
    }
  }
  return 'It could not be saved just now. Nothing was saved; try again.';
}

/** Said when Take has no team row for the signed-in person: it is refused, never given to someone else. */
export const NOT_ON_TEAM = 'You are not on the team list yet. Ask the founder to add you in People and access.';

// ── dates ───────────────────────────────────────────────────────────────────

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

function parts(day: string | null | undefined): Date | null {
  if (!day) return null;
  const m = DAY.exec(day.slice(0, 10));
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "Tue, 16 Dec": an India day as the server sends it (yyyy-mm-dd), never shifted by the browser's zone; a dash when there is none. */
export function dayText(day: string | null | undefined): string {
  const d = parts(day);
  return d ? `${WEEKDAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}` : '—';
}

/** "Dec 2026": the month of a cost (the server sends its first day). */
export function monthText(day: string | null | undefined): string {
  const d = parts(day);
  return d ? `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` : '—';
}

/** The India day (yyyy-mm-dd) of a moment. */
export function indiaDay(at: Date | string): string {
  const t = (typeof at === 'string' ? new Date(at) : at).getTime() + 330 * 60_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** Today in India (yyyy-mm-dd): the latest day a date field takes. */
export function indiaToday(): string {
  return indiaDay(new Date());
}

/** A whole-rupee figure with Indian digit grouping (the team's own cost, never a price). */
export function rupeesText(value: number): string {
  return `₹${Math.round(value).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

// ── words ───────────────────────────────────────────────────────────────────

export const COST_KINDS = [['technology', 'Technology'], ['team_time', 'Team time'], ['visits_and_travel', 'Visits and travel']] as const;

export const PART_WORDS = [
  ['voice_diary', 'Voice diary'], ['attendance', 'Attendance'], ['labour_payment', 'Labour payment'], ['expense', 'Expense'],
  ['bill_photo', 'Bill photo'], ['work_schedule', 'Work schedule'], ['past_days', 'Past days'], ['worker_invite', 'Worker invite'],
  ['approval', 'Approval'], ['sign_in', 'Sign-in'],
] as const;

export const DETAIL_WORDS = [['right', 'Right'], ['wrong', 'Wrong'], ['not_said', 'Not said']] as const;

export const MISS_WORDS = [
  ['heard_wrong', 'Heard wrong'], ['understood_wrong', 'Understood wrong'], ['added', 'Added something'], ['missing', 'Missed something'],
] as const;

/** A stored word in the page's words; a word this page does not know is shown as stored, never dropped. */
export function wordOf(list: readonly (readonly [string, string])[], word: string | null | undefined): string {
  if (word === null || word === undefined) return '—';
  return list.find(([w]) => w === word)?.[1] ?? (word === 'none' ? 'None' : word);
}
