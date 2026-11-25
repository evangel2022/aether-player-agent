/**
 * Time formatting and parsing helpers.
 * Pure functions — no DOM, no globals — so they are unit-testable in node:test.
 */

/**
 * Format a number of seconds as `mm:ss`, or `h:mm:ss` once the value reaches
 * one hour. Invalid, negative and non-finite inputs render as `00:00`.
 *
 * @param {number} seconds
 * @returns {string}
 */
export function fmtTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds + 1e-6);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/**
 * Format a position using fractional seconds for the screenshot filename:
 * `0m05s`, `12m07s`, `1h03m09s`.
 *
 * @param {number} seconds
 * @returns {string}
 */
export function fmtTimecodeShort(seconds) {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const total = Math.floor(safe);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  if (h > 0) return `${h}h${String(m).padStart(2, '0')}m${ss}s`;
  return `${m}m${ss}s`;
}

/**
 * Convert a textual WebVTT/SRT timestamp (`HH:MM:SS,mmm` or `MM:SS.mmm`) to
 * milliseconds. Returns `null` when the input is not a timestamp.
 *
 * @param {string} text
 * @returns {number|null}
 */
export function parseTimestamp(text) {
  const m = String(text).trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[,.](\d{1,3}))?$/);
  if (!m) return null;
  const [, h, mm, ss, ms] = m;
  return (
    Number(h || 0) * 3_600_000 +
    Number(mm) * 60_000 +
    Number(ss) * 1000 +
    Number((ms || '0').padEnd(3, '0'))
  );
}

/**
 * Format milliseconds as a WebVTT timestamp `HH:MM:SS.mmm`.
 *
 * @param {number} ms
 * @returns {string}
 */
export function fmtVttTimestamp(ms) {
  const safe = Number.isFinite(ms) && ms > 0 ? Math.round(ms) : 0;
  const h = Math.floor(safe / 3_600_000);
  const m = Math.floor((safe % 3_600_000) / 60_000);
  const s = Math.floor((safe % 60_000) / 1000);
  const milli = safe % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(milli).padStart(3, '0')}`;
}

/**
 * Convert a SubRip (.srt) document to WebVTT text.
 * - normalises CRLF
 * - replaces `,` with `.` inside cue timing lines
 * - strips the numeric cue counter line SRT emits before each timing line
 * - keeps any existing `WEBVTT` header from being duplicated
 * - tolerates BOMs and stray blank lines
 *
 * @param {string} srt
 * @returns {string}
 */
export function srtToVtt(srt) {
  const text = String(srt ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const blocks = text.split(/\n{2,}/);
  const cues = [];
  for (const raw of blocks) {
    const lines = raw.split('\n').filter((l) => l.trim() !== '');
    if (lines.length === 0) continue;
    if (/^WEBVTT/.test(lines[0])) continue;
    // Drop a leading pure-numeric cue counter.
    if (/^\d+$/.test(lines[0].trim())) lines.shift();
    if (lines.length === 0) continue;
    const timingIdx = lines.findIndex((l) => l.includes('-->'));
    if (timingIdx === -1) continue;
    const timing = lines[timingIdx].replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
    const body = lines.slice(timingIdx + 1);
    if (body.length === 0) continue;
    cues.push([timing, ...body].join('\n'));
  }
  return `WEBVTT\n\n${cues.join('\n\n')}${cues.length ? '\n' : ''}`;
}

/**
 * Clamp a number into [min, max]; non-finite input yields `min`.
 *
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/**
 * Compute a stepped seek target that never leaves [0, duration].
 *
 * @param {number} current current position in seconds
 * @param {number} delta delta in seconds (may be negative)
 * @param {number} duration media duration in seconds (may be NaN)
 * @returns {number}
 */
export function seekTarget(current, delta, duration) {
  const base = Number.isFinite(current) ? current : 0;
  const next = base + delta;
  if (!Number.isFinite(duration) || duration <= 0) return Math.max(0, next);
  return clamp(next, 0, duration);
}

/**
 * Split a filename into its stem and lowercase extension.
 *
 * @param {string} name
 * @returns {{ stem: string, ext: string }}
 */
export function splitFileName(name) {
  const clean = String(name ?? '').replace(/^.*[\\/]/, '');
  const dot = clean.lastIndexOf('.');
  if (dot <= 0) return { stem: clean, ext: '' };
  return { stem: clean.slice(0, dot), ext: clean.slice(dot + 1).toLowerCase() };
}
