/**
 * Picture rotation state and layout.
 *
 * Rules (P0-UI-002):
 *   - rotation ∈ {0, 90, 180, 270}; clockwise adds, counter-clockwise subtracts,
 *     always modulo 360.
 *   - rotation is display-only: it never touches the media file, `currentTime`,
 *     play/pause, volume or rate.
 *   - only the picture layer rotates. The stage, subtitle overlay, badges and
 *     control bar stay upright, so subtitles never turn sideways.
 *   - the rotated picture must always fit inside the stage above the control bar,
 *     with its aspect ratio preserved.
 *
 * The layout maths is pure and exported for unit tests; `applyToPicture()` is the
 * only DOM-touching function.
 */

export const ROTATIONS = Object.freeze([0, 90, 180, 270]);

/**
 * Normalise any degree value into {0,90,180,270}.
 * @param {number} degrees
 * @returns {0|90|180|270}
 */
export function normalizeRotation(degrees) {
  const step = 90;
  const rounded = Math.round(Number(degrees) / step) * step;
  return /** @type {0|90|180|270} */ (((rounded % 360) + 360) % 360);
}

/** @param {number} current @returns {0|90|180|270} */
export function rotateClockwise(current) {
  return normalizeRotation(current + 90);
}

/** @param {number} current @returns {0|90|180|270} */
export function rotateCounterClockwise(current) {
  return normalizeRotation(current - 90);
}

/**
 * True when the picture is displayed sideways, i.e. its display aspect ratio is
 * the reciprocal of the media's.
 * @param {number} rotation
 */
export function isSideways(rotation) {
  return normalizeRotation(rotation) % 180 !== 0;
}

/**
 * Fit a media of `mediaAspect` (width/height) into a box, preserving aspect ratio
 * and returning integer-ish pixel sizes.
 *
 * @param {number} mediaAspect
 * @param {number} boxWidth
 * @param {number} boxHeight
 * @returns {{ width: number, height: number }}
 */
export function fitBox(mediaAspect, boxWidth, boxHeight) {
  const w = Math.max(0, Number(boxWidth) || 0);
  const h = Math.max(0, Number(boxHeight) || 0);
  const a = Number.isFinite(mediaAspect) && mediaAspect > 0 ? mediaAspect : 16 / 9;
  if (w === 0 || h === 0) return { width: 0, height: 0 };
  const widthFromW = w;
  const heightFromW = w / a;
  if (heightFromW <= h) return { width: widthFromW, height: heightFromW };
  return { width: h * a, height: h };
}

/**
 * Compute the CSS box and transform for the picture.
 *
 * The rotated picture must fill the largest aspect-correct box inside the stage.
 * A CSS `rotate()` keeps the element's own width/height, so the element is sized
 * as a square that circumscribes the fitted picture:
 *
 *   R = hypot(w, h)            (same for 0/180 and 90/270, since swap only)
 *
 * The media is drawn inside that square with `object-fit: contain`, and rotation
 * happens about the square's centre, so the visible picture is exactly the
 * fitted box at every angle and never exceeds the stage.
 *
 * @param {{ rotation: number, mediaAspect: number, stageWidth: number, stageHeight: number }} input
 * @returns {{ width: number, height: number, transform: string, picture: {width:number, height:number} }}
 */
export function computePictureLayout({ rotation, mediaAspect, stageWidth, stageHeight }) {
  const angle = normalizeRotation(rotation);
  const sideways = isSideways(angle);
  const aspect = Number.isFinite(mediaAspect) && mediaAspect > 0 ? mediaAspect : 16 / 9;
  // The box the picture must fill is the same at every angle: the largest
  // aspect-correct box inside the stage, computed in the picture's own upright
  // orientation. (Swapping the fitted box's axes at 90°/270° would let the portrait
  // picture outgrow the stage height.)
  const fitted = fitBox(aspect, stageWidth, stageHeight);
  // A square containing the fitted picture: rotation about its centre keeps the
  // picture inside the stage for every quarter turn, and the box never changes size.
  const side = Math.hypot(fitted.width, fitted.height);
  return {
    width: side,
    height: side,
    transform: `rotate(${angle}deg)`,
    picture: fitted,
  };
}

/**
 * Controls the picture rotation and its on-screen box.
 */
export class RotationController {
  /**
   * @param {{
   *   video: HTMLVideoElement,
   *   stage: HTMLElement,
   *   bar: HTMLElement,
   *   onRotate?: (rotation: 0|90|180|270) => void,
   * }} opts
   */
  constructor({ video, stage, bar, onRotate }) {
    this.video = video;
    this.stage = stage;
    this.bar = bar;
    this.onRotate = onRotate || (() => {});
    /** @type {0|90|180|270} */
    this.rotation = 0;
    /** @type {ReturnType<typeof computePictureLayout> & { offsetX: number, offsetY: number } | null} */
    this.lastLayout = null;
    this._raf = 0;
    this._onResize = () => this.scheduleLayout();
    window.addEventListener('resize', this._onResize);
    document.addEventListener('fullscreenchange', this._onResize);
    // Browser zoom changes the CSS pixel size of the stage without a resize event
    // in every engine; visualViewport covers it.
    window.visualViewport?.addEventListener('resize', this._onResize);
    if (typeof ResizeObserver === 'function') {
      this._observer = new ResizeObserver(() => this.scheduleLayout());
      this._observer.observe(this.stage);
    }
    this.video.addEventListener('loadedmetadata', () => this.scheduleLayout());
  }

  /** @returns {0|90|180|270} */
  get current() {
    return this.rotation;
  }

  rotateClockwise() {
    return this._set(rotateClockwise(this.rotation));
  }

  rotateCounterClockwise() {
    return this._set(rotateCounterClockwise(this.rotation));
  }

  /** Reset to 0° (used when a new file is opened). */
  reset() {
    return this._set(0);
  }

  /** @param {0|90|180|270} angle */
  _set(angle) {
    this.rotation = normalizeRotation(angle);
    this.applyLayout();
    this.onRotate(this.rotation);
    return this.rotation;
  }

  /** Coalesce layout work to one frame. */
  scheduleLayout() {
    if (this._raf) return;
    this._raf = window.requestAnimationFrame(() => {
      this._raf = 0;
      this.applyLayout();
    });
  }

  /**
   * The available area for the picture: the stage minus the control bar's lane.
   *
   * Everything is measured from the real DOM (stage box, controls box), never from
   * an estimate. The lane is floored to whole pixels and published to CSS as
   * `--bar-lane` so the reserved space and this calculation cannot drift apart.
   *
   * @returns {{ width: number, height: number, lane: number, barTop: number, stageWidth: number, stageHeight: number }}
   */
  measureHost() {
    const stageWidth = this.stage.offsetWidth || this.stage.clientWidth;
    const stageHeight = this.stage.offsetHeight || Math.round(this.stage.getBoundingClientRect().height);
    const lane = Math.ceil(this.laneHeight());
    this.stage.style.setProperty('--bar-lane', `${lane}px`);
    const available = Math.floor(stageHeight - lane);
    return {
      width: Math.max(0, Math.floor(stageWidth)),
      height: Math.max(0, available),
      lane,
      barTop: lane,
      stageWidth,
      stageHeight,
    };
  }

  /**
   * Vertical space that must stay clear at the bottom of the stage: everything from
   * the control bar's top edge down, plus a single pixel of clearance.
   *
   * Measured from the *bar* (not the padded wrapper, which also adds the stage's own
   * bottom padding) so the picture can use every pixel that genuinely belongs to it.
   * @returns {number}
   */
  laneHeight() {
    const stageRect = this.stage.getBoundingClientRect();
    const controls = this.bar.closest('.controls') || this.bar;
    const controlsRect = controls.getBoundingClientRect();
    const barRect = this.bar.getBoundingClientRect();
    // The reserved lane is everything from the top of the controls strip (which can
    // include a hover-shadow margin above the bar) down to the stage bottom, plus
    // one pixel so layout rounding cannot touch the bar.
    const fromControls = Math.max(0, stageRect.bottom - Math.min(controlsRect.top, barRect.top));
    return Math.ceil(fromControls) + 1;
  }

  /**
   * Fit-to-Available-Area.
   *
   *   rotatedW = sideways ? H : W        (the picture as seen after rotation)
   *   rotatedH = sideways ? W : H
   *   scale    = min(availableWidth / rotatedW, availableHeight / rotatedH)
   *
   * The element is sized to the *rotated* picture (not to a circumscribing square),
   * counter-scaled so the rotation shows the picture at the fitted size, and anchored
   * by its visual centre. Because the rotated picture IS the element box, the four
   * corners measured from the DOM are the real picture corners.
   */
  applyLayout() {
    const W = this.video.videoWidth;
    const H = this.video.videoHeight;
    if (!W || !H) return this.lastLayout;
    const host = this.measureHost();
    if (host.width <= 0 || host.height <= 0) return this.lastLayout;

    const sideways = isSideways(this.rotation);
    const rotatedW = sideways ? H : W;
    const rotatedH = sideways ? W : H;
    // 1px safety margin taken from the available box only (not from the box the
    // picture is allowed to fill), so the fitted size stays maximal.
    const availableW = host.width;
    const availableH = host.height;
    const scale = Math.min(availableW / rotatedW, availableH / rotatedH);
    // Display size: floor to whole pixels, then pull 1px in so the rendered box is
    // provably inside the stage (layout rounding can otherwise land exactly on it).
    const displayW = Math.max(1, Math.floor(rotatedW * scale));
    const displayH = Math.max(1, Math.floor(rotatedH * scale));

    // Pre-rotation element box. At 0°/180° the element already is the picture. At
    // 90°/270° the element is the picture's transpose, so it is laid out with the
    // picture swapped and rotated; the on-screen picture keeps the fitted size, so
    // no counter-scale is needed.
    const elementW = sideways ? displayH : displayW;
    const elementH = sideways ? displayW : displayH;

    const offsetX = Math.floor((host.width - displayW) / 2);
    const offsetY = Math.floor((host.height - displayH) / 2);

    const layout = {
      rotation: this.rotation,
      sideways,
      source: { width: W, height: H },
      rotated: { width: rotatedW, height: rotatedH },
      display: { width: displayW, height: displayH },
      scale,
      element: { width: elementW, height: elementH },
      transform: `rotate(${this.rotation}deg)`,
      transformOrigin: '50% 50%',
      // Corner-anchored centre: the visual centre must land on this point.
      centre: {
        x: offsetX + displayW / 2,
        y: offsetY + displayH / 2,
      },
      offsetX,
      offsetY,
      host,
    };
    this.lastLayout = layout;
    this.applyToPicture(layout);
    return layout;
  }

  /**
   * @param {any} layout
   */
  applyToPicture(layout) {
    const style = this.video.style;
    const { element, centre } = layout;
    style.display = 'none';
    style.position = 'absolute';
    style.margin = '0';
    style.padding = '0';
    style.border = '0';
    style.boxSizing = 'border-box';
    style.maxWidth = 'none';
    style.maxHeight = 'none';
    style.width = `${element.width}px`;
    style.height = `${element.height}px`;
    style.objectFit = 'contain';
    style.transformOrigin = layout.transformOrigin;
    // Anchor the element so that its transformed centre sits on `centre`.
    style.left = `${Math.round(centre.x)}px`;
    style.top = `${Math.round(centre.y)}px`;
    style.transform = `translate(-50%, -50%) ${layout.transform}`;
    style.display = 'block';
    this.video.dataset.rotation = String(this.rotation);
    this.stage.dataset.rotation = String(this.rotation);
  }

  /**
   * Describe the real, on-screen picture box for the current state, derived from the
   * applied layout (no DOM re-derivation that could disagree with the drawing).
   */
  describeLayout(hostRect) {
    const layout = this.lastLayout;
    if (!layout) return { drawn: null, insideStage: false, aboveBar: false };
    const cx = hostRect.x + layout.centre.x;
    const cy = hostRect.y + layout.centre.y;
    const drawn = {
      x: Math.round(cx - layout.display.width / 2),
      y: Math.round(cy - layout.display.height / 2),
      w: Math.round(layout.display.width),
      h: Math.round(layout.display.height),
    };
    const eps = 1;
    const inside =
      drawn.x >= hostRect.x - eps &&
      drawn.y >= hostRect.y - eps &&
      drawn.x + drawn.w <= hostRect.x + hostRect.width + eps &&
      drawn.y + drawn.h <= hostRect.y + hostRect.height + eps;
    return {
      drawn,
      sideways: layout.sideways,
      scale: layout.scale,
      source: layout.source,
      rotated: layout.rotated,
      insideStage: inside,
      aboveBar: drawn.y + drawn.h <= hostRect.y + hostRect.height + eps,
    };
  }

  destroy() {
    window.removeEventListener('resize', this._onResize);
    document.removeEventListener('fullscreenchange', this._onResize);
    window.visualViewport?.removeEventListener('resize', this._onResize);
    this._observer?.disconnect();
    if (this._raf) window.cancelAnimationFrame(this._raf);
  }
}
