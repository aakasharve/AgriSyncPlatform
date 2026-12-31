import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { LoadingState, MetricLines, NotBuiltYet, PhoneText } from '@/components/state';
import { Button } from '@/components/ui/Button';
import { PersonName } from '@/components/ui/PersonName';
import { notMeasuredWords } from '@/lib/silentFarms';
import { farmNameFallback } from '@/lib/farmNames';
import { useShouldCallToday, type HalfState } from '@/hooks/useShouldCallToday';

/**
 * HOME (`/home`): the farms a person should call today (H9) and one idea (H8).
 *
 * Under the founder's rule (B23) a number shown twice lives only in the place
 * that stays, and a number that is not real is parked as an idea.
 *
 *  - H9, the call list, is real: the pilot farmers to contact (the same list
 *    the Pilot Overview shows), farms silent 7 to 29 days and farms with
 *    repeated problems in the last 7 days, merged by farm id, each saying why
 *    it is listed. "No farm to call today" appears only when every answer is
 *    real and empty; a failed or not-counted answer says so instead.
 *  - H8, monthly revenue, stays "Not built yet": no amount is stored anywhere.
 *
 * The lockup at the top is unchanged (brand contract: the halo sits under the
 * mark and behind no text).
 */
const CALL_RULE_LINE =
  'Pilot farmers to contact (the same list as Pilot Overview), farms quiet for 7 to 29 days, or 3 or more problems in the last 7 days.';

type Part = 'contact' | 'silent' | 'problems';

const PART_WORDS: Record<Part, string> = {
  contact: 'pilot farmers to contact',
  silent: 'quiet farms',
  problems: 'farms with repeated problems',
};

/** `why` is why the part could not be counted, in whole sentences. */
function partNote(part: Part, state: HalfState, why: string): string | null {
  const what = PART_WORDS[part];
  switch (state) {
    case 'ready':
      return null;
    case 'loading':
      return `Still loading the ${what}.`;
    case 'restricted':
      return `Your role cannot read the list of ${what}, so ${what} are not shown.`;
    case 'forbidden':
      return `The list of ${what} is not available for this account, so ${what} are not shown.`;
    case 'failed':
      return `Could not load the list of ${what}, so ${what} are not shown. This is not an empty list.`;
    case 'not-measured':
      return `${what.charAt(0).toUpperCase()}${what.slice(1)} could not be counted. ${why}`;
  }
}

function CallList() {
  const {
    rows, contactState, silentState, problemsState, notMeasuredReason, problemsNotMeasuredText, contactNotMeasuredText,
    contactUncountedText, callsWithoutFarm, pilot, churn, suffering,
  } = useShouldCallToday();

  const parts = [
    { part: 'contact' as const, state: contactState, why: contactNotMeasuredText ?? 'Not measured.', query: pilot },
    { part: 'silent' as const, state: silentState, why: notMeasuredWords(notMeasuredReason ?? ''), query: churn },
    { part: 'problems' as const, state: problemsState, why: problemsNotMeasuredText ?? 'Not measured.', query: suffering },
  ];
  const notes: { key: string; text: ReactNode }[] = parts.flatMap((p) => {
    const text = partNote(p.part, p.state, p.why);
    return text === null ? [] : [{ key: p.part, text }];
  });
  if (contactUncountedText !== null) {
    notes.push({ key: 'contact-uncounted', text: `Some pilot checks could not be finished, so a farmer may be missing here. ${contactUncountedText}` });
  }
  if (callsWithoutFarm.length > 0) {
    notes.push({
      key: 'contact-no-farm',
      text: (
        <>
          The report names no farm: {callsWithoutFarm.join(', ')}. See it on the{' '}
          <Link to="/pilot" className="underline">Pilot Overview</Link>.
        </>
      ),
    });
  }

  const failed = parts.filter((p) => p.state === 'failed');
  const canRetry = failed.length > 0;
  const anyLoading = parts.some((p) => p.state === 'loading');

  let body: ReactNode;
  if (rows.length === 0 && anyLoading) {
    body = <LoadingState label="Loading the call list…" height={120} />;
  } else if (rows.length === 0 && notes.length === 0) {
    body = (
      <p data-state="no-call-today" className="text-body text-text-1">
        No farm to call today.
      </p>
    );
  } else {
    body = (
      <>
        {notes.length > 0 && (
          <div
            role={canRetry ? 'alert' : 'status'}
            data-state={canRetry ? 'load-failed' : 'half-not-shown'}
            className="mb-3 rounded-panel bg-tint-red px-4 py-3"
          >
            {notes.map((n) => (
              <p key={n.key} data-half={n.key} className="text-body text-text-2">
                {n.text}
              </p>
            ))}
            {canRetry && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={() => failed.forEach((p) => void p.query.refetch())}
              >
                Retry
              </Button>
            )}
          </div>
        )}
        {rows.length > 0 && (
          <ul className="flex flex-col divide-y divide-border">
            {rows.map((r) => (
              <li key={r.farmId} data-farm-id={r.farmId} className="flex flex-col gap-0.5 py-2">
                <span className="break-words text-body font-semibold text-text-1">
                  <PersonName name={r.name ?? ''} fallback={farmNameFallback(r.name, r.farmId, `${r.farmId.slice(0, 8)}…`)} />
                </span>
                <span className="text-body text-text-2">
                  {/* A phone the caller may not see is "Hidden for you", never "Phone not recorded" (CR-3). */}
                  <PhoneText
                    value={r.ownerPhone}
                    whenNone={r.phoneKnown ? 'Phone not recorded' : 'Phone not fetched'}
                  />
                </span>
                <span className="text-caption text-text-3">
                  {r.reasons.map((x) => x.label).join('; ')}
                </span>
              </li>
            ))}
          </ul>
        )}
      </>
    );
  }

  return (
    <section
      aria-label="Farms a person should call today"
      data-metric="home-call-list"
      className="rounded-panel bg-tint-grey px-5 py-4 text-left"
    >
      <h3 className="text-h3 font-semibold text-text-1">Farms a person should call today</h3>
      <MetricLines metric="home-call-list" className="mt-1" />
      <p data-testid="home-call-rule" className="mt-1 mb-3 text-caption text-text-3">
        {CALL_RULE_LINE}
      </p>
      {body}
    </section>
  );
}

export default function HomePage() {
  return (
    <div className="flex flex-col gap-6">
      <header className="relative flex flex-col items-center gap-4 pt-6 pb-9 text-center">
        <span
          aria-hidden="true"
          className="brand-hero-halo pointer-events-none absolute top-0 left-1/2 -z-10 h-[260px] w-[min(560px,90%)] -translate-x-1/2 rounded-full"
        />

        <img
          src="/brand/logo-full.webp"
          alt="Shram Safal"
          width={1100}
          height={330}
          loading="eager"
          decoding="async"
          className="brand-hero-mark h-[clamp(64px,9vw,104px)] w-auto object-contain drop-shadow-[0_10px_28px_rgba(15,92,61,0.16)]"
        />

        <p className="text-caption tracking-[0.16em] text-text-2 uppercase">Admin console</p>
      </header>

      <div>
        <h1 className="text-h1 font-bold text-text-1">Home</h1>
        <p className="mt-1 max-w-[var(--text-measure)] text-body text-text-2">
          The farms to call today are below. Monthly revenue waits until there is real data behind
          it. The company numbers are on the Company MIS pages.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <NotBuiltYet metric="home-mrr" />
        <CallList />
      </div>
    </div>
  );
}
