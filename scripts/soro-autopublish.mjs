#!/usr/bin/env node
/**
 * scripts/soro-autopublish.mjs
 *
 * Scheduled 2x/week (Tuesdays & Fridays) on the NexusCut VPS:
 *   1. Pulls any new articles from SoroFeedConfig (id='primary') into SoroDraft.
 *   2. Skips/archives any draft whose slug already exists in static blogData.
 *   3. Publishes 1 waiting draft with publishedAt = now (Next.js revalidates /blog & /sitemap.xml in 60s).
 *   4. Pings IndexNow with the newly published blog URL so Bing & ChatGPT Search index it quickly.
 *
 * Usage:
 *   node scripts/soro-autopublish.mjs             # sync + publish 1 post + ping IndexNow
 *   node scripts/soro-autopublish.mjs --dry-run   # preview without modifying DB
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const HOST = 'nexuscut.io';
const INDEXNOW_KEY = 'nxc8f4a2e9b1d7c3056a4f8e2b9d1c7a3e';
const KEY_LOCATION = `https://${HOST}/${INDEXNOW_KEY}.txt`;

function loadEnv() {
  for (const name of ['.env', '.env.local']) {
    const file = path.join(ROOT, name);
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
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

function unwrap(value) {
  return value
    .trim()
    .replace(/^<!\[CDATA\[/, '')
    .replace(/\]\]>$/, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function field(item, tag) {
  const escaped = tag.replace(':', '\\:');
  const match = item.match(new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i'));
  return match ? unwrap(match[1]) : '';
}

function plainText(html) {
  return html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?(<\/\1\s*>|$)/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);
}

function parseSoroRss(xml) {
  const blocks = xml.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi) || [];
  const out = [];
  for (const item of blocks) {
    const title = field(item, 'title');
    const sourceUrl = field(item, 'link') || null;
    const contentHtml = field(item, 'content:encoded') || field(item, 'description');
    if (!title || !contentHtml) continue;
    const sourceGuid =
      field(item, 'guid') ||
      createHash('sha256').update(`${title}|${sourceUrl}|${contentHtml}`).digest('hex');

    let slug = null;
    if (sourceUrl) {
      try {
        slug = new URL(sourceUrl).pathname.split('/').filter(Boolean).pop() || null;
      } catch {}
    }
    if (!slug) slug = slugify(title);

    const rawDate = field(item, 'pubDate') || field(item, 'published');
    const parsedDate = rawDate ? new Date(rawDate) : null;
    out.push({
      sourceGuid,
      title,
      slug,
      sourceUrl,
      excerpt: plainText(contentHtml).slice(0, 280) || null,
      contentHtml,
      publishedAt: parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : null,
    });
  }
  return out;
}

function getStaticSlugs() {
  const slugs = new Set();
  for (const rel of ['src/lib/blogData.ts', 'src/lib/blogGuides2026.ts']) {
    const p = path.join(ROOT, rel);
    if (!fs.existsSync(p)) continue;
    const src = fs.readFileSync(p, 'utf8');
    for (const m of src.matchAll(/\bslug:\s*['"]([^'"]+)['"]/g)) {
      slugs.add(m[1].trim().toLowerCase());
    }
  }
  return slugs;
}

async function pingIndexNow(urls) {
  const resp = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      host: HOST,
      key: INDEXNOW_KEY,
      keyLocation: KEY_LOCATION,
      urlList: urls,
    }),
    signal: AbortSignal.timeout(15000),
  });
  return resp.status;
}

async function main() {
  loadEnv();
  const isDryRun = process.argv.includes('--dry-run');
  const prisma = new PrismaClient();
  const nowIso = new Date().toISOString();
  console.log(`[SoroAutoPublish] Starting at ${nowIso} (dryRun=${isDryRun})`);

  try {
    // 1. Sync latest Soro RSS feed
    const config = await prisma.soroFeedConfig.findUnique({ where: { id: 'primary' } });
    if (config?.feedUrl) {
      try {
        const res = await fetch(config.feedUrl, {
          headers: {
            Accept: 'application/rss+xml, application/xml, text/xml',
            'User-Agent': 'NexusCut RSS draft importer/1.0',
          },
          signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const xml = await res.text();
        if (xml.length > 5 * 1024 * 1024) throw new Error('RSS payload too large');
        const items = parseSoroRss(xml);
        let added = 0;
        if (!isDryRun) {
          for (const item of items) {
            const existing = await prisma.soroDraft.findUnique({
              where: { sourceGuid: item.sourceGuid },
              select: { id: true, status: true },
            });
            if (!existing) {
              await prisma.soroDraft.create({ data: { ...item, status: 'draft' } });
              added++;
            } else if (existing.status === 'draft') {
              await prisma.soroDraft.update({
                where: { id: existing.id },
                data: {
                  title: item.title,
                  slug: item.slug,
                  sourceUrl: item.sourceUrl,
                  excerpt: item.excerpt,
                  contentHtml: item.contentHtml,
                },
              });
            }
          }
        }
        console.log(`[SoroAutoPublish] RSS synced: ${items.length} feed items (${added} new drafts added).`);
      } catch (feedErr) {
        console.warn(`[SoroAutoPublish] RSS sync warning: ${feedErr instanceof Error ? feedErr.message : String(feedErr)}`);
      }
    } else {
      console.log('[SoroAutoPublish] No SoroFeedConfig found; using existing queued drafts.');
    }

    // 2. Deduplicate drafts against static blog slugs & already-published Soro slugs
    const staticSlugs = getStaticSlugs();
    const publishedRows = await prisma.soroDraft.findMany({
      where: { status: 'published' },
      select: { slug: true },
    });
    const usedSlugs = new Set([
      ...staticSlugs,
      ...publishedRows.map((r) => (r.slug || '').trim().toLowerCase()).filter(Boolean),
    ]);

    const drafts = await prisma.soroDraft.findMany({
      where: { status: 'draft' },
      orderBy: [{ importedAt: 'asc' }, { id: 'asc' }],
    });

    let candidate = null;
    for (const draft of drafts) {
      const cleanSlug = (draft.slug || slugify(draft.title || '')).trim().toLowerCase();
      if (!cleanSlug || !draft.title?.trim() || !draft.contentHtml?.trim()) continue;
      if (usedSlugs.has(cleanSlug)) {
        console.log(`[SoroAutoPublish] Archiving duplicate slug: ${cleanSlug}`);
        if (!isDryRun) {
          await prisma.soroDraft.update({
            where: { id: draft.id },
            data: { status: 'archived' },
          });
        }
        continue;
      }
      candidate = { ...draft, cleanSlug };
      break;
    }

    if (!candidate) {
      console.log('[SoroAutoPublish] No unpublished unique drafts remaining in queue.');
      return;
    }

    console.log(`[SoroAutoPublish] Selected draft: "${candidate.title}" -> /blog/${candidate.cleanSlug}`);
    if (isDryRun) return;

    await prisma.soroDraft.update({
      where: { id: candidate.id },
      data: {
        slug: candidate.cleanSlug,
        status: 'published',
        publishedAt: new Date(),
      },
    });

    const postUrl = `https://${HOST}/blog/${candidate.cleanSlug}`;
    console.log(`[SoroAutoPublish] Published: ${postUrl}`);

    // 3. Ping IndexNow so Bing & ChatGPT Search discover the new article right away
    try {
      const status = await pingIndexNow([postUrl, `https://${HOST}/blog`, `https://${HOST}/sitemap.xml`]);
      console.log(`[SoroAutoPublish] IndexNow ping: HTTP ${status}`);
    } catch (pingErr) {
      console.warn(`[SoroAutoPublish] IndexNow ping failed: ${pingErr instanceof Error ? pingErr.message : String(pingErr)}`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('[SoroAutoPublish] Fatal error:', err);
  process.exit(1);
});
