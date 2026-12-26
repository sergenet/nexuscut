#!/usr/bin/env node
/**
 * scripts/submit-indexnow.mjs
 * Fetches https://nexuscut.io/sitemap.xml and submits every URL to IndexNow
 * (Bing, ChatGPT Search / OAI-SearchBot, DuckDuckGo, Yahoo, Copilot, Yandex).
 */
const HOST = 'nexuscut.io';
const KEY = 'nxc8f4a2e9b1d7c3056a4f8e2b9d1c7a3e';
const KEY_LOCATION = `https://${HOST}/${KEY}.txt`;
const SITEMAP_URL = `https://${HOST}/sitemap.xml`;

async function main() {
  const keyResp = await fetch(KEY_LOCATION);
  const keyText = (await keyResp.text()).trim();
  if (!keyResp.ok || keyText !== KEY) {
    throw new Error(`Key verification failed at ${KEY_LOCATION}: HTTP ${keyResp.status}`);
  }
  console.log(`Verified IndexNow key at ${KEY_LOCATION}`);

  const smResp = await fetch(SITEMAP_URL);
  if (!smResp.ok) throw new Error(`Failed to fetch ${SITEMAP_URL}: HTTP ${smResp.status}`);
  const xml = await smResp.text();
  const urls = Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g), (m) => m[1].trim());
  const uniqueUrls = Array.from(new Set([...urls, `https://${HOST}/llms.txt`]));
  console.log(`Collected ${uniqueUrls.length} URLs from sitemap.xml (+ llms.txt)`);

  const payload = {
    host: HOST,
    key: KEY,
    keyLocation: KEY_LOCATION,
    urlList: uniqueUrls,
  };

  const resp = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload),
  });
  const body = await resp.text();
  console.log(`IndexNow response: HTTP ${resp.status} ${body || '(accepted)'}`);
  if (resp.status !== 200 && resp.status !== 202) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
