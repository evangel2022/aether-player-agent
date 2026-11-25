/**
 * Container / codec hints used to decide, BEFORE creating any object URL, whether
 * the platform can plausibly decode a file.
 *
 * Why this exists: Chromium simply paints nothing for containers it cannot demux
 * (RealMedia `.rmvb`, most `.avi`, `.wmv`, …). The user then sees a black stage —
 * or, for files whose audio track survives, "sound but no picture" — with no page
 * error at all. Guessing silently is worse than saying so.
 *
 * Pure module (no DOM) so it is unit-testable.
 */

/** Extension → human container name. */
export const CONTAINER_NAMES = {
  mp4: 'MP4',
  m4v: 'MP4 (M4V)',
  mov: 'QuickTime (MOV)',
  webm: 'WebM',
  ogv: 'Ogg Video',
  ogg: 'Ogg',
  mkv: 'Matroska (MKV)',
  avi: 'AVI',
  wmv: 'Windows Media (WMV)',
  asf: 'Windows Media (ASF)',
  flv: 'Flash Video (FLV)',
  rm: 'RealMedia (RM)',
  rmvb: 'RealMedia (RMVB)',
  ts: 'MPEG Transport Stream (TS)',
  m2ts: 'MPEG Transport Stream (M2TS)',
  vob: 'DVD VOB',
  '3gp': '3GPP',
  mp3: 'MP3',
  m4a: 'M4A (AAC)',
  aac: 'AAC',
  wav: 'WAV',
  flac: 'FLAC',
  opus: 'Opus',
  weba: 'WebM Audio',
};

/**
 * Containers no Chromium build can demux without a remux/transcode step. These are
 * refused up-front with an explanation instead of producing a silent black stage.
 * Matroska is listed as "unsupported by default" because stock Chromium has no
 * MKV demuxer; some builds accept it, which the canPlayType check still honours.
 */
export const UNSUPPORTED_CONTAINERS = new Set([
  'avi',
  'wmv',
  'asf',
  'flv',
  'rm',
  'rmvb',
  'ts',
  'm2ts',
  'vob',
  '3gp',
]);

/** Containers that may or may not be supported; asked of the browser first. */
export const CONDITIONAL_CONTAINERS = new Set(['mkv', 'mov']);

/** Extensions accepted by the file picker. */
export const PICKER_ACCEPT = [
  'video/*',
  'audio/*',
  ...Object.keys(CONTAINER_NAMES).map((ext) => `.${ext}`),
].join(',');

/** MIME guesses for extensions where File.type is commonly empty. */
export const EXTENSION_MIME = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  ogv: 'video/ogg',
  ogg: 'audio/ogg',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  wmv: 'video/x-ms-wmv',
  flv: 'video/x-flv',
  rm: 'application/vnd.rn-realmedia',
  rmvb: 'application/vnd.rn-realmedia-vbr',
  ts: 'video/mp2t',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  flac: 'audio/flac',
  opus: 'audio/ogg',
};

/**
 * @typedef {'ok'|'unsupported'|'unknown'} GateStatus
 * @typedef {{ status: GateStatus, ext: string, container: string, reason: string }} GateResult
 */

/**
 * Decide whether a file should be attempted.
 *
 * @param {{ name: string, type?: string }} file
 * @param {(type: string) => string} canPlayType browser-answered support level
 * @returns {GateResult}
 */
export function classifyFile(file, canPlayType) {
  const name = String(file?.name ?? '');
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  const container = CONTAINER_NAMES[ext] ?? (ext ? `.${ext}` : '未知格式');
  const declaredType = (file?.type || '').toLowerCase();
  const mime = declaredType || EXTENSION_MIME[ext] || '';

  if (UNSUPPORTED_CONTAINERS.has(ext)) {
    return {
      status: 'unsupported',
      ext,
      container,
      reason: `浏览器无法解码 ${container} 容器（需转码为 MP4/H.264 或 WebM）`,
    };
  }

  let support = '';
  try {
    support = mime ? canPlayType(mime) : '';
  } catch {
    support = '';
  }

  if (CONDITIONAL_CONTAINERS.has(ext) && support === '') {
    return {
      status: 'unsupported',
      ext,
      container,
      reason: `当前浏览器不支持 ${container} 容器（需转码为 MP4/H.264 或 WebM）`,
    };
  }

  if (!mime) {
    // No declared type and no known extension: let the element try. The element's
    // own `error` event still covers it, and we do not want to reject unknown but
    // playable files.
    return { status: 'unknown', ext, container, reason: '' };
  }

  if (support) {
    return { status: 'ok', ext, container, reason: '' };
  }

  // Declared media MIME the browser refuses outright.
  return {
    status: 'unsupported',
    ext,
    container,
    reason: `当前浏览器不支持该媒体类型 ${mime}${ext ? `（${container}）` : ''}`,
  };
}

/** Formats the demo can normally decode, shown to the user when refusing a file. */
export const SUPPORTED_FORMATS_HINT = '支持 MP4 (H.264/AAC)、WebM (VP8/VP9/Opus)、Ogg、MP3、M4A、WAV';
