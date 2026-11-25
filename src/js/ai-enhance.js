/**
 * AiEnhanceController — the single "✦ 一键画面处理" button's state machine.
 *
 * P0 state machine (no model is bundled, and the UI says so everywhere):
 *   off  ──click──▶ analysing (≈650 ms simulated pipeline) ──▶ on
 *   on   ──click──▶ off
 *
 * When the local model lands (P3) only `_runPipeline` changes: it will feed
 * frames to the ONNX Runtime session instead of resolving a timer.
 */

export const AI_LABELS = {
  off: '一键画面处理',
  analysing: '分析中…',
  on: 'AI 画面处理 · 已开启',
};

export class AiEnhanceController {
  /**
   * @param {{ onChange?: (state: AiState) => void, pipelineMs?: number }} [opts]
   */
  constructor(opts = {}) {
    /** @type {AiState} */
    this.state = 'off';
    this.onChange = opts.onChange || (() => {});
    this.pipelineMs = opts.pipelineMs ?? 650;
    this._timer = null;
  }

  get isOn() {
    return this.state === 'on';
  }

  get isBusy() {
    return this.state === 'analysing';
  }

  /**
   * Toggle the simulated enhancement. Ignored while analysing so double clicks
   * cannot leave the machine in an inconsistent state.
   * @returns {AiState}
   */
  toggle() {
    if (this.state === 'analysing') return this.state;
    if (this.state === 'on') {
      this._clear();
      this._set('off');
      return this.state;
    }
    this._set('analysing');
    this._timer = window.setTimeout(() => {
      this._timer = null;
      this._set('on');
    }, this.pipelineMs);
    return this.state;
  }

  _clear() {
    if (this._timer !== null) {
      window.clearTimeout(this._timer);
      this._timer = null;
    }
  }

  /** @param {AiState} state */
  _set(state) {
    this.state = state;
    this.onChange(state);
  }

  destroy() {
    this._clear();
  }
}

/** @typedef {'off'|'analysing'|'on'} AiState */
