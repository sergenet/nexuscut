/**
 * scripts/weekly-live-report.js — the Monday note about the live site.
 *
 * Runs from root's crontab:
 *   0 7 * * 1 cd /var/www/nexuscut && /usr/bin/node scripts/weekly-live-report.js >> /var/www/nexuscut/scripts/weekly-live-report.log 2>&1
 *
 * The daily "Live version" workflow is a watchdog: it speaks only when something
 * is wrong. This note is the same: it runs every Monday to check the week, and
 * only sends an email when there is something to report (the site is down or
 * drifted, a check failed, the check history could not be read, or the error
 * watcher stopped). A healthy week writes one line to the log and sends nothing,
 * so the log still shows that it ran.
 *
 * The wording is deliberately plain. The person reading this runs the business,
 * not the server, so pages are named ("the pricing page"), failures are dated
 * ("Wednesday 9 December"), and build hashes stay out of the sentences.
 *
 * Usage:
 *   node scripts/weekly-live-report.js              send the note
 *   node scripts/weekly-live-report.js --dry-run    print it, send nothing
 *   node scripts/weekly-live-report.js --to a@b.c   send it somewhere else
 */

const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');

// 1. Load environment variables manually from .env and .env.local (no dotenv).
function loadEnv() {
  const root = path.resolve(__dirname, '..');
  for (const file of [path.join(root, '.env'), path.join(root, '.env.local')]) {
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, 'utf-8').split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = val;
    }
  }
}
loadEnv();

const SITE = (process.env.NEXT_PUBLIC_APP_URL || 'https://nexuscut.io').replace(/\/+$/, '');
const REPO = 'sergenet/nexuscut';
const WORKFLOW = 'live-version.yml';
const SMTP_HOST = process.env.SMTP_HOST || 'mail.privateemail.com';
const SMTP_PORT = parseInt(process.env.SMTP_PORT || '465', 10);
const SMTP_USER = process.env.SMTP_USER;
const SMTP_PASS = process.env.SMTP_PASS;
const TZ_SERVERNAME = process.env.SMTP_TLS_SERVERNAME;

const argv = process.argv.slice(2);
const DRY_RUN = argv.includes('--dry-run');
const toFlag = argv.indexOf('--to');
const RECIPIENT =
  (toFlag !== -1 && argv[toFlag + 1]) || process.env.WEEKLY_REPORT_TO || process.env.ADMIN_EMAIL || SMTP_USER;

// 2. What the site is checked for. The two API entries are the services the app
//    needs at the moment someone uses it, so they are the ones worth naming.
const PROBES = [
  { path: '/', what: 'the home page', kind: 'html', marker: 'NexusCut' },
  { path: '/pricing', what: 'the pricing page', kind: 'html', marker: '$' },
  { path: '/api/export-allowance', what: 'the service that counts a free user\'s exports', kind: 'json' },
  { path: '/api/user/me', what: 'the service that shows someone their account', kind: 'json' },
];

const log = (...parts) => console.log(`[Weekly] ${new Date().toISOString()} ${parts.join(' ')}`);

function stamp(d) {
  return d.toISOString().slice(0, 10) + 'T' + d.toISOString().slice(11, 19) + 'Z';
}

// 3. Network helpers. One slow answer must not be reported as an outage, so each
//    probe gets a few attempts before it counts as broken.
async function fetchText(url, { method = 'GET', tries = 3, timeout = 20000 } = {}) {
  let lastError;
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    try {
      const res = await fetch(url, {
        method,
        headers: { 'User-Agent': 'nexuscut-weekly-report', Accept: '*/*' },
        signal: AbortSignal.timeout(timeout),
      });
      const body = await res.text();
      return { ok: res.ok, status: res.status, body };
    } catch (err) {
      lastError = err;
      if (attempt < tries) await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
  return { ok: false, status: 0, body: '', error: String(lastError && lastError.message) };
}

async function github(pathname) {
  const res = await fetchText(`https://api.github.com${pathname}`, { tries: 2, timeout: 20000 });
  if (!res.ok) return null;
  try {
    return JSON.parse(res.body);
  } catch {
    return null;
  }
}

// 4. Gather the facts.
async function readVersion() {
  const res = await fetchText(`${SITE}/api/version?t=${Date.now()}`, { tries: 3 });
  if (!res.ok) return null;
  try {
    return JSON.parse(res.body).commit || null;
  } catch {
    return null;
  }
}

async function readProbes() {
  const results = [];
  for (const probe of PROBES) {
    const res = await fetchText(`${SITE}${probe.path}`);
    // A 200 that carries an error page is not a working page, so the marker
    // check matters as much as the status code.
    const looksRight = probe.kind === 'json' ? /^\s*[[{]/.test(res.body) : res.body.includes(probe.marker);
    results.push({ ...probe, status: res.status, healthy: res.ok && looksRight });
  }
  return results;
}

async function readRuns(since) {
  const data = await github(`/repos/${REPO}/actions/workflows/${WORKFLOW}/runs?per_page=100`);
  if (!data || !Array.isArray(data.workflow_runs)) return null;
  return data.workflow_runs
    .map((r) => ({
      at: new Date(r.created_at),
      ok: r.conclusion === 'success' || r.conclusion === 'skipped',
      conclusion: r.conclusion,
      event: r.event,
      title: r.display_title || '',
      sha: r.head_sha || '',
    }))
    .filter((r) => r.at >= since);
}

async function readLastPublish() {
  const ref = await github(`/repos/${REPO}/git/ref/tags/live`);
  const sha = ref && ref.object && ref.object.sha;
  if (!sha) return null;
  const commit = await github(`/repos/${REPO}/commits/${sha}`);
  const when = commit && commit.commit && (commit.commit.committer || commit.commit.author);
  return { sha, at: when && when.date ? new Date(when.date) : null };
}

// 4c. Was the server error watch still running this week?
//
// error-watch.js leaves a timestamp behind on every run. Without this, a watcher
// that died would produce the same thing as a healthy one: no email. This note
// is the only place that difference can show up.
const WATCH_STATE = process.env.ERROR_WATCH_STATE || path.join(__dirname, 'error-watch-state.json');
// It runs every half hour; missing three in a row means it has stopped.
const WATCH_STALE_MINUTES = 90;

function readWatch() {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(WATCH_STATE, 'utf-8'));
  } catch {
    return { state: 'missing' };
  }
  if (!data.lastRunAt) return { state: 'missing' };
  const lastRunAt = new Date(data.lastRunAt);
  if (Number.isNaN(lastRunAt.getTime())) return { state: 'missing' };
  const ageMinutes = Math.round((Date.now() - lastRunAt.getTime()) / 60000);
  return {
    state: ageMinutes > WATCH_STALE_MINUTES ? 'stale' : 'ok',
    ageMinutes,
    runs: data.runs || 0,
  };
}

// 5. Plain-English formatting.
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

const dayName = (d) => WEEKDAYS[d.getUTCDay()];
const fullDate = (d) => `${dayName(d)} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
const shortDate = (d) => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()].slice(0, 3)}`;

function rangeLabel(start, end) {
  if (start.getUTCFullYear() !== end.getUTCFullYear() || start.getUTCMonth() !== end.getUTCMonth()) {
    return `${shortDate(start)} - ${shortDate(end)}`;
  }
  return `${start.getUTCDate()}-${end.getUTCDate()} ${MONTHS[end.getUTCMonth()].slice(0, 3)}`;
}

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

// Durations the way a person says them, not as a number of minutes.
function durationWords(minutes) {
  if (minutes < 90) return plural(Math.max(minutes, 1), 'minute', 'minutes');
  const hours = Math.round(minutes / 60);
  if (hours < 48) return plural(hours, 'hour', 'hours');
  return plural(Math.round(hours / 24), 'day', 'days');
}

// 6. The note itself.
function compose({ start, end, runs, probes, version, publish, watch }) {
  const now = new Date();
  const failed = (runs || []).filter((r) => !r.ok);
  const scheduled = (runs || []).filter((r) => r.event === 'schedule').length;
  const pushed = (runs || []).filter((r) => r.event === 'push').length;
  const watched = new Set((runs || []).map((r) => r.at.toISOString().slice(0, 10))).size;
  const brokenNow = probes.filter((p) => !p.healthy);
  const drifted = Boolean(version && publish && version !== publish.sha);

  // Problems are split by when they happened: what is broken at this moment is
  // a different message from what went wrong earlier and has since recovered,
  // and merging the two would let the note claim a good week while something
  // was down as it was written.
  const current = [];
  for (const p of brokenNow) {
    current.push(`Right now: ${p.what} is not answering properly.`);
  }
  if (drifted) {
    current.push('Right now: the site is showing an older version than the one you last published.');
  }

  const earlier = [];
  if (runs === null) {
    earlier.push('The check history could not be read this morning, so this note only covers the site as it is right now.');
  } else if (runs.length === 0) {
    earlier.push('None of the automatic checks ran this week. That is worth knowing on its own: nothing was watching the site.');
  }
  if (watch.state === 'missing') {
    earlier.push('The separate watch that emails you when the server itself fails has never run, so nothing is watching for that.');
  } else if (watch.state === 'stale') {
    earlier.push(`The separate watch that emails you when the server itself fails stopped ${durationWords(watch.ageMinutes)} ago. Anything that broke since then went unreported.`);
  }
  for (const r of failed) {
    earlier.push(`${fullDate(r.at)}: the ${r.event === 'schedule' ? 'morning' : 'after-update'} check failed.`);
  }

  const problems = [...current, ...earlier];

  const lines = [];
  lines.push('Hello,');
  lines.push('');
  if (problems.length === 0) {
    lines.push('Nothing needs your attention this week; no email is sent for a healthy week.');
  } else if (current.length > 0 && earlier.length === 0) {
    lines.push('Your website needs a look right now.');
  } else {
    lines.push(`Your website needs a look: ${plural(problems.length, 'problem', 'problems')} this week.`);
  }
  lines.push('');

  if (runs && runs.length > 0) {
    if (scheduled && pushed) {
      lines.push(`- It was checked ${plural(runs.length, 'time', 'times')}: ${scheduled} in the morning and ${pushed} straight after an update.`);
    } else if (scheduled) {
      lines.push(`- It was checked ${plural(runs.length, 'time', 'times')}, once every morning.`);
    } else {
      lines.push(`- It was checked ${plural(runs.length, 'time', 'times')}, each one straight after an update.`);
    }
  }
  if (failed.length === 0 && runs && runs.length > 0) {
    lines.push(current.length > 0 ? '- The daily checks themselves all passed.' : '- Every check passed.');
  }
  if (runs && runs.length > 0) {
    lines.push(`- It was watched on ${watched} day${watched === 1 ? '' : 's'} out of 7.`);
  }
  if (watch.state === 'ok') {
    lines.push(`- The watch that emails you when the server itself fails is running: last check ${durationWords(watch.ageMinutes)} ago.`);
  }
  if (current.length === 0) {
    if (publish && publish.at) {
      lines.push(`- What is live right now: the version published on ${fullDate(publish.at)}.`);
    } else {
      lines.push('- What is live right now: the version you last published.');
    }
  }
  lines.push('');

  if (problems.length > 0) {
    lines.push('In plain terms:');
    for (const p of problems) lines.push(`  * ${p}`);
    lines.push('');
    if (brokenNow.length === 0 && failed.length > 0) {
      lines.push('The site is answering correctly as I write this, so the trouble has cleared on its own.');
      lines.push('');
    }
  }

  lines.push('This note is only sent when something needs your attention. If something breaks on another day, a separate alert reaches you the same day.');
  lines.push('');
  lines.push('-- NexusCut automated site check (no need to reply)');

  const state = problems.length === 0
    ? 'all fine'
    : current.length > 0 && earlier.length === 0
      ? 'needs attention now'
      : plural(problems.length, 'problem', 'problems');
  const subject = `NexusCut weekly check - ${rangeLabel(start, end)}: ${state}`;

  return { subject, body: lines.join('\n'), problems, watched };
}

// 7. Main.
async function main() {
  const now = new Date();
  const end = new Date(now);
  end.setUTCDate(end.getUTCDate() - 1);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - 6);
  start.setUTCHours(0, 0, 0, 0);
  const since = new Date(start);

  log(`reporting on ${stamp(start)} to ${stamp(end)}`);

  const [version, probes, runs, publish] = await Promise.all([
    readVersion(),
    readProbes(),
    readRuns(since),
    readLastPublish(),
  ]);

  log(`site version=${version ? version.slice(0, 7) : 'unreachable'} publish=${publish ? publish.sha.slice(0, 7) : 'unknown'}`);
  log(`probes ${probes.map((p) => `${p.path}=${p.status}${p.healthy ? '' : '!'}`).join(' ')}`);
  log(`runs this week=${runs === null ? 'unreadable' : runs.length}`);

  const watch = readWatch();
  log(`error watch: ${watch.state}${watch.ageMinutes !== undefined ? ` (${watch.ageMinutes}m, ${watch.runs} runs)` : ''}`);

  const note = compose({ start, end, runs, probes, version, publish, watch });

  if (DRY_RUN) {
    console.log('');
    console.log(`Subject: ${note.subject}`);
    console.log('');
    console.log(note.body);
    console.log('');
    log('dry run: nothing was sent');
    return 0;
  }

  if (note.problems.length === 0) {
    log('everything is fine this week; no email sent');
    return 0;
  }

  if (!SMTP_USER || !SMTP_PASS) {
    log('REFUSING TO SEND: SMTP_USER/SMTP_PASS missing from .env.local');
    return 1;
  }
  if (!RECIPIENT) {
    log('REFUSING TO SEND: no recipient (set WEEKLY_REPORT_TO in .env.local)');
    return 1;
  }

  const transporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: SMTP_PORT === 465,
    auth: { user: SMTP_USER, pass: SMTP_PASS },
    ...(TZ_SERVERNAME ? { tls: { servername: TZ_SERVERNAME } } : {}),
  });

  if (typeof transporter.verify === 'function') {
    await transporter.verify();
    log('SMTP connection verified');
  }

  const info = await transporter.sendMail({
    from: `"NexusCut" <${SMTP_USER}>`,
    to: RECIPIENT,
    subject: note.subject,
    text: note.body,
  });

  log(`sent "${note.subject}" to ${RECIPIENT.replace(/(.).*(@.*)/, '$1***$2')} id=${info.messageId}`);
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    log(`FAILED: ${err && err.message}`);
    process.exit(1);
  });
