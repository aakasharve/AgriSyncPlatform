import { fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders } from '@/test/renderWithProviders';
import { installAdapter, type StubbedAdapter } from '@/test/stubAdapter';
import { pilotReason, type PilotAlertBox, type PilotLine, type PilotTile } from '@/features/pilot/pilotOverview';
import type { PilotDayCell, PilotDayKind, PilotFarm } from '@/features/pilot/pilotFarm';
import FarmerHealthDrilldown from '../FarmerHealthDrilldown';

/**
 * Pilot measurement plan v2 (frozen 11 Dec 2026), Task T11, the page: the farm research page's pilot block draws the pilot day,
 * the kinds of days, the 14-day strip (a "not known" day is a question mark), what the app did (the overview's own boxes), the
 * research events newest first and the next action from the Today rules only. Every number with its count; never a 0 for an
 * unknown; no banned word, no emoji.
 */

const ORG = '11111111-1111-1111-1111-111111111111';
const FARM = '22222222-2222-2222-2222-222222222222';
const WAIT = { timeout: 15_000 };
const BANNED = [/cohort/i, /retention/i, /denominator/i, /telemetry/i, /WICFD/, /\bANR\b/, /\bOCR\b/, /\bLLM\b/, /\bAI\b/,
  /\bnull\b/, /\bundefined\b/, /\bNaN\b/];
const EMOJI = /\p{Extended_Pictographic}/u;

const counted = (key: string, value: number, of: number | null = null): PilotLine => ({ key, value, of, notMeasuredReason: null });
const blank = (key: string, reason: string): PilotLine => ({ key, value: null, of: null, notMeasuredReason: reason });

function tile(key: string, over: Partial<PilotTile> = {}): PilotTile {
  return { number: 0, key, count: null, of: null, assessed: null, notMeasuredReason: null, lines: [], ...over };
}

function alert(key: string, over: Partial<PilotAlertBox> = {}): PilotAlertBox {
  return { key, shows: 'counted', on: false, count: 0, farms: [], farmsNotReadable: 0, notMeasuredReason: null, partsNotMeasured: {}, ...over };
}

const KINDS: PilotDayKind[] = ['seems', 'weKnow', 'notKnown', 'onlyPractice', 'savedNotConfirmed', 'noFarmWork', 'noEntry',
  'farmerLed', 'stepByStep', 'enteredByOurTeam', 'noEntry', 'notYet', 'notYet', 'notYet'];

function strip(): PilotDayCell[] {
  return KINDS.map((kind, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, pilotDay: i + 1, kind }));
}

function farmer() {
  return {
    farmId: FARM, farmerName: 'Zzowner Example', farmName: 'Zzfarm Example', phone: '9000000044', score: null,
    timeline: [], syncState: null, aiHealth: null, verifications: null, workerSummary: [],
  };
}

function answer(over: Partial<PilotFarm> = {}): PilotFarm {
  return {
    farmId: FARM, status: 'pilot', notMeasuredReason: null, startDay: '2026-12-08',
    people: {
      from: '2026-12-08', to: '2026-12-18',
      lines: [counted('members', 2), counted('takingPart', 2, 2), counted('invited', 1), counted('invitedTookPart', 1, 1),
        counted('invitedNotJoined', 0), counted('records', 4), counted('byAnotherPerson', 1, 4), counted('approvedByOwner', 1, 1), counted('waiting', 1, 4),
        counted('disputed', 0, 4), counted('becauseOwnerCouldNot', 0, 1)],
    },
    pilotDay: 11,
    days: {
      pilotDays: 11, notMeasuredReason: null, strip: strip(),
      lines: [counted('weKnow', 1, 11), counted('seems', 1, 11), counted('farmerLed', 1, 11), counted('stepByStep', 1, 11),
        counted('enteredByOurTeam', 1, 11), counted('notKnown', 1, 11), counted('savedNotConfirmed', 1, 11),
        counted('noFarmWork', 1, 11), counted('onlyPractice', 1, 11), counted('noEntry', 2, 11), counted('smallTip', 1, 11),
        counted('ourReminder', 0, 11), counted('withOurHelp', 3, 11), counted('farmerLedTotal', 3, 11), counted('practiceRecords', 2),
        counted('phoneTimeMissingOrDoubtful', 0)],
    },
    app: {
      tiles: [
        tile('pilot.voiceToRecord', { number: 9, count: 3, of: 4, lines: [counted('failed', 1), counted('notSaved', 0), counted('savedNotConfirmed', 0)] }),
        tile('pilot.lookedBack', { number: 6, lines: [counted('openedPastInformation', 1, 1)] }),
        tile('pilot.workFound', { number: 7, notMeasuredReason: 'no_farm_assessed', assessed: 0 }),
      ],
      alerts: [
        alert('alert.startedNotSaved', { on: true, count: 1, farms: [FARM] }),
        alert('alert.failedTwice'),
        alert('alert.refusedWaiting', { shows: 'notMeasured', on: null, count: null, notMeasuredReason: 'refused_uploads_not_readable' }),
      ],
    },
    events: {
      notMeasuredReason: null,
      items: [
        {
          event: {
            eventId: 'e2', farmId: FARM, eventDate: '2026-12-16', interactionAtUtc: null, kind: 'visit', recordId: null,
            personRole: 'owner', personUserId: null, aboutUse: true, workDay: '2026-12-16', trigger: 'they_did', assistance: 'alone',
            evidence: 'observed', jobsNoted: 2, jobsFound: 2, usedForDecision: null, replacedNotebookMemoryOrCalls: null,
            part: 'voice_diary', teamMinutes: 20, reason: 'not_established', outcome: 'observation_only', helped: 'not_seen',
            whatHappened: 'Example: watched the owner record the spraying.', followUp: 'Example: call on Friday',
            followUpOwnerUserId: 'p1', followUpDue: '2026-12-18', wordsErased: false, enteredByUserId: 'p1',
            enteredAtUtc: '2026-12-16T12:00:00Z', replacesEventId: null,
          },
          enteredByName: 'Example Team Member', followUpOwnerName: 'Example Team Member',
        },
        {
          event: {
            eventId: 'e1', farmId: FARM, eventDate: '2026-12-10', interactionAtUtc: null, kind: 'call', recordId: null,
            personRole: null, personUserId: null, aboutUse: false, workDay: null, trigger: null, assistance: null, evidence: null,
            jobsNoted: null, jobsFound: null, usedForDecision: null, replacedNotebookMemoryOrCalls: null, part: 'sign_in',
            teamMinutes: null, reason: 'phone_or_network', outcome: 'solved', helped: 'yes', whatHappened: null, followUp: null,
            followUpOwnerUserId: null, followUpDue: null, wordsErased: true, enteredByUserId: 'p9',
            enteredAtUtc: '2026-12-10T12:00:00Z', replacesEventId: null,
          },
          enteredByName: null, followUpOwnerName: null,
        },
      ],
    },
    nextAction: {
      notMeasuredReason: null,
      item: {
        itemKey: `alert.startedNotSaved/${FARM}`, kind: 'farmerToContact', source: 'alert.startedNotSaved', farmId: FARM,
        ownerPersonId: null, ownerName: null, due: null, status: 'open', whatHappened: null, latestActionId: null,
      },
    },
    countedAtUtc: '2026-12-18T06:30:00Z',
    ...over,
  };
}

const scope = {
  outcome: 'Resolved',
  scope: {
    userId: 'u1', orgId: ORG, orgType: 'Platform', orgRole: 'Owner', isPlatformAdmin: true,
    modules: [
      ...['farmer.health', 'metrics.nsm'].map((key) => ({ key, canRead: true, canWrite: false, canExport: false })),
      // T14: "Add a note" saves through a route that needs write on visits.mine.
      { key: 'visits.mine', canRead: true, canWrite: true, canExport: false },
    ],
  },
  memberships: [{ orgId: ORG, orgName: 'Example Platform', orgType: 'Platform', orgRole: 'Owner' }],
};

/** The same seat without the Visits write tick. */
const scopeWithoutTick = { ...scope, scope: { ...scope.scope, modules: scope.scope.modules.filter((m) => m.key !== 'visits.mine') } };

let stub: StubbedAdapter | null = null;
afterEach(() => {
  stub?.restore();
  stub = null;
  localStorage.clear();
});

async function shown(pilotAnswer: unknown, seat: unknown = scope) {
  stub = installAdapter(async (req) => {
    if (req.method === 'post') return { status: 201, data: {} };
    if (req.url.includes('/me/scope')) return { status: 200, data: seat };
    if (req.url.includes('/admin/farmer-health/')) return { status: 200, data: farmer() };
    if (req.url.includes('/admin/pilot/farms/')) return { status: 200, data: pilotAnswer };
    return { status: 404, data: {} };
  });
  renderWithProviders(
    <Routes><Route path="/farmer-health/:farmId" element={<FarmerHealthDrilldown />} /></Routes>,
    { route: `/farmer-health/${FARM}?org=${ORG}` },
  );
  await waitFor(() => expect(document.querySelector('[data-pilot-status]')).not.toBeNull(), WAIT);
}

const q = (sel: string) => document.querySelector<HTMLElement>(sel);
const txt = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('T11: the farm research page', () => {
  it('Not_known_day_draws_question_mark', async () => {
    await shown(answer());

    const notKnown = q('[data-strip-day="2026-12-10"]');
    expect(notKnown?.getAttribute('data-kind')).toBe('notKnown');
    expect(txt(notKnown)).toBe('Day 3?');
    expect(txt(q('[data-strip-day="2026-12-09"]'))).toBe('Day 2'); // a known day has no question mark
    expect(document.querySelectorAll('[data-strip-day]')).toHaveLength(14);
    expect(q('[data-strip-day="2026-12-11"]')?.getAttribute('data-kind')).toBe('onlyPractice');
  });

  it('Draws_every_section_with_its_count', async () => {
    await shown(answer());

    expect(txt(q('[data-pilot-day]'))).toBe('Pilot day 11');
    expect(txt(q('[data-day-tile="weKnow"]'))).toContain('1 of 11 (9%)');
    expect(txt(q('[data-day-tile="withOurHelp"]'))).toContain('3 of 11 (27%)');
    expect(txt(q('[data-day-tile="practiceRecords"]'))).toContain('2');
    expect(txt(q('[data-day-line="farmerLedTotal"]'))).toContain('3 of 11 (27%)');
    expect(txt(q('[data-app-value="pilot.voiceToRecord"]'))).toBe('3 of 4 (75%)');
    expect(txt(q('[data-app-value="pilot.voiceToRecord.rest"]'))).toContain('1 · 0 · 0');
    expect(txt(q('[data-app-value="alert.startedNotSaved"]'))).toBe('Yes, open now');
    expect(txt(q('[data-app-value="pilot.lookedBack"]'))).toBe('Yes');
    expect(txt(q('[data-app-value="pilot.workFound"]'))).toBe('—');
    expect(txt(q('[data-box="pilot.workFound"]'))).toContain(`Not measured yet: ${pilotReason('no_farm_assessed')}`);
    expect(txt(q('[data-app-value="alert.refusedWaiting"]'))).toBe('—');
    expect(txt(q('[data-box="alert.refusedWaiting"]'))).toContain(`Not measured yet: ${pilotReason('refused_uploads_not_readable')}`);
    expect(q('[data-box="farm.collaboration"]')).not.toBeNull();
    expect(txt(q('[data-next-action]'))).toContain('Call: ');

    const events = [...document.querySelectorAll('[data-event]')].map((e) => e.getAttribute('data-event'));
    expect(events).toEqual(['e2', 'e1']); // newest first
    expect(txt(q('[data-event="e2"]'))).toContain('Visit · 16 Dec');
    expect(txt(q('[data-event="e2"]'))).toContain('How we know: we saw it');
    expect(txt(q('[data-event="e1"]'))).toContain('The words of this event were removed.');
  });

  it('Unknown_days_say_why_never_zero', async () => {
    const reason = 'research_events_not_readable';
    const keys = ['weKnow', 'seems', 'farmerLed', 'stepByStep', 'enteredByOurTeam', 'notKnown', 'savedNotConfirmed', 'noFarmWork',
      'onlyPractice', 'noEntry', 'smallTip', 'ourReminder', 'withOurHelp', 'farmerLedTotal', 'practiceRecords', 'phoneTimeMissingOrDoubtful'];
    await shown(answer({
      days: { pilotDays: 11, notMeasuredReason: reason, strip: [], lines: keys.map((k) => blank(k, reason)) },
      events: { items: [], notMeasuredReason: reason },
      nextAction: { item: null, notMeasuredReason: null },
    }));

    expect(txt(q('[data-day-tile="weKnow"]'))).not.toMatch(/\b0\b/);
    expect(document.querySelectorAll('[data-strip-day]')).toHaveLength(0);
    expect(txt(q('[data-box="farm.strip"]'))).toContain(`Not measured yet: ${pilotReason(reason)}`);
    expect(txt(q('[data-box="farm.events"]'))).toContain(`Not measured yet: ${pilotReason(reason)}`);
    expect(txt(q('[data-next-action="none"]'))).toBe('Nothing needed today');
  });

  it('Not_a_pilot_farm_and_an_excluded_farm_draw_no_block', async () => {
    await shown({ farmId: FARM, status: 'excluded', notMeasuredReason: null, startDay: null, people: null, pilotDay: null, days: null,
      app: null, events: null, nextAction: null, countedAtUtc: '2026-12-18T06:30:00Z' });

    expect(q('[data-pilot-status="excluded"]')).not.toBeNull();
    expect(q('[data-box="farm.days"]')).toBeNull();
    expect(q('[data-box="farm.collaboration"]')).toBeNull();
  });

  it('Banned_words_are_absent', async () => {
    await shown(answer());

    const text = txt(q('[data-pilot-status="pilot"]'));
    for (const re of BANNED) expect([re.source, re.test(text)]).toEqual([re.source, false]);
    expect(EMOJI.test(text)).toBe(false);
    expect(text).not.toContain('9000000044');
  });

  it('Add_a_note_opens_the_research_event_form_on_this_farm_only', async () => {
    await shown(answer());

    const block = q('[data-pilot-status="pilot"]')!;
    await waitFor(() => expect(within(block).getByRole('button', { name: 'Add a note' })).toBeEnabled(), WAIT);
    await userEvent.click(within(block).getByRole('button', { name: 'Add a note' }));
    const form = q('[data-form="research-event"]')!;
    expect(txt(form)).toContain('Add a research event');
    const farm = within(form).getByLabelText('Farm') as HTMLSelectElement;
    expect(farm).toBeDisabled();
    expect(farm.value).toBe(FARM);
    expect(txt(farm)).toBe('Zzfarm Example');
    // The date of the event starts empty (review of 15 Dec): the person gives it.
    expect(within(form).getByLabelText('Date of the event')).toHaveValue('');
    fireEvent.change(within(form).getByLabelText('Date of the event'), { target: { value: '2026-12-10' } });
    await userEvent.selectOptions(within(form).getByLabelText('Part of the app'), 'none');
    await userEvent.click(within(form.querySelector<HTMLElement>('[data-choices="e-about"]')!).getByRole('radio', { name: 'No' }));
    await userEvent.type(within(form).getByLabelText('What happened'), 'Example: called, no answer');
    await userEvent.click(within(form).getByRole('button', { name: 'Save event' }));

    await waitFor(() => expect(stub!.requests.filter((r) => r.method === 'post')).toHaveLength(1));
    const post = stub!.requests.find((r) => r.method === 'post')!;
    expect(post.url).toContain('/admin/pilot/research-events');
    expect(post.body).toMatchObject({
      farmId: FARM, eventDate: '2026-12-10', kind: 'call', aboutUse: false, part: 'none', whatHappened: 'Example: called, no answer',
    });
    await waitFor(() => expect(q('[data-form="research-event"]')).toBeNull());
  });

  it('Without_the_Visits_write_tick_Add_a_note_is_off_and_one_line_says_why', async () => {
    await shown(answer(), scopeWithoutTick);

    const block = q('[data-pilot-status="pilot"]')!;
    await waitFor(() => expect(block.querySelectorAll('[data-write-tick-note]')).toHaveLength(1), WAIT);
    expect(txt(block.querySelector('[data-write-tick-note]'))).toBe('Saving needs the Visits write tick. Ask the founder in People and access.');
    expect(within(block).getByRole('button', { name: 'Add a note' })).toBeDisabled();
  });
});
