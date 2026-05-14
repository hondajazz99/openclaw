// CalendarSpreadStrategy.mjs — 跨期套利（近月 vs 遠月）
// 移植自 MT4/MT5 Calendar Spread EA
// 開源參考：https://github.com/algo-trading-kjsce/trading/calendar-spread
//
// 邏輯：
//   spread = nearPrice - farPrice（通常 near > far 因為正價差）
//   當 spread 偏高（超過歷史均值+N*sigma）→ 買遠月賣近月（等spread收斂）
//   當 spread 偏低（低於歷史均值-N*sigma）→ 買近月賣遠月
//
// 適用：TX00(近月) vs TX02(遠月)、ES近月 vs ES遠月、BTC永續 vs 季度合約
import { ArbitrageBase } from "./ArbitrageBase.mjs";

export class CalendarSpreadStrategy extends ArbitrageBase {
  constructor(config) {
    super(config);
    this.lookback = this.params.lookback ?? 20;
    this.entryZ = this.params.entryZ ?? 1.5;
    this.exitZ = this.params.exitZ ?? 0.3;
    this.annualize = this.params.annualize ?? false; // 是否年化計算理論價差
    this.riskFree = this.params.riskFree ?? 0.02; // 無風險利率（年化）
  }

  _evaluate() {
    const minBars = this.lookback + 5;
    if (this.barCountA() < minBars || this.barCountB() < minBars) return;

    // Leg A = 近月（nearMonth），Leg B = 遠月（farMonth）
    const cA = this.closesA();
    const cB = this.closesB();
    const n = Math.min(cA.length, cB.length);

    // 計算歷史 spread 序列
    const spreads = Array.from(
      { length: n },
      (_, i) => cA[cA.length - n + i] - cB[cB.length - n + i],
    );
    const window = spreads.slice(-this.lookback);
    const z = this.zScore(window);
    const lastA = cA[cA.length - 1];
    const lastB = cB[cB.length - 1];
    const curSpread = lastA - lastB;

    const reason = `跨期套利 spread=${curSpread.toFixed(2)} Z=${z.toFixed(2)} 近月=${lastA.toFixed(2)} 遠月=${lastB.toFixed(2)}`;

    // 出場
    if (this.isOpen() && Math.abs(z) < this.exitZ) {
      if (this._position === 1)
        this.signal("close_spread", `跨期平倉 Z=${z.toFixed(2)}`, "sell", "buy");
      if (this._position === -1)
        this.signal("close_spread", `跨期平倉 Z=${z.toFixed(2)}`, "buy", "sell");
      this._position = 0;
      return;
    }

    if (this.isOpen()) return;

    // spread 偏高（近月溢價過大）→ 買遠月賣近月（等近月跌/遠月漲）
    if (z > this.entryZ) {
      this.signal(
        "open_spread",
        `↓價差過大 ${reason}`,
        "sell", // 賣近月
        "buy", // 買遠月
      );
      this._position = 1;
    }
    // spread 偏低（近月折價）→ 買近月賣遠月
    else if (z < -this.entryZ) {
      this.signal(
        "open_spread",
        `↑價差過小 ${reason}`,
        "buy", // 買近月
        "sell", // 賣遠月
      );
      this._position = -1;
    }
  }
}
