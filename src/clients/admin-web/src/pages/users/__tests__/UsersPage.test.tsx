import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/renderWithProviders';
import { installAdapter, neverSettles } from '@/test/stubAdapter';
import type { StubbedAdapter } from '@/test/stubAdapter';
import type { UserSummary } from '@/hooks/useUsers';
import UsersPage from '../UsersPage';

/**
 * USERS — the account list.
 *
 * Changed 2026-12-31 (founder: check every screen, nothing may be untrue). The feed was repaired
 * long ago (`GetUsersListAsync` reads the real columns and a failed query is a 500), but this page
 * and these tests still said the query was broken and sign-ins were recorded nowhere. So:
 *
 *  1. an empty answer IS a counted answer now, and a failure is still never one;
 *  2. an account with no sign-in record reads "never", because every sign-in is recorded;
 *  3. each person's app version is shown, and "not seen yet" and "not measured" stay apart.
 */

const ORG = '11111111-1111-1111-1111-111111111111';

function user(over: Partial<UserSummary> = {}): UserSummary {
  return {
    userId: 'aaaaaaaa-0000-0000-0000-000000000001',
    phone: '9876543210',
    displayName: 'कांबळे',
    email: null,
    apps: [],
    createdAt: '2026-03-14T10:00:00Z',
    lastLoginAt: null,
    ...over,
  };
}

const LAST_REFRESHED = '2026-09-01T08:30:00.000Z';

/**
 * THE REAL ENVELOPE, and the key name is the point.
 *
 * `AdminMetaDto` is `(Source, Window, LastRefreshedUtc, TtlSeconds)`
 * (`AdminResponseDto.cs:11-16`), so the server sends `lastRefreshedUtc`.
 * `lib/api.ts:144-145` declares `lastRefreshed` required and
 * `lastRefreshedUtc` optional — the opposite way round. Stubbing the key the
 * TYPE names would characterise a response this server does not send, and the
 * screen would look freshness-correct against a shape it never meets.
 */
const COUNTED = { appVersionsCountedSinceUtc: '2026-08-01T06:00:00Z', legacyAppVersionNumber: '0.9.0' };

function envelope(items: UserSummary[], totalCount = items.length, page = 1, over: Record<string, unknown> = COUNTED) {
  return {
    data: { items, totalCount, page, pageSize: 50, ...over },
    meta: {
      source: 'live',
      window: 'current',
      lastRefreshedUtc: LAST_REFRESHED,
      ttlSeconds: 60,
    },
  };
}

let stub: StubbedAdapter | null = null;

afterEach(() => {
  stub?.restore();
  stub = null;
  localStorage.clear();
});

function serve(items: UserSummary[], totalCount = items.length, over?: Record<string, unknown>, meta: Record<string, unknown> = {}) {
  stub = installAdapter(async (req) => {
    const page = Number(new URL(req.url, 'http://x').searchParams.get('page') ?? 1);
    const answer = envelope(items, totalCount, page, over);
    return { status: 200, data: { ...answer, meta: { ...answer.meta, ...meta } } };
  });
  return stub;
}

function renderUsers(route = `/users?org=${ORG}`) {
  return renderWithProviders(<UsersPage />, { route });
}

function table() {
  return screen.getByRole('table', { name: 'Accounts' });
}

/** The list's own subtree. The screen carries a second `role="status"` block —
 *  the standing note — so an unscoped query would be ambiguous, not wrong. */
function list(): HTMLElement {
  return document.querySelector<HTMLElement>('[data-list="users"]')!;
}

function stateBlock(role: 'status' | 'alert' = 'status'): HTMLElement {
  return within(list()).getByRole(role);
}

/** The visible data rows — the detail rows carry an id and are excluded. */
function dataRows(): HTMLTableRowElement[] {
  return [...table().querySelectorAll<HTMLTableRowElement>('tbody > tr')].filter(
    (tr) => !tr.id.includes('detail'),
  );
}

function cells(tr: HTMLTableRowElement): HTMLTableCellElement[] {
  return [...tr.querySelectorAll('td')];
}

/**
 * Waits for the SKELETON TO GO, not for the correct outcome.
 *
 * Every cause below has to be able to assert the WRONG rendering first — that
 * is what makes the red name the defect rather than a missing element. So the
 * anchor is the one event that happens in every world, including the world
 * where a 500 is drawn as "No users found".
 */
/**
 * SETTLE_WAIT - measured 2026-09-01. Not a tolerance for slow tests.
 *
 * This waited on Testing Library's 1000ms default. Under full-suite parallelism
 * 36 jsdom environments compete for the same cores, and the loading block had
 * not always cleared inside one second - so an assertion that a state is ABSENT
 * ran while the previous state was still on screen, and the failure read
 * `expected <div role="status"> to be null`, which looks like a product defect
 * and is not one.
 *
 * The same missing argument caused the "timing cliff" Tasks 15-19 each measured
 * and each routed onward. Nothing is weakened: a real regression still fails, it
 * just fails after waiting rather than before the screen has finished changing.
 */
const SETTLE_WAIT = 15_000;

async function settled() {
  await waitFor(() => expect(screen.queryByRole('status', { name: /Loading/ })).toBeNull(), {
    timeout: SETTLE_WAIT,
  });
}

/* ═══════════ 1. AN EMPTY ANSWER IS COUNTED, A FAILURE IS NOT (D9) */

describe('an absence names its cause', () => {
  it('says an empty list was counted, names the server time, and never says the query is broken', async () => {
    serve([]);
    renderUsers();
    await settled();

    await screen.findByText('The account list came back empty');
    expect(stateBlock()).toHaveAttribute('data-state', 'measured-zero');
    expect(screen.queryByText('No users found')).toBeNull();
    expect(document.body.textContent).not.toMatch(/query is broken|four columns|bare catch/);
    /* The time comes from `meta.lastRefreshedUtc`, the key the server really sends. */
    expect(screen.queryByText(/a time the server did not report/)).toBeNull();
    expect(list().textContent).toContain('01 Sep 26');
  });

  it('renders a 500 as a failure with a retry, not as an empty account list', async () => {
    const u = userEvent.setup();
    stub = installAdapter(async () => ({ status: 500, data: {} }));
    renderUsers();
    await settled();

    expect(
      screen.queryByText('No users found'),
      'a broken request rendered as "No users found" — a 500 was reported to the operator as a platform with nobody on it',
    ).toBeNull();
    expect(
      screen.queryByText(/The account list came back empty/),
      'a 500 rendered as the empty-list block — a request that never arrived was reported as an answer that did',
    ).toBeNull();

    await screen.findByRole('alert');
    expect(stateBlock('alert')).toHaveAttribute('data-state', 'load-failed');
    expect(screen.getByText(/Request failed with status code 500/)).toBeInTheDocument();

    const before = stub.requests.length;
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(stub!.requests.length).toBeGreaterThan(before));
  });

  it('renders a TIMEOUT and a 403 as their own causes, and never as an empty list', async () => {
    stub = installAdapter(async () => {
      throw Object.assign(new Error('timeout of 20000ms exceeded'), { code: 'ECONNABORTED' });
    });
    const first = renderUsers();
    await settled();
    expect(
      screen.queryByText('No users found'),
      'a timed-out request rendered as "No users found" — a request that never came back was reported as a clean answer',
    ).toBeNull();
    expect(stateBlock('alert')).toHaveAttribute('data-state', 'load-failed');
    expect(screen.getByText(/timeout of 20000ms exceeded/)).toBeInTheDocument();
    first.unmount();
    stub.restore();

    stub = installAdapter(async () => ({
      status: 403,
      data: { code: 'admin_module_forbidden', moduleKey: 'admin.users' },
    }));
    renderUsers();
    await settled();
    expect(
      screen.queryByText('No users found'),
      'a refused permission rendered as "No users found" — an admin who may not see this list was told there is nobody on it',
    ).toBeNull();
    expect(stateBlock('alert')).toHaveAttribute('data-state', 'load-failed');
    /* Named by `describeAdminDenial`, never the raw code. */
    expect(screen.getByText('Your admin access does not include this screen.')).toBeInTheDocument();
  });

  it('shows a skeleton shaped like this table while the first request is in flight (B12)', async () => {
    stub = installAdapter(neverSettles);
    renderUsers();

    const loading = await screen.findByRole('status', { name: 'Loading Accounts' });
    expect(loading).toHaveAttribute('aria-busy', 'true');
    expect(loading.querySelectorAll('tbody > tr')).toHaveLength(8);
    /* Five columns, because the table has five. */
    expect(loading.querySelectorAll('tbody > tr')[0].querySelectorAll('td')).toHaveLength(5);
  });
});

/* ═════ 2. EVERY SIGN-IN IS RECORDED, SO NO RECORD MEANS NEVER */

describe('an account nobody signed in to says so', () => {
  it('reads "never", and no text on the page says sign-ins are not recorded', async () => {
    const u = userEvent.setup();
    serve([user({ userId: 'u1', lastLoginAt: null })]);
    renderUsers();
    await settled();

    const signIn = cells(dataRows()[0])[3];
    expect(signIn.querySelector('[data-state="never"]')).not.toBeNull();
    expect(signIn.querySelector('[title]')?.getAttribute('title')).toMatch(/there is none for this account/);

    await u.click(dataRows()[0]);
    expect(within(document.getElementById('users-detail-u1')!).getByText(/Nobody has ever signed in with it/)).toBeInTheDocument();
    expect(
      document.body.textContent,
      'the page said sign-ins are not recorded while its own column shows recorded sign-in times',
    ).not.toMatch(/not recorded anywhere|does not keep a sign-in time|not recorded by this product/);
  });

  it('shows a recorded sign-in as a time, and parks an account with none last in BOTH directions', async () => {
    const u = userEvent.setup();
    serve([
      user({ userId: 'u1', displayName: 'Signed in', lastLoginAt: '2026-08-30T04:20:00Z' }),
      user({ userId: 'u2', displayName: 'No record', lastLoginAt: null }),
    ]);
    renderUsers();
    await settled();

    const signIn = cells(dataRows().find((r) => r.textContent?.includes('Signed in'))!)[3];
    expect(signIn.textContent).toMatch(/30 Aug 26/);
    expect(
      signIn.querySelector('[data-state]'),
      'a recorded sign-in rendered as an honesty state — a time we DO hold was drawn as a value we do not',
    ).toBeNull();

    /* The expanded row tells the SAME story as the cell. */
    await u.click(dataRows().find((r) => r.textContent?.includes('Signed in'))!);
    /* SCOPED TO THIS ROW'S DETAIL. `ExpandableRow` keeps every detail row in
       the DOM behind `hidden` (`ExpandableRow.tsx:118`), so a document-wide
       query here would read the OTHER account's detail and pass or fail for
       the wrong reason. */
    const detail = within(document.getElementById('users-detail-u1')!);
    expect(
      detail.queryByText(/Nobody has ever signed in/),
      'the expanded row said nobody ever signed in to an account whose sign-in time it was displaying two cells away',
    ).toBeNull();
    expect(detail.getByText(/It last signed in on 30 Aug 26/)).toBeInTheDocument();

    const header = screen.getByRole('button', { name: /Last sign-in/ });
    await u.click(header);
    expect(dataRows().at(-1)!.textContent).toContain('No record');
    await u.click(header);
    expect(
      dataRows().at(-1)!.textContent,
      'flipping the sort brought the account with NO sign-in record to the top — an absence was ordered as if it were a value',
    ).toContain('No record');
  });
});

/* ══════ 2b. WHICH APP VERSION EACH PERSON IS ON (founder, 2026-12-31) */

describe('the app version each person last used', () => {
  const note = () => screen.getByTestId('users-app-version-note').textContent ?? '';
  const versionCell = (name: string) => cells(dataRows().find((r) => r.textContent?.includes(name))!)[4];

  it('shows the version, phone or browser, and the day; the number of the old releases is worded as they are', async () => {
    const u = userEvent.setup();
    serve([
      user({ userId: 'u1', displayName: 'New phone', appVersion: { appVersion: '1.0.18', lastUsedUtc: '2026-08-30T06:00:00Z', onPhone: true } }),
      user({ userId: 'u2', displayName: 'Old phone', appVersion: { appVersion: '0.9.0', lastUsedUtc: '2026-08-29T06:00:00Z', onPhone: true } }),
      user({ userId: 'u3', displayName: 'Only browser', appVersion: { appVersion: '1.0.18', lastUsedUtc: '2026-08-28T06:00:00Z', onPhone: false } }),
    ]);
    renderUsers();
    await settled();

    expect(versionCell('New phone').textContent).toBe('1.0.18phone, 30 Aug 2026');
    expect(versionCell('Old phone').textContent).toBe('1.0.17 or earlierphone, 29 Aug 2026');
    expect(versionCell('Only browser').textContent).toBe('1.0.18browser, 28 Aug 2026');
    expect(note()).toContain('Counted since 01 Aug 2026');

    await u.click(dataRows().find((r) => r.textContent?.includes('Old phone'))!);
    expect(document.getElementById('users-detail-u2')!.textContent).toContain(
      'App last used: 1.0.17 or earlier (reports as 0.9.0), on a phone, on 29 Aug 2026.',
    );
  });

  it('a person not seen since counting began reads "not seen yet", with that day', async () => {
    serve([user({ userId: 'u1', displayName: 'Quiet', appVersion: null })]);
    renderUsers();
    await settled();

    expect(versionCell('Quiet').textContent).toBe('not seen yet');
    expect(versionCell('Quiet').querySelector('[title]')!.getAttribute('title')).toContain('since 01 Aug 2026');
  });

  it.each([
    ['before anything was counted', { appVersionsCountedSinceUtc: null }, {}, /has not recorded any app version yet/],
    ['from a server that does not send it', {}, {}, /has not recorded any app version yet/],
    ['while app events are not recorded', COUNTED, { analyticsNotMeasuredReason: 'analytics_not_recording' }, /the server stopped recording app events/],
  ] as const)('reads "not measured" %s, never "not seen"', async (_when, over, meta, why) => {
    serve([user({ userId: 'u1', displayName: 'Quiet', appVersion: null })], 1, over, meta);
    renderUsers();
    await settled();

    expect(versionCell('Quiet').querySelector('[data-state="unmeasured"]')).not.toBeNull();
    expect(versionCell('Quiet').textContent).not.toContain('not seen');
    expect(note()).toMatch(why);
  });
});

/* ══════════════ 3. THE PHONE IS THE ACCOUNT, AND IT IS MASKED (B16, Step 3) */

describe('the phone column renders what the server sends, and never the marker', () => {
  it('shows the account id for a withheld number and never prints **redacted**', async () => {
    serve([user({ userId: 'ffffffff-0000-0000-0000-00000000000f', phone: '**redacted**' })]);
    renderUsers();
    await settled();

    /*
     * ASSERTED FIRST. A withheld value is a permission fact, not a string.
     * Rendering `{u.phone}` raw prints the server's marker into the table —
     * the defect `Masked` exists to make impossible, and the one that survives
     * review because the sample data never contains it.
     */
    expect(
      screen.queryByText('**redacted**'),
      'the phone cell printed the literal marker **redacted** into the table — the server withheld this account\'s number and the screen rendered the marker instead of the account id',
    ).toBeNull();

    const phone = cells(dataRows()[0])[0];
    expect(phone).toHaveTextContent('ffffffff-0000-0000-0000-00000000000f');
    expect(phone.querySelector('[data-masked="redacted"]')).not.toBeNull();
  });

  it('shows a partly-hidden number exactly as sent, and an absent one as an absence', async () => {
    serve([
      user({ userId: 'u1', phone: '98******12' }),
      user({ userId: 'u2', phone: '', displayName: 'Second' }),
    ]);
    renderUsers();
    await settled();

    /* Shown AS SENT: an operator can still match the last two digits on a
       call, so swallowing it would destroy a usable fact. */
    const partial = cells(dataRows()[0])[0];
    expect(partial).toHaveTextContent('98******12');
    expect(partial.querySelector('[data-masked="partial"]')).not.toBeNull();

    /* Nothing at all is NOT a blank cell — the account id identifies the row
       without naming the person. The DOM keeps the two apart even though the
       eye cannot: a WITHHELD number is `redacted`, an absent one is `none`,
       and only the first is a statement about the reader's permission. */
    const absent = cells(dataRows()[1])[0];
    expect(absent).toHaveTextContent('u2');
    expect(absent.querySelector('[data-masked="none"]')).not.toBeNull();
    expect(
      absent.querySelector('[data-masked="redacted"]'),
      'an account with no phone number was reported as one the reader may not see — a missing value was dressed as a permission fact',
    ).toBeNull();

    /* The screen says who sees numbers: the server hides them without the tick. */
    expect(
      screen.getByText(/For everybody else the server hides them, and the search matches names only/),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/sees complete numbers/);
  });
});

/* ═══════════════════════ 4. AN ABSENCE SAYS WHY (Step 4, first half) */

describe('every absent value carries its reason (Step 4)', () => {
  it('replaces the bare em dashes on name and created with reasons that differ', async () => {
    const u = userEvent.setup();
    serve([
      user({ userId: 'u1', phone: '9000000001', displayName: '   ', createdAt: '' }),
      user({ userId: 'u2', phone: '9000000002', displayName: 'Aabha' }),
    ]);
    renderUsers();
    await settled();

    const [, name, created] = cells(
      dataRows().find((r) => r.textContent?.includes('9000000001'))!,
    );

    /*
     * The old screen rendered `{u.displayName ?? '—'}` and `{u.email ?? '—'}`
     * — a dash with no reason, which makes the reader supply one, and the one
     * they supply is usually "nothing". Two absences, two reasons, and the
     * reasons are not the same sentence.
     */
    const nameWhy = name.querySelector('[title]')?.getAttribute('title') ?? '';
    const createdWhy = created.querySelector('[title]')?.getAttribute('title') ?? '';

    expect(nameWhy, 'the missing name printed a dash with no reason attached').not.toEqual('');
    expect(createdWhy, 'the missing created date printed a dash with no reason attached').not.toEqual('');
    expect(
      nameWhy,
      'two different absences carry the same reason — a shared sentence is a dash with extra steps',
    ).not.toEqual(createdWhy);

    /*
     * AND THE ORDER AGREES WITH THE CELL. `display_name` is NOT NULL, so the
     * absence that reaches this column is whitespace — a non-empty string that
     * sorts ahead of every real name unless the column trims it. A row reading
     * "not measured" sitting at the top of an A-Z sort is the cell and the
     * order telling two different stories about the same person.
     */
    await u.click(screen.getByRole('button', { name: /Name/ }));
    /* The NAME cell of the last row — not the row, whose Last-sign-in cell
       is on every row and would make the assertion weaker. */
    expect(
      cells(dataRows().at(-1)!)[1].textContent,
      'a name of pure whitespace sorted as a value and led the A-Z order, while its own cell read "not measured"',
    ).toContain('not measured');
  });

  it('renders a Devanagari name in the Devanagari face, through the one renderer (A34)', async () => {
    serve([user({ userId: 'u1', displayName: 'कांबळे' })]);
    renderUsers();
    await settled();

    const name = cells(dataRows()[0])[1];
    const rendered = name.querySelector('[data-script]')!;
    expect(rendered).toHaveAttribute('data-script', 'devanagari');
    expect(rendered.getAttribute('style')).toContain('Noto Sans Devanagari');
  });
});

/* ═════════ 5. SERVER PAGINATION AND THE DRAFT SEARCH (A17, A18, A20, A21, B4) */

describe('the list is paginated by the server and searched on commit', () => {
  it('asks for 50 per page, pages from the SERVER total, and hides the pager on one page', async () => {
    const u = userEvent.setup();
    serve([user({ userId: 'u1' })], 130);
    renderUsers();
    await settled();

    expect(stub!.requests[0].url).toContain('pageSize=50');
    expect(stub!.requests[0].url).toContain('page=1');

    /* 130 over 50 is three pages — derived from the server's count, never
       from the one row in hand. */
    expect(screen.getByText(/Page 1 of 3/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Prev/ })).toBeDisabled();

    await u.click(screen.getByRole('button', { name: /Next/ }));
    await waitFor(() => expect(stub!.requests.at(-1)!.url).toContain('page=2'));

    /* One page, no pager — hidden, not disabled, which is what the console
       does today on all three paginated screens. */
    stub!.restore();
    serve([user({ userId: 'u1' })], 1);
    const only = renderUsers('/users?org=' + ORG);
    await settled();
    expect(within(only.container).queryByText(/Page 1 of/)).toBeNull();
  });

  it('keeps the draft out of the URL until Enter, then resets the page and keeps the org', async () => {
    const u = userEvent.setup();
    serve([user({ userId: 'u1' })], 130);
    renderUsers(`/users?org=${ORG}&page=3`);
    await settled();

    const box = screen.getByRole('textbox', { name: 'Search accounts' });
    await u.type(box, '  98765  ');

    /* A21 — typing is not a query. Syncing per keystroke would push a history
       entry and a server round trip per character. */
    expect(
      stub!.requests.some((r) => r.url.includes('search=')),
      'the search box refetched while the operator was still typing — the draft is not URL state until Enter or the Search button',
    ).toBe(false);

    /*
     * A21 HAS TWO CONTRACTS AND THEY ARE NOT INTERCHANGEABLE. Farms and Users
     * commit on Enter or the Search button and at NO other moment; API Errors
     * commits on blur as well. Which one a screen uses is invisible in review
     * and changes WHEN a filter applies, so leaving the box has to be asserted
     * as a non-event rather than assumed to be one.
     */
    await u.tab();
    expect(
      stub!.requests.some((r) => r.url.includes('search=')),
      'leaving the search box applied the filter — this screen uses the draft contract (commit on Enter or the button), and swapping it for the blur-or-enter contract silently changes when a query runs',
    ).toBe(false);

    /* The button is half the contract: the blur-or-enter form does not render
       one at all, so asking for it by name pins which contract is in use. */
    await u.click(screen.getByRole('button', { name: /Search/ }));

    await waitFor(() => expect(stub!.requests.at(-1)!.url).toContain('search=98765'));
    const last = stub!.requests.at(-1)!.url;
    /* The trim lives in `useListUrlState` (T7 / Task 14), not in this screen —
       verified rather than assumed. */
    expect(last).not.toContain('%20');
    /* A20 — a filter change that left the reader on page 3 would show an empty
       list for a search that matched. */
    expect(last).toContain('page=1');
    /* The org is a header, and it survives because the URL write is the
       functional updater. Losing it is one organisation's data read under
       another's scope. */
    expect(stub!.requests.at(-1)!.headers['X-Active-Org-Id']).toBe(ORG);
  });

  it('answers an empty SEARCH as a no-match, not as an empty platform', async () => {
    serve([], 0);
    renderUsers(`/users?org=${ORG}&search=zzz`);
    await settled();

    /*
     * A term that matched nothing is a fact about the box you typed in. Saying
     * "the account list came back empty" over it would be a fact about the
     * platform, which is the collapse §6.1 exists to prevent.
     */
    expect(
      screen.queryByText('The account list came back empty'),
      'a search that matched nothing was reported as an empty account list — a fact about the query was stated as a fact about the platform',
    ).toBeNull();
    expect(stateBlock()).toHaveAttribute('data-state', 'no-match');
    expect(screen.getByText(/Nothing matches/)).toBeInTheDocument();
    expect(
      screen.getByText(/any part of the phone number if you may see phone numbers/),
    ).toBeInTheDocument();
  });

  it('swaps the row count for Refreshing on a background fetch only (A25, B13)', async () => {
    const u = userEvent.setup();
    serve([user({ userId: 'u1' })], 130);
    const { container } = renderUsers();
    await settled();

    expect(container.textContent).toContain('1 of 130 accounts');

    /* A first load shows the skeleton; only a poll shows the indicator. */
    stub!.restore();
    stub = installAdapter(neverSettles);
    await u.click(screen.getByRole('button', { name: /Next/ }));
    await screen.findByText(/Refreshing/);
    expect(screen.queryByRole('status', { name: /Loading/ })).toBeNull();
  });
});

describe('no emoji on the Users page (B25)', () => {
  it('B25_no_emoji_anywhere_on_the_page_and_the_phone_number_words_stay', async () => {
    serve([user()]);
    renderUsers();
    await settled();
    // The standing note is a disclosure, but its text is in the page: read the whole document.
    const text = document.body.textContent ?? '';
    expect(/\p{Extended_Pictographic}/u.test(text)).toBe(false);
    for (const el of document.querySelectorAll('[title],[aria-label]')) {
      expect(/\p{Extended_Pictographic}/u.test(`${el.getAttribute('title') ?? ''} ${el.getAttribute('aria-label') ?? ''}`)).toBe(false);
    }
    // the words stay: only the symbol goes
    expect(text).toContain('Phone numbers are shown only to a reader with');
  });
});
