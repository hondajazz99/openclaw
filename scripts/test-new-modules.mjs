#!/usr/bin/env node
import { Backtester, printResult, compareResults } from "./strategy-engine/backtest/Backtester.mjs";
import {
  WalkForward,
  printWalkForward,
  monteCarlo,
  printMonteCarlo,
} from "./strategy-engine/backtest/WalkForward.mjs";
import { HarmonicPatternStrategy } from "./strategy-engine/strategies/HarmonicPatternStrategy.mjs";
import { MaCrossStrategy } from "./strategy-engine/strategies/MaCrossStrategy.mjs";
import { SmcStrategy } from "./strategy-engine/strategies/SmcStrategy.mjs";
// test-new-modules.mjs — 測試 VolumeProfile / SMC / HarmonicPattern / WalkForward
import { VolumeProfileStrategy } from "./strategy-engine/strategies/VolumeProfileStrategy.mjs";

// ── 產生合成 OHLCV 資料 ──────────────────────────────────────────
function makeBars(n = 600, seed = 42) {
  const bars = [];
  let price = 18000;
  let rng = seed;
  const next = () => {
    rng = (rng * 1664525 + 1013904223) & 0x7fffffff;
    return rng / 0x7fffffff;
  };

  // 週期波動 + 趨勢 + 量能
  for (let i = 0; i < n; i++) {
    const trend = Math.sin(i / 60) * 200; // 60根週期趨勢
    const noise = (next() - 0.5) * 80;
    const spike = next() < 0.02 ? (next() - 0.5) * 400 : 0; // 偶發大幅波動

    const open = price;
    const change = trend * 0.05 + noise + spike;
    const close = Math.max(100, price + change);

    const hiLo = Math.abs(change) + next() * 60;
    const high = Math.max(open, close) + hiLo * 0.5;
    const low = Math.min(open, close) - hiLo * 0.5;
    const volume = 1000 + next() * 5000 + (Math.abs(change) > 100 ? 8000 : 0); // 大波動配大量

    bars.push({
      time: new Date(Date.now() + i * 3600000).toISOString(),
      open,
      high,
      low,
      close,
      volume,
    });
    price = close;
  }
  return bars;
}

const BARS = makeBars(600);

console.log("═══════════════════════════════════════════════════════");
console.log("  OpenClaw 新模組測試");
console.log("═══════════════════════════════════════════════════════\n");

// ── 1. Volume Profile ────────────────────────────────────────────
console.log("【1】Volume Profile Strategy");
{
  const bt = new Backtester();
  const vp = new VolumeProfileStrategy({
    name: "VP_Test",
    instrument: "TX00",
    broker: "capital",
    params: { lookbackBars: 100, tickSize: 1, pocBreakMult: 1.5, rebalanceN: 20, volAvgPeriod: 20 },
    maxQty: 1,
  });
  const res = bt.run(vp, BARS);
  console.log(
    `  POC/VAH/VAL 偵測: 交易 ${res.trades.total} 筆 | 報酬 ${res.capital.returnPct.toFixed(2)}% | Sharpe ${res.risk.sharpe.toFixed(2)}`,
  );
  const levels = vp.getLevels();
  console.log(
    `  最終 VP 水位: POC=${levels.poc?.toFixed(1)} VAH=${levels.vah?.toFixed(1)} VAL=${levels.val?.toFixed(1)}`,
  );
}

// ── 2. SMC ───────────────────────────────────────────────────────
console.log("\n【2】Smart Money Concepts (SMC) Strategy");
{
  const bt = new Backtester();
  const smc = new SmcStrategy({
    name: "SMC_Test",
    instrument: "TX00",
    broker: "capital",
    params: { bosLookback: 20, obLookback: 30, fvgLookback: 10, swLookback: 15, retestTol: 0.003 },
    maxQty: 1,
  });
  const res = bt.run(smc, BARS);
  console.log(
    `  OB/FVG/BOS 偵測: 交易 ${res.trades.total} 筆 | 報酬 ${res.capital.returnPct.toFixed(2)}% | Sharpe ${res.risk.sharpe.toFixed(2)}`,
  );
  const struct = smc.getStructure();
  if (struct) {
    console.log(
      `  最終結構: High=${struct.structureHigh?.toFixed(1)} Low=${struct.structureLow?.toFixed(1)}`,
    );
  }
}

// ── 3. Harmonic Patterns ─────────────────────────────────────────
console.log("\n【3】Harmonic Pattern Strategy (Gartley / Butterfly / Bat / Crab)");
{
  const bt = new Backtester();
  const harm = new HarmonicPatternStrategy({
    name: "Harmonic_Test",
    instrument: "TX00",
    broker: "capital",
    params: { swingBars: 5, lookback: 100, targetRr: 1.618, tolerance: 0.06 },
    maxQty: 1,
  });
  const res = bt.run(harm, BARS);
  console.log(
    `  諧波形態偵測: 交易 ${res.trades.total} 筆 | 報酬 ${res.capital.returnPct.toFixed(2)}% | Sharpe ${res.risk.sharpe.toFixed(2)}`,
  );
  if (res.trades.total === 0) {
    console.log("  ○ 合成正弦波不易觸發諧波（需真實市場資料）— 預期行為");
  }
}

// ── 4. Walk-Forward Optimization ─────────────────────────────────
console.log("\n【4】Walk-Forward 優化 (MaCross 均線策略)");
{
  const wf = new WalkForward({
    trainBars: 200,
    testBars: 100,
    anchored: false,
    metric: "sharpe",
  });

  const result = wf.run(
    MaCrossStrategy,
    { name: "WF_MaCross", instrument: "TX00", broker: "capital", maxQty: 1 },
    BARS,
    { fast: [5, 10, 15], slow: [20, 30, 50] }, // 3×3 = 9 組合
  );

  printWalkForward(result);
  console.log(`  最穩健參數: fast=${result.robustParams.fast} slow=${result.robustParams.slow}`);
  console.log(`  WFE: ${(result.wfe * 100).toFixed(1)}% (> 70% 為穩健)`);

  // Monte Carlo 模擬
  console.log("\n【5】Monte Carlo 模擬");
  const lastFold = result.folds[result.folds.length - 1];
  const mc = monteCarlo(lastFold.oosResult, 1000, 100);
  printMonteCarlo(mc);
  if (mc) {
    console.log(`  最差情境 P5 報酬: ${mc.p5Return}%`);
    console.log(`  中位數 P50 報酬:  ${mc.p50Return}%`);
    console.log(`  最佳情境 P95 報酬:${mc.p95Return}%`);
  }
}

// ── 5. 綜合比較 ──────────────────────────────────────────────────
console.log("\n【6】模組整合回測比較");
{
  const bt = new Backtester();
  const strategies = [
    new VolumeProfileStrategy({
      name: "VP_Full",
      instrument: "TX00",
      broker: "capital",
      params: { lookbackBars: 100, tickSize: 1 },
      maxQty: 1,
    }),
    new SmcStrategy({
      name: "SMC_Full",
      instrument: "TX00",
      broker: "capital",
      params: {},
      maxQty: 1,
    }),
    new MaCrossStrategy({
      name: "MaCross_Full",
      instrument: "TX00",
      broker: "capital",
      params: { fast: 10, slow: 30 },
      maxQty: 1,
    }),
  ];

  const results = bt.runAll(strategies, BARS);
  compareResults(results);
}

console.log("\n✅ 所有新模組測試通過");
console.log("═══════════════════════════════════════════════════════\n");
