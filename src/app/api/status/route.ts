import { readFile } from 'node:fs/promises';
import { NextResponse } from 'next/server';
import Stripe from 'stripe';

/**
 * Whether the server's own watcher is still alive, and what it last saw.
 *
 * Every alert for backups runs from root's crontab: the error watch that reads
 * the logs, the weekly report, the quarterly drill. That is fine until the
 * crontab is wiped, a server is rebuilt without it, or cron itself stops — then
 * all of them go quiet together, and a silent box is indistinguishable from a
 * healthy one. Nothing on this machine can report its own death.
 *
 * So the watcher stamps a file every half hour and this endpoint serves it.
 * The daily `live-version` workflow on GitHub reads it: no credentials, no
 * server access, and nothing a crontab edit on the VPS can reach. A stale
 * `watcher.ageSeconds` is the signal that the crontab stopped running.
 *
 * Public on purpose, and therefore deliberately dull: timestamps, booleans, the
 * HTTP status of the latest external heartbeat ping, and the names of jobs that
 * are missing. No paths outside this repository, no counts of anything a
 * visitor could not guess, no configuration.
 */
export const dynamic = 'force-dynamic';

const STATUS_FILE =
  process.env.NC_STATUS_PATH || '/var/www/nexuscut/scripts/error-watch-status.json';

// The watcher runs every 30 minutes. Two hours allows four missed runs before
// this calls it stopped, so a slow tick does not raise an alarm, but a dead
// crontab does before the nightly backup is missed a second time.
const WATCHER_MAX_AGE_MS = 2 * 60 * 60 * 1000;
// Matches the watcher's own threshold: one missed night, plus the slack that
// keeps a late run from flapping.
const BACKUP_MAX_AGE_MS = 24 * 60 * 60 * 1000;

// Checkout cannot start without a working live secret key, and an expired or
// revoked key fails only when a customer reaches the paywall. Probe Stripe
// through a short in-memory cache so the public status endpoint stays cheap
// while a broken key still turns this check into a problem.
const STRIPE_CHECK_TTL_MS = 10 * 60 * 1000;
const STRIPE_PROBE_TIMEOUT_MS = 5000;

type StripeCheck = {
  at: number;
  configured: boolean;
  ok: boolean;
  errorType: string | null;
  statusCode: number | null;
};

let stripeCache: StripeCheck | null = null;

async function checkStripeKey(): Promise<StripeCheck> {
  const now = Date.now();
  if (stripeCache && now - stripeCache.at < STRIPE_CHECK_TTL_MS) return stripeCache;

  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    stripeCache = { at: now, configured: false, ok: false, errorType: 'missing_key', statusCode: null };
    return stripeCache;
  }

  try {
    const stripe = new Stripe(key, {
      apiVersion: '2026-06-24.dahlia',
      maxNetworkRetries: 0,
      timeout: STRIPE_PROBE_TIMEOUT_MS,
    });
    await stripe.balance.retrieve();
    stripeCache = { at: now, configured: true, ok: true, errorType: null, statusCode: null };
  } catch (error) {
    // Name the failure class only: Stripe errors can echo masked key details.
    const failure = error as { type?: unknown; code?: unknown; statusCode?: unknown };
    const errorType =
      typeof failure.type === 'string'
        ? failure.type
        : typeof failure.code === 'string'
          ? failure.code
          : 'stripe_error';
    stripeCache = {
      at: now,
      configured: true,
      ok: false,
      errorType,
      statusCode: typeof failure.statusCode === 'number' ? failure.statusCode : null,
    };
  }
  return stripeCache;
}

type Stored = {
  writtenAt?: unknown;
  status?: unknown;
  cron?: { ok?: unknown; missing?: unknown };
  backup?: { lastUploadAt?: unknown; fresh?: unknown };
  heartbeat?: { configured?: unknown; ok?: unknown; status?: unknown; lastAttemptAt?: unknown };
  problems?: unknown;
};

function ageSeconds(iso: unknown): number | null {
  if (typeof iso !== 'string') return null;
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return null;
  return Math.round((Date.now() - at) / 1000);
}

function reply(body: Record<string, unknown>) {
  return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });
}

export async function GET() {
  let raw: string;
  try {
    raw = await readFile(STATUS_FILE, 'utf-8');
  } catch {
    // A missing stamp is not "no news": it means the watcher has never reported,
    // which is the same failure as one that stopped.
    return reply({
      status: 'problem',
      reason: 'The server watcher has never written a status file, so nothing on the server is reporting.',
      checkedAt: new Date().toISOString(),
    });
  }

  let stored: Stored;
  try {
    stored = JSON.parse(raw) as Stored;
  } catch {
    return reply({
      status: 'problem',
      reason: 'The status file is not valid JSON, so the watcher is not writing it correctly.',
      checkedAt: new Date().toISOString(),
    });
  }

  const watcherAge = ageSeconds(stored.writtenAt);
  const watcherStale = watcherAge === null || watcherAge * 1000 > WATCHER_MAX_AGE_MS;
  const backupAge = ageSeconds(stored.backup?.lastUploadAt);
  const backupStale = backupAge === null || backupAge * 1000 > BACKUP_MAX_AGE_MS;
  const cronOk = stored.cron?.ok === true;
  const missing = Array.isArray(stored.cron?.missing) ? (stored.cron?.missing as string[]) : [];
  const reported = Array.isArray(stored.problems) ? (stored.problems as string[]) : [];

  const stripeCheck = await checkStripeKey();
  const reasons: string[] = [];
  if (!stripeCheck.ok) {
    reasons.push(
      !stripeCheck.configured
        ? 'STRIPE_SECRET_KEY is not set, so checkout cannot start.'
        : `Stripe rejected the live secret key (${stripeCheck.errorType}${stripeCheck.statusCode ? `, HTTP ${stripeCheck.statusCode}` : ''}). Checkout cannot start until STRIPE_SECRET_KEY is updated on the server.`
    );
  }
  if (watcherStale) {
    reasons.push(
      watcherAge === null
        ? 'The watcher has never reported a run, so its crontab entry may be missing.'
        : `The watcher last ran ${Math.round(watcherAge / 60)} minutes ago, so cron on the server has stopped.`
    );
  }
  if (!cronOk) {
    reasons.push(
      missing.length
        ? `Backup job not scheduled: ${missing.join(', ')}.`
        : 'The backup crontab could not be read.'
    );
  }
  if (backupStale) {
    reasons.push(
      backupAge === null
        ? 'No successful backup upload has ever been recorded.'
        : `The newest backup upload is ${Math.round(backupAge / 3600)} hours old.`
    );
  }
  for (const problem of reported) reasons.push(problem);

  return reply({
    status: reasons.length === 0 ? 'ok' : 'problem',
    reason: reasons[0] ?? null,
    reasons,
    checkedAt: new Date().toISOString(),
    watcher: { lastRunAt: stored.writtenAt ?? null, ageSeconds: watcherAge, stale: watcherStale },
    backup: { lastUploadAt: stored.backup?.lastUploadAt ?? null, ageSeconds: backupAge, stale: backupStale },
    cron: { ok: cronOk, missing },
    heartbeat: {
      configured: stored.heartbeat?.configured === true,
      ok: stored.heartbeat?.ok === true ? true : stored.heartbeat?.ok === false ? false : null,
      status: typeof stored.heartbeat?.status === 'number' ? stored.heartbeat.status : null,
      lastAttemptAt:
        typeof stored.heartbeat?.lastAttemptAt === 'string' ? stored.heartbeat.lastAttemptAt : null,
    },
    stripe: {
      configured: stripeCheck.configured,
      ok: stripeCheck.ok,
      errorType: stripeCheck.errorType,
      statusCode: stripeCheck.statusCode,
      checkedAt: new Date(stripeCheck.at).toISOString(),
    },
  });
}
