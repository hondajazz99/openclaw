#!/usr/bin/env node
/**
 * test-realquote-stress.mjs — 真實報價壓力回測
 *
 * 資料優先順序：
 *   1. 群益 capital_quote_events.jsonl（真實成交 tick → 聚合 K 棒）
 *   2. Yahoo Finance（補充長期日線歷史，群益 tick 日數不足時使用）
 *
 * 餵入現有的（不重寫）：
 *   Backtester / PortfolioBacktester — 回測
 *   RiskAnalytics                   — VaR / CVaR / 壓力情境
 *   SensitivityAnalyzer             — 參數掃描
 *
 * 用法：
 *   node scripts/test-realquote-stress.mjs
 *   node scripts/test-realquote-stress.mjs --interval=5m    # 5分K（預設1分）
 *   node scripts/test-realquote-stress.mjs --yahoo-only     # 強制用 Yahoo 日線
 *   node scripts/test-realquote-stress.mjs --no-cache       # Yahoo 不用快取
 *   node scripts/test-realquote-stress.mjs --sensitivity    # 加入參數掃描
 */
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENGINE = path.join(__dirname, "strategy-engine");
const iu = (p) => pathToFileURL(p).href;

const argv = process.argv.slice(2);
const interval = argv.find((a) => a.startsWith("--interval="))?.slice(11) ?? "1m";
const yahooOnly = argv.includes("--yahoo-only");
const noCache = argv.includes("--no-cache");
const withSens = argv.includes("--sensitivity");
const noQmd = argv.includes("--no-qmd");
const withOsLog = argv.includes("--os-log"); // 載入今日 OS log K 棒（ES/NQ/GC/CL）

const bold = (s) => `\x1b[1m${s}\x1b[0m`;
const green = (s) => `\x1b[32m${s}\x1b[0m`;
const cyan = (s) => `\x1b[36m${s}\x1b[0m`;
const gray = (s) => `\x1b[90m${s}\x1b[0m`;
const red = (s) => `\x1b[31m${s}\x1b[0m`;

async function main() {
  console.log(bold("\n═══════════════════════════════════════════════════════"));
  console.log(bold("  真實報價壓力回測"));
  console.log(bold("═══════════════════════════════════════════════════════\n"));

  // ────────────────────────────────────────────────────────────────
  // 1. 載入群益真實 tick → K 棒（優先）
  // ────────────────────────────────────────────────────────────────
  const {
    fetchBars: capitalFetchBars,
    fetchLatest,
    listSymbols,
  } = await import(iu(`${ENGINE}/data/CapitalFeed.mjs`));

  let txBars = []; // 台指 K 棒（從群益）
  let spBars = []; // S&P500 近月 K 棒（從群益）
  let useCapital = false;

  if (!yahooOnly) {
    console.log(cyan("▶ 1a. 群益 capital_quote_events.jsonl → 真實 K 棒"));

    // 統計可用商品
    const symCounts = await listSymbols();
    const txCount = (symCounts["TX00"] ?? 0) + (symCounts["TX00AM"] ?? 0);
    const spCount = symCounts["SP0000AM"] ?? 0;
    console.log(`  TX00/TX00AM tick 數: ${txCount}`);
    console.log(`  SP0000AM  tick 數: ${spCount}`);

    // 最新報價
    const latest = fetchLatest();
    if (latest) {
      console.log(
        `  最新報價: ${latest.symbol} ${latest.name} = ${latest.price}  @ ${latest.time.slice(0, 19)}`,
      );
    }

    // 抓 TX00 K 棒
    if (txCount > 10) {
      process.stdout.write(`  聚合 TX00 → ${interval} K 棒...`);
      txBars = await capitalFetchBars(["TX00", "TX00AM"], { interval });
      console.log(` ${txBars.length} 根  ✅`);
    }

    // 抓 SP0000AM K 棒
    if (spCount > 10) {
      process.stdout.write(`  聚合 SP0000AM → ${interval} K 棒...`);
      spBars = await capitalFetchBars("SP0000AM", { interval });
      console.log(` ${spBars.length} 根  ✅`);
    }

    if (txBars.length > 0 || spBars.length > 0) useCapital = true;
  }

  if (useCapital) {
    // 印資料概覽
    if (txBars.length) {
      const first = txBars[0].time.slice(0, 19),
        last = txBars.at(-1).time.slice(0, 19);
      const lo = Math.min(...txBars.map((b) => b.low)).toFixed(0);
      const hi = Math.max(...txBars.map((b) => b.high)).toFixed(0);
      console.log(`\n  TX   ${first} → ${last}`);
      console.log(`       low=${lo}  high=${hi}  bars=${txBars.length}`);
    }
    if (spBars.length) {
      const first = spBars[0].time.slice(0, 19),
        last = spBars.at(-1).time.slice(0, 19);
      const lo = Math.min(...spBars.map((b) => b.low)).toFixed(0);
      const hi = Math.max(...spBars.map((b) => b.high)).toFixed(0);
      console.log(`  SP   ${first} → ${last}`);
      console.log(`       low=${lo}  high=${hi}  bars=${spBars.length}`);
    }
  }

  // ────────────────────────────────────────────────────────────────
  // 1b. QMD 三年歷史資料包 → TXF1 日 K
  // ────────────────────────────────────────────────────────────────
  let txf1DailyBars = [];
  const qmdPath =
    "D:/群益及元大API/群益國內三年歷史資料包x64_202508/國內三年歷史資料包/群益MC12x64內期歷史資料包_20241212.qmd";

  if (!noQmd && !yahooOnly) {
    try {
      const { QmdReader } = await import(iu(`${ENGINE}/data/QmdReader.mjs`));
      const reader = QmdReader.open(qmdPath);
      // 讀取近三年 TXF1 日 K（2021-01-01 至今）
      const since3y = new Date(Date.now() - 3 * 365.25 * 86400_000).toISOString().slice(0, 10);
      txf1DailyBars = reader.readBars("TXF1", { since: since3y });
      console.log(
        `${cyan("▶ 1b. QMD TXF1 日K")} | ${txf1DailyBars.length} 棒 | ${since3y} ~ ${txf1DailyBars.at(-1)?.time?.slice(0, 10) ?? "?"}  ✅`,
      );
    } catch (err) {
      console.log(`  QMD 載入失敗（${err.message}），跳過`);
    }
  }

  // ────────────────────────────────────────────────────────────────
  // 1c. 群益 HFT OS Log → 海外商品即時報價 + 當日 5 分 K
  // ────────────────────────────────────────────────────────────────
  const {
    fetchOsLatest,
    readOsLogTicks,
    readOsLogMulti,
    buildOsLogBars,
    getHftStatus,
    listOsLogDates,
    OS_SYMBOL_MAP,
  } = await import(iu(`${ENGINE}/data/OsQuoteFeed.mjs`));

  // ── 即時快照（os_latest_quote_event.json）───────────────────────
  console.log(`\n${cyan("▶ 1c. 群益 HFT OS 即時報價快照")}`);
  const hftStat = getHftStatus();
  if (hftStat) {
    console.log(
      `  HFT 狀態: ${hftStat.status}  login=${hftStat.loginStatus}  OS 報價已收=${hftStat.osQuotesReceived?.toLocaleString() ?? "?"}`,
    );
  }
  const osNow = fetchOsLatest();
  if (osNow) {
    console.log(
      `  最新 OS 快照: ${osNow.symbol} (${osNow.instrument}) = ${osNow.price}  bid=${osNow.bid}  ask=${osNow.ask}  @ ${osNow.time.slice(0, 19)}`,
    );
  }

  // ── 今日 OS Log K 棒（--os-log 旗標才載入，因掃描 2-4 秒）──────
  let esOsBars = []; // ES 5分K（今日）
  let nqOsBars = []; // NQ 5分K（今日）
  let gcOsBars = []; // GC 5分K（今日）
  let clOsBars = []; // CL 5分K（今日）

  const osDates = await listOsLogDates();
  const todayLog = osDates.at(-1); // 最新日期

  if (withOsLog && todayLog) {
    // 優先嘗試的 OS 代碼（依流動性排序；GC/CL 視訂閱情況可能無資料）
    const osCandidates = ["ES0000", "NQ0000", "GC0000", "CL0000", "EC0000", "AD0000"];
    console.log(`  載入 OS log ${todayLog}（${osCandidates.join(" / ")}）...`);
    const t0 = Date.now();

    // 單次掃描，同時收集所有商品（比 6 個並行 stream 快約 6×）
    const byCode = await readOsLogMulti(osCandidates, { logDate: todayLog });
    const elapsed = Date.now() - t0;

    const esTicks = byCode["ES0000"] ?? [],
      nqTicks = byCode["NQ0000"] ?? [];
    const gcTicks = byCode["GC0000"] ?? [],
      clTicks = byCode["CL0000"] ?? [];
    const ecTicks = byCode["EC0000"] ?? [],
      adTicks = byCode["AD0000"] ?? [];

    esOsBars = buildOsLogBars(esTicks, 300_000);
    nqOsBars = buildOsLogBars(nqTicks, 300_000);
    gcOsBars = buildOsLogBars(gcTicks, 300_000);
    clOsBars = buildOsLogBars(clTicks, 300_000);
    const ecOsBars = buildOsLogBars(ecTicks, 300_000);
    const adOsBars = buildOsLogBars(adTicks, 300_000);

    // 若 GC/CL 無資料，降級用 EC/AD 替代（展示 OS log 可用性）
    if (!gcOsBars.length && ecOsBars.length) gcOsBars = ecOsBars;
    if (!clOsBars.length && adOsBars.length) clOsBars = adOsBars;

    console.log(`  ✅ 耗時 ${elapsed}ms`);
    for (const [sym, tks, brs] of [
      ["ES", esTicks, esOsBars],
      ["NQ", nqTicks, nqOsBars],
      ["GC/EC", gcTicks.length ? gcTicks : ecTicks, gcOsBars],
      ["CL/AD", clTicks.length ? clTicks : adTicks, clOsBars],
    ]) {
      if (!brs.length) continue;
      const lo = Math.min(...brs.map((b) => b.low)).toFixed(2);
      const hi = Math.max(...brs.map((b) => b.high)).toFixed(2);
      console.log(
        `    ${sym.padEnd(6)} ticks=${String(tks.length).padStart(7)}  5分K=${String(brs.length).padStart(4)}根  lo=${lo}  hi=${hi}`,
      );
    }
  } else if (!withOsLog) {
    console.log(`  ${gray("（傳入 --os-log 以載入今日海外期貨 5 分 K 棒，ES/NQ/GC/CL）")}`);
    console.log(`  可用日誌: ${osDates.join(", ")}`);
  }

  // ────────────────────────────────────────────────────────────────
  // 1d. Yahoo Finance補充長期日線（群益資料不足 50 根時使用）
  // ────────────────────────────────────────────────────────────────
  const { fetchMulti } = await import(iu(`${ENGINE}/data/YahooFinanceFeed.mjs`));
  const cacheDir = noCache ? null : path.join(__dirname, "..", "cache", "yahoo");
  let daily = {};

  // Yahoo Finance 補充：群益只有台指+S&P500，其他商品一律補 Yahoo
  // 若群益 SP0000AM 不足，也補 ES 日線
  const needEs = !useCapital || spBars.length < 50;
  const yahooCodes = ["GC", "CL", ...(needEs ? ["ES", "NQ"] : [])];

  console.log(`\n${cyan("▶ 1d. Yahoo Finance 補充日線資料")}`);
  process.stdout.write(`  ${yahooCodes.join(" ")} ...`);
  daily = await fetchMulti(yahooCodes, { interval: "1d", range: "1y", cacheDir });
  for (const [s, b] of Object.entries(daily)) process.stdout.write(` ${s}(${b.length}棒)`);
  console.log("  ✅");

  // 決定各商品用哪份資料（群益優先，Yahoo 補充）
  const esBars = spBars.length >= 50 ? spBars : (daily["ES"] ?? []);
  const txOnly = txBars.length >= 50 ? txBars : null;
  const gcBars = daily["GC"] ?? [];
  const clBars = daily["CL"] ?? [];

  console.log(`\n  策略資料源：`);
  console.log(
    `    ES/S&P500 → ${esBars === spBars ? "群益 SP0000AM" : "Yahoo ES=F"} (${esBars.length} 棒)`,
  );
  if (txOnly) console.log(`    TX 台指   → 群益 TX00 (${txOnly.length} 棒)`);
  console.log(`    GC 黃金   → Yahoo GC=F  (${gcBars.length} 棒)`);
  console.log(`    CL 原油   → Yahoo CL=F  (${clBars.length} 棒)`);

  // ────────────────────────────────────────────────────────────────
  // 2. 載入現有回測模組（不重寫，直接用）
  // ────────────────────────────────────────────────────────────────
  const { Backtester, compareResults } = await import(iu(`${ENGINE}/backtest/Backtester.mjs`));
  const { PortfolioBacktester, printPortfolioResult } = await import(
    iu(`${ENGINE}/backtest/PortfolioBacktester.mjs`)
  );
  const {
    RiskAnalytics,
    historicalVaR,
    parametricVaR,
    stressTest,
    drawdownAnalysis,
    performanceRatios,
    STRESS_SCENARIOS,
    printRiskReport,
  } = await import(iu(`${ENGINE}/risk/RiskAnalytics.mjs`));
  const { CommoditySeasonalityStrategy, OvernightGapFadeStrategy } = await import(
    iu(`${ENGINE}/strategies/OverseasFuturesStrategies.mjs`)
  );

  // ────────────────────────────────────────────────────────────────
  // 3. 單策略回測
  // ────────────────────────────────────────────────────────────────
  console.log(`\n${cyan("▶ 2. 單策略比較（Backtester）")}`);

  // ES / S&P500 — 跳空回補
  if (esBars.length > 30) {
    const bt = new Backtester({
      initialCapital: 100_000,
      pointValue: 50,
      cost: { commissionPct: 0.00015, slippageTicks: 1, tickSize: esBars === spBars ? 1 : 0.25 },
    });
    const src = esBars === spBars ? "群益 SP0000AM" : "Yahoo ES=F";
    console.log(`\n  ES/S&P500 跳空回補（${src}，${esBars.length} 棒）:`);
    compareResults(
      bt.runAll(
        [
          new OvernightGapFadeStrategy({
            name: "ES_GapFade",
            instrument: "ES",
            broker: "ib",
            maxQty: 1,
            params: { minGapPct: 0.003, maxGapPct: 0.02, holdBars: 5, gapSession: "00:00" },
          }),
          new OvernightGapFadeStrategy({
            name: "ES_GapFade_寬",
            instrument: "ES",
            broker: "ib",
            maxQty: 1,
            params: { minGapPct: 0.001, maxGapPct: 0.03, holdBars: 10, gapSession: "00:00" },
          }),
        ],
        esBars,
      ),
    );
  }

  // TX 台指 — 跳空回補（群益即時資料）
  if (txOnly && txOnly.length > 30) {
    const bt = new Backtester({
      initialCapital: 1_000_000,
      pointValue: 200, // 大台 200/點
      cost: { commissionPct: 0.000042, slippageTicks: 1, tickSize: 1 },
    });
    console.log(`\n  TX 台指跳空回補（群益真實 tick → ${interval} K，${txOnly.length} 棒）:`);
    compareResults(
      bt.runAll(
        [
          new OvernightGapFadeStrategy({
            name: "TX_GapFade",
            instrument: "TX",
            broker: "capital",
            maxQty: 1,
            params: { minGapPct: 0.002, maxGapPct: 0.02, holdBars: 5, gapSession: "00:00" },
          }),
        ],
        txOnly,
      ),
    );
  }

  // TXF1 台指 — QMD 三年日 K 回測
  if (txf1DailyBars.length > 30) {
    const btTx = new Backtester({
      initialCapital: 2_000_000,
      pointValue: 200, // 大台 200/點
      cost: { commissionPct: 0.000042, slippageTicks: 1, tickSize: 1 },
    });
    console.log(`\n  TXF1 台指跳空回補（QMD 歷史日 K，${txf1DailyBars.length} 棒）:`);
    compareResults(
      btTx.runAll(
        [
          new OvernightGapFadeStrategy({
            name: "TXF1_GapFade_窄",
            instrument: "TXF1",
            broker: "capital",
            maxQty: 1,
            params: { minGapPct: 0.005, maxGapPct: 0.03, holdBars: 3, gapSession: "00:00" },
          }),
          new OvernightGapFadeStrategy({
            name: "TXF1_GapFade_寬",
            instrument: "TXF1",
            broker: "capital",
            maxQty: 1,
            params: { minGapPct: 0.002, maxGapPct: 0.05, holdBars: 8, gapSession: "00:00" },
          }),
        ],
        txf1DailyBars,
      ),
    );

    // TXF1 RiskAnalytics
    const txClose = txf1DailyBars.map((b) => b.close);
    const txRet = txClose.slice(1).map((c, i) => (c - txClose[i]) / txClose[i]);
    const txVaR = historicalVaR(txRet, 0.95, 2_000_000);
    const txRatios = performanceRatios(txRet, 252, 0.02 / 252, txClose);
    console.log(
      `  TXF1 VaR 95%: ${(txVaR.varPct * 100).toFixed(3)}% → TWD$${txVaR.varAmount.toFixed(0)}`,
    );
    console.log(
      `  TXF1 Sharpe: ${txRatios.sharpe.toFixed(3)}  Sortino: ${txRatios.sortino.toFixed(3)}`,
    );
    const txDd = drawdownAnalysis(txClose);
    console.log(
      `  TXF1 最大回撤: ${txDd.maxDrawdownPct.toFixed(2)}%  回撤次數: ${txDd.drawdownCount}`,
    );
  }

  // ES / NQ — OS log 當日 5分K 跳空回補（--os-log 才有資料）
  if (esOsBars.length > 30) {
    const btEsOs = new Backtester({
      initialCapital: 100_000,
      pointValue: 50,
      cost: { commissionPct: 0.00015, slippageTicks: 1, tickSize: 0.25 },
    });
    console.log(`\n  ES 跳空回補（HFT OS log 5分K，${esOsBars.length} 棒）:`);
    compareResults(
      btEsOs.runAll(
        [
          new OvernightGapFadeStrategy({
            name: "ES_OS_GapFade_標準",
            instrument: "ES",
            broker: "ib",
            maxQty: 1,
            params: { minGapPct: 0.003, maxGapPct: 0.02, holdBars: 5, gapSession: "00:00" },
          }),
          new OvernightGapFadeStrategy({
            name: "ES_OS_GapFade_寬",
            instrument: "ES",
            broker: "ib",
            maxQty: 1,
            params: { minGapPct: 0.001, maxGapPct: 0.03, holdBars: 10, gapSession: "00:00" },
          }),
        ],
        esOsBars,
      ),
    );

    // ES OS log RiskAnalytics
    const esOsClose = esOsBars.map((b) => b.close);
    if (esOsClose.length > 5) {
      const esOsRet = esOsClose.slice(1).map((c, i) => (c - esOsClose[i]) / esOsClose[i]);
      const esOsRatios = performanceRatios(esOsRet, 78, 0.045 / 78, esOsClose); // 78 = 5min/day
      console.log(
        `  ES OS 5分K Sharpe(日化)=${esOsRatios.sharpe.toFixed(3)}  最新=${esOsClose.at(-1).toFixed(2)}`,
      );
    }
  }

  if (nqOsBars.length > 30) {
    const btNqOs = new Backtester({
      initialCapital: 100_000,
      pointValue: 20,
      cost: { commissionPct: 0.00015, slippageTicks: 1, tickSize: 0.25 },
    });
    console.log(`\n  NQ 跳空回補（HFT OS log 5分K，${nqOsBars.length} 棒）:`);
    compareResults(
      btNqOs.runAll(
        [
          new OvernightGapFadeStrategy({
            name: "NQ_OS_GapFade",
            instrument: "NQ",
            broker: "ib",
            maxQty: 1,
            params: { minGapPct: 0.003, maxGapPct: 0.025, holdBars: 5, gapSession: "00:00" },
          }),
        ],
        nqOsBars,
      ),
    );
  }

  // GC黃金 + CL 原油 — 季節性
  if (gcBars.length > 30) {
    const btGc = new Backtester({ initialCapital: 100_000, pointValue: 100, cost: {} });
    console.log(`\n  GC 黃金季節性（Yahoo，${gcBars.length} 棒）:`);
    compareResults(
      btGc.runAll(
        [
          new CommoditySeasonalityStrategy({
            name: "GC_Season_MA10",
            instrument: "GC",
            broker: "ib",
            maxQty: 1,
            params: { maPeriod: 10, atrStop: 1.5 },
          }),
          new CommoditySeasonalityStrategy({
            name: "GC_Season_MA20",
            instrument: "GC",
            broker: "ib",
            maxQty: 1,
            params: { maPeriod: 20, atrStop: 2 },
          }),
        ],
        gcBars,
      ),
    );
  }

  if (clBars.length > 30) {
    const btCl = new Backtester({ initialCapital: 100_000, pointValue: 1000, cost: {} });
    console.log(`\n  CL 原油季節性（Yahoo，${clBars.length} 棒）:`);
    compareResults(
      btCl.runAll(
        [
          new CommoditySeasonalityStrategy({
            name: "CL_Season",
            instrument: "CL",
            broker: "ib",
            maxQty: 1,
            params: { maPeriod: 14, atrStop: 1.5 },
          }),
        ],
        clBars,
      ),
    );
  }

  // ────────────────────────────────────────────────────────────────
  // 4. 多商品組合回測（PortfolioBacktester）
  // ────────────────────────────────────────────────────────────────
  const portBars = [esBars, gcBars, clBars].filter((b) => b.length > 30);
  if (portBars.length >= 2) {
    console.log(`\n${cyan("▶ 3. 多商品組合回測（PortfolioBacktester）")}`);
    const portStrategies = [
      esBars.length > 30 &&
        new OvernightGapFadeStrategy({
          name: "ES_GapFade",
          instrument: "ES",
          broker: "ib",
          maxQty: 1,
          params: { minGapPct: 0.003, maxGapPct: 0.02, holdBars: 5, gapSession: "00:00" },
        }),
      gcBars.length > 30 &&
        new CommoditySeasonalityStrategy({
          name: "GC_Season",
          instrument: "GC",
          broker: "ib",
          maxQty: 1,
          params: { maPeriod: 20, atrStop: 2 },
        }),
      clBars.length > 30 &&
        new CommoditySeasonalityStrategy({
          name: "CL_Season",
          instrument: "CL",
          broker: "ib",
          maxQty: 1,
          params: { maPeriod: 14, atrStop: 1.5 },
        }),
    ].filter(Boolean);

    const pbt = new PortfolioBacktester({
      initialCapital: 300_000,
      pointValue: 50,
      annualFactor: 252,
      cost: { commissionPct: 0.00015, slippageTicks: 1, tickSize: 0.25 },
    });
    printPortfolioResult(pbt.run(portStrategies, portBars));
  }

  // ────────────────────────────────────────────────────────────────
  // 5. RiskAnalytics — 以群益/真實報酬率做 VaR + 壓力情境
  // ────────────────────────────────────────────────────────────────
  console.log(`\n${cyan("▶ 4. RiskAnalytics 壓力測試（真實報酬率序列）")}`);
  {
    // 選用群益 SP0000AM 或 Yahoo ES（需至少 30 根）
    const refBars = esBars.length >= 30 ? esBars : (daily["ES"] ?? []);
    const refName = refBars === spBars ? "群益 SP0000AM" : "Yahoo ES=F";
    if (refBars.length < 10) {
      console.log(red("  ES/SP bars 不足，跳過 RiskAnalytics"));
    }
    const refClose = refBars.map((b) => b.close);
    const curPrice = refClose.at(-1);
    const capital = 100_000;

    // 日報酬率（bar-over-bar）
    const rawRet = refClose.slice(1).map((c, i) => (c - refClose[i]) / refClose[i]);

    console.log(`\n  資料: ${refName} | ${refBars.length} 棒 | 最新=${curPrice?.toFixed(0)}`);

    // VaR
    const hVar = historicalVaR(rawRet, 0.95, capital);
    const pVar = parametricVaR(rawRet, 0.99, capital);
    console.log(
      `\n  VaR 95% 歷史法: ${(hVar.varPct * 100).toFixed(3)}% → $${hVar.varAmount.toFixed(0)}`,
    );
    console.log(
      `  CVaR 95%      : ${(hVar.cvarPct * 100).toFixed(3)}% → $${hVar.cvarAmount.toFixed(0)}`,
    );
    console.log(
      `  VaR 99% 參數法: ${(pVar.varPct * 100).toFixed(3)}% → $${pVar.varAmount.toFixed(0)}`,
    );

    // 壓力情境
    const positions = [
      {
        instrument: "ES",
        qty: 1,
        side: "long",
        entryPrice: refClose.at(-Math.min(20, refClose.length)),
        pointValue: 50,
      },
    ];
    console.log(`\n  壓力情境（持 1 口多倉 $50/點，close=${curPrice?.toFixed(0)}）:`);
    const stressRpt = stressTest({ positions, capital }, STRESS_SCENARIOS, curPrice);
    for (const r of stressRpt.slice(0, 6)) {
      const color = r.loss >= 0 ? "\x1b[32m" : "\x1b[31m";
      console.log(
        `    ${r.scenario.padEnd(25)} ${color}${r.loss >= 0 ? "+" : ""}$${r.loss.toFixed(0).padStart(8)}\x1b[0m  (${r.shockPct}%)`,
      );
    }

    // 回撤
    const dd = drawdownAnalysis(refClose);
    console.log(`\n  最大回撤: ${dd.maxDrawdownPct.toFixed(2)}%  ($${dd.maxDrawdown.toFixed(0)})`);
    console.log(`  回撤次數: ${dd.drawdownCount}  平均: ${dd.avgDrawdownPct.toFixed(2)}%`);

    // 績效比率
    const ratios = performanceRatios(rawRet, 252, 0.045 / 252, refClose);
    console.log(
      `\n  Sharpe=${ratios.sharpe.toFixed(3)}  Sortino=${ratios.sortino.toFixed(3)}  Omega=${ratios.omega.toFixed(3)}`,
    );
    console.log(`  偏態=${ratios.skewness.toFixed(3)}  峰態=${ratios.kurtosis.toFixed(3)}`);

    // 完整風險報告（透過 Backtester + analyze）
    const btRisk = new Backtester({ initialCapital: capital, pointValue: 50, cost: {} });
    const stratRisk = new OvernightGapFadeStrategy({
      name: "risk_strat",
      instrument: "ES",
      broker: "ib",
      maxQty: 1,
      params: { minGapPct: 0.003, maxGapPct: 0.02, holdBars: 5, gapSession: "00:00" },
    });
    const riskResult = btRisk.run(stratRisk, refBars);
    console.log("");
    printRiskReport(new RiskAnalytics({ capital, confidence: 0.95 }).analyze(riskResult));
  }

  // ────────────────────────────────────────────────────────────────
  // 6. SensitivityAnalyzer（選用）
  // ────────────────────────────────────────────────────────────────
  if (withSens && esBars.length > 50) {
    console.log(`\n${cyan("▶ 5. 參數敏感度分析（GapFade minGapPct × holdBars）")}`);
    const { SensitivityAnalyzer } = await import(iu(`${ENGINE}/backtest/SensitivityAnalyzer.mjs`));
    const baseCfg = { minGapPct: 0.003, maxGapPct: 0.02, holdBars: 5, gapSession: "00:00" };
    const btS = new Backtester({ initialCapital: 100_000, pointValue: 50, cost: {} });
    const scorer = (params) => {
      const strat = new OvernightGapFadeStrategy({
        name: "sens",
        instrument: "ES",
        broker: "ib",
        maxQty: 1,
        params,
      });
      return btS.run(strat, esBars).sharpeRatio ?? 0;
    };
    const analyzer = new SensitivityAnalyzer(scorer, baseCfg);
    console.log("\n  holdBars 1D 掃描:");
    analyzer.print1DScan(await analyzer.scan1D("holdBars", [2, 3, 5, 8, 12, 20]));
    console.log("\n  minGapPct × holdBars 2D heatmap:");
    analyzer.print2DHeatmap(
      await analyzer.scan2D(
        "minGapPct",
        [0.001, 0.002, 0.003, 0.005, 0.008],
        "holdBars",
        [2, 5, 8, 12, 20],
      ),
    );
  }

  console.log(`\n${bold("═══════════════════════════════════════════════════════")}`);
  console.log(green("✅ 真實報價壓力回測完成"));
  console.log(gray(`   群益 tick log: ${EVENTS_LOG_PATH}`));
  console.log(
    gray(`   HFT OS log:   D:\\群益及元大API\\BrokerDesk\\logs\\hft-service\\YYYYMMDD.log`),
  );
  console.log(gray("   Yahoo 快取: cache/yahoo/（第二次執行秒出）"));
  console.log(gray("   OS log K 棒:  加 --os-log 旗標（ES/NQ/GC/CL 今日 5 分 K）"));
  console.log(bold("═══════════════════════════════════════════════════════\n"));
}

const EVENTS_LOG_PATH = "D:\\群益及元大API\\BrokerDesk\\state\\capital_quote_events.jsonl";
main().catch((e) => {
  console.error(red("\n壓測失敗:"), e.message, "\n", e.stack);
  process.exit(1);
});
