/**
 * The watchdog's Healthchecks ping result is exposed publicly through
 * /api/status. These tests run error-watch.js against a local HTTP stub and a
 * throwaway status/state/log directory, so they need no server access and send
 * no email.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');

const SCRIPT = path.resolve(__dirname, '..', 'error-watch.js');

function runWatcher(pingStatus) {
  return new Promise((resolve, reject) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'error-watch-test-'));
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

    let hits = 0;
    const server = http.createServer((req, res) => {
      hits += 1;
      res.writeHead(pingStatus);
      res.end('test');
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
        ],
        {
          env: { ...process.env, HEALTHCHECKS_PING_URL: `http://127.0.0.1:${port}/ping` },
          stdio: ['ignore', 'ignore', 'pipe'],
        }
      );

      let stderr = '';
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
        try {
          const status = JSON.parse(fs.readFileSync(path.join(tmp, 'status.json'), 'utf-8'));
          resolve({ code, hits, status, stderr });
        } catch (err) {
          reject(err);
        } finally {
          cleanup();
        }
      });
    });
  });
}

test('records a successful Healthchecks ping in the status file', async () => {
  const { code, hits, status } = await runWatcher(200);
  assert.equal(code, 0);
  assert.equal(hits, 1);
  assert.equal(status.status, 'ok');
  assert.equal(status.heartbeat.configured, true);
  assert.equal(status.heartbeat.ok, true);
  assert.equal(status.heartbeat.status, 200);
  assert.match(status.heartbeat.lastAttemptAt, /^\d{4}-\d{2}-\d{2}T/);
});

test('records a failed Healthchecks HTTP status without breaking the run', async () => {
  const { code, hits, status } = await runWatcher(503);
  assert.equal(code, 0);
  assert.equal(hits, 1);
  assert.equal(status.status, 'ok');
  assert.equal(status.heartbeat.configured, true);
  assert.equal(status.heartbeat.ok, false);
  assert.equal(status.heartbeat.status, 503);
  assert.match(status.heartbeat.lastAttemptAt, /^\d{4}-\d{2}-\d{2}T/);
});
