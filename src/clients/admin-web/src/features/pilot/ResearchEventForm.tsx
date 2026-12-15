/**
 * THE TEAM NOTE FORM: "Add a research event" (pilot measurement plan v2, T3; approved picture v2.1 of 11 Dec 2026, corrected 15
 * Dec). It opens from "Add a note" on the Notes tab of Team records and on the farm page's pilot block, or filled in from Correct
 * on a note (then it sends the note's id as the one it replaces; the old one is kept). Posts `POST /shramsafal/admin/pilot/research-events`.
 *
 * The record's own rules (the domain's `PilotResearchEvent.Refusal`) are checked here first so a plain sentence says what to fix:
 * a demo is never about a use; the work day is not after the event's date nor after today; the jobs come both or neither and
 * found is never more than seen; the time is on the event's date and not later than now; the follow-up is due not before the
 * event; team minutes 0 to 1440; what happened is required, 2000 at most; the follow-up 500 at most. The server checks again.
 *
 * The event's date and the work day start empty (the picture draws them empty): a day is never filled in for the person. A
 * follow-up needs the day it is due, so it reaches Today (review of 15 Dec; the server keeps it optional for older entries).
 */
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAdminScope } from '@/hooks/useAdminScope';
import {
  PILOT_WRITE_PATHS, indiaToday, postTeamRecord, refreshAfterSave, refusalText, type ResearchEventRow,
} from '@/features/pilot/teamRecords';
import { FarmPicker, farmsHint, type FarmNamesFailed, type FarmOption } from '@/features/pilot/TeamRecordForms';
import { Choices, Counter, Field, FormPanel, INPUT } from '@/features/pilot/TeamRecordsUi';

export const EVENT_LIMITS = { whatHappened: 2000, followUp: 500, teamMinutes: 1440 } as const;

const KINDS = [
  ['call', 'Call'], ['visit', 'Visit'], ['reminder_from_us', 'Reminder from us'], ['watched_use', 'Watched them use it'],
  ['farmer_told', 'Farmer told us'], ['demo', 'Demo (practice)'],
] as const;
const ROLES = [['owner', 'Owner'], ['family', 'Family'], ['worker', 'Worker'], ['mukadam', 'Mukadam'], ['other', 'Other']] as const;
const EVIDENCE = [['observed', 'Seen by our team'], ['farmer_report', 'Farmer told us'], ['inferred', 'Our guess']] as const;
const TRIGGERS = [
  ['they_did', 'They did'], ['app_reminder', 'App reminder'], ['our_reminder', 'Our reminder'],
  ['family_or_mukadam', 'Family or mukadam'], ['dont_know', 'Don’t know'],
] as const;
const ASSISTANCE = [
  ['alone', 'Alone'], ['small_tip', 'Small tip'], ['team_reminded', 'Our team reminded'], ['step_by_step', 'Step-by-step help'],
  ['team_completed', 'Our team entered it'], ['unknown', 'Don’t know'],
] as const;
const PARTS = [
  ['voice_diary', 'Voice diary'], ['attendance', 'Attendance'], ['labour_payment', 'Labour payment'], ['expense', 'Expense'],
  ['bill_photo', 'Bill photo'], ['work_schedule', 'Work schedule'], ['past_days', 'Past days'], ['worker_invite', 'Worker invite'],
  ['approval', 'Approval'], ['sign_in', 'Sign-in'], ['none', 'None'],
] as const;
const REASONS = [
  ['not_established', 'Not established'], ['could_not_find', 'Could not find it'], ['did_not_understand', 'Did not understand'],
  ['app_failed', 'App failed'], ['phone_or_network', 'Phone or network'], ['no_farm_work', 'No farm work'],
  ['voice_misunderstood', 'Voice misunderstood'], ['farmer_forgot', 'Farmer forgot'], ['farmer_saw_no_value', 'Farmer saw no value'],
  ['other', 'Other (write below)'],
] as const;
const OUTCOMES = [['solved', 'Solved'], ['partly', 'Partly'], ['not_solved', 'Not solved'], ['observation_only', 'Observation only']] as const;
const HELPED = [['yes', 'Yes, we saw it'], ['not_seen', 'Not seen']] as const;
const YES_NO_NOT_ASKED = [['yes', 'Yes'], ['no', 'No'], ['not_asked', 'Not asked']] as const;

const toAnswer = (b: boolean | null | undefined): 'yes' | 'no' | 'not_asked' => (b === true ? 'yes' : b === false ? 'no' : 'not_asked');
const fromAnswer = (a: string): boolean | null => (a === 'yes' ? true : a === 'no' ? false : null);

/** "14:30" on an India day, as the moment in UTC; null when the field is empty; undefined when it is not a time. */
export function indiaTimeToUtc(day: string, time: string): string | null | undefined {
  if (time.trim() === '') return null;
  const m = /^(\d{1,2})[:.](\d{2})$/.exec(time.trim());
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m || !d) return undefined;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return undefined;
  const utc = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), h, min) - 330 * 60_000;
  return new Date(utc).toISOString();
}

/** The India time ("14:30") of a moment, for a correction's time field. */
function indiaTimeOf(at: string | null): string {
  if (!at) return '';
  const t = new Date(new Date(at).getTime() + 330 * 60_000);
  return Number.isNaN(t.getTime()) ? '' : t.toISOString().slice(11, 16);
}

export function ResearchEventForm({ farms, farmsNote = null, namesFailed = null, fixedFarmId, replaces, onDone, onCancel }: {
  /** The pilot farms the farm picker offers (Team records), with the names the console could read; ignored when the farm is fixed. */
  farms: FarmOption[];
  /** Why the pilot farms cannot be listed just now (said under the picker), or null. */
  farmsNote?: string | null;
  /** The farm-name read failed as a whole (the picker says so, with "Try again"), or null. */
  namesFailed?: FarmNamesFailed;
  /** The farm page's own farm: the picker shows it and cannot change it. */
  fixedFarmId?: string | null;
  replaces: ResearchEventRow | null;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { scope } = useAdminScope();
  const queryClient = useQueryClient();
  const lockedFarm = replaces?.farmId ?? fixedFarmId ?? null;
  const options = lockedFarm && !farms.some((f) => f.farmId === lockedFarm) ? [...farms, { farmId: lockedFarm, name: null }] : farms;
  const today = indiaToday();

  const [farmId, setFarmId] = useState(lockedFarm ?? '');
  const [eventDate, setEventDate] = useState(replaces?.eventDate ?? '');
  const [kind, setKind] = useState<string>(replaces?.kind ?? 'call');
  const [role, setRole] = useState<string | null>(replaces?.personRole ?? null);
  const [evidence, setEvidence] = useState<string | null>(replaces?.evidence ?? null);
  const [aboutUse, setAboutUse] = useState<'yes' | 'no'>(replaces ? (replaces.aboutUse ? 'yes' : 'no') : 'yes');
  const [workDay, setWorkDay] = useState(replaces?.workDay ?? '');
  const [time, setTime] = useState(indiaTimeOf(replaces?.interactionAtUtc ?? null));
  const [trigger, setTrigger] = useState<string>(replaces?.trigger ?? 'dont_know');
  const [assistance, setAssistance] = useState<string>(replaces?.assistance ?? 'unknown');
  const [jobsNoted, setJobsNoted] = useState(replaces?.jobsNoted != null ? String(replaces.jobsNoted) : '');
  const [jobsFound, setJobsFound] = useState(replaces?.jobsFound != null ? String(replaces.jobsFound) : '');
  const [part, setPart] = useState(replaces?.part ?? '');
  const [minutes, setMinutes] = useState(replaces?.teamMinutes != null ? String(replaces.teamMinutes) : '');
  const [reason, setReason] = useState(replaces?.reason ?? 'not_established');
  const [outcome, setOutcome] = useState<string | null>(replaces?.outcome ?? null);
  const [helped, setHelped] = useState<string>(replaces?.helped ?? 'not_seen');
  const [decision, setDecision] = useState<string>(toAnswer(replaces?.usedForDecision));
  const [notebook, setNotebook] = useState<string>(toAnswer(replaces?.replacedNotebookMemoryOrCalls));
  const [what, setWhat] = useState(replaces?.whatHappened ?? '');
  const [followUp, setFollowUp] = useState(replaces?.followUp ?? '');
  const [followUpOwner, setFollowUpOwner] = useState(replaces?.followUpOwnerUserId ?? '');
  const [followUpDue, setFollowUpDue] = useState(replaces?.followUpDue ?? '');
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const isDemo = kind === 'demo';
  const use = aboutUse === 'yes' && !isDemo;
  const hasFollowUp = followUp.trim() !== '';
  const me = scope?.userId ?? null;

  function whole(s: string): number | null | undefined {
    if (s.trim() === '') return null;
    return /^\d+$/.test(s.trim()) ? Number(s.trim()) : undefined;
  }

  async function save() {
    const say = (m: string) => setMessage(m);
    if (farmId === '') return say('Pick the farm.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) return say('Give the date of the event.');
    if (eventDate > today) return say('The date of the event cannot be after today.');
    if (isDemo && aboutUse === 'yes') return say('A demo is never about the farmer using the app on a day: pick No.');
    const interactionAtUtc = use ? indiaTimeToUtc(eventDate, time) : null;
    if (interactionAtUtc === undefined) return say('Write the time they used it like 14:30.');
    if (interactionAtUtc !== null && new Date(interactionAtUtc).getTime() > Date.now()) {
      return say('The time they used it cannot be later than now.');
    }
    const noted = use ? whole(jobsNoted) : null;
    const found = use ? whole(jobsFound) : null;
    if (use) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(workDay)) return say('Give the work day it is about.');
      if (workDay > today) return say('The work day cannot be after today.');
      if (workDay > eventDate) return say('The work day cannot be after the date of the event.');
      if (noted === undefined || found === undefined) return say('The jobs are whole numbers, 0 or more.');
      if ((noted === null) !== (found === null)) return say('Give both job numbers, or neither.');
      if (noted !== null && found !== null && found > noted) return say('Found in the app cannot be more than the jobs seen or heard.');
    }
    if (part === '') return say('Pick the part of the app (None when it is about no part).');
    const teamMinutes = whole(minutes);
    if (teamMinutes === undefined || (teamMinutes !== null && teamMinutes > EVENT_LIMITS.teamMinutes)) {
      return say('Team minutes are a whole number from 0 to 1440.');
    }
    if (what.trim() === '') return say('Say what happened.');
    if (what.trim().length > EVENT_LIMITS.whatHappened) return say('What happened can be 2000 characters at most.');
    if (followUp.trim().length > EVENT_LIMITS.followUp) return say('The follow-up can be 500 characters at most.');
    if (hasFollowUp && !/^\d{4}-\d{2}-\d{2}$/.test(followUpDue)) return say('Give the day it is due, so it shows on Today.');
    if (hasFollowUp && followUpDue < eventDate) return say('The follow-up cannot be due before the event.');

    setSending(true);
    setMessage(null);
    try {
      await postTeamRecord(PILOT_WRITE_PATHS.researchEvents, {
        farmId,
        eventDate,
        kind,
        aboutUse: use,
        workDay: use ? workDay : null,
        trigger: use ? trigger : null,
        assistance: use ? assistance : null,
        jobsNoted: noted,
        jobsFound: found,
        part,
        teamMinutes,
        reason,
        outcome,
        helped,
        whatHappened: what.trim(),
        followUp: hasFollowUp ? followUp.trim() : null,
        replacesEventId: replaces?.eventId ?? null,
        interactionAtUtc,
        // No list of the farm's records or people is read here: a correction keeps the ones its note named.
        recordId: replaces?.recordId ?? null,
        personRole: role,
        personUserId: role !== null ? (replaces?.personUserId ?? null) : null,
        evidence,
        usedForDecision: fromAnswer(decision),
        replacedNotebookMemoryOrCalls: fromAnswer(notebook),
        followUpOwnerUserId: hasFollowUp && followUpOwner !== '' ? followUpOwner : null,
        followUpDue: hasFollowUp ? followUpDue : null,
      });
      await refreshAfterSave(queryClient);
      onDone();
    } catch (e) {
      setMessage(refusalText(e));
    } finally {
      setSending(false);
    }
  }

  const ownerOptions: { value: string; text: string }[] = [
    { value: '', text: '—' },
    ...(me ? [{ value: me, text: 'You' }] : []),
    ...(followUpOwner !== '' && followUpOwner !== me ? [{ value: followUpOwner, text: 'As in the note it corrects' }] : []),
  ];

  return (
    <FormPanel
      testId="research-event"
      title="Add a research event"
      aside="One call, visit, reminder, demo or remark = one event"
      saveLabel="Save event"
      footer={'Entered by: you. To fix a mistake, add a correction: it replaces this event on screen and the old one is kept. The words can be removed later only when the farmer’s data is erased, or by your own recorded removal; the answers and dates stay.'}
      sending={sending}
      message={message}
      onCancel={onCancel}
      onSubmit={() => { void save(); }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FarmPicker
          id="e-farm" farms={options} value={farmId} onChange={setFarmId} fixed={lockedFarm !== null}
          hint={lockedFarm !== null ? undefined : farmsHint(options, farmsNote)} namesFailed={namesFailed}
        />
        <Field id="e-date" label="Date of the event">
          <input id="e-date" type="date" className={INPUT} value={eventDate} max={today} onChange={(e) => setEventDate(e.target.value)} />
        </Field>
      </div>
      <Choices
        name="e-kind" legend="What kind of event?" options={KINDS} value={kind}
        onChange={(k) => { setKind(k); if (k === 'demo') setAboutUse('no'); }}
        hint="A demo makes only the record made in it practice. Real records that day still count."
      />
      {isDemo && (
        <Field id="e-demorec" label="Record made in the demo" hint="This farm’s records are not listed here yet, so the demo is saved without naming its record.">
          <select id="e-demorec" className={INPUT} disabled value="">
            <option value="">Pick the record made in the demo</option>
          </select>
        </Field>
      )}
      <div className="flex flex-col gap-2">
        <Choices name="e-role" legend="Who was involved?" optional options={ROLES} value={role} onChange={setRole} />
        {role !== null && (
          <Field id="e-person" label="Which person" hint="The people on this farm are not listed here yet; the role is saved on its own.">
            <select id="e-person" className={INPUT} disabled value="">
              <option value="">Person on this farm</option>
            </select>
          </Field>
        )}
      </div>
      <Choices
        name="e-evidence" legend="How do we know?" optional options={EVIDENCE} value={evidence} onChange={setEvidence}
        hint="Only “seen” or “told” can put a day in the main number. Left empty means not known."
      />
      <Choices
        name="e-about" legend="Is it about the farmer using the app on a day?" options={[['yes', 'Yes'], ['no', 'No']] as const}
        value={isDemo ? 'no' : aboutUse} onChange={setAboutUse} disabled={(v) => isDemo && v === 'yes'}
      />
      {use && (
        <div className="flex flex-col gap-4 rounded-xl bg-stone-50 p-4" data-about-use="true">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field id="e-wd" label="Work day it is about" hint="Today or earlier.">
              <input id="e-wd" type="date" className={INPUT} value={workDay} max={today} onChange={(e) => setWorkDay(e.target.value)} />
            </Field>
            <Field id="e-time" label="Time they used it" optional hint="On the date of the event.">
              <input id="e-time" type="text" inputMode="numeric" className={INPUT} placeholder="—" value={time} onChange={(e) => setTime(e.target.value)} />
            </Field>
            <Field id="e-rec" label="Which record" optional hint="This farm’s records are not listed here yet.">
              <select id="e-rec" className={INPUT} disabled value=""><option value="">Not named</option></select>
            </Field>
          </div>
          <Choices name="e-trigger" legend="What made them use it?" options={TRIGGERS} value={trigger} onChange={setTrigger} />
          <Choices
            name="e-assist" legend="How much help did they need?" options={ASSISTANCE} value={assistance} onChange={setAssistance}
            hint="Not sure? Keep “Don’t know”. It is never counted as “on their own”."
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="e-told" label="Jobs we saw or heard about" optional>
              <input id="e-told" type="number" min={0} inputMode="numeric" className={INPUT} placeholder="—" value={jobsNoted} onChange={(e) => setJobsNoted(e.target.value)} />
            </Field>
            <Field id="e-found" label="Of those, found in the app" optional hint="Cannot be more than the jobs seen or heard.">
              <input id="e-found" type="number" min={0} inputMode="numeric" className={INPUT} placeholder="—" value={jobsFound} onChange={(e) => setJobsFound(e.target.value)} />
            </Field>
          </div>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-3">
        <Field id="e-part" label="Part of the app">
          <select id="e-part" className={INPUT} value={part} onChange={(e) => setPart(e.target.value)}>
            <option value="">—</option>
            {PARTS.map(([w, text]) => <option key={w} value={w}>{text}</option>)}
          </select>
        </Field>
        <Field id="e-min" label="Team minutes">
          <input id="e-min" type="number" min={0} max={EVENT_LIMITS.teamMinutes} inputMode="numeric" className={INPUT} placeholder="—" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
        </Field>
        <Field id="e-reason" label="Reason">
          <select id="e-reason" className={INPUT} value={reason} onChange={(e) => setReason(e.target.value)}>
            {REASONS.map(([w, text]) => <option key={w} value={w}>{text}</option>)}
          </select>
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Choices name="e-outcome" legend="Outcome" options={OUTCOMES} value={outcome} onChange={setOutcome} />
        <Choices name="e-helped" legend="Did it help them?" options={HELPED} value={helped} onChange={setHelped} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Choices name="e-decision" legend="Used their records for a real decision?" options={YES_NO_NOT_ASKED} value={decision} onChange={setDecision} />
        <Choices name="e-notebook" legend="Replaced a notebook, memory or calls?" options={YES_NO_NOT_ASKED} value={notebook} onChange={setNotebook} />
      </div>
      <Field id="e-what" label="What happened">
        <textarea
          id="e-what" className={`${INPUT} min-h-[96px]`} maxLength={EVENT_LIMITS.whatHappened}
          placeholder="What you saw or heard. Short is fine." value={what} onChange={(e) => setWhat(e.target.value)}
        />
        <Counter value={what} max={EVENT_LIMITS.whatHappened} />
      </Field>
      <Field id="e-fu" label="Follow-up needed" optional>
        <input
          id="e-fu" type="text" className={INPUT} maxLength={EVENT_LIMITS.followUp} placeholder="What needs doing" value={followUp}
          onChange={(e) => setFollowUp(e.target.value)}
        />
      </Field>
      {hasFollowUp && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="e-fuo" label="Follow-up owner">
            <select id="e-fuo" className={INPUT} value={followUpOwner} onChange={(e) => setFollowUpOwner(e.target.value)}>
              {ownerOptions.map((o) => <option key={o.value} value={o.value}>{o.text}</option>)}
            </select>
          </Field>
          <Field id="e-fud" label="Due date" hint="Not before the event. It goes to Today.">
            <input id="e-fud" type="date" className={INPUT} value={followUpDue} min={eventDate} onChange={(e) => setFollowUpDue(e.target.value)} />
          </Field>
        </div>
      )}
    </FormPanel>
  );
}
