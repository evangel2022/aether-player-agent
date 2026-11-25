/**
 * Shared harness for the Aether Player Agent E2E suites.
 *
 * - boots the real static server from scripts/serve.mjs
 * - launches the locally installed Chrome through playwright-core
 *   (no browser download; set CHROME_PATH to override)
 * - records console errors, page errors and every request
 * - writes a machine-readable result table to test-artifacts/e2e-results.json
 */
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createStaticServer } from '../../../scripts/serve.mjs';

export const ROOT = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
export const ARTIFACTS = join(ROOT, 'test-artifacts');
export const SCREENSHOTS = join(ROOT, 'screenshots');
export const FIXTURES = join(ROOT, 'test-media');

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);

export function findBrowser() {
  for (const candidate of CHROME_CANDIDATES) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error('No Chromium browser found; set CHROME_PATH.');
}

/**
 * @param {{ port?: number }} [opts]
 * @returns {Promise<{ origin: string, close: () => Promise<void> }>}
 */
export async function startServer(opts = {}) {
  const server = createStaticServer(ROOT);
  await new Promise((resolveListen) => server.listen(opts.port ?? 0, '127.0.0.1', resolveListen));
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise((done) => server.close(() => done())),
  };
}

/**
 * @typedef {Object} Harness
 * @property {string} origin
 * @property {import('playwright-core').Browser} browser
 * @property {Array<{ type: string, text: string }>} consoleMessages
 * @property {Array<{ message: string, stack?: string }>} pageErrors
 * @property {Array<{ url: string, status?: number, failure?: string, resourceType?: string }>} requests
 * @property {(name?: string, size?: {width:number,height:number}) => Promise<import('playwright-core').Page>} newPage
 * @property {() => Promise<void>} close
 */

/**
 * @param {{ headless?: boolean, viewport?: {width:number,height:number}, port?: number }} [opts]
 * @returns {Promise<Harness>}
 */
export async function startHarness(opts = {}) {
  await mkdir(ARTIFACTS, { recursive: true });
  await mkdir(SCREENSHOTS, { recursive: true });
  const server = await startServer({ port: opts.port });
  const browser = await chromium.launch({
    executablePath: findBrowser(),
    headless: opts.headless ?? true,
    // Belt and braces: on Windows a stray helper process must not outlive the run.
    handleSIGINT: true,
    handleSIGTERM: true,
    handleSIGHUP: true,
  });
  /** Track every harness so a suite-level `after` can force-close them. */
  LIVE_BROWSERS.add(browser);

  /** @type {Harness} */
  const harness = {
    origin: server.origin,
    browser,
    consoleMessages: [],
    pageErrors: [],
    requests: [],
    async newPage(_name = 'page', size = opts.viewport ?? { width: 1280, height: 800 }) {
      const context = await browser.newContext({
        viewport: size,
        acceptDownloads: true,
        deviceScaleFactor: 1,
        locale: 'zh-CN',
        reducedMotion: 'no-preference',
      });
      const page = await context.newPage();
      page.on('console', (msg) => {
        if (msg.type() === 'error' || msg.type() === 'warning') {
          harness.consoleMessages.push({ type: msg.type(), text: msg.text() });
        }
      });
      page.on('pageerror', (err) => {
        harness.pageErrors.push({ message: err.message, stack: err.stack });
      });
      page.on('response', (res) => {
        harness.requests.push({ url: res.url(), status: res.status(), resourceType: res.request().resourceType() });
      });
      page.on('requestfailed', (req) => {
        harness.requests.push({ url: req.url(), failure: req.failure()?.errorText, resourceType: req.resourceType() });
      });
      await page.goto(`${server.origin}/`, { waitUntil: 'load' });
      await page.waitForFunction(() => Boolean(window.__aether), null, { timeout: 15_000 });
      return page;
    },
    async close() {
      LIVE_BROWSERS.delete(browser);
      try {
        await browser.close();
      } catch {
        /* already gone */
      }
      await server.close();
    },
  };
  return harness;
}

const LIVE_BROWSERS = new Set();

/** Close every browser a suite may have left open. Safe to call twice. */
export async function closeAllBrowsers() {
  for (const browser of [...LIVE_BROWSERS]) {
    LIVE_BROWSERS.delete(browser);
    try {
      await browser.close();
    } catch {
      /* ignore */
    }
  }
}

/** @param {import('playwright-core').Page} page */
export function appState(page) {
  return page.evaluate(() => window.__aether.state);
}

/** Wait until playback has really advanced by `seconds` of wall time. */
export async function waitProgress(page, fromTime, seconds = 1, timeout = 15_000) {
  await page.waitForFunction(
    ({ from, target }) => window.__aether.state.currentTime >= from + target,
    { from: fromTime, target: seconds },
    { timeout },
  );
}

/** Load the bundled synthetic fixture through the empty-state button. */
export async function loadSample(page) {
  await page.click('#btnLoadSample');
  await page.waitForFunction(() => window.__aether.state.hasMedia, null, { timeout: 20_000 });
  await page.waitForTimeout(400);
}

/** @param {import('playwright-core').Page} page @param {string} file */
export async function loadFixtureFile(page, file) {
  await page.setInputFiles('#fileMedia', join(FIXTURES, file));
  await page.waitForFunction(() => window.__aether.state.hasMedia, null, { timeout: 20_000 });
  await page.waitForTimeout(400);
}

/** @param {import('playwright-core').Page} page @param {string} file */
export async function loadSubtitleFile(page, file) {
  await page.setInputFiles('#fileSubtitle', join(FIXTURES, file));
  await page.waitForFunction(() => window.__aether.state.subtitles.loaded, null, { timeout: 10_000 });
}

/** Centre point of an element, for real pointer movement. */
export async function centreOf(page, selector) {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`no bounding box for ${selector}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Small PNG inspector (Pillow via the bundled runtime is avoided; pure Node). */
export async function pngInfo(path) {
  const buf = await readFile(path);
  const signature = buf.subarray(0, 8).toString('hex');
  const isPng = signature === '89504e470d0a1a0a';
  const width = isPng ? buf.readUInt32BE(16) : 0;
  const height = isPng ? buf.readUInt32BE(20) : 0;
  return { isPng, width, height, bytes: buf.length };
}

/**
 * Accumulates PASS/FAIL rows for the machine-readable report.
 */
export class Results {
  constructor(suite) {
    this.suite = suite;
    this.rows = [];
    this.startedAt = new Date().toISOString();
  }

  /**
   * @param {string} id requirement id, e.g. player-core: playback-controls
   * @param {string} check short human label
   * @param {{ ok: boolean, expected?: string, actual?: string, evidence?: string, notes?: string }} info
   */
  record(id, check, info) {
    this.rows.push({
      suite: this.suite,
      requirement: id,
      check,
      status: info.ok ? 'PASS' : 'FAIL',
      expected: info.expected ?? '',
      actual: info.actual ?? '',
      evidence: info.evidence ?? '',
      notes: info.notes ?? '',
    });
    return info.ok;
  }

  /** @param {string} id @param {string} check @param {string} reason */
  block(id, check, reason) {
    this.rows.push({ suite: this.suite, requirement: id, check, status: 'BLOCKED', expected: '', actual: reason, evidence: '', notes: '' });
  }

  async flush() {
    const file = join(ARTIFACTS, 'e2e-results.json');
    let existing = { suites: [] };
    try {
      existing = JSON.parse(await readFile(file, 'utf8'));
    } catch {
      /* first write */
    }
    const suites = (existing.suites || []).filter((s) => s.suite !== this.suite);
    suites.push({ suite: this.suite, startedAt: this.startedAt, finishedAt: new Date().toISOString(), rows: this.rows });
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, `${JSON.stringify({ generatedAt: new Date().toISOString(), suites }, null, 2)}\n`, 'utf8');
  }
}
