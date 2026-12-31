import { useQuery } from '@tanstack/react-query';
import { adminApi, type AdminResponse } from '@/lib/api';
import { keepPreviousDataWithinOrg, useOrgKey } from '@/lib/orgQuery';

/** The app version this person last used: their phone's, or the browser's when no phone was ever seen. */
export interface UserAppVersion { appVersion: string; lastUsedUtc: string; onPhone: boolean; }

export interface UserSummary {
  userId: string; phone: string; displayName: string | null; email: string | null;
  apps: string[]; createdAt: string; lastLoginAt: string | null;
  /** Null or absent: never seen using the app since versions are recorded. */
  appVersion?: UserAppVersion | null;
}
export interface UsersList {
  items: UserSummary[]; totalCount: number; page: number; pageSize: number;
  /** When the first app version was recorded. Null or absent: none is measured. */
  appVersionsCountedSinceUtc?: string | null;
  /** The number every release up to 1.0.17 reports. */
  legacyAppVersionNumber?: string | null;
}

/** Org in the key, and `keepPreviousData` stopped at the org boundary (A7, A25,
 *  T12 S3) — see the notes in `useFarms.ts` and `lib/orgQuery.ts`. */
export function useUsersList(
  page: number,
  pageSize: number,
  search?: string,
  /** `enabled: false` keeps the hook mounted but silent. See the note on
   *  `useFarmsList` — the command palette must not ASK for phone numbers the
   *  current scope says the reader may not see. */
  options?: { enabled?: boolean },
) {
  const org = useOrgKey();
  return useQuery<AdminResponse<UsersList>>({
    queryKey: ['users', 'list', org, page, pageSize, search],
    queryFn: async () => {
      const sp = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (search) sp.set('search', search);
      const { data } = await adminApi.get<AdminResponse<UsersList>>(`/shramsafal/admin/users?${sp}`);
      return data;
    },
    enabled: options?.enabled !== false,
    staleTime: 60_000, placeholderData: keepPreviousDataWithinOrg<AdminResponse<UsersList>>(org),
  });
}
