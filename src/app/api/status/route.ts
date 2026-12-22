import { readFile } from 'node:fs/promises';
import { NextResponse } from 'next/server';
import Stripe from 'stripe';
import {
  buildStatusPayload,
  createStripeKeyChecker,
  type StoredStatus,
} from '@/lib/statusReport';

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

const STRIPE_PROBE_TIMEOUT_MS = 5000;

const checkStripeKey = createStripeKeyChecker({
  getKey: () => process.env.STRIPE_SECRET_KEY,
  probe: async (key) => {
    const stripe = new Stripe(key, {
      apiVersion: '2026-06-24.dahlia',
      maxNetworkRetries: 0,
      timeout: STRIPE_PROBE_TIMEOUT_MS,
    });
    await stripe.balance.retrieve();
  },
});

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

  let stored: StoredStatus;
  try {
    stored = JSON.parse(raw) as StoredStatus;
  } catch {
    return reply({
      status: 'problem',
      reason: 'The status file is not valid JSON, so the watcher is not writing it correctly.',
      checkedAt: new Date().toISOString(),
    });
  }

  const stripeCheck = await checkStripeKey();
  return reply(buildStatusPayload(stored, stripeCheck));
}
