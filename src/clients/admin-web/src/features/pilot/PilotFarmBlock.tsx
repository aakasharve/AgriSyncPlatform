/**
 * THE FARM RESEARCH PAGE'S PILOT BLOCK (pilot measurement plan v2, frozen 11 Dec 2026; approved picture v2.1, the farm page).
 * Drawn on the one-farm page for the team's own seats only (read on the company-numbers tick and a Platform seat, as the server
 * checks again), from `GET /shramsafal/admin/pilot/farms/{farmId}`.
 *
 * T11: the pilot day, the kinds of days (by the phone's day), practice records one by one, the 14-day strip (by the day the work
 * was done; each square the best record of its day), what the app did (the Pilot Overview's own boxes for this farm), the research
 * events newest first, and the next action from the Today rules only. T16: People on this farm (counts only, and the owner's
 * name the page already shows). Every number prints its count, or "Not measured yet:" and the reason; never a 0 for an unknown.
 */
import { useState, type ReactNode } from 'react';
import { LoadFailed, LoadingState } from '@/components/state';
import { ResearchEventForm } from '@/features/pilot/ResearchEventForm';
import { BTN_PRIMARY } from '@/features/pilot/TeamRecordsUi';
import { useTeamWrite } from '@/features/pilot/teamRecords';
import { CARD, cx } from '@/features/mis/MisUi';
import {
  LineReasons, NoteOpener, Pill, Reason, itemOf, lineOf, lineText, todayActionText,
} from '@/features/pilot/PilotUi';
import { share, type PilotAlertBox, type PilotLine, type PilotTile } from '@/features/pilot/pilotOverview';
import {
  DAY_KIND_LABELS, PEOPLE_ROWS, eventWord, usePilotFarm,
  type PilotDayCell, type PilotDayKind, type PilotDays, type PilotFarm, type PilotFarmEvent, type PilotPeople,
} from '@/features/pilot/pilotFarm';

/** "4 Dec": an India day as the server sends it (yyyy-mm-dd), never shifted by the browser's zone. */
function dayText(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? day : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

// ── the days ────────────────────────────────────────────────────────────────

function DayTile({ title, line, children }: { title: string; line: PilotLine | undefined; children?: ReactNode }) {
  return (
    <div className="rounded-xl bg-stone-50 p-3" data-day-tile={line?.key ?? title}>
      <h4 className="text-caption font-semibold text-text-1">{title}</h4>
      <div className="text-h2 font-bold tabular-nums text-text-1">{lineText(line)}</div>
      {children && <p className="text-caption text-text-2">{children}</p>}
    </div>
  );
}

function DaysPanel({ days }: { days: PilotDays }) {
  const l = (key: string) => lineOf(days.lines, key);
  return (
    <section className={cx(CARD, 'p-6')} data-box="farm.days">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-h3 font-bold text-text-1">Days since joining the pilot</h3>
        <span className="flex gap-1.5"><Pill kind="team">Team records</Pill><Pill kind="app">Test app</Pill></span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-5">
        <DayTile title="Days we know on their own" line={l('weKnow')} />
        <DayTile title="Days that seem on their own" line={l('seems')}>
          No help with those entries recorded. In the estimate, not the main number.
        </DayTile>
        <DayTile title="Days with our help" line={l('withOurHelp')}>
          Small tip or our reminder {lineText(l('farmerLed'))} · step-by-step {lineText(l('stepByStep'))} · entered by our team{' '}
          {lineText(l('enteredByOurTeam'))}
        </DayTile>
        <DayTile title="Days not known" line={l('notKnown')}>
          Real work, but no one can say how it was done. Never counted as on their own.
        </DayTile>
        <DayTile title="Practice records" line={l('practiceRecords')}>
          Sample-plot records and the record made in a demo. A real record that day still counts.
        </DayTile>
      </div>
      <table className="mt-3 w-full text-left text-body">
        <tbody>
          {[
            ['farmerLedTotal', 'Farmer-led days (we know, seems, or a small tip or our reminder)'],
            ['savedNotConfirmed', 'Saved, not confirmed'],
            ['noFarmWork', 'No farm work (not missed)'],
            ['onlyPractice', 'Only practice that day'],
            ['noEntry', 'No entry'],
            ['phoneTimeMissingOrDoubtful', 'Records with the phone time missing or doubtful (server time used)'],
          ].map(([key, label]) => (
            <tr key={key} className="border-t border-stone-100" data-day-line={key}>
              <td className="py-1.5 pr-3">{label}</td>
              <td className="py-1.5 text-right font-semibold tabular-nums text-text-1">{lineText(l(key))}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <LineReasons lines={days.lines} />
      <p className="mt-2 text-caption text-text-2">
        Days are counted by the phone&rsquo;s day, from pilot day 1 to today; each day takes the best record it has.
      </p>
      <NoteOpener itemKey="pilot.main" label="About these numbers" />
    </section>
  );
}

const SQUARE: Readonly<Record<PilotDayKind, string>> = {
  weKnow: 'bg-emerald-600 text-white',
  seems: 'bg-sky-200 text-sky-900',
  farmerLed: 'bg-amber-200 text-amber-900',
  stepByStep: 'bg-amber-200 text-amber-900',
  enteredByOurTeam: 'bg-amber-200 text-amber-900',
  notKnown: 'bg-white text-text-2 ring-1 ring-stone-400',
  savedNotConfirmed: 'bg-white ring-2 ring-emerald-600',
  noFarmWork: 'bg-stone-100 text-text-2 ring-1 ring-stone-300',
  onlyPractice: 'bg-stone-200 text-text-2 ring-1 ring-stone-300',
  noEntry: 'bg-white ring-1 ring-dashed ring-stone-300 border border-dashed border-stone-300',
  notYet: 'bg-stone-50 text-text-3',
};

// The console keeps ONE hatch, and it means "not measured" (globals.css, .chart-gap-hatch): a practice-only day is drawn with a
// single stroke instead of the picture's hatch.
const MARK: Partial<Record<PilotDayKind, string>> = { notKnown: '?', noFarmWork: '·', onlyPractice: '/' };

function Square({ cell }: { cell: PilotDayCell }) {
  return (
    <div className="flex flex-col items-center gap-1 text-[11px] text-text-2" data-strip-day={cell.day} data-kind={cell.kind}>
      <span>Day {cell.pilotDay}</span>
      <div
        className={cx('flex h-8 w-8 items-center justify-center rounded-md text-body font-bold', SQUARE[cell.kind])}
        title={`${dayText(cell.day)}: ${DAY_KIND_LABELS[cell.kind]}`}
        aria-label={`Day ${cell.pilotDay}, ${dayText(cell.day)}: ${DAY_KIND_LABELS[cell.kind]}`}
      >
        {MARK[cell.kind] ?? ''}
      </div>
    </div>
  );
}

function StripPanel({ days }: { days: PilotDays }) {
  const legend: PilotDayKind[] = ['weKnow', 'seems', 'farmerLed', 'notKnown', 'savedNotConfirmed', 'onlyPractice', 'noFarmWork', 'noEntry'];
  return (
    <section className={cx(CARD, 'p-6')} data-box="farm.strip">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-h3 font-bold text-text-1">14 days at a glance</h3>
        <span className="text-caption text-text-2">Pilot day 1 to 14; after day 14 the latest 14 days</span>
      </div>
      {days.notMeasuredReason !== null ? (
        <div className="mt-2"><Reason code={days.notMeasuredReason} /></div>
      ) : (
        <div className="mt-3 grid grid-cols-7 gap-2 md:grid-cols-14">
          {days.strip.map((c) => <Square key={c.day} cell={c} />)}
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-3 text-caption text-text-2">
        {legend.map((k) => (
          <span key={k} className="inline-flex items-center gap-1">
            <span className={cx('inline-flex h-3.5 w-3.5 items-center justify-center rounded-sm text-[9px]', SQUARE[k])}>{MARK[k] ?? ''}</span>
            {k === 'farmerLed' ? 'With our help' : DAY_KIND_LABELS[k]}
          </span>
        ))}
      </div>
      <p className="mt-2 text-caption text-text-2">
        Each square shows the best record of the day the work was done: a day with a demo and a real record shows the real record.
      </p>
    </section>
  );
}

// ── what the app did ────────────────────────────────────────────────────────

function tileOf(tiles: PilotTile[], key: string): PilotTile | undefined {
  return tiles.find((t) => t.key === key);
}

function alertOf(alerts: PilotAlertBox[], key: string): PilotAlertBox | undefined {
  return alerts.find((a) => a.key === key);
}

/** One farm's alert: on or off for this farm, or the reason it is not measured. */
function alertText(a: PilotAlertBox | undefined): string {
  if (!a || a.on === null || a.count === null) return '—';
  return a.on ? 'Yes, open now' : 'No';
}

function AppRow({ itemKey, label, value, reason, source }: {
  itemKey: string; label: string; value: string; reason: string | null; source: 'app' | 'team';
}) {
  return (
    <tr className="border-t border-stone-100 align-top" data-box={itemKey}>
      <td className="py-2 pr-3">
        {label} <Pill kind={source}>{source === 'app' ? 'real count from the test app' : 'from team records'}</Pill>
        {reason !== null && <Reason code={reason} />}
        <NoteOpener itemKey={itemKey} />
      </td>
      <td className="py-2 text-right font-semibold tabular-nums text-text-1" data-app-value={itemKey}>{value}</td>
    </tr>
  );
}

function AppPanel({ app }: { app: NonNullable<PilotFarm['app']> }) {
  const voice = tileOf(app.tiles, 'pilot.voiceToRecord');
  const looked = tileOf(app.tiles, 'pilot.lookedBack');
  const found = tileOf(app.tiles, 'pilot.workFound');
  const opened = looked ? lineOf(looked.lines, 'openedPastInformation') : undefined;
  const v = (key: string) => lineText(voice ? lineOf(voice.lines, key) : undefined);
  const started = alertOf(app.alerts, 'alert.startedNotSaved');
  const twice = alertOf(app.alerts, 'alert.failedTwice');
  const refused = alertOf(app.alerts, 'alert.refusedWaiting');
  const reasonOf = (a: PilotAlertBox | undefined) => (a && (a.on === null || a.count === null) ? a.notMeasuredReason : null);
  return (
    <section className={cx(CARD, 'p-6')} data-box="farm.app">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-h3 font-bold text-text-1">What worked, what failed</h3>
        <span className="text-caption text-text-2">The Pilot Overview&rsquo;s own boxes, for this farm</span>
      </div>
      <table className="mt-3 w-full text-left text-body">
        <tbody>
          <AppRow
            itemKey="pilot.voiceToRecord" source="app"
            label="Voice recordings of the last 7 days that became a confirmed record"
            value={voice && voice.count !== null && voice.of !== null ? share(voice.count, voice.of) : '—'}
            reason={voice && voice.count === null ? voice.notMeasuredReason : null}
          />
          <tr className="border-t border-stone-100" data-app-value="pilot.voiceToRecord.rest">
            <td className="py-2 pr-3">Recordings failed · not saved · saved, not confirmed</td>
            <td className="py-2 text-right font-semibold tabular-nums text-text-1">
              {v('failed')} · {v('notSaved')} · {v('savedNotConfirmed')}
            </td>
          </tr>
          <AppRow
            itemKey="alert.startedNotSaved" source="app" label="Typed entry started but not saved"
            value={alertText(started)} reason={reasonOf(started)}
          />
          <AppRow
            itemKey="alert.failedTwice" source="app" label="Failed twice in a day"
            value={alertText(twice)} reason={reasonOf(twice)}
          />
          <AppRow
            itemKey="pilot.lookedBack" source="app" label="Looked back at a past day in the last 14 days"
            value={opened && opened.value !== null ? (opened.value > 0 ? 'Yes' : 'No') : '—'}
            reason={opened && opened.value === null ? opened.notMeasuredReason : null}
          />
          <AppRow
            itemKey="pilot.workFound" source="team" label="Work found in the app (jobs our team noted in the last 14 days)"
            value={found && found.count !== null && found.of !== null ? `${share(found.count, found.of)} jobs` : '—'}
            reason={found && found.count === null ? found.notMeasuredReason : null}
          />
          <AppRow
            itemKey="alert.refusedWaiting" source="app" label="Saved work refused, still waiting"
            value={alertText(refused)} reason={reasonOf(refused)}
          />
        </tbody>
      </table>
      {voice && <LineReasons lines={voice.lines} keys={['failed', 'notSaved', 'savedNotConfirmed']} />}
    </section>
  );
}

// ── people (T16) ────────────────────────────────────────────────────────────

function PeoplePanel({ people, ownerName }: { people: PilotPeople; ownerName: string | null }) {
  const item = itemOf('farm.collaboration');
  return (
    <section className={cx(CARD, 'p-6')} data-box="farm.collaboration">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-h3 font-bold text-text-1">{item.name}</h3>
        <span className="text-caption text-text-2">
          {dayText(people.from)} to {dayText(people.to)}
        </span>
      </div>
      <table className="mt-3 w-full text-left text-body">
        <tbody>
          <tr className="border-t border-stone-100" data-people-row="owner">
            <td className="py-2 pr-3">
              Owner <span className="block text-caption text-text-2">from the farm&rsquo;s members</span>
            </td>
            <td className="py-2 text-right font-semibold tabular-nums text-text-1">{ownerName ?? 'Name not recorded'}</td>
          </tr>
          {PEOPLE_ROWS.map((row) => (
            <tr key={row.label} className="border-t border-stone-100" data-people-row={row.keys.join('+')}>
              <td className="py-2 pr-3">
                {row.label}{' '}
                <Pill kind={row.source}>{row.source === 'app' ? 'real count from the test app' : 'only from team records'}</Pill>
              </td>
              <td className="py-2 text-right font-semibold tabular-nums text-text-1">
                {row.keys.map((k) => lineText(lineOf(people.lines, k))).join(' · ')}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <LineReasons lines={people.lines} />
      <p className="mt-3 text-caption text-text-2">
        Family or a mukadam recording for the owner is the farm&rsquo;s normal way of working and counts as the farm&rsquo;s own use.
      </p>
      <NoteOpener itemKey="farm.collaboration" label="About this section" />
    </section>
  );
}

// ── next action and research events ─────────────────────────────────────────

/** The rules that raise a Today item (the server's Today list): the trust-broken and farmer-stuck alerts, then the rest. */
const TODAY_RULES: readonly string[] = [
  ...['alert.refusedWaiting', 'alert.doubleMoney', 'alert.lostOnPhone', 'alert.otherFarmSeen', 'alert.eventsNotRecorded',
    'alert.signInFailed', 'alert.failedTwice', 'alert.noFirstRecord', 'alert.crash'].map((key) => itemOf(key).name),
  'Ready for a visit', 'Follow-up due', 'Research check due',
];

function NextActionPanel({ next }: { next: NonNullable<PilotFarm['nextAction']> }) {
  return (
    <section className={cx(CARD, 'p-6')} data-box="farm.nextAction">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-h3 font-bold text-text-1">Next action</h3>
        <span className="text-caption text-text-2">Only from the Today rules</span>
      </div>
      {next.notMeasuredReason !== null ? (
        <div className="mt-2"><Reason code={next.notMeasuredReason} /></div>
      ) : next.item ? (
        <div className="mt-2" data-next-action={next.item.itemKey}>
          <p className="text-h3 font-bold text-text-1">{todayActionText(next.item)}</p>
          <p className="text-caption text-text-2">
            Owner: {next.item.ownerName ?? 'No owner yet'} · Due: {next.item.due ? dayText(next.item.due) : '—'} · Status:{' '}
            {next.item.status === 'open' ? 'Open' : next.item.status}
          </p>
        </div>
      ) : (
        <p className="mt-2 text-h3 font-bold text-text-1" data-next-action="none">Nothing needed today</p>
      )}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {TODAY_RULES.map((r) => <span key={r} className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] text-text-2">{r}</span>)}
      </div>
      <NoteOpener itemKey="today.actions" label="About this list" />
    </section>
  );
}

function EventCard({ e }: { e: PilotFarmEvent }) {
  const ev = e.event;
  return (
    <li className="rounded-xl bg-stone-50 p-3 text-caption text-text-2" data-event={ev.eventId}>
      <p>
        <b className="text-text-1">{eventWord('kind', ev.kind)} · {dayText(ev.eventDate)}</b> · Who: {eventWord('personRole', ev.personRole)}
        {' '}· How we know: {eventWord('evidence', ev.evidence)}
      </p>
      {ev.aboutUse && (
        <p>
          About work on: {ev.workDay ? dayText(ev.workDay) : '—'} · What made them use it: {eventWord('trigger', ev.trigger)} · How
          much help: {eventWord('assistance', ev.assistance)}
        </p>
      )}
      <p>
        Part of the app: {eventWord('part', ev.part)} · Why: {eventWord('reason', ev.reason)} · Team minutes:{' '}
        {ev.teamMinutes ?? '—'} · Outcome: {eventWord('outcome', ev.outcome)}
      </p>
      {ev.jobsNoted !== null && ev.jobsFound !== null && <p>Jobs found in the app: {ev.jobsFound} of {ev.jobsNoted}</p>}
      <p className="text-text-1">{ev.wordsErased ? 'The words of this event were removed.' : ev.whatHappened ?? '—'}</p>
      {(ev.followUp !== null || ev.followUpDue !== null) && (
        <p>
          Follow-up: {ev.followUp ?? '—'} · Owner: {e.followUpOwnerName ?? 'No owner yet'} · Due:{' '}
          {ev.followUpDue ? dayText(ev.followUpDue) : '—'}
        </p>
      )}
      <p>Entered by: {e.enteredByName ?? 'not on the team list'}{ev.replacesEventId ? ' · corrects an earlier event' : ''}</p>
    </li>
  );
}

function EventsPanel({ events }: { events: NonNullable<PilotFarm['events']> }) {
  return (
    <section className={cx(CARD, 'p-6')} data-box="farm.events">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-h3 font-bold text-text-1">Research events</h3>
        <span className="text-caption text-text-2">Seen only by our team</span>
      </div>
      {events.notMeasuredReason !== null ? (
        <div className="mt-2"><Reason code={events.notMeasuredReason} /></div>
      ) : events.items.length === 0 ? (
        <p className="mt-2 text-caption text-text-2">No research event for this farm yet.</p>
      ) : (
        <ol className="mt-3 space-y-2">{events.items.map((e) => <EventCard key={e.event.eventId} e={e} />)}</ol>
      )}
      <p className="mt-2 text-caption text-text-2">
        Newest first. A correction is a new event that replaces the old one on this page; the old one is kept in history.
      </p>
    </section>
  );
}

// ── the block ───────────────────────────────────────────────────────────────

export function PilotFarmBlock({ farmId, ownerName, farmName = null }: { farmId: string; ownerName: string | null; farmName?: string | null }) {
  const { data, isLoading, error, refetch } = usePilotFarm(farmId, true);
  // T14 (coordinator, 15 Dec): the team note form opens here from "Add a note", on this farm only. Saving needs the write tick
  // the add routes need; without it the button is off and one line says why.
  const [adding, setAdding] = useState(false);
  const { canSave, note } = useTeamWrite();

  if (isLoading) return <LoadingState label="Loading the pilot block" height={160} />;
  if (error || !data) {
    return <LoadFailed error={error} what="this farm's pilot block" onRetry={() => void refetch()} />;
  }

  switch (data.status) {
    case 'notPilot':
      return (
        <p className="text-caption text-text-2" data-pilot-status="notPilot">
          Not a pilot farm: no owner of this farm joined with a pilot code.
        </p>
      );
    case 'excluded':
      return (
        <p className="text-caption text-text-2" data-pilot-status="excluded">
          Left out of the pilot counts: its owner is a listed test, staff or demo account, or joined with a team code.
        </p>
      );
    case 'notMeasured':
      return (
        <section className={cx(CARD, 'p-6')} data-pilot-status="notMeasured">
          <h3 className="text-h3 font-bold text-text-1">Pilot</h3>
          <div className="mt-2"><Reason code={data.notMeasuredReason} /></div>
        </section>
      );
    case 'pilot':
      return (
        <div className="flex flex-col gap-4" data-pilot-status="pilot">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-sky-50 px-2.5 py-1 text-caption font-semibold text-sky-800" data-pilot-day={data.pilotDay ?? ''}>
              Pilot day {data.pilotDay ?? '—'}
            </span>
            {data.startDay && <span className="text-caption text-text-2">joined {dayText(data.startDay)}</span>}
            <Pill kind="practice">May include practice</Pill>
            {!adding && (
              <button type="button" className={`${BTN_PRIMARY} ml-auto`} disabled={!canSave} onClick={() => setAdding(true)}>Add a note</button>
            )}
          </div>
          {note && <p className="text-caption font-semibold text-text-2" role="note" data-write-tick-note="true">{note}</p>}
          {adding && (
            <ResearchEventForm
              farms={[{ farmId, name: farmName }]}
              fixedFarmId={farmId}
              replaces={null}
              onCancel={() => setAdding(false)}
              // The form's save has already read this farm's block again (and marked Today and the team lists stale).
              onDone={() => setAdding(false)}
            />
          )}
          {data.days && <DaysPanel days={data.days} />}
          {data.days && <StripPanel days={data.days} />}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="flex flex-col gap-4">
              {data.app && <AppPanel app={data.app} />}
              {data.people && <PeoplePanel people={data.people} ownerName={ownerName} />}
            </div>
            <div className="flex flex-col gap-4">
              {data.nextAction && <NextActionPanel next={data.nextAction} />}
              {data.events && <EventsPanel events={data.events} />}
            </div>
          </div>
        </div>
      );
  }
}
