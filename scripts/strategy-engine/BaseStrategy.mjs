export class BaseStrategy {
  constructor(config) {
    this.name = config.name;
    this.instrument = config.instrument; // e.g. "TX00", "BTC-USDT-SWAP"
    this.broker = config.broker; // "capital" | "okx"
    this.params = config.params || {};
    this.autoExecute = config.auto ?? false;
    this.maxQty = config.maxQty ?? 1;
    this._priceHistory = []; // ring buffer of {time, open, high, low, close, volume}
    this._signals = []; // pending signals
    this._lastSignal = null;
    this._enabled = true;
  }

  // Called by engine with each new bar/tick
  onBar(bar) {
    /* override */
  }
  onTick(tick) {
    /* override */
  }
  onFill(fill) {
    /* override */
  }

  // Helpers available to strategy
  addBar(bar) {
    this._priceHistory.push(bar);
    if (this._priceHistory.length > 500) this._priceHistory.shift();
  }

  closes() {
    return this._priceHistory.map((b) => b.close);
  }
  highs() {
    return this._priceHistory.map((b) => b.high);
  }
  lows() {
    return this._priceHistory.map((b) => b.low);
  }
  volumes() {
    return this._priceHistory.map((b) => b.volume ?? 0);
  }

  signal(direction, reason, qty) {
    // direction: "buy" | "sell" | "close_long" | "close_short"
    const sig = {
      time: new Date().toISOString(),
      direction,
      reason,
      qty: qty ?? this.maxQty,
      instrument: this.instrument,
      broker: this.broker,
      strategy: this.name,
      autoExecute: this.autoExecute,
    };
    this._signals.push(sig);
    this._lastSignal = sig;
    return sig;
  }

  popSignals() {
    const s = [...this._signals];
    this._signals = [];
    return s;
  }

  barCount() {
    return this._priceHistory.length;
  }
  lastBar() {
    return this._priceHistory[this._priceHistory.length - 1];
  }

  // Position helpers
  isLong() {
    return (this._position ?? 0) > 0;
  }
  isShort() {
    return (this._position ?? 0) < 0;
  }
  isFlat() {
    return (this._position ?? 0) === 0;
  }

  // Convenience: last N closes / highs / lows
  lastN(n, arr) {
    return arr.slice(-n);
  }

  // Enable / disable strategy
  enable() {
    this._enabled = true;
  }
  disable() {
    this._enabled = false;
  }
  get enabled() {
    return this._enabled;
  }

  /**
   * 熱重載：更新策略參數（不重啟引擎）
   * 子類別若需要響應參數變化（如重建 EMA 週期），可 override 此方法
   * @param {object} newParams  新參數 object（合併到 this.params）
   * @param {object} newConfig  完整新設定（可選）
   */
  updateParams(newParams, newConfig = {}) {
    const changed = [];
    for (const [k, v] of Object.entries(newParams)) {
      if (JSON.stringify(this.params[k]) !== JSON.stringify(v)) {
        changed.push({ key: k, old: this.params[k], new: v });
        this.params[k] = v;
        // 同步常用欄位
        if (k in this) this[k] = v;
      }
    }
    if (newConfig.maxQty != null) this.maxQty = newConfig.maxQty;
    if (newConfig.auto != null) this.autoExecute = newConfig.auto;
    return changed;
  }

  // toString for logging
  toString() {
    return `[${this.name}@${this.instrument}]`;
  }
}
