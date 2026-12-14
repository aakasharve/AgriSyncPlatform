/**
 * THE FARM RESEARCH PAGE'S PILOT BLOCK (pilot measurement plan v2, frozen 11 Dec 2026; approved picture v2.1, the farm page).
 * Drawn on the one-farm page for the team's own seats only (read on the company-numbers tick and a Platform seat, as the server
 * checks again), from `GET /shramsafal/admin/pilot/farms/{farmId}`.
 *
 * T16: People on this farm. Counts only, and the owner's name the page already shows; no phone and no other person's name. Every
 * line prints its count with what it is counted of, or "Not measured yet:" and the reason; the section opens its note
 * (`farm.collaboration`, plan §5).
 */
import { LoadFailed, LoadingState } from '@/components/state';
import { CARD, cx } from '@/features/mis/MisUi';
import { LineReasons, NoteOpener, Pill, Reason, itemOf, lineOf, lineText } from '@/features/pilot/PilotUi';
import { PEOPLE_ROWS, usePilotFarm, type PilotPeople } from '@/features/pilot/pilotFarm';

/** "4 Dec": an India day as the server sends it (yyyy-mm-dd), never shifted by the browser's zone. */
function dayText(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? day : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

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

export function PilotFarmBlock({ farmId, ownerName }: { farmId: string; ownerName: string | null }) {
  const { data, isLoading, error, refetch } = usePilotFarm(farmId, true);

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
          {data.people && <PeoplePanel people={data.people} ownerName={ownerName} />}
        </div>
      );
  }
}
