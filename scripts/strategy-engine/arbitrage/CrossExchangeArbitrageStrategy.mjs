// CrossExchangeArbitrageStrategy.mjs — 跨交易所套利
// 移植自：crypto-trading-bot exchange-arbitrage 模組
// 開源參考：https://github.com/Haehnchen/crypto-trading-bot
//           https://github.com/ccxt/ccxt/tree/master/examples
//
// 邏輯：
//   同一資產在兩個交易所同時報價，當差價 > 手續費+滑點門檻
//   → 在低價所買入，在高價所賣出
//
// 使用 ccxt 實時獲取兩所報價
// Leg A = ExchangeA（如 OKX）
// Leg B = ExchangeB（如 Binance）
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
import { writeFileSync } from "node:fs";

const ARBI_LOG = "D:\\群益及元大API\\BrokerDesk\\state\\hft_arb_opportunities.jsonl";

export class CrossExchangeArbitrageStrategy {
  constructor(config) {
    this.name = config.name;
    this.params = config.params ?? {};
    this.autoExecute = config.auto ?? false;
    this._enabled = true;
    this._signals = [];
    this._position = 0;

    // 商品
    this.symbol = this.params.symbol ?? "BTC/USDT";
    // 手續費率（taker，各方加總）
    this.feePct = this.params.feePct ?? 0.001; // 0.1%
    // 最小利差門檻（高於手續費）
    this.minSpreadPct = this.params.minSpreadPct ?? 0.003; // 0.3%
    // 冷卻秒數
    this.cooldownSec = this.params.cooldownSec ?? 30;
    this._lastTradeAt = 0;

    // ccxt 交易所實例
    this._exchangeA = null;
    this._exchangeB = null;
    this._initExchanges(config);
  }

  _initExchanges(config) {
    try {
      const ccxt = require("ccxt");
      const aCfg = config.exchangeA ?? {};
      const bCfg = config.exchangeB ?? {};
      const ExA = ccxt[aCfg.id ?? "okx"];
      const ExB = ccxt[bCfg.id ?? "binance"];
      if (ExA)
        this._exchangeA = new ExA({
          apiKey: aCfg.apiKey ?? "",
          secret: aCfg.secret ?? "",
          sandbox: aCfg.sandbox ?? true,
        });
      if (ExB)
        this._exchangeB = new ExB({
          apiKey: bCfg.apiKey ?? "",
          secret: bCfg.secret ?? "",
          sandbox: bCfg.sandbox ?? true,
        });
    } catch (e) {
      console.warn("[CrossExchangeArb] ccxt 初始化失敗:", e.message);
    }
  }

  // 外部定時調用（由 ArbitrageEngine 每秒呼叫）
  async scan() {
    if (!this._exchangeA || !this._exchangeB) return;
    if (Date.now() - this._lastTradeAt < this.cooldownSec * 1000) return;

    try {
      const [tickA, tickB] = await Promise.all([
        this._exchangeA.fetchTicker(this.symbol),
        this._exchangeB.fetchTicker(this.symbol),
      ]);

      const bidA = tickA.bid,
        askA = tickA.ask;
      const bidB = tickB.bid,
        askB = tickB.ask;

      // 在 A 買 B 賣：A ask < B bid，扣手續費後有利潤
      const spreadAB = (bidB - askA) / askA - this.feePct * 2;
      // 在 B 買 A 賣：B ask < A bid
      const spreadBA = (bidA - askB) / askB - this.feePct * 2;

      if (spreadAB > this.minSpreadPct && this._position === 0) {
        const reason = `跨所套利: 在${this.params.exchangeA?.id ?? "A"}買@${askA} 在${this.params.exchangeB?.id ?? "B"}賣@${bidB} 利差=${(spreadAB * 100).toFixed(3)}%`;
        this._signals.push({
          time: new Date().toISOString(),
          type: "spread",
          strategy: this.name,
          direction: "open_spread",
          reason,
          autoExecute: this.autoExecute,
          legA: {
            instrument: this.symbol,
            broker: this.params.exchangeA?.id ?? "okx",
            direction: "buy",
            price: askA,
            qty: this.params.qty ?? 0.01,
          },
          legB: {
            instrument: this.symbol,
            broker: this.params.exchangeB?.id ?? "binance",
            direction: "sell",
            price: bidB,
            qty: this.params.qty ?? 0.01,
          },
          spreadPct: spreadAB,
        });
        this._appendLog({
          symbol: this.symbol,
          type: "AB",
          spreadPct: spreadAB,
          askA,
          bidB,
          time: new Date().toISOString(),
        });
        this._lastTradeAt = Date.now();
      } else if (spreadBA > this.minSpreadPct && this._position === 0) {
        const reason = `跨所套利: 在${this.params.exchangeB?.id ?? "B"}買@${askB} 在${this.params.exchangeA?.id ?? "A"}賣@${bidA} 利差=${(spreadBA * 100).toFixed(3)}%`;
        this._signals.push({
          time: new Date().toISOString(),
          type: "spread",
          strategy: this.name,
          direction: "open_spread",
          reason,
          autoExecute: this.autoExecute,
          legA: {
            instrument: this.symbol,
            broker: this.params.exchangeA?.id ?? "okx",
            direction: "sell",
            price: bidA,
            qty: this.params.qty ?? 0.01,
          },
          legB: {
            instrument: this.symbol,
            broker: this.params.exchangeB?.id ?? "binance",
            direction: "buy",
            price: askB,
            qty: this.params.qty ?? 0.01,
          },
          spreadPct: spreadBA,
        });
        this._appendLog({
          symbol: this.symbol,
          type: "BA",
          spreadPct: spreadBA,
          askB,
          bidA,
          time: new Date().toISOString(),
        });
        this._lastTradeAt = Date.now();
      }
    } catch (e) {
      // 網路錯誤靜默忽略
    }
  }

  _appendLog(entry) {
    try {
      writeFileSync(ARBI_LOG, JSON.stringify(entry) + "\n", { flag: "a", encoding: "utf-8" });
    } catch {}
  }

  popSignals() {
    const s = [...this._signals];
    this._signals = [];
    return s;
  }
  get enabled() {
    return this._enabled;
  }
}
