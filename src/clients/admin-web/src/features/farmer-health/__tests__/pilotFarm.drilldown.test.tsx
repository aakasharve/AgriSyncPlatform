import { waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders } from '@/test/renderWithProviders';
import { installAdapter, type StubbedAdapter } from '@/test/stubAdapter';
import { pilotReason } from '@/features/pilot/pilotOverview';
import type { PilotFarm } from '@/features/pilot/pilotFarm';
import type { PilotLine } from '@/features/pilot/pilotOverview';
import FarmerHealthDrilldown from '../FarmerHealthDrilldown';

/**
 * Pilot measurement plan v2 (frozen 11 Dec 2026), Task T16, the page: the farm research page draws "People on this farm" from
 * `GET /shramsafal/admin/pilot/farms/{farmId}` for the team's own seats. Counts only and the owner's name the page already shows;
 * every share carries its count; a line the server could not count says why, never 0; the section opens its note. The T16
 * decision of 14 Dec adds "Invited, not joined yet": the farm's open personal invitations, a count only.
 */

const ORG = '11111111-1111-1111-1111-111111111111';
const FARM = '22222222-2222-2222-2222-222222222222';
const WAIT = { timeout: 15_000 };
const BANNED = [/cohort/i, /retention/i, /denominator/i, /telemetry/i, /WICFD/, /\bANR\b/, /\bOCR\b/, /\bLLM\b/, /\bAI\b/,
  /\bnull\b/, /\bundefined\b/, /\bNaN\b/];
const EMOJI = /\p{Extended_Pictographic}/u;

const counted = (key: string, value: number, of: number | null = null): PilotLine => ({ key, value, of, notMeasuredReason: null });
const blank = (key: string, reason: string): PilotLine => ({ key, value: null, of: null, notMeasuredReason: reason });

function farmer() {
  return {
    farmId: FARM, farmerName: 'Zzowner Example', farmName: 'Zzfarm Example', phone: '9000000044', score: null,
    timeline: [], syncState: null, aiHealth: null, verifications: null, workerSummary: [],
  };
}

function pilot(lines: PilotLine[]): PilotFarm {
  return {
    farmId: FARM, status: 'pilot', notMeasuredReason: null, startDay: '2026-12-01',
    people: { from: '2026-12-04', to: '2026-12-17', lines }, countedAtUtc: '2026-12-17T06:30:00Z',
    // T11's sections, unread here: this file proves the People section (T16).
    pilotDay: 17,
    days: { pilotDays: 17, notMeasuredReason: 'work_rows_not_readable', lines: [], strip: [] },
    app: { tiles: [], alerts: [] },
    events: { items: [], notMeasuredReason: 'research_events_not_readable' },
    nextAction: { item: null, notMeasuredReason: 'actions_not_readable' },
  };
}

const ALL_COUNTED = [
  counted('members', 4), counted('takingPart', 3, 4), counted('invited', 4), counted('invitedTookPart', 2, 4),
  counted('invitedNotJoined', 1), counted('records', 3), counted('byAnotherPerson', 2, 3), counted('approvedByOwner', 1, 2), counted('waiting', 0, 3),
  counted('disputed', 1, 3), counted('becauseOwnerCouldNot', 1, 2),
];

function scope(orgType: string, modules: string[]) {
  return {
    outcome: 'Resolved',
    scope: {
      userId: 'u1', orgId: ORG, orgType, orgRole: 'Owner', isPlatformAdmin: orgType === 'Platform',
      modules: modules.map((key) => ({ key, canRead: true, canWrite: false, canExport: false })),
    },
    memberships: [{ orgId: ORG, orgName: 'Example Org', orgType, orgRole: 'Owner' }],
  };
}

let stub: StubbedAdapter | null = null;
afterEach(() => {
  stub?.restore();
  stub = null;
  localStorage.clear();
});

async function shown(pilotAnswer: unknown, who = scope('Platform', ['farmer.health', 'metrics.nsm'])) {
  stub = installAdapter(async (req) => {
    if (req.url.includes('/me/scope')) return { status: 200, data: who };
    if (req.url.includes('/admin/farmer-health/')) return { status: 200, data: farmer() };
    if (req.url.includes('/admin/pilot/farms/')) return { status: 200, data: pilotAnswer };
    return { status: 404, data: {} };
  });
  renderWithProviders(
    <Routes><Route path="/farmer-health/:farmId" element={<FarmerHealthDrilldown />} /></Routes>,
    { route: `/farmer-health/${FARM}?org=${ORG}` },
  );
  await waitFor(() => expect(document.querySelector('[data-band="header"]')).not.toBeNull(), WAIT);
}

const box = () => document.querySelector<HTMLElement>('[data-box="farm.collaboration"]');
const row = (keys: string) => document.querySelector<HTMLElement>(`[data-people-row="${keys}"]`);
const txt = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('T16: People on this farm', () => {
  it('Counts_render_with_their_count_and_the_owner_name', async () => {
    await shown(pilot(ALL_COUNTED));
    await waitFor(() => expect(box()).not.toBeNull(), WAIT);

    expect(txt(row('owner'))).toContain('Zzowner Example');
    expect(txt(row('takingPart'))).toContain('3 of 4 (75%)');
    expect(txt(row('invited+invitedTookPart'))).toContain('4 · 2 of 4 (50%)');
    expect(txt(row('invitedNotJoined'))).toContain('Invited, not joined yet');
    expect(txt(row('invitedNotJoined'))).toContain('1');
    expect(txt(row('invitedNotJoined'))).toContain('real count from the test app');
    expect(txt(row('byAnotherPerson+approvedByOwner'))).toContain('2 of 3 (67%) · 1 of 2 (50%)');
    expect(txt(row('waiting+disputed'))).toContain('0 of 3 (0%) · 1 of 3 (33%)');
    expect(txt(row('becauseOwnerCouldNot'))).toContain('1 of 2 (50%)');
    expect(txt(row('becauseOwnerCouldNot'))).toContain('only from team records');
    expect(txt(box())).toContain("counts as the farm’s own use");
    expect(box()!.querySelector('[data-note="farm.collaboration"]')).not.toBeNull();
    expect(stub!.requests.filter((r) => r.url.includes(`/admin/pilot/farms/${FARM}`))).toHaveLength(1);
  });

  it('Reasons_render_never_a_zero', async () => {
    const reason = 'work_rows_not_readable';
    await shown(pilot([
      counted('members', 4), blank('takingPart', reason), counted('invited', 3), blank('invitedTookPart', reason),
      counted('invitedNotJoined', 0), blank('records', reason), blank('byAnotherPerson', reason), blank('approvedByOwner', reason), blank('waiting', reason),
      blank('disputed', reason), blank('becauseOwnerCouldNot', reason),
    ]));
    await waitFor(() => expect(box()).not.toBeNull(), WAIT);

    expect(txt(row('takingPart'))).not.toMatch(/\b0\b/);
    expect(txt(row('waiting+disputed'))).toContain('— · —');
    expect(txt(row('invited+invitedTookPart'))).toContain('3 · —');
    const reasons = box()!.querySelectorAll(`[data-not-measured="${reason}"]`);
    expect(reasons).toHaveLength(1);
    expect(txt(reasons[0])).toBe(`Not measured yet: ${pilotReason(reason)}`);
  });

  it('Banned_words_are_absent', async () => {
    await shown(pilot([...ALL_COUNTED.slice(0, 10), blank('becauseOwnerCouldNot', 'research_events_not_readable')]));
    await waitFor(() => expect(box()).not.toBeNull(), WAIT);

    const text = txt(box());
    for (const re of BANNED) expect([re.source, re.test(text)]).toEqual([re.source, false]);
    expect(EMOJI.test(text)).toBe(false);
    expect(text).not.toContain('9000000044');
  });

  it('Invited_not_joined_yet_is_its_own_line', async () => {
    await shown(pilot(ALL_COUNTED));
    await waitFor(() => expect(box()).not.toBeNull(), WAIT);

    const rows = [...box()!.querySelectorAll('[data-people-row]')].map((r) => r.getAttribute('data-people-row'));
    expect(rows.indexOf('invitedNotJoined')).toBe(rows.indexOf('invited+invitedTookPart') + 1);
    expect(txt(row('invitedNotJoined'))).toMatch(/^Invited, not joined yet ?real count from the test app ?1$/);
  });

  it('Invited_not_joined_yet_unread_says_why_never_a_zero', async () => {
    const reason = 'invitations_not_readable';
    await shown(pilot([
      counted('members', 4), counted('takingPart', 3, 4), blank('invited', reason), blank('invitedTookPart', reason),
      blank('invitedNotJoined', reason), ...ALL_COUNTED.slice(5),
    ]));
    await waitFor(() => expect(box()).not.toBeNull(), WAIT);

    expect(txt(row('invitedNotJoined'))).not.toMatch(/\b0\b/);
    expect(txt(row('invitedNotJoined'))).toMatch(/—$/);
    expect(txt(row('invited+invitedTookPart'))).toContain('— · —');
    const reasons = box()!.querySelectorAll(`[data-not-measured="${reason}"]`);
    expect(reasons).toHaveLength(1);
    expect(txt(reasons[0])).toBe(`Not measured yet: ${pilotReason(reason)}`);
    expect(pilotReason(reason)).toContain('This is not a zero.');
  });

  it('A_seat_outside_the_platform_never_asks', async () => {
    await shown(pilot(ALL_COUNTED), scope('FPO', ['farmer.health', 'metrics.nsm']));
    await waitFor(() => expect(document.querySelector('[data-metric="fh-last-activity"]')).not.toBeNull(), WAIT);

    expect(box()).toBeNull();
    expect(stub!.requests.some((r) => r.url.includes('/admin/pilot/farms/'))).toBe(false);
  });

  it('No_company_numbers_tick_never_asks', async () => {
    await shown(pilot(ALL_COUNTED), scope('Platform', ['farmer.health']));
    await waitFor(() => expect(document.querySelector('[data-metric="fh-last-activity"]')).not.toBeNull(), WAIT);

    expect(box()).toBeNull();
    expect(stub!.requests.some((r) => r.url.includes('/admin/pilot/farms/'))).toBe(false);
  });

  it('A_whole_page_reason_is_said_not_drawn', async () => {
    await shown({ farmId: FARM, status: 'notMeasured', notMeasuredReason: 'pilot_rows_not_readable', startDay: null, people: null,
      pilotDay: null, days: null, app: null, events: null, nextAction: null, countedAtUtc: '2026-12-17T06:30:00Z' });
    await waitFor(() => expect(document.querySelector('[data-pilot-status="notMeasured"]')).not.toBeNull(), WAIT);

    expect(box()).toBeNull();
    expect(txt(document.querySelector('[data-pilot-status="notMeasured"]'))).toContain(`Not measured yet: ${pilotReason('pilot_rows_not_readable')}`);
  });
});
