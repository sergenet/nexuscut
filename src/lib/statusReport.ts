/**
 * Building blocks for /api/status, kept free of Next.js and network imports so
 * the report can be tested with a rejected Stripe key and a healthy watcher
 * file, without touching the live server.
 */

// The watcher runs every 30 minutes. Two hours allows four missed runs before
// this calls it stopped, so a slow tick does not raise an alarm, but a dead
// crontab does before the nightly backup is missed a second time.
export const WATCHER_MAX_AGE_MS = 2 * 60 * 60 * 1000;
// Matches the watcher's own threshold: one missed night, plus the slack that
// keeps a late run from flapping.
export const BACKUP_MAX_AGE_MS = 24 * 60 * 60 * 1000;

// Checkout cannot start without a working live secret key, and an expired or
// revoked key fails only when a customer reaches the paywall. Probe Stripe
// through a short in-memory cache so the public status endpoint stays cheap
// while a broken key still turns this check into a problem.
export const STRIPE_CHECK_TTL_MS = 10 * 60 * 1000;

export type StripeCheck = {
  at: number;
  configured: boolean;
  ok: boolean;
  errorType: string | null;
  statusCode: number | null;
};

export type StoredStatus = {
  writtenAt?: unknown;
  status?: unknown;
  cron?: { ok?: unknown; missing?: unknown };
  backup?: { lastUploadAt?: unknown; fresh?: unknown };
  heartbeat?: { configured?: unknown; ok?: unknown; status?: unknown; lastAttemptAt?: unknown };
  problems?: unknown;
};

export type StripeCheckOptions = {
  getKey: () => string | undefined;
  probe: (key: string) => Promise<unknown>;
  now?: () => number;
};

/** A Stripe failure as a class name and HTTP status, never key material. */
export function interpretStripeFailure(error: unknown): { errorType: string; statusCode: number | null } {
  const failure = (error ?? {}) as { type?: unknown; code?: unknown; statusCode?: unknown };
  return {
    errorType:
      typeof failure.type === 'string'
        ? failure.type
        : typeof failure.code === 'string'
          ? failure.code
          : 'stripe_error',
    statusCode: typeof failure.statusCode === 'number' ? failure.statusCode : null,
  };
}

/**
 * Probe the live Stripe secret key on demand, cached briefly so a public status
 * read does not call Stripe every time.
 */
export function createStripeKeyChecker(options: StripeCheckOptions): () => Promise<StripeCheck> {
  const now = options.now ?? Date.now;
  let cache: StripeCheck | null = null;

  return async function checkStripeKey(): Promise<StripeCheck> {
    const at = now();
    if (cache && at - cache.at < STRIPE_CHECK_TTL_MS) return cache;

    const key = options.getKey();
    if (!key) {
      cache = { at, configured: false, ok: false, errorType: 'missing_key', statusCode: null };
      return cache;
    }

    try {
      await options.probe(key);
      cache = { at, configured: true, ok: true, errorType: null, statusCode: null };
    } catch (error) {
      const { errorType, statusCode } = interpretStripeFailure(error);
      cache = { at, configured: true, ok: false, errorType, statusCode };
    }
    return cache;
  };
}

function ageSeconds(iso: unknown, nowMs: number): number | null {
  if (typeof iso !== 'string') return null;
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return null;
  return Math.round((nowMs - at) / 1000);
}

/** Assemble the public /api/status payload from the watcher file and Stripe check. */
export function buildStatusPayload(
  stored: StoredStatus,
  stripeCheck: StripeCheck,
  nowMs: number = Date.now()
): Record<string, unknown> {
  const watcherAge = ageSeconds(stored.writtenAt, nowMs);
  const watcherStale = watcherAge === null || watcherAge * 1000 > WATCHER_MAX_AGE_MS;
  const backupAge = ageSeconds(stored.backup?.lastUploadAt, nowMs);
  const backupStale = backupAge === null || backupAge * 1000 > BACKUP_MAX_AGE_MS;
  const cronOk = stored.cron?.ok === true;
  const missing = Array.isArray(stored.cron?.missing) ? (stored.cron?.missing as string[]) : [];
  const reported = Array.isArray(stored.problems) ? (stored.problems as string[]) : [];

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

  return {
    status: reasons.length === 0 ? 'ok' : 'problem',
    reason: reasons[0] ?? null,
    reasons,
    checkedAt: new Date(nowMs).toISOString(),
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
  };
}
