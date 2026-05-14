// OrderBookAnalyzer.mjs — 訂單簿（Level 2）深度分析
// 輸入: { bids: [[price, qty], ...], asks: [[price, qty], ...] }
export class OrderBookAnalyzer {
  constructor() {
    this._book = { bids: [], asks: [] };
    this._prevMid = null;
    this._history = []; // { time, mid, imbalance }
    this._maxHist = 200;
  }

  update(book) {
    this._book = book;
    const mid = this.midPrice();
    const imb = this.imbalance(5);
    const entry = { time: Date.now(), mid, imbalance: imb };
    this._history.push(entry);
    if (this._history.length > this._maxHist) this._history.shift();
    this._prevMid = mid;
  }

  get bids() {
    return this._book.bids ?? [];
  }
  get asks() {
    return this._book.asks ?? [];
  }

  /** 最優買價 */
  bestBid() {
    return this.bids[0]?.[0] ?? 0;
  }
  /** 最優賣價 */
  bestAsk() {
    return this.asks[0]?.[0] ?? 0;
  }
  /** 中間價 */
  midPrice() {
    return (this.bestBid() + this.bestAsk()) / 2;
  }
  /** 買賣價差（絕對值） */
  spread() {
    return this.bestAsk() - this.bestBid();
  }
  /** 買賣價差（比例） */
  spreadPct() {
    const m = this.midPrice();
    return m > 0 ? this.spread() / m : 0;
  }

  /** 訂單簿不平衡指標 [-1, +1]
   *  +1 = 完全買方主導（bid 量遠大於 ask），價格可能上漲
   *  -1 = 完全賣方主導
   */
  imbalance(levels = 5) {
    const bidVol = this.bids.slice(0, levels).reduce((s, [, q]) => s + q, 0);
    const askVol = this.asks.slice(0, levels).reduce((s, [, q]) => s + q, 0);
    const total = bidVol + askVol;
    return total > 0 ? (bidVol - askVol) / total : 0;
  }

  /** 加權中間價（考慮第一檔量） */
  weightedMidPrice() {
    const bidPrice = this.bestBid(),
      bidQty = this.bids[0]?.[1] ?? 1;
    const askPrice = this.bestAsk(),
      askQty = this.asks[0]?.[1] ?? 1;
    return (bidPrice * askQty + askPrice * bidQty) / (bidQty + askQty);
  }

  /** 市場衝擊估算：吃掉 qty 數量需要的平均成本 */
  marketImpact(side, qty) {
    const levels = side === "buy" ? this.asks : this.bids;
    let remaining = qty,
      totalCost = 0;
    for (const [price, vol] of levels) {
      const fill = Math.min(remaining, vol);
      totalCost += fill * price;
      remaining -= fill;
      if (remaining <= 0) break;
    }
    const avg = qty > remaining ? totalCost / (qty - remaining) : 0;
    const mid = this.midPrice();
    return { avgPrice: avg, slippage: Math.abs(avg - mid), unfilled: remaining };
  }

  /** 偵測大單（冰山單）：某一價位量 > threshold 倍平均 */
  detectLargeOrders(thresholdMultiple = 5) {
    const large = [];
    const allLevels = [...this.bids.slice(0, 10), ...this.asks.slice(0, 10)];
    const avgVol = allLevels.reduce((s, [, q]) => s + q, 0) / (allLevels.length || 1);
    for (const [price, qty] of this.bids.slice(0, 10)) {
      if (qty > avgVol * thresholdMultiple) large.push({ side: "bid", price, qty });
    }
    for (const [price, qty] of this.asks.slice(0, 10)) {
      if (qty > avgVol * thresholdMultiple) large.push({ side: "ask", price, qty });
    }
    return large;
  }

  /** 訂單流毒性（VPIN 代理）：最近 N 個 snapshot 的不平衡變化方差 */
  toxicity(n = 20) {
    if (this._history.length < n) return 0;
    const recent = this._history.slice(-n).map((h) => h.imbalance);
    const mean = recent.reduce((a, b) => a + b, 0) / n;
    const variance = recent.reduce((s, v) => s + (v - mean) ** 2, 0) / n;
    return Math.sqrt(variance);
  }

  /** 中間價動量（最近 n 個 snapshot） */
  midMomentum(n = 10) {
    if (this._history.length < n) return 0;
    const hist = this._history.slice(-n);
    return hist[hist.length - 1].mid - hist[0].mid;
  }
}
