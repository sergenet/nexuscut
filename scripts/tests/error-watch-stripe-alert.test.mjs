/**
 * error-watch.js reads /api/status to learn whether the live Stripe secret key
 * is still accepted. These tests point it at a local stub status endpoint and
 * run with --dry-run, so they need no server access, no Stripe call and no mail.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'error-watch.js');

function runWatcher(statusPayload) {
  return new Promise((resolve, reject) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'error-watch-stripe-test-'));
    fs.writeFileSync(path.join(tmp, 'error.log'), '');
    fs.writeFileSync(
      path.join(tmp, 'db.log'),
      `[DBBackup] ${new Date().toISOString().slice(0, 19)}Z uploaded test-copy\n`
    );
    fs.writeFileSync(
      path.join(tmp, 'crontab'),
      '20 3 * * * cd /var/www/nexuscut && /usr/bin/python3 scripts/db-backup.py >> /var/www/nexuscut/scripts/db-backup.log 2>&1\n' +
        '50 3 1 1,4,7,10 * cd /var/www/nexuscut && /usr/bin/python3 scripts/db-backup.py --drill >> /var/www/nexuscut/scripts/db-backup.log 2>&1\n'
    );

    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(statusPayload));
    });

    const cleanup = () => {
      server.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    };

    server.on('error', (err) => {
      cleanup();
      reject(err);
    });

    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      const child = spawn(
        process.execPath,
        [
          SCRIPT,
          '--dry-run',
          '--log',
          path.join(tmp, 'error.log'),
          '--state',
          path.join(tmp, 'state.json'),
          '--backup-log',
          path.join(tmp, 'db.log'),
          '--crontab',
          path.join(tmp, 'crontab'),
          '--status',
          path.join(tmp, 'status.json'),
          '--live-status-url',
          `http://127.0.0.1:${port}/api/status`,
        ],
        {
          env: { ...process.env, HEALTHCHECKS_PING_URL: '' },
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      );

      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => {
        stdout += chunk;
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk;
      });

      const timer = setTimeout(() => {
        child.kill();
        cleanup();
        reject(new Error(`error-watch.js timed out${stderr ? `: ${stderr}` : ''}`));
      }, 20000);

      child.on('error', (err) => {
        clearTimeout(timer);
        cleanup();
        reject(err);
      });

      child.on('exit', (code) => {
        clearTimeout(timer);
        cleanup();
        resolve({ code, stdout, stderr });
      });
    });
  });
}

test('emails a Stripe key failure reported by the live status endpoint', async () => {
  const { code, stdout, stderr } = await runWatcher({
    status: 'problem',
    reason: 'Stripe rejected the live secret key (StripeAuthenticationError, HTTP 401).',
    stripe: {
      configured: true,
      ok: false,
      errorType: 'StripeAuthenticationError',
      statusCode: 401,
    },
  });

  assert.equal(code, 0, stderr);
  assert.match(stdout, /Subject: NexusCut server problem: 1 error/);
  assert.match(stdout, /Stripe rejected the live secret key \(StripeAuthenticationError, HTTP 401\)/);
  assert.match(stdout, /Checkout cannot start until STRIPE_SECRET_KEY is updated on the server/);
});

test('sends no Stripe alert when the live status endpoint reports a working key', async () => {
  const { code, stdout, stderr } = await runWatcher({
    status: 'ok',
    reason: null,
    stripe: {
      configured: true,
      ok: true,
      errorType: null,
      statusCode: null,
    },
  });

  assert.equal(code, 0, stderr);
  assert.doesNotMatch(stdout, /Stripe rejected the live secret key/);
  assert.match(stdout, /nothing to report/);
});
