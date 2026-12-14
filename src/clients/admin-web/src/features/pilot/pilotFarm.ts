/**
 * ONE FARM'S PILOT BLOCK — the answer of `GET /shramsafal/admin/pilot/farms/{farmId}` (pilot measurement plan v2, frozen 11 Dec
 * 2026, T16) and the words the farm research page says for it. Every line prints a real count with what it is counted of, or
 * "Not measured yet:" and the server's reason; an unknown part is never drawn as 0.
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { adminApi } from '@/lib/api';
import { useOrgKey } from '@/lib/orgQuery';
import type { PilotLine } from '@/features/pilot/pilotOverview';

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

export interface PilotFarm {
  farmId: string;
  status: PilotFarmStatus;
  notMeasuredReason: string | null;
  startDay: string | null;
  people: PilotPeople | null;
  countedAtUtc: string;
}

const STATUSES: readonly string[] = ['pilot', 'notPilot', 'excluded', 'notMeasured'];

/** An answer without its parts fails closed (the block says it could not be counted), never draws a line from nothing. */
export function isPilotFarm(x: unknown): x is PilotFarm {
  if (typeof x !== 'object' || x === null) return false;
  const o = x as Record<string, unknown>;
  if (typeof o.status !== 'string' || !STATUSES.includes(o.status) || typeof o.countedAtUtc !== 'string') return false;
  if (o.status !== 'pilot') return true;
  const people = o.people as Record<string, unknown> | null | undefined;
  return typeof people === 'object' && people !== null && Array.isArray(people.lines);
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
  { label: 'Records by another person · approved by the owner', source: 'app', keys: ['byAnotherPerson', 'approvedByOwner'] },
  { label: 'Waiting for confirmation · disputed', source: 'app', keys: ['waiting', 'disputed'] },
  { label: 'Made for the owner because he could not', source: 'team', keys: ['becauseOwnerCouldNot'] },
];
