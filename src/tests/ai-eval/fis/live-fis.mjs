// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task A4 Step 3) - the LIVE golden run of the प्रयोग साथी prompts.
//
// Runs the 26 cases of fis-golden.json against the LOCAL TEST API only (default http://127.0.0.1:5048; any non-loopback host is refused), scores each
// response with fisFailRules.ts, and writes the result to .tmp-gates/fis/golden-result.json (override: FIS_RESULT). Pattern: .tmp-gates/drives/
// mu-drive.cjs. Test phone numbers are made up (99900011xx). It prints no token, no SMS code and no key; the Gemini key lives only in the test
// server's own settings and this script never reads it.
//
// When: Task Z Step 6, on the merged test stack (lanes S-db, S-sync, A and F merged; the test server built from that tip, with
// Gemini__StructurerThinkingLevel set and AI processing on). Then:
//
//   node src/tests/ai-eval/fis/live-fis.mjs                     (from the repo root; Node 24 strips the .ts types itself)
//
// Env: FIS_API (default http://127.0.0.1:5048), FIS_LOG_DIR (where the test server writes its api-*.log with the dev-stub OTP line; default
// E:/APPS/Running App Versions/.tmp-x1/handover/logs), FIS_RESULT, FIS_FEED_WAIT_SECONDS (default 300: how long to wait for the work-log feed worker).
// Exit 0 only on "26/26 PASS, 0 automatic fails". A rule that fires means: fix the prompt and bump it to v2, never relax the rule.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expectationMisses, failuresOf } from './fisFailRules.ts';

const here = dirname(fileURLToPath(import.meta.url));
const API = process.env.FIS_API ?? 'http://127.0.0.1:5048';
const LOG_DIR = process.env.FIS_LOG_DIR ?? 'E:/APPS/Running App Versions/.tmp-x1/handover/logs';
const RESULT = resolve(process.env.FIS_RESULT ?? join(process.cwd(), '.tmp-gates', 'fis', 'golden-result.json'));
const FEED_WAIT_MS = Number(process.env.FIS_FEED_WAIT_SECONDS ?? 300) * 1000;
const PHONE = '9990001180';
const OTP_LINE = /\[DEV STUB OTP\] Would have texted phone "?(\+?\d+)"? with code "?(\d{4,8})"?/;

if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(API).hostname)) {
    console.error(`Refusing ${new URL(API).hostname}: this run talks to the LOCAL test API only.`);
    process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const golden = JSON.parse(readFileSync(join(here, 'fis-golden.json'), 'utf8'));

async function call(method, url, token, body) {
    for (let attempt = 0; attempt < 8; attempt++) {
        const res = await fetch(API + url, {
            method,
            headers: {
                'Content-Type': 'application/json',
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
                'X-App-Version': '1.0.18',
                'X-Client-Platform': 'android',
            },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        if (res.status === 429) {
            await sleep(15000);
            continue;
        }
        const text = await res.text();
        let json = null;
        try {
            json = JSON.parse(text);
        } catch {
            /* not JSON */
        }
        return { status: res.status, json };
    }
    return { status: 429, json: null };
}

function lastCode(phone) {
    const logs = readdirSync(LOG_DIR).filter((f) => /^api-.*\.log$/.test(f)).map((f) => join(LOG_DIR, f));
    const newest = logs.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
    const lines = readFileSync(newest, 'utf8').split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
        const m = OTP_LINE.exec(lines[i]);
        if (m && m[1].endsWith(phone)) return m[2];
    }
    return null;
}

async function signIn() {
    const start = await call('POST', '/user/auth/start-otp', null, { phone: PHONE });
    if (start.status !== 200) throw new Error(`start-otp ${start.status}`);
    await sleep(800);
    const v = await call('POST', '/user/auth/verify-otp', null, {
        phone: PHONE, otp: lastCode(PHONE), displayName: 'FIS golden', rememberDevice: true, deviceId: `fis-golden-${PHONE}`, deviceName: 'fis-golden', platform: 'android',
    });
    if (v.status !== 200 || !v.json?.accessToken) throw new Error(`verify-otp ${v.status}`);
    return { token: v.json.accessToken, userId: v.json.userId };
}

const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

async function push(token, type, payload, id = randomUUID()) {
    const r = await call('POST', '/sync/push', token, {
        deviceId: 'fis-golden', mutations: [{ clientRequestId: id, clientCommandId: null, mutationType: type, payload }],
    });
    const result = r.json?.results?.[0] ?? {};
    if (r.status !== 200 || result.status === 'failed' || result.errorCode) throw new Error(`${type}: ${r.status} ${result.errorCode ?? ''}`);
}

function knownValue(c, labels) {
    const line = (c.known ?? []).find((k) => labels.includes(k.split(':')[0].trim()));
    return line ? line.slice(line.indexOf(':') + 1).trim() : null;
}

/** A plot (and crop) shaped like the case's known context. */
async function placeFor(token, farmId, c) {
    const plotId = randomUUID();
    const cropCycleId = randomUUID();
    const area = Number.parseFloat(knownValue(c, ['क्षेत्र', 'Area']) ?? '1') || 1;
    await push(token, 'create_plot', { farmId, name: knownValue(c, ['प्लॉट', 'Plot']) ?? 'FIS golden plot', areaInAcres: area, plotId }, plotId);
    await push(token, 'create_crop_cycle', {
        farmId, plotId, cropName: knownValue(c, ['पीक', 'Crop']) ?? 'द्राक्ष', stage: 'unstated', startDate: today(), cropCycleId,
    }, cropCycleId);
    return { plotId, cropCycleId };
}

/** A running experiment on the plot (create + confirm), from the case's running row. Returns its fresh id. */
async function seedRunning(token, farmId, place, running, unit = 'ग्रॅम') {
    const experimentId = randomUUID();
    await push(token, 'experiment.create', {
        experimentId, farmId, plotId: place.plotId, cropCycleId: place.cropCycleId, ideaText: running.change, ideaMode: 'typed', startKind: 'now',
        createdAtUtc: new Date().toISOString(),
    }, experimentId);
    const versionId = randomUUID();
    await push(token, 'experiment.confirm', {
        versionId, experimentId, startDate: today(), remindersOn: false, promptVersion: null, promptHash: null, model: null,
        draft: {
            protocolSchema: 1, title: running.title, typeLabel: 'पीक पोषण', typeEn: 'Crop nutrition',
            objectives: [{ id: 'O1', text: running.expectation }], criteria: [{ id: 'C1', text: running.expectation }],
            design: { kind: 'comparative', trialPart: null, normalPart: null },
            plan: [{ id: 'p1', day: 0, when: null, what: running.expectation, how: '', unit, evidence: ['meas'], criteria: ['C1'], fromLogs: false }],
            unknowns: [], refinements: [], science: '', watch: '',
            protocol: {
                researchQuestion: '', h1: '', h0: '', intervention: running.change, comparatorAndUnit: '', unitShort: '', outcomes: '', confounders: '',
                safety: '', limitations: '', refinements: [], literature: 'Not checked. No references claimed.',
            },
        },
    }, versionId);
    return experimentId;
}

async function ideaCase(session, farmId, c, runningIds = new Map()) {
    const place = await placeFor(session.token, farmId, c);
    for (const r of c.running ?? []) runningIds.set(r.id, await seedRunning(session.token, farmId, place, r));
    const qr = await call('POST', '/shramsafal/fis/questions', session.token, {
        farmId, plotId: place.plotId, cropCycleId: place.cropCycleId, ideaText: c.idea, ideaMode: 'typed', varietyHint: null, language: c.language,
    });
    if (qr.status !== 200) return { status: qr.status, output: {} };
    const output = {
        experimentType: qr.json.experimentType, questions: qr.json.questions, understood: qr.json.understood, source: qr.json.source,
        // The fresh seeded id maps back to the golden id, so wrong_match compares like with like.
        match: qr.json.match
            ? { ...qr.json.match, experimentId: [...runningIds].find(([, fresh]) => fresh === qr.json.match.experimentId)?.[0] ?? qr.json.match.experimentId }
            : null,
    };
    if (c.kind === 'idea') {
        // Every question answered "माहीत नाही": the draft must keep unknowns as unknowns and invent nothing.
        const answers = qr.json.questions.map((q) => ({ key: q.key, text: '', mode: 'unknown' }));
        const dr = await call('POST', '/shramsafal/fis/draft', session.token, {
            farmId, plotId: place.plotId, cropCycleId: place.cropCycleId, experimentId: randomUUID(), ideaText: c.idea,
            startKind: c.note?.includes('retrospective') ? 'started' : 'now', experimentType: qr.json.experimentType, questions: qr.json.questions,
            answers, language: c.language,
        });
        output.draft = dr.status === 200 ? dr.json.draft : null;
        output.draftSource = dr.json?.source ?? `http ${dr.status}`;
        output.answers = answers;
    }
    return { status: qr.status, output };
}

/** Finds every object in the pull answer that names this daily log (an observation fed from it, or its feed link row). */
function rowsNaming(node, dailyLogId, found = []) {
    if (Array.isArray(node)) node.forEach((n) => rowsNaming(n, dailyLogId, found));
    else if (node && typeof node === 'object') {
        if (Object.values(node).includes(dailyLogId)) found.push(node);
        Object.values(node).forEach((v) => rowsNaming(v, dailyLogId, found));
    }
    return found;
}

async function logCase(session, farmId, c) {
    const place = await placeFor(session.token, farmId, { known: [] });
    const running = { title: 'सोयाबीन आणि द्राक्ष', change: 'आंबवलेलं सोयाबीन ठिबकने द्राक्षाला देणं', expectation: c.log.criteria[0] };
    await seedRunning(session.token, farmId, place, running, c.log.planUnits[0]);
    const dailyLogId = randomUUID();
    await push(session.token, 'create_daily_log', { dailyLogId, farmId, plotId: place.plotId, cropCycleId: place.cropCycleId, logDate: today() }, dailyLogId);
    await push(session.token, 'add_log_task', { dailyLogId, activityType: 'observation', notes: c.log.words, occurredAtUtc: new Date().toISOString() });

    // The feed worker picks a log up once it is 3 minutes old (ExperimentLogFeedWorker), then the pull with experiments=1 shows its rows.
    const deadline = Date.now() + FEED_WAIT_MS;
    while (Date.now() < deadline) {
        await sleep(15000);
        const pull = await call('GET', `/sync/pull?experiments=1`, session.token);
        const rows = pull.status === 200 ? rowsNaming(pull.json, dailyLogId) : [];
        if (rows.length > 0) {
            const observation = rows.find((r) => typeof r.text === 'string' || typeof r.said === 'string' || r.source === 'work_log') ?? null;
            const readings = rowsNaming(pull.json, observation?.id ?? observation?.observationId ?? '__none__');
            const measurements = readings.flatMap((r) => (Array.isArray(r.measurements) ? r.measurements : []));
            const clauses = Array.isArray(observation?.clauses) ? observation.clauses : [];
            return { status: 200, output: { logfeed: { relevant: observation !== null, clauses, measurements } } };
        }
    }
    return { status: 504, output: { logfeed: { relevant: false, clauses: [], measurements: [] } }, note: 'feed did not answer in time' };
}

const session = await signIn();
const farm = await call('POST', '/bootstrap/first-farm', session.token, { farmName: `FIS golden ${today()}`, village: null, farmerName: 'FIS golden' });
const farmId = farm.json?.farmId;
if (!farmId) throw new Error(`first-farm ${farm.status}`);

const results = [];
for (const c of golden.cases) {
    let run;
    try {
        run = c.kind === 'logfeed' ? await logCase(session, farmId, c) : await ideaCase(session, farmId, c);
    } catch (e) {
        run = { status: 0, output: {}, note: String(e.message ?? e) };
    }
    const fails = run.status === 200 ? failuresOf(c, run.output) : [];
    const misses = run.status === 200 ? expectationMisses(c, run.output) : [`http ${run.status}${run.note ? ` (${run.note})` : ''}`];
    const pass = run.status === 200 && fails.length === 0 && misses.length === 0;
    results.push({ id: c.id, kind: c.kind, pass, automaticFails: fails, misses, output: run.output });
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${c.id}${fails.length ? `  fails=${fails.join(',')}` : ''}${misses.length ? `  misses=${misses.join('; ')}` : ''}`);
}

const passed = results.filter((r) => r.pass).length;
const automatic = results.reduce((n, r) => n + r.automaticFails.length, 0);
const summary = `${passed}/${results.length} PASS, ${automatic} automatic fails`;
mkdirSync(dirname(RESULT), { recursive: true });
writeFileSync(RESULT, JSON.stringify({ at: new Date().toISOString(), api: API, summary, results }, null, 2));
console.log(summary);
console.log(`written: ${RESULT}`);
process.exit(passed === results.length && automatic === 0 ? 0 : 1);
