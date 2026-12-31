/**
 * THE 73 ITEMS OF THE SEVEN COMPANY MIS PAGES, and why each unserved one is
 * not measured.
 *
 * Every tile, card and chart on the pages carries `data-mis-item` with one of
 * these keys, and `data-mis-fields` with the answer fields it reads. A served
 * item prints only from those fields (or the arithmetic the plan states). An
 * item the server does not count says "Not measured yet" and its `why`, in
 * plain words, and prints no number.
 *
 * kinds: 'served' = counted by the company route; 'small-addition' = needs a
 * small addition, not built yet (after CR-2c only the three district items);
 * 'outside-source' = needs a source outside the app (Google Play, the SMS
 * provider, a support tool).
 */

export type MisSectionKey = 'overview' | 'acquisition' | 'engagement' | 'retention' | 'quality' | 'farms' | 'operations';

/** A dotted path into the company answer, e.g. 'overview.voiceSharePct'. */
export type MisFieldPath = string;

export interface MisItem {
  n: number;
  key: string;
  section: MisSectionKey;
  label: string;
  kind: 'served' | 'small-addition' | 'outside-source';
  fields: readonly MisFieldPath[];
  why: string | null;
  /** The short line under a tile's label, where the item is a tile. */
  hint?: string;
  /** B24: plain line, what the number is (visible on the page; verbatim from the reviewed lines file). */
  what: string;
  /** B24: plain line, why it is on the page. Named whyHere because `why` above is the not-measured reason. */
  whyHere: string;
  /** Pilot plan T1: the number note, three plain lines. Optional; no Company MIS item carries one yet. */
  note?: MisNote;
}

/** A box's number note: what the number is, how it is counted, and how to make it better. */
export interface MisNote {
  what: string;
  how: string;
  improve: string;
}

const INSTALLS = 'Only Google Play knows how many people installed the app, and that report is not connected.';
const INSTALLS_SHORT = 'Only Google Play knows installs.';
const CHANNEL = 'The app does not send where an install came from.';
const INSTALL_DISTRICT = 'The app does not record where an install happened.';
const CRASH = 'No crash record reaches the server.';
/* CR-2c Step 3: the district items name what blocks them. */
const DISTRICT = 'Most farms have no PIN code recorded, and the public PIN-to-district list is not added.';
const FARM_DISTRICT = 'Most farms have no PIN code, taluka is not asked for, and the PIN-to-district list is missing.'; // E13(2)
const SMS = "The SMS provider's delivery reports are not connected.";
const SUPPORT = 'There is no support tool yet.';

export const MIS_ITEMS: readonly MisItem[] = [
  /* Overview, 14 */
  { n: 1, key: 'overview.activeFarms', section: 'overview', label: 'Active farms', kind: 'served', fields: ['overview.activeFarms', 'farms.farmsRegistered', 'farms.acresCovered'], why: null, what: "Farms with an entry that reached the server in the 7 days to the last day chosen.", whyHere: "Shows how many farms really use the app each week, not just how many signed up." },
  { n: 2, key: 'overview.installs', section: 'overview', label: 'Installs', kind: 'outside-source', fields: [], why: INSTALLS, hint: 'From the Play Store', what: "People who installed the app from Google Play in the chosen days.", whyHere: "Shows how many people the marketing reaches before they ever sign up." },
  { n: 3, key: 'overview.signUps', section: 'overview', label: 'Sign-ups', kind: 'served', fields: ['overview.signUps'], why: null, hint: 'Account made, phone verified', what: "Accounts made in the chosen days, among accounts with a verified phone.", whyHere: "Shows how many new people actually start using the app, day by day." },
  { n: 4, key: 'overview.dau', section: 'overview', label: 'Daily active people', kind: 'served', fields: ['overview.dau'], why: null, hint: 'People with an entry that reached the server', what: "People with at least one entry that reached the server on the last day chosen.", whyHere: "Shows for how many people the app is part of their working day." },
  { n: 5, key: 'overview.wau', section: 'overview', label: 'Weekly active people', kind: 'served', fields: ['overview.wau'], why: null, hint: 'People with an entry that reached the server', what: "People with at least one entry that reached the server in the last 7 days.", whyHere: "Shows the steady base of people using the app every week." },
  { n: 6, key: 'overview.mau', section: 'overview', label: 'Monthly active people', kind: 'served', fields: ['overview.mau'], why: null, hint: 'People with an entry that reached the server', what: "People with at least one entry that reached the server in the last 30 days.", whyHere: "Shows the widest group still using the app, the base for every habit figure." },
  { n: 7, key: 'overview.stickiness', section: 'overview', label: 'Stickiness', kind: 'served', fields: ['overview.stickinessPct'], why: null, hint: 'Daily ÷ monthly active people', what: "Daily active people as a share of monthly active people.", whyHere: "Shows whether people active in the month come back daily; higher means a real daily habit." },
  { n: 8, key: 'overview.logsRecorded', section: 'overview', label: 'Entries saved', kind: 'served', fields: ['overview.logsRecorded'], why: null, hint: 'Every saved entry', what: "Every diary entry saved on the server in the chosen days.", whyHere: "Shows the total work being recorded, the plainest sign the app is used." },
  { n: 9, key: 'overview.voiceShare', section: 'overview', label: 'Saved by voice', kind: 'served', fields: ['overview.voiceSharePct', 'overview.voiceLogs'], why: null, hint: 'Only entries that came from a voice recording the app understood and checked.', what: "Share of saved entries that came from a voice recording the app understood and checked.", whyHere: "Shows whether speaking, the app's main promise, is really how farmers record their work." },
  { n: 10, key: 'overview.understanding', section: 'overview', label: 'मला किती समजलं', kind: 'served', fields: ['overview.understandingMedian', 'overview.understandingScoredDays'], why: null, hint: 'Median understanding score', what: "The middle score out of 10 across scored farm-days, including days scored 0 the phone hides.", whyHere: "Shows whether farmers' words are understood well enough to trust the record." },
  { n: 11, key: 'overview.crashFree', section: 'overview', label: 'Crash-free sessions', kind: 'outside-source', fields: [], why: CRASH, hint: 'Sessions without a crash', what: "Share of app openings that ended without the app crashing.", whyHere: "Shows whether the app is stable enough on farmers' phones to rely on." },
  { n: 12, key: 'overview.installsAndSignUps', section: 'overview', label: 'Installs and sign-ups', kind: 'outside-source', fields: ['overview.signUpsByDay'], why: INSTALLS_SHORT, what: "Installs and sign-ups for each day, drawn as two lines.", whyHere: "Shows how many installers go on to verify their phone, and on which days." },
  { n: 13, key: 'overview.logsByWeek', section: 'overview', label: 'Entries saved, voice and typed', kind: 'served', fields: ['overview.logsByWeek'], why: null, what: "Entries saved each week, split into voice entries and typed entries.", whyHere: "Shows whether voice use is growing or shrinking week by week." },
  { n: 14, key: 'overview.headline', section: 'overview', label: 'Headline', kind: 'served', fields: ['overview.activeFarms', 'overview.voiceSharePct', 'overview.logsRecorded'], why: null, what: "One sentence joining active farms, voice share and entries saved.", whyHere: "Gives the state of the company in one line before reading any tile." },

  /* Acquisition, 11 */
  { n: 15, key: 'acquisition.installed', section: 'acquisition', label: 'Installed the app', kind: 'outside-source', fields: [], why: INSTALLS, what: "People who installed the app, the first step before signing up.", whyHere: "Starting point for seeing how many installers become real users." },
  { n: 16, key: 'acquisition.verified', section: 'acquisition', label: 'Signed up, phone verified', kind: 'served', fields: ['acquisition.verified'], why: null, what: "Accounts made in the chosen days, among accounts with a verified phone.", whyHere: "Second step: shows how many people who arrive actually sign up." },
  { n: 17, key: 'acquisition.hasFarm', section: 'acquisition', label: 'Set up or joined a farm', kind: 'served', fields: ['acquisition.hasFarm'], why: null, what: "Of those sign-ups, people who created a farm or joined someone's farm.", whyHere: "Shows whether new people get past setup, where many apps lose people." },
  { n: 18, key: 'acquisition.firstLog', section: 'acquisition', label: 'First entry reached the server', kind: 'served', fields: ['acquisition.firstLog'], why: null, what: "Of those sign-ups, people with at least one entry that reached the server.", whyHere: "Shows whether new people do the one thing the app is for." },
  { n: 19, key: 'acquisition.habit', section: 'acquisition', label: 'Entries on 3 of their first 7 days', kind: 'served', fields: ['acquisition.habit', 'acquisition.habitEligible'], why: null, what: "Sign-ups old enough to judge who had entries reach the server on 3 of their first 7 days.", whyHere: "Shows whether new people form a habit early, the best sign they will stay." },
  { n: 20, key: 'acquisition.installsPerDay', section: 'acquisition', label: 'Installs per day', kind: 'outside-source', fields: [], why: INSTALLS_SHORT, what: "Installs from Google Play counted for each day.", whyHere: "Shows which days campaigns or demos brought people in." },
  { n: 21, key: 'acquisition.installsByChannel', section: 'acquisition', label: 'Installs by channel', kind: 'outside-source', fields: [], why: CHANNEL, what: "Installs split by where they came from, such as Google Play search, WhatsApp, producer organisation or demo.", whyHere: "Shows which way of reaching farmers brings the most people, so effort goes there." },
  { n: 22, key: 'acquisition.channelVerify', section: 'acquisition', label: 'Phone verified, by channel', kind: 'outside-source', fields: [], why: CHANNEL, what: "For each source of installs, the share who verified their phone.", whyHere: "Shows which source brings people who actually sign up, not just install." },
  { n: 23, key: 'acquisition.channelHabit', section: 'acquisition', label: 'Habit, by channel', kind: 'outside-source', fields: [], why: CHANNEL, what: "For each install source, the share with entries reaching the server on 3 of their first 7 days.", whyHere: "Shows which source brings farmers who keep using the app." },
  { n: 24, key: 'acquisition.installsByDistrict', section: 'acquisition', label: 'Installs by district', kind: 'outside-source', fields: [], why: INSTALL_DISTRICT, what: "Installs counted by the district where the phone was.", whyHere: "Shows where the app is spreading and where field effort is needed." },
  { n: 25, key: 'acquisition.headline', section: 'acquisition', label: 'Headline', kind: 'outside-source', fields: ['acquisition.verified', 'acquisition.habit', 'acquisition.habitEligible'], why: 'Installs and channels are not measured yet.', what: "One sentence joining sign-ups, the early habit share, installs and channels.", whyHere: "Gives the state of new-farmer growth in one line." },

  /* Engagement, 7 */
  { n: 26, key: 'engagement.logsByType', section: 'engagement', label: 'Entries by type', kind: 'served', fields: ['engagement.logsByKind'], why: null, what: "Saved entries by kind, as the app's own work-word list reads them; one entry can count twice.", whyHere: "Shows what farmers use the app for, and which kinds of work go unrecorded." },
  { n: 27, key: 'engagement.logsPerFarm', section: 'engagement', label: 'Entries per active farm, per week', kind: 'served', fields: ['engagement.logsPerActiveFarmPerWeek'], why: null, what: "Entries saved in the last 7 days divided by farms active in those 7 days.", whyHere: "Shows how deeply an active farm uses the app, not just whether it does." },
  { n: 28, key: 'engagement.whenLogged', section: 'engagement', label: 'When farmers log', kind: 'served', fields: ['engagement.whenLogged', 'engagement.whenLoggedClock'], why: null, what: "Entries by hour of day and day of week, India time, when they reached the server.", whyHere: "Shows when farmers work with the app, to time reminders, support and updates." },
  { n: 29, key: 'engagement.featureUse', section: 'engagement', label: 'Feature use', kind: 'served', fields: ['engagement.featureUse'], why: null, what: "Of people who did anything counted here this period, the share using each part; Compare is not recorded.", whyHere: "Shows which features earn their place and which nobody uses." },
  { n: 30, key: 'engagement.roleMix', section: 'engagement', label: 'Monthly active people by role', kind: 'served', fields: ['engagement.roleMixOfMau'], why: null, what: "People who saved an entry in the last 30 days, split by their role on the farm.", whyHere: "Shows whether only owners use the app, or their workers and supervisors too." },
  { n: 31, key: 'engagement.featureByRole', section: 'engagement', label: 'Feature use by role', kind: 'served', fields: ['engagement.featureUseByRole'], why: null, what: "People who used each part of the app, split by their role on the farm.", whyHere: "Shows which features matter to owners and which to workers or supervisors." },
  { n: 32, key: 'engagement.headline', section: 'engagement', label: 'Headline', kind: 'served', fields: ['engagement.logsPerActiveFarmPerWeek', 'engagement.whenLogged'], why: null, what: "One sentence joining entries per active farm and the busiest hour.", whyHere: "Gives in one line how deeply farms use the app." },

  /* Retention, 10 */
  { n: 33, key: 'retention.d1', section: 'retention', label: 'Came back next day', kind: 'served', fields: ['retention.d1Pct'], why: null, hint: 'Day-1 return, new sign-ups', what: "Share of new sign-ups with an entry reaching the server on the day after they signed up.", whyHere: "Shows whether the first day convinced people to return." },
  { n: 34, key: 'retention.d30', section: 'retention', label: 'Active on day 30', kind: 'served', fields: ['retention.d30Pct'], why: null, hint: 'Day-30 return, new sign-ups', what: "Share of sign-ups with an entry reaching the server on the thirtieth day after signing up.", whyHere: "Shows whether the app becomes a lasting habit, not a one-time try." },
  { n: 35, key: 'retention.quiet', section: 'retention', label: 'Silent 7–29 days', kind: 'served', fields: ['retention.quietFarms7To29'], why: null, hint: 'Farms that can still be won back', what: "Farms whose last entry was 7 to 29 days ago.", whyHere: "These farms can still be won back with a call; it sizes today's call list." },
  { n: 36, key: 'retention.silent30', section: 'retention', label: 'Silent 30+ days', kind: 'served', fields: ['retention.silentFarms30Plus'], why: null, hint: 'Farms that have stopped', what: "Farms whose last entry was 30 or more days ago.", whyHere: "Shows how many farms have stopped; a rising number means the app is losing farmers." },
  { n: 37, key: 'retention.cohorts', section: 'retention', label: 'Return by sign-up week', kind: 'served', fields: ['retention.cohortByWeek'], why: null, what: "For each week's sign-ups, the share with an entry reaching the server on day 1, 7, 14, 30.", whyHere: "Shows whether newer groups of farmers stay longer than older ones after each change." },
  { n: 38, key: 'retention.curve', section: 'retention', label: 'Return curve', kind: 'served', fields: ['retention.curve', 'retention.previousCurve'], why: null, what: "Share of sign-ups with an entry reaching the server each day after signing up, up to day 30.", whyHere: "Shows on which day people drop off, and whether that is getting better." },
  { n: 39, key: 'retention.bands', section: 'retention', label: 'Where every registered farm stands', kind: 'served', fields: ['retention.activeFarms0To6', 'retention.quietFarms7To13', 'retention.quietFarms14To29', 'retention.silentFarms30Plus', 'retention.neverLoggedFarms'], why: null, what: "Every registered farm placed by days since its last entry, including farms that never saved one.", whyHere: "Shows the whole farm base at a glance: active, going quiet, stopped, never started." },
  { n: 40, key: 'retention.quietByDistrict', section: 'retention', label: 'Where farms are going quiet', kind: 'small-addition', fields: [], why: DISTRICT, what: "Farms silent 7 to 29 days, counted by district.", whyHere: "Shows which areas need a field visit or a local partner's help." },
  { n: 41, key: 'retention.winBack', section: 'retention', label: 'Farms that can still be won back', kind: 'served', fields: ['retention.winBackByDay', 'retention.quietFarms7To29'], why: null, what: "Farms silent 7 to 29 days, counted for each day of the range.", whyHere: "Shows whether the call list is growing or shrinking over time." },
  { n: 42, key: 'retention.headline', section: 'retention', label: 'Headline', kind: 'served', fields: ['retention.d1Pct', 'retention.d30Pct', 'retention.quietFarms7To29'], why: null, what: "One sentence joining next-day return, day-30 return and farms going quiet.", whyHere: "Gives in one line whether farmers stay." },

  /* Quality, 11 */
  { n: 43, key: 'quality.voiceSaved', section: 'quality', label: 'Voice recordings saved', kind: 'served', fields: ['quality.voiceRecordingsSavedPct', 'quality.voiceRecordings'], why: null, hint: 'Recordings that became a saved entry', what: "Share of voice recordings that became a saved entry.", whyHere: "Shows whether speaking actually ends in a saved record or gets lost." },
  { n: 44, key: 'quality.transcriptionAvg', section: 'quality', label: 'Speech service time', kind: 'served', fields: ['quality.transcriptionAvgMs'], why: null, hint: 'Average', what: "Average time the speech service took to turn a recording into words.", whyHere: "Shows whether farmers are kept waiting after they speak." },
  { n: 45, key: 'quality.transcriptionP95', section: 'quality', label: 'Slowest 5%', kind: 'served', fields: ['quality.transcriptionP95Ms'], why: null, hint: '95th percentile', what: "The longest wait for 95 of every 100 recordings; only the slowest 5 waited longer.", whyHere: "Shows the worst waits farmers commonly face, which an average hides." },
  { n: 46, key: 'quality.corrected', section: 'quality', label: 'Entries corrected', kind: 'served', fields: ['quality.logsCorrectedPct', 'quality.logsCorrected'], why: null, hint: 'Changed by the farmer after saving', what: "Share of saved entries changed by the farmer after saving.", whyHere: "Shows how often the first saved record was wrong and needed fixing." },
  { n: 47, key: 'quality.syncFailTile', section: 'quality', label: 'Sync failures', kind: 'served', fields: ['quality.syncRefusedPct', 'quality.syncRefusedChanges', 'quality.syncAcceptedChanges'], why: null, hint: 'Changes from phones the server refused', what: "Of changes sent from phones, the share the server refused; a change refused again counts each time.", whyHere: "Shows whether farmers' entries reach the server reliably or get stuck on the phone." },
  { n: 48, key: 'quality.crashFree', section: 'quality', label: 'Crash-free sessions', kind: 'outside-source', fields: [], why: CRASH, hint: 'Sessions without a crash', what: "Share of app openings that ended without a crash.", whyHere: "Shows app stability, a top reason people give up on an app." },
  { n: 49, key: 'quality.scoreSpread', section: 'quality', label: 'मला किती समजलं, score spread', kind: 'served', fields: ['quality.understandingSpread'], why: null, what: "How farm days spread across understanding scores from 0 to 10.", whyHere: "Shows whether poor understanding is rare or common, beyond the middle score." },
  { n: 50, key: 'quality.syncFailChart', section: 'quality', label: 'Sync failures', kind: 'served', fields: ['quality.syncRefusedChanges', 'quality.syncAcceptedChanges'], why: null, what: "Changes from phones the server refused or accepted, day by day.", whyHere: "Shows when upload problems started, to link them to a release or outage." },
  { n: 51, key: 'quality.crashByVersion', section: 'quality', label: 'Crashes by app version', kind: 'outside-source', fields: [], why: CRASH, what: "Crashes counted for each version of the app.", whyHere: "Shows whether a new release made the app less stable." },
  { n: 52, key: 'quality.versionAdoption', section: 'quality', label: 'App version adoption', kind: 'served', fields: ['quality.appVersions', 'quality.appVersionsSeenSince'], why: null, what: "People seen in this period, each counted once on the version they used last; Android app apart.", whyHere: "Shows how many farmers still run an old version that lacks fixes." },
  { n: 53, key: 'quality.headline', section: 'quality', label: 'Headline', kind: 'served', fields: ['quality.voiceRecordingsSavedPct', 'quality.logsCorrectedPct'], why: null, what: "One sentence joining voice recordings saved and entries corrected.", whyHere: "Gives in one line whether voice recording works for farmers." },

  /* Farms & geography, 9 */
  { n: 54, key: 'farms.activeFarms', section: 'farms', label: 'Active farms', kind: 'served', fields: ['farms.activeFarms'], why: null, hint: 'Entry reached the server in the last 7 days', what: "Farms with an entry that reached the server in the last 7 days.", whyHere: "Shows the real size of the business: the farms that use it weekly." },
  { n: 55, key: 'farms.registered', section: 'farms', label: 'Farms registered', kind: 'served', fields: ['farms.farmsRegistered'], why: null, hint: 'All farms set up by the last day', what: "All farms set up in the app by the last day chosen.", whyHere: "Shows total reach; next to active farms it shows how many went unused." },
  { n: 56, key: 'farms.acres', section: 'farms', label: 'Acres covered', kind: 'served', fields: ['farms.acresCovered'], why: null, hint: 'Land under active farms', what: "Acres of plots on farms with an entry that reached the server in the last 7 days.", whyHere: "Shows how much farmland the app really covers, a figure partners and funders ask for." },
  { n: 57, key: 'farms.inFpo', section: 'farms', label: 'Farms in a producer organisation', kind: 'served', fields: ['farms.activeFarmsInFpoPct', 'farms.farmsInFpo'], why: null, hint: 'Of active farms', what: "Share of active farms that belong to a farmer producer organisation.", whyHere: "Shows how much growth comes through producer organisations rather than one farmer at a time." },
  { n: 58, key: 'farms.byDistrict', section: 'farms', label: 'Active farms by district', kind: 'small-addition', fields: [], why: FARM_DISTRICT, what: "Active farms counted by district and taluka.", whyHere: "Shows where the app is used, to plan field teams and partners." },
  { n: 59, key: 'farms.crops', section: 'farms', label: 'Crops on active farms', kind: 'served', fields: ['farms.cropsOnActiveFarms'], why: null, what: "Crops on active farms by the name entered, with farms and plot acres; a plot can count twice.", whyHere: "Shows which crops the app serves, to shape schedules and partnerships." },
  { n: 60, key: 'farms.perFpo', section: 'farms', label: 'Farms per producer organisation', kind: 'served', fields: ['farms.farmsPerFpo'], why: null, what: "Farms counted under each farmer producer organisation.", whyHere: "Shows which organisations bring the most farms and which need support." },
  { n: 61, key: 'farms.acresChart', section: 'farms', label: 'Acres covered', kind: 'served', fields: ['farms.acresByWeek'], why: null, what: "Acres under active farms, measured each week across the range.", whyHere: "Shows whether the land covered is growing or shrinking." },
  { n: 62, key: 'farms.headline', section: 'farms', label: 'Headline', kind: 'small-addition', fields: ['farms.activeFarms', 'farms.acresCovered'], why: DISTRICT, what: "One sentence joining active farms, acres covered and the top district.", whyHere: "Gives the farm footprint in one line." },

  /* Operations, 11 */
  { n: 63, key: 'operations.otpDelivered', section: 'operations', label: 'OTP delivered', kind: 'outside-source', fields: [], why: SMS, hint: 'SMS codes that arrived', what: "Share of sign-in SMS codes that actually reached the phone.", whyHere: "Shows whether farmers can sign in at all; a code that never arrives loses a farmer." },
  { n: 64, key: 'operations.otpTime', section: 'operations', label: 'OTP arrival time', kind: 'outside-source', fields: [], why: SMS, hint: 'Average seconds to arrive', what: "Average seconds for a sign-in SMS code to reach the phone.", whyHere: "Shows whether farmers wait too long at sign-in and give up." },
  { n: 65, key: 'operations.otpChart', section: 'operations', label: 'OTP texts delivered', kind: 'outside-source', fields: [], why: SMS, what: "Sign-in SMS codes sent and delivered, day by day.", whyHere: "Shows when SMS delivery broke, to raise it with the SMS provider." },
  { n: 66, key: 'operations.otpFailReasons', section: 'operations', label: 'Why OTP texts failed', kind: 'outside-source', fields: [], why: SMS, what: "Sign-in SMS codes that failed, grouped by the reason the SMS provider gave.", whyHere: "Shows what to fix with the SMS provider, such as blocked numbers or network faults." },
  { n: 67, key: 'operations.ticketsOpened', section: 'operations', label: 'Tickets opened', kind: 'outside-source', fields: [], why: SUPPORT, hint: 'New support requests', what: "New help requests from farmers in the chosen days.", whyHere: "Shows how much trouble farmers run into." },
  { n: 68, key: 'operations.ticketsClosed', section: 'operations', label: 'Tickets closed', kind: 'outside-source', fields: [], why: SUPPORT, hint: 'Resolved in the range', what: "Help requests solved in the chosen days.", whyHere: "Shows whether the support team keeps up with requests." },
  { n: 69, key: 'operations.ticketsOpen', section: 'operations', label: 'Open tickets', kind: 'outside-source', fields: [], why: SUPPORT, hint: 'Waiting on the last day', what: "Help requests still waiting on the last day chosen.", whyHere: "Shows the backlog of farmers waiting for help." },
  { n: 70, key: 'operations.timeToClose', section: 'operations', label: 'Time to close', kind: 'outside-source', fields: [], why: SUPPORT, hint: 'Average hours per ticket', what: "Average hours from a help request to its solution.", whyHere: "Shows how long a stuck farmer waits for help." },
  { n: 71, key: 'operations.ticketsChart', section: 'operations', label: 'Support tickets opened and closed', kind: 'outside-source', fields: [], why: SUPPORT, what: "Help requests opened and closed, day by day.", whyHere: "Shows whether support is falling behind, and when." },
  { n: 72, key: 'operations.topIssues', section: 'operations', label: 'Top issues farmers raised', kind: 'outside-source', fields: [], why: SUPPORT, what: "The most common problems farmers raised in help requests.", whyHere: "Shows what to fix first in the app or in training." },
  { n: 73, key: 'operations.headline', section: 'operations', label: 'Headline', kind: 'outside-source', fields: [], why: "Nothing on this page is measured yet: the SMS provider's delivery reports are not connected and there is no support tool yet.", what: "One sentence on sign-in SMS delivery and farmer help requests.", whyHere: "Gives in one line whether farmers can sign in and get help." },
];

/**
 * Pilot measurement plan v2 (2026-12-11), §5 and Task T2: the pilot-farms box's note, verbatim from the plan (v2
 * replaced the v1 wording T1 first carried). One object, read by both PILOT_FARMS_ITEM and PILOT_ITEMS.
 */
const PILOT_FARMS_NOTE: MisNote = {
  what: 'Farms whose owner joined with one of our pilot codes.',
  how: 'Farms with a code holder as owner, each counted once; team, test and demo farms left out.',
  improve: 'Give codes to farmers who will really use the app, and help each one finish joining.',
};

/**
 * Pilot measurement plan 2026-12-10, Task T1: the pilot-farms box of the Pilot
 * Overview (built in T9). Not one of the 73 Company MIS items. The server
 * counts it (pilot cohort) but no page shows it yet, and it shows no count at
 * all until test, staff and demo accounts are listed (`no_test_accounts_listed`).
 */
export const PILOT_FARMS_ITEM: { key: 'pilot.farms'; label: string; why: string; note: MisNote } = {
  key: 'pilot.farms',
  label: 'Pilot farms',
  why: 'The Pilot Overview shows no count here until test, staff and demo accounts are listed.',
  note: PILOT_FARMS_NOTE,
};

/**
 * Where a pilot box sits (plan v2 §4, frozen 11 Dec): the main number, the Today list, the three alert rows (trust broken: act
 * now; farmer stuck: today; friction: this week), the four questions of the 12 tiles, the Team records feature table (P1-5) and
 * the farm research page's "People on this farm" section.
 */
export type PilotGroup =
  | 'main'
  | 'today'
  | 'trustBroken'
  | 'farmerStuck'
  | 'friction'
  | 'joining'
  | 'comingBack'
  | 'working'
  | 'cost'
  | 'featureTable'
  | 'farmPage';

/** The heading a group of pilot boxes stands under on screen (plan v2 §4 and the picture's alert rows). */
export const PILOT_GROUP_TITLES: Readonly<Record<PilotGroup, string>> = {
  main: 'The main number',
  today: 'Today',
  trustBroken: 'Trust broken',
  farmerStuck: 'Farmer stuck',
  friction: 'Friction',
  joining: 'Are farmers joining?',
  comingBack: 'Do they come back on their own?',
  working: 'Is the app working for them?',
  cost: 'What does it cost us?',
  featureTable: 'What farmers use',
  farmPage: 'The farm research page',
};

/** One box of the Pilot Overview, the farm research page or the Team records feature table. */
export interface PilotItem {
  /** The register key (plan v2 §5); the server and the farm research page use the same keys. */
  key: string;
  group: PilotGroup;
  /** The name on screen, verbatim from §5. At most 5 words, except the main number. */
  name: string;
  /** The three lines "About this number" opens, verbatim from §5. Required for every pilot box (T2). */
  note: MisNote;
  /**
   * Why the box shows no number at all, in the plan's own words; null when the server counts it (a count the server
   * cannot make on the day answers its own reason, never a zero).
   */
  notMeasured: string | null;
  /** 'tests': the box is proven by the cross-farm tests and says so instead of a number (plan v2 §5, T12). */
  shows?: 'tests';
}

const NEXT_STEP = 'Comes in the next step.';

/**
 * Pilot measurement plan v2 (frozen 11 Dec 2026 with the founder's final corrections), Task T2: every pilot box, in plan §4
 * order (the main number, the Today list, the 3 alert rows, the 12 tiles under 4 questions), then the 4 boxes of the Team
 * records feature table and the farm research page's one addition. Names and notes are the plan's §5 verbatim, generated from
 * `__tests__/fixtures/pilot-number-notes.json` (a byte copy of §5), which `__tests__/pilot.numberNotes.test.ts` pins. Not
 * part of the 73 Company MIS items.
 */
export const PILOT_ITEMS: readonly PilotItem[] = [
  {
    key: 'pilot.main', group: 'main', name: 'Days we know farmers did it on their own',
    notMeasured: null,
    note: {
      what: 'Last week, per pilot farm: days a farm confirmed real work that our team saw, or the farmer told us, was done with no help from us. Beside it, an estimate that adds days where no help was recorded.',
      how: 'Days (by the day the phone made the entry) with at least one such record, added up over all pilot farms and divided by them, inactive farms included; a visit or call that day does not take a day out, only help with that entry does.',
      improve: 'Check a few farms each week by watching or asking, never by calling every day; make recording easy enough that no help is needed.',
    },
  },
  {
    key: 'today.actions', group: 'today', name: 'Today',
    notMeasured: null,
    note: {
      what: 'What the team must do today: urgent problems, farmers to call, farms ready for a visit, follow-ups and research checks due, each with an owner.',
      how: 'Items come from the alert rules, research follow-ups, farms with 8 to 10 days of real use and no visit yet, and checks that are due; an item stays until its owner marks it done or dropped, with what happened.',
      improve: 'Give every item an owner the same morning, and close it with what happened.',
    },
  },
  {
    key: 'alert.refusedWaiting', group: 'trustBroken', name: 'Saved work refused, still waiting',
    /* T8 (63b106c0f) counts it per farm, so the server answers it: a count, or its own reason (events not recorded, or the
       refused uploads not readable), never this register's old "not which farm's" sentence. */
    notMeasured: null,
    note: {
      what: 'Work saved on a phone that our system refused and that is still not in.',
      how: 'Farms with a refused entry not accepted later, older than 24 hours.',
      improve: 'Call the farmer today; fix that refusal reason in the next update.',
    },
  },
  {
    key: 'alert.doubleMoney', group: 'trustBroken', name: 'Possible double money entry',
    notMeasured: null,
    note: {
      what: 'Two money entries that look like the same payment.',
      how: "Farms with entries the app's own repeat rule matches (same plot, kind and amount within 2 hours), not marked as a repeat.",
      improve: 'Ask the farmer and correct it; make the "same purchase?" question clearer.',
    },
  },
  {
    key: 'alert.lostOnPhone', group: 'trustBroken', name: 'Record lost on a phone',
    notMeasured: 'our system cannot see a record that never left the phone.',
    note: {
      what: 'Work saved on a phone that vanished before it reached us.',
      how: 'Not counted yet: our system cannot see a record that never left the phone.',
      improve: 'Build the phone check that reports records stuck on the phone.',
    },
  },
  {
    key: 'alert.otherFarmSeen', group: 'trustBroken', name: "Another farm's records seen", shows: 'tests',
    notMeasured: 'the cross-farm tests must pass on every build; no alarm is not proof.',
    note: {
      what: 'Someone shown records of a farm they do not belong to.',
      how: 'Not an alarm: the cross-farm tests must pass on every build; no alarm is not proof.',
      improve: 'Add a cross-farm test for every new page that reads farm records.',
    },
  },
  {
    key: 'alert.eventsNotRecorded', group: 'trustBroken', name: 'Events are not being recorded',
    notMeasured: null,
    note: {
      what: "The app's activity events are being thrown away, so every number that comes from them stays blank until this is fixed.",
      how: 'Shown when the event store has no monthly section for the current month; checked each time the page is read.',
      improve: "Create this month's and next month's sections with the owner account, then let the monthly job create them itself.",
    },
  },
  {
    key: 'alert.signInFailed', group: 'farmerStuck', name: 'Sign-in code failed',
    notMeasured: null,
    note: {
      what: 'A pilot farmer whose sign-in code did not work.',
      how: "Pilot owners' phones with a code that ran out or locked after wrong tries, and no sign-in after it.",
      improve: 'Call and help them in; check whether the SMS arrived late.',
    },
  },
  {
    key: 'alert.failedTwice', group: 'farmerStuck', name: 'Failed twice in a day',
    notMeasured: null,
    note: {
      what: 'A farm that hit the same kind of failure twice within 24 hours.',
      how: 'Farms with 2 failed voice recordings, or 2 refused uploads, within 24 hours.',
      improve: 'Call before they give up; fix the failure that repeats most often.',
    },
  },
  {
    key: 'alert.noFirstRecord', group: 'farmerStuck', name: 'No first record yet',
    notMeasured: null,
    note: {
      what: 'A new farm with no saved real work 2 days after joining.',
      how: 'Farms past day 2 with no saved real work since joining.',
      improve: 'Call and help them record one real job on their own plot.',
    },
  },
  {
    key: 'alert.crash', group: 'farmerStuck', name: 'App crashed',
    notMeasured: null,
    note: {
      what: 'The app stopped with an error while a farmer used it.',
      how: "Crash reports the app sent to our server in the last 24 hours (screen errors and unhandled errors); the farm is shown when the report carries one; a crash of the phone's own web view is not seen.",
      improve: 'Read each report the same day and fix the screen that failed.',
    },
  },
  {
    key: 'alert.startedNotSaved', group: 'friction', name: 'Started but did not save',
    notMeasured: null,
    note: {
      what: 'Farmers who began an entry and left before saving it.',
      how: 'Farms with 2 or more voice recordings or typed forms this week that ended without a saved record.',
      improve: 'See where they stopped and shorten that step.',
    },
  },
  {
    key: 'alert.slowVoice', group: 'friction', name: 'Slow voice, over 30 seconds',
    notMeasured: null,
    note: {
      what: 'Recordings that took more than 30 seconds to be understood.',
      how: 'Farms with 2 or more recordings this week taking over 30 seconds from sending to result.',
      improve: 'Find whether the network or the voice service is slow, and fix the slower one.',
    },
  },
  {
    key: 'alert.quiet3', group: 'friction', name: 'Quiet 3 days after work',
    notMeasured: null,
    note: {
      what: 'A farm that recorded work, then nothing for 3 days.',
      how: 'Farms with saved work in the 14 days before and none in the last 3 days.',
      improve: 'Call and ask why; a farm with no work to do is fine.',
    },
  },
  {
    key: 'alert.neededHelp', group: 'friction', name: 'Needed step-by-step help',
    notMeasured: null,
    note: {
      what: 'Farms our team had to guide step by step this week.',
      how: 'Farms with a research event this week answered "step-by-step help" or "our team entered it".',
      improve: "Fix the screen they needed help with: it is a design problem, not the farmer's.",
    },
  },
  { key: 'pilot.farms', group: 'joining', name: PILOT_FARMS_ITEM.label, notMeasured: null, note: PILOT_FARMS_NOTE },
  {
    key: 'pilot.firstConfirmed', group: 'joining', name: 'First confirmed work',
    notMeasured: null,
    note: {
      what: 'New farms that confirmed real work within 2 days of joining.',
      how: 'Farms with confirmed real work by day 2, divided by pilot farms at least 2 days old.',
      improve: 'On day 1, help each farmer record one real job on their own plot, not the sample.',
    },
  },
  {
    key: 'pilot.onTheirOwn', group: 'comingBack', name: 'Used it on their own',
    notMeasured: null,
    note: {
      what: 'Farms with at least one day last week we know they used the app on their own; beside it, farms where it only seems so.',
      how: 'Farms with one or more "we know" days last week, divided by all pilot farms; the second count adds farms with no help recorded; a small tip or our reminder is farmer-led, not on their own.',
      improve: 'Call less, watch who keeps recording, and ask the others what stopped them.',
    },
  },
  {
    key: 'pilot.realWorkDays', group: 'comingBack', name: 'Days with real work',
    notMeasured: null,
    note: {
      what: 'Last week, per farm: the days they actually used the app, and the work-days their records cover; a week entered on Sunday is 1 day used and 6 work-days.',
      how: 'Days used = days the phone made a real entry, at each level (tried, saved, confirmed); work-days = days the saved records are about; each 7 at most, divided by all pilot farms.',
      improve: 'Find the step where tried work is lost before it is confirmed; when work-days run far ahead of days used, ask what stops them recording on the day.',
    },
  },
  {
    key: 'pilot.cameBack', group: 'comingBack', name: 'Came back in weeks 2–3',
    notMeasured: null,
    note: {
      what: 'Farms still confirming real work in their second and third week.',
      how: 'Farms with confirmed work in days 8–14 (or 15–21), divided by farms at least 14 (or 21) days in.',
      improve: 'Learn why farms stop in week 1 and fix that first.',
    },
  },
  {
    key: 'pilot.lookedBack', group: 'comingBack', name: 'Benefiting from their records',
    notMeasured: null,
    note: {
      what: 'Farms that get value from their own records: they open past information, use it for a real decision, or no longer need a notebook, memory or calls.',
      how: "Opening a past day's record is counted from the app; a real decision and a replaced notebook come from the team's research events, and an unknown answer never counts as no. Shows how many farms were assessed.",
      improve: 'Make past labour, sprays and money easy to find, and ask farmers which decision their records helped with.',
    },
  },
  {
    key: 'pilot.workFound', group: 'working', name: 'Work found in the app',
    notMeasured: null,
    note: {
      what: 'Of the farm jobs our team saw or the farmer told us about, how many are in the app.',
      how: 'Per farm and work day one research event counts (seen beats told; the latest if equal), so no job is counted twice; jobs found divided by jobs noted, last 14 days, seen and told shown apart; shows farms assessed.',
      improve: 'Ask about the missing jobs and make those kinds of work quicker to record.',
    },
  },
  {
    key: 'pilot.voiceChecked', group: 'working', name: 'Voice got details right',
    notMeasured: null,
    note: {
      what: 'How often voice understanding got plot, workers, amounts and money right, checked by a person.',
      how: 'Checked recordings with every key detail right, divided by all checked recordings; team test recordings only for now; shows how many were checked.',
      improve: 'Sort each miss into "heard wrong" or "understood wrong" and fix the bigger pile first.',
    },
  },
  {
    key: 'pilot.voiceToRecord', group: 'working', name: 'Voice turned into records',
    notMeasured: null,
    note: {
      what: 'Voice recordings that ended as a confirmed record, and where the rest stopped.',
      how: 'Recordings more than 24 hours old that became a confirmed record, divided by all such recordings in the last 7 days.',
      improve: 'Fix the step where most recordings stop: failed, not saved, or not confirmed.',
    },
  },
  {
    key: 'pilot.needHelp', group: 'working', name: 'Farms needing help',
    notMeasured: null,
    note: {
      what: 'Farms with a "trust broken" or "farmer stuck" alert open today.',
      how: 'Farms with at least one open alert in those two rows, divided by all pilot farms.',
      improve: 'Give each farm an owner in Today, clear it the same day, then fix the cause so it does not return.',
    },
  },
  {
    key: 'pilot.paying', group: 'cost', name: 'Farms paying us',
    notMeasured: 'no payments in the pilot.',
    note: {
      what: 'Farms that pay for the app and keep paying.',
      how: 'Not counted: there are no payments in the pilot.',
      improve: 'Not for the pilot: there is nothing to charge or count until payments begin.',
    },
  },
  {
    key: 'pilot.costPerFarm', group: 'cost', name: 'Cost per pilot farm',
    notMeasured: null,
    note: {
      what: 'What serving the pilot costs us this month, for each pilot farm; beside it, per active farm and per active acre.',
      how: "Technology, team time and visit costs entered for the month, divided by pilot farms; active farms used the app on at least one day this month, active acres are their plots' area; one-off research kept apart.",
      improve: 'Cut repeat calls and visits by fixing what farmers get stuck on.',
    },
  },
  {
    key: 'matrix.found', group: 'featureTable', name: 'Found it',
    notMeasured: NEXT_STEP,
    note: {
      what: 'Farms that found this part of the app without being shown.',
      how: 'Farms with a research event saying they found it themselves, divided by farms assessed for this part; unknown left out.',
      improve: 'Put it where farmers already look.',
    },
  },
  {
    key: 'matrix.used', group: 'featureTable', name: 'Used it',
    notMeasured: NEXT_STEP,
    note: {
      what: 'Farms that used this part at least once.',
      how: 'Farms with a saved use of this part, divided by farms this part fits.',
      improve: 'Offer it at the moment the farmer needs it.',
    },
  },
  {
    key: 'matrix.usedAgain', group: 'featureTable', name: 'Used it again',
    notMeasured: NEXT_STEP,
    note: {
      what: 'Farms that came back to this part on another day.',
      how: 'Farms with uses on 2 or more days, divided by farms that used it once.',
      improve: 'Ask one-time users why they stopped, and fix that.',
    },
  },
  {
    key: 'matrix.helped', group: 'featureTable', name: 'It helped',
    notMeasured: NEXT_STEP,
    note: {
      what: 'Farms where our team saw this part save time, money or a mistake.',
      how: 'Farms with a research event "it helped: yes" for this part, divided by farms that used it and were assessed.',
      improve: 'Ask what it helped with, and make more of that.',
    },
  },
  {
    key: 'farm.collaboration', group: 'farmPage', name: 'People on this farm',
    notMeasured: null,
    note: {
      what: 'Who uses the app on this farm: the owner, people who take part, people invited, and whose records the owner approved.',
      how: "From the farm's members, invitations, records and confirmations; family or mukadam recording for the owner is normal and counts as the farm's own use; only a research event can say the owner could not do it.",
      improve: "Help owners invite the people who really do the work, and help them confirm or dispute others' records.",
    },
  },
];

/** Parts of approved items that the route still does not serve (shown in words, never drawn). */
export const MIS_SLOTS: readonly { key: string; parent: string; why: string }[] = [
  {
    key: 'farms.perFpo.notInFpo',
    parent: 'farms.perFpo',
    why: 'Farms in no producer organisation are not listed: a farm can belong to two, so they cannot be worked out by subtracting.',
  },
];

/** Every answer field some served item reads. */
export const SERVED_FIELDS: readonly MisFieldPath[] = Array.from(
  new Set(MIS_ITEMS.flatMap((i) => i.fields)),
);

const REASONS: Record<string, string> = {
  analytics_not_recording: 'The server stopped recording app events, so this cannot be counted.',
  denominator_zero: 'There was nothing to divide by in this period, so a share cannot be worked out.',
  no_complete_window: 'Not enough days have passed since these people signed up to count this.',
  farm_list_unreadable: 'The server could not read the list of farms, so farm numbers were not counted. This is not a zero.',
  no_samples: 'No voice recording in this period finished with a time to average.',
  not_recorded: 'This is not recorded anywhere yet.',
  too_many_farms_for_live_count: 'There are now more than 500 farms, too many to count while the page loads. A nightly count is needed.',
};

const UNKNOWN_REASON = 'The server gave a reason this page does not know yet.';

/**
 * B11: "nothing to divide by" said in the page's own terms, per item. The
 * generic `denominator_zero` sentence stays the fall-back for every other item.
 */
const NO_SCORED_DAY = 'No farm-day in this period got a score.';
const NO_CHANGE_SENT = 'No change was sent from a phone in this period.';

const NOTHING_TO_DIVIDE_BY: Record<string, string> = {
  'overview.voiceShare': 'No entry was saved in this period.',
  'quality.corrected': 'No entry was saved in this period.',
  'quality.voiceSaved': 'No voice recording was made in this period.',
  'overview.stickiness': 'Nobody saved an entry in the last 30 days.',
  'engagement.logsPerFarm': 'No farm was active in the last 7 days.',
  'farms.inFpo': 'No farm was active in the last 7 days.',
  /* CR-2c E7: sync says it in its own words for both codes. */
  'quality.syncFailTile': NO_CHANGE_SENT,
  'quality.syncFailChart': NO_CHANGE_SENT,
  /* CR-2c E11(5): a feature share, or the whole list, with nobody counted. */
  'engagement.featureUse': 'Nobody did anything counted here in this period.',
};

/**
 * CR-2c E7: the generic `no_samples` sentence speaks of voice recordings, so
 * the items whose samples are something else say what is missing.
 */
const NO_SAMPLES: Record<string, string> = {
  'overview.understanding': NO_SCORED_DAY,
  'quality.scoreSpread': NO_SCORED_DAY,
  'quality.syncFailTile': NO_CHANGE_SENT,
  'quality.syncFailChart': NO_CHANGE_SENT,
};

/** CR-2c E11(5): no app-seen record by the period's end; the generic sentence stays for Compare. */
const NOT_RECORDED: Record<string, string> = {
  'quality.versionAdoption': 'App versions were not recorded yet in this period.',
  /* E13(1): refusals are recorded from SyncRefusalsRecordedSince (2026-08-27), never "not recorded anywhere". */
  'quality.syncFailTile': 'Refused changes are counted only from 27 August 2026; earlier days were not recorded.',
  'quality.syncFailChart': 'Refused changes are counted only from 27 August 2026; earlier days were not recorded.',
};

const PER_ITEM: Record<string, Record<string, string>> = {
  denominator_zero: NOTHING_TO_DIVIDE_BY,
  no_samples: NO_SAMPLES,
  not_recorded: NOT_RECORDED,
};

/**
 * The sentence shown after "Not measured:" for a server reason code. Unknown
 * codes fail closed.
 */
export function reasonSentence(code: string | null): string {
  if (code !== null && Object.prototype.hasOwnProperty.call(REASONS, code)) return REASONS[code];
  return UNKNOWN_REASON;
}

/** `reasonSentence` said for one item (B11, CR-2c E7, E11); one argument would let `.map` pass an index here. */
export function reasonSentenceFor(code: string | null, itemKey: string | undefined): string {
  const own = code !== null && Object.prototype.hasOwnProperty.call(PER_ITEM, code) ? PER_ITEM[code] : null;
  if (own && itemKey && Object.prototype.hasOwnProperty.call(own, itemKey)) return own[itemKey];
  return reasonSentence(code);
}

const BY_KEY = new Map(MIS_ITEMS.map((i) => [i.key, i]));

export function itemByKey(key: string): MisItem {
  const item = BY_KEY.get(key);
  if (!item) throw new Error(`Unknown MIS item: ${key}`);
  return item;
}

export function itemsOf(section: MisSectionKey): MisItem[] {
  return MIS_ITEMS.filter((i) => i.section === section);
}
