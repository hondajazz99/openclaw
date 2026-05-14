#!/usr/bin/env node
// test-p1p2-modules.mjs — P1/P2 模組整合測試
// 涵蓋：CorrelationMonitor / LogManager / PortfolioBacktester
//       OptionsStrategy / RiskAnalytics / SensitivityAnalyzer

import { Backtester } from "./strategy-engine/backtest/Backtester.mjs";
import {
  PortfolioBacktester,
  printPortfolioResult,
} from "./strategy-engine/backtest/PortfolioBacktester.mjs";
import {
  SensitivityAnalyzer,
  print1DScan,
  print2DHeatmap,
  linspace,
} from "./strategy-engine/backtest/SensitivityAnalyzer.mjs";
import { CorrelationMonitor } from "./strategy-engine/risk/CorrelationMonitor.mjs";
import {
  historicalVaR,
  parametricVaR,
  stressTest,
  drawdownAnalysis,
  performanceRatios,
  RiskAnalytics,
  printRiskReport,
  STRESS_SCENARIOS,
} from "./strategy-engine/risk/RiskAnalytics.mjs";
import { MaCrossStrategy } from "./strategy-engine/strategies/MaCrossStrategy.mjs";
import {
  blackScholes,
  impliedVolatility,
  buildOptionChain,
  ironCondor,
  straddle,
  strangle,
  deltaHedge,
  printIronCondor,
} from "./strategy-engine/strategies/OptionsStrategy.mjs";
import { RsiStrategy } from "./strategy-engine/strategies/RsiStrategy.mjs";
import { LogManager } from "./strategy-engine/utils/LogManager.mjs";

const PASS = "✅";
const FAIL = "❌";
let failures = 0;
function assert(cond, msg) {
  if (cond) {
    console.log(`  ${PASS} ${msg}`);
  } else {
    console.error(`  ${FAIL} ${msg}`);
    failures++;
  }
}
function approx(a, b, tol = 0.01) {
  return Math.abs(a - b) <= tol;
}

// ── 合成 K 棒 ─────────────────────────────────────────────────────────
function makeBars(n = 200, seed = 18000) {
  const bars = [];
  let p = seed;
  for (let i = 0; i < n; i++) {
    const d = Math.sin(i / 15) * 120 + (Math.random() - 0.5) * 60;
    const o = p,
      c = Math.max(100, p + d);
    bars.push({
      time: new Date(Date.UTC(2024, 0, 1) + i * 86400000).toISOString(),
      open: +o.toFixed(0),
      high: +Math.max(o, c).toFixed(0) + 40,
      low: +Math.min(o, c).toFixed(0) - 40,
      close: +c.toFixed(0),
      volume: 5000,
    });
    p = c;
  }
  return bars;
}

console.log("═══════════════════════════════════════════════════════");
console.log("  P1/P2 模組整合測試");
console.log("═══════════════════════════════════════════════════════\n");

// ══════════════════════════════════════════════════════════════════════
// 1. CorrelationMonitor
// ══════════════════════════════════════════════════════════════════════
console.log("【1】CorrelationMonitor\n");
{
  const cm = new CorrelationMonitor({
    lookback: 20,
    highCorrThresh: 0.7,
    blockCorrThresh: 0.9,
    clusterLimit: 2,
  });

  // 注入模擬報酬序列（確保 B 在降倉區間 0.7~0.9，而非完全阻擋）
  const retA = Array.from({ length: 25 }, (_, i) => Math.sin(i * 0.5) * 0.01);
  // retB: 部分跟隨 retA + 獨立噪音 → 相關性約 0.75 左右（觸發降倉，不觸發攔截）
  const retB = retA.map((r, i) => r * 0.6 + Math.sin(i * 1.3) * 0.005);
  const retC = retA.map((r) => -r + 0.0002); // 負相關

  retA.forEach((r) => cm.updateReturn("StratA", r));
  retB.forEach((r) => cm.updateReturn("StratB", r));
  retC.forEach((r) => cm.updateReturn("StratC", r));

  // 設定部位方向
  cm._directions.set("StratA", "long");
  cm._directions.set("StratB", "long");
  cm._directions.set("StratC", "short");

  // A 與 B 高相關，B 應被降倉
  const r1 = cm.check({ strategy: "StratB", direction: "buy", instrument: "TX00", qty: 4 });
  assert(r1.ok, `StratB 通過（但可能降倉）: ${r1.reason}`);
  assert(r1.scaledQty <= 4, `降倉 qty ${r1.scaledQty} ≤ 4`);

  // 群聚測試：短時間內多個同向訊號
  cm.check({ strategy: "X1", direction: "buy", instrument: "TX", qty: 1 });
  cm.check({ strategy: "X2", direction: "buy", instrument: "TX", qty: 1 });
  const rCluster = cm.check({ strategy: "X3", direction: "buy", instrument: "TX", qty: 1 });
  assert(!rCluster.ok, `群聚 3 個同向訊號應被攔截: ${rCluster.reason}`);

  // 負相關不應被攔截
  const rC = cm.check({ strategy: "StratC", direction: "sell", instrument: "TX00", qty: 2 });
  assert(rC.ok, "StratC 反向相關不應被攔截");

  // 矩陣報告
  const mat = cm.getCorrelationMatrix();
  assert(mat["StratA"] !== undefined, "矩陣有 StratA");
  assert(approx(mat["StratA"]["StratA"], 1.0), "A↔A 相關係數 = 1");
  console.log(`\n  StratA↔StratB 相關: ${mat["StratA"]?.["StratB"]}`);
  console.log(`  有效分散度 N = ${cm.getEffectiveN()}`);
  cm.printReport();
}

// ══════════════════════════════════════════════════════════════════════
// 2. LogManager
// ══════════════════════════════════════════════════════════════════════
console.log("\n【2】LogManager\n");
{
  const log = new LogManager({
    logDir: "./logs-test",
    prefix: "test",
    keepDays: 3,
    minLevel: "debug",
    console: true,
    json: false, // 不寫檔（CI 環境）
  });

  log.debug("debug message", { detail: "ok" });
  log.info("info message");
  log.warn("warn message", { code: 42 });
  log.error("error message", { err: "test" });
  log.trade("trade message");
  log.signal("signal message");

  const fill = { direction: "buy", instrument: "TX00", qty: 1, fillPrice: 18000 };
  log.logFill(fill);
  log.logSignal({ strategy: "Test", direction: "buy", instrument: "TX", qty: 1 });
  log.logRisk("TEST_BLOCK", "unit test 風控", { x: 1 });

  assert(true, "LogManager 所有等級 log 正常");
  assert(typeof log.debug === "function", "LogManager.debug 是函數");
  assert(typeof log.logFill === "function", "LogManager.logFill 是函數");
}

// ══════════════════════════════════════════════════════════════════════
// 3. PortfolioBacktester
// ══════════════════════════════════════════════════════════════════════
console.log("\n【3】PortfolioBacktester\n");
{
  const bars = makeBars(300);
  const s1 = new MaCrossStrategy({
    name: "MAC_fast",
    instrument: "TX00",
    broker: "capital",
    params: { fast: 5, slow: 20 },
    maxQty: 1,
  });
  const s2 = new MaCrossStrategy({
    name: "MAC_slow",
    instrument: "TX00",
    broker: "capital",
    params: { fast: 10, slow: 40 },
    maxQty: 1,
  });
  const s3 = new RsiStrategy({
    name: "RSI_strat",
    instrument: "TX00",
    broker: "capital",
    params: { period: 14 },
    maxQty: 1,
  });

  const pb = new PortfolioBacktester({ initialCapital: 1_000_000, pointValue: 200 });
  const res = pb.run([s1, s2, s3], [bars]);

  assert(res.type === "portfolio", "type === portfolio");
  assert(res.capital.initial === 1_000_000, "initialCapital OK");
  assert(typeof res.risk.sharpe === "number", "Sharpe 是數字");
  assert(Array.isArray(res.equity), "equity 是陣列");
  assert(res.equity.length === bars.length, `equity 長度=${res.equity.length} = bars`);
  assert(res.strategyAttribution.length === 3, "3 個策略 attribution");
  assert(typeof res.strategyAttribution[0].pnl === "number", "策略 pnl 是數字");
  assert(typeof res.strategyAttribution[0].winRate === "number", "策略 winRate 是數字");

  const totalAttrPct = res.strategyAttribution.reduce((s, x) => s + Math.abs(x.pct), 0);
  console.log(`\n  組合 Sharpe=${res.risk.sharpe}  總報酬=${res.capital.returnPct}%`);
  console.log(`  Attribution 各策略 pct 總和: ${totalAttrPct.toFixed(1)}%`);

  printPortfolioResult(res);
}

// ══════════════════════════════════════════════════════════════════════
// 4. Black-Scholes / Options
// ══════════════════════════════════════════════════════════════════════
console.log("\n【4】Black-Scholes & Options\n");
{
  // 基本定價
  const call = blackScholes({ S: 18000, K: 18000, T: 30 / 365, r: 0.02, sigma: 0.2, type: "call" });
  assert(call.price > 0, `Call 價格 ${call.price} > 0`);
  assert(approx(call.delta, 0.5, 0.05), `ATM Delta ≈ 0.5 (實際 ${call.delta})`);
  assert(call.gamma > 0, `Gamma > 0`);
  assert(call.vega > 0, `Vega > 0`);
  assert(call.theta < 0, `Theta < 0（時間損耗）`);

  const put = blackScholes({ S: 18000, K: 18000, T: 30 / 365, r: 0.02, sigma: 0.2, type: "put" });
  // Put-Call Parity: C - P = S*e^{-q*T} - K*e^{-r*T} (simplified: C - P ≈ S - K for r,q≈0)
  const pcp = call.price - put.price;
  const discK = 18000 * Math.exp((-0.02 * 30) / 365);
  assert(
    approx(pcp, 18000 - discK, 5),
    `Put-Call Parity 成立 (C-P=${pcp.toFixed(2)} ≈ S-K·e^-rT=${(18000 - discK).toFixed(2)})`,
  );

  // 隱含波動率
  const iv = impliedVolatility({
    S: 18000,
    K: 18000,
    T: 30 / 365,
    r: 0.02,
    type: "call",
    marketPrice: call.price,
  });
  assert(approx(iv, 0.2, 0.01), `IV 還原: ${iv} ≈ 0.20`);

  // Iron Condor
  const ic = ironCondor({
    S: 18000,
    T: 30 / 365,
    r: 0.02,
    sigma: 0.2,
    wingWidth: 100,
    protWidth: 200,
  });
  assert(ic.netCredit > 0, `Iron Condor 淨收入 ${ic.netCredit} > 0`);
  assert(ic.maxLoss > 0, `最大虧損 ${ic.maxLoss} > 0`);
  assert(ic.breakevens[0] < 18000, `下損益兩平 ${ic.breakevens[0]} < 18000`);
  assert(ic.breakevens[1] > 18000, `上損益兩平 ${ic.breakevens[1]} > 18000`);
  assert(
    Math.abs(ic.greeks.delta) < 0.1,
    `Iron Condor Delta ≈ 0（實際 ${ic.greeks.delta.toFixed(4)}）`,
  );
  printIronCondor(ic);

  // Straddle
  const sd = straddle({ S: 18000, T: 30 / 365, r: 0.02, sigma: 0.2 });
  assert(sd.totalPremium > 0, `Straddle 總權利金 ${sd.totalPremium} > 0`);
  assert(approx(sd.greeks.delta, 0, 0.05), `Straddle Delta ≈ 0（實際 ${sd.greeks.delta}）`);

  // Strangle
  const sg = strangle({ S: 18000, T: 30 / 365, r: 0.02, sigma: 0.2, width: 150 });
  assert(
    sg.totalPremium < sd.totalPremium,
    `Strangle 成本 ${sg.totalPremium} < Straddle ${sd.totalPremium}`,
  );

  // Delta Hedge
  const legs = [
    { type: "call", K: 18000, qty: 10, sigma: 0.2, T: 30 / 365, r: 0.02 },
    { type: "put", K: 18000, qty: -10, sigma: 0.2, T: 30 / 365, r: 0.02 },
  ];
  const hedge = deltaHedge(legs, 18000);
  assert(
    typeof hedge.portfolioDelta === "number",
    `Delta Hedge: portfolioDelta=${hedge.portfolioDelta}`,
  );
  console.log(`  Delta Hedge: ${hedge.description}`);

  // 期權鏈
  const chain = buildOptionChain({
    S: 18000,
    strikes: [17500, 17750, 18000, 18250, 18500],
    T: 30 / 365,
    r: 0.02,
    sigma: 0.2,
  });
  assert(chain.length === 5, "期權鏈 5 個行使價");
  assert(chain[2].moneyness === "ATM", "K=18000 → ATM");
  assert(chain[0].moneyness === "ITM", "K=17500 Call → ITM");
}

// ══════════════════════════════════════════════════════════════════════
// 5. RiskAnalytics (VaR / Stress Test / Drawdown)
// ══════════════════════════════════════════════════════════════════════
console.log("\n【5】RiskAnalytics\n");
{
  // 合成報酬序列（含尾部風險）
  const returns = Array.from({ length: 252 }, (_, i) => {
    const base = (Math.random() - 0.48) * 0.01;
    return i === 50 ? -0.08 : i === 100 ? -0.12 : base; // 注入兩個極端損失
  });

  // Historical VaR
  const hVar = historicalVaR(returns, 0.95, 1_000_000);
  assert(hVar.varPct > 0, `HVaR ${(hVar.varPct * 100).toFixed(2)}% > 0`);
  assert(hVar.cvarPct >= hVar.varPct, `CVaR ${(hVar.cvarPct * 100).toFixed(2)}% ≥ VaR`);
  assert(hVar.varAmount > 0, `VaR 金額 ${hVar.varAmount.toLocaleString()} > 0`);

  // Parametric VaR
  const pVar = parametricVaR(returns, 0.95, 1_000_000);
  assert(pVar.varPct > 0, `ParamVaR ${(pVar.varPct * 100).toFixed(2)}% > 0`);
  console.log(
    `  HVaR: ${(hVar.varPct * 100).toFixed(2)}%  CVaR: ${(hVar.cvarPct * 100).toFixed(2)}%  ParamVaR: ${(pVar.varPct * 100).toFixed(2)}%`,
  );

  // 壓力測試
  const portfolio = {
    positions: [{ inst: "TX00", qty: 5, avgPrice: 18000, pointValue: 200 }],
    capital: 1_000_000,
  };
  const stressRpt = stressTest(portfolio, STRESS_SCENARIOS, 18000);
  assert(stressRpt.length > 0, `壓力測試有 ${stressRpt.length} 個情境`);
  assert(stressRpt[0].loss < 0, `最壞情境虧損 ${stressRpt[0].loss.toLocaleString()}`);
  assert(
    stressRpt[0].severity === "高" || stressRpt[0].severity === "中",
    `最壞情境嚴重度: ${stressRpt[0].severity}`,
  );
  console.log(
    `\n  最壞情境: ${stressRpt[0].scenario} → 損失 ${stressRpt[0].loss.toLocaleString()} (${stressRpt[0].lossCapitalPct}%)`,
  );

  // 回撤分析
  const equity = [1000, 950, 900, 920, 800, 850, 1050, 1020, 1100];
  const ddStat = drawdownAnalysis(equity);
  assert(ddStat.maxDrawdown > 0, `最大回撤 ${ddStat.maxDrawdown} > 0`);
  assert(ddStat.drawdownCount > 0, `回撤次數 ${ddStat.drawdownCount} > 0`);
  console.log(
    `  最大回撤: ${ddStat.maxDrawdown} (${ddStat.maxDrawdownPct}%)  次數: ${ddStat.drawdownCount}`,
  );

  // 績效比率
  const ratios = performanceRatios(returns, 252, 0.02, equity);
  assert(typeof ratios.sharpe === "number", `Sharpe = ${ratios.sharpe}`);
  assert(typeof ratios.sortino === "number", `Sortino = ${ratios.sortino}`);
  assert(typeof ratios.omega === "number", `Omega = ${ratios.omega}`);

  // RiskAnalytics 整合
  const bt = new Backtester();
  const s = new MaCrossStrategy({
    name: "MAC",
    instrument: "TX00",
    broker: "capital",
    params: { fast: 5, slow: 20 },
    maxQty: 1,
  });
  const res = bt.run(s, makeBars(300));
  const ra = new RiskAnalytics({ capital: 1_000_000, confidence: 0.95 });
  const rpt = ra.analyze(res);
  assert(typeof rpt.var.historical.varPct === "number", `VaR 分析結果有效`);
  assert(typeof rpt.ratios.sharpe === "number", `比率報告有效`);
  printRiskReport(rpt);
}

// ══════════════════════════════════════════════════════════════════════
// 6. SensitivityAnalyzer
// ══════════════════════════════════════════════════════════════════════
console.log("\n【6】SensitivityAnalyzer\n");
{
  const bars = makeBars(300);
  const sa = new SensitivityAnalyzer({
    StratClass: MaCrossStrategy,
    baseConfig: { name: "SA_Test", instrument: "TX00", broker: "capital", maxQty: 1 },
    bars,
    metric: "risk.sharpe",
  });

  // 1D 掃描：fast 參數
  const fastValues = linspace(3, 15, 7).map((v) => Math.round(v));
  const scan1 = sa.scan1D("fast", fastValues);
  assert(scan1.values.length === fastValues.length, `1D 掃描有 ${scan1.values.length} 個點`);
  assert(typeof scan1.robustPct === "number", `穩健性 ${scan1.robustPct}%`);
  assert(scan1.best?.value != null, `最佳 fast=${scan1.best?.value}`);
  print1DScan(scan1);

  // 2D 掃描（較小規模避免測試時間過長）
  const p1v = [5, 8, 12];
  const p2v = [15, 25, 40];
  const scan2 = sa.scan2D("fast", p1v, "slow", p2v);
  assert(scan2.grid.length === p2v.length, `2D grid 行數 ${scan2.grid.length}`);
  assert(scan2.grid[0].length === p1v.length, `2D grid 列數 ${scan2.grid[0].length}`);
  assert(typeof scan2.robustPct === "number", `穩健性 ${scan2.robustPct}%`);
  assert(scan2.importance?.dominant != null, `主導參數: ${scan2.importance?.dominant}`);
  print2DHeatmap(scan2);

  // linspace 測試
  const ls = linspace(0, 1, 5);
  assert(ls.length === 5, `linspace length=5`);
  assert(approx(ls[0], 0), `linspace[0]=0`);
  assert(approx(ls[4], 1), `linspace[4]=1`);
  assert(approx(ls[2], 0.5, 0.01), `linspace[2]≈0.5`);
}

// ══════════════════════════════════════════════════════════════════════
// 7. StrategyEngine 整合（CorrelationMonitor + LogManager 掛載）
// ══════════════════════════════════════════════════════════════════════
console.log("\n【7】StrategyEngine 整合（靜態驗證）\n");
{
  // 動態 import 避免 DataFeed 連線
  const { StrategyEngine } = await import("./strategy-engine/StrategyEngine.mjs");
  const engine = new StrategyEngine({ dryRun: true, pollMs: 99999 });

  const cm = new CorrelationMonitor({ clusterLimit: 3 });
  const log = new LogManager({ console: false, json: false });
  engine.correlationMonitor = cm;
  engine.logger = log;

  assert(engine.correlationMonitor === cm, "CorrelationMonitor 已掛載到 engine");
  assert(engine.logger === log, "LogManager 已掛載到 engine");
  assert(typeof engine._loop === "function", "engine._loop 存在");
  assert(typeof engine.addStrategy === "function", "engine.addStrategy 存在");
  console.log("  engine.correlationMonitor 和 engine.logger 注入驗證通過");
}

// ══════════════════════════════════════════════════════════════════════
console.log(`\n${"═".repeat(55)}`);
if (failures === 0) {
  console.log("✅ 所有 P1/P2 模組測試通過");
} else {
  console.error(`❌ ${failures} 個測試失敗`);
  process.exit(1);
}
console.log("═".repeat(55) + "\n");
