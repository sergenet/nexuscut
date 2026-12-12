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
 * Delivery is capped at one note every six hours. Anything found while the cap
 * is in force is held and included in the next note, so nothing is lost and a
 * failing endpoint cannot mail the owner fifty times.
 *
 * Usage:
 *   node scripts/error-watch.js               look, email anything real
 *   node scripts/error-watch.js --dry-run     print it, change and send nothing
 *   node scripts/error-watch.js --log /tmp/x.log --state /tmp/s.json
 */

const fs = require('fs');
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
const RECIPIENT = flag('--to', process.env.WEEKLY_REPORT_TO || process.env.ADMIN_EMAIL || SMTP_USER);

// At most one note per six hours; the rest waits in `pending`.
const MIN_GAP_MS = 6 * 60 * 60 * 1000;
// A single hot loop must not fill the mailbox with one repeated line.
const MAX_MESSAGES = 5;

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
    };
  } catch {
    return { offset: 0, lastAlertAt: null, pending: [], lastRunAt: null, runs: 0 };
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
  lines.push(
    messages.length === 1
      ? 'Something on the NexusCut server failed since the last time I looked.'
      : `${messages.length} different things on the NexusCut server failed since the last time I looked.`
  );
  lines.push('');
  lines.push('The site may still look fine to visitors; this is the software underneath complaining.');
  lines.push('You do not need to do anything technical with this. Keep it, and if visitors start reporting');
  lines.push('trouble, this is the record of what broke first.');
  lines.push('');
  lines.push('What failed:');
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

// 5. Main.
async function main() {
  const state = readState();
  state.lastRunAt = new Date().toISOString();
  state.runs = (state.runs || 0) + 1;

  const { lines, size } = readNewLines(state);
  const found = extractProblems(lines);

  const pending = [...state.pending];
  for (const message of found) {
    if (!pending.includes(message)) pending.push(message);
  }

  log(`new lines=${lines.length} real errors found=${found.length} pending=${pending.length}`);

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
