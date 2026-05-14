// PairsTradingStrategy.mjs — 配對交易 / 統計套利
// 移植自：https://github.com/nickmccullum/algorithmic-trading/pairs-trading
// 開源參考：QuantLib pairs trading / freqtrade StatisticalArbitrageStrategy
//
// 邏輯：
//   1. 對兩支相關商品計算 OLS 對沖比率 hedgeRatio
//   2. 計算 spread = log(priceA) - hedgeRatio * log(priceB)
//   3. Z-score(spread) > entryZ  → 賣 A 買 B（spread 將均值回歸）
//   4. Z-score(spread) < -entryZ → 買 A 賣 B
//   5. |Z-score| < exitZ → 全數平倉
//   6. 計算半衰期確認均值回歸特性
//
// 適用對子：BTC/ETH、ES/NQ、TX/SGX MSCI Taiwan
import { ArbitrageBase } from "./ArbitrageBase.mjs";

export class PairsTradingStrategy extends ArbitrageBase {
  constructor(config) {
    super(config);
    this.lookback = this.params.lookback ?? 60; // 計算 Z-score 的視窗
    this.entryZ = this.params.entryZ ?? 2.0; // 進場 Z-score 門檻
    this.exitZ = this.params.exitZ ?? 0.5; // 出場 Z-score 門檻
    this.stopZ = this.params.stopZ ?? 3.5; // 止損 Z-score
    this.useLog = this.params.useLog ?? true; // 用 log 價格
    this.minHalfLife = this.params.minHalfLife ?? 1; // 最小半衰期（天）
    this.maxHalfLife = this.params.maxHalfLife ?? 30; // 最大半衰期（天）
  }

  _getSpread(closesA, closesB) {
    const n = Math.min(closesA.length, closesB.length, this.lookback * 2);
    const cA = closesA.slice(-n).map((v) => (this.useLog ? Math.log(v) : v));
    const cB = closesB.slice(-n).map((v) => (this.useLog ? Math.log(v) : v));
    const hr = this.hedgeRatio(cB, cA); // A = hr * B + ε
    const spread = cA.map((a, i) => a - hr * cB[i]);
    return { spread, hr };
  }

  _evaluate() {
    const minBars = this.lookback + 5;
    if (this.barCountA() < minBars || this.barCountB() < minBars) return;

    const cA = this.closesA();
    const cB = this.closesB();
    const { spread, hr } = this._getSpread(cA, cB);
    const window = spread.slice(-this.lookback);
    const z = this.zScore(window);
    const hl = this.halfLife(window);

    // 半衰期太長或太短不適合均值回歸
    if (hl < this.minHalfLife || hl > this.maxHalfLife) return;

    const lastA = cA[cA.length - 1];
    const lastB = cB[cB.length - 1];

    // 止損
    if (this.isOpen() && Math.abs(z) > this.stopZ) {
      if (this._position === 1)
        this.signal(
          "close_spread",
          `配對止損 Z=${z.toFixed(2)} HR=${hr.toFixed(3)}`,
          "sell",
          "buy",
        );
      if (this._position === -1)
        this.signal(
          "close_spread",
          `配對止損 Z=${z.toFixed(2)} HR=${hr.toFixed(3)}`,
          "buy",
          "sell",
        );
      this._position = 0;
      return;
    }

    // 出場
    if (this.isOpen() && Math.abs(z) < this.exitZ) {
      if (this._position === 1)
        this.signal("close_spread", `配對平倉 Z=${z.toFixed(2)} 均值回歸`, "sell", "buy");
      if (this._position === -1)
        this.signal("close_spread", `配對平倉 Z=${z.toFixed(2)} 均值回歸`, "buy", "sell");
      this._position = 0;
      return;
    }

    if (this.isOpen()) return;

    const reason = `配對套利 Z=${z.toFixed(2)} HR=${hr.toFixed(3)} HL=${hl.toFixed(1)}天 A=${lastA.toFixed(2)} B=${lastB.toFixed(2)}`;

    // Z > entryZ → spread 偏高 → 賣 A 買 B
    if (z > this.entryZ) {
      this.signal("open_spread", "↓ " + reason, "sell", "buy");
      this._position = 1;
    }
    // Z < -entryZ → spread 偏低 → 買 A 賣 B
    else if (z < -this.entryZ) {
      this.signal("open_spread", "↑ " + reason, "buy", "sell");
      this._position = -1;
    }
  }
}
