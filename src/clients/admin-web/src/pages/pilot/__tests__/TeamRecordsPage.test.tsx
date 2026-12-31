import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { Link, Route } from 'react-router-dom';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '@/App';
import { NAV } from '@/app/nav';
import { EntitlementGuard } from '@/components/EntitlementGuard';
import { ModuleKeys } from '@/lib/moduleKeys';
import TeamRecordsPage, { TEAM_TABS } from '@/pages/pilot/TeamRecordsPage';
import { FARM_NAMES_FAILED, WORDS_NOT_SAVED } from '@/features/pilot/TeamRecordForms';
import {
  NEEDS_WRITE_TICK, TEAM_FARMS_PATH, TEAM_PEOPLE_PATH, TEAM_RECORDS_PATH, type TeamFarms, type TeamPerson,
  type ActionRow, type ChangeRow, type CostRow, type ProfileRow, type ResearchEventRow, type TeamList, type TeamRow, type VoiceCheckRow,
} from '@/features/pilot/teamRecords';
import { makeTestQueryClient, renderWithProviders } from '@/test/renderWithProviders';
import { installAdapter, type CapturedRequest, type StubbedAdapter } from '@/test/stubAdapter';

/**
 * Pilot measurement plan v2, T14 (approved picture of 15 Dec 2026, screens 2 and 3): the Team records page lists current rows
 * newest first and keeps replaced ones one tap away; Correct and Add open the tab's form; the forms send what the server takes.
 */

const ME_USER = 'u0000000-0000-0000-0000-0000000000aa';
const OTHER_USER = 'u0000000-0000-0000-0000-0000000000bb';
const FARM_A = 'aaaaaaaa-0000-0000-0000-00000000000a';
const FARM_B = 'bbbbbbbb-0000-0000-0000-00000000000b';
const SUNITA = 'c3a6e000-0000-0000-0000-000000000001';
const ME_PERSON = 'c3a6e000-0000-0000-0000-0000000000aa';
const T = '2026-12-15T05:00:00Z';

/** A list row; `by` is who entered it as the server says it (a team name, and whether it was the caller): never a user id. */
const row = <R,>(
  record: R, replacesId: string | null = null, replacedById: string | null = null, by: { name?: string | null; you?: boolean } = {},
): TeamRow<R> => ({ record, replacesId, replacedById, enteredByName: by.name ?? null, enteredByYou: by.you ?? false });
const list = <R,>(kind: string, items: TeamRow<R>[], total = items.length): TeamList<R> => ({ kind, total, cap: 200, shown: items.length, items });

function cost(id: string, over: Partial<CostRow> = {}): CostRow {
  return {
    costId: id, month: '2026-12-01', kind: 'technology', rupees: 4800, oneOffResearch: false, note: 'Example: server bill',
    enteredAtUtc: T, replacesCostId: null, ...over,
  };
}

function profile(id: string, over: Partial<ProfileRow> = {}): ProfileRow {
  return {
    profileId: id, farmId: FARM_A, recordedOn: '2026-12-12', farmerSaidYes: true, answersErased: false,
    enteredAtUtc: T, replacesProfileId: null, ageGroup: '40 to 50', phoneComfort: 'Good', readingComfortAndLanguage: 'Marathi',
    mainCropAndStage: null, plotsUsed: null, labourDependency: null, recordsKeptBefore: null, whoManagesTheFarm: null,
    networkAtTheFarm: null, whyTheyTriedIt: null, ...over,
  };
}

function check(id: string, over: Partial<VoiceCheckRow> = {}): VoiceCheckRow {
  return {
    checkId: id, checkedOn: '2026-12-15', recordingFrom: 'team_test', recordingLabel: 'Team test 3, spraying',
    speechModel: 'hearing-x', speechModelVersion: 'v4', understandingModel: 'sorting-y', understandingModelVersion: '2026-12',
    promptVersion: 'p7', whatWasSaid: 'Example: two workers sprayed plot 1', whatTheAppGot: 'Example: two workers, plot 1',
    plot: 'right', workers: 'right', amount: 'not_said', money: 'not_said', everyDetailRight: true, kindOfMiss: null,
    waitSeconds: null, costUnits: null, enteredAtUtc: T, replacesCheckId: null, ...over,
  };
}

function note(id: string, over: Partial<ResearchEventRow> = {}): ResearchEventRow {
  return {
    eventId: id, farmId: FARM_A, eventDate: '2026-12-15', interactionAtUtc: null, kind: 'call', recordId: null, personRole: null,
    personUserId: null, aboutUse: false, workDay: null, trigger: null, assistance: null, evidence: null, jobsNoted: null,
    jobsFound: null, usedForDecision: null, replacedNotebookMemoryOrCalls: null, part: 'none', teamMinutes: null,
    reason: 'not_established', outcome: null, helped: 'not_seen', whatHappened: 'Example: what the team saw',
    followUp: null, followUpOwnerUserId: null, followUpDue: null, wordsErased: false, enteredByUserId: OTHER_USER, enteredAtUtc: T,
    replacesEventId: null, ...over,
  };
}

function action(id: string, over: Partial<ActionRow> = {}): ActionRow {
  return {
    actionId: id, itemKey: `visit/${FARM_A}`, farmId: FARM_A, ownerPersonId: SUNITA, dueDate: '2026-12-16', status: 'done',
    resolution: 'Example: visited', resolutionErased: false, enteredAtUtc: T, replacesActionId: null,
    ...over,
  };
}

function change(id: string, over: Partial<ChangeRow> = {}): ChangeRow {
  return {
    changeId: id, source: 'manifest', appVersion: '1.0.18-test', versionCode: 26, gitSha: 'abc', builtAtUtc: '2026-12-15T10:20:00Z',
    buildMode: 'test', flags: {}, voiceModel: 'hearing-x', sortingModel: 'sorting-y', promptVersion: 'server-config',
    reachedFarmersOn: '2026-12-14', hopedToImprove: 'Example: fewer voice retries', partAffected: 'voice_diary', whatWeSaw: null,
    enteredAtUtc: T, replacesChangeId: null, ...over,
  };
}

const LISTS: Record<string, unknown> = {
  'research-events': list('research-events', [row(note('e2', { farmId: FARM_B, wordsErased: true, whatHappened: null })), row(note('e1'))]),
  actions: list('actions', [row(action('a2'), 'a1'), row(action('a1', { status: 'open', resolution: null }), null, 'a2')]),
  costs: list('costs', [
    row(cost('c2', { replacesCostId: 'c1' }), 'c1', null, { name: 'Ravi', you: true }),
    row(cost('c1', { rupees: 4200 }), null, 'c2', { name: 'Sunita' }),
  ]),
  profiles: list('profiles', [
    row(profile('p3', { farmId: FARM_B, farmerSaidYes: false, ageGroup: null, phoneComfort: null, readingComfortAndLanguage: null })),
    row(profile('p2', { answersErased: true, ageGroup: null, phoneComfort: null, readingComfortAndLanguage: null })),
    row(profile('p1')),
  ]),
  'voice-checks': list('voice-checks', [
    row(check('v2', { replacesCheckId: 'v1' }), 'v1', null, { name: 'Example: Left the team' }),
    row(check('v1', { speechModelVersion: 'v3' }), null, 'v2'),
  ]),
  changes: list('changes', [row(change('g1'))], 312),
};

let stub: StubbedAdapter | null = null;
afterEach(() => {
  stub?.restore();
  stub = null;
});

const SCOPE = {
  outcome: 'Resolved',
  scope: {
    userId: ME_USER, orgId: 'o1', orgType: 'Platform', orgRole: 'Owner', isPlatformAdmin: true,
    modules: [
      { key: ModuleKeys.MetricsNsm, canRead: true, canExport: false, canWrite: true },
      // The add routes need write on visits.mine (Add and Correct are off without it).
      { key: ModuleKeys.VisitsMine, canRead: true, canExport: false, canWrite: true },
    ],
  },
  memberships: [],
};

type Answer = { status: number; data: unknown };

/** The team as the people list sends it: Sunita, and the signed-in Ravi. */
const PEOPLE: TeamPerson[] = [{ personId: SUNITA, displayName: 'Sunita', isYou: false }, { personId: ME_PERSON, displayName: 'Ravi', isYou: true }];

/** Two pilot farms: Mohite Farm (its name can be read) and one whose name cannot. */
const PILOT_FARMS: TeamFarms = { farms: [{ farmId: FARM_A }, { farmId: FARM_B }], notMeasuredReason: null };

/**
 * The lists, the people, the scope, the pilot farms and the farm names; a POST answers with `onPost` (201 with its body by
 * default).
 */
function serve(
  lists: Record<string, unknown> = LISTS,
  onPost: (req: CapturedRequest) => Promise<{ status: number; data: unknown }> | { status: number; data: unknown } =
  (req) => ({ status: 201, data: req.body ?? {} }),
  farms: TeamFarms = PILOT_FARMS,
  { people = () => ({ status: 200, data: { people: PEOPLE } }), contacts, scope = SCOPE }: {
    /** The people list's answer (a failed read, or another team). */
    people?: () => Answer | Promise<Answer>;
    /** The farm-name read's answer (Mohite Farm's name only, by default). */
    contacts?: () => Answer;
    scope?: unknown;
  } = {},
) {
  stub = installAdapter(async (req) => {
    if (req.method === 'post') return onPost(req);
    if (req.url.includes('/me/scope')) return { status: 200, data: scope };
    if (req.url.includes(TEAM_FARMS_PATH)) return { status: 200, data: farms };
    if (req.url.includes(TEAM_PEOPLE_PATH)) return people();
    if (req.url.includes(TEAM_RECORDS_PATH)) {
      const kind = req.url.split('/').pop()!;
      return { status: 200, data: lists[kind] };
    }
    if (req.url.includes('/farms/contacts')) {
      return contacts ? contacts() : { status: 200, data: [{ farmId: FARM_A, name: 'Mohite Farm', ownerPhone: '**redacted**' }] };
    }
    return { status: 404, data: {} };
  });
  return stub;
}

/**
 * The page on one tab (inside `ui` when given), its list drawn; with `seat` (the default), once the seat is read and Add (where
 * the tab has one) can be pressed.
 */
async function open(tab = 'notes', { ui = <TeamRecordsPage />, queryClient = makeTestQueryClient(), seat = true }: {
  ui?: ReactNode; queryClient?: ReturnType<typeof makeTestQueryClient>; seat?: boolean;
} = {}) {
  renderWithProviders(ui, { route: `/pilot/team-records?tab=${tab}`, queryClient });
  const def = TEAM_TABS.find((t) => t.param === tab)!;
  await waitFor(() => expect(document.querySelector(`[data-team-list="${def.kind}"]`)).not.toBeNull(), { timeout: 10_000 });
  if (seat && def.add) await waitFor(() => expect(screen.getByRole('button', { name: def.add! })).toBeEnabled());
  return document.querySelector<HTMLElement>(`[data-team-list="${def.kind}"]`)!;
}

const posts = () => stub!.requests.filter((r) => r.method === 'post');
const EMOJI = /\p{Extended_Pictographic}/u;
const BANNED = [/\bAI\b/, /cohort/i, /retention/i, /denominator/i, /telemetry/i, /WICFD/, /\bANR\b/, /\bOCR\b/, /\bLLM\b/, /\bnull\b/, /\bundefined\b/, /\bNaN\b/];

describe('the menu entry (plan v2 T14)', () => {
  it('Team_records_is_under_Pilot_with_a_New_pill_and_guarded_like_the_Pilot_Overview', () => {
    const entry = NAV.find((n) => n.to === '/pilot/team-records');
    expect(entry).toMatchObject({ label: 'Team records', group: 'Pilot', module: ModuleKeys.MetricsNsm, isNew: true });
    expect(NAV.indexOf(entry!)).toBe(NAV.findIndex((n) => n.to === '/pilot') + 1);

    // The route itself sits behind the same EntitlementGuard as /pilot.
    const flatten = (node: ReactNode, out: ReactElement[] = []): ReactElement[] => {
      if (Array.isArray(node)) { node.forEach((c) => flatten(c, out)); return out; }
      if (!isValidElement(node)) return out;
      out.push(node);
      const p = node.props as { children?: ReactNode; element?: ReactNode };
      if (p.children !== undefined) flatten(p.children, out);
      if (p.element !== undefined) flatten(p.element, out);
      return out;
    };
    const routes = flatten(App() as ReactElement).filter((e) => e.type === Route);
    const guardOf = (path: string) => {
      const r = routes.find((e) => (e.props as { path?: string }).path === path)!;
      const guard = flatten((r.props as { element: ReactNode }).element).find((e) => e.type === EntitlementGuard);
      return (guard?.props as { module?: string } | undefined)?.module ?? null;
    };
    expect(guardOf('/pilot/team-records')).toBe(ModuleKeys.MetricsNsm);
    expect(guardOf('/pilot/team-records')).toBe(guardOf('/pilot'));
  });
});

describe('the Team records page (plan v2 T14, picture of 15 Dec)', () => {
  it('Six_tabs_in_order_with_the_line_about_what_farmers_use', async () => {
    serve();
    await open();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Notes', 'Actions', 'Costs', 'Profiles', 'Voice checks', 'App changes']);
    expect(screen.getByRole('tab', { name: 'Notes' })).toHaveAttribute('aria-selected', 'true');
    expect(document.body.textContent).toContain('What farmers use comes later, once real records can fill it.');
    expect(screen.getByRole('heading', { level: 1, name: 'Team records' })).toBeInTheDocument();
    expect(screen.getByText('Only people with pilot access')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add a note' })).toBeInTheDocument();
  });

  it('A_list_shows_current_rows_and_the_toggle_shows_the_replaced_ones_greyed', async () => {
    serve();
    const panel = await open('costs');
    expect([...panel.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual(['Month', 'Kind', 'Rupees', 'Note', 'By', 'Correct']);
    expect(panel.querySelectorAll('tbody tr[data-row]')).toHaveLength(1);
    const current = panel.querySelector<HTMLElement>('[data-row="c2"]')!;
    expect(current.textContent).toContain('Dec 2026');
    expect(current.textContent).toContain('₹4,800');
    expect(current.textContent).toContain('You');
    expect(within(current).getByRole('button', { name: 'Correct' })).toBeInTheDocument();
    expect(panel.querySelector('[data-row="c1"]')).toBeNull();

    await userEvent.click(within(panel).getByRole('button', { name: 'Show replaced (1)' }));
    const old = panel.querySelector<HTMLElement>('[data-row="c1"]')!;
    expect(old).toHaveAttribute('data-replaced', 'true');
    expect(old.className).toContain('opacity-60');
    expect(within(old).getByText('Replaced')).toBeInTheDocument();
    expect(within(old).queryByRole('button', { name: 'Correct' })).toBeNull();
    expect(old.textContent).toContain('Sunita');
    expect(old.textContent).not.toContain('You');

    await userEvent.click(within(panel).getByRole('button', { name: 'Hide replaced' }));
    expect(panel.querySelector('[data-row="c1"]')).toBeNull();
  });

  it('A_cut_list_says_how_many_it_shows_of_how_many', async () => {
    serve();
    const panel = await open('changes');
    expect(panel.querySelector('[data-cut]')!.textContent).toBe('Shows the newest 1 of 312');
    const g = panel.querySelector<HTMLElement>('[data-row="g1"]')!;
    expect(g.textContent).toContain('1.0.18-test');
    expect(g.textContent).toContain('Mon, 14 Dec');
    expect(g.textContent).toContain('Voice diary');
    expect(g.textContent).toContain('Not yet');
  });

  it('An_erased_profile_shows_no_answers_and_has_no_Correct', async () => {
    serve();
    const panel = await open('profiles');
    const erased = panel.querySelector<HTMLElement>('[data-row="p2"]')!;
    expect(erased.textContent).toContain('Erased at the farmer’s request');
    expect(within(erased).queryByRole('button', { name: 'Correct' })).toBeNull();
    expect(erased.textContent).not.toContain('40 to 50');
    expect(panel.querySelector('[data-row="p1"]')!.textContent).toContain('3 of 10 given');
    expect(panel.querySelector('[data-row="p3"]')!.textContent).toContain('None kept');
    expect(panel.querySelector('[data-row="p1"]')!.textContent).toContain('Sat, 12 Dec');
  });

  it('A_redacted_note_shows_no_words_and_farm_cells_show_a_name_or_Open_farm', async () => {
    serve();
    const panel = await open('notes');
    const redacted = panel.querySelector<HTMLElement>('[data-row="e2"]')!;
    expect(redacted.textContent).toContain('The words of this note were removed.');
    expect(within(redacted).queryByRole('button', { name: 'Correct' })).toBeNull();
    const link = within(redacted).getByRole('link', { name: 'Open farm' });
    expect(link).toHaveAttribute('href', `/farmer-health/${FARM_B}`);
    const kept = panel.querySelector<HTMLElement>('[data-row="e1"]')!;
    expect(await within(kept).findByText('Mohite Farm')).toBeInTheDocument();
    expect(kept.textContent).toContain('Team member');
  });

  it('Actions_have_no_Add_and_no_Correct_and_say_where_they_come_from', async () => {
    serve();
    const panel = await open('actions');
    expect(screen.queryByRole('button', { name: /^Add/ })).toBeNull();
    expect(within(panel).queryByRole('button', { name: 'Correct' })).toBeNull();
    const done = panel.querySelector<HTMLElement>('[data-row="a2"]')!;
    expect(done.textContent).toContain('Visit: ready after 8 days of real use');
    expect(done.textContent).toContain('Sunita');
    expect(done.textContent).toContain('Wed, 16 Dec');
    expect(done.textContent).toContain('Done: Example: visited');
    expect(panel.textContent).toContain('Actions come from the Today list. Each step is kept, so the history shows who took it and what happened.');
    await userEvent.click(within(panel).getByRole('button', { name: 'Show replaced (1)' }));
    expect(panel.querySelector('[data-row="a1"]')!.textContent).toContain('Taken, not done yet');
  });

  it('By_says_You_the_team_name_or_Team_member_never_a_user_id', async () => {
    serve();
    const voice = await open('voice');
    const byOf = (r: HTMLElement, column: number) => r.querySelectorAll('td')[column].textContent;
    expect(byOf(voice.querySelector<HTMLElement>('[data-row="v2"]')!, 4)).toBe('Example: Left the team');
    const view = renderWithProviders(<TeamRecordsPage />, { route: '/pilot/team-records?tab=notes' });
    await waitFor(() => expect(view.container.querySelector('[data-row="e1"]')).not.toBeNull(), { timeout: 10_000 });
    expect(byOf(view.container.querySelector<HTMLElement>('[data-row="e1"]')!, 3)).toBe('Team member');
    for (const id of [ME_USER, OTHER_USER]) expect(document.body.textContent).not.toContain(id);
  });

  it('No_ISO_date_no_banned_word_no_emoji_on_any_tab', async () => {
    serve();
    for (const t of TEAM_TABS) {
      const view = renderWithProviders(<TeamRecordsPage />, { route: `/pilot/team-records?tab=${t.param}` });
      await waitFor(() => expect(document.querySelector(`[data-team-list="${t.kind}"]`)).not.toBeNull(), { timeout: 10_000 });
      const text = view.container.textContent ?? '';
      expect([t.param, /\d{4}-\d{2}-\d{2}/.test(text)]).toEqual([t.param, false]);
      for (const re of BANNED) expect([t.param, re.source, re.test(text)]).toEqual([t.param, re.source, false]);
      expect(EMOJI.test(text)).toBe(false);
      view.unmount();
    }
  });
});

describe('the forms (plan v2 T14, picture of 15 Dec, screens 3a to 3d)', () => {
  it('Cost_checkbox_maps_to_oneOffResearch_and_Save_is_off_while_sending', async () => {
    let release: (v: { status: number; data: unknown }) => void = () => {};
    serve(LISTS, () => new Promise((r) => { release = r; }));
    await open('costs');
    await userEvent.click(screen.getByRole('button', { name: 'Add a cost' }));
    const form = document.querySelector<HTMLElement>('[data-form="cost"]')!;
    expect(within(form).getByText('What serving the pilot cost us in a month')).toBeInTheDocument();
    expect(within(form).getByText('Never a farmer’s name or phone number.')).toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText('Month'), { target: { value: '2026-11' } });
    await userEvent.type(within(form).getByLabelText('Rupees'), '4200');
    await userEvent.click(within(form).getByRole('radio', { name: 'Team time' }));
    await userEvent.click(within(form).getByRole('checkbox'));
    await userEvent.click(within(form).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0].url).toContain('/admin/pilot/costs');
    expect(posts()[0].body).toEqual({
      month: '2026-11-01', kind: 'team_time', rupees: 4200, oneOffResearch: true, note: null, replacesCostId: null,
    });
    // Sending: Save is off, so a second tap cannot post twice.
    const saving = within(form).getByRole('button', { name: 'Saving…' });
    expect(saving).toBeDisabled();
    await userEvent.click(saving);
    expect(posts()).toHaveLength(1);
    release({ status: 201, data: {} });
    await waitFor(() => expect(document.querySelector('[data-form="cost"]')).toBeNull());
  });

  it('Correct_opens_the_form_filled_in_and_sends_the_row_it_replaces', async () => {
    serve();
    const panel = await open('costs');
    await userEvent.click(within(panel.querySelector<HTMLElement>('[data-row="c2"]')!).getByRole('button', { name: 'Correct' }));
    const form = document.querySelector<HTMLElement>('[data-form="cost"]')!;
    expect(within(form).getByLabelText('Rupees')).toHaveValue(4800);
    expect(within(form).getByRole('radio', { name: 'Technology' })).toBeChecked();
    await userEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0].body).toMatchObject({ month: '2026-12-01', kind: 'technology', rupees: 4800, replacesCostId: 'c2' });
  });

  it('A_refusal_on_a_form_shows_the_servers_plain_words', async () => {
    serve(LISTS, () => ({ status: 400, data: { code: 'pilot.cost_rupees_negative', message: 'A cost cannot be below zero rupees.' } }));
    await open('costs');
    await userEvent.click(screen.getByRole('button', { name: 'Add a cost' }));
    const form = document.querySelector<HTMLElement>('[data-form="cost"]')!;
    await userEvent.type(within(form).getByLabelText('Rupees'), '10');
    await userEvent.click(within(form).getByRole('radio', { name: 'Technology' }));
    await userEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(form.querySelector('[data-form-message]')!.textContent).toBe('A cost cannot be below zero rupees.'));
    expect(form.textContent).not.toContain('pilot.');
  });

  it('The_farm_picker_offers_the_pilot_farms_by_name_and_never_shows_a_farm_id', async () => {
    serve();
    await open('profiles');
    await userEvent.click(screen.getByRole('button', { name: 'Add a profile' }));
    const form = document.querySelector<HTMLElement>('[data-form="profile"]')!;
    const picker = within(form).getByLabelText('Farm');
    await waitFor(() => expect(within(picker).getByRole('option', { name: 'Mohite Farm' })).toBeInTheDocument());
    expect(within(picker).getAllByRole('option').map((o) => o.textContent)).toEqual(['Farm name (pilot farms only)', 'Mohite Farm']);
    // The pilot farm whose name cannot be read is not offered by its id: it is an "Open farm" link to its page.
    const unnamed = form.querySelector<HTMLElement>('[data-unnamed-farms]')!;
    expect(within(unnamed).getByRole('link', { name: 'Open farm' })).toHaveAttribute('href', `/farmer-health/${FARM_B}`);
    for (const id of [FARM_A, FARM_B]) expect(form.textContent).not.toContain(id.slice(0, 8));
    expect(stub!.requests.filter((r) => r.url.includes(TEAM_FARMS_PATH))).toHaveLength(1);
  });

  it('With_the_pilot_farms_not_known_the_picker_says_why_and_offers_none', async () => {
    serve(LISTS, undefined, { farms: null, notMeasuredReason: 'no_test_accounts_listed' });
    await open('notes');
    await userEvent.click(screen.getByRole('button', { name: 'Add a note' }));
    const form = document.querySelector<HTMLElement>('[data-form="research-event"]')!;
    await waitFor(() => expect(form.textContent).toContain(
      'The pilot farms are not known yet: test, staff and demo accounts are not listed yet, so pilot farmers cannot be told apart from our own phones.',
    ));
    expect(within(within(form).getByLabelText('Farm')).getAllByRole('option').map((o) => o.textContent)).toEqual(['Pick a pilot farm']);
    await userEvent.selectOptions(within(form).getByLabelText('Part of the app'), 'attendance');
    await userEvent.type(within(form).getByLabelText('What happened'), 'Example: called');
    await userEvent.click(within(form).getByRole('button', { name: 'Save event' }));
    expect(form.querySelector('[data-form-message]')!.textContent).toBe('Pick the farm.');
    expect(posts()).toHaveLength(0);
  });

  it('Profile_No_hides_the_answers_and_sends_none', async () => {
    serve();
    await open('profiles');
    await userEvent.click(screen.getByRole('button', { name: 'Add a profile' }));
    const form = document.querySelector<HTMLElement>('[data-form="profile"]')!;
    expect(form.textContent).toContain('If the farmer asks for their data to be erased, these answers are erased; the farm, the day and the yes stay.');
    expect(form.querySelector('[data-profile-answers]')).not.toBeNull();
    await waitFor(() => expect(within(form).getByRole('option', { name: 'Mohite Farm' })).toBeInTheDocument());
    await userEvent.selectOptions(within(form).getByLabelText('Farm'), FARM_A);
    await userEvent.type(within(form).getByLabelText('Age group'), '40 to 50');
    await userEvent.click(within(form).getByRole('radio', { name: 'No' }));
    expect(form.querySelector('[data-profile-answers]')).toBeNull();
    await userEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    const body = posts()[0].body as Record<string, unknown>;
    expect(body).toMatchObject({ farmId: FARM_A, farmerSaidYes: false, replacesProfileId: null });
    for (const k of ['ageGroup', 'phoneComfort', 'readingComfortAndLanguage', 'mainCropAndStage', 'plotsUsed', 'labourDependency',
      'recordsKeptBefore', 'whoManagesTheFarm', 'networkAtTheFarm', 'whyTheyTriedIt']) {
      expect([k, body[k]]).toEqual([k, null]);
    }
  });

  it('Voice_versions_are_prefilled_from_the_newest_current_check_and_the_miss_box_shows_only_on_Wrong', async () => {
    serve();
    await open('voice');
    await userEvent.click(screen.getByRole('button', { name: 'Add a voice check' }));
    const form = document.querySelector<HTMLElement>('[data-form="voice"]')!;
    expect(form.querySelector('[data-versions-line]')!.textContent).toContain('Versions: same as your last check');
    expect(form.querySelector('[data-versions]')).toBeNull();
    await userEvent.click(within(form).getByRole('button', { name: 'Change' }));
    // The newest current check (v2), not the replaced one (v1, version v3).
    expect(within(form).getByLabelText('Hearing service version')).toHaveValue('v4');
    expect(within(form).getByLabelText('Instructions version')).toHaveValue('p7');
    await userEvent.click(within(form).getByRole('button', { name: 'Keep the same' }));

    expect(form.querySelector('[data-choices="voice-miss"]')).toBeNull();
    await userEvent.click(within(form).getByRole('radio', { name: 'Plot: Wrong' }));
    expect(within(form).getByText('What kind of miss')).toBeInTheDocument();
    await userEvent.click(within(form).getByRole('radio', { name: 'Plot: Right' }));
    expect(form.querySelector('[data-choices="voice-miss"]')).toBeNull();

    await userEvent.type(within(form).getByLabelText('Which recording'), 'Team test 4');
    await userEvent.type(within(form).getByLabelText('What was said'), 'Example: three workers');
    await userEvent.type(within(form).getByLabelText('What the app got'), 'Example: two workers');
    await userEvent.click(within(form).getByRole('radio', { name: 'Workers: Wrong' }));
    await userEvent.click(within(form).getByRole('button', { name: 'Save' }));
    expect(form.querySelector('[data-form-message]')!.textContent).toBe('A check with a wrong detail needs the kind of miss.');
    expect(posts()).toHaveLength(0);
    await userEvent.click(within(form).getByRole('radio', { name: 'Heard wrong' }));
    await userEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0].body).toMatchObject({
      recordingFrom: 'team_test', recordingLabel: 'Team test 4', speechModel: 'hearing-x', speechModelVersion: 'v4',
      understandingModel: 'sorting-y', understandingModelVersion: '2026-12', promptVersion: 'p7', plot: 'right', workers: 'wrong',
      amount: 'not_said', money: 'not_said', kindOfMiss: 'heard_wrong', waitSeconds: null, costUnits: null, replacesCheckId: null,
    });
  });

  it('Voice_check_with_every_detail_Not_said_is_blocked_before_sending', async () => {
    serve();
    await open('voice');
    await userEvent.click(screen.getByRole('button', { name: 'Add a voice check' }));
    const form = document.querySelector<HTMLElement>('[data-form="voice"]')!;
    await userEvent.type(within(form).getByLabelText('Which recording'), 'Team test 5');
    await userEvent.type(within(form).getByLabelText('What was said'), 'Example: nothing about work');
    await userEvent.type(within(form).getByLabelText('What the app got'), 'Example: nothing');
    for (const d of ['Plot', 'Workers', 'Amount', 'Money']) expect(within(form).getByRole('radio', { name: `${d}: Not said` })).toBeChecked();
    await userEvent.click(within(form).getByRole('button', { name: 'Save' }));
    expect(form.querySelector('[data-form-message]')!.textContent).toBe('At least one of the plot, workers, amount and money must have been said.');
    expect(posts()).toHaveLength(0);
  });

  it('Voice_check_with_no_earlier_check_shows_the_versions_open_and_empty', async () => {
    serve({ ...LISTS, 'voice-checks': list('voice-checks', []) });
    await open('voice');
    await userEvent.click(screen.getByRole('button', { name: 'Add a voice check' }));
    const form = document.querySelector<HTMLElement>('[data-form="voice"]')!;
    expect(form.querySelector('[data-versions-line]')).toBeNull();
    expect(within(form).getByLabelText('Hearing service')).toHaveValue('');
    expect(within(form).getByLabelText('Instructions version')).toHaveValue('');
  });

  const BUILD_FILE =
    '{\n  "appVersion": "1.0.18-test",   "versionCode": 26, "builtAtUtc": "2026-12-15T10:20:00Z",\n  "flags": {"a": true}\n}\n\n';
  const buildFile = (text = BUILD_FILE) => new File([text], 'release-manifest.json', { type: 'application/json' });
  /** The from-manifest route answers with row g9; `/changes` answers with `words` (201 by default). */
  const manifestServer = (words: { status: number; data: unknown } = { status: 201, data: {} }) => (req: CapturedRequest) => (
    req.url.endsWith('/changes/from-manifest')
      ? { status: 201, data: change('g9', { reachedFarmersOn: null, hopedToImprove: null, partAffected: null }) }
      : words
  );

  it('Choosing_a_build_file_reads_it_back_in_the_browser_and_Cancel_sends_nothing', async () => {
    serve(LISTS, manifestServer());
    await open('changes');
    await userEvent.click(screen.getByRole('button', { name: 'Add an app change' }));
    const form = document.querySelector<HTMLElement>('[data-form="change"]')!;
    await userEvent.upload(within(form).getByLabelText('The build file'), buildFile());
    const back = form.querySelector<HTMLElement>('[data-read-back]')!;
    await waitFor(() => expect(back.textContent).toContain('1.0.18-test'));
    expect(back.textContent).toContain('26');
    expect(back.textContent).toContain('Tue, 15 Dec, 3:50 pm');
    expect(posts()).toHaveLength(0);

    await userEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.querySelector('[data-form="change"]')).toBeNull());
    expect(posts()).toHaveLength(0);
  });

  it('Save_sends_the_build_file_exactly_as_written_then_our_words_as_a_correction_of_its_row', async () => {
    serve(LISTS, manifestServer());
    await open('changes');
    await userEvent.click(screen.getByRole('button', { name: 'Add an app change' }));
    const form = document.querySelector<HTMLElement>('[data-form="change"]')!;
    await userEvent.upload(within(form).getByLabelText('The build file'), buildFile());
    await waitFor(() => expect(form.querySelector('[data-read-back]')!.textContent).toContain('1.0.18-test'));
    await userEvent.type(within(form).getByLabelText('What we hoped to improve'), 'Example: fewer retries');
    await userEvent.click(within(form).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(posts()[0].url).toContain('/admin/pilot/changes/from-manifest');
    expect(posts()[0].rawBody).toBe(BUILD_FILE);
    // The from-manifest route takes the file only: our own words are a correction of the row it just made.
    expect(posts()[1].url).toMatch(/\/admin\/pilot\/changes$/);
    expect(posts()[1].body).toEqual({
      reachedFarmersOn: null, hopedToImprove: 'Example: fewer retries', partAffected: null, whatWeSaw: null, replacesChangeId: 'g9',
    });
    await waitFor(() => expect(document.querySelector('[data-form="change"]')).toBeNull());
  });

  it('With_no_words_of_ours_Save_sends_only_the_build_file', async () => {
    serve(LISTS, manifestServer());
    await open('changes');
    await userEvent.click(screen.getByRole('button', { name: 'Add an app change' }));
    const form = document.querySelector<HTMLElement>('[data-form="change"]')!;
    await userEvent.click(within(form).getByRole('button', { name: 'Save' }));
    expect(form.querySelector('[data-form-message]')!.textContent).toBe('Choose the build file first, or type the version.');
    expect(posts()).toHaveLength(0);
    await userEvent.upload(within(form).getByLabelText('The build file'), buildFile());
    await waitFor(() => expect(form.querySelector('[data-read-back]')!.textContent).toContain('1.0.18-test'));
    await userEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(document.querySelector('[data-form="change"]')).toBeNull());
    expect(posts()).toHaveLength(1);
    expect(posts()[0].rawBody).toBe(BUILD_FILE);
  });

  it('When_our_words_are_not_saved_after_the_build_file_it_says_so_and_Save_stays_off', async () => {
    serve(LISTS, manifestServer({ status: 500, data: {} }));
    await open('changes');
    await userEvent.click(screen.getByRole('button', { name: 'Add an app change' }));
    const form = document.querySelector<HTMLElement>('[data-form="change"]')!;
    await userEvent.upload(within(form).getByLabelText('The build file'), buildFile());
    await waitFor(() => expect(form.querySelector('[data-read-back]')!.textContent).toContain('1.0.18-test'));
    await userEvent.selectOptions(within(form).getByLabelText('Part of the app'), 'voice_diary');
    await userEvent.click(within(form).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(form.querySelector('[data-form-message]')!.textContent).toBe(WORDS_NOT_SAVED));
    expect(WORDS_NOT_SAVED).toBe('The version was saved, but your words were not. Press Correct on its row.');
    expect(posts()).toHaveLength(2);
    // The version's row is saved: a second Save would add it again, so Save stays off.
    expect(within(form).getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('A_file_that_is_not_one_JSON_object_is_not_kept_and_nothing_is_sent', async () => {
    serve(LISTS, manifestServer());
    await open('changes');
    await userEvent.click(screen.getByRole('button', { name: 'Add an app change' }));
    const form = document.querySelector<HTMLElement>('[data-form="change"]')!;
    await userEvent.upload(within(form).getByLabelText('The build file'), buildFile('appVersion = 1.0.18'));
    await waitFor(() => expect(form.querySelector('[data-form-message]')!.textContent)
      .toBe('This file could not be read as one JSON object. Choose the file the test app build wrote.'));
    expect(form.querySelector('[data-read-back]')!.textContent).not.toContain('1.0.18');
    await userEvent.click(within(form).getByRole('button', { name: 'Save' }));
    expect(form.querySelector('[data-form-message]')!.textContent).toBe('Choose the build file first, or type the version.');
    expect(posts()).toHaveLength(0);
  });

  it('No_build_file_types_the_version_and_What_we_saw_appears_only_when_correcting', async () => {
    serve();
    const panel = await open('changes');
    await userEvent.click(screen.getByRole('button', { name: 'Add an app change' }));
    let form = document.querySelector<HTMLElement>('[data-form="change"]')!;
    expect(within(form).queryByLabelText('What we saw')).toBeNull();
    await userEvent.click(within(form).getByRole('button', { name: 'No build file? Type the version' }));
    await userEvent.type(within(form).getByLabelText('Version'), '1.0.19-test');
    await userEvent.type(within(form).getByLabelText(/Build number/), '27');
    await userEvent.selectOptions(within(form).getByLabelText('Part of the app'), 'attendance');
    await userEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0].body).toEqual({
      appVersion: '1.0.19-test', versionCode: 27, reachedFarmersOn: null, hopedToImprove: null, partAffected: 'attendance',
      whatWeSaw: null, replacesChangeId: null,
    });

    await waitFor(() => expect(document.querySelector('[data-form="change"]')).toBeNull());
    await userEvent.click(within(panel.querySelector<HTMLElement>('[data-row="g1"]')!).getByRole('button', { name: 'Correct' }));
    form = document.querySelector<HTMLElement>('[data-form="change"]')!;
    await userEvent.type(within(form).getByLabelText('What we saw'), 'Example: fewer retries seen');
    await userEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posts()).toHaveLength(2));
    // A correction of a build-file row sends only our own fields: its build fields stay as the file said.
    expect(posts()[1].body).toEqual({
      reachedFarmersOn: '2026-12-14', hopedToImprove: 'Example: fewer voice retries', partAffected: 'voice_diary',
      whatWeSaw: 'Example: fewer retries seen', replacesChangeId: 'g1',
    });
  });

  it('The_team_note_form_is_the_research_event_form_and_a_demo_is_never_about_a_use', async () => {
    serve();
    await open('notes');
    await userEvent.click(screen.getByRole('button', { name: 'Add a note' }));
    const form = document.querySelector<HTMLElement>('[data-form="research-event"]')!;
    expect(within(form).getByText('Add a research event')).toBeInTheDocument();
    expect(within(form).getByRole('button', { name: 'Save event' })).toBeInTheDocument();
    await waitFor(() => expect(within(form).getByRole('option', { name: 'Mohite Farm' })).toBeInTheDocument());
    await userEvent.selectOptions(within(form).getByLabelText('Farm'), FARM_A);
    fireEvent.change(within(form).getByLabelText('Date of the event'), { target: { value: '2026-12-10' } });
    await userEvent.click(within(form).getByRole('radio', { name: 'Demo (practice)' }));
    expect(within(form.querySelector<HTMLElement>('[data-choices="e-about"]')!).getByRole('radio', { name: 'Yes' })).toBeDisabled();
    expect(form.querySelector('[data-about-use]')).toBeNull();
    await userEvent.selectOptions(within(form).getByLabelText('Part of the app'), 'voice_diary');
    await userEvent.type(within(form).getByLabelText('What happened'), 'Example: showed the voice diary');
    expect(form.textContent).toContain('31 of 2000 characters');
    await userEvent.click(within(form).getByRole('button', { name: 'Save event' }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0].url).toContain('/admin/pilot/research-events');
    expect(posts()[0].body).toMatchObject({
      farmId: FARM_A, eventDate: '2026-12-10', kind: 'demo', aboutUse: false, workDay: null, trigger: null, assistance: null, part: 'voice_diary',
      reason: 'not_established', helped: 'not_seen', whatHappened: 'Example: showed the voice diary', replacesEventId: null,
    });
  });

  it('A_note_about_a_use_needs_its_work_day_not_after_the_event', async () => {
    serve();
    await open('notes');
    await userEvent.click(screen.getByRole('button', { name: 'Add a note' }));
    const form = document.querySelector<HTMLElement>('[data-form="research-event"]')!;
    await waitFor(() => expect(within(form).getByRole('option', { name: 'Mohite Farm' })).toBeInTheDocument());
    await userEvent.selectOptions(within(form).getByLabelText('Farm'), FARM_A);
    fireEvent.change(within(form).getByLabelText('Date of the event'), { target: { value: '2026-12-10' } });
    fireEvent.change(within(form).getByLabelText('Work day it is about'), { target: { value: '2026-12-11' } });
    await userEvent.selectOptions(within(form).getByLabelText('Part of the app'), 'attendance');
    await userEvent.type(within(form).getByLabelText('What happened'), 'Example: marked attendance');
    await userEvent.click(within(form).getByRole('button', { name: 'Save event' }));
    expect(form.querySelector('[data-form-message]')!.textContent).toBe('The work day cannot be after the date of the event.');
    expect(posts()).toHaveLength(0);
  });
});

describe('the review fixes of 15 Dec (T14)', () => {
  const FOUNDER: TeamPerson = { personId: null, displayName: 'Example: Founder name', isYou: false, isFounder: true };
  const withFounderAction = {
    ...LISTS,
    actions: list('actions', [row(action('a9', { ownerPersonId: null, ownerIsFounder: true, status: 'open', resolution: null }))]),
  };
  const whoOf = (panel: HTMLElement, id: string) => panel.querySelector<HTMLElement>(`[data-row="${id}"]`)!.querySelectorAll('td')[2].textContent;

  it('An_action_the_founder_has_says_You_to_the_founder_and_the_founders_name_to_others', async () => {
    serve(withFounderAction, undefined, undefined, { people: () => ({ status: 200, data: { people: [{ ...FOUNDER, isYou: true }, ...PEOPLE.map((p) => ({ ...p, isYou: false }))] } }) });
    let panel = await open('actions');
    await waitFor(() => expect(whoOf(panel, 'a9')).toBe('You'));
    stub!.restore();

    serve(withFounderAction, undefined, undefined, { people: () => ({ status: 200, data: { people: [FOUNDER, ...PEOPLE] } }) });
    const view = renderWithProviders(<TeamRecordsPage />, { route: '/pilot/team-records?tab=actions' });
    await waitFor(() => expect(view.container.querySelector('[data-row="a9"]')).not.toBeNull(), { timeout: 10_000 });
    panel = view.container.querySelector<HTMLElement>('[data-team-list="actions"]')!;
    await waitFor(() => expect(whoOf(panel, 'a9')).toBe('Example: Founder name'));
  });

  it('While_the_team_list_could_not_be_read_Who_says_a_dash_and_Not_on_the_team_list_only_once_it_was_read', async () => {
    serve(LISTS, undefined, undefined, { people: () => ({ status: 500, data: {} }) });
    let panel = await open('actions');
    await waitFor(() => expect(stub!.requests.some((r) => r.url.includes(TEAM_PEOPLE_PATH))).toBe(true));
    await waitFor(() => expect(whoOf(panel, 'a2')).toBe('—'));
    expect(panel.textContent).not.toContain('Not on the team list now');
    stub!.restore();

    serve(LISTS, undefined, undefined, { people: () => ({ status: 200, data: { people: [PEOPLE[1]] } }) });
    const view = renderWithProviders(<TeamRecordsPage />, { route: '/pilot/team-records?tab=actions' });
    await waitFor(() => expect(view.container.querySelector('[data-row="a2"]')).not.toBeNull(), { timeout: 10_000 });
    panel = view.container.querySelector<HTMLElement>('[data-team-list="actions"]')!;
    await waitFor(() => expect(whoOf(panel, 'a2')).toBe('Not on the team list now'));
  });

  it('After_a_profile_save_the_overview_and_the_farm_pages_are_read_again_too', async () => {
    serve();
    const queryClient = makeTestQueryClient();
    const invalidated = vi.spyOn(queryClient, 'invalidateQueries');
    const panel = await open('profiles', { queryClient });
    await userEvent.click(within(panel.querySelector<HTMLElement>('[data-row="p1"]')!).getByRole('button', { name: 'Correct' }));
    await userEvent.click(within(document.querySelector<HTMLElement>('[data-form="profile"]')!).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    await waitFor(() => expect(document.querySelector('[data-form="profile"]')).toBeNull());
    const keys = invalidated.mock.calls.map(([f]) => JSON.stringify((f as { queryKey?: unknown }).queryKey));
    for (const k of [['pilot', 'team-records'], ['pilot', 'overview'], ['pilot', 'farm']]) expect(keys).toContain(JSON.stringify(k));
  });

  it('A_new_note_starts_with_no_dates_and_a_use_needs_its_work_day', async () => {
    serve();
    await open('notes');
    await userEvent.click(screen.getByRole('button', { name: 'Add a note' }));
    const form = document.querySelector<HTMLElement>('[data-form="research-event"]')!;
    expect(within(form).getByLabelText('Date of the event')).toHaveValue('');
    expect(within(form).getByLabelText('Work day it is about')).toHaveValue('');
    await waitFor(() => expect(within(form).getByRole('option', { name: 'Mohite Farm' })).toBeInTheDocument());
    await userEvent.selectOptions(within(form).getByLabelText('Farm'), FARM_A);
    await userEvent.selectOptions(within(form).getByLabelText('Part of the app'), 'attendance');
    await userEvent.type(within(form).getByLabelText('What happened'), 'Example: marked attendance');
    await userEvent.click(within(form).getByRole('button', { name: 'Save event' }));
    expect(form.querySelector('[data-form-message]')!.textContent).toBe('Give the date of the event.');
    fireEvent.change(within(form).getByLabelText('Date of the event'), { target: { value: '2026-12-10' } });
    await userEvent.click(within(form).getByRole('button', { name: 'Save event' }));
    expect(form.querySelector('[data-form-message]')!.textContent).toBe('Give the work day it is about.');
    expect(posts()).toHaveLength(0);
  });

  it('A_follow_up_needs_the_day_it_is_due', async () => {
    serve();
    await open('notes');
    await userEvent.click(screen.getByRole('button', { name: 'Add a note' }));
    const form = document.querySelector<HTMLElement>('[data-form="research-event"]')!;
    await waitFor(() => expect(within(form).getByRole('option', { name: 'Mohite Farm' })).toBeInTheDocument());
    await userEvent.selectOptions(within(form).getByLabelText('Farm'), FARM_A);
    fireEvent.change(within(form).getByLabelText('Date of the event'), { target: { value: '2026-12-10' } });
    await userEvent.click(within(form.querySelector<HTMLElement>('[data-choices="e-about"]')!).getByRole('radio', { name: 'No' }));
    await userEvent.selectOptions(within(form).getByLabelText('Part of the app'), 'none');
    await userEvent.type(within(form).getByLabelText('What happened'), 'Example: called');
    await userEvent.type(within(form).getByLabelText(/Follow-up needed/), 'Example: call again');
    await userEvent.click(within(form).getByRole('button', { name: 'Save event' }));
    expect(form.querySelector('[data-form-message]')!.textContent).toBe('Give the day it is due, so it shows on Today.');
    expect(posts()).toHaveLength(0);
    fireEvent.change(within(form).getByLabelText('Due date'), { target: { value: '2026-12-16' } });
    await userEvent.click(within(form).getByRole('button', { name: 'Save event' }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0].body).toMatchObject({ followUp: 'Example: call again', followUpDue: '2026-12-16' });
  });

  it('Without_the_Visits_write_tick_Add_and_Correct_are_off_with_one_line', async () => {
    const noTick = { ...SCOPE, scope: { ...SCOPE.scope, modules: [SCOPE.scope.modules[0]] } };
    serve(LISTS, undefined, undefined, { scope: noTick });
    const panel = await open('costs', { seat: false });
    await waitFor(() => expect(document.querySelectorAll('[data-write-tick-note]')).toHaveLength(1));
    expect(document.querySelector('[data-write-tick-note]')!.textContent).toBe(NEEDS_WRITE_TICK);
    expect(screen.getByRole('button', { name: 'Add a cost' })).toBeDisabled();
    expect(within(panel.querySelector<HTMLElement>('[data-row="c2"]')!).getByRole('button', { name: 'Correct' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Add a cost' }));
    expect(document.querySelector('[data-form]')).toBeNull();
  });

  it('The_Notes_work_day_is_the_work_day_or_a_dash_never_the_event_date', async () => {
    serve({
      ...LISTS,
      'research-events': list('research-events', [row(note('e3', { aboutUse: true, workDay: '2026-12-13' })), row(note('e1'))]),
    });
    const panel = await open('notes');
    const day = (id: string) => panel.querySelector<HTMLElement>(`[data-row="${id}"]`)!.querySelectorAll('td')[1].textContent;
    expect(day('e3')).toBe('Sun, 13 Dec');
    expect(day('e1')).toBe('—');
  });

  it('When_the_farm_names_cannot_be_read_the_picker_says_so_with_Try_again', async () => {
    serve(LISTS, undefined, undefined, { contacts: () => ({ status: 500, data: {} }) });
    await open('notes');
    await userEvent.click(screen.getByRole('button', { name: 'Add a note' }));
    const form = document.querySelector<HTMLElement>('[data-form="research-event"]')!;
    const failed = await waitFor(() => {
      const el = form.querySelector<HTMLElement>('[data-farm-names-failed]');
      expect(el).not.toBeNull();
      return el!;
    });
    expect(failed.textContent).toContain(FARM_NAMES_FAILED);
    expect(FARM_NAMES_FAILED).toBe('Farm names could not be read just now.');
    expect(within(form).queryByRole('link', { name: 'Open farm' })).toBeNull();
    const asked = stub!.requests.filter((r) => r.url.includes('/farms/contacts')).length;
    await userEvent.click(within(failed).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(stub!.requests.filter((r) => r.url.includes('/farms/contacts')).length).toBeGreaterThan(asked));
  });

  it('More_optional_stays_open_while_its_fields_are_typed_in_and_cleared', async () => {
    serve();
    await open('voice');
    await userEvent.click(screen.getByRole('button', { name: 'Add a voice check' }));
    const form = document.querySelector<HTMLElement>('[data-form="voice"]')!;
    const more = form.querySelector<HTMLDetailsElement>('[data-more]')!;
    expect(more.open).toBe(false);
    await userEvent.click(within(more).getByText('More (optional)'));
    expect(more.open).toBe(true);
    const wait = within(form).getByLabelText('Wait in seconds');
    await userEvent.type(wait, '5');
    await userEvent.clear(wait);
    expect(more.open).toBe(true);
    await userEvent.type(within(form).getByLabelText('Which recording'), 'Team test 6');
    expect(more.open).toBe(true);
  });

  it('Changing_tab_or_arriving_again_from_the_menu_closes_the_open_form', async () => {
    serve();
    const ui = <><Link to="/pilot/team-records">Menu: Team records</Link><TeamRecordsPage /></>;
    let panel = await open('costs', { ui });
    await userEvent.click(within(panel.querySelector<HTMLElement>('[data-row="c2"]')!).getByRole('button', { name: 'Correct' }));
    expect(document.querySelector('[data-form="cost"]')).not.toBeNull();
    await userEvent.click(screen.getByRole('tab', { name: 'Profiles' }));
    await userEvent.click(screen.getByRole('tab', { name: 'Costs' }));
    await waitFor(() => expect(document.querySelector('[data-team-list="costs"]')).not.toBeNull());
    expect(document.querySelector('[data-form]')).toBeNull();

    panel = document.querySelector<HTMLElement>('[data-team-list="costs"]')!;
    await userEvent.click(screen.getByRole('button', { name: 'Add a cost' }));
    expect(document.querySelector('[data-form="cost"]')).not.toBeNull();
    await userEvent.click(screen.getByRole('link', { name: 'Menu: Team records' }));
    await waitFor(() => expect(document.querySelector('[data-form]')).toBeNull());
  });

  it('Correct_on_a_note_or_a_profile_reads_no_pilot_farm_list_and_keeps_the_farm', async () => {
    serve();
    let panel = await open('notes');
    const e1 = panel.querySelector<HTMLElement>('[data-row="e1"]')!;
    expect(await within(e1).findByText('Mohite Farm')).toBeInTheDocument();
    await userEvent.click(within(e1).getByRole('button', { name: 'Correct' }));
    const form = document.querySelector<HTMLElement>('[data-form="research-event"]')!;
    const farm = within(form).getByLabelText('Farm') as HTMLSelectElement;
    expect(farm).toBeDisabled();
    expect(farm.value).toBe(FARM_A);
    await userEvent.click(within(form).getByRole('button', { name: 'Cancel' }));

    await userEvent.click(screen.getByRole('tab', { name: 'Profiles' }));
    await waitFor(() => expect(document.querySelector('[data-team-list="profiles"]')).not.toBeNull());
    panel = document.querySelector<HTMLElement>('[data-team-list="profiles"]')!;
    await userEvent.click(within(panel.querySelector<HTMLElement>('[data-row="p3"]')!).getByRole('button', { name: 'Correct' }));
    const profile = document.querySelector<HTMLElement>('[data-form="profile"]')!;
    expect(within(profile).getByRole('link', { name: 'Open farm' })).toHaveAttribute('href', `/farmer-health/${FARM_B}`);
    expect(stub!.requests.filter((r) => r.url.includes(TEAM_FARMS_PATH))).toHaveLength(0);
  });
});
