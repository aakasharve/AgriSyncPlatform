import { useMemo } from 'react';
import { ModuleKeys } from '@/lib/moduleKeys';
import { analyticsFlagFromMeta, analyticsNotMeasuredSentence } from '@/lib/analyticsNotMeasured';
import { isForbiddenError } from '@/lib/silentFarms';
import { useAdminScope } from './useAdminScope';
import { useFarmContactsState } from './useFarmContacts';
import { useSilentChurn, useSuffering, type SilentFarm, type SufferingItem } from './useFarms';
import {
  contactReason, pilotFarmersToContact, pilotReason, pilotReasonPrefix, uncountedContactChecks, usePilotOverview,
  type PilotTodayItem,
} from '@/features/pilot/pilotOverview';

/**
 * FARMS A PERSON SHOULD CALL TODAY (Home, H9; CR-2e C26/C27/C28).
 *
 * Three real answers (parts), merged by farm id:
 *   - the pilot farmers to contact: the SAME list the Pilot Overview shows (`pilotFarmersToContact`; founder,
 *     31 Dec 2026: the two pages must never disagree),
 *   - silent farms in the bands 7-13 and 14-29 days, and
 *   - farms with repeated problems in the last 7 days (the Suffering list).
 *
 * Every row takes its name and phone from the silent answer when that answer
 * names the farm (any band). Only a farm the silent answer does not name is
 * looked up in `useFarmContacts`; until that answers, its phone is "not fetched".
 *
 * Each part has its own state. A part that is not counted never hides the other
 * parts' real rows. The list is "empty" only when ALL parts are real and empty.
 */

export interface CallReason {
  kind: 'contact' | 'silent' | 'problems';
  /** Plain words, e.g. "Gone quiet 9 days". */
  label: string;
}

export interface CallRow {
  farmId: string;
  /** Null while a farm's name has not been fetched (or is unknown). */
  name: string | null;
  ownerPhone: string | null;
  /** False while the phone is still being fetched or its fetch failed. A real null is true. */
  phoneKnown: boolean;
  daysSilent: number | null;
  reasons: CallReason[];
}

export type HalfState =
  | 'loading'
  | 'failed'
  | 'not-measured'
  | 'restricted'
  | 'forbidden'
  | 'ready';

const CALL_BANDS = new Set(['7-13', '14-29']);

export interface ContactLookup {
  get(key: string): { name: string; ownerPhone: string | null } | undefined;
}

export function mergeCallList(
  silent: SilentFarm[],
  suffering: SufferingItem[],
  contacts: ContactLookup,
  toContact: PilotTodayItem[] = [],
): CallRow[] {
  const byFarm = new Map<string, CallRow>();
  const silentById = new Map<string, SilentFarm>();
  for (const f of silent) silentById.set(f.farmId.toLowerCase(), f);

  /* Rows are keyed by farm id, never by name: two farms with the same name are two rows. */
  const add = (farmId: string, reason: CallReason) => {
    const key = farmId.toLowerCase();
    const existing = byFarm.get(key);
    if (existing) {
      if (!existing.reasons.some((r) => r.label === reason.label)) existing.reasons.push(reason);
      return;
    }
    const named = silentById.get(key);
    const contact = named ? undefined : contacts.get(key);
    byFarm.set(key, {
      farmId,
      name: named?.name ?? contact?.name ?? null,
      ownerPhone: named?.ownerPhone ?? contact?.ownerPhone ?? null,
      phoneKnown: named !== undefined || contact !== undefined,
      daysSilent: named?.daysSilent ?? null,
      reasons: [reason],
    });
  };

  for (const i of toContact) {
    if (i.farmId !== null) add(i.farmId, { kind: 'contact', label: contactReason(i) });
  }
  for (const f of silent) {
    if (!CALL_BANDS.has(f.band)) continue;
    add(f.farmId, {
      kind: 'silent',
      label:
        f.daysSilent === null
          ? 'Gone quiet, days not measured'
          : `Gone quiet ${f.daysSilent} ${f.daysSilent === 1 ? 'day' : 'days'}`,
    });
  }
  for (const s of suffering) {
    add(s.farmId, { kind: 'problems', label: 'Repeated problems in the last 7 days' });
  }

  return [...byFarm.values()].sort(
    (a, b) =>
      b.reasons.length - a.reasons.length ||
      (b.daysSilent ?? -1) - (a.daysSilent ?? -1) ||
      (a.name ?? a.farmId).localeCompare(b.name ?? b.farmId) ||
      a.farmId.localeCompare(b.farmId),
  );
}

export function useShouldCallToday() {
  const { canRead, isPlatformAdmin, controlRoom } = useAdminScope();
  const mayReadSuffering = canRead(ModuleKeys.FarmsSuffering);
  const mayReadChurn = canRead(ModuleKeys.FarmsSilentChurn);

  /* Fail closed at the request: Home has no route guard, and a denial
     invalidates the cached scope and would loop. */
  const suffering = useSuffering({ enabled: mayReadSuffering });
  const churn = useSilentChurn({ enabled: mayReadChurn });
  /* The Overview route's own two gates: the company-numbers tick and a control-room seat. */
  const mayReadPilot = canRead(ModuleKeys.MetricsNsm) && (isPlatformAdmin || controlRoom !== null);
  const pilot = usePilotOverview({ enabled: mayReadPilot });

  const notMeasuredReason = churn.data?.data.notMeasuredReason ?? null;
  /* W-1: while the server says app events are not being recorded, the Suffering answer is not a
     list of farms with no problems; it is not measured, and the problems half says so. */
  const problemsFlag = analyticsFlagFromMeta(suffering.data?.meta);
  const problemsNotMeasuredText = problemsFlag ? analyticsNotMeasuredSentence(problemsFlag) : null;

  const silentFarms = useMemo(() => churn.data?.data.farms ?? [], [churn.data]);
  const sufferingItems = useMemo(() => suffering.data?.data ?? [], [suffering.data]);

  const toContact = useMemo(() => (pilot.data ? pilotFarmersToContact(pilot.data) : null), [pilot.data]);
  const contactState: HalfState = !mayReadPilot
    ? 'restricted'
    : pilot.isError
      ? isForbiddenError(pilot.error)
        ? 'forbidden'
        : 'failed'
      : toContact === null
        ? 'loading'
        : toContact.notMeasuredReason !== null
          ? 'not-measured'
          : 'ready';
  const contactItems = useMemo(
    () => (contactState === 'ready' && toContact ? toContact.items : []),
    [contactState, toContact],
  );
  const contactNotMeasuredText = toContact?.notMeasuredReason
    ? `${pilotReasonPrefix(toContact.notMeasuredReason)} ${pilotReason(toContact.notMeasuredReason)}`
    : null;
  /** Checks that found nobody because they could not be finished, and calls whose report names no farm. */
  const contactUncountedText = contactState === 'ready' && toContact ? uncountedContactChecks(toContact.uncounted) : null;
  const callsWithoutFarm = useMemo(() => contactItems.filter((i) => i.farmId === null).map(contactReason), [contactItems]);

  /* m7 and round 2: the problems half shows farms only when it is ready (allowed, loaded, not failed,
     not forbidden, not flagged not-recording). Otherwise no owner phone is fetched for its farms,
     whatever older data is in hand: each fetch writes a History look that the trust report counts. */
  const problemsShown = mayReadSuffering && !suffering.isError && !suffering.isLoading && !problemsFlag;
  const unnamedIds = useMemo(() => {
    const named = new Set(silentFarms.map((f) => f.farmId.toLowerCase()));
    const listed = [
      ...contactItems.flatMap((i) => (i.farmId === null ? [] : [i.farmId])),
      ...(problemsShown ? sufferingItems.map((s) => s.farmId) : []),
    ];
    return [...new Set(listed.map((id) => id.toLowerCase()))].filter((id) => !named.has(id));
  }, [silentFarms, sufferingItems, problemsShown, contactItems]);
  const { contacts, failed: contactsFailed } = useFarmContactsState(unnamedIds);

  const silentState: HalfState = !mayReadChurn
    ? 'restricted'
    : churn.isError
      ? isForbiddenError(churn.error)
        ? 'forbidden'
        : 'failed'
      : churn.isLoading
        ? 'loading'
        : notMeasuredReason
          ? 'not-measured'
          : 'ready';
  const problemsState: HalfState = !mayReadSuffering
    ? 'restricted'
    : suffering.isError
      ? isForbiddenError(suffering.error)
        ? 'forbidden'
        : 'failed'
      : suffering.isLoading
        ? 'loading'
        : problemsFlag
          ? 'not-measured'
          : 'ready';

  const rows = useMemo(
    () =>
      mergeCallList(
        silentState === 'ready' ? silentFarms : [],
        problemsState === 'ready' ? sufferingItems : [],
        contacts,
        contactItems,
      ),
    [silentFarms, sufferingItems, contacts, silentState, problemsState, contactItems],
  );

  return {
    rows,
    silentState,
    problemsState,
    contactState,
    contactNotMeasuredText,
    contactUncountedText,
    callsWithoutFarm,
    notMeasuredReason,
    problemsNotMeasuredText,
    contactsFailed,
    churn,
    suffering,
    pilot,
  };
}
