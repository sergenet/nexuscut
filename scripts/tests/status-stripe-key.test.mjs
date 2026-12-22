/**
 * A rejected or expired Stripe secret key is invisible until a customer reaches
 * the paywall. /api/status turns that into a "problem" so the daily
 * live-version check fails loudly. These tests drive the same status-report
 * builder the route uses with a failing key probe and a healthy watcher file,
 * so they need no Stripe network call and no server access.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStatusPayload, createStripeKeyChecker } from '../../src/lib/statusReport.ts';

function healthyWatcherFile(now) {
  return {
    writtenAt: new Date(now - 60_000).toISOString(),
    status: 'ok',
    cron: { ok: true, missing: [] },
    backup: { lastUploadAt: new Date(now - 60 * 60_000).toISOString(), fresh: true },
    heartbeat: {
      configured: true,
      ok: true,
      status: 200,
      lastAttemptAt: new Date(now - 60_000).toISOString(),
    },
  };
}

test('reports a problem when Stripe rejects the secret key', async () => {
  const now = Date.now();
  const checkStripeKey = createStripeKeyChecker({
    getKey: () => 'sk_live_rejected_key',
    probe: async () => {
      const error = new Error('Invalid API Key provided');
      error.type = 'StripeAuthenticationError';
      error.statusCode = 401;
      throw error;
    },
    now: () => now,
  });

  const stripeCheck = await checkStripeKey();
  const payload = buildStatusPayload(healthyWatcherFile(now), stripeCheck, now);

  assert.equal(stripeCheck.configured, true);
  assert.equal(stripeCheck.ok, false);
  assert.equal(stripeCheck.errorType, 'StripeAuthenticationError');
  assert.equal(stripeCheck.statusCode, 401);

  assert.equal(payload.status, 'problem');
  assert.equal(payload.stripe.ok, false);
  assert.equal(payload.stripe.statusCode, 401);
  assert.match(payload.reason, /Stripe rejected the live secret key/);
  assert.match(payload.reason, /StripeAuthenticationError, HTTP 401/);
  // The watcher, backup and cron checks are healthy, so Stripe is the only reason.
  assert.equal(payload.watcher.stale, false);
  assert.equal(payload.backup.stale, false);
  assert.equal(payload.cron.ok, true);
  assert.equal(payload.reasons.length, 1);
});

test('reports ok when Stripe accepts the secret key and the watcher is healthy', async () => {
  const now = Date.now();
  const checkStripeKey = createStripeKeyChecker({
    getKey: () => 'sk_live_good_key',
    probe: async () => ({ available: [] }),
    now: () => now,
  });

  const payload = buildStatusPayload(healthyWatcherFile(now), await checkStripeKey(), now);

  assert.equal(payload.status, 'ok');
  assert.equal(payload.stripe.configured, true);
  assert.equal(payload.stripe.ok, true);
  assert.equal(payload.stripe.errorType, null);
  assert.equal(payload.reason, null);
  assert.deepEqual(payload.reasons, []);
});

test('reports a problem when STRIPE_SECRET_KEY is missing', async () => {
  const now = Date.now();
  const checkStripeKey = createStripeKeyChecker({
    getKey: () => undefined,
    probe: async () => {
      throw new Error('probe should not run without a key');
    },
    now: () => now,
  });

  const payload = buildStatusPayload(healthyWatcherFile(now), await checkStripeKey(), now);

  assert.equal(payload.status, 'problem');
  assert.equal(payload.stripe.configured, false);
  assert.equal(payload.stripe.ok, false);
  assert.equal(payload.stripe.errorType, 'missing_key');
  assert.match(payload.reason, /STRIPE_SECRET_KEY is not set/);
});
