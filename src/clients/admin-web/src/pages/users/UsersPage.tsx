import { metaRefreshedAt } from '@/lib/api';
import { Users } from 'lucide-react';
import { DataList } from '@/components/data';
import type { DataListColumn } from '@/components/data';
import { Masked, MetricLines, NotMeasured, StandingNote } from '@/components/state';
import { FreshnessChip } from '@/components/ui/FreshnessChip';
import { PersonName } from '@/components/ui/PersonName';
import { analyticsFlagFromMeta, analyticsNotMeasuredSentence, type AnalyticsFlag } from '@/lib/analyticsNotMeasured';
import { legacyNote, legacyNumberFrom, versionLabel } from '@/lib/appVersion';
import { DATE_FORMATS, fmt } from '@/lib/format';
import { useListUrlState } from '@/lib/useListUrlState';
import { useUsersList } from '@/hooks/useUsers';
import type { UserSummary } from '@/hooks/useUsers';

/**
 * USERS — the account list, and the screen where an absence has to say why.
 *
 * ── WHAT SURVIVES EXACTLY ────────────────────────────────────────────────
 *  A17  server pagination at 50 per page, `?page` in the URL, `totalPages`
 *       derived from the SERVER's totalCount. The client never slices.
 *  A18  `?search` URL-synced.
 *  A20  the functional updater (never the object form, which drops `?org=`)
 *       and page reset to 1 on a search change.
 *  A21  the search draft is NOT URL-synced until Enter or the Search button.
 *       The trim lives in `useListUrlState` (T7), not here.
 *  A24  the AdminResponse envelope behind the freshness chip.
 *  A25  `keepPreviousData` (narrowed to the org in `lib/orgQuery.ts`) plus the
 *       "Refreshing…" swap that replaces the row count.
 *  A51  the per-surface date formats, from `DATE_FORMATS` rather than loose
 *       `format()` literals in this file — two-digit year on Created,
 *       date-and-time on the sign-in column, four-digit year in the expanded
 *       row's prose. They differ on purpose.
 *  B4   the pager, hidden when there is one page.
 *  B12  a skeleton shaped like this table.
 *  B13  the background-fetch indicator.
 *  D9   "No users found" is gone: a failure, a refused permission, a search with
 *       no match and an empty list are four different answers.
 *
 * ── WHAT THE SERVER SENDS (checked against the code 2026-12-31) ───────────
 * `GetUsersListAsync` reads `public.users` and `public.refresh_tokens`, and a
 * failed query escapes to a 500, so an empty list here is a counted answer.
 * (Until the CR-2 repairs it answered an empty list for a broken query, and
 * this page said so; that text is gone with the fault.)
 *
 *   last sign-in  the newest sign-in record of the account. Every sign-in
 *                 writes one and none is ever deleted, so a null means there
 *                 has been no sign-in: "never".
 *   app version   what the person last used, by the App Versions page's own
 *                 rule (`AppVersionRules`). Recorded only since the day the
 *                 server began counting, so "not seen" always names that day.
 *   phone         hidden by the server for a reader without the farmers'
 *                 phone numbers tick; the search then matches names only.
 *   apps, email   always empty on this feed, so they are not columns.
 *
 * ── NO FACETS ────────────────────────────────────────────────────────────
 * A client-side facet on a server-paginated list would filter the fifty rows in
 * hand, not the set. With no facets there is no summary-first gate either.
 */

/** 50 per page (A17, B4). The server's floor is 10 and its ceiling 200
 *  (`AdminEndpoints.cs:241`, `Math.Clamp(pageSize, 10, 200)`). */
const PAGE_SIZE = 50;

const NEVER_SIGNED_IN =
  'This account exists and nobody has ever signed in with it. Every sign-in is recorded, and there is none for this account.';

/**
 * The Last-sign-in cell. A null is a recorded fact: every sign-in writes a record and none is
 * deleted (see the file header), so it reads "never", not "not measured".
 */
export function SignInCell({ user }: { user: UserSummary }) {
  const when = fmt.dateTime(user.lastLoginAt, DATE_FORMATS.usersLastLogin);
  return when !== null ? <span className="tabular-nums">{when}</span> : <NotMeasured state="never" why={NEVER_SIGNED_IN} />;
}

/** What this page needs to word an app version: since when it is counted, and the number old releases report. */
export interface AppVersionContext {
  /** Null: nothing recorded yet. */
  countedSince: string | null;
  legacyNumber: string | null;
  /** Set while the server says app events are not being recorded. */
  flag: AnalyticsFlag | null;
}

const VERSION_NOT_COUNTED =
  'The server has not recorded any app version yet. It starts the first time someone opens the app after this server goes live.';

/** One sentence for an absent version: which of the three absences it is. */
function versionAbsence(ctx: AppVersionContext): string {
  if (ctx.flag) return analyticsNotMeasuredSentence(ctx.flag);
  if (ctx.countedSince === null) return VERSION_NOT_COUNTED;
  return `Not seen using the app since ${fmt.date(ctx.countedSince) ?? ctx.countedSince}, when counting began.`;
}

/**
 * The App-version cell: the version, where it was seen (phone or browser) and the day. "Not seen
 * yet" and "not measured" are different people and are worded apart.
 */
export function AppVersionCell({ user, context }: { user: UserSummary; context: AppVersionContext }) {
  const v = user.appVersion;
  if (context.flag || context.countedSince === null) return <NotMeasured why={versionAbsence(context)} />;
  if (!v) return <span className="text-text-3" title={versionAbsence(context)}>not seen yet</span>;
  const note = legacyNote(v.appVersion, context.legacyNumber);
  return (
    <span title={note ?? undefined}>
      <span className="whitespace-nowrap tabular-nums font-semibold">{versionLabel(v.appVersion, context.legacyNumber)}</span>
      <span className="block whitespace-nowrap text-caption text-text-2">
        {v.onPhone ? 'phone' : 'browser'}, {fmt.date(v.lastUsedUtc) ?? v.lastUsedUtc}
      </span>
    </span>
  );
}

/** Step 4's first half — the two bare em dashes at the old lines 61-62. A dash
 *  on its own makes the reader supply the reason, and the reason they supply
 *  is usually "nothing". Each of these says which absence it is. */
const NO_NAME =
  'No display name came back for this account. The name is required when an account is created, so a blank here is a gap in what was sent, not a person without a name.';

const NO_CREATED_AT =
  'No creation date came back for this account, so there is no date to show. That is a missing value, not a new account.';

const columnsFor = (context: AppVersionContext): DataListColumn<UserSummary>[] => [
  {
    key: 'phone',
    label: 'Phone',
    /**
     * B16 — THE PHONE IS THE ACCOUNT, so the column stays; it is the login
     * identity, not a contact detail, and an operator matching a person on a
     * call has nothing else to match on.
     *
     * It renders through `Masked`, which respects whatever the server sends:
     * `98******12` is shown AS SENT (the last two digits are still a usable
     * fact), a withheld number shows the ACCOUNT ID instead and the literal
     * `**redacted**` never reaches the DOM, and a null becomes "— not
     * measured" rather than an empty cell.
     *
     * The server hides it (`ControlRoomPhones.Hidden`) for a reader without the
     * farmers' phone numbers tick, and writes each look at a number in History.
     */
    render: (u) => <Masked value={u.phone} fallback={u.userId} />,
    sortType: 'text',
    /* A withheld number sorts as ABSENT rather than under `*` — an order
       derived from the permission is not an order derived from the data. */
    sortValue: (u) => (u.phone === '**redacted**' ? null : u.phone),
    defaultDir: 'asc',
  },
  {
    key: 'name',
    label: 'Name',
    /* A34 — a Devanagari name renders in Noto Sans Devanagari, through the one
       renderer, not a fifth copy of the script check. `PersonName` falls back
       to a bare em dash when it has nothing, so the absent case is taken
       BEFORE it, not handed to it. */
    render: (u) =>
      u.displayName?.trim() ? (
        <span className="inline-block max-w-[22rem] break-words align-top">
          <PersonName name={u.displayName} fallback={u.userId} />
        </span>
      ) : (
        <NotMeasured why={NO_NAME} />
      ),
    sortType: 'text',
    /**
     * NO `state` ON ANY COLUMN OF THIS SCREEN, and that is a decision rather
     * than an omission.
     *
     * `state` exists so a cell that HOLDS A VALUE but carries an honesty state
     * still sorts as missing — "0 errors" against "we have no reading"
     * (`sortRows.ts:83`, `types.ts` on `DataListColumn.state`). Every absence
     * on this screen is already an absent `sortValue`, and `resolve` treats
     * null, undefined and '' as missing on its own (`sortRows.ts:86`). A
     * `state` here would be configuration that looks load-bearing, is not, and
     * would survive any mutation aimed at it.
     *
     * The one case that could have diverged is folded into the value instead:
     * `display_name` is NOT NULL (`UserConfiguration.cs:30-33`), so the absence
     * that actually reaches this column is a name of pure whitespace — a
     * non-empty string that would otherwise sort ahead of every real name while
     * the cell beside it read "not measured". Trimming here is what keeps the
     * order and the cell telling the same story.
     */
    sortValue: (u) => (u.displayName === '**redacted**' ? null : u.displayName?.trim()),
    defaultDir: 'asc',
  },
  {
    key: 'created',
    label: 'Created',
    /* A51 — two-digit year here, date AND time on the sign-in column, and they
       differ on purpose: one is a record, the other a recency. Both from
       `DATE_FORMATS`. */
    render: (u) => fmt.date(u.createdAt, DATE_FORMATS.usersCreated) ?? <NotMeasured why={NO_CREATED_AT} />,
    sortType: 'date',
    /* An absent or unparseable date resolves to MISSING on its own
       (`sortRows.ts:86,100`) and parks at the bottom in both directions — see
       the note on the Name column for why no `state` is declared. */
    sortValue: (u) => u.createdAt,
    defaultDir: 'desc',
  },
  {
    key: 'lastSignIn',
    label: 'Last sign-in',
    render: (u) => <SignInCell user={u} />,
    sortType: 'date',
    /* A null resolves to MISSING on its own, so an account nobody ever signed in to parks at the
       bottom in BOTH directions rather than sorting as the oldest sign-in. */
    sortValue: (u) => u.lastLoginAt,
    defaultDir: 'desc',
  },
  {
    key: 'appVersion',
    label: 'App version',
    render: (u) => <AppVersionCell user={u} context={context} />,
    sortType: 'date',
    /* By when it was last used. The version itself is not a word to sort by: 1.0.9 is older than 1.0.18. */
    sortValue: (u) => u.appVersion?.lastUsedUtc ?? null,
    defaultDir: 'desc',
  },
];

/** The expandable row. Every line is a field on the row: there is no typed prose about a person here. */
function userDetail(user: UserSummary, context: AppVersionContext) {
  /* A51 — a THIRD format, and the same choice `farmDetail` makes: a four-digit
     year reads as prose here, where the two-digit column form would not. */
  const created = fmt.date(user.createdAt, DATE_FORMATS.churnLastLog);
  const signedIn = fmt.dateTime(user.lastLoginAt, DATE_FORMATS.usersLastLogin);
  const version = context.flag ? null : (user.appVersion ?? null);
  const note = version ? legacyNote(version.appVersion, context.legacyNumber) : null;

  return (
    <div className="flex flex-col gap-3">
      <p>
        {created
          ? `This account was created on ${created}.`
          : 'No creation date came back for this account.'}{' '}
        {signedIn !== null ? `It last signed in on ${signedIn}.` : 'Nobody has ever signed in with it.'}{' '}
        {version
          ? `App last used: ${versionLabel(version.appVersion, context.legacyNumber)}${note ? ` (${note})` : ''}, ${version.onPhone ? 'on a phone' : 'in a browser'}, on ${fmt.date(version.lastUsedUtc) ?? version.lastUsedUtc}.`
          : versionAbsence(context)}
      </p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1 text-caption">
        {/* The identifier an operator files a ticket with, and the only value
            on the row that names no person. */}
        <dt className="text-text-3">Account id</dt>
        <dd className="tabular-nums text-text-2">{user.userId}</dd>
        <dt className="text-text-3">Phone</dt>
        <dd className="text-text-2">
          <Masked value={user.phone} fallback={user.userId} />
        </dd>
        <dt className="text-text-3">Last sign-in</dt>
        <dd className="text-text-2">
          <SignInCell user={user} />
        </dd>
        <dt className="text-text-3">App version</dt>
        <dd className="text-text-2">
          <AppVersionCell user={user} context={context} />
        </dd>
      </dl>
    </div>
  );
}

export default function UsersPage() {
  /* `?page` and `?search`. `DataList` runs its own instance of this hook for
     `?search`, `?sort` and `?dir`; both read the same router params and both
     write through the same functional updater, which is the only reason two
     instances are safe (A20). */
  const url = useListUrlState();
  const page = url.page;
  const search = url.get('search') ?? undefined;

  const { data, isLoading, isFetching, isError, error, refetch } = useUsersList(
    page,
    PAGE_SIZE,
    search,
  );

  const items = data?.data?.items ?? [];
  const totalCount = data?.data?.totalCount ?? 0;

  /**
   * THE ENVELOPE SENDS `lastRefreshedUtc`, NOT `lastRefreshed`.
   *
   * `AdminMetaDto` is `(Source, Window, LastRefreshedUtc, TtlSeconds)`
   * (`AdminResponseDto.cs:11-16`) and its own doc-comment says the frontend
   * reads `LastRefreshedUtc`. `lib/api.ts:144-145` declares `lastRefreshed`
   * REQUIRED and `lastRefreshedUtc` optional — the opposite way round. So the
   * key every screen reads is `undefined` against the real server.
   *
   * Read both here. Correcting the shared type would change the freshness chip
   * on three already-shipped screens from outside their tasks, which is the
   * change `FreshnessChip.tsx` refused to make for the same reason; it is
   * reported and routed instead.
   */
  const lastRefreshed = metaRefreshedAt(data?.meta);

  /* NEVER `new Date()` — that is D5, the fabricated freshness. When the server
     sends no time we say so rather than filling the gap. */
  const checkedAt =
    fmt.dateTime(lastRefreshed, DATE_FORMATS.usersLastLogin) ?? 'a time the server did not report';

  const flag = analyticsFlagFromMeta(data?.meta);
  const countedSince = data?.data?.appVersionsCountedSinceUtc || null;
  const legacyNumber = legacyNumberFrom(data?.data?.legacyAppVersionNumber);
  const context: AppVersionContext = { countedSince, legacyNumber, flag };

  /** True when the client is holding one page of a larger set. */
  /* W-12: a failed load shows no list, so no scope line for it. */
  const pageScoped = !isError && totalCount > items.length;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-2 text-h1 font-bold text-text-1">
            <Users size={20} strokeWidth={2} aria-hidden="true" className="text-text-2" />
            Users
          </h1>
          {/* No "in this organisation". `GetUsersListAsync(page, pageSize,
              search, ct)` takes no org parameter (`IAdminMisRepository.cs:16`),
              exactly like the three MIS feeds Task 16 corrected — the org in
              the query key separates the cache, it does not scope the data. */}
          <p className="mt-1 max-w-[var(--text-measure)] text-body text-text-2">
            Every account on the platform. <b>The phone number is the account</b> &mdash; it is how
            somebody signs in, not a contact number we happen to hold.
          </p>
        </div>
        <FreshnessChip source={data?.meta?.source ?? 'live'} lastRefreshed={lastRefreshed} />
      </div>

      {pageScoped && (
        /* The scope of the SORT, said once. Over a server-paginated list a
           column sort orders the rows in hand; the total beside it comes from
           the server and is exact. */
        <p className="text-caption text-text-3">
          Sorting a column orders the {fmt.num(items.length)} accounts on this page, not all{' '}
          {fmt.num(totalCount)}.
        </p>
      )}

      <div className="flex flex-col gap-2">
        <MetricLines metric="users-list" />
        <MetricLines metric="users-total" />
        <MetricLines metric="users-last-signin" />
        {data && !isError && (
          <p data-testid="users-app-version-note" className="max-w-[var(--text-measure)] text-caption text-text-2">
            App version: what each person&rsquo;s phone was last seen using.{' '}
            {flag || countedSince === null
              ? versionAbsence(context)
              : `Counted since ${fmt.date(countedSince) ?? countedSince}. A person with two phones shows the one used last.`}
          </p>
        )}
      </div>

      <DataList<UserSummary>
        id="users"
        label="Accounts"
        caption="Every account this feed returns, with the phone number that is the account, the name, when the account was created, when it last signed in and the app version last used. Select a row to open its detail."
        noun={{ one: 'account', many: 'accounts' }}
        rows={items}
        rowKey={(u) => u.userId}
        columns={columnsFor(context)}
        /* A17 / B4 — the page count comes from the SERVER's totalCount. The
           client holds fifty rows and never slices a full set. */
        pagination={{
          mode: 'server',
          page,
          pageSize: PAGE_SIZE,
          totalCount,
          onPage: url.setPage,
        }}
        /* The server asks for newest first (`ORDER BY u.created_at DESC`), so
           the default the reader lands on agrees with the order the page was
           composed in rather than quietly contradicting it. */
        defaultSort={{ key: 'created', dir: 'desc' }}
        search={{
          mode: 'server',
          /* A21 — draft state; the URL is written on Enter or the Search
             button and at no other moment. The trim is `useListUrlState`'s. */
          commit: 'submit',
          paramKey: 'search',
          placeholder: 'Search by phone or name…',
          label: 'Search accounts',
          /* From the query behind the box: `u.phone LIKE @s OR
             LOWER(u.display_name) LIKE LOWER(@s)` with `%term%` either side
             (`AdminMisRepository.cs:263,271`). Part of a number matches; the
             name match ignores case. v3's placeholder offers email and app as
             well, and this endpoint searches neither. */
          searchesOver:
            'The server matches any part of the name, in small or capital letters, and any part of the phone number if you may see phone numbers. Nothing else on the account is searched.',
        }}
        expand={(u) => userDetail(u, context)}
        states={{
          isLoading,
          isFetching,
          /* D9 — "No users found" was rendered over a 500, a timeout and a
             403 alike. `isError` appears in three files in the whole console
             and this screen was not one of them. */
          error: isError ? error : null,
          onRetry: () => void refetch(),
          measuredZero: {
            what: search
              ? 'No account came back for that search'
              : 'The account list came back empty',
            checkedAt,
          },
        }}
        /* B12 — shaped like the real thing: five columns. */
        skeleton={{ rows: 8, cells: 5 }}
      />

      <StandingNote
        title="What this screen does not carry"
        summary="What each person may use, an email address, and versions seen before counting began."
        why={
          <>
            <p>
              <b>There is no email address, and no list of what each person can use.</b> An account
              is a phone number and a one-time code &mdash; no email is stored at all. What a person
              is allowed to use <b>is</b> recorded, elsewhere, but this screen is never sent it.
              That is also why there is no role filter: a role belongs to a permission, not to a
              person.
            </p>
            <p>
              <b>The app version is one per person, not one per phone.</b> No phone identifier is
              stored with it, so a person with two phones shows the one used last. An app that sends
              no version is not seen here.
            </p>
            <p>
              <b>Phone numbers are shown only to a reader with the farmers&rsquo; phone numbers tick.</b>{' '}
              For everybody else the server hides them, and the search matches names only.
            </p>
            <p>
              <b>This list covers the whole platform.</b> The server is never asked about an
              organisation, so switching organisation in the top bar does not change who is on this
              list.
            </p>
          </>
        }
      />
    </div>
  );
}
