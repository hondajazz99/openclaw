#!/usr/bin/env node
/**
 * live-risk-monitor.mjs — 即時壓力監控主程式
 *
 * 功能（全模組整合）：
 *   ┌─ 資料層 ─────────────────────────────────────────────────────┐
 *   │  OsQuoteFeed   → os_latest_quote_event.json 秒級即時報價     │
 *   │  Log 增量 tail → hft-service/YYYYMMDD.log 只讀新增 bytes     │
 *   │  QmdReader     → TXF1/MXF1 3年日K（VaR 基準線）              │
 *   │  YahooFinance  → GC/CL/ES 長期日K（補充歷史）                │
 *   └──────────────────────────────────────────────────────────────┘
 *   ┌─ 分析層 ─────────────────────────────────────────────────────┐
 *   │  MTM P&L       → 每筆部位即時市值損益                        │
 *   │  RiskAnalytics → 滾動 VaR / CVaR / Sharpe（自動更新）        │
 *   │  Stress        → 2008金融海嘯等 8 個情境（即時價格代入）      │
 *   │  CorrelMonitor → ES/NQ beta 追蹤，相關性異常偵測             │
 *   │  MarkowitzOpt  → 歷史最佳組合建議（啟動時計算一次）          │
 *   └──────────────────────────────────────────────────────────────┘
 *   ┌─ 輸出層 ─────────────────────────────────────────────────────┐
 *   │  Terminal UI   → ANSI 即時更新看板（原地覆寫，不捲動）        │
 *   │  DashboardServer → WebSocket 推播（http://localhost:PORT）    │
 *   │  NotifyManager → LINE / Discord / Telegram 警報              │
 *   │  RiskController → 自動熔斷（超過日損失上限時停止更新）        │
 *   └──────────────────────────────────────────────────────────────┘
 *
 * 用法：
 *   node scripts/live-risk-monitor.mjs
 *   node scripts/live-risk-monitor.mjs --port=3001        # 自訂 Dashboard 埠
 *   node scripts/live-risk-monitor.mjs --no-dashboard     # 不啟動 web 看板
 *   node scripts/live-risk-monitor.mjs --poll=3000        # 輪詢間隔（ms）
 *   node scripts/live-risk-monitor.mjs --no-hist          # 跳過歷史 VaR 計算
 *   node scripts/live-risk-monitor.mjs --config=my.json   # 自訂持倉設定檔
 *
 * 持倉設定檔格式（JSON）：
 *   {
 *     "capital": 2000000,
 *     "maxDailyLossUsd": 50000,
 *     "varAlertPct": 0.02,
 *     "positions": [
 *       { "symbol": "ES0000", "instrument": "ES",   "qty": 1, "side": "long",  "entry": 7400, "pointValue": 50  },
 *       { "symbol": "NQ0000", "instrument": "NQ",   "qty": 2, "side": "long",  "entry": 29000,"pointValue": 20  },
 *       { "symbol": "TX00AM", "instrument": "TXF1", "qty": 3, "side": "long",  "entry": 22000,"pointValue": 200,
 *         "decimal": 0 }
 *     ]
 *   }
 */

import { existsSync, readFileSync, statSync, createReadStream } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// live-risk-monitor.mjs 在 scripts/ 目錄下，所以直接指向 strategy-engine/
const E = (p) => pathToFileURL(path.join(__dirname, "strategy-engine", p)).href;

// ── CLI 參數解析 ──────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const portArg = parseInt(argv.find((a) => a.startsWith("--port="))?.slice(7) ?? "3001", 10);
const pollMs = parseInt(argv.find((a) => a.startsWith("--poll="))?.slice(7) ?? "2000", 10);
const noDashboard = argv.includes("--no-dashboard");
const noHist = argv.includes("--no-hist");
const configFile = argv.find((a) => a.startsWith("--config="))?.slice(9);

// ── 預設持倉設定 ─────────────────────────────────────────────────────
const DEFAULT_CONFIG = {
  capital: 2_000_000,
  maxDailyLossUsd: 100_000, // 日虧損上限 (USD 計算基礎)
  varAlertPct: 0.025, // VaR > 2.5% 時警報
  varConfidence: 0.95,
  varWindow: 252, // 歷史 VaR 用 252 根
  stressRefreshSec: 300, // 壓力情境每 5 分鐘重算
  varRefreshSec: 60, // VaR 每 60 秒重算
  positions: [
    { symbol: "ES0000", instrument: "ES", qty: 1, side: "long", entry: 7400, pointValue: 50 },
    { symbol: "NQ0000", instrument: "NQ", qty: 1, side: "long", entry: 29000, pointValue: 20 },
  ],
};

// ── ANSI 工具 ─────────────────────────────────────────────────────────
const ANSI = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  cyan: "\x1b[36m",
  white: "\x1b[37m",
  gray: "\x1b[90m",
  bgRed: "\x1b[41m",
  bgGreen: "\x1b[42m",
  clrLine: "\x1b[2K",
  up: (n) => `\x1b[${n}A`,
  clrScreen: "\x1b[2J\x1b[H",
};
const c = (col, s) => `${ANSI[col]}${s}${ANSI.reset}`;
const bold = (s) => c("bold", s);
const fmt = (n, dec = 2) => (typeof n === "number" ? n.toFixed(dec) : "—");
const pct = (n, dec = 2) => `${n >= 0 ? "+" : ""}${fmt(n * 100, dec)}%`;
const usd = (n) =>
  `${n >= 0 ? "+" : "-"}$${Math.abs(n).toLocaleString("en", { maximumFractionDigits: 0 })}`;

// ── Log 增量 tail 解析（讀新增 bytes，不重掃全檔）───────────────────
const LOG_RE =
  /^\[(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d+)\] \[os-event\] QuoteLONG\s+stockIdx=\d+\s+stockNo=(\S+)\s+name=\S+\s+open=(\d+)\s+high=(\d+)\s+low=(\d+)\s+close=(\d+)\s+bid=(\d+)\s+ask=(\d+)\s+qty=(\d+)\s+decimal=(\d+)/;
const OS_LATEST_PATH = "D:\\群益及元大API\\BrokerDesk\\state\\os_latest_quote_event.json";
const HFT_LOG_DIR = "D:\\群益及元大API\\BrokerDesk\\logs\\hft-service";

function twLocalToMs(s) {
  return new Date(s.replace(" ", "T") + "+08:00").getTime();
}

async function tailNewTicks(logPath, lastOffset, symSet) {
  if (!existsSync(logPath)) return { ticks: [], offset: lastOffset };
  const stat = statSync(logPath);
  if (stat.size <= lastOffset) return { ticks: [], offset: lastOffset };

  const ticks = [];
  await new Promise((resolve, reject) => {
    const rl = createInterface({
      input: createReadStream(logPath, { start: lastOffset }),
      crlfDelay: Infinity,
    });
    rl.on("line", (line) => {
      if (!line.includes("[os-event]") || !line.includes("QuoteLONG")) return;
      const m = LOG_RE.exec(line);
      if (!m) return;
      const [, timeStr, stockNo, , , , closeRaw, bidRaw, , qtyRaw, decRaw] = m;
      if (symSet && !symSet.has(stockNo.toUpperCase())) return;
      const ts = twLocalToMs(timeStr);
      const dec = parseInt(decRaw, 10);
      const factor = Math.pow(10, dec);
      const rawC = parseInt(closeRaw, 10);
      const rawB = parseInt(bidRaw, 10);
      const price = (rawC > 0 ? rawC : rawB) / factor;
      if (!price || price <= 0 || !isFinite(price)) return;
      ticks.push({ ts, price, qty: parseInt(qtyRaw, 10), symbol: stockNo });
    });
    rl.on("close", resolve);
    rl.on("error", reject);
  });
  return { ticks, offset: stat.size };
}

// ── 主監控類別 ────────────────────────────────────────────────────────
class LiveRiskMonitor {
  constructor(cfg) {
    this.cfg = { ...DEFAULT_CONFIG, ...cfg };
    this.cfg.positions = cfg.positions ?? DEFAULT_CONFIG.positions;

    // 持倉狀態
    this.positions = this.cfg.positions.map((p) => ({
      ...p,
      price: null,
      pnl: 0,
      pnlPct: 0,
    }));

    // OS 報價字典 symbol → price
    this.prices = {};
    // 每個 OS 商品的 tick 環狀緩衝 (in-memory, 最近 N 根)
    this.tickBuf = {}; // symbol → [{ts, price, qty}]
    // 對應 log 檔案的增量偏移
    this.logOffset = 0;
    this.logDate = null;
    this.logPath = null;

    // 風險快取
    this.varCache = null; // { varPct, varAmount, cvarPct, cvarAmount }
    this.stressCache = null; // Array of stress results
    this.portPnl = 0; // 組合 MTM P&L
    this.maxDrawdown = 0; // 本次執行最大虧損
    this.peakPnl = 0; // 高水位

    // 計時器
    this.lastVarTime = 0;
    this.lastStressTime = 0;
    this.startTime = Date.now();
    this.tickCount = 0;

    // 模組參照（啟動後填入）
    this._mods = {};

    // Dashboard 和 Notifier
    this._dashboard = null;
    this._notifier = null;
    this._riskCtrl = null;

    // 是否已觸發熔斷
    this._killed = false;

    // 歷史 bars（VaR 用）
    this._histBars = {}; // instrument → Array<bar>

    // Markowitz 建議
    this._markowitz = null;

    // UI 行數（用於覆寫）
    this._uiLines = 0;
  }

  // ── 啟動 ───────────────────────────────────────────────────────────
  async start() {
    process.stdout.write(ANSI.clrScreen);
    this._log(`${bold(c("cyan", "⚡ LiveRiskMonitor"))} 啟動中...`);

    // 載入所有模組
    await this._loadModules();

    // 決定今日 log 路徑
    this._initLogPath();

    // 熱身：載入歷史資料做基準線 VaR
    if (!noHist) await this._loadHistoricalBaseline();

    // 計算 Markowitz 組合建議
    await this._computeMarkowitz();

    // 啟動 Dashboard Server
    if (!noDashboard) await this._startDashboard();

    // 首次渲染
    await this._refreshPrices();
    this._recalcVaR();
    this._recalcStress();
    this._render();

    // 啟動主迴圈
    this._log(
      `${c("green", "✅")} 開始監控（poll=${pollMs}ms  VaR=${this.cfg.varRefreshSec}s  Stress=${this.cfg.stressRefreshSec}s）`,
    );
    this._loop();

    // 按鍵控制
    this._setupKeyboard();
  }

  _initLogPath() {
    const today = new Date();
    const twDate = new Date(today.getTime() + 8 * 60 * 60 * 1000);
    this.logDate = twDate.toISOString().slice(0, 10).replace(/-/g, "");
    this.logPath = path.join(HFT_LOG_DIR, `${this.logDate}.log`);
    if (existsSync(this.logPath)) {
      this.logOffset = statSync(this.logPath).size; // 從現在開始 tail
      this._log(`  Log tail: ${this.logPath} @${(this.logOffset / 1024 / 1024).toFixed(1)}MB`);
    }
  }

  async _loadModules() {
    const load = async (name, p) => {
      try {
        this._mods[name] = await import(E(p));
      } catch (e) {
        this._warn(`載入 ${name} 失敗: ${e.message}`);
      }
    };
    await Promise.all([
      load("OsQuoteFeed", "data/OsQuoteFeed.mjs"),
      load("RiskAnalytics", "risk/RiskAnalytics.mjs"),
      load("RiskController", "risk/RiskController.mjs"),
      load("CorrMonitor", "risk/CorrelationMonitor.mjs"),
      load("NotifyManager", "notify/Notifier.mjs"),
      load("Dashboard", "dashboard/DashboardServer.mjs"),
      load("Markowitz", "portfolio/MarkowitzOptimizer.mjs"),
    ]);
    this._log(`  模組已載入: ${Object.keys(this._mods).join(" ")}`);

    // 初始化 RiskController
    if (this._mods.RiskController) {
      this._riskCtrl = new this._mods.RiskController.RiskController({
        maxDailyLossUsd: this.cfg.maxDailyLossUsd,
        capital: this.cfg.capital,
        maxPositionQty: 999,
      });
    }

    // 初始化 Notifier（無設定時靜默）
    if (this._mods.NotifyManager) {
      this._notifier = new this._mods.NotifyManager.NotifyManager({});
    }

    // 初始化 CorrelationMonitor（ES + NQ）
    if (this._mods.CorrMonitor) {
      this._corrMonitor = new this._mods.CorrMonitor.CorrelationMonitor({
        instruments: ["ES", "NQ", "6E", "6A"],
        window: 60,
      });
    }
  }

  async _loadHistoricalBaseline() {
    this._log("  載入歷史基準線...");
    const instruments = [...new Set(this.positions.map((p) => p.instrument))];
    const QMD_PATH =
      "D:/群益及元大API/群益國內三年歷史資料包x64_202508/國內三年歷史資料包/群益MC12x64內期歷史資料包_20241212.qmd";

    // QMD 台指
    try {
      const { QmdReader } = await import(E("data/QmdReader.mjs"));
      const reader = QmdReader.open(QMD_PATH);
      const txBars = reader.readBars("TXF1", { since: "2022-01-01" });
      if (txBars.length) {
        this._histBars["TXF1"] = txBars;
        this._histBars["TX"] = txBars;
        this._log(`    TXF1 日K: ${txBars.length} 棒`);
      }
    } catch (e) {
      this._warn(`QMD 載入失敗: ${e.message}`);
    }

    // Yahoo Finance 補充 ES/NQ/GC/CL
    try {
      const { fetchMulti } = await import(E("data/YahooFinanceFeed.mjs"));
      const cacheDir = path.join(__dirname, "cache", "yahoo");
      const codes = [];
      if (instruments.includes("ES") || instruments.includes("MES")) codes.push("ES");
      if (instruments.includes("NQ") || instruments.includes("MNQ")) codes.push("NQ");
      if (instruments.includes("GC") || instruments.includes("MGC")) codes.push("GC");
      if (instruments.includes("CL") || instruments.includes("MCL")) codes.push("CL");
      if (!codes.length) codes.push("ES"); // 至少要有 ES 做基準

      const daily = await fetchMulti(codes, { interval: "1d", range: "2y", cacheDir });
      for (const [sym, bars] of Object.entries(daily)) {
        if (bars.length) {
          this._histBars[sym] = bars;
          this._log(`    Yahoo ${sym}: ${bars.length} 棒`);
        }
      }
    } catch (e) {
      this._warn(`Yahoo 載入失敗: ${e.message}`);
    }

    // 確保每個持倉都有 histBars
    for (const pos of this.positions) {
      const inst = pos.instrument;
      if (!this._histBars[inst] && this._histBars["ES"]) {
        this._histBars[inst] = this._histBars["ES"];
      }
    }
  }

  async _computeMarkowitz() {
    if (!this._mods.Markowitz || Object.keys(this._histBars).length < 2) return;
    try {
      const { MarkowitzOptimizer } = this._mods.Markowitz;
      // 只對有歷史的主要商品做
      const available = Object.entries(this._histBars)
        .filter(([, b]) => b.length > 60)
        .slice(0, 4);
      if (available.length < 2) return;

      const barsMap = Object.fromEntries(available);
      const opt = new MarkowitzOptimizer({ bars: barsMap, riskFreeRate: 0.045 / 252 });
      this._markowitz = opt.optimize();
    } catch (e) {
      this._markowitz = null;
    }
  }

  async _startDashboard() {
    if (!this._mods.Dashboard) return;
    try {
      this._dashboard = new this._mods.Dashboard.DashboardServer({ port: portArg });
      await this._dashboard.start();
      this._log(`  ${c("green", "📊 Dashboard")} http://localhost:${portArg}`);
    } catch (e) {
      this._warn(`Dashboard 啟動失敗: ${e.message}`);
    }
  }

  // ── 主迴圈 ─────────────────────────────────────────────────────────
  async _loop() {
    while (!this._killed) {
      const t0 = Date.now();
      try {
        await this._tick();
      } catch (e) {
        this._warn(`迴圈錯誤: ${e.message}`);
      }
      const elapsed = Date.now() - t0;
      const wait = Math.max(100, pollMs - elapsed);
      await new Promise((r) => setTimeout(r, wait));
    }
  }

  async _tick() {
    // 1. 拉最新 OS 報價快照
    await this._refreshPrices();

    // 2. 增量讀取 log 新 tick
    await this._tailLog();

    // 3. 更新部位 MTM P&L
    this._updatePositions();

    // 4. 定時重算 VaR
    if (Date.now() - this.lastVarTime > this.cfg.varRefreshSec * 1000) {
      this._recalcVaR();
      this.lastVarTime = Date.now();
    }

    // 5. 定時重算壓力情境
    if (Date.now() - this.lastStressTime > this.cfg.stressRefreshSec * 1000) {
      this._recalcStress();
      this.lastStressTime = Date.now();
    }

    // 6. 更新相關性
    this._updateCorrelation();

    // 7. 熔斷檢查
    this._checkKillSwitch();

    // 8. 渲染 UI
    this._render();

    // 9. 推播 Dashboard
    this._pushDashboard();
  }

  // ── 報價更新 ──────────────────────────────────────────────────────
  async _refreshPrices() {
    if (!this._mods.OsQuoteFeed) return;
    const { fetchOsLatest } = this._mods.OsQuoteFeed;

    // 讀最新快照
    const ev = fetchOsLatest();
    if (ev) {
      this.prices[ev.symbol] = ev.price;
      this.prices[ev.instrument] = ev.price;
      this.tickCount++;
    }

    // 也嘗試從記憶體 tick buffer 取最新價
    for (const sym of Object.keys(this.tickBuf)) {
      const buf = this.tickBuf[sym];
      if (buf.length) {
        const last = buf[buf.length - 1];
        this.prices[sym] = last.price;
      }
    }
  }

  // ── 增量 log tail ────────────────────────────────────────────────
  async _tailLog() {
    if (!this.logPath || !existsSync(this.logPath)) return;
    const symSet = new Set(this.positions.map((p) => p.symbol.toUpperCase()));

    const { ticks, offset } = await tailNewTicks(this.logPath, this.logOffset, symSet);
    this.logOffset = offset;

    this.tickCount += ticks.length;
    for (const t of ticks) {
      const sym = t.symbol.toUpperCase();
      if (!this.tickBuf[sym]) this.tickBuf[sym] = [];
      this.tickBuf[sym].push(t);
      // 只保留最近 4000 tick（≈ 一個完整交易日的 5-sec 頻率）
      if (this.tickBuf[sym].length > 4000) this.tickBuf[sym].shift();
      // 同步最新價
      this.prices[sym] = t.price;
    }
  }

  // ── 部位 MTM 計算 ─────────────────────────────────────────────────
  _updatePositions() {
    let totalPnl = 0;
    for (const pos of this.positions) {
      // 嘗試從多個 key 取價格
      const price = this.prices[pos.symbol] ?? this.prices[pos.instrument] ?? pos.entry; // fallback 到入場價
      pos.price = price;
      const dir = pos.side === "long" ? 1 : -1;
      pos.pnl = dir * (price - pos.entry) * pos.qty * (pos.pointValue ?? 1);
      pos.pnlPct = pos.entry > 0 ? ((price - pos.entry) / pos.entry) * dir : 0;
      totalPnl += pos.pnl;
    }
    this.portPnl = totalPnl;

    // 更新高水位 & 回撤
    if (totalPnl > this.peakPnl) this.peakPnl = totalPnl;
    const currentDrawdown = totalPnl - this.peakPnl;
    if (currentDrawdown < this.maxDrawdown) this.maxDrawdown = currentDrawdown;
  }

  // ── VaR 計算（歷史 + 今日 tick 混合）─────────────────────────────
  _recalcVaR() {
    if (!this._mods.RiskAnalytics) return;
    const { historicalVaR } = this._mods.RiskAnalytics;

    // 主要持倉商品（第一個有歷史資料的）
    const mainPos = this.positions[0];
    if (!mainPos) return;

    // 優先用 tick buffer 計算今日 intraday VaR，再混合歷史 VaR
    let returns = [];

    // 今日 tick → 5分鐘回報率
    const buf = this.tickBuf[mainPos.symbol.toUpperCase()] ?? [];
    if (buf.length >= 12) {
      const interval = 300_000; // 5分鐘
      const grouped = {};
      for (const t of buf) {
        const barKey = Math.floor(t.ts / interval) * interval;
        if (!grouped[barKey]) grouped[barKey] = t.price;
        grouped[barKey] = t.price; // 取每個 bucket 最後一筆
      }
      const intradayPrices = Object.values(grouped).sort((a, b) => a - b);
      if (intradayPrices.length >= 2) {
        for (let i = 1; i < intradayPrices.length; i++) {
          returns.push((intradayPrices[i] - intradayPrices[i - 1]) / intradayPrices[i - 1]);
        }
      }
    }

    // 如果 intraday 不足，補入歷史資料
    const histBars = this._histBars[mainPos.instrument] ?? this._histBars["ES"] ?? [];
    if (histBars.length >= 20) {
      const close = histBars.map((b) => b.close);
      const histRet = close.slice(1).map((c, i) => (c - close[i]) / close[i]);
      returns = [...histRet.slice(-this.cfg.varWindow), ...returns];
    }

    if (returns.length < 10) return;

    try {
      const varResult = historicalVaR(returns, this.cfg.varConfidence, this.cfg.capital);
      this.varCache = {
        ...varResult,
        returns,
        updatedAt: new Date().toISOString(),
      };
    } catch (e) {
      /* 靜默失敗 */
    }
  }

  // ── 壓力情境（以當前持倉市值代入）─────────────────────────────────
  _recalcStress() {
    if (!this._mods.RiskAnalytics) return;
    const { STRESS_SCENARIOS, stressTest } = this._mods.RiskAnalytics;

    // 用每個持倉最新價計算
    const positions = this.positions
      .filter((p) => p.price)
      .map((p) => ({
        instrument: p.instrument,
        qty: p.qty * (p.side === "long" ? 1 : -1),
        side: p.side,
        entryPrice: p.entry,
        pointValue: p.pointValue ?? 1,
      }));

    if (!positions.length) return;

    // 選用第一個持倉的最新價作為衝擊基準
    const mainPrice = this.positions[0]?.price ?? this.positions[0]?.entry ?? 100;

    try {
      this.stressCache = stressTest(
        { positions, capital: this.cfg.capital },
        STRESS_SCENARIOS,
        mainPrice,
      );
    } catch (e) {
      /* 靜默失敗 */
    }
  }

  // ── 相關性監控 ────────────────────────────────────────────────────
  _updateCorrelation() {
    if (!this._corrMonitor) return;
    try {
      // 餵入最新報價
      for (const [sym, price] of Object.entries(this.prices)) {
        if (["ES", "NQ", "6E", "6A"].includes(sym)) {
          this._corrMonitor.update?.(sym, price, Date.now());
        }
      }
    } catch (e) {
      /* 靜默 */
    }
  }

  // ── 熔斷檢查 ─────────────────────────────────────────────────────
  _checkKillSwitch() {
    if (!this._riskCtrl) return;
    const pnlUsd = this.portPnl; // 使用組合 P&L

    // 超過日損失上限
    if (pnlUsd < -Math.abs(this.cfg.maxDailyLossUsd)) {
      if (!this._killed) {
        this._killed = true;
        this._alert(
          `🚨 熔斷觸發！組合虧損 ${usd(pnlUsd)} 超過上限 ${usd(-this.cfg.maxDailyLossUsd)}`,
        );
        // 繼續顯示但停止交易警報
      }
    }

    // VaR 警報
    if (this.varCache && this.varCache.varPct > this.cfg.varAlertPct) {
      // 每5分鐘警報一次（避免洗版）
      const now = Date.now();
      if (!this._lastVarAlert || now - this._lastVarAlert > 300_000) {
        this._alert(
          `⚠️  VaR ${(this.varCache.varPct * 100).toFixed(2)}% 超過警戒線 ${(this.cfg.varAlertPct * 100).toFixed(2)}%`,
        );
        this._lastVarAlert = now;
      }
    }
  }

  async _alert(msg) {
    this._warn(msg);
    if (this._notifier) {
      try {
        await this._notifier.riskAlert({ message: msg, level: "high" });
      } catch (e) {
        /* 靜默 */
      }
    }
    if (this._dashboard) {
      try {
        this._dashboard.pushAlert({ message: msg, level: "high" });
      } catch (e) {}
    }
  }

  // ── Dashboard 推播 ────────────────────────────────────────────────
  _pushDashboard() {
    if (!this._dashboard) return;
    try {
      this._dashboard.pushPnl({
        totalPnl: this.portPnl,
        maxDrawdown: this.maxDrawdown,
        timestamp: Date.now(),
      });
      for (const pos of this.positions) {
        this._dashboard.pushPosition({
          instrument: pos.instrument,
          qty: pos.qty * (pos.side === "long" ? 1 : -1),
          pnl: pos.pnl,
          price: pos.price,
          entry: pos.entry,
        });
      }
    } catch (e) {
      /* 靜默 */
    }
  }

  // ── 終端 UI 渲染 ──────────────────────────────────────────────────
  _render() {
    const now = new Date();
    const twNow = new Date(now.getTime() + 8 * 60 * 60 * 1000);
    const timeStr = twNow.toISOString().replace("T", " ").slice(0, 19) + " TWN";
    const elapsed = Math.floor((Date.now() - this.startTime) / 1000);
    const elapsedStr =
      elapsed < 60 ? `${elapsed}s` : `${Math.floor(elapsed / 60)}m${elapsed % 60}s`;

    const W = 72; // 畫面寬度
    const hr = c("gray", "─".repeat(W));
    const hr2 = c("gray", "═".repeat(W));

    const lines = [];
    const push = (...args) => lines.push(args.join(""));

    push(hr2);
    push(
      bold(c("cyan", " ⚡ LiveRiskMonitor ")),
      c("gray", "│"),
      ` ${timeStr} `,
      c("gray", "│"),
      ` 運行 ${elapsedStr} `,
      c("gray", "│"),
      ` 更新 ${this.tickCount.toLocaleString()} 次`,
    );
    push(hr);

    // ── 部位 ──────────────────────────────────────────────────────
    push(bold(" 📌 持倉狀態"));
    push(
      c(
        "gray",
        `  ${"商品".padEnd(8)} ${"方向".padEnd(4)} ${"數量".padStart(4)} ${"入場".padStart(10)} ${"現價".padStart(10)} ${"損益".padStart(12)} ${"報酬%".padStart(8)} ${"今日Δ%".padStart(8)}`,
      ),
    );
    for (const pos of this.positions) {
      const hasPrice = pos.price !== null;
      const pnlColor = pos.pnl >= 0 ? "green" : "red";
      const priceStr = hasPrice ? fmt(pos.price) : c("gray", "  ——");
      const pnlStr = hasPrice ? c(pnlColor, usd(pos.pnl)) : c("gray", "  ——");
      const pctStr = hasPrice ? c(pnlColor, pct(pos.pnlPct)) : c("gray", "  ——");
      const deltaDay = pos.price && pos.open ? pct((pos.price - pos.open) / pos.open) : "  ——";
      push(
        `  ${pos.instrument.padEnd(8)} `,
        c(pos.side === "long" ? "green" : "red", pos.side.padEnd(4)),
        ` ${String(pos.qty).padStart(4)} `,
        String(pos.entry).padStart(10),
        " ",
        String(priceStr).padStart(10),
        " ",
        String(pnlStr).padStart(12),
        " ",
        String(pctStr).padStart(8),
        " ",
        String(deltaDay).padStart(8),
      );
    }
    push(hr);

    // ── 組合 P&L ─────────────────────────────────────────────────
    const totalColor = this.portPnl >= 0 ? "green" : "red";
    const ddColor = this.maxDrawdown < -this.cfg.maxDailyLossUsd * 0.5 ? "red" : "yellow";
    push(bold(" 💰 組合損益"));
    push(
      `  MTM P&L:   `,
      bold(c(totalColor, usd(this.portPnl))),
      `  (${pct(this.portPnl / this.cfg.capital, 3)})`,
      `   資本: $${(this.cfg.capital / 1e6).toFixed(1)}M`,
    );
    push(
      `  本次最大虧損: `,
      c(ddColor, usd(this.maxDrawdown)),
      `   日損失上限: `,
      c("gray", usd(-this.cfg.maxDailyLossUsd)),
      this._killed ? `  ${c("bgRed", bold(" 已熔斷 "))}` : "",
    );
    push(hr);

    // ── VaR ──────────────────────────────────────────────────────
    push(
      bold(" 📊 風險指標") +
        c(
          "gray",
          `  (${this._mods.RiskAnalytics ? "✓" : "✗"} 資料: ${this.varCache ? (this.varCache.returns?.length ?? "?") : "計算中..."}筆)`,
        ),
    );
    if (this.varCache) {
      const varColor = this.varCache.varPct > this.cfg.varAlertPct ? "red" : "green";
      push(
        `  VaR ${(this.cfg.varConfidence * 100).toFixed(0)}% 歷史法: `,
        c(varColor, `${(this.varCache.varPct * 100).toFixed(3)}%`),
        ` → `,
        c(varColor, `$${this.varCache.varAmount.toFixed(0)}`),
        `   CVaR: `,
        c("yellow", `${(this.varCache.cvarPct * 100).toFixed(3)}%`),
        ` → $${this.varCache.cvarAmount.toFixed(0)}`,
      );
      push(c("gray", `  上次計算: ${this.varCache.updatedAt?.slice(11, 19) ?? "?"}`));
    } else {
      push(c("gray", "  VaR 計算中...（歷史資料載入後自動計算）"));
    }
    push(hr);

    // ── 壓力情境 ─────────────────────────────────────────────────
    push(
      bold(" 🔥 即時壓力情境") +
        (this.stressCache
          ? c("gray", ` (持倉市值基準，主商品價格=${this.positions[0]?.price?.toFixed(2) ?? "?"})`)
          : ""),
    );
    if (this.stressCache?.length) {
      const top6 = this.stressCache.slice(0, 6);
      // 兩欄顯示
      for (let i = 0; i < top6.length; i += 2) {
        const a = top6[i],
          b = top6[i + 1];
        const fmtStress = (s) => {
          if (!s) return "";
          const col = s.loss >= 0 ? "green" : "red";
          const sign = s.loss >= 0 ? "+" : "";
          return `${s.scenario.slice(0, 16).padEnd(16)} ${c(col, (sign + usd(s.loss)).padStart(12))}(${s.shockPct}%)`;
        };
        push(`  ${fmtStress(a)}   ${b ? fmtStress(b) : ""}`);
      }
    } else {
      push(c("gray", "  壓力情境計算中..."));
    }
    push(hr);

    // ── 今日行情（tick buffer）────────────────────────────────────
    push(bold(" 📈 今日行情"));
    for (const pos of this.positions) {
      const buf = this.tickBuf[pos.symbol.toUpperCase()] ?? [];
      if (!buf.length) {
        push(`  ${pos.instrument}: `, c("gray", `無 tick 資料（等待 log 更新）`));
        continue;
      }
      const prices = buf.map((t) => t.price);
      const lo = Math.min(...prices);
      const hi = Math.max(...prices);
      const last = prices[prices.length - 1];
      const vwapNum = buf.reduce((s, t) => s + t.price * t.qty, 0);
      const vwapDen = buf.reduce((s, t) => s + t.qty, 0);
      const vwap = vwapDen > 0 ? vwapNum / vwapDen : last;
      const vc = last >= vwap ? "green" : "red";
      push(
        `  ${bold(pos.instrument.padEnd(6))} `,
        `ticks=${String(buf.length).padStart(6)}  `,
        `lo=${lo.toFixed(2).padStart(9)}  hi=${hi.toFixed(2).padStart(9)}  `,
        `VWAP=${vwap.toFixed(2).padStart(9)}  `,
        `last=`,
        c(vc, last.toFixed(2).padStart(9)),
        last >= vwap ? c("green", " ▲") : c("red", " ▼"),
      );
    }
    push(hr);

    // ── Markowitz 建議 ────────────────────────────────────────────
    if (this._markowitz) {
      push(bold(" 🧮 Markowitz 最佳組合建議"));
      try {
        const maxSharpe = this._markowitz.maxSharpe ?? this._markowitz;
        if (maxSharpe?.weights) {
          for (const [inst, w] of Object.entries(maxSharpe.weights)) {
            push(`  ${inst.padEnd(8)} ${(w * 100).toFixed(1).padStart(6)}%`);
          }
          if (maxSharpe.sharpe) push(c("gray", `  預期 Sharpe: ${maxSharpe.sharpe.toFixed(3)}`));
        }
      } catch (e) {
        push(c("gray", "  建議計算中..."));
      }
      push(hr);
    }

    // ── 狀態列 ──────────────────────────────────────────────────
    const dashStatus = this._dashboard
      ? c("green", `Dashboard:${portArg}`)
      : c("gray", "Dashboard:off");
    push(
      c("gray", ` poll:${pollMs}ms `),
      c("gray", "│ "),
      dashStatus,
      c("gray", " │ "),
      this._killed ? c("bgRed", bold(" 熔斷 ")) : c("green", " 監控中 "),
      c("gray", "  [q]退出  [v]立刻重算VaR  [s]立刻重算壓力  [r]重置熔斷"),
    );
    push(hr2);

    // ── 原地覆寫輸出 ────────────────────────────────────────────
    const output = lines.join("\n");
    const lineCount = lines.length;

    if (this._uiLines > 0) {
      // 移回到 UI 頂端並覆寫
      process.stdout.write(ANSI.up(this._uiLines));
    }
    process.stdout.write(output + "\n");
    this._uiLines = lineCount + 1;
  }

  // ── 鍵盤控制 ──────────────────────────────────────────────────────
  _setupKeyboard() {
    if (!process.stdin.isTTY) return;
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (key) => {
      if (key === "q" || key === "\x03") {
        this._stop();
      }
      if (key === "v") {
        this._recalcVaR();
        this.lastVarTime = Date.now();
      }
      if (key === "s") {
        this._recalcStress();
        this.lastStressTime = Date.now();
      }
      if (key === "r") {
        this._killed = false;
        this._warn("熔斷已手動重置");
      }
    });
  }

  _stop() {
    this._killed = true;
    process.stdout.write("\n");
    if (this._dashboard)
      try {
        this._dashboard.stop();
      } catch (e) {}
    process.stdout.write(c("green", "✅ LiveRiskMonitor 已停止\n"));
    process.exit(0);
  }

  _log(msg) {
    process.stderr.write(`${c("gray", "[monitor]")} ${msg}\n`);
  }
  _warn(msg) {
    process.stderr.write(`${c("yellow", "[warn]")} ${msg}\n`);
  }
}

// ── 主程式 ────────────────────────────────────────────────────────────
async function main() {
  // 載入設定檔
  let cfg = {};
  if (configFile && existsSync(configFile)) {
    try {
      cfg = JSON.parse(readFileSync(configFile, "utf-8"));
    } catch (e) {
      console.error(`設定檔讀取失敗: ${e.message}`);
    }
  }

  const monitor = new LiveRiskMonitor(cfg);
  await monitor.start();
}

main().catch((e) => {
  console.error(c("red", "啟動失敗:"), e.message);
  console.error(e.stack);
  process.exit(1);
});
