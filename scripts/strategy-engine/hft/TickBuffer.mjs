// TickBuffer.mjs — Tick 環形緩衝區（無鎖高效設計）
// 儲存最近 N 筆 tick，提供快速統計方法
export class TickBuffer {
  constructor(capacity = 2000) {
    this.capacity = capacity;
    this._buf = new Array(capacity);
    this._head = 0; // 寫入指標
    this._size = 0; // 實際筆數

    // 快取統計（每次 push 更新）
    this._cumVolBuy = 0;
    this._cumVolSell = 0;
    this._cumVwapNum = 0; // Σ price*vol
    this._cumVwapDen = 0; // Σ vol
  }

  /** 推入一筆 tick
   * @param {{ time:number, price:number, qty:number, side:'B'|'S'|'', ask:number, bid:number }} tick
   */
  push(tick) {
    const old = this._buf[this._head];
    if (old) {
      // 剔除舊值的累計
      if (old.side === "B") this._cumVolBuy -= old.qty;
      else this._cumVolSell -= old.qty;
      this._cumVwapNum -= old.price * old.qty;
      this._cumVwapDen -= old.qty;
    }
    this._buf[this._head] = tick;
    this._head = (this._head + 1) % this.capacity;
    if (this._size < this.capacity) this._size++;

    // 更新累計
    if (tick.side === "B") this._cumVolBuy += tick.qty;
    else this._cumVolSell += tick.qty;
    this._cumVwapNum += tick.price * tick.qty;
    this._cumVwapDen += tick.qty;
  }

  get size() {
    return this._size;
  }

  /** 取最後 n 筆（從新到舊） */
  last(n = this._size) {
    const count = Math.min(n, this._size);
    const result = [];
    for (let i = 1; i <= count; i++) {
      const idx = (this._head - i + this.capacity) % this.capacity;
      result.push(this._buf[idx]);
    }
    return result;
  }

  /** 最新 tick */
  latest() {
    if (this._size === 0) return null;
    return this._buf[(this._head - 1 + this.capacity) % this.capacity];
  }

  /** 最近 n 筆的成交量加權平均價 (VWAP) */
  vwap(n = this._size) {
    if (n >= this._size) {
      return this._cumVwapDen > 0 ? this._cumVwapNum / this._cumVwapDen : 0;
    }
    const ticks = this.last(n);
    let num = 0,
      den = 0;
    for (const t of ticks) {
      num += t.price * t.qty;
      den += t.qty;
    }
    return den > 0 ? num / den : 0;
  }

  /** 買入成交量 vs 賣出成交量（最近 n 筆） */
  volumeRatio(n = this._size) {
    const ticks = this.last(n);
    let buy = 0,
      sell = 0;
    for (const t of ticks) {
      if (t.side === "B") buy += t.qty;
      else sell += t.qty;
    }
    const total = buy + sell;
    return { buy, sell, ratio: total > 0 ? buy / total : 0.5 };
  }

  /** 最近 n 筆的上漲 tick 數量 */
  upticks(n = 50) {
    const ticks = this.last(n);
    let up = 0;
    for (let i = 1; i < ticks.length; i++) {
      if (ticks[i - 1].price > ticks[i].price) up++;
    }
    return up;
  }

  /** 最近 n 筆的下跌 tick 數量 */
  downticks(n = 50) {
    const ticks = this.last(n);
    let dn = 0;
    for (let i = 1; i < ticks.length; i++) {
      if (ticks[i - 1].price < ticks[i].price) dn++;
    }
    return dn;
  }

  /** 最近 n 筆的價格標準差（波動率代理） */
  stdDev(n = 50) {
    const ticks = this.last(n);
    if (ticks.length < 2) return 0;
    const prices = ticks.map((t) => t.price);
    const mean = prices.reduce((a, b) => a + b, 0) / prices.length;
    const variance = prices.reduce((s, p) => s + (p - mean) ** 2, 0) / prices.length;
    return Math.sqrt(variance);
  }

  /** 最近 windowMs 毫秒內的 tick 數量（到達速率） */
  arrivalRate(windowMs = 1000) {
    const now = Date.now();
    const ticks = this.last();
    return ticks.filter((t) => now - t.time <= windowMs).length;
  }
}
