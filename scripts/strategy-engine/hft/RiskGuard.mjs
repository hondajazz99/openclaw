// RiskGuard.mjs — HFT 風險控制模組
// 每個信號發出前都通過此守門員檢查
import { appendFileSync } from "node:fs";

const RISK_LOG = "D:\\群益及元大API\\BrokerDesk\\state\\hft_risk_events.jsonl";

export class RiskGuard {
  constructor(config = {}) {
    // ── 部位限制 ─────────────────────────────
    this.maxLongQty = config.maxLongQty ?? 3; // 最大多頭口數
    this.maxShortQty = config.maxShortQty ?? 3; // 最大空頭口數
    this.maxNetQty = config.maxNetQty ?? 3; // 最大淨部位

    // ── 損益限制（每日）─────────────────────
    this.maxDailyLoss = config.maxDailyLoss ?? -50000; // 最大每日虧損（負數）
    this.maxDailyProfit = config.maxDailyProfit ?? Infinity; // 每日最大獲利（鎖利）

    // ── 頻率限制 ─────────────────────────────
    this.maxOrdersPerSec = config.maxOrdersPerSec ?? 10; // 每秒最多下單
    this.maxOrdersPerMin = config.maxOrdersPerMin ?? 120; // 每分鐘最多下單

    // ── 波動率限制 ───────────────────────────
    this.maxSpreadPct = config.maxSpreadPct ?? 0.005; // 價差超過 0.5% 不做市

    // ── 狀態 ─────────────────────────────────
    this._positions = {}; // instrument → { long, short }
    this._dailyPnl = 0;
    this._orderTimes = []; // 下單時間戳陣列
    this._killed = false; // 緊急停止開關
    this._blockedCount = 0;

    // 每日重置（午夜）
    this._resetTimer = setInterval(() => this._dailyReset(), this._msToMidnight());
  }

  // ── 主要檢查入口 ─────────────────────────────────
  check(signal) {
    if (this._killed) return { ok: false, reason: "緊急停止 (Kill Switch) 已啟動" };

    const checks = [
      () => this._checkOrderRate(),
      () => this._checkDailyPnl(),
      () => this._checkPosition(signal),
    ];

    for (const fn of checks) {
      const result = fn();
      if (!result.ok) {
        this._blockedCount++;
        this._log({ type: "BLOCKED", signal: signal?.strategy, reason: result.reason });
        return result;
      }
    }
    this._recordOrder();
    return { ok: true };
  }

  // ── 部位追蹤 ─────────────────────────────────────
  onFill(instrument, direction, qty, price) {
    if (!this._positions[instrument])
      this._positions[instrument] = { long: 0, short: 0, avgCost: 0 };
    const pos = this._positions[instrument];

    if (direction === "buy") {
      pos.avgCost = (pos.avgCost * pos.long + price * qty) / (pos.long + qty);
      pos.long += qty;
    } else if (direction === "sell") {
      pos.short += qty;
      // 計算已實現損益
      if (pos.long > 0) {
        const realizedPnl = (price - pos.avgCost) * Math.min(qty, pos.long);
        this._dailyPnl += realizedPnl;
        pos.long = Math.max(0, pos.long - qty);
      }
    } else if (direction === "close_long") {
      const realizedPnl = (price - pos.avgCost) * Math.min(qty, pos.long);
      this._dailyPnl += realizedPnl;
      pos.long = Math.max(0, pos.long - qty);
    } else if (direction === "close_short") {
      pos.short = Math.max(0, pos.short - qty);
    }
  }

  getPosition(instrument) {
    return this._positions[instrument] ?? { long: 0, short: 0, avgCost: 0 };
  }

  get dailyPnl() {
    return this._dailyPnl;
  }
  get isKilled() {
    return this._killed;
  }
  get blockedCount() {
    return this._blockedCount;
  }

  /** 緊急停止 */
  killSwitch(reason = "手動觸發") {
    this._killed = true;
    this._log({ type: "KILL_SWITCH", reason });
    console.error(`[RiskGuard] ⛔ KILL SWITCH: ${reason}`);
  }

  /** 恢復交易 */
  resume() {
    this._killed = false;
    this._log({ type: "RESUME" });
  }

  // ── 內部檢查 ─────────────────────────────────────
  _checkOrderRate() {
    const now = Date.now();
    this._orderTimes = this._orderTimes.filter((t) => now - t < 60000);
    const lastSec = this._orderTimes.filter((t) => now - t < 1000).length;
    const lastMin = this._orderTimes.length;
    if (lastSec >= this.maxOrdersPerSec)
      return { ok: false, reason: `超過每秒下單上限 ${this.maxOrdersPerSec}` };
    if (lastMin >= this.maxOrdersPerMin)
      return { ok: false, reason: `超過每分鐘下單上限 ${this.maxOrdersPerMin}` };
    return { ok: true };
  }

  _checkDailyPnl() {
    if (this._dailyPnl <= this.maxDailyLoss) {
      this.killSwitch(`每日虧損超限 ${this._dailyPnl.toFixed(2)}`);
      return { ok: false, reason: `每日虧損超限 ${this._dailyPnl.toFixed(2)}` };
    }
    if (this._dailyPnl >= this.maxDailyProfit) {
      return { ok: false, reason: `每日獲利鎖定 ${this._dailyPnl.toFixed(2)}` };
    }
    return { ok: true };
  }

  _checkPosition(signal) {
    if (!signal) return { ok: true };
    const pos = this.getPosition(signal.instrument ?? "");
    if (
      (signal.direction === "buy" || signal.direction === "close_short") &&
      pos.long >= this.maxLongQty
    )
      return { ok: false, reason: `多頭部位上限 ${this.maxLongQty} 口` };
    if (
      (signal.direction === "sell" || signal.direction === "close_long") &&
      pos.short >= this.maxShortQty
    )
      return { ok: false, reason: `空頭部位上限 ${this.maxShortQty} 口` };
    return { ok: true };
  }

  _recordOrder() {
    this._orderTimes.push(Date.now());
  }

  _dailyReset() {
    this._dailyPnl = 0;
    this._orderTimes = [];
    this._killed = false;
    this._resetTimer = setInterval(() => this._dailyReset(), this._msToMidnight());
    console.log("[RiskGuard] 每日重置完成");
  }

  _msToMidnight() {
    const now = new Date();
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    return midnight - now;
  }

  _log(entry) {
    try {
      appendFileSync(RISK_LOG, JSON.stringify({ ...entry, time: new Date().toISOString() }) + "\n");
    } catch {}
  }

  destroy() {
    clearInterval(this._resetTimer);
  }
}
