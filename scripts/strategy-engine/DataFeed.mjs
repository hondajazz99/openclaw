import { readFileSync, existsSync, appendFileSync } from "node:fs";

const STATUS_FILE = "D:\\群益及元大API\\BrokerDesk\\state\\hft_service_status.json";
const HISTORY_FILE = "D:\\群益及元大API\\BrokerDesk\\state\\hft_price_history.json";
const SNAP_FILE = "D:\\群益及元大API\\BrokerDesk\\state\\hft_quote_snapshot.json";

export class DataFeed {
  constructor() {
    this._capitalPrices = {}; // stockNo → last price
    this._okxPrices = {}; // instId → last price
    this._listeners = []; // { instrument, broker, callback }
    this._history = this._loadHistory();
    this._barBuilders = {}; // instrument → {open,high,low,close,volume,barTime}
    this._barInterval = 60000; // 1-minute bars
  }

  _loadHistory() {
    if (existsSync(HISTORY_FILE)) {
      try {
        return JSON.parse(readFileSync(HISTORY_FILE, "utf-8"));
      } catch {}
    }
    return {};
  }

  subscribe(instrument, broker, callback) {
    this._listeners.push({ instrument, broker, callback });
  }

  // Returns last known price for an instrument
  getPrice(instrument, broker) {
    if (broker === "capital") return this._capitalPrices[instrument] ?? null;
    if (broker === "okx") return this._okxPrices[instrument] ?? null;
    return null;
  }

  // Poll Capital status file and quote snapshot
  pollCapital() {
    if (!existsSync(STATUS_FILE)) return;
    try {
      // Read quote snapshot for actual prices
      if (existsSync(SNAP_FILE)) {
        const snap = JSON.parse(readFileSync(SNAP_FILE, "utf-8"));
        for (const [symbol, price] of Object.entries(snap.prices || {})) {
          if (this._capitalPrices[symbol] !== price) {
            this._capitalPrices[symbol] = price;
            this._emitTick(symbol, "capital", price, new Date());
          }
        }
      }
    } catch {}
  }

  // Poll OKX — called externally with price data obtained from MCP
  pollOkxPrice(instId, price) {
    if (this._okxPrices[instId] !== price) {
      this._okxPrices[instId] = price;
      this._emitTick(instId, "okx", price, new Date());
    }
  }

  // ── IB / 外部直接注入已成形的 Bar ─────────────────────────────
  // 適用於 IB realtimeBar (5s) 或 historicalData (完整 OHLCV)
  pushBar(instrument, broker, bar) {
    // bar: { open, high, low, close, volume, time }
    for (const l of this._listeners) {
      if (l.instrument === instrument && l.broker === broker) {
        l.callback({ type: "bar", bar });
      }
    }
  }

  // IB tick price → update internal price + emit tick event
  pushTick(instrument, broker, price) {
    this._emitTick(instrument, broker, price, new Date());
  }

  _emitTick(instrument, broker, price, time) {
    // Build 1-min bar
    const key = `${broker}:${instrument}`;
    if (!this._barBuilders[key]) {
      this._barBuilders[key] = {
        open: price,
        high: price,
        low: price,
        close: price,
        volume: 0,
        barStart: time,
      };
    }
    const bar = this._barBuilders[key];
    bar.high = Math.max(bar.high, price);
    bar.low = Math.min(bar.low, price);
    bar.close = price;

    // Check if bar is complete
    if (time - bar.barStart >= this._barInterval) {
      const completed = {
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume,
        time: bar.barStart.toISOString(),
      };
      this._barBuilders[key] = {
        open: price,
        high: price,
        low: price,
        close: price,
        volume: 0,
        barStart: time,
      };
      // Emit bar to listeners
      for (const l of this._listeners) {
        if (l.instrument === instrument && l.broker === broker)
          l.callback({ type: "bar", bar: completed });
      }
    } else {
      // Emit tick to listeners
      for (const l of this._listeners) {
        if (l.instrument === instrument && l.broker === broker)
          l.callback({ type: "tick", price, time });
      }
    }
  }
}
