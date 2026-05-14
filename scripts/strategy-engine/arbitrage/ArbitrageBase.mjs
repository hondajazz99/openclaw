// ArbitrageBase.mjs — 套利策略基底類別
// 管理兩條腿（Leg A / Leg B）的價格歷史與信號
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const ss = require("simple-statistics");

export class ArbitrageBase {
  constructor(config) {
    this.name = config.name;
    this.params = config.params ?? {};
    this.autoExecute = config.auto ?? false;

    // Leg A
    this.legA = {
      instrument: config.legA.instrument,
      broker: config.legA.broker,
      maxQty: config.legA.maxQty ?? 1,
      _bars: [],
    };
    // Leg B
    this.legB = {
      instrument: config.legB.instrument,
      broker: config.legB.broker,
      maxQty: config.legB.maxQty ?? 1,
      _bars: [],
    };

    this._signals = [];
    this._position = 0; // 1=已持有價差多，-1=已持有價差空，0=空倉
    this._enabled = true;
  }

  // ── 接收各腿的 bar ──────────────────────────────
  onBarA(bar) {
    this.legA._bars.push(bar);
    if (this.legA._bars.length > 500) this.legA._bars.shift();
    this._evaluate();
  }
  onBarB(bar) {
    this.legB._bars.push(bar);
    if (this.legB._bars.length > 500) this.legB._bars.shift();
    this._evaluate();
  }

  // 子類別覆寫
  _evaluate() {}

  // ── 統計工具 ────────────────────────────────────
  zScore(series) {
    if (series.length < 3) return 0;
    const m = ss.mean(series);
    const s = ss.standardDeviation(series);
    if (s === 0) return 0;
    return (series[series.length - 1] - m) / s;
  }

  // OLS 對沖比率：求 y = hedge_ratio * x 的斜率
  hedgeRatio(xArr, yArr) {
    const n = Math.min(xArr.length, yArr.length);
    if (n < 5) return 1;
    const pairs = Array.from({ length: n }, (_, i) => [xArr[i], yArr[i]]);
    return ss.linearRegression(pairs).m;
  }

  // 半衰期（Ornstein-Uhlenbeck）
  halfLife(spread) {
    if (spread.length < 10) return Infinity;
    const lagged = spread.slice(0, -1);
    const delta = spread.slice(1).map((v, i) => v - spread[i]);
    const rho = ss.linearRegression(lagged.map((v, i) => [v, delta[i]])).m;
    if (rho >= 0) return Infinity;
    return Math.log(2) / -rho;
  }

  // ── 信號系統 ────────────────────────────────────
  signal(direction, reason, legADir, legBDir) {
    const sig = {
      time: new Date().toISOString(),
      type: "spread",
      strategy: this.name,
      direction, // 'open_spread' | 'close_spread'
      reason,
      autoExecute: this.autoExecute,
      legA: {
        instrument: this.legA.instrument,
        broker: this.legA.broker,
        direction: legADir,
        qty: this.legA.maxQty,
      },
      legB: {
        instrument: this.legB.instrument,
        broker: this.legB.broker,
        direction: legBDir,
        qty: this.legB.maxQty,
      },
    };
    this._signals.push(sig);
    return sig;
  }

  popSignals() {
    const s = [...this._signals];
    this._signals = [];
    return s;
  }

  get enabled() {
    return this._enabled;
  }
  isOpen() {
    return this._position !== 0;
  }

  closesA() {
    return this.legA._bars.map((b) => b.close);
  }
  closesB() {
    return this.legB._bars.map((b) => b.close);
  }
  barCountA() {
    return this.legA._bars.length;
  }
  barCountB() {
    return this.legB._bars.length;
  }
}
