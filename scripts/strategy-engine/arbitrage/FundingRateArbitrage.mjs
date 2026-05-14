// FundingRateArbitrage.mjs — 資金費率套利策略
// 原理：永續合約每 8 小時收/付一次資金費率
//   資金費率 > 0 → 多頭付給空頭 → 做空永續 + 做多現貨 → 收取費率
//   資金費率 < 0 → 空頭付給多頭 → 做多永續 + 做空現貨 → 收取費率
//
// 開源參考:
//   https://github.com/nicehash/NiceHashQuickMiner (funding arb concept)
//   https://docs.deribit.com/#funding-rate
//   Bitmex Research: The Funding Rate Premium
//
// 支援交易所: OKX / Binance（透過 ccxt）
// 部位: 現貨帳戶做多 + 永續空頭（Delta Neutral）
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

// ── 費率資料來源 ──────────────────────────────────────────────────
/**
 * 從 OKX 取得永續合約資金費率
 * @param {string} instId  e.g. 'BTC-USDT-SWAP'
 */
export async function fetchOkxFundingRate(instId = "BTC-USDT-SWAP") {
  const ccxt = require("ccxt");
  const exchange = new ccxt.okx({ enableRateLimit: true });
  try {
    // fetchFundingRate returns { symbol, fundingRate, nextFundingTime, timestamp }
    const data = await exchange.fetchFundingRate(instId);
    return {
      symbol: data.symbol ?? instId,
      fundingRate: data.fundingRate ?? 0, // e.g. 0.0003 = 0.03%
      nextFundingTime: data.nextFundingTime, // epoch ms
      annualizedRate: (data.fundingRate ?? 0) * 3 * 365, // 3 次/天 × 365
    };
  } catch (e) {
    return { symbol: instId, fundingRate: 0, error: e.message };
  }
}

/**
 * 從 Binance 取得資金費率
 */
export async function fetchBinanceFundingRate(symbol = "BTCUSDT") {
  const ccxt = require("ccxt");
  const exchange = new ccxt.binance({ enableRateLimit: true, options: { defaultType: "future" } });
  try {
    const data = await exchange.fetchFundingRate(symbol);
    return {
      symbol: data.symbol ?? symbol,
      fundingRate: data.fundingRate ?? 0,
      nextFundingTime: data.nextFundingTime,
      annualizedRate: (data.fundingRate ?? 0) * 3 * 365,
    };
  } catch (e) {
    return { symbol, fundingRate: 0, error: e.message };
  }
}

/**
 * 取得多個交易對的資金費率（批量）
 */
export async function fetchAllFundingRates(
  exchange = "okx",
  symbols = ["BTC-USDT-SWAP", "ETH-USDT-SWAP"],
) {
  const results = [];
  for (const sym of symbols) {
    const r =
      exchange === "binance" ? await fetchBinanceFundingRate(sym) : await fetchOkxFundingRate(sym);
    results.push(r);
    await new Promise((res) => setTimeout(res, 200)); // rate limit
  }
  return results.sort((a, b) => Math.abs(b.fundingRate) - Math.abs(a.fundingRate));
}

// ── 主策略類別 ────────────────────────────────────────────────────
export class FundingRateArbitrage {
  /**
   * @param {object} config
   * @param {string}   config.exchange          'okx' | 'binance'
   * @param {string[]} config.symbols            永續合約清單
   * @param {number}   config.minRateThreshold   最低費率觸發閾值（年化，預設 30%）
   * @param {number}   config.exitRateThreshold  退出閾值（年化，預設 5%）
   * @param {number}   config.notionalUsd        每次進場金額 USD
   * @param {number}   config.maxPositions       最多同時持有幾個套利對
   * @param {number}   config.intervalMs         輪詢間隔（預設 300000 = 5 分鐘）
   * @param {boolean}  config.dryRun             true = 只印不下單
   */
  constructor(config = {}) {
    this.exchange = config.exchange ?? "okx";
    this.symbols = config.symbols ?? ["BTC-USDT-SWAP", "ETH-USDT-SWAP", "SOL-USDT-SWAP"];
    this.minRateThreshold = config.minRateThreshold ?? 0.3; // 年化 30%
    this.exitRateThreshold = config.exitRateThreshold ?? 0.05; // 年化 5%
    this.notionalUsd = config.notionalUsd ?? 1000;
    this.maxPositions = config.maxPositions ?? 3;
    this.intervalMs = config.intervalMs ?? 300_000;
    this.dryRun = config.dryRun ?? true;

    this._positions = new Map(); // symbol → { side, entryRate, entryTime, pnl }
    this._running = false;
    this._signals = [];
    this._history = []; // 已收取費率紀錄
  }

  // ── 啟動輪詢 ──────────────────────────────────────────────────
  start() {
    this._running = true;
    console.log(
      `[FundingArb] 啟動 exchange=${this.exchange} 閾值=${(this.minRateThreshold * 100).toFixed(0)}%/yr dryRun=${this.dryRun}`,
    );
    this._loop();
  }

  stop() {
    this._running = false;
    console.log("[FundingArb] 已停止");
  }

  async _loop() {
    while (this._running) {
      await this._scan();
      await new Promise((r) => setTimeout(r, this.intervalMs));
    }
  }

  async _scan() {
    const rates = await fetchAllFundingRates(this.exchange, this.symbols);
    const ts = new Date().toISOString();
    console.log(`[FundingArb] ${ts} 費率掃描:`);

    for (const r of rates) {
      if (r.error) {
        console.log(`  ⚠️  ${r.symbol}: ${r.error}`);
        continue;
      }

      const annual = r.annualizedRate;
      const pct8h = (r.fundingRate * 100).toFixed(4);
      const pctYr = (annual * 100).toFixed(1);
      const holding = this._positions.has(r.symbol);

      console.log(`  ${r.symbol}: 8h=${pct8h}% yr≈${pctYr}% ${holding ? "(持有中)" : ""}`);

      if (
        !holding &&
        Math.abs(annual) >= this.minRateThreshold &&
        this._positions.size < this.maxPositions
      ) {
        // 開倉
        const side = r.fundingRate > 0 ? "long_spot_short_perp" : "short_spot_long_perp";
        await this._open(r.symbol, side, r.fundingRate, annual, ts);
      } else if (holding && Math.abs(annual) < this.exitRateThreshold) {
        // 費率回落，平倉
        await this._close(r.symbol, r.fundingRate, ts);
      } else if (holding) {
        // 累計已收取費率估算
        const pos = this._positions.get(r.symbol);
        const earned8h = this.notionalUsd * Math.abs(r.fundingRate);
        pos.earnedUsd = (pos.earnedUsd ?? 0) + earned8h;
        pos.pnl = pos.earnedUsd;
        console.log(
          `    💰 本期收益 +$${earned8h.toFixed(2)} | 累計 +$${pos.earnedUsd.toFixed(2)}`,
        );
        this._history.push({ symbol: r.symbol, ts, earned8h, annual });
      }
    }
  }

  async _open(symbol, side, rate, annualRate, ts) {
    const spotSymbol = symbol.replace("-SWAP", "").replace("-USDT-", "-USDT");
    const entry = { side, entryRate: rate, annualRate, entryTime: ts, earnedUsd: 0, pnl: 0 };
    this._positions.set(symbol, entry);

    const action =
      side === "long_spot_short_perp"
        ? `做多現貨 ${spotSymbol} + 做空永續 ${symbol}`
        : `做空現貨 ${spotSymbol} + 做多永續 ${symbol}`;

    const sig = {
      type: "funding_arb_open",
      symbol,
      side,
      rate,
      annualRate,
      notionalUsd: this.notionalUsd,
      action,
      ts,
      reason: `📈 資金費率套利開倉 yr≈${(annualRate * 100).toFixed(1)}% ${action}`,
    };
    this._signals.push(sig);

    if (this.dryRun) {
      console.log(`  [DRY] 開倉: ${action} $${this.notionalUsd}`);
    } else {
      console.log(`  ✅ 開倉: ${action} $${this.notionalUsd}`);
      // TODO: 實際下單到 ccxt exchange
    }
  }

  async _close(symbol, currentRate, ts) {
    const pos = this._positions.get(symbol);
    this._positions.delete(symbol);

    const sig = {
      type: "funding_arb_close",
      symbol,
      currentRate,
      ts,
      earnedUsd: pos?.earnedUsd ?? 0,
      reason: `📉 資金費率回落 平倉 累計收益 $${(pos?.earnedUsd ?? 0).toFixed(2)}`,
    };
    this._signals.push(sig);

    console.log(`  ✅ 平倉 ${symbol} 費率回落 累計收益 $${(pos?.earnedUsd ?? 0).toFixed(2)}`);
  }

  popSignals() {
    const s = [...this._signals];
    this._signals = [];
    return s;
  }

  getPositions() {
    return Object.fromEntries(this._positions);
  }

  getSummary() {
    const totalEarned =
      [...this._positions.values()].reduce((s, p) => s + (p.earnedUsd ?? 0), 0) +
      this._history.reduce((s, h) => s + h.earned8h, 0);
    return {
      activePositions: this._positions.size,
      totalEarnedUsd: +totalEarned.toFixed(2),
      historyCount: this._history.length,
      positions: this.getPositions(),
    };
  }
}

// ── 資金費率掃描器（獨立工具）────────────────────────────────────
export class FundingRateScanner {
  constructor(opts = {}) {
    this.exchanges = opts.exchanges ?? ["okx"];
    this.symbols = opts.symbols ?? [
      "BTC-USDT-SWAP",
      "ETH-USDT-SWAP",
      "SOL-USDT-SWAP",
      "BNB-USDT-SWAP",
      "DOGE-USDT-SWAP",
      "XRP-USDT-SWAP",
    ];
    this.topN = opts.topN ?? 5;
  }

  async scan() {
    const all = [];
    for (const ex of this.exchanges) {
      const rates = await fetchAllFundingRates(ex, this.symbols);
      rates.forEach((r) => {
        r.exchange = ex;
        all.push(r);
      });
    }
    all.sort((a, b) => Math.abs(b.annualizedRate ?? 0) - Math.abs(a.annualizedRate ?? 0));

    console.log("\n═══════════════════════════════════════════════════════");
    console.log("  資金費率掃描結果 (依年化費率排序)");
    console.log("═══════════════════════════════════════════════════════");
    console.log("  交易所   商品               8h費率     年化≈      方向");
    console.log("─────────────────────────────────────────────────────");

    for (const r of all.slice(0, this.topN)) {
      if (r.error) continue;
      const dir = r.fundingRate > 0 ? "多付空 → 建空" : "空付多 → 建多";
      console.log(
        `  ${(r.exchange ?? "").padEnd(8)} ${r.symbol.padEnd(18)} ` +
          `${(r.fundingRate * 100).toFixed(4).padStart(8)}%  ` +
          `${(r.annualizedRate * 100).toFixed(1).padStart(7)}%  ${dir}`,
      );
    }
    console.log("═══════════════════════════════════════════════════════\n");
    return all;
  }
}
