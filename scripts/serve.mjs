#!/usr/bin/env node
/**
 * Minimal static file server for the Aether Player Agent P0 UI demo.
 *
 * Why a server at all? The demo must be able to load subtitle sidecar files
 * (<track src="...">) and keep the ES module graph honest. Browsers refuse
 * <track src> for file:// documents, so the demo is served over HTTP on
 * loopback only. Media files themselves are opened by the user through the
 * file picker / drag & drop and never leave the machine.
 *
 * Options:
 *   --port <n>   Port to listen on (default 5173, falls back to the next free port)
 *   --host <h>   Bind address (default 127.0.0.1)
 *
 * Output: prints the resolved demo URL on stdout as `AETHER_URL=<url>` so the
 * E2E harness and humans can both consume it.
 */
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, isAbsolute, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Normalise a root to a native absolute path without a trailing separator. */
function normalizeRoot(root) {
  return resolve(String(root)).replace(/[\\/]+$/, '');
}

const ROOT = normalizeRoot(fileURLToPath(new URL('../', import.meta.url)));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.vtt': 'text/vtt; charset=utf-8',
  '.srt': 'application/x-subrip; charset=utf-8',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.ogg': 'video/ogg',
  '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.opus': 'audio/ogg',
};

function parseArgs(argv) {
  const out = { port: 5173, host: '127.0.0.1' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--port') out.port = Number(argv[++i]);
    else if (arg === '--host') out.host = argv[++i];
  }
  return out;
}

function safePath(root, urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath.split('?')[0]);
  } catch {
    return null;
  }
  const rel = decoded === '/' ? '/src/index.html' : decoded;
  if (isAbsolute(rel.replace(/^\/+/, '')) && /^[a-zA-Z]:/.test(rel.slice(1))) return null;
  const abs = normalize(join(root, rel));
  // `root` is already normalised; compare with the separator appended so that
  // `C:\app\src\...` cannot escape and `C:\app-evil\...` cannot be mistaken
  // for a child of `C:\app`.
  if (abs !== root && !abs.startsWith(root + sep)) return null;
  return abs;
}
async function fileExists(abs) {
  try {
    return (await stat(abs)).isFile();
  } catch {
    return false;
  }
}

/**
 * Resolve a URL to a file. The demo entry is `src/index.html`; the page's
 * relative references are mirrored in that order first, then the same path is
 * retried under `src/` (which is how the E2E suite independently pulls
 * `test-media/...` fixtures from the app root).
 */
async function resolveTarget(normRoot, urlPath) {
  const direct = safePath(normRoot, urlPath);
  if (!direct) return null;
  if (await fileExists(direct)) return direct;
  const srcFallback = safePath(normRoot, `/src${urlPath.split('?')[0]}`);
  if (srcFallback && (await fileExists(srcFallback))) return srcFallback;
  return null;
}

export function createStaticServer(root = ROOT) {
  const normRoot = normalizeRoot(root);
  return createServer(async (req, res) => {
    const urlPath = req.url || '/';
    const abs = await resolveTarget(normRoot, urlPath);
    if (!abs) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
      return;
    }
    try {
      const info = await stat(abs);
      if (info.isDirectory()) {
        res.writeHead(301, { Location: `${urlPath.replace(/\/?$/, '/')}index.html` }).end();
        return;
      }
      res.writeHead(200, {
        'Content-Type': MIME[extname(abs).toLowerCase()] || 'application/octet-stream',
        'Content-Length': info.size,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      createReadStream(abs).pipe(res);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
    }
  });
}

async function listen(server, host, port) {
  return new Promise((resolveListen, rejectListen) => {
    const onError = (err) => {
      server.off('listening', onListening);
      rejectListen(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolveListen(server.address().port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { port, host } = parseArgs(process.argv.slice(2));
  const server = createStaticServer();
  let actual;
  try {
    actual = await listen(server, host, port);
  } catch (err) {
    if (err.code === 'EADDRINUSE') {
      actual = await listen(server, host, 0);
    } else {
      throw err;
    }
  }
  const url = `http://${host}:${actual}/`;
  console.log(`Aether Player Agent demo served from ${ROOT}`);
  console.log(`AETHER_URL=${url}`);
  const shutdown = () => server.close(() => process.exit(0));
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
