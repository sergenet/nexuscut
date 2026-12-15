[![CI](https://github.com/sergenet/nexuscut/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/sergenet/nexuscut/actions/workflows/ci.yml)

# NexusCut

Browser-based video editor and marketing site for [nexuscut.io](https://nexuscut.io) — a
short-form editing tool for creators repurposing long footage into TikTok, YouTube Shorts
and Instagram Reels.

Two things live in this repository:

- **`/` (this app)** — the Next.js site at `nexuscut.io`: the editor, the marketing and SEO
  pages, the academy and blog, and the API routes that handle auth, billing and export.
- **[`mobile/`](mobile/)** — the Expo/React Native app, shipped separately to the stores.

Production is a single VPS running the Next.js standalone build behind PM2. There is no
Vercel deployment.

## Stack

| Layer | Choice |
|---|---|
| Framework | Next.js 16 (App Router, `output: 'standalone'`), React 19 |
| Language | TypeScript 5, strict |
| Styling | Tailwind CSS 3 |
| Client state | Zustand |
| Database | SQLite via Prisma 5 |
| Payments | Stripe (subscriptions) + RevenueCat (mobile IAP) |
| Email | SMTP via Nodemailer |
| AI / media | OpenAI, Pexels, ffmpeg (`ffmpeg-static`) in the export worker |

## Getting started

Requires **Node 24** — the version CI builds on — and a `.env` in the repo root.

```bash
npm install     # also runs `prisma generate && prisma db push` (postinstall)
npm run dev     # http://localhost:3000
```

`npm install` is not incidental: `postinstall` pushes the Prisma schema into whatever
`DATABASE_URL` points at, which is how a fresh checkout gets a usable database.

Other commands:

| Command | Purpose |
|---|---|
| `npm run dev` | Development server |
| `npm run build` | Production build (does **not** ignore type errors) |
| `npm start` | Serve the built app with `node server.js` |
| `npm run lint` | ESLint — separate from the build since Next 16 |
| `npm run migrate:creator-tier` | One-off creator tier migration |

## Environment

Every value is read through `process.env`; nothing is committed. Grouped by what breaks
without them:

| Group | Variables |
|---|---|
| Core | `NEXT_PUBLIC_APP_URL`, `DATABASE_URL`, `NODE_ENV` |
| Stripe | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_{CREATOR,PRO,PRO_PLUS,AGENCY}_PRICE_ID`, and the matching `NEXT_PUBLIC_*` price IDs |
| Email | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_TLS_SERVERNAME`, `ADMIN_EMAIL`, `FEEDBACK_TO` |
| AI / media | `OPENAI_API_KEY`, `PEXELS_API_KEY` |
| Marketing | `NEXT_PUBLIC_META_PIXEL_ID`, `META_CONVERSIONS_ACCESS_TOKEN`, `NEXT_PUBLIC_ADSENSE_CLIENT`, `NEXT_PUBLIC_ADSENSE_SLOT_{FOOTER,ARTICLE}` |
| Mobile | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `REVENUECAT_WEBHOOK_TOKEN` |
| Deploy | `DEPLOYED_COMMIT` — injected by the publish script, never set by hand |

The mobile app has its own [`mobile/.env.example`](mobile/.env.example).

## Layout

```
src/app/          routes: marketing pages, /editor, /blog, /academy, /compare, /tools,
                  /admin, and the /api route handlers
src/components/   UI, including Editor/Timeline
src/lib/          auth, prisma client, blog + academy data, entitlements, SEO helpers
src/pages/api/    legacy Pages Router API routes (export, export-allowance)
prisma/           schema.prisma — User, Project, Purchase, Affiliate, BrandKit, SoroDraft…
scripts/          ops and test harnesses (see below)
mobile/           Expo app — separate package.json, not part of this build
```

`src/app/sitemap.ts` is the index of public URLs and revalidates every 60 seconds so
publishing a blog post from the admin panel changes it without a rebuild. **New public
pages and tools must be added there**, or they will not be indexed (see [`AGENTS.md`](AGENTS.md)).

## CI and deployment

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on every push to `main` and every
pull request: `npm ci` → `npm test` → `prisma generate` → `next typegen` → `tsc --noEmit` → `npm run build`.
It builds against a throwaway SQLite file and placeholder API keys, so a green run never
needs a real secret.

Publishing is manual and separate from pushing:

```bash
python deploy_vps_update.py               # publish HEAD
python deploy_vps_update.py --check-live  # report what is live now
```

The script tars the files the server needs (`src`, `package.json`, `next.config.mjs`,
`prisma/schema.prisma`, and the explicitly listed `public/` media), uploads over SSH,
rebuilds, restarts PM2, then reads `/api/version` until it reports the commit it just sent.
Only then does it move the `live` tag. Static files under `public/` are **not** shipped
wholesale — anything a page references has to be added to `DEPLOYED_STATIC_ASSETS` or it
will work locally and 404 live.

[`.github/workflows/live-version.yml`](.github/workflows/live-version.yml) checks the site
daily and right after each publish — when the `live` tag moves — via
[`scripts/check-live-version.sh`](scripts/check-live-version.sh):
that the homepage, `/pricing` and the auth/export endpoints answer with real content, and
that the live commit matches the `live` tag. A mismatch means the site fell behind its last
publish — usually a failed restart.

It also reads [`/api/status`](src/app/api/status/route.ts), which serves the backup heartbeat
that `error-watch.js` writes every half hour. That is the one check the server cannot make
about itself: every backup alert lives in the same crontab, so a wiped crontab silences them
all at once, and a quiet server looks exactly like a stopped one. A stale heartbeat there
means cron has stopped on the VPS.

That GitHub check is not enough on its own, because GitHub disables scheduled workflows
after 60 days without repository activity — a quiet repository would stop watching. An
external monitor removes both dependencies. Configure it as a **keyword** monitor against
`https://nexuscut.io/api/status`:

| Setting | Value |
|---|---|
| Type | Keyword ("exists") |
| Keyword | `"status":"ok"` |
| Interval | 5 minutes |
| Alert | the owner's email |

A keyword check rather than a plain 200, for the same reason the endpoint answers 200 while
reporting a problem: the status code says the site is up, and the keyword says the backups
are.

[`scripts/create-uptimerobot-monitor.py`](scripts/create-uptimerobot-monitor.py) creates that
monitor from `UPTIMEROBOT_API_KEY` in `.env` (a main API key: Integrations & API → API). It is
idempotent — an existing monitor for the URL is reported, not duplicated — and it waits for the
first check, so "created" is never mistaken for "answering":

```bash
python3 scripts/create-uptimerobot-monitor.py            # create, then confirm it reports up
python3 scripts/create-uptimerobot-monitor.py --status   # report the current state
```

A monitor can only see the site, though; it cannot see whether the watcher still runs, because
the watcher is the thing that writes `/api/status`. So `error-watch.js` also pings a
Healthchecks.io check on every run, when one is configured:

| Variable | Where | Value |
|---|---|---|
| `HEALTHCHECKS_PING_URL` | `/var/www/nexuscut/.env` and locally | the check's ping URL, e.g. `https://hc-ping.com/<uuid>` |

Unset means off and the run carries on normally. The alarm is the *absence* of a ping: if cron
dies, nothing calls the URL, and Healthchecks alerts on the gap — an alert no wiped crontab can
silence, and one that does not depend on GitHub's schedule. The result of the most recent ping
(`configured`, `ok`, the HTTP `status`, and `lastAttemptAt`) is also written to the watcher's
status file and returned as `heartbeat` by `/api/status`.

CI deliberately knows nothing about the server's crontab. That check needs the crontab and
the backup copies, both of which live on the VPS, and a GitHub-side version would have to
hold the root password to see either. It runs on the server instead, inside
[`scripts/error-watch.js`](scripts/error-watch.js) — see *Operational scripts* below.

## Operational scripts

These run from root's crontab on the VPS, not from CI:

| Script | Schedule | Does |
|---|---|---|
| `scripts/db-backup.py` | Nightly | Consistent SQLite snapshot, compressed and uploaded off-server; prunes old copies; `--verify` re-downloads and checks row counts |
| `scripts/db-backup.py --drill` | 1st of Jan / Apr / Jul / Oct, 03:50 UTC | Opens **every** retained copy, integrity-checks each, and emails the result; exits non-zero if any will not restore |
| `scripts/error-watch.js` | Every 30 min | Emails new server errors, filtered of bot noise, capped at one note per 6 hours; also alerts when either backup job is missing from the crontab, or when the nightly upload is more than 24 hours old |
| `scripts/weekly-live-report.js` | Mondays 07:00 UTC | Plain-language note on the live site, emailed only when something needs attention; a healthy week logs a line and sends nothing |
| `scripts/supabase-keepalive.sh` | Every 6 hours | Real query against the mobile database so the free tier does not pause |
| `scripts/newsletter.js` | Paused | Weekly creator newsletter; its Friday cron entry is commented out until there are deliverable subscribers |

## Restoring the database

The database is a single SQLite file, so a restore is a file replacement — there is no SQL
dump to replay and no migration to re-run. `scripts/db-backup.py` snapshots the live file
itself (via SQLite's `.backup`, which is safe while the site is writing), so a copy drops
straight back into place. That is also why nightly copies are the only protection here: the
snapshot is held together with the same file the site reads from.

| Where | Path | Kept |
|---|---|---|
| On the VPS | `/root/nexuscut-db-backups/nexuscut-YYYY-MM-DD.db.gz` | 5 newest |
| Off-server (Namecheap FTP) | `NC_FTP_DIR` from `/root/.nexuscut-backup.env` | 14 newest |

Copies are gzipped SQLite files named by UTC date, so `nexuscut-2026-12-11.db.gz` is the
state of the database at the end of the 11th. Credentials live only in
`/root/.nexuscut-backup.env`, root-only and outside this repo.

**1. Prove a copy is good before touching anything.** `--verify` downloads the newest
*remote* copy, checks it opens, and prints its row counts next to the live table:

```bash
cd /var/www/nexuscut
python3 scripts/db-backup.py --verify   # ends with "VERIFIED: ..." and exit 0
```

A count that differs is expected, not a failure — the copy is from last night, so the live
side has grown. `integrity_check` returning anything but `ok`, or a count of `None`, is the
signal to try the previous day instead.

**2. Restore.** Stopping the app first matters: replacing the file under a running Node
process can leave PM2 serving a database it has already closed handles to.

```bash
cd /var/www/nexuscut
pm2 stop nexuscut

STAMP=2026-12-11                       # the copy you verified
gunzip -c /root/nexuscut-db-backups/nexuscut-$STAMP.db.gz > /tmp/restore.db
sqlite3 /tmp/restore.db "PRAGMA integrity_check;"   # must print ok

mv prisma/dev.db prisma/dev.db.broken-$STAMP       # keep, do not delete yet
cp /tmp/restore.db prisma/dev.db && rm /tmp/restore.db
pm2 start nexuscut
```

`prisma/dev.db` is the path `scripts/db-backup.py` reads, and `DATABASE_URL` in
`/var/www/nexuscut/.env` must point at the same file. Restoring to `/tmp` and checking it
there before the `mv` is deliberate: a half-written file in place is worse than the problem
you are fixing.

**3. Confirm, then clean up.** Sign in, open a project, and check that account and project
pages load. Keep `prisma/dev.db.broken-*` until you are satisfied — it is the only copy of
whatever was written after the last nightly snapshot, and rows can still be salvaged from it
with `sqlite3 prisma/dev.db.broken-$STAMP ".recover"`.

Two things a restore cannot undo. Up to 24 hours of data is lost, so **reconcile purchases
with the Stripe dashboard** for that window; a subscription paid after the snapshot exists in
Stripe but not in the restored database. And if the VPS itself is the casualty, take the
copies from the FTP host instead — `/root/nexuscut-db-backups` went with the machine, and the
three login values in `/root/.nexuscut-backup.env` are all any FTPS client needs.

You should not be learning this for the first time during an outage. `--drill` opens every
retained copy quarterly and emails the result, because the copy that ends up mattering is the
one nobody opened: a truncated upload passes a size check and only fails when it is read.
`--verify` covers last night; the drill covers the whole archive set, including copies from
weeks ago that a restore might have to fall back to.

## Testing

There is no unit test suite. The `.cjs` scripts in `scripts/` are manually run harnesses
against sandboxes — billing lifecycle, Stripe sandbox replay, conversions, tracking,
smart-cut — and require their own credentials. Correctness is otherwise gated by
typecheck and the production build in CI, and by the live checks after each publish.
