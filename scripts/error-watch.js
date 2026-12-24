/**
 * scripts/error-watch.js — tell the owner when the server starts failing.
 *
 * Runs from root's crontab every half hour.
 *
 * The site's error log has no timestamps and is dominated by noise: bots POST
 * junk at Server Action endpoints, so the log is mostly "Server Reference ID did
 * not match" lines that mean nothing. This script reads only what has appeared
 * since its last look (it remembers a byte offset), throws that noise away, and
 * emails the rest — so a real failure reaches the person running the business
 * instead of sitting in a log nobody opens.
 *
 * It also watches the one job that fails without saying anything. The nightly
 * database backup at 03:20 breaks nothing when it stops: the site is fine, no
 * error appears, and the newest copy simply stops moving forward. So every run
 * reads the backup's own log and treats a missing recent upload as a problem,
 * and it reads the crontab to confirm both backup jobs are still scheduled.
 *
 * That last check lives here, on the server, rather than in CI: it needs the
 * crontab and the copies, which are both local to this machine, and it needs no
 * credential at all. A CI version would have had to hold the root password in
 * GitHub to see either of them.
 *
 * What it saw is also published read-only at /api/status, because this script
 * is itself the thing that would stop first: a wiped crontab silences every
 * alert on the machine at once. The daily live-version check on GitHub reads
 * that endpoint and fails on a stale heartbeat.
 *
 * It also reads the public /api/status report, which probes the live Stripe
 * secret key. A rejected or expired key breaks checkout without writing a line
 * to the error log, so the same failure the daily check flags is raised here in
 * the alert email too.
 *
 * Delivery is capped at one note every six hours. Anything found while the cap
 * is in force is held and included in the next note, so nothing is lost and a
 * failing endpoint cannot mail the owner fifty times.
 *
 * Usage:
 *   node scripts/error-watch.js               look, email anything real
 *   node scripts/error-watch.js --dry-run     print it, change and send nothing
 *   node scripts/error-watch.js --log /tmp/x.log --state /tmp/s.json
 *   node scripts/error-watch.js --backup-log /tmp/db.log --dry-run
 *   node scripts/error-watch.js --crontab /tmp/saved-crontab --dry-run
 */

const fs = require('fs');
const http = require('http');
const https = require('https');
const { execFileSync } = require('child_process');
const os = require('os');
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

const argv = process.argv.slice(2);
const DRY_RUN = argv.includes('--dry-run');
function flag(name, fallback) {
  const i = argv.indexOf(name);
  return i !== -1 && argv[i + 1] ? argv[i + 1] : fallback;
}

const LOG_PATH = flag('--log', process.env.PM2_ERROR_LOG || path.join(os.homedir(), '.pm2', 'logs', 'nexuscut-error.log'));
const STATE_PATH = flag('--state', path.join(__dirname, 'error-watch-state.json'));
const SMTP_HOST = process.env.SMTP_HOST || 'mail.privateemail.com';
const SMTP_PORT = parseInt(process.env.SMTP_PORT || '465', 10);
const SMTP_USER = process.env.SMTP_USER;
const SMTP_PASS = process.env.SMTP_PASS;
const TZ_SERVERNAME = process.env.SMTP_TLS_SERVERNAME;
const RECIPIENT = flag('--to', process.env.ALERT_EMAIL || process.env.WEEKLY_REPORT_TO || process.env.ADMIN_EMAIL || SMTP_USER);

// At most one note per six hours; the rest waits in `pending`.
const MIN_GAP_MS = 6 * 60 * 60 * 1000;
// A single hot loop must not fill the mailbox with one repeated line.
const MAX_MESSAGES = 5;

// The nightly backup's own log. Only the "uploaded" line is evidence of a
// working backup: the snapshot above it is written to the VPS, which is the one
// place a disaster is guaranteed to take with it.
const BACKUP_LOG = flag('--backup-log', process.env.NC_BACKUP_LOG || '/var/www/nexuscut/scripts/db-backup.log');
// Served by /api/status; the only thing here that leaves the machine.
const STATUS_PATH = flag(
  '--status',
  process.env.NC_STATUS_PATH || '/var/www/nexuscut/scripts/error-watch-status.json'
);
// The job runs at 03:20 and this script every half hour, so a healthy log is
// hours old. A full day means the run that should have just finished did not.
const BACKUP_MAX_AGE_MS = 24 * 60 * 60 * 1000;
// Healthchecks.io heartbeat. The status file and the GitHub check both prove a
// run happened, but neither can report the run *not* happening: if cron dies,
// the file simply stops moving and only a reader outside this machine notices.
// A ping per run turns that silence into the alarm -- the check expects one per
// period and shouts when none arrives. Optional: unset means off, never a
// failure, so a half-configured install still does its real job.
const HEARTBEAT_URL = process.env.HEALTHCHECKS_PING_URL || null;
const HEARTBEAT_TIMEOUT_MS = 10 * 1000;
// Every backup finding starts with this, which is how a recovered one is cleared
// from `pending` instead of being repeated in the next note.
const BACKUP_PREFIX = 'Backup:';
// The public status check probes Stripe on demand. Its result is fetched each
// run instead of being carried in `pending`, so a fixed key clears the alert.
const STRIPE_PREFIX = 'Stripe:';
const LIVE_STATUS_URL = flag(
  '--live-status-url',
  process.env.NC_LIVE_STATUS_URL || 'https://nexuscut.io/api/status'
);
const LIVE_STATUS_TIMEOUT_MS = 10 * 1000;
const BACKUP_SUCCESS = /\[DBBackup\] (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z) uploaded /;
// A crontab entry is the one dependency that fails with no trace at all: if the
// line is gone, nothing runs, so nothing complains. The schedule is part of the
// match because a line edited to "0 4 30 2 *" is still installed and still
// never fires. --crontab reads a saved copy instead, for testing.
const CRONTAB_FILE = flag('--crontab', null);
const CRONTAB_EXPECTED = [
  { schedule: '20 3 * * *', command: 'scripts/db-backup.py', what: 'nightly database backup' },
  { schedule: '50 3 1 1,4,7,10 *', command: 'scripts/db-backup.py --drill', what: 'quarterly restore drill' },
];

// 2. Noise. These come from bots probing endpoints that do not exist for them,
//    from a browser holding a bundle from before the last publish, and from
//    ffmpeg rejecting an input the user chose. None of them is a site failure,
//    and in this log they outnumber real errors by more than a hundred to one.
const NOISE = [
  /Server Reference ID did not match the expected format/i,
  /Failed to find Server Action/i,
  /Error initializing complex filters/i,
  /^Error: aborted$/i,
  /socket hang up/i,
  /ECONNRESET/i,
];

// Only the first line of an error is kept. Stack frames start with spaces, so
// requiring the line to start with the name keeps them out.
const ERROR_LINE = /^[A-Za-z][A-Za-z0-9.]*(Error|Exception)[^:]*:\s*(.+)$/;

function log(...parts) {
  console.log(`[ErrorWatch] ${new Date().toISOString()} ${parts.join(' ')}`);
}

function readState() {
  try {
    const data = JSON.parse(fs.readFileSync(STATE_PATH, 'utf-8'));
    return {
      offset: Number.isInteger(data.offset) ? data.offset : 0,
      lastAlertAt: data.lastAlertAt || null,
      pending: Array.isArray(data.pending) ? data.pending : [],
      // Heartbeat for the Monday note: 
      // a watcher that silently stops looks exactly like a quiet week, so every
      // run leaves a timestamp behind for something else to check.
      lastRunAt: data.lastRunAt || null,
      runs: Number.isInteger(data.runs) ? data.runs : 0,
      // Last Healthchecks ping result, carried forward so a run that cannot
      // ping still shows what happened the last time it tried.
      heartbeat: data.heartbeat && typeof data.heartbeat === 'object' ? data.heartbeat : null,
    };
  } catch {
    return { offset: 0, lastAlertAt: null, pending: [], lastRunAt: null, runs: 0, heartbeat: null };
  }
}

function writeState(state) {
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), 'utf-8');
}

// 3. Read only what is new since the last run.
function readNewLines(state) {
  if (!fs.existsSync(LOG_PATH)) {
    log(`no log at ${LOG_PATH}`);
    return { lines: [], size: 0 };
  }
  const size = fs.statSync(LOG_PATH).size;
  // A shrunken file means it was rotated or flushed; start again from the top
  // rather than reading from past the end and reporting nothing forever.
  let offset = state.offset > size ? 0 : state.offset;
  if (offset === size) return { lines: [], size };

  const length = size - offset;
  const buffer = Buffer.alloc(length);
  const fd = fs.openSync(LOG_PATH, 'r');
  try {
    fs.readSync(fd, buffer, 0, length, offset);
  } finally {
    fs.closeSync(fd);
  }
  return { lines: buffer.toString('utf-8').split('\n'), size };
}

function extractProblems(lines) {
  const found = [];
  for (const line of lines) {
    const match = ERROR_LINE.exec(line);
    if (!match) continue;
    const message = match[0].trim().slice(0, 300);
    if (NOISE.some((re) => re.test(message))) continue;
    if (!found.includes(message)) found.push(message);
  }
  return found;
}

// 4. One plain-English note. The technical lines are included underneath: the
//    reader is not expected to act on them, but they make the note forwardable
//    when they ask for help.
async function sendNote(messages) {
  const transporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: SMTP_PORT === 465,
    auth: { user: SMTP_USER, pass: SMTP_PASS },
    ...(TZ_SERVERNAME ? { tls: { servername: TZ_SERVERNAME } } : {}),
  });

  const shown = messages.slice(0, MAX_MESSAGES);
  const lines = [];
  lines.push('Hello,');
  lines.push('');
  // "needs attention" rather than "failed": the list now also carries a backup
  // that stopped, and nothing about that one has failed -- it simply is not
  // happening any more.
  lines.push(
    messages.length === 1
      ? 'One thing on the NexusCut server needs attention.'
      : `${messages.length} different things on the NexusCut server need attention.`
  );
  lines.push('');
  lines.push('The site may still look fine to visitors; this is the software underneath complaining.');
  lines.push('You do not need to do anything technical with this. Keep it, and if visitors start reporting');
  lines.push('trouble, this is the record of what broke first.');
  lines.push('');
  lines.push('What needs attention:');
  for (const m of shown) lines.push(`  * ${m}`);
  if (messages.length > shown.length) {
    lines.push(`  ...and ${messages.length - shown.length} more of the same kind.`);
  }
  lines.push('');
  lines.push('You will not get another note about this for at least six hours, so these cannot pile up.');
  lines.push('');
  lines.push('-- NexusCut automated server watch (no need to reply)');
  lines.push('');

  const subject =
    messages.length === 1
      ? 'NexusCut server problem: 1 error'
      : `NexusCut server problem: ${messages.length} errors`;

  if (DRY_RUN) {
    console.log('');
    console.log(`Subject: ${subject}`);
    console.log('');
    console.log(lines.join('\n'));
    log('dry run: nothing was sent');
    return;
  }

  if (!SMTP_USER || !SMTP_PASS) {
    log('REFUSING TO SEND: SMTP_USER/SMTP_PASS missing from .env.local');
    return;
  }

  await transporter.sendMail({
    from: `"NexusCut alerts" <${SMTP_USER}>`,
    to: RECIPIENT,
    subject,
    text: lines.join('\n'),
  });
  log(`sent "${subject}" to ${String(RECIPIENT).replace(/(.).*(@.*)/, '$1***$2')}`);
}

// 5. The backup job cannot report its own silence. If it stops being scheduled
//    there is no process left to notice, and if it runs and dies the complaint
//    lands in a log nothing reads. Either way the only trace is that the last
//    successful upload stops getting closer to now.
//
//    Both answers are kept as data as well as prose. The same run writes them to
//    a status file, which /api/status serves, so something outside this machine
//    can tell "quiet" from "stopped" -- see writeStatus() below.
function cronCheck() {
  let lines;
  try {
    if (CRONTAB_FILE) {
      if (!fs.existsSync(CRONTAB_FILE)) throw new Error(`no such file: ${CRONTAB_FILE}`);
      lines = fs.readFileSync(CRONTAB_FILE, 'utf-8').split('\n');
    } else {
      lines = execFileSync('crontab', ['-l'], { encoding: 'utf-8' }).split('\n');
    }
  } catch (err) {
    // An unreadable crontab is itself the finding: it is certainly not proof
    // that the jobs are scheduled.
    const why = String((err && (err.stderr || err.message)) || 'unknown error').trim().slice(0, 120);
    return {
      ok: false,
      missing: null,
      problems: [`${BACKUP_PREFIX} could not read the crontab (${why}), so neither job can be confirmed`],
    };
  }

  const missing = [];
  for (const spec of CRONTAB_EXPECTED) {
    const scheduled = lines.some((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return false;
      const fields = trimmed.split(/\s+/);
      if (fields.length < 6) return false;
      if (fields.slice(0, 5).join(' ') !== spec.schedule) return false;
      return fields.slice(5).join(' ').includes(spec.command);
    });
    if (!scheduled) missing.push({ what: spec.what, schedule: spec.schedule });
  }

  return {
    ok: missing.length === 0,
    missing,
    problems: missing.map(
      (item) => `${BACKUP_PREFIX} the ${item.what} is not scheduled at '${item.schedule}'`
    ),
  };
}

function backupCheck() {
  if (!fs.existsSync(BACKUP_LOG)) {
    return {
      lastSuccess: null,
      fresh: false,
      problems: [`${BACKUP_PREFIX} ${BACKUP_LOG} does not exist, so there is no evidence the nightly job runs`],
    };
  }

  // The tail, not the whole file: this log is appended to, and a job that fails
  // noisily would otherwise grow into the same problem the error log had.
  const MAX_BYTES = 256 * 1024;
  const size = fs.statSync(BACKUP_LOG).size;
  const start = Math.max(0, size - MAX_BYTES);
  const buffer = Buffer.alloc(size - start);
  const fd = fs.openSync(BACKUP_LOG, 'r');
  try {
    fs.readSync(fd, buffer, 0, buffer.length, start);
  } finally {
    fs.closeSync(fd);
  }

  let lastSuccess = null;
  for (const line of buffer.toString('utf-8').split('\n')) {
    const match = BACKUP_SUCCESS.exec(line);
    if (!match) continue;
    const at = Date.parse(match[1]);
    if (!Number.isNaN(at) && (lastSuccess === null || at > lastSuccess)) lastSuccess = at;
  }

  if (lastSuccess === null) {
    return {
      lastSuccess: null,
      fresh: false,
      problems: [`${BACKUP_PREFIX} no successful upload in ${BACKUP_LOG}`],
    };
  }

  const age = Date.now() - lastSuccess;
  if (age <= BACKUP_MAX_AGE_MS) return { lastSuccess, fresh: true, problems: [] };

  // The timestamp of the last success is part of the message because it stays
  // put while the backup is stuck: the pending list does not fill with a new
  // near-duplicate every half hour, and the string disappears by itself once a
  // run succeeds.
  return {
    lastSuccess,
    fresh: false,
    problems: [
      `${BACKUP_PREFIX} the last successful upload was ${new Date(lastSuccess).toISOString()}, over 24 hours ago`,
    ],
  };
}

// Ask the public status endpoint whether the live Stripe key is accepted. It
// already performs the probe (with a short cache), so the watcher and the daily
// GitHub check agree on the answer. Anything unreachable is logged and ignored:
// this must not turn a network blip into a fake Stripe alarm.
function fetchLiveStatus() {
  let target;
  try {
    target = new URL(LIVE_STATUS_URL);
  } catch {
    log(`live status skipped: ${LIVE_STATUS_URL} is not a valid URL`);
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    const client = target.protocol === 'http:' ? http : https;
    const req = client.get(
      target,
      { timeout: LIVE_STATUS_TIMEOUT_MS, headers: { Accept: 'application/json' } },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          if (body.length < 64 * 1024) body += chunk;
        });
        res.on('end', () => {
          if (res.statusCode !== 200) {
            log(`live status returned HTTP ${res.statusCode}`);
            resolve(null);
            return;
          }
          try {
            resolve(JSON.parse(body));
          } catch {
            log('live status was not valid JSON');
            resolve(null);
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error(`no response in ${LIVE_STATUS_TIMEOUT_MS}ms`)));
    req.on('error', (err) => {
      log(`live status check failed: ${err.message}`);
      resolve(null);
    });
  });
}

function stripeStatusProblems(report) {
  const stripe = report && typeof report === 'object' ? report.stripe : null;
  if (!stripe || typeof stripe !== 'object' || stripe.ok !== false) return [];
  if (stripe.configured === false) {
    return [`${STRIPE_PREFIX} STRIPE_SECRET_KEY is not set, so checkout cannot start.`];
  }
  const errorType = typeof stripe.errorType === 'string' ? stripe.errorType : 'stripe_error';
  const status = typeof stripe.statusCode === 'number' ? `, HTTP ${stripe.statusCode}` : '';
  return [
    `${STRIPE_PREFIX} Stripe rejected the live secret key (${errorType}${status}). Checkout cannot start until STRIPE_SECRET_KEY is updated on the server.`,
  ];
}

// The half-hourly run is also the heartbeat, and it is the only one: if the
// crontab is wiped or cron dies, every alert on this machine goes quiet at the
// same moment, including the ones that would have shouted. A quiet box and a
// dead box look identical from outside, so each run stamps a file with what it
// saw, /api/status serves it, and the daily live-version check fails when the
// stamp is old. That check runs on GitHub, which no crontab edit can reach.
function writeStatus({ cron, backup, problems, heartbeat }) {
  if (DRY_RUN) return;

  const ping = heartbeat && typeof heartbeat === 'object'
    ? heartbeat
    : { configured: Boolean(HEARTBEAT_URL), ok: null, status: null, lastAttemptAt: null };

  const payload = {
    writtenAt: new Date().toISOString(),
    status: problems.length === 0 ? 'ok' : 'problem',
    cron: {
      ok: cron.ok,
      missing: cron.missing === null ? null : cron.missing.map((item) => item.what),
    },
    backup: {
      lastUploadAt: backup.lastSuccess ? new Date(backup.lastSuccess).toISOString() : null,
      fresh: backup.fresh,
      log: BACKUP_LOG,
    },
    heartbeat: {
      configured: ping.configured === true,
      ok: ping.ok === true ? true : ping.ok === false ? false : null,
      status: typeof ping.status === 'number' ? ping.status : null,
      lastAttemptAt: typeof ping.lastAttemptAt === 'string' ? ping.lastAttemptAt : null,
    },
    problems: problems.map((message) => message.replace(`${BACKUP_PREFIX} `, '')),
  };

  try {
    // 0644 and owned by root: the site process reads it through /api/status,
    // which may not run as the same user. It contains no secrets -- times,
    // booleans, the heartbeat's HTTP status code, and the names of jobs that
    // are missing.
    fs.writeFileSync(STATUS_PATH, JSON.stringify(payload, null, 2) + '\n', { mode: 0o644 });
  } catch (err) {
    log(`could not write the status file ${STATUS_PATH}: ${err.message}`);
  }
}

// 5b. The heartbeat.
//
// Fire-and-forget on purpose: this must never stop the run that does the
// alerting, and a heartbeat that failed noisily would be a second thing to
// debug during an outage. Anything wrong is logged and swallowed.
function pingHeartbeat() {
  const at = new Date().toISOString();
  if (!HEARTBEAT_URL) {
    log('heartbeat not configured (HEALTHCHECKS_PING_URL unset)');
    return Promise.resolve({ configured: false, ok: null, status: null, lastAttemptAt: null });
  }
  if (DRY_RUN) {
    log('heartbeat skipped (dry run)');
    return Promise.resolve(null);
  }

  let target;
  try {
    target = new URL(HEARTBEAT_URL);
  } catch {
    log('heartbeat skipped: HEALTHCHECKS_PING_URL is not a valid URL');
    return Promise.resolve({ configured: true, ok: false, status: null, lastAttemptAt: at });
  }

  return new Promise((resolve) => {
    const client = target.protocol === 'http:' ? http : https;
    const req = client.get(target, { timeout: HEARTBEAT_TIMEOUT_MS }, (res) => {
      // The body is irrelevant; draining it just lets the socket close.
      res.resume();
      const ok = res.statusCode >= 200 && res.statusCode < 400;
      log(`heartbeat pinged (HTTP ${res.statusCode})`);
      if (!ok) {
        log(`heartbeat returned HTTP ${res.statusCode}; the check may not have registered`);
      }
      resolve({ configured: true, ok, status: res.statusCode, lastAttemptAt: at });
    });
    req.on('timeout', () => req.destroy(new Error(`no response in ${HEARTBEAT_TIMEOUT_MS}ms`)));
    req.on('error', (err) => {
      log(`heartbeat ping failed: ${err.message}`);
      resolve({ configured: true, ok: false, status: null, lastAttemptAt: at });
    });
  });
}

// 6. Main.
async function main() {
  const state = readState();
  state.lastRunAt = new Date().toISOString();
  state.runs = (state.runs || 0) + 1;

  const { lines, size } = readNewLines(state);
  const found = extractProblems(lines);

  // Backup and Stripe warnings are recomputed on every run instead of being
  // carried in `pending`, so a note can never keep claiming a failure that has
  // recovered.
  const pending = state.pending.filter(
    (message) => !message.startsWith(BACKUP_PREFIX) && !message.startsWith(STRIPE_PREFIX)
  );
  for (const message of found) {
    if (!pending.includes(message)) pending.push(message);
  }

  const cron = cronCheck();
  const backup = backupCheck();
  const backupFindings = [...cron.problems, ...backup.problems];
  const stripeFindings = stripeStatusProblems(await fetchLiveStatus());
  pending.push(...backupFindings, ...stripeFindings);

  // Written before anything is sent: the heartbeat matters most on the runs
  // where sending fails.
  writeStatus({ cron, backup, problems: backupFindings, heartbeat: state.heartbeat });

  // After the status file, so a slow heartbeat cannot delay the one thing that
  // GitHub reads, and awaited so the process does not exit mid-ping. Its result
  // is written back so /api/status shows whether the latest ping reached
  // Healthchecks and what HTTP status it returned.
  const heartbeat = await pingHeartbeat();
  if (!DRY_RUN && heartbeat) {
    state.heartbeat = heartbeat;
    writeStatus({ cron, backup, problems: backupFindings, heartbeat });
  }

  log(
    `new lines=${lines.length} real errors found=${found.length} ` +
      `backup=${backupFindings.length ? backupFindings.length + ' problem(s)' : 'ok'} ` +
      `stripe=${stripeFindings.length ? stripeFindings.length + ' problem(s)' : 'ok'} pending=${pending.length}`
  );

  if (!DRY_RUN) {
    state.offset = size;
    state.pending = pending;
  }

  if (pending.length === 0) {
    if (!DRY_RUN) writeState(state);
    log('nothing to report');
    return 0;
  }

  const last = state.lastAlertAt ? Date.parse(state.lastAlertAt) : 0;
  const dueAt = last + MIN_GAP_MS;
  if (Date.now() < dueAt) {
    if (!DRY_RUN) writeState(state);
    log(`holding ${pending.length} until ${new Date(dueAt).toISOString()} (one note per six hours)`);
    return 0;
  }

  await sendNote(pending);

  if (!DRY_RUN) {
    state.pending = [];
    state.lastAlertAt = new Date().toISOString();
    writeState(state);
  }
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    log(`FAILED: ${err && err.message}`);
    process.exit(1);
  });
