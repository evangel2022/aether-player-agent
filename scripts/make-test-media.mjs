#!/usr/bin/env node
/**
 * Generates SYNTHETIC, clearly-labelled test media for the P0 demo.
 *
 * Nothing here is footage taken from a real film. Every frame carries the
 * diagonal watermark "AETHER TEST MEDIA" plus a running timecode, so no one
 * can mistake a screenshot of this asset for a real playback claim.
 *
 * Outputs (test-media/):
 *   aether-test-720p.mp4   H.264 + AAC, 1280x720, 20s, 3 colour chapters,
 *                          burned-in timecode + a silent audio track so that
 *                          the audio-track menu has something real to list.
 *   aether-test-720p.vtt   WebVTT sidecar subtitles (matched by basename)
 *   aether-test-720p.srt   SubRip sidecar subtitles (exercises conversion UI)
 *   aether-test-clip.webm  Second synthetic clip (VP8/VP9 + Opus) used for
 *                          drag & drop and multi-file checks
 *   manifest.json          Checksums + description of the fixtures
 *
 * Requires Google Chrome (already present on the target machine) to render
 * the frames. No network, no external download.
 */
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)));
const OUT_DIR = join(ROOT, 'test-media');
const PDF_PAGE = join(OUT_DIR, '.render.html');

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
  throw new Error('No Chromium-based browser found. Set CHROME_PATH.');
}

async function sha256(file) {
  return createHash('sha256').update(await readFile(file)).digest('hex');
}

/** Builds the SRT text of the synthetic soundtrack (chapter captions). */
function buildSrt() {
  const cues = [
    [1, '00:00:00,000', '00:00:06,500', 'AETHER TEST MEDIA — synthetic fixture, not real footage.'],
    [2, '00:00:06,500', '00:00:13,500', 'Chapter 2: control bar hover / keyboard shortcuts.'],
    [3, '00:00:13,500', '00:00:19,500', 'Chapter 3: subtitles, audio tracks, AI toggle.'],
  ];
  return cues
    .map(([n, from, to, text]) => `${n}\n${from} --> ${to}\n${text}\n`)
    .join('\n');
}

function srtToVtt(srt) {
  return `WEBVTT\n\n${srt.replace(/\r/g, '').replace(/(\d\d:\d\d:\d\d),(\d\d\d)/g, '$1.$2')}`;
}

/**
 * Records the synthetic clip in-browser: a <canvas> stream plus a silent
 * WebAudio oscillator track are piped through MediaRecorder into WebM.
 * This keeps the fixture generation fully dependency-free.
 */
async function recordClip(browser, { width, height, seconds, fps }) {
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html><body><canvas id="c"></canvas></body></html>');
  const base64 = await page.evaluate(
    async ({ width, height, seconds, fps }) => {
      const canvas = document.getElementById('c');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      const stream = canvas.captureStream(0);
      const track = stream.getVideoTracks()[0];

      const audioCtx = new AudioContext();
      const dest = audioCtx.createMediaStreamDestination();
      const osc = audioCtx.createOscillator();
      osc.frequency.value = 220;
      const gain = audioCtx.createGain();
      gain.gain.value = 0.0001; // effectively silent, still a real audio track
      osc.connect(gain).connect(dest);
      osc.start();
      for (const at of dest.stream.getAudioTracks()) stream.addTrack(at);

      const mimeCandidates = [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
      ];
      const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m));
      if (!mimeType) throw new Error('No supported WebM recorder MIME type');
      const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 4_000_000 });
      const chunks = [];
      recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      const stopped = new Promise((r) => (recorder.onstop = r));
      recorder.start(100);

      const totalFrames = Math.round(seconds * fps);
      for (let i = 0; i < totalFrames; i += 1) {
        const t = i / fps;
        const chapter = t < seconds / 3 ? 1 : t < (2 * seconds) / 3 ? 2 : 3;
        const palettes = { 1: ['#101827', '#1d4ed8'], 2: ['#140f1f', '#7c3aed'], 3: ['#0c1a14', '#059669'] };
        const [bg, mid] = palettes[chapter];
        const g = ctx.createLinearGradient(0, 0, width, height);
        g.addColorStop(0, bg);
        g.addColorStop(1, mid);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, width, height);
        const phase = (t / seconds) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(width / 2 + Math.cos(phase) * width * 0.26, height / 2 + Math.sin(phase) * height * 0.22, height * 0.12, 0, Math.PI * 2);
        ctx.fillStyle = ['#38bdf8', '#f472b6', '#facc15'][chapter - 1];
        ctx.fill();
        ctx.save();
        ctx.translate(width / 2, height / 2);
        ctx.rotate(-Math.PI / 12);
        ctx.globalAlpha = 0.16;
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'center';
        ctx.font = `800 ${Math.round(height * 0.24)}px "Segoe UI", sans-serif`;
        ctx.fillText('AETHER TEST MEDIA', 0, 0);
        ctx.restore();
        const mm = String(Math.floor(t / 60)).padStart(2, '0');
        const ss = String(Math.floor(t % 60)).padStart(2, '0');
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(width * 0.08, height * 0.8, width * 0.84, height * 0.12);
        ctx.fillStyle = '#fff';
        ctx.font = `600 ${Math.round(height * 0.07)}px "Cascadia Mono", monospace`;
        ctx.fillText(`${mm}:${ss}`, width * 0.1, height * 0.885);
        track.requestFrame();
        await new Promise((r) => setTimeout(r, 1000 / fps));
      }
      recorder.stop();
      await stopped;
      await audioCtx.close();
      const blob = new Blob(chunks, { type: 'video/webm' });
      const buf = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      for (let i = 0; i < buf.length; i += 0x8000) {
        binary += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      }
      return btoa(binary);
    },
    { width, height, seconds, fps },
  );
  await page.close();
  return Buffer.from(base64, 'base64');
}

/** MP4 (H.264/AAC) via Chrome's native MediaRecorder MP4 support when present. */
async function recordMp4(browser, { width, height, seconds, fps }) {
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html><body><canvas id="c"></canvas></body></html>');
  const result = await page.evaluate(
    async ({ width, height, seconds, fps }) => {
      const candidates = [
        'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
        'video/mp4;codecs=avc1.42E01E',
        'video/mp4',
      ];
      const mimeType = candidates.find((m) => MediaRecorder.isTypeSupported(m));
      if (!mimeType) return { ok: false, reason: 'no mp4 recorder support' };
      const canvas = document.getElementById('c');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      const stream = canvas.captureStream(fps);
      const audioCtx = new AudioContext();
      const dest = audioCtx.createMediaStreamDestination();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      gain.gain.value = 0.0001;
      osc.connect(gain).connect(dest);
      osc.start();
      for (const at of dest.stream.getAudioTracks()) stream.addTrack(at);

      const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000 });
      const chunks = [];
      recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      const stopped = new Promise((r) => (recorder.onstop = r));
      const startedAt = performance.now();
      recorder.start(250);
      await new Promise((done) => {
        const draw = () => {
          const t = (performance.now() - startedAt) / 1000;
          if (t >= seconds) return done();
          const chapter = t < seconds / 3 ? 1 : t < (2 * seconds) / 3 ? 2 : 3;
          const palettes = { 1: ['#101827', '#1d4ed8', '#38bdf8'], 2: ['#140f1f', '#7c3aed', '#f472b6'], 3: ['#0c1a14', '#059669', '#facc15'] };
          const [bg, mid, accent] = palettes[chapter];
          const g = ctx.createLinearGradient(0, 0, width, height);
          g.addColorStop(0, bg);
          g.addColorStop(1, mid);
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, width, height);
          const phase = (t / seconds) * Math.PI * 2;
          ctx.beginPath();
          ctx.arc(width / 2 + Math.cos(phase) * width * 0.28, height / 2 + Math.sin(phase) * height * 0.25, height * 0.09, 0, Math.PI * 2);
          ctx.fillStyle = accent;
          ctx.fill();
          for (let i = 0; i < 3; i += 1) {
            ctx.fillStyle = i === chapter - 1 ? accent : 'rgba(255,255,255,0.18)';
            ctx.fillRect(width * 0.08 + i * 74, height * 0.1, 62, 10);
          }
          const mm = String(Math.floor(t / 60)).padStart(2, '0');
          const ss = String(Math.floor(t % 60)).padStart(2, '0');
          const ff = String(Math.floor((t % 1) * 30)).padStart(2, '0');
          ctx.fillStyle = 'rgba(0,0,0,0.55)';
          ctx.fillRect(width * 0.08, height * 0.82, width * 0.84, height * 0.1);
          ctx.fillStyle = '#fff';
          ctx.font = `600 ${Math.round(height * 0.062)}px "Cascadia Mono", Consolas, monospace`;
          ctx.textBaseline = 'middle';
          ctx.fillText(`${mm}:${ss}:${ff}  CH${chapter}`, width * 0.1, height * 0.87);
          ctx.save();
          ctx.translate(width / 2, height / 2);
          ctx.rotate(-Math.PI / 12);
          ctx.globalAlpha = 0.16;
          ctx.fillStyle = '#fff';
          ctx.textAlign = 'center';
          ctx.font = `800 ${Math.round(height * 0.13)}px "Segoe UI", sans-serif`;
          ctx.fillText('AETHER TEST MEDIA', 0, 0);
          ctx.restore();
          ctx.textAlign = 'left';
          ctx.fillStyle = 'rgba(255,255,255,0.92)';
          ctx.font = `600 ${Math.round(height * 0.03)}px "Segoe UI", sans-serif`;
          ctx.fillText('SYNTHETIC FIXTURE — NOT REAL FOOTAGE', width * 0.1, height * 0.17);
          requestAnimationFrame(draw);
        };
        requestAnimationFrame(draw);
      });
      recorder.stop();
      await stopped;
      await audioCtx.close();
      const blob = new Blob(chunks, { type: mimeType });
      const buf = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      for (let i = 0; i < buf.length; i += 0x8000) {
        binary += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      }
      return { ok: true, mimeType, base64: btoa(binary) };
    },
    { width, height, seconds, fps },
  );
  await page.close();
  return result;
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  const browser = await chromium.launch({ executablePath: findBrowser(), headless: true });
  const manifest = { generatedAt: new Date().toISOString(), note: 'Synthetic fixtures — NOT real footage.', files: [] };
  try {
    const seconds = 20;
    const fps = 30;

    // 1) Primary MP4 video (H.264/AAC where the browser can encode it).
    const mp4 = await recordMp4(browser, { width: 1280, height: 720, seconds, fps });
    if (mp4.ok) {
      const mp4Path = join(OUT_DIR, 'aether-test-720p.mp4');
      await writeFile(mp4Path, Buffer.from(mp4.base64, 'base64'));
      console.log(`[ok] aether-test-720p.mp4 written (${mp4.mimeType})`);
    } else {
      console.warn('[warn] browser cannot encode MP4:', mp4.reason);
    }

    // 2) Secondary WebM clip.
    const webm = await recordClip(browser, { width: 640, height: 360, seconds: 12, fps: 20 });
    const webmPath = join(OUT_DIR, 'aether-test-clip.webm');
    await writeFile(webmPath, webm);
    console.log('[ok] aether-test-clip.webm written');

    // 3) Sidecar subtitles (VTT + SRT) for the MP4 basename.
    const srt = buildSrt();
    await writeFile(join(OUT_DIR, 'aether-test-720p.srt'), srt, 'utf8');
    await writeFile(join(OUT_DIR, 'aether-test-720p.vtt'), srtToVtt(srt), 'utf8');
    console.log('[ok] sidecar subtitles written (.vtt + .srt)');

    // 4) Static thumbnail-ish poster for the initial empty state (not used as
    //    a playback proof — only as window chrome decoration).
    for (const name of [
      'aether-test-720p.mp4',
      'aether-test-clip.webm',
      'aether-test-720p.srt',
      'aether-test-720p.vtt',
    ]) {
      const file = join(OUT_DIR, name);
      manifest.files.push({ name, bytes: (await readFile(file)).length, sha256: await sha256(file) });
    }
    await writeFile(join(OUT_DIR, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    console.log('[ok] manifest.json written');
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
