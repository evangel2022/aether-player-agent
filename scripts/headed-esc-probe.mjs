/**
 * Headed-browser check for browser-UI-dependent behaviour.
 *
 * Some interactions are mediated by the browser chrome rather than the page:
 * leaving fullscreen with ESC is the big one. A synthetic (CDP) key event cannot
 * drive that path in headless Chrome, so this probe runs in a *headed* window
 * with Enter/Escape synthesised through Win32 SendInput — a real OS key delivery,
 * the same thing a user does.
 *
 * It is a probe rather than part of the automated suite because it needs an
 * interactive desktop session. Results are appended to
 * `test-artifacts/headed-esc-probe.json`.
 */
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

import { ROOT, findBrowser, startServer } from '../tests/e2e/helpers/harness.mjs';

const OUT = join(ROOT, 'test-artifacts');
const SCRIPT = (mode) => `
$mode = ${Number(mode)}
Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, System.UIntPtr extra);'
$proc = Get-Process chrome | Where-Object { $_.MainWindowHandle -ne 0 } | Sort-Object StartTime -Descending | Select-Object -First 1
if (-not $proc) { Write-Output "NO_WINDOW"; exit 2 }
$shell = New-Object -ComObject WScript.Shell
$activated = $shell.AppActivate($proc.Id)
if (-not $activated) { Write-Output "ACTIVATE_FAILED"; exit 3 }
Start-Sleep -Milliseconds 1200
if ($mode -eq 1) {
  # Enter to satisfy the user-activation requirement, then F to toggle fullscreen.
  [W.U]::keybd_event(0x0D, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 60
  [W.U]::keybd_event(0x0D, 0, 2, [UIntPtr]::Zero); Start-Sleep -Milliseconds 400
}
[W.U]::keybd_event(0x1B, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 60
[W.U]::keybd_event(0x1B, 0, 2, [UIntPtr]::Zero)
Write-Output ("SENT:" + $mode)
`;

function runKeys(mode) {
  return new Promise((resolveRun) => {
    const encoded = Buffer.from(SCRIPT(mode), 'utf16le').toString('base64');
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d.toString()));
    child.stderr.on('data', (d) => (out += d.toString()));
    child.on('close', (code) => resolveRun({ code, out: out.trim().slice(0, 200) }));
  });
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const server = await startServer();
  const browser = await chromium.launch({ executablePath: findBrowser(), headless: false });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const log = [];
  const record = (step, value) => log.push({ step, value, at: new Date().toISOString() });

  try {
    await page.goto(`${server.origin}/`, { waitUntil: 'load' });
    await page.waitForFunction(() => Boolean(window.__aether));
    await page.click('#btnLoadSample');
    await page.waitForFunction(() => window.__aether.state.hasMedia, null, { timeout: 20_000 });
    await page.waitForTimeout(800);

    // 1) Enter fullscreen through the on-screen control.
    await page.click('#btnFullscreen');
    await page.waitForFunction(() => Boolean(document.fullscreenElement), null, { timeout: 5000 });
    record('enter via button', true);

    // 2) Real OS ESC while the browser window is focused.
    const esc1 = await runKeys(0);
    await page.waitForTimeout(1200);
    record('OS ESC exits fullscreen', !(await page.evaluate(() => Boolean(document.fullscreenElement))));
    log.push({ step: 'os-esc-call', value: esc1 });

    // 3) Double-click the picture back into fullscreen (real mouse events from
    //    Playwright are trusted in a headed window).
    await page.mouse.move(640, 240);
    await page.waitForTimeout(200);
    await page.mouse.dblclick(640, 240);
    await page.waitForTimeout(1000);
    record('double-click enters fullscreen', await page.evaluate(() => Boolean(document.fullscreenElement)));

    // 4) Real OS ESC again.
    const esc2 = await runKeys(0);
    await page.waitForTimeout(1200);
    record('OS ESC exits fullscreen (2nd)', !(await page.evaluate(() => Boolean(document.fullscreenElement))));
    log.push({ step: 'os-esc-call-2', value: esc2 });

    // 5) Keyboard F path, with a real Enter first to grant user activation.
    const enterAndF = await runKeys(1);
    await page.waitForTimeout(1200);
    record('Enter+F enters fullscreen', await page.evaluate(() => Boolean(document.fullscreenElement)));
    log.push({ step: 'enter-f-call', value: enterAndF });
    if (await page.evaluate(() => Boolean(document.fullscreenElement))) {
      const esc3 = await runKeys(0);
      await page.waitForTimeout(1200);
      record('OS ESC exits fullscreen (after F)', !(await page.evaluate(() => Boolean(document.fullscreenElement))));
      log.push({ step: 'os-esc-call-3', value: esc3 });
    }
  } catch (err) {
    record('error', String(err && err.message ? err.message : err));
  } finally {
    await writeFile(join(OUT, 'headed-esc-probe.json'), `${JSON.stringify({ headless: false, log }, null, 2)}\n`, 'utf8');
    await browser.close();
    await server.close();
  }
  for (const row of log) console.log(`${row.step}: ${JSON.stringify(row.value)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
