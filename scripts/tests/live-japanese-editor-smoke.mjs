#!/usr/bin/env node
/**
 * Reusable live-editor smoke test for Japanese Growth Mode captions.
 *
 * It uploads a Japanese sample clip, runs Growth Mode -> Apply, then checks
 * that Japanese Retention Focus captions:
 *   - contain restored sentence punctuation,
 *   - highlight exactly one word at a time (including suffixes like ます。),
 *   - advance highlighting during playback,
 *   - do not insert ASCII spaces between Japanese tokens,
 *   - wrap 9:16 Japanese captions into at most two lines.
 *
 * Usage:
 *   node scripts/tests/live-japanese-editor-smoke.mjs
 *   LIVE_BASE_URL=https://nexuscut.io JAPANESE_SAMPLE=path/to/clip.mp4 \
 *     node scripts/tests/live-japanese-editor-smoke.mjs
 *
 * Environment:
 *   LIVE_BASE_URL        default https://nexuscut.io
 *   JAPANESE_SAMPLE      default scratch/japanese-sample.mp4
 *   SMOKE_SCREENSHOT     default scratch/live-japanese-highlight.png
 *   CHROME_PATH          optional Chrome/Chromium executable
 *   PLAYWRIGHT_CORE_PATH optional path to playwright-core package
 *
 * playwright-core is resolved from the repo/root install first, then from the
 * local scratch/pw helper install used by the QA scripts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const root = path.resolve(import.meta.dirname, '..', '..');
const require = createRequire(import.meta.url);
const baseUrl = (process.env.LIVE_BASE_URL || 'https://nexuscut.io').replace(/\/+$/, '');
const sample = path.resolve(root, process.env.JAPANESE_SAMPLE || 'scratch/japanese-sample.mp4');
const screenshot = path.resolve(root, process.env.SMOKE_SCREENSHOT || 'scratch/live-japanese-highlight.png');

function fail(message) {
  console.error(`FAIL: ${message}`);
  process.exit(1);
}

function loadPlaywright() {
  const candidates = [
    process.env.PLAYWRIGHT_CORE_PATH,
    path.join(root, 'scratch', 'pw', 'node_modules', 'playwright-core'),
    'playwright-core',
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      const resolved = candidate === 'playwright-core' ? candidate : path.resolve(candidate);
      return require(resolved);
    } catch {
      // Try the next location.
    }
  }
  fail('playwright-core not found. Install it in the repo or scratch/pw, or set PLAYWRIGHT_CORE_PATH.');
}

function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const candidates = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  return candidates.find((candidate) => fs.existsSync(candidate));
}

if (!fs.existsSync(sample)) fail(`Japanese sample clip not found: ${sample} (set JAPANESE_SAMPLE)`);

const { chromium } = loadPlaywright();
const executablePath = chromePath();
const browser = await chromium.launch({
  ...(executablePath ? { executablePath } : {}),
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required'],
});
let exitCode = 0;

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
  const page = await context.newPage();
  page.on('console', (msg) => {
    if (msg.type() === 'error' || msg.type() === 'warning') {
      console.log('[browser]', msg.type(), msg.text().slice(0, 200));
    }
  });

  // Keep the smoke test independent of a logged-in account while still
  // exercising the live Growth Mode UI and backend.
  await page.route('**/api/user/me', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ authenticated: true, email: 'qa@nexuscut.io', isPro: true, planTier: 'pro' }),
  }));
  await page.route('**/api/growth/access', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ authenticated: true, planTier: 'pro' }),
  }));

  await page.goto(`${baseUrl}/editor`, { waitUntil: 'domcontentloaded' });
  const decline = page.getByRole('button', { name: 'Decline' });
  if (await decline.count()) await decline.click({ timeout: 3000 }).catch(() => {});
  await page.getByRole('heading', { name: /NexusCut online video editor/i }).waitFor({ timeout: 20000 });
  await page.getByText('Pro Plan').waitFor({ timeout: 30000 });
  console.log('editor hydrated');
  const declineAfterHydration = page.getByRole('button', { name: 'Decline' });
  if (await declineAfterHydration.count()) await declineAfterHydration.click({ timeout: 3000 }).catch(() => {});

  const fileInput = page.locator('input[type="file"][accept*="video"]').first();
  await fileInput.setInputFiles(sample);
  console.log('uploaded sample clip');
  await page.waitForFunction(() => document.body.innerText.includes('japanese-sample.mp4'), null, { timeout: 15000 });
  console.log('media item visible');

  const mediaItem = page.locator('div.group').filter({ hasText: 'japanese-sample.mp4' }).first();
  await mediaItem.click();
  await page.waitForTimeout(1500);
  console.log('media item clicked');

  await page.getByRole('button', { name: /Growth Mode/i }).first().click();
  await page.getByRole('button', { name: 'Analyze video' }).click();
  console.log('growth analysis started');
  await page.getByRole('button', { name: 'Apply selected Short' }).waitFor({ timeout: 90000 });
  console.log('choose step reached');
  const chooseText = await page.locator('body').innerText();
  console.log('choose excerpt:', chooseText.match(/“([^”]+)”/)?.[1]?.slice(0, 120));
  await page.getByRole('button', { name: 'Apply selected Short' }).click();
  await page.getByRole('button', { name: 'Back to editor' }).waitFor({ timeout: 20000 });
  const successText = await page.locator('body').innerText();
  const statesMatch = successText.match(/(\d+)\s+timed emphasis states/);
  console.log('growth success states:', statesMatch?.[1]);
  await page.getByRole('button', { name: 'Back to editor' }).click();
  await page.waitForTimeout(500);

  const readCanvas = () => page.evaluate(() => {
    const measureLines = (root) => {
      const range = document.createRange();
      range.selectNodeContents(root);
      const lines = [];
      for (const rect of Array.from(range.getClientRects())) {
        if (rect.width <= 0 || rect.height <= 0) continue;
        const center = rect.top + rect.height / 2;
        const line = lines.find((seen) => Math.abs(seen.center - center) <= Math.max(seen.height, rect.height) * 0.35);
        if (line) {
          line.center = (line.center + center) / 2;
          line.height = Math.max(line.height, rect.height);
        } else {
          lines.push({ center, height: rect.height });
        }
      }
      return lines.length;
    };
    const captionEls = Array.from(document.querySelectorAll('.whitespace-pre-wrap.transition-shadow'))
      .filter((el) => /[\u3040-\u30ff\u4e00-\u9fff]/.test(el.innerText || ''));
    return captionEls.map((el) => {
      // The selected-caption toolbar is absolutely positioned inside the same
      // wrapper; measure only the inline text block, not its "Caption" badge.
      const textRoot = el.querySelector(':scope > span.inline-block') || el;
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return {
        text: textRoot.textContent || '',
        lineCount: measureLines(textRoot),
        fontSize: style.fontSize,
        width: Math.round(rect.width),
        maxWidth: style.maxWidth,
        spans: Array.from(textRoot.querySelectorAll('span')).map((s) => ({
          text: s.textContent || '',
          color: getComputedStyle(s).color,
          fontSize: getComputedStyle(s).fontSize,
        })),
      };
    });
  });
  const summarize = (captions) => captions.map((c) => ({
    text: c.text,
    lineCount: c.lineCount,
    fontSize: c.fontSize,
    width: c.width,
    maxWidth: c.maxWidth,
    active: c.spans.filter((s) => s.color === 'rgb(255, 212, 0)').map((s) => ({ text: s.text, fontSize: s.fontSize })),
    allTextJoined: c.spans.map((s) => s.text).join(''),
    hasAsciiSpace: /\s/.test(c.spans.map((s) => s.text).join('')),
  }));

  const canvasAtStart = await readCanvas();
  console.log('caption at start:', JSON.stringify(summarize(canvasAtStart), null, 2));
  fs.mkdirSync(path.dirname(screenshot), { recursive: true });
  await page.screenshot({ path: screenshot.replace(/highlight\.png$/, 'highlight-start.png') });
  const playBtn = page.locator('button[title="Send timeline to beginning"]').locator('xpath=following-sibling::button[1]');
  await playBtn.click();
  await page.waitForTimeout(420);
  const canvasAfter420 = await readCanvas();
  console.log('caption at ~0.4s:', JSON.stringify(summarize(canvasAfter420), null, 2));
  await page.waitForTimeout(7700);
  const videoTime = await page.evaluate(() => {
    const v = document.querySelector('video');
    return v ? { currentTime: v.currentTime, paused: v.paused, duration: v.duration } : null;
  });
  console.log('video state at ~8.1s:', JSON.stringify(videoTime));
  const canvasAt81 = await readCanvas();
  console.log('caption at ~8.1s:', JSON.stringify(summarize(canvasAt81), null, 2));
  await page.screenshot({ path: screenshot });
  console.log('screenshot saved:', screenshot);
  await page.waitForTimeout(2000);
  const canvasAt100 = await readCanvas();
  console.log('caption at ~10.1s:', JSON.stringify(summarize(canvasAt100), null, 2));

  const start = summarize(canvasAtStart)[0];
  const after420 = summarize(canvasAfter420)[0];
  const at81 = summarize(canvasAt81)[0];
  const at100 = summarize(canvasAt100)[0];
  const failures = [];
  if (!start || !start.text.includes('字幕を手で打つのは毎日大変です。')) failures.push('start sentence missing or unpunctuated');
  if (!start || start.active.length !== 1 || start.active[0].text !== '字') failures.push('start highlight is not exactly 字');
  if (!after420 || after420.active.length !== 1 || after420.active[0].text === '字') failures.push('highlight did not advance after 0.4s');
  if (!at81 || !at81.text.includes('立方の動画もすぐに書き出せます。') || at81.active.length !== 1 || at81.active[0].text !== '方') failures.push('expected phrase/active word at 8.1s');
  if (!at100 || at100.active.length !== 1 || at100.active[0].text !== 'ます。') failures.push('suffix ます。 was not highlighted as a single word');
  if ([start, after420, at81, at100].some((c) => !c || c.hasAsciiSpace)) failures.push('caption contains ASCII spaces');
  const samples = [
    ['start', start],
    ['~0.4s', after420],
    ['~8.1s', at81],
    ['~10.1s', at100],
  ];
  for (const [label, caption] of samples) {
    if (!caption || caption.lineCount < 1 || caption.lineCount > 2) {
      failures.push(`9:16 caption at ${label} wrapped to ${caption?.lineCount ?? 0} lines (expected 1-2)`);
    }
  }
  if (failures.length) {
    console.error('FAILURES:', failures);
    exitCode = 1;
  } else {
    console.log(`PASS: live Japanese highlighting, punctuation, suffix, spacing, and 9:16 wrapping verified (max ${Math.max(...samples.map(([, c]) => c.lineCount))} lines).`);
  }
} catch (error) {
  console.error('ERROR:', error?.stack || error);
  exitCode = 2;
} finally {
  await browser.close();
}

process.exit(exitCode);
