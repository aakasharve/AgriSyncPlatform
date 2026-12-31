/**
 * PILOT OVERVIEW (pilot measurement plan v2, frozen 11 Dec 2026, Task T10; approved picture v2.1) — the console's first page.
 *
 * Order (plan §4): the main number, the Today list, the three alert rows (5, 4, 4), the 12 tiles under the four questions.
 * Every box prints the server's count beside every share, or "Not measured yet:" and the reason; every box opens its note
 * (what it is / how we count it / how to make it better) from the register (`PILOT_ITEMS`, §5). Nothing here makes up a
 * number: while the answer is loading, refused or failed, no box is drawn.
 */
import { useMemo, type ReactNode } from 'react';
import axios from 'axios';
import { useQueryClient } from '@tanstack/react-query';
import { FlaskConical } from 'lucide-react';
import { FarmNamesNeedTick } from '@/components/FarmNamesNeedTick';
import { LoadFailed, LoadingState, NotMeasuredPanel } from '@/components/state';
import { classifyMisError } from '@/hooks/useCompanyMis';
import { useFarmContactsState } from '@/hooks/useFarmContacts';
import { PILOT_ITEMS, PILOT_GROUP_TITLES, type PilotGroup } from '@/features/mis/misItems';
import { fmtIndiaTime } from '@/features/mis/misPeriod';
import { CARD, cx } from '@/features/mis/MisUi';
import {
  LineReasons, NoteOpener, Pill, Reason, itemOf, lineOf, lineText,
} from '@/features/pilot/PilotUi';
import { PilotTodayTable } from '@/features/pilot/PilotTodayTable';
import { refreshAfterSave } from '@/features/pilot/teamRecords';
import { FarmCell } from '@/features/pilot/TeamRecordsUi';
import {
  ALERT_ROW_TITLES, MAIN_LINE_LABELS, TODAY_COUNT_LABELS, acres, perFarm, pilotReason, pilotFarmersToContact, pilotReasonPrefix, rupees, share,
  uncountedContactChecks, usePilotOverview,
  type PilotAlertBox, type PilotMain, type PilotOverview, type PilotTile,
} from '@/features/pilot/pilotOverview';

/** Farms whose rows could not be read beside a count: they are left out, never counted as fine. */
function NotRead({ farms }: { farms: number }) {
  return (
    <p className="text-caption text-text-2" data-not-read={farms}>
      {farms} {farms === 1 ? 'farm' : 'farms'} could not be read, so {farms === 1 ? 'it is' : 'they are'} not in this count.
    </p>
  );
}

// ── the main number ─────────────────────────────────────────────────────────

function MainPanel({ main }: { main: PilotMain }) {
  const item = itemOf('pilot.main');
  const lines = main.lines;
  return (
    <section className={cx(CARD, 'grid gap-6 p-6 lg:grid-cols-[1.4fr_1fr]')} data-box="pilot.main">
      <div>
        <h2 className="text-h2 font-bold text-text-1">{item.name}</h2>
        <p className="mt-1 text-body text-text-2">
          Last week, Monday to Sunday, per pilot farm: confirmed real work that our team saw, or the farmer told us, was done
          with no help from us. Inactive farms are counted too.
        </p>
        {main.strict === null ? (
          <div className="mt-3"><div className="text-[34px] font-bold text-text-1">—</div><Reason code={main.notMeasuredReason} /></div>
        ) : (
          <>
            <div className="mt-3 text-[34px] font-bold text-text-1" data-figure="strict">
              {perFarm(main.strict)} <i className="text-body font-semibold not-italic text-text-2">days per farm</i>
            </div>
            <div className="mt-2 rounded-xl bg-stone-50 p-3" data-figure="estimate">
              <b className="text-h3 font-bold">{main.estimate === null ? '—' : perFarm(main.estimate)} <span className="text-caption font-semibold text-text-2">days per farm</span></b>
              <p className="text-caption text-text-2">
                Estimate: adds days that only seem on their own (no help with that entry recorded). No help recorded is not
                proof, so this is the second number.
              </p>
            </div>
          </>
        )}
        <p className="mt-2 text-caption font-semibold text-text-1">Test goal: {main.testGoalDays} days a week, for farms that work every day</p>
        <p className="text-caption text-text-2">
          real count from the app and team records · {main.farmsChecked ?? '—'} farms checked this week
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Pill kind="app">Counts from the app</Pill><Pill kind="team">From team records</Pill><Pill kind="practice">May include practice</Pill>
        </div>
        <NoteOpener itemKey="pilot.main" />
      </div>
      <div className="space-y-1.5 text-body" data-main-lines="true">
        {Object.entries(MAIN_LINE_LABELS).map(([key, label]) => {
          const line = lineOf(lines, key);
          const value = key === 'farmDaysWeKnow' && line?.value != null
            ? `${line.value} of ${line.of ?? '—'} farms`
            : lineText(line && { ...line, of: null });
          return (
            <div key={key} className="flex justify-between gap-3 border-b border-stone-100 pb-1">
              <span className="text-text-2">{label}</span><b className="text-text-1">{value}</b>
            </div>
          );
        })}
        <LineReasons lines={lines} except={main.notMeasuredReason} />
        <p className="pt-1 text-caption text-text-2">
          Counted on the day the phone made the entry. A visit or call that day does not take a day out; only help with that entry
          does. Settles on Wednesday at midnight; later entries still count:{' '}
          <b className="text-text-1">changed since settled: {main.changedSinceSettled === null ? '—' : `${main.changedSinceSettled > 0 ? '+' : ''}${main.changedSinceSettled}`}</b>
        </p>
      </div>
    </section>
  );
}

// ── Today ───────────────────────────────────────────────────────────────────

function TodayPanel({ data, nameOf, onChanged }: {
  data: PilotOverview; nameOf: (id: string) => string | null; onChanged: () => Promise<unknown>;
}) {
  const today = data.today;
  const contactGaps = uncountedContactChecks(pilotFarmersToContact(data).uncounted);
  return (
    <section className={cx(CARD, 'p-6')} data-box="today.actions">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-h3 font-bold text-text-1">{itemOf('today.actions').name}</h3>
        <span className="text-caption text-text-2">Every item needs someone and a day</span>
      </div>
      {today.notMeasuredReason !== null && <div className="mt-2"><Reason code={today.notMeasuredReason} /></div>}
      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-5">
        {today.counts.map((c) => (
          <div key={c.kind} className="rounded-xl bg-stone-50 p-3" data-today-count={c.kind}>
            <b className="block text-h2 font-bold text-text-1">{c.count ?? '—'}</b>
            <span className="text-caption text-text-2">{TODAY_COUNT_LABELS[c.kind]}</span>
            {c.count === null && today.notMeasuredReason === null && <Reason code={c.notMeasuredReason} />}
            {c.count !== null && c.farmsNotReadable > 0 && <NotRead farms={c.farmsNotReadable} />}
            {c.kind === 'farmerToContact' && c.count !== null && contactGaps !== null && (
              <p className="text-caption text-text-2" data-contact-gaps="true">{contactGaps}</p>
            )}
          </div>
        ))}
      </div>
      <PilotTodayTable
        items={today.items}
        nameOf={nameOf}
        onChanged={onChanged}
        empty={today.notMeasuredReason === null ? 'No item for today.' : null}
      />
      <p className="mt-2 text-caption text-text-2">
        Items come only from the alert rules, follow-ups, visit days and checks due. Done or dropped items leave this list and stay
        in the history on Team records. The farmers to contact are also on <b>Home</b>, together with every farm gone quiet or with
        repeated problems.
      </p>
      <NoteOpener itemKey="today.actions" label="About this list" />
    </section>
  );
}

// ── the alerts ──────────────────────────────────────────────────────────────

const ALERT_SOURCE: Record<string, string> = {
  'alert.doubleMoney': 'real count from the app',
  'alert.signInFailed': 'real count from the app',
  'alert.failedTwice': 'voice recordings and refused uploads',
  'alert.noFirstRecord': 'real count from the app',
  'alert.crash': 'crash reports the app sends to our server',
  'alert.startedNotSaved': 'real count from the app',
  'alert.slowVoice': 'real count from the app',
  'alert.quiet3': 'real count from the app',
  'alert.neededHelp': 'from team records',
  'alert.refusedWaiting': 'real count from the app',
};

function AlertBox({ alert, nameOf }: { alert: PilotAlertBox; nameOf: (id: string) => string | null }) {
  const item = itemOf(alert.key);
  const events = alert.key === 'alert.eventsNotRecorded';
  let value: ReactNode;
  if (alert.shows === 'provenByTests') value = 'Tests';
  else if (events && alert.on !== null) value = alert.on ? 'On' : 'Off';
  else if (alert.count === null) value = '—';
  else value = <>{alert.count} <small className="text-caption font-semibold text-text-2">{alert.key === 'alert.crash' ? (alert.count === 1 ? 'report' : 'reports') : alert.count === 1 ? 'farm' : 'farms'}</small></>;

  const parts = Object.entries(alert.partsNotMeasured);
  return (
    <div className={cx('rounded-xl p-3 ring-1 ring-stone-200', alert.on === true ? 'bg-rose-50' : 'bg-white')} data-box={alert.key}>
      <h4 className="text-body font-semibold text-text-1">{item.name}</h4>
      <div className="text-h2 font-bold text-text-1" data-alert-value={alert.key}>{value}</div>
      {alert.notMeasuredReason !== null && alert.count === null && !(events && alert.on !== null)
        ? <Reason code={alert.notMeasuredReason} />
        : events
          ? <p className="text-caption text-text-2">When it is on, every number that comes from app events says so, never 0.</p>
          : <p className="text-caption text-text-2">{ALERT_SOURCE[alert.key]}</p>}
      {alert.count !== null && parts.map(([part, code]) => (
        <p key={part} className="text-caption text-text-2">
          {part === 'uploads' ? 'Uploads part' : part === 'typed' ? 'Typed part' : part}: {pilotReasonPrefix(code).toLowerCase()} {pilotReason(code)}
        </p>
      ))}
      {alert.farmsNotReadable > 0 && <NotRead farms={alert.farmsNotReadable} />}
      {alert.farms.length > 0 && (
        <details className="mt-1 text-caption text-text-2">
          <summary className="cursor-pointer">Which farms</summary>
          <ul>{alert.farms.map((f) => <li key={f}><FarmCell farmId={f} name={nameOf(f)} /></li>)}</ul>
        </details>
      )}
      <NoteOpener itemKey={alert.key} />
    </div>
  );
}

function AlertsPanel({ rows, nameOf }: { rows: PilotOverview['alertRows']; nameOf: (id: string) => string | null }) {
  return (
    <section className={cx(CARD, 'p-6')} data-panel="alerts">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-h3 font-bold text-text-1">Alerts</h3>
        <span className="text-caption text-text-2">Each box counts farms (crashes count reports); click it to see which farms and why</span>
      </div>
      {rows.map((row) => (
        <div key={row.row} className="mt-4 grid gap-3 md:grid-cols-[140px_1fr]" data-alert-row={row.row}>
          <div className="font-bold text-text-1">
            {ALERT_ROW_TITLES[row.row].title}
            <span className="block text-caption font-normal text-text-2">{ALERT_ROW_TITLES[row.row].when}</span>
          </div>
          <div className={cx('grid gap-3', row.alerts.length === 5 ? 'md:grid-cols-5' : 'md:grid-cols-4')}>
            {row.alerts.map((a) => <AlertBox key={a.key} alert={a} nameOf={nameOf} />)}
          </div>
        </div>
      ))}
    </section>
  );
}

// ── the tiles ───────────────────────────────────────────────────────────────

function Figure({ tile, unit }: { tile: PilotTile; unit: string }) {
  if (tile.count === null) return <div className="text-h2 font-bold text-text-1">—</div>;
  return (
    <div className="text-h2 font-bold text-text-1" data-figure={tile.key}>
      {tile.of === null ? <>{tile.count} <i className="text-caption font-semibold not-italic text-text-2">{unit}</i></> : <>{share(tile.count, tile.of)} <i className="text-caption font-semibold not-italic text-text-2">{unit}</i></>}
    </div>
  );
}

function TileBody({ tile }: { tile: PilotTile }) {
  const l = (key: string, perFarmValue = false) => lineText(lineOf(tile.lines, key), perFarmValue);
  if (tile.number === 12) {
    // The picture's cost box (T13): the team's own cost on the staff console, never a price. Whole rupees with Indian digit grouping;
    // a part that cannot be counted stays a dash and says why under the box, never 0.
    const money = (key: string) => {
      const v = lineOf(tile.lines, key)?.value;
      return v === null || v === undefined ? '—' : rupees(v);
    };
    const area = lineOf(tile.lines, 'activeAcres')?.value;
    const noArea = lineOf(tile.lines, 'plotsWithoutArea')?.value;
    return (<>
      <div className="text-h2 font-bold text-text-1" {...(tile.count === null ? {} : { 'data-figure': tile.key })}>
        ₹{tile.count === null ? '—' : rupees(tile.count)} <i className="text-caption font-semibold not-italic text-text-2">per farm this month</i>
      </div>
      <p className="text-caption text-text-2">
        ₹{money('perActiveFarm')} per active farm · ₹{money('perActiveAcre')} per active acre · ₹{money('researchCosts')} one-off pilot research, kept apart
      </p>
      <p className="text-caption text-text-2" data-cost-base>
        Farms active this month: {l('activeFarms')} · their plots: {area === null || area === undefined ? '—' : acres(area)} acres · {noArea === null || noArea === undefined ? '—' : noArea} {noArea === 1 ? 'plot' : 'plots'} with no area, left out of the acres
      </p>
      {tile.notMeasuredReason !== null && <Reason code={tile.notMeasuredReason} />}
      <LineReasons lines={tile.lines} except={tile.notMeasuredReason} />
      <div className="mt-2 flex gap-1.5"><Pill kind="team">From team records</Pill><Pill kind="app">App</Pill></div>
    </>);
  }
  if (tile.notMeasuredReason !== null && tile.number !== 7) {
    return <><div className="text-h2 font-bold text-text-1">—</div><Reason code={tile.notMeasuredReason} /></>;
  }

  switch (tile.number) {
    case 1:
      return (<>
        <Figure tile={tile} unit="farms" />
        <p className="text-caption text-text-2">{l('newThisWeek')} new this week · {l('leftOutAsTest')} left out as test · {l('codesCancelled')} codes cancelled</p>
        <div className="mt-2 flex gap-1.5"><Pill kind="app">Counts from the app</Pill></div>
      </>);
    case 2:
      return (<>
        <Figure tile={tile} unit="farms" />
        <p className="text-caption text-text-2">Within 2 days of joining. Counts only farms at least 2 days in.</p>
        <div className="mt-2 flex gap-1.5"><Pill kind="app">Counts from the app</Pill><Pill kind="practice">May include practice</Pill></div>
      </>);
    case 3:
      return (<>
        <Figure tile={tile} unit="farms" />
        <p className="text-caption text-text-2">
          Last week, days we know. {l('onlySeem')} more only seem so · {l('farmerLed')} farmer-led (small tip or our reminder) · {l('notKnown')} not known · {tile.assessed ?? '—'} farms assessed
        </p>
        <div className="mt-2 flex gap-1.5"><Pill kind="app">App</Pill><Pill kind="team">Team records</Pill></div>
      </>);
    case 4:
      return (<>
        <div className="text-h3 font-bold text-text-1">Days actually used {l('daysUsed', true)} <i className="text-caption font-semibold not-italic text-text-2">per farm</i></div>
        <div className="text-h3 font-bold text-text-1">Work-days recorded {l('workDaysRecorded', true)} <i className="text-caption font-semibold not-italic text-text-2">per farm</i></div>
        <p className="text-caption text-text-2">
          Last week, 7 at most. Days used by level: tried {l('tried', true)} · saved {l('saved', true)} · confirmed {l('confirmed', true)}. A week entered on Sunday is 1 day used and 6 work-days.
        </p>
        <LineReasons lines={tile.lines} />
        <div className="mt-2 flex gap-1.5"><Pill kind="app">App</Pill><Pill kind="practice">May include practice</Pill></div>
      </>);
    case 5:
      return (<>
        <div className="text-h3 font-bold text-text-1">Week 2: {l('week2')}</div>
        <div className="text-h3 font-bold text-text-1">Week 3: {l('week3')}</div>
        <p className="text-caption text-text-2">Only farms old enough to finish that week.</p>
        <LineReasons lines={tile.lines} />
        <div className="mt-2 flex gap-1.5"><Pill kind="app">App</Pill><Pill kind="practice">May include practice</Pill></div>
      </>);
    case 6: {
      const signal = (key: string, label: string, ofWord: string) => {
        const line = lineOf(tile.lines, key);
        return (
          <div className="flex justify-between gap-2" data-signal={key}>
            <span className="text-text-2">{label}</span>
            <b className="text-text-1">{line && line.value !== null && line.of !== null ? `${line.value} of ${line.of} ${ofWord}` : '—'}</b>
          </div>
        );
      };
      return (<>
        <div className="space-y-1 text-body">
          {signal('openedPastInformation', 'Opened past information', 'farms')}
          {signal('usedForDecision', 'Used it for a real decision', 'assessed')}
          {signal('replacedNotebook', 'Replaced notebook, memory or calls', 'assessed')}
        </div>
        <p className="text-caption text-text-2">First line from the app, last 14 days; the other two from team records. “Don’t know” is never a no.</p>
        <LineReasons lines={tile.lines} />
        <div className="mt-2 flex gap-1.5"><Pill kind="app">App</Pill><Pill kind="team">Team records</Pill></div>
      </>);
    }
    case 7:
      return (<>
        {tile.notMeasuredReason === null ? <Figure tile={tile} unit="jobs" /> : <><div className="text-h2 font-bold text-text-1">—</div><Reason code={tile.notMeasuredReason} /></>}
        <p className="text-caption text-text-2">
          Last 14 days, one count per farm and work day. Seen by our team {l('seen')} · told by the farmer {l('told')} · {tile.assessed ?? '—'} farms assessed
        </p>
        <div className="mt-2 flex gap-1.5"><Pill kind="team">From team records</Pill></div>
      </>);
    case 8:
      // T18: once per check, every key detail right; how many were checked and the misses by kind, so the bigger pile is fixed first.
      return (<>
        <Figure tile={tile} unit="checks" />
        <p className="text-caption text-text-2" data-voice-checks>
          Plot, workers, amount and money all right, checked by a person. {l('checked')} checked · heard wrong {l('heardWrong')} · understood wrong {l('understoodWrong')} · added {l('added')} · missing {l('missing')}
        </p>
        <p className="text-caption text-text-2">Team test recordings only; farmers&rsquo; own recordings wait for the legal check of the consent notice.</p>
        <div className="mt-2 flex gap-1.5"><Pill kind="team">From team records</Pill></div>
      </>);
    case 9:
      return (<>
        <Figure tile={tile} unit="" />
        <p className="text-caption text-text-2">
          Last 7 days. {l('failed')} failed · {l('notSaved')} not saved · {l('savedNotConfirmed')} saved, not confirmed · {l('correctedLater')} corrected later · usual wait {l('usualWaitSeconds')} seconds
        </p>
        <LineReasons lines={tile.lines} />
        <div className="mt-2 flex gap-1.5"><Pill kind="app">Counts from the app</Pill></div>
      </>);
    case 10:
      return (<>
        <Figure tile={tile} unit="farms" />
        <p className="text-caption text-text-2">
          Open alert in the first two rows today; each one is in Today. {l('neededHelp')} needed step-by-step help this week
          {lineOf(tile.lines, 'alertsNotMeasured')?.value ? ` · ${l('alertsNotMeasured')} alerts not measured` : ''}
        </p>
        <LineReasons lines={tile.lines} keys={['neededHelp']} />
        <div className="mt-2 flex gap-1.5"><Pill kind="app">App</Pill><Pill kind="team">Team records</Pill></div>
      </>);
    default:
      return <Figure tile={tile} unit="" />;
  }
}

function TileCard({ tile }: { tile: PilotTile }) {
  const item = itemOf(tile.key);
  return (
    <div className={cx(CARD, 'p-4')} data-box={tile.key}>
      <h4 className="text-body font-semibold text-text-1"><em className="mr-1.5 not-italic text-text-2">{tile.number}</em>{item.name}</h4>
      <TileBody tile={tile} />
      <NoteOpener itemKey={tile.key} />
    </div>
  );
}

const QUESTION_GROUPS: PilotGroup[] = ['joining', 'comingBack', 'working', 'cost'];

function Tiles({ tiles }: { tiles: PilotTile[] }) {
  return (
    <>
      {QUESTION_GROUPS.map((group) => {
        const keys = PILOT_ITEMS.filter((i) => i.group === group).map((i) => i.key);
        const mine = tiles.filter((t) => keys.includes(t.key));
        return (
          <section key={group} className="space-y-3" data-question={group}>
            <h2 className="text-h2 font-bold text-text-1">{PILOT_GROUP_TITLES[group]}</h2>
            <div className={cx('grid gap-4', mine.length === 2 ? 'md:grid-cols-2' : 'md:grid-cols-2 xl:grid-cols-4')}>
              {mine.map((t) => <TileCard key={t.key} tile={t} />)}
            </div>
          </section>
        );
      })}
    </>
  );
}

// ── the page ────────────────────────────────────────────────────────────────

function farmIdsOf(data: PilotOverview | null): string[] {
  if (!data) return [];
  const ids = new Set<string>();
  data.today.items.forEach((i) => { if (i.farmId) ids.add(i.farmId); });
  data.alertRows.forEach((r) => r.alerts.forEach((a) => a.farms.forEach((f) => ids.add(f))));
  return [...ids].sort();
}

export default function PilotOverviewPage() {
  const query = usePilotOverview();
  const data = query.data ?? null;
  const farmIds = useMemo(() => farmIdsOf(data), [data]);
  const { contacts, refused } = useFarmContactsState(farmIds, { namesOnly: true });
  // A farm is shown by its name, or as "Open farm" (a link to its page) when no name is at hand: never by its id.
  const nameOf = (id: string) => contacts.get(id.toLowerCase())?.name ?? null;
  const queryClient = useQueryClient();
  // After a Today step: this list, the team records and the farm pages are read again (the row waits for it).
  const onTodayChanged = () => refreshAfterSave(queryClient);

  const problem = query.isError ? classifyMisError(query.error) : null;
  const signedOut = query.isError && axios.isAxiosError(query.error) && query.error.response?.status === 401;

  let body: ReactNode;
  if (signedOut) body = null;
  else if (query.isPending) body = <LoadingState label="Counting the pilot numbers" />;
  else if (problem?.kind === 'denied') body = <NotMeasuredPanel title="Not shown to this account" why={`${problem.message} ${problem.remedy}`} />;
  else if (problem) body = <LoadFailed error="The pilot numbers could not be counted just now. Nothing on this page is a zero." what="the pilot numbers" onRetry={() => { void query.refetch(); }} />;
  else if (data) {
    body = (
      <div className="space-y-6">
        <MainPanel main={data.main} />
        <TodayPanel data={data} nameOf={nameOf} onChanged={onTodayChanged} />
        <FarmNamesNeedTick refused={refused} />
        <AlertsPanel rows={data.alertRows} nameOf={nameOf} />
        <Tiles tiles={data.tiles} />
        <p className="text-caption text-text-2">Company MIS stays one click away: <b>Company MIS › Overview</b> in the left menu.</p>
      </div>
    );
  } else body = null;

  return (
    <div className="mx-auto max-w-[1360px] text-stone-900" data-testid="pilot-overview">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-h1 font-bold text-text-1"><FlaskConical size={22} aria-hidden="true" />Pilot Overview</h1>
          <p className="mt-1 text-body text-text-2">
            Real work = a saved entry with at least one work line, from a pilot farm, not practice. Every share shows its count beside it.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-stone-100 px-3 py-1 text-caption text-text-2" data-counted-at="true">
            Read from the app: {data ? fmtIndiaTime(data.countedAtUtc) : '—'}
          </span>
          <button type="button" className="rounded-full bg-stone-900 px-3 py-1 text-caption font-semibold text-white" onClick={() => { void query.refetch(); }}>
            Refresh
          </button>
        </div>
      </div>
      {body}
    </div>
  );
}

