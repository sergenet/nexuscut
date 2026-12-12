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
pull request: `npm ci` → `prisma generate` → `next typegen` → `tsc --noEmit` → `npm run build`.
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
daily and on each push via [`scripts/check-live-version.sh`](scripts/check-live-version.sh):
that the homepage, `/pricing` and the auth/export endpoints answer with real content, and
that the live commit matches the `live` tag. A mismatch means the site fell behind its last
publish — usually a failed restart.

## Operational scripts

These run from root's crontab on the VPS, not from CI:

| Script | Schedule | Does |
|---|---|---|
| `scripts/db-backup.py` | Nightly | Consistent SQLite snapshot, compressed and uploaded off-server; prunes old copies; `--verify` re-downloads and checks row counts |
| `scripts/error-watch.js` | Every 30 min | Emails new server errors, filtered of bot noise, capped at one note per 6 hours |
| `scripts/weekly-live-report.js` | Mondays 07:00 UTC | Plain-language note on the live site, including whether the watcher itself ran |
| `scripts/supabase-keepalive.sh` | Every 6 hours | Real query against the mobile database so the free tier does not pause |
| `scripts/newsletter.js` | Paused | Weekly creator newsletter; its Friday cron entry is commented out until there are deliverable subscribers |

## Testing

There is no unit test suite. The `.cjs` scripts in `scripts/` are manually run harnesses
against sandboxes — billing lifecycle, Stripe sandbox replay, conversions, tracking,
smart-cut — and require their own credentials. Correctness is otherwise gated by
typecheck and the production build in CI, and by the live checks after each publish.
