/**
 * TEAM RECORDS (pilot measurement plan v2, T14; approved picture of 15 Dec 2026, screen 2): everything the team writes down for
 * the pilot, one tab per kind, newest first, from `GET /shramsafal/admin/pilot/team-records/{kind}`.
 *
 * Each list shows the current rows (nothing replaces them); the replaced ones are one tap away under "Show replaced (n)", greyed,
 * with a "Replaced" pill. A cut list says so ("Shows the newest 200 of N"). Farm cells and the farm pickers show the farm's name
 * from the console's own audited farm read (`/admin/farms/contacts`, names only), else "Open farm" (a link to the farm page); a farm
 * id is never shown. The pickers offer the current pilot farms (`/team-records/farms`: the farms the Pilot Overview counts). "By"
 * says "You", the team's name for whoever entered the row, or "Team member": the console reads no user id for it.
 * "Correct" opens the tab's form filled in and saves a new row naming the one it replaces. Actions have no Add button (they come
 * from Today) and no Correct button (the actions route has no correction: each step is a new row of the item's own history).
 * A correction stays on its row's farm, so it reads no pilot-farm list. Changing tab, or arriving again from the menu, closes an
 * open form. Add and Correct need the write tick the add routes need; without it they are off and one line says why.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { NotebookPen } from 'lucide-react';
import { LoadFailed, LoadingState, NotMeasuredPanel } from '@/components/state';
import { classifyMisError } from '@/hooks/useCompanyMis';
import { useFarmContactsState } from '@/hooks/useFarmContacts';
import { CARD, cx } from '@/features/mis/MisUi';
import { PILOT_ITEM_BY_KEY } from '@/features/pilot/PilotUi';
import { pilotReason } from '@/features/pilot/pilotOverview';
import {
  COST_KINDS, MISS_WORDS, PART_WORDS, PROFILE_ANSWERS, dayText, enteredByText, monthText, ownerWho, rupeesText, splitRows,
  useTeamFarms, useTeamList, useTeamPeople, useTeamWrite, wordOf,
  type ActionRow, type ChangeRow, type CostRow, type Owner, type ProfileRow, type ResearchEventRow, type TeamKind, type TeamRow,
  type TeamRowsByKind, type VoiceCheckRow,
} from '@/features/pilot/teamRecords';
import { ChangeForm, CostForm, ProfileForm, VoiceCheckForm, type FarmOption } from '@/features/pilot/TeamRecordForms';
import { ResearchEventForm } from '@/features/pilot/ResearchEventForm';
import { BTN_PRIMARY, BTN_SECONDARY, BTN_LINK, FarmCell } from '@/features/pilot/TeamRecordsUi';

interface TabDef {
  kind: TeamKind;
  /** The tab's short name (also its address word). */
  label: string;
  param: string;
  add: string | null;
}

/** The six tabs, in the picture's order. */
export const TEAM_TABS: readonly TabDef[] = [
  { kind: 'research-events', label: 'Notes', param: 'notes', add: 'Add a note' },
  { kind: 'actions', label: 'Actions', param: 'actions', add: null },
  { kind: 'costs', label: 'Costs', param: 'costs', add: 'Add a cost' },
  { kind: 'profiles', label: 'Profiles', param: 'profiles', add: 'Add a profile' },
  { kind: 'voice-checks', label: 'Voice checks', param: 'voice', add: 'Add a voice check' },
  { kind: 'changes', label: 'App changes', param: 'changes', add: 'Add an app change' },
];

/** The open form (Add when `replaces` is null, else Correct on that row), on the page visit it was opened in. */
type Editing = { replaces: unknown } | null;

// ── what a cell says ─────────────────────────────────────────────────────────

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** What a Today item asked the team to do, read back from its key (the same words as the Today list). */
export function actionText(itemKey: string): string {
  const cut = itemKey.lastIndexOf('/');
  const source = cut > 0 ? itemKey.slice(0, cut) : itemKey;
  switch (source) {
    case 'visit': return 'Visit: ready after 8 days of real use';
    case 'followUp': return 'Follow up: a research event asks for it';
    case 'check.profile': return 'Check: farm starting profile';
    case 'check.voice': return 'Check: voice after a release';
    default: {
      const item = PILOT_ITEM_BY_KEY.get(source);
      if (!item) return source;
      return item.group === 'trustBroken' ? `Act now: ${lower(item.name)}` : `Call: ${lower(item.name)}`;
    }
  }
}

/** What happened to an action, from its status and words ("Taken, not done yet" while it is open). */
function actionWhatHappened(a: ActionRow): string {
  if (a.status === 'open') return 'Taken, not done yet';
  const words = a.resolutionErased ? 'words removed' : (a.resolution ?? '—');
  return a.status === 'done' ? `Done: ${words}` : `Not needed: ${words}`;
}

function answersText(p: ProfileRow): string {
  if (p.answersErased) return 'Erased at the farmer’s request';
  if (!p.farmerSaidYes) return 'None kept';
  const given = PROFILE_ANSWERS.filter(([k]) => (p[k] ?? '').trim() !== '').length;
  return `${given} of ${PROFILE_ANSWERS.length} given`;
}

function changeVersion(c: ChangeRow): string {
  if (c.appVersion) return c.appVersion;
  return c.source === 'manifest' ? 'Build file, no version' : 'Typed, no version';
}

interface ListDef<T> {
  head: string[];
  /** The last column holds Correct (or the Replaced pill); Actions has none. */
  correctColumn: boolean;
  /** The row's cells; `by` is who entered it, as the By column says it. */
  cells: (row: T, ctx: CellContext, by: string) => ReactNode[];
  canCorrect: (row: T) => boolean;
  idOf: (row: T) => string;
}

interface CellContext {
  farm: (farmId: string | null) => ReactNode;
  /** Who owns an action (a team person or the founder), as the "Who" cell says it. */
  who: (owner: Owner) => string;
}

const LISTS: { [K in TeamKind]: ListDef<TeamRowsByKind[K]> } = {
  'research-events': {
    head: ['Farm', 'Work day', 'Note', 'By', ''],
    correctColumn: true,
    idOf: (e) => e.eventId,
    canCorrect: (e) => !e.wordsErased,
    cells: (e, c, by) => [
      c.farm(e.farmId),
      // The work day the note is about, or a dash: never the event's own date in its place.
      dayText(e.workDay),
      e.wordsErased ? <span className="text-text-2">The words of this note were removed.</span> : (e.whatHappened ?? '—'),
      by,
    ],
  },
  actions: {
    head: ['What to do', 'Farm', 'Who', 'Due', 'What happened'],
    correctColumn: false,
    idOf: (a) => a.actionId,
    canCorrect: () => false,
    cells: (a, c) => [actionText(a.itemKey), c.farm(a.farmId), c.who(a), dayText(a.dueDate), actionWhatHappened(a)],
  },
  costs: {
    head: ['Month', 'Kind', 'Rupees', 'Note', 'By', ''],
    correctColumn: true,
    idOf: (r) => r.costId,
    canCorrect: () => true,
    cells: (r, _c, by) => [
      monthText(r.month),
      `${wordOf(COST_KINDS, r.kind)}${r.oneOffResearch ? ' · one-off research' : ''}`,
      rupeesText(r.rupees),
      r.note ?? '—',
      by,
    ],
  },
  profiles: {
    head: ['Farm', 'Day asked', 'Farmer agreed', 'Answers', ''],
    correctColumn: true,
    idOf: (p) => p.profileId,
    canCorrect: (p) => !p.answersErased,
    cells: (p, c) => [c.farm(p.farmId), dayText(p.recordedOn), p.farmerSaidYes ? 'Yes' : 'No', answersText(p)],
  },
  'voice-checks': {
    head: ['Day', 'Recording', 'All right?', 'Miss', 'By', ''],
    correctColumn: true,
    idOf: (v) => v.checkId,
    canCorrect: () => true,
    cells: (v, _c, by) => [
      dayText(v.checkedOn), v.recordingLabel, v.everyDetailRight ? 'Yes' : 'No', v.kindOfMiss ? wordOf(MISS_WORDS, v.kindOfMiss) : '—',
      by,
    ],
  },
  changes: {
    head: ['Version', 'Reached farmers', 'Part', 'Hoped to improve', 'What we saw', ''],
    correctColumn: true,
    idOf: (g) => g.changeId,
    canCorrect: () => true,
    cells: (g) => [
      changeVersion(g),
      g.reachedFarmersOn ? dayText(g.reachedFarmersOn) : 'Not yet',
      g.partAffected ? wordOf(PART_WORDS, g.partAffected) : '—',
      g.hopedToImprove ?? '—',
      g.whatWeSaw ?? 'Not yet',
    ],
  },
};

function farmIdsOfRows(kind: TeamKind, rows: TeamRow<unknown>[]): string[] {
  if (kind !== 'research-events' && kind !== 'actions' && kind !== 'profiles') return [];
  return rows.map((r) => (r.record as { farmId: string | null }).farmId).filter((id): id is string => typeof id === 'string');
}

// ── the list ─────────────────────────────────────────────────────────────────

function TeamList({ tab, rows, total, shown, ctx, canSave, onCorrect }: {
  tab: TabDef;
  rows: TeamRow<unknown>[];
  total: number;
  shown: number;
  ctx: CellContext;
  /** False without the write tick: Correct is shown switched off. */
  canSave: boolean;
  onCorrect: (row: unknown) => void;
}) {
  const def = LISTS[tab.kind] as unknown as ListDef<unknown>;
  const [showReplaced, setShowReplaced] = useState(false);
  const { replaced } = splitRows({ kind: tab.kind, total, cap: 0, shown, items: rows });
  const visible = showReplaced ? rows : rows.filter((r) => r.replacedById === null);

  return (
    <section className={cx(CARD, 'p-6')} data-team-list={tab.kind}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-h3 font-bold text-text-1">{tab.label}</h3>
        <div className="flex items-center gap-3 text-caption text-text-2">
          <span>Newest first</span>
          {replaced.length > 0 && (
            <button type="button" className={BTN_LINK} aria-pressed={showReplaced} onClick={() => setShowReplaced(!showReplaced)}>
              {showReplaced ? 'Hide replaced' : `Show replaced (${replaced.length})`}
            </button>
          )}
        </div>
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-body">
          <thead className="text-caption text-text-2">
            <tr>{def.head.map((h, i) => <th key={i} className="pb-1 pr-3">{h === '' ? <span className="sr-only">Correct</span> : h}</th>)}</tr>
          </thead>
          <tbody>
            {visible.map((r) => {
              const old = r.replacedById !== null;
              const cells = def.cells(r.record, ctx, enteredByText(r));
              const pill = <span className="rounded-full bg-stone-200 px-2 py-0.5 text-[11px] font-semibold text-text-2">Replaced</span>;
              return (
                <tr
                  key={def.idOf(r.record)}
                  className={cx('border-t border-stone-100 align-top', old && 'text-text-2 opacity-60')}
                  data-row={def.idOf(r.record)}
                  data-replaced={old ? 'true' : undefined}
                >
                  {cells.map((cell, i) => (
                    <td key={i} className="py-2 pr-3">
                      {cell}
                      {!def.correctColumn && old && i === cells.length - 1 && <> {pill}</>}
                    </td>
                  ))}
                  {def.correctColumn && (
                    <td className="py-2">
                      {old ? pill : def.canCorrect(r.record) ? (
                        <button type="button" className={BTN_SECONDARY} disabled={!canSave} onClick={() => onCorrect(r.record)}>Correct</button>
                      ) : '—'}
                    </td>
                  )}
                </tr>
              );
            })}
            {visible.length === 0 && (
              <tr className="border-t border-stone-100"><td colSpan={def.head.length} className="py-2 text-text-2">Nothing written down yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {total > shown && <p className="mt-2 text-caption text-text-2" data-cut="true">Shows the newest {shown} of {total}</p>}
      {tab.kind === 'actions' && (
        <p className="mt-2 text-caption text-text-2">
          Actions come from the Today list. Each step is kept, so the history shows who took it and what happened.
        </p>
      )}
    </section>
  );
}

// ── the page ─────────────────────────────────────────────────────────────────

function tabOf(param: string | null): TabDef {
  return TEAM_TABS.find((t) => t.param === param) ?? TEAM_TABS[0];
}

export default function TeamRecordsPage() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const tab = tabOf(params.get('tab'));
  // A form belongs to the page visit it was opened in: changing tab, going back, or arriving again from the menu (each a new
  // location) closes it and forgets the row it was correcting.
  const [opened, setOpened] = useState<{ at: string; replaces: unknown } | null>(null);
  const editing: Editing = opened !== null && opened.at === location.key ? { replaces: opened.replaces } : null;
  const setEditing = (next: Editing) => setOpened(next === null ? null : { at: location.key, replaces: next.replaces });
  const list = useTeamList(tab.kind);
  const people = useTeamPeople();
  const { canSave, note: writeNote } = useTeamWrite();
  // The current pilot farms (ids only), read only when Add opens a form with a farm picker: a correction stays on its row's farm.
  const needsFarms = editing !== null && editing.replaces === null && (tab.kind === 'research-events' || tab.kind === 'profiles');
  const teamFarms = useTeamFarms(needsFarms);

  const rows = useMemo(() => list.data?.items ?? [], [list.data]);
  const pilotFarmIds = useMemo(
    () => [...new Set((teamFarms.data?.farms ?? []).map((f) => f.farmId.toLowerCase()))].sort(),
    [teamFarms.data],
  );
  const farmIds = useMemo(
    () => [...new Set([...farmIdsOfRows(tab.kind, rows).map((id) => id.toLowerCase()), ...pilotFarmIds])].sort(),
    [tab.kind, rows, pilotFarmIds],
  );
  const { contacts, refused, failed: namesReadFailed, retry: retryNames } = useFarmContactsState(farmIds, { namesOnly: true });
  // The farm-name read failed as a whole (not refused): the pickers say so, with "Try again", instead of a list of links.
  const namesFailed = namesReadFailed && !refused ? { retry: retryNames } : null;
  const nameOf = (id: string) => contacts.get(id.toLowerCase())?.name ?? null;
  const farmOptions: FarmOption[] = pilotFarmIds.map((farmId) => ({ farmId, name: nameOf(farmId) }));
  // A correction stays on its row's farm (shown by name when the list could read it, even if it is no pilot farm now).
  const withFarm = (farmId: string | null | undefined): FarmOption[] => (
    farmId && !farmOptions.some((f) => f.farmId === farmId.toLowerCase())
      ? [...farmOptions, { farmId, name: nameOf(farmId) }]
      : farmOptions
  );
  // Said under an Add form's farm picker while the pilot farms are not at hand (a correction's farm is fixed: nothing to say).
  let farmsNote: string | null = null;
  if (!needsFarms) farmsNote = null;
  else if (teamFarms.isPending) farmsNote = 'Reading the pilot farms…';
  else if (teamFarms.isError) farmsNote = 'The pilot farms could not be read just now. Close the form and open it again to retry.';
  else if (teamFarms.data?.notMeasuredReason) farmsNote = `The pilot farms are not known yet: ${pilotReason(teamFarms.data.notMeasuredReason)}`;

  const ctx: CellContext = {
    farm: (farmId) => <FarmCell farmId={farmId} name={farmId ? nameOf(farmId) : null} />,
    // "—" while the team list is being read or could not be read; never "Not on the team list now" until it was read.
    who: (owner) => ownerWho(owner, people.data),
  };

  const pick = (t: TabDef) => {
    setEditing(null);
    setParams((p) => { const next = new URLSearchParams(p); next.set('tab', t.param); return next; }, { replace: true });
  };
  const close = () => setEditing(null);
  const lastVoiceCheck = tab.kind === 'voice-checks'
    ? ((rows as TeamRow<VoiceCheckRow>[]).find((r) => r.replacedById === null)?.record ?? null)
    : null;

  function form(): ReactNode {
    if (editing === null) return null;
    const r = editing.replaces;
    switch (tab.kind) {
      case 'research-events':
        return (
          <ResearchEventForm
            farms={withFarm((r as ResearchEventRow | null)?.farmId)} farmsNote={farmsNote} namesFailed={namesFailed}
            replaces={r as ResearchEventRow | null} onDone={close} onCancel={close}
          />
        );
      case 'costs': return <CostForm replaces={r as CostRow | null} onDone={close} onCancel={close} />;
      case 'profiles':
        return (
          <ProfileForm
            replaces={r as ProfileRow | null} farms={withFarm((r as ProfileRow | null)?.farmId)} farmsNote={farmsNote}
            namesFailed={namesFailed} onDone={close} onCancel={close}
          />
        );
      case 'voice-checks': return <VoiceCheckForm replaces={r as VoiceCheckRow | null} last={lastVoiceCheck} onDone={close} onCancel={close} />;
      case 'changes': return <ChangeForm replaces={r as ChangeRow | null} onDone={close} onCancel={close} />;
      default: return null;
    }
  }

  const problem = list.isError ? classifyMisError(list.error) : null;
  const signedOut = list.isError && axios.isAxiosError(list.error) && list.error.response?.status === 401;
  let body: ReactNode;
  if (signedOut) body = null;
  else if (list.isPending) body = <LoadingState label={`Reading ${tab.label.toLowerCase()}`} height={160} />;
  else if (problem?.kind === 'denied') body = <NotMeasuredPanel title="Not shown to this account" why={`${problem.message} ${problem.remedy}`} />;
  else if (problem || !list.data) {
    body = <LoadFailed error="This list could not be read just now. Nothing on it is lost." what="this list" onRetry={() => { void list.refetch(); }} />;
  } else {
    body = (
      <TeamList
        key={tab.kind}
        tab={tab}
        rows={rows as TeamRow<unknown>[]}
        total={list.data.total}
        shown={list.data.shown}
        ctx={ctx}
        canSave={canSave}
        onCorrect={(row) => setEditing({ replaces: row })}
      />
    );
  }

  return (
    <div className="mx-auto max-w-[1360px] text-stone-900" data-testid="team-records">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-h1 font-bold text-text-1"><NotebookPen size={22} aria-hidden="true" />Team records</h1>
          <p className="mt-1 text-body text-text-2">
            What your team saw, did, spent and checked. Nothing is erased; a correction is a new record.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-stone-100 px-3 py-1 text-caption text-text-2">Only people with pilot access</span>
          {tab.add && editing === null && (
            <button type="button" className={BTN_PRIMARY} disabled={!canSave} onClick={() => setEditing({ replaces: null })}>{tab.add}</button>
          )}
        </div>
      </div>
      <div role="tablist" aria-label="Kinds of team record" className="flex flex-wrap gap-2">
        {TEAM_TABS.map((t) => (
          <button
            key={t.kind}
            type="button"
            role="tab"
            aria-selected={t.kind === tab.kind}
            data-tab={t.param}
            className={cx(
              'rounded-full px-3.5 py-1.5 text-caption font-semibold ring-1',
              t.kind === tab.kind ? 'bg-stone-900 text-white ring-stone-900' : 'bg-white text-text-1 ring-stone-300',
            )}
            onClick={() => pick(t)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <p className="mt-2 text-caption text-text-2"><b className="text-text-1">What farmers use</b> comes later, once real records can fill it.</p>
      {writeNote && (
        <p className="mt-3 rounded-chip bg-stone-100 px-4 py-2 text-body text-text-1" role="note" data-write-tick-note="true">{writeNote}</p>
      )}
      {refused && (
        <p className="mt-3 rounded-chip bg-tint-amber px-4 py-2 text-body text-text-1" role="note">
          Farm names need the All farms tick. Until then each farm shows as &ldquo;Open farm&rdquo;.
        </p>
      )}
      <div className="mt-5 flex flex-col gap-5">
        {form()}
        {body}
      </div>
    </div>
  );
}
