// FuturesCashArbitrageStrategy.mjs — 期現套利（Futures vs Cash/Spot）
// 移植自：TradingView Index Arbitrage Script / CME BTC Futures vs Spot
// 邏輯：
//   理論期貨價 = 現貨價 × e^(riskFreeRate × T)
//   實際基差 = 期貨價 - 現貨價
//   Z-score(基差) > entryZ → 期貨溢價過高 → 賣期貨 買現貨（等到期收斂）
//   Z-score(基差) < -entryZ → 期貨折價 → 買期貨 賣現貨
//
// 適用：BTC 永續合約 vs 現貨、ES 指數期貨 vs SPY
// Leg A = 期貨，Leg B = 現貨/ETF
import { ArbitrageBase } from "./ArbitrageBase.mjs";

export class FuturesCashArbitrageStrategy extends ArbitrageBase {
  constructor(config) {
    super(config);
    this.lookback = this.params.lookback ?? 30;
    this.entryZ = this.params.entryZ ?? 2.0;
    this.exitZ = this.params.exitZ ?? 0.5;
    this.stopZ = this.params.stopZ ?? 3.5;
    this.riskFree = this.params.riskFree ?? 0.05; // 無風險利率（年化）
    // daysToExpiry: 若為永續合約設 0（使用融資費率邏輯）
    this.daysToExpiry = this.params.daysToExpiry ?? 0;
    // fundingRate: 永續合約 8 小時資金費率
    this.fundingRate = this.params.fundingRate ?? 0.0001;
  }

  _theoreticalBasis(spotPrice) {
    if (this.daysToExpiry > 0) {
      // 有到期日：基差 = Spot × (e^(r×T) - 1)
      const T = this.daysToExpiry / 365;
      return spotPrice * (Math.exp(this.riskFree * T) - 1);
    } else {
      // 永續合約：理論基差由資金費率決定（每8小時）
      return spotPrice * this.fundingRate * 3; // 約日化
    }
  }

  _evaluate() {
    const minBars = this.lookback + 5;
    if (this.barCountA() < minBars || this.barCountB() < minBars) return;

    const futPrices = this.closesA(); // 期貨
    const spotPrices = this.closesB(); // 現貨
    const n = Math.min(futPrices.length, spotPrices.length);

    // 實際基差序列
    const bases = Array.from(
      { length: n },
      (_, i) => futPrices[futPrices.length - n + i] - spotPrices[spotPrices.length - n + i],
    );

    const window = bases.slice(-this.lookback);
    const z = this.zScore(window);
    const futPrice = futPrices[futPrices.length - 1];
    const spotPrice = spotPrices[spotPrices.length - 1];
    const basis = futPrice - spotPrice;
    const theorBasis = this._theoreticalBasis(spotPrice);
    const basisPct = (((basis - theorBasis) / spotPrice) * 100).toFixed(3);

    // 止損
    if (this.isOpen() && Math.abs(z) > this.stopZ) {
      if (this._position === 1)
        this.signal("close_spread", `期現止損 Z=${z.toFixed(2)}`, "buy", "sell");
      if (this._position === -1)
        this.signal("close_spread", `期現止損 Z=${z.toFixed(2)}`, "sell", "buy");
      this._position = 0;
      return;
    }

    // 出場
    if (this.isOpen() && Math.abs(z) < this.exitZ) {
      if (this._position === 1)
        this.signal("close_spread", `期現平倉 Z=${z.toFixed(2)} 基差收斂`, "buy", "sell");
      if (this._position === -1)
        this.signal("close_spread", `期現平倉 Z=${z.toFixed(2)} 基差收斂`, "sell", "buy");
      this._position = 0;
      return;
    }

    if (this.isOpen()) return;

    const reason = `期現套利 Z=${z.toFixed(2)} 期貨=${futPrice.toFixed(2)} 現貨=${spotPrice.toFixed(2)} 基差偏離=${basisPct}%`;

    // 期貨溢價過高 → 賣期貨 買現貨
    if (z > this.entryZ) {
      this.signal("open_spread", `↓ ${reason}`, "sell", "buy");
      this._position = 1;
    }
    // 期貨折價 → 買期貨 賣現貨
    else if (z < -this.entryZ) {
      this.signal("open_spread", `↑ ${reason}`, "buy", "sell");
      this._position = -1;
    }
  }
}
