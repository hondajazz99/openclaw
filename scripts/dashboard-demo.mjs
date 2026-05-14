#!/usr/bin/env node
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
// dashboard-demo.mjs — 完整 Dashboard Demo（含熱重載、成交歷史、PnL 圖表）
// 用法: node scripts/dashboard-demo.mjs [--port=3210]
import { DashboardServer } from "./strategy-engine/dashboard/DashboardServer.mjs";
import { ConfigWatcher } from "./strategy-engine/utils/ConfigWatcher.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const port = +(args.find((a) => a.startsWith("--port="))?.slice(7) ?? 3210);

// ── 假策略清單（含 params 供 hot reload 展示）──────────────────────
const FAKE_STRATEGIES = [
  {
    name: "TX_MaCross_5_20",
    instrument: "TX00",
    broker: "capital",
    _enabled: true,
    autoExecute: false,
    params: { fast: 5, slow: 20 },
  },
  {
    name: "TX_Supertrend",
    instrument: "TX00",
    broker: "capital",
    _enabled: true,
    autoExecute: false,
    params: { atr: 10, mul: 3 },
  },
  {
    name: "TX_RSI_14",
    instrument: "TX00",
    broker: "capital",
    _enabled: true,
    autoExecute: false,
    params: { period: 14 },
  },
  {
    name: "TX_VolumeProfile",
    instrument: "TX00",
    broker: "capital",
    _enabled: true,
    autoExecute: false,
    params: { tickSize: 5 },
  },
  {
    name: "TX_SMC",
    instrument: "TX00",
    broker: "capital",
    _enabled: false,
    autoExecute: false,
    params: {},
  },
  {
    name: "BTC_MACD",
    instrument: "BTC-USDT-SWAP",
    broker: "okx",
    _enabled: true,
    autoExecute: false,
    params: { fast: 12, slow: 26 },
  },
  {
    name: "BTC_DCA",
    instrument: "BTC-USDT-SWAP",
    broker: "okx",
    _enabled: true,
    autoExecute: false,
    params: { dip: 0.03 },
  },
  {
    name: "TX_Harmonic",
    instrument: "TX00",
    broker: "capital",
    _enabled: false,
    autoExecute: false,
    params: {},
  },
];

// ── 假 RiskController ────────────────────────────────────────────
let rcCapital = 1_000_000;
let rcKilled = false;
const FAKE_RC = {
  status: () => ({
    capital: rcCapital,
    dailyPnl: Math.round((rcCapital - 1_000_000) * 0.1),
    drawdownPct: +((1 - rcCapital / 1_050_000) * 100).toFixed(2),
    killed: rcKilled,
    blockedCount: Math.floor(Math.random() * 3),
  }),
  resume: () => {
    rcKilled = false;
  },
};

// ── 假 FillTracker ──────────────────────────────────────────────
const fakeFills = [];
const FAKE_FT = {
  getPositions: () => ({
    TX00: { qty: 1, avgPrice: 18240, unrealizedPnl: 4200 },
    "BTC-USDT-SWAP": { qty: 0.03, avgPrice: 67850, unrealizedPnl: -320 },
  }),
};

const FAKE_ENGINE = {
  strategies: FAKE_STRATEGIES.map((s) => ({
    ...s,
    enable() {
      this._enabled = true;
    },
    disable() {
      this._enabled = false;
    },
  })),
  riskController: FAKE_RC,
  fillTracker: FAKE_FT,
  _running: true,
};

// ── Demo 設定檔（供 ConfigWatcher 監聽）─────────────────────────
const demoCfgPath = path.join(__dirname, "strategy-engine", "demo-hot-reload.json");
if (!existsSync(demoCfgPath)) {
  writeFileSync(
    demoCfgPath,
    JSON.stringify(
      {
        strategies: FAKE_STRATEGIES.map((s) => ({
          name: s.name,
          class: "MaCrossStrategy",
          instrument: s.instrument,
          broker: s.broker,
          params: s.params,
        })),
      },
      null,
      2,
    ),
  );
}

const configWatcher = new ConfigWatcher(
  demoCfgPath,
  {
    hotReload: async (newCfg, diff) => {
      console.log("[Demo] hotReload diff:", diff);
    },
  },
  { debounceMs: 300 },
);

// ── 啟動 Dashboard ───────────────────────────────────────────────
const srv = new DashboardServer({ port, engine: FAKE_ENGINE, broadcastMs: 2000 });
srv.configWatcher = configWatcher;
srv.start();

configWatcher.start();

// ── 模擬初始狀態 ─────────────────────────────────────────────────
srv.pushPosition("TX00", 1, 18240, 4200);
srv.pushPosition("BTC-USDT-SWAP", 0.03, 67850, -320);
srv.pushPnl(8400, 152300);
srv.pushCapital(FAKE_RC.status());

// 注入歷史 PnL（讓圖表有資料）
let fakePnl = 140000;
for (let i = 0; i < 40; i++) {
  fakePnl += (Math.random() - 0.45) * 5000;
  srv._pnlHistory.push({ ts: Date.now() - (40 - i) * 60000, value: Math.round(fakePnl) });
}
srv._totalPnl = fakePnl;

// ── 模擬訊號流 ──────────────────────────────────────────────────
const STRATS = ["TX_MaCross_5_20", "TX_RSI_14", "TX_Supertrend", "BTC_MACD"];
const INSTS = ["TX00", "TX00", "TX00", "BTC-USDT-SWAP"];
const DIRS = ["buy", "sell", "close_long", "close_short"];
const REASONS = [
  "EMA5↑EMA20 黃金交叉",
  "RSI=28 超賣反彈",
  "Supertrend 翻多",
  "MACD 信號線交叉",
  "ATR止損觸發",
  "時間止損",
];

let tick = 0;
let cumPnl = fakePnl;

setInterval(() => {
  tick++;
  const i = tick % STRATS.length;

  // 模擬訊號
  const dir = tick % 3 === 0 ? "close_long" : tick % 2 === 0 ? "sell" : "buy";
  srv.pushSignal({
    strategy: STRATS[i],
    instrument: INSTS[i],
    direction: dir,
    qty: 1,
    reason: REASONS[tick % REASONS.length],
  });

  // 模擬成交（每2筆訊號產生1筆成交）
  if (tick % 2 === 0) {
    const pnl = Math.round((Math.random() - 0.4) * 8000);
    cumPnl += pnl;
    const fill = {
      strategy: STRATS[i],
      instrument: INSTS[i],
      direction: dir === "buy" ? "buy" : "sell",
      qty: 1,
      fillPrice:
        dir === "buy"
          ? 18240 + Math.round(Math.random() * 200)
          : 18200 - Math.round(Math.random() * 200),
      pnl,
      dryRun: true,
    };
    srv.pushFill(fill);

    // 更新 PnL 歷史
    srv._pnlHistory.push({ ts: Date.now(), value: cumPnl });
    if (srv._pnlHistory.length > 120) srv._pnlHistory.shift();
    srv.pushPnl(cumPnl - fakePnl, cumPnl);

    // 更新 rcCapital 模擬
    rcCapital += pnl * 0.1;
  }

  // 模擬部位更新
  srv.pushPosition(
    "TX00",
    tick % 4 === 0 ? 0 : 1,
    18200 + tick * 3,
    Math.round((Math.random() - 0.4) * 10000),
  );

  // 每 10 次模擬風控警告
  if (tick % 10 === 0) {
    srv.pushAlert(`RiskController 檢查通過（第 ${tick} 次掃描）`, "info");
  }

  // 每 20 次模擬 RiskController 狀態更新
  if (tick % 5 === 0) {
    srv.pushCapital(FAKE_RC.status());
  }
}, 2000);

console.log(`\n🦞 OpenClaw Dashboard Demo 啟動`);
console.log(`   http://localhost:${port}`);
console.log(`\n   功能展示：`);
console.log(`   • 即時訊號流（每 2 秒）`);
console.log(`   • 成交歷史 Tab`);
console.log(`   • PnL 折線圖`);
console.log(`   • RiskController 狀態（資本、回撤）`);
console.log(`   • 熱重載：修改 ${demoCfgPath} 並儲存`);
console.log(`   • /api/reload POST 手動觸發重載\n`);

process.on("SIGINT", () => {
  configWatcher.stop();
  srv.stop();
  process.exit(0);
});
