/**
 * THE FOUR ADD FORMS of Team records (pilot measurement plan v2, T14; approved picture of 15 Dec 2026, screens 3a to 3d): a cost,
 * a farm's starting profile, a voice check, an app change. Each opens empty from Add on its tab, or filled in from Correct on a row
 * (then it sends the row's id as the one it replaces; the old row is kept).
 *
 * Every limit is the server's own (the domain's Max* constants), checked here first so a plain sentence says what to fix; the
 * server checks again and its refusal is shown in its own plain words, never as a code. Save is off while an entry is being sent.
 */
import { useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  COST_KINDS, DETAIL_WORDS, MISS_WORDS, PART_WORDS, PILOT_WRITE_PATHS, PROFILE_ANSWERS, indiaToday, postManifest, postTeamRecord,
  refreshAfterSave, refusalText,
  type ChangeRow, type CostRow, type ProfileAnswerKey, type ProfileRow, type VoiceCheckRow,
} from '@/features/pilot/teamRecords';
import { BTN_LINK, Choices, FarmCell, Field, FormPanel, INPUT, Warn } from '@/features/pilot/TeamRecordsUi';
import { isAxiosError } from 'axios';

// The server's limits (ShramSafal.Domain.ControlRoom): PilotMonthlyCost, PilotFarmProfile, PilotVoiceCheck, PilotChange.
export const LIMITS = {
  costNote: 500,
  profileAnswer: 100,
  profileWhyTried: 500,
  voiceLabel: 100,
  voiceModel: 64,
  voiceVersion: 128,
  voiceWords: 1000,
  voiceWaitSeconds: 3600,
  voiceCostUnits: 999_999.9999,
  changeAppVersion: 32,
  changeWords: 500,
} as const;

/**
 * The farms a form may name: the current pilot farms (`GET /admin/pilot/team-records/farms`, ids only) with the name the
 * console's own audited farm read gave (`/admin/farms/contacts`, names only), or null when no name is at hand. A farm is never
 * shown to the team by its id.
 */
export interface FarmOption {
  farmId: string;
  name: string | null;
}

/** Said under a farm picker when the console's farm-name read failed as a whole (not refused): no name could be read. */
export const FARM_NAMES_FAILED = 'Farm names could not be read just now.';

/** The farm-name read failed as a whole: the picker says so and offers to ask again. Null when it did not fail. */
export type FarmNamesFailed = { retry: () => void } | null;

/**
 * Sends one entry: Save is off while it is in the air; a refusal is said in plain words; after a save the team lists, the Pilot
 * Overview and the farm pages are read again (or marked stale when not on screen).
 */
function useSend(onDone: () => void) {
  const queryClient = useQueryClient();
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  async function send(post: () => Promise<unknown>, refusalWords: (e: unknown) => string = refusalText) {
    setSending(true);
    setMessage(null);
    try {
      await post();
      await refreshAfterSave(queryClient);
      onDone();
    } catch (e) {
      setMessage(refusalWords(e));
    } finally {
      setSending(false);
    }
  }
  return { sending, message, setMessage, send };
}

const trimOrNull = (s: string): string | null => (s.trim() === '' ? null : s.trim());

/** A whole number written in a field, or null when the field is empty, or NaN when it is not a whole number. */
function wholeOrNull(s: string): number | null {
  if (s.trim() === '') return null;
  return /^\d+$/.test(s.trim()) ? Number(s.trim()) : Number.NaN;
}

/** A number written in a field (a point allowed), or null when empty, or NaN when it is not one. */
function decimalOrNull(s: string): number | null {
  if (s.trim() === '') return null;
  return /^\d+(\.\d+)?$/.test(s.trim()) ? Number(s.trim()) : Number.NaN;
}

// ── 3a. Cost ─────────────────────────────────────────────────────────────────

export function CostForm({ replaces, onDone, onCancel }: { replaces: CostRow | null; onDone: () => void; onCancel: () => void }) {
  const [month, setMonth] = useState(replaces ? replaces.month.slice(0, 7) : indiaToday().slice(0, 7));
  const [rupees, setRupees] = useState(replaces ? String(replaces.rupees) : '');
  const [kind, setKind] = useState<string | null>(replaces?.kind ?? null);
  const [oneOff, setOneOff] = useState(replaces?.oneOffResearch ?? false);
  const [note, setNote] = useState(replaces?.note ?? '');
  const { sending, message, setMessage, send } = useSend(onDone);

  function save() {
    if (!/^\d{4}-\d{2}$/.test(month)) return setMessage('Every cost needs its month.');
    const amount = wholeOrNull(rupees);
    if (amount === null) return setMessage('Every cost needs its amount in rupees.');
    if (Number.isNaN(amount) || !Number.isSafeInteger(amount)) {
      return setMessage(rupees.trim().startsWith('-') ? 'A cost cannot be below zero rupees.' : 'Rupees are whole rupees, 0 or more.');
    }
    if (kind === null) return setMessage('Pick the kind of cost.');
    if (note.length > LIMITS.costNote) return setMessage('The note can be 500 characters at most.');
    void send(() => postTeamRecord(PILOT_WRITE_PATHS.costs, {
      month: `${month}-01`, kind, rupees: amount, oneOffResearch: oneOff, note: trimOrNull(note), replacesCostId: replaces?.costId ?? null,
    }));
  }

  return (
    <FormPanel
      testId="cost"
      title="What serving the pilot cost us in a month"
      aside="Our cost, never a price"
      footer="Entered by: you."
      sending={sending}
      message={message}
      onCancel={onCancel}
      onSubmit={save}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="c-m" label="Month">
          <input id="c-m" type="month" className={INPUT} value={month} max={indiaToday().slice(0, 7)} onChange={(e) => setMonth(e.target.value)} />
        </Field>
        <Field id="c-r" label="Rupees">
          <input
            id="c-r" type="number" className={INPUT} min={0} step={1} inputMode="numeric" placeholder="—" value={rupees}
            onChange={(e) => setRupees(e.target.value)}
          />
        </Field>
      </div>
      <Choices name="cost-kind" legend="Kind" options={COST_KINDS} value={kind} onChange={setKind} />
      <label className="flex items-center gap-2.5 text-body text-text-1">
        <input type="checkbox" className="h-5 w-5" checked={oneOff} onChange={(e) => setOneOff(e.target.checked)} />
        One-off research cost <span className="text-caption text-text-2">(shown apart, never inside the cost per farm)</span>
      </label>
      <Field id="c-n" label="Note" optional>
        <textarea
          id="c-n" className={`${INPUT} min-h-[72px]`} maxLength={LIMITS.costNote} placeholder="What the money was for." value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <Warn>Never a farmer&rsquo;s name or phone number.</Warn>
      </Field>
    </FormPanel>
  );
}

// ── 3b. Starting profile ─────────────────────────────────────────────────────

type Answers = Record<ProfileAnswerKey, string>;

function answersOf(row: ProfileRow | null): Answers {
  return Object.fromEntries(PROFILE_ANSWERS.map(([k]) => [k, row?.[k] ?? ''])) as Answers;
}

/**
 * The farm picker of a form: the current pilot farms by name, or the one farm a correction (or the farm page) is about. A pilot
 * farm whose name cannot be read is not offered by its id: it is listed under the picker as "Open farm", a link to its page.
 */
export function FarmPicker({ id, farms, value, onChange, fixed, hint, placeholder = 'Pick a pilot farm', namesFailed = null }: {
  id: string;
  farms: FarmOption[];
  value: string;
  onChange: (farmId: string) => void;
  fixed: boolean;
  hint: ReactNode;
  placeholder?: string;
  /** The farm-name read failed as a whole: the unnamed farms are not listed as links; it says so, with "Try again". */
  namesFailed?: FarmNamesFailed;
}) {
  if (fixed) {
    const name = farms.find((f) => f.farmId === value)?.name ?? null;
    return (
      <Field id={id} label="Farm" hint={hint}>
        {name ? (
          <select id={id} className={INPUT} value={value} disabled><option value={value}>{name}</option></select>
        ) : (
          <p id={id} className="py-2 text-body" data-farm-fixed="true"><FarmCell farmId={value} name={null} /></p>
        )}
      </Field>
    );
  }
  const named = farms.filter((f) => f.name);
  const unnamed = farms.filter((f) => !f.name);
  return (
    <Field id={id} label="Farm" hint={hint}>
      <select id={id} className={INPUT} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{placeholder}</option>
        {named.map((f) => <option key={f.farmId} value={f.farmId}>{f.name}</option>)}
      </select>
      {unnamed.length > 0 && namesFailed !== null && (
        <p className="flex flex-wrap items-center gap-2 text-caption text-text-2" data-farm-names-failed="true">
          {FARM_NAMES_FAILED}
          <button type="button" className={BTN_LINK} onClick={namesFailed.retry}>Try again</button>
        </p>
      )}
      {unnamed.length > 0 && namesFailed === null && (
        <p className="text-caption text-text-2" data-unnamed-farms={unnamed.length}>
          {unnamed.length === 1
            ? 'One pilot farm is not in the list because its name cannot be read here: '
            : `${unnamed.length} pilot farms are not in the list because their names cannot be read here: `}
          {unnamed.map((f, n) => <span key={f.farmId}>{n > 0 && ', '}<FarmCell farmId={f.farmId} name={null} /></span>)}
        </p>
      )}
    </Field>
  );
}

export const PILOT_FARMS_HINT = 'Pilot farms only: the farms the Pilot Overview counts.';

/** What a farm picker says under it: why the pilot farms cannot be listed (from the page), that there is none yet, or which they are. */
export function farmsHint(farms: FarmOption[], note: string | null): string {
  if (note !== null) return note;
  if (farms.length === 0) return 'No pilot farm yet: no farmer has joined with a pilot code yet.';
  return PILOT_FARMS_HINT;
}

export function ProfileForm({ replaces, farms, farmsNote = null, namesFailed = null, onDone, onCancel }: {
  replaces: ProfileRow | null;
  farms: FarmOption[];
  /** Why the pilot farms cannot be listed just now (said under the picker), or null. */
  farmsNote?: string | null;
  /** The farm-name read failed as a whole (the picker says so, with "Try again"), or null. */
  namesFailed?: FarmNamesFailed;
  onDone: () => void;
  onCancel: () => void;
}) {
  const fixed = replaces !== null;
  const options = fixed && !farms.some((f) => f.farmId === replaces.farmId) ? [...farms, { farmId: replaces.farmId, name: null }] : farms;
  const [farmId, setFarmId] = useState(replaces?.farmId ?? '');
  const [day, setDay] = useState(replaces?.recordedOn ?? indiaToday());
  const [yes, setYes] = useState<'yes' | 'no'>(replaces && !replaces.farmerSaidYes ? 'no' : 'yes');
  const [answers, setAnswers] = useState<Answers>(answersOf(replaces));
  const { sending, message, setMessage, send } = useSend(onDone);

  function save() {
    if (farmId === '') return setMessage('Every starting profile names its farm.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return setMessage('Every starting profile needs the day it was taken.');
    if (day > indiaToday()) return setMessage('The day a profile was taken cannot be after today.');
    const given = yes === 'yes';
    if (given && PROFILE_ANSWERS.every(([k]) => answers[k].trim() === '')) {
      return setMessage("With the farmer's yes, give at least one answer.");
    }
    const sent = Object.fromEntries(PROFILE_ANSWERS.map(([k]) => [k, given ? trimOrNull(answers[k]) : null]));
    void send(() => postTeamRecord(PILOT_WRITE_PATHS.profiles, {
      farmId, recordedOn: day, farmerSaidYes: given, ...sent, replacesProfileId: replaces?.profileId ?? null,
    }));
  }

  return (
    <FormPanel
      testId="profile"
      title="Starting profile: once per pilot farm"
      aside="Only with the farmer’s yes"
      footer="If the farmer asks for their data to be erased, these answers are erased; the farm, the day and the yes stay."
      sending={sending}
      message={message}
      onCancel={onCancel}
      onSubmit={save}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FarmPicker
          id="p-f" farms={options} value={farmId} onChange={setFarmId} fixed={fixed} placeholder="Farm name (pilot farms only)"
          hint={fixed ? 'A correction stays on the farm of the profile it corrects.' : farmsHint(options, farmsNote)} namesFailed={namesFailed}
        />
        <Field id="p-d" label="Day asked">
          <input id="p-d" type="date" className={INPUT} value={day} max={indiaToday()} onChange={(e) => setDay(e.target.value)} />
        </Field>
      </div>
      <Choices
        name="profile-yes" legend="Did the farmer agree to answer?" options={[['yes', 'Yes'], ['no', 'No']] as const} value={yes}
        onChange={setYes} hint="With a no, only the no is saved."
      />
      {yes === 'yes' && (
        <div className="flex flex-col gap-3" data-profile-answers="true">
          <Warn>Short words only. No phone numbers, no other people&rsquo;s names.</Warn>
          <div className="grid gap-4 sm:grid-cols-2">
            {PROFILE_ANSWERS.map(([k, label], n) => (
              <Field key={k} id={`a${n + 1}`} label={label}>
                <input
                  id={`a${n + 1}`} type="text" className={INPUT}
                  maxLength={k === 'whyTheyTriedIt' ? LIMITS.profileWhyTried : LIMITS.profileAnswer}
                  value={answers[k]}
                  onChange={(e) => setAnswers({ ...answers, [k]: e.target.value })}
                />
              </Field>
            ))}
          </div>
        </div>
      )}
    </FormPanel>
  );
}

// ── 3c. Voice check ──────────────────────────────────────────────────────────

const VERSION_FIELDS = [
  ['speechModel', 'Hearing service', LIMITS.voiceModel],
  ['speechModelVersion', 'Hearing service version', LIMITS.voiceVersion],
  ['understandingModel', 'Sorting service', LIMITS.voiceModel],
  ['understandingModelVersion', 'Sorting service version', LIMITS.voiceVersion],
  ['promptVersion', 'Instructions version', LIMITS.voiceVersion],
] as const;

type VersionKey = (typeof VERSION_FIELDS)[number][0];
type Versions = Record<VersionKey, string>;
const DETAILS = [['plot', 'Plot'], ['workers', 'Workers'], ['amount', 'Amount'], ['money', 'Money']] as const;
type DetailKey = (typeof DETAILS)[number][0];

function versionsOf(row: VoiceCheckRow | null): Versions {
  return Object.fromEntries(VERSION_FIELDS.map(([k]) => [k, row?.[k] ?? ''])) as Versions;
}

export function VoiceCheckForm({ replaces, last, onDone, onCancel }: {
  replaces: VoiceCheckRow | null;
  /** The newest current voice check: its versions fill this one in. */
  last: VoiceCheckRow | null;
  onDone: () => void;
  onCancel: () => void;
}) {
  const source = replaces ?? last;
  const [day, setDay] = useState(replaces?.checkedOn ?? indiaToday());
  const [label, setLabel] = useState(replaces?.recordingLabel ?? '');
  const [versions, setVersions] = useState<Versions>(versionsOf(source));
  const [versionsOpen, setVersionsOpen] = useState(source === null);
  const [said, setSaid] = useState(replaces?.whatWasSaid ?? '');
  const [got, setGot] = useState(replaces?.whatTheAppGot ?? '');
  const [details, setDetails] = useState<Record<DetailKey, string>>({
    plot: replaces?.plot ?? 'not_said', workers: replaces?.workers ?? 'not_said',
    amount: replaces?.amount ?? 'not_said', money: replaces?.money ?? 'not_said',
  });
  const [miss, setMiss] = useState<string | null>(replaces?.kindOfMiss ?? null);
  const [wait, setWait] = useState(replaces?.waitSeconds != null ? String(replaces.waitSeconds) : '');
  const [cost, setCost] = useState(replaces?.costUnits != null ? String(replaces.costUnits) : '');
  // "More (optional)" keeps its own open state: open when a correction has a value in it, then only the person opens or shuts it
  // (typing in it, or clearing a field, never snaps it shut).
  const [moreOpen, setMoreOpen] = useState(wait !== '' || cost !== '');
  const { sending, message, setMessage, send } = useSend(onDone);
  const anyWrong = DETAILS.some(([k]) => details[k] === 'wrong');

  function save() {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return setMessage('Every voice check needs the day it was checked.');
    if (day > indiaToday()) return setMessage('A voice check cannot be dated after today.');
    if (label.trim() === '') return setMessage('Every voice check needs a short label for the recording.');
    if (VERSION_FIELDS.some(([k]) => versions[k].trim() === '')) {
      setVersionsOpen(true);
      return setMessage('Give the hearing service and its version, the sorting service and its version, and the instructions version.');
    }
    if (said.trim() === '' || got.trim() === '') return setMessage('Every voice check needs what was said and what the app got.');
    if (DETAILS.every(([k]) => details[k] === 'not_said')) {
      return setMessage('At least one of the plot, workers, amount and money must have been said.');
    }
    if (anyWrong && miss === null) return setMessage('A check with a wrong detail needs the kind of miss.');
    const waitSeconds = decimalOrNull(wait);
    if (waitSeconds !== null && (Number.isNaN(waitSeconds) || waitSeconds > LIMITS.voiceWaitSeconds)) {
      return setMessage('The wait is between 0 and 3600 seconds.');
    }
    const costUnits = decimalOrNull(cost);
    if (costUnits !== null && (Number.isNaN(costUnits) || costUnits > LIMITS.voiceCostUnits || !/^\d+(\.\d{1,4})?$/.test(cost.trim()))) {
      return setMessage('The cost is between 0 and 999999.9999, with at most 4 places after the point.');
    }
    void send(() => postTeamRecord(PILOT_WRITE_PATHS.voiceChecks, {
      checkedOn: day,
      recordingFrom: 'team_test',
      recordingLabel: label.trim(),
      ...Object.fromEntries(VERSION_FIELDS.map(([k]) => [k, versions[k].trim()])),
      whatWasSaid: said.trim(),
      whatTheAppGot: got.trim(),
      ...details,
      kindOfMiss: anyWrong ? miss : null,
      waitSeconds,
      costUnits,
      replacesCheckId: replaces?.checkId ?? null,
    }));
  }

  return (
    <FormPanel
      testId="voice"
      title="Did the app hear and understand a recording correctly?"
      aside="Our team’s test recordings only"
      footer="Box 8 on the Pilot Overview counts from these checks."
      sending={sending}
      message={message}
      onCancel={onCancel}
      onSubmit={save}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="v-d" label="Day checked">
          <input id="v-d" type="date" className={INPUT} value={day} max={indiaToday()} onChange={(e) => setDay(e.target.value)} />
        </Field>
        <Field id="v-l" label="Which recording">
          <input
            id="v-l" type="text" className={INPUT} maxLength={LIMITS.voiceLabel} placeholder="For example: Team test 3, spraying"
            value={label} onChange={(e) => setLabel(e.target.value)}
          />
        </Field>
      </div>
      {source !== null && (
        <div className="flex items-center gap-3 text-body text-text-1" data-versions-line="true">
          <span><b>Versions:</b> {replaces ? 'as in this check' : 'same as your last check'}</span>
          <button type="button" className={BTN_LINK} onClick={() => setVersionsOpen(!versionsOpen)}>
            {versionsOpen ? 'Keep the same' : 'Change'}
          </button>
        </div>
      )}
      {versionsOpen && (
        <div className="grid gap-4 sm:grid-cols-3" data-versions="true">
          {VERSION_FIELDS.map(([k, text, max]) => (
            <Field key={k} id={`v-${k}`} label={text}>
              <input
                id={`v-${k}`} type="text" className={INPUT} maxLength={max} value={versions[k]}
                onChange={(e) => setVersions({ ...versions, [k]: e.target.value })}
              />
            </Field>
          ))}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="v-w" label="What was said">
          <textarea id="v-w" className={`${INPUT} min-h-[90px]`} maxLength={LIMITS.voiceWords} value={said} onChange={(e) => setSaid(e.target.value)} />
        </Field>
        <Field id="v-g" label="What the app got">
          <textarea id="v-g" className={`${INPUT} min-h-[90px]`} maxLength={LIMITS.voiceWords} value={got} onChange={(e) => setGot(e.target.value)} />
        </Field>
      </div>
      <fieldset className="flex flex-col gap-2" data-details="true">
        <legend className="text-caption font-semibold text-text-1">Each detail</legend>
        {DETAILS.map(([k, name]) => (
          <div key={k} className="flex flex-wrap items-center gap-2" data-detail={k}>
            <b className="w-24 text-body text-text-1">{name}</b>
            {DETAIL_WORDS.map(([w, text]) => (
              <label
                key={w}
                className={`flex cursor-pointer items-center gap-2 rounded-lg px-3 py-1.5 text-body ring-1 ${details[k] === w ? 'bg-sky-50 ring-sky-600' : 'bg-white ring-stone-300'}`}
              >
                <input
                  type="radio" name={`detail-${k}`} value={w} checked={details[k] === w} aria-label={`${name}: ${text}`}
                  onChange={() => setDetails({ ...details, [k]: w })}
                />
                <span>{text}</span>
              </label>
            ))}
          </div>
        ))}
      </fieldset>
      {anyWrong && <Choices name="voice-miss" legend="What kind of miss" options={MISS_WORDS} value={miss} onChange={setMiss} />}
      <details className="rounded-lg bg-stone-50 p-3" open={moreOpen} onToggle={(e) => setMoreOpen(e.currentTarget.open)} data-more="true">
        <summary className="cursor-pointer text-caption font-semibold text-text-1">More (optional)</summary>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <Field id="v-t" label="Wait in seconds">
            <input
              id="v-t" type="number" className={INPUT} min={0} max={LIMITS.voiceWaitSeconds} step="any" placeholder="—" value={wait}
              onChange={(e) => setWait(e.target.value)}
            />
          </Field>
          <Field id="v-c" label="Cost, in the units the server shows">
            <input
              id="v-c" type="number" className={INPUT} min={0} step={0.0001} placeholder="—" value={cost}
              onChange={(e) => setCost(e.target.value)}
            />
          </Field>
        </div>
      </details>
    </FormPanel>
  );
}

// ── 3d. App change ───────────────────────────────────────────────────────────

const INDIA = 'Asia/Kolkata';

/** When the build was made, as an India date and time ("Tue, 15 Dec, 3:50 pm"); the file's own words when it is not a time. */
export function builtOnText(builtAtUtc: string | null): string {
  if (!builtAtUtc) return '—';
  const d = new Date(builtAtUtc);
  if (Number.isNaN(d.getTime())) return builtAtUtc;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: INDIA, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true,
    }).formatToParts(d).map((p) => [p.type, p.value]),
  ) as Record<string, string>;
  return `${parts.weekday}, ${parts.day} ${parts.month}, ${parts.hour}:${parts.minute} ${(parts.dayPeriod ?? '').toLowerCase()}`.trim();
}

type ReadBackValues = Pick<ChangeRow, 'appVersion' | 'versionCode' | 'builtAtUtc'>;

function ReadBack({ row }: { row: ReadBackValues | null }) {
  return (
    <div className="grid grid-cols-3 gap-3 rounded-lg bg-stone-50 p-3 text-caption text-text-2" data-read-back="true">
      <div>Version<b className="block text-body text-text-1">{row?.appVersion ?? '—'}</b></div>
      <div>Build number<b className="block text-body text-text-1">{row?.versionCode ?? '—'}</b></div>
      <div>Built on<b className="block text-body text-text-1">{builtOnText(row?.builtAtUtc ?? null)}</b></div>
    </div>
  );
}

/** The file's text exactly as written (no parse, no re-encoding). */
function readText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('The build file could not be read.'));
    reader.readAsText(file);
  });
}

/**
 * The three values the read-back shows, read in the browser from the file's own keys (nothing is sent to read them). A value of
 * the wrong kind is shown as a dash: the server says what is wrong with the file when it is saved. Null when the text is not one
 * JSON object.
 */
export function readBackOf(text: string): ReadBackValues | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const o = parsed as Record<string, unknown>;
  return {
    appVersion: typeof o.appVersion === 'string' ? o.appVersion : null,
    versionCode: typeof o.versionCode === 'number' && Number.isInteger(o.versionCode) ? o.versionCode : null,
    builtAtUtc: typeof o.builtAtUtc === 'string' ? o.builtAtUtc : null,
  };
}

const NOT_A_BUILD_FILE = 'This file could not be read as one JSON object. Choose the file the test app build wrote.';

/** Said when the build file's row was saved but the team's own words, sent next as its correction, were not. */
export const WORDS_NOT_SAVED = 'The version was saved, but your words were not. Press Correct on its row.';

/** The second post (the team's words on the build file's row) failed: the row itself is saved. */
class WordsNotSaved extends Error {}

/** A refusal of the build file: the server's words, or, when it could not read the file at all, a plain sentence. */
function manifestRefusal(e: unknown): string {
  if (isAxiosError(e) && e.response?.status === 400) {
    const m = (e.response.data as { message?: unknown } | null)?.message;
    if (typeof m !== 'string') return 'The build file could not be read as one JSON object. Nothing was saved.';
  }
  return refusalText(e);
}

export function ChangeForm({ replaces, onDone, onCancel }: { replaces: ChangeRow | null; onDone: () => void; onCancel: () => void }) {
  const correcting = replaces !== null;
  const [mode, setMode] = useState<'file' | 'typed'>(replaces && replaces.source !== 'manifest' ? 'typed' : 'file');
  // The chosen build file: its exact text (sent only on Save) and what the read-back shows. Choosing a file sends nothing.
  const [file, setFile] = useState<{ text: string; readBack: ReadBackValues } | null>(null);
  // The build file's row once saved, when the team's words that followed it were not: Save then stays off (no second row).
  const [savedWithoutWords, setSavedWithoutWords] = useState(false);
  const [readingFile, setReadingFile] = useState(false);
  const [version, setVersion] = useState(replaces?.source === 'typed' ? (replaces.appVersion ?? '') : '');
  const [build, setBuild] = useState(replaces?.source === 'typed' && replaces.versionCode != null ? String(replaces.versionCode) : '');
  const [reached, setReached] = useState(replaces?.reachedFarmersOn ?? '');
  const [part, setPart] = useState(replaces?.partAffected ?? '');
  const [hoped, setHoped] = useState(replaces?.hopedToImprove ?? '');
  const [saw, setSaw] = useState(replaces?.whatWeSaw ?? '');
  const { sending, message, setMessage, send } = useSend(onDone);
  const queryClient = useQueryClient();

  async function chooseFile(chosen: File | undefined) {
    if (!chosen) return;
    setReadingFile(true);
    setMessage(null);
    const text = await readText(chosen).catch(() => null);
    const readBack = text === null ? null : readBackOf(text);
    setReadingFile(false);
    if (text === null || readBack === null) {
      setFile(null);
      setMessage(NOT_A_BUILD_FILE);
      return;
    }
    setFile({ text, readBack });
  }

  function save() {
    if (reached !== '' && reached > indiaToday()) return setMessage('The day it reached farmers cannot be after today.');
    const ours = {
      reachedFarmersOn: reached === '' ? null : reached,
      hopedToImprove: trimOrNull(hoped),
      partAffected: part === '' ? null : part,
      whatWeSaw: correcting ? trimOrNull(saw) : null,
    };
    if (mode === 'file' && correcting) {
      // A correction of a build-file row sends only our own fields: its build fields stay exactly as the file said.
      void send(() => postTeamRecord(PILOT_WRITE_PATHS.changes, { ...ours, replacesChangeId: replaces.changeId }));
      return;
    }
    if (mode === 'file') {
      if (file === null) return setMessage('Choose the build file first, or type the version.');
      const anyOfOurs = Object.values(ours).some((v) => v !== null);
      void send(
        async () => {
          // The file's exact text first (the server reads its own keys and refuses any other) ...
          const row = await postManifest(file.text);
          if (!anyOfOurs) return;
          // ... then our own words, as a correction of the row just made (the from-manifest route takes the file only).
          try {
            await postTeamRecord(PILOT_WRITE_PATHS.changes, { ...ours, replacesChangeId: row.changeId });
          } catch {
            throw new WordsNotSaved();
          }
        },
        (e) => {
          if (!(e instanceof WordsNotSaved)) return manifestRefusal(e);
          setSavedWithoutWords(true);
          void refreshAfterSave(queryClient);
          return WORDS_NOT_SAVED;
        },
      );
      return;
    }
    const code = wholeOrNull(build);
    if (code !== null && (Number.isNaN(code) || !Number.isSafeInteger(code))) return setMessage('The build number is a whole number, 0 or more.');
    if (version.trim() === '' && code === null && ours.hopedToImprove === null && ours.whatWeSaw === null) {
      return setMessage('Type the version, or say what we hoped to improve.');
    }
    // A typed row's other build fields (if any were sent before) are kept as they were.
    const kept = replaces?.source === 'typed'
      ? {
        gitSha: replaces.gitSha, builtAtUtc: replaces.builtAtUtc, buildMode: replaces.buildMode, flags: replaces.flags,
        voiceModel: replaces.voiceModel, sortingModel: replaces.sortingModel, promptVersion: replaces.promptVersion,
      }
      : {};
    void send(() => postTeamRecord(PILOT_WRITE_PATHS.changes, {
      appVersion: trimOrNull(version), versionCode: code, ...kept, ...ours, replacesChangeId: replaces?.changeId ?? null,
    }));
  }

  const readBack: ReadBackValues | null = correcting ? (replaces.source === 'manifest' ? replaces : null) : (file?.readBack ?? null);

  return (
    <FormPanel
      testId="change"
      title="What changed in the test app, and why"
      aside={mode === 'file' ? 'From the build file' : 'No build file'}
      footer={correcting ? 'Entered by: you.' : '“What we saw” is added later, with Correct on its row.'}
      sending={sending || readingFile}
      saveDisabled={savedWithoutWords}
      message={message}
      onCancel={onCancel}
      onSubmit={save}
    >
      {mode === 'file' ? (
        <div className="flex flex-col gap-3" data-change-mode="file">
          {!correcting && (
            <Field id="ch-f" label="The build file" hint={readingFile ? 'Reading the build file…' : undefined}>
              <input
                id="ch-f" type="file" accept=".json,application/json" className={INPUT} disabled={readingFile || sending || savedWithoutWords}
                aria-describedby="ch-f-what" onChange={(e) => { void chooseFile(e.target.files?.[0]); }}
              />
              <span id="ch-f-what" className="text-caption text-text-2">Choose the file the test app build wrote</span>
            </Field>
          )}
          <ReadBack row={readBack} />
          <p className="text-caption text-text-2">
            Read exactly as the file says.{' '}
            {!correcting && !savedWithoutWords && (
              <button type="button" className={BTN_LINK} onClick={() => { setMode('typed'); setFile(null); setMessage(null); }}>No build file? Type the version</button>
            )}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3" data-change-mode="typed">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="ch-v" label="Version">
              <input id="ch-v" type="text" className={INPUT} maxLength={LIMITS.changeAppVersion} value={version} onChange={(e) => setVersion(e.target.value)} />
            </Field>
            <Field id="ch-n" label="Build number" optional>
              <input id="ch-n" type="number" className={INPUT} min={0} step={1} value={build} onChange={(e) => setBuild(e.target.value)} />
            </Field>
          </div>
          {!correcting && (
            <p className="text-caption">
              <button type="button" className={BTN_LINK} onClick={() => { setMode('file'); setMessage(null); }}>Use the build file instead</button>
            </p>
          )}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="ch-r" label="Day it reached farmers" hint="Leave empty until it does.">
          <input id="ch-r" type="date" className={INPUT} value={reached} max={indiaToday()} onChange={(e) => setReached(e.target.value)} />
        </Field>
        <Field id="ch-p" label="Part of the app">
          <select id="ch-p" className={INPUT} value={part} onChange={(e) => setPart(e.target.value)}>
            <option value="">—</option>
            {PART_WORDS.map(([w, text]) => <option key={w} value={w}>{text}</option>)}
          </select>
        </Field>
      </div>
      <Field id="ch-h" label="What we hoped to improve">
        <textarea id="ch-h" className={`${INPUT} min-h-[72px]`} maxLength={LIMITS.changeWords} value={hoped} onChange={(e) => setHoped(e.target.value)} />
      </Field>
      {correcting && (
        <Field id="ch-s" label="What we saw">
          <textarea id="ch-s" className={`${INPUT} min-h-[72px]`} maxLength={LIMITS.changeWords} value={saw} onChange={(e) => setSaw(e.target.value)} />
        </Field>
      )}
    </FormPanel>
  );
}
