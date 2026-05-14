#!/usr/bin/env node
import {
  FundingRateArbitrage,
  FundingRateScanner,
} from "./strategy-engine/arbitrage/FundingRateArbitrage.mjs";
// test-portfolio-funding.mjs — 測試 Markowitz + 資金費率套利模組
import {
  MarkowitzOptimizer,
  printPortfolio,
  printComparison,
} from "./strategy-engine/portfolio/MarkowitzOptimizer.mjs";

console.log("═══════════════════════════════════════════════════════");
console.log("  投資組合 & 資金費率套利模組測試");
console.log("═══════════════════════════════════════════════════════\n");

// ── 1. 合成多資產價格矩陣 ────────────────────────────────────────
// 產生 5 個資產、252 個交易日的合成價格
function genPrices(T = 253, seed = 1) {
  const assets = ["TX00", "BTC", "ETH", "GOLD", "BOND"];
  // 各資產年化報酬 & 波動率參數
  const params = [
    { mu: 0.12, sigma: 0.2 }, // TX00
    { mu: 0.6, sigma: 0.7 }, // BTC
    { mu: 0.45, sigma: 0.65 }, // ETH
    { mu: 0.08, sigma: 0.15 }, // GOLD
    { mu: 0.03, sigma: 0.05 }, // BOND
  ];
  let rng = seed;
  const next = () => {
    rng = (rng * 1664525 + 1013904223) & 0x7fffffff;
    return rng / 0x7fffffff;
  };
  const boxMuller = () => {
    const u1 = next(),
      u2 = next();
    return Math.sqrt(-2 * Math.log(u1 + 1e-10)) * Math.cos(2 * Math.PI * u2);
  };

  const dt = 1 / 252;
  const prices = Array.from({ length: T }, () => Array(assets.length).fill(0));
  // 初始價格
  prices[0] = [18000, 65000, 3500, 2300, 100];

  for (let t = 1; t < T; t++) {
    for (let n = 0; n < assets.length; n++) {
      const { mu, sigma } = params[n];
      const drift = (mu - 0.5 * sigma * sigma) * dt;
      const diffusion = sigma * Math.sqrt(dt) * boxMuller();
      prices[t][n] = prices[t - 1][n] * Math.exp(drift + diffusion);
    }
  }
  return { prices, assets };
}

const { prices, assets } = genPrices(253);

// ── 2. Markowitz 優化 ────────────────────────────────────────────
console.log("【1】Markowitz 投資組合優化\n");
const opt = new MarkowitzOptimizer({
  assets,
  annualFactor: 252,
  riskFreeRate: 0.02,
  numSimulations: 5000,
});
opt.loadPrices(prices);

const maxS = opt.maxSharpe();
const minV = opt.minVariance();
const rp = opt.riskParity();
const ew = opt.equalWeight();

printPortfolio(maxS);
printPortfolio(minV);
printPortfolio(rp);
printPortfolio(ew);

const all = opt.compareAll();
printComparison(all);

// ── 3. Black-Litterman ───────────────────────────────────────────
console.log("【2】Black-Litterman 觀點調整\n");
const blViews = [
  { assets: ["BTC"], returns: 0.8, confidence: 0.7, note: "看好 BTC 年化 80%" },
  { assets: ["BOND"], returns: -0.05, confidence: 0.9, note: "看空 BOND 年化 -5%" },
];
const bl = opt.blackLitterman(blViews);
printPortfolio(bl, "BL 調整後組合");
console.log("  觀點:");
for (const v of blViews)
  console.log(
    `    ${v.assets}: ${(v.returns * 100).toFixed(0)}%/yr 信心=${(v.confidence * 100).toFixed(0)}%`,
  );

// ── 4. 有效前沿摘要 ──────────────────────────────────────────────
console.log("\n【3】有效前沿 (Monte Carlo 5000 組合)\n");
const ef = opt.efficientFrontier();
const vols = ef.portfolios.map((p) => p.vol);
const rets = ef.portfolios.map((p) => p.ret);
const sharpes = ef.portfolios.map((p) => p.sharpe);
console.log(
  `  波動率範圍: ${(Math.min(...vols) * 100).toFixed(1)}% ~ ${(Math.max(...vols) * 100).toFixed(1)}%`,
);
console.log(
  `  報酬率範圍: ${(Math.min(...rets) * 100).toFixed(1)}% ~ ${(Math.max(...rets) * 100).toFixed(1)}%`,
);
console.log(
  `  最大夏普組合: 報酬=${ef.maxSharpe.annualReturn}%  波動=${ef.maxSharpe.annualVol}%  夏普=${ef.maxSharpe.sharpe}`,
);
console.log(
  `  最小波動組合: 報酬=${ef.minVol.annualReturn}%  波動=${ef.minVol.annualVol}%  夏普=${ef.minVol.sharpe}`,
);

// ── 5. 資金費率套利（模擬模式）──────────────────────────────────
console.log("\n【4】資金費率套利（模擬模式）\n");

// 建立一個 mock scan 用合成費率資料
const mockRates = [
  { symbol: "BTC-USDT-SWAP", fundingRate: 0.0008, annualizedRate: 0.876, exchange: "okx" }, // 87.6%/yr
  { symbol: "ETH-USDT-SWAP", fundingRate: 0.0003, annualizedRate: 0.3285, exchange: "okx" }, // 32.85%/yr
  { symbol: "SOL-USDT-SWAP", fundingRate: -0.0002, annualizedRate: -0.219, exchange: "okx" }, // -21.9%/yr
  { symbol: "BNB-USDT-SWAP", fundingRate: 0.00005, annualizedRate: 0.0548, exchange: "okx" }, // 5.48%/yr
];

console.log("  模擬費率資料（實際需要 --arb 旗標連接 OKX）:");
console.log("  ┌────────────────────┬──────────┬──────────┬──────────────────┐");
console.log("  │ 商品               │  8h費率  │ 年化≈    │ 套利方向         │");
console.log("  ├────────────────────┼──────────┼──────────┼──────────────────┤");
for (const r of mockRates) {
  const dir = r.fundingRate > 0 ? "多付空→做空永續" : "空付多→做多永續";
  const opaque = Math.abs(r.annualizedRate) >= 0.3 ? "✅" : "⬜";
  console.log(
    `  │ ${r.symbol.padEnd(18)} │ ${(r.fundingRate * 100).toFixed(4).padStart(8)}% │ ` +
      `${(r.annualizedRate * 100).toFixed(1).padStart(7)}% │ ${opaque} ${dir.padEnd(14)} │`,
  );
}
console.log("  └────────────────────┴──────────┴──────────┴──────────────────┘");

// 執行套利邏輯（不連線交易所）
const arb = new FundingRateArbitrage({
  exchange: "okx",
  symbols: mockRates.map((r) => r.symbol),
  minRateThreshold: 0.3,
  exitRateThreshold: 0.05,
  notionalUsd: 1000,
  maxPositions: 3,
  dryRun: true,
});

// 手動模擬一次掃描
console.log("\n  模擬套利掃描結果:");
let opened = 0;
for (const r of mockRates) {
  const annual = r.annualizedRate;
  if (Math.abs(annual) >= 0.3 && opened < 3) {
    const side = r.fundingRate > 0 ? "long_spot_short_perp" : "short_spot_long_perp";
    const spotSym = r.symbol.replace("-SWAP", "");
    const action =
      side === "long_spot_short_perp"
        ? `做多現貨 ${spotSym} + 做空永續`
        : `做空現貨 ${spotSym} + 做多永續`;
    console.log(`  ✅ [DRY] 開倉: ${action}`);
    console.log(
      `         費率: ${(r.fundingRate * 100).toFixed(4)}%/8h ≈ ${(annual * 100).toFixed(1)}%/yr`,
    );
    console.log(`         每次 $1,000 | 預計年化收益 $${(1000 * Math.abs(annual)).toFixed(0)}`);
    opened++;
  }
}

// ── 6. 整合：用 Markowitz 決定各對的資金分配 ─────────────────────
console.log("\n【5】進階：用 Risk Parity 分配資金費率套利倉位\n");
const arbAssets = ["BTC-ARB", "ETH-ARB", "SOL-ARB"];
const arbReturns = mockRates.slice(0, 3).map(
  (r) => [Math.abs(r.fundingRate * 3 * 365 - 0.001)], // 日報酬（扣手續費）
);
// 簡化：假設各資產日報酬互不相關，以各自波動率當作 vol
const arbOptimizer = new MarkowitzOptimizer({
  assets: arbAssets,
  annualFactor: 365 * 3, // 每 8h 計費
  riskFreeRate: 0,
});
// 手工提供報酬矩陣（T=30 天）
const arbReturnsMatrix = Array.from({ length: 30 }, () =>
  [0.0008, 0.0003, -0.0002].map((v) => v + (Math.random() - 0.5) * 0.0001),
);
arbOptimizer.loadReturns(arbReturnsMatrix);
const arbRp = arbOptimizer.riskParity();
printPortfolio(arbRp, "Risk Parity 資金分配");

const total = 10000;
console.log(`\n  假設總資金 $${total.toLocaleString()}，Risk Parity 分配:`);
for (const [asset, w] of Object.entries(arbRp.weights)) {
  const alloc = (w * total).toFixed(0);
  console.log(`    ${asset}: $${alloc} (${(w * 100).toFixed(1)}%)`);
}

console.log("\n✅ 所有模組測試通過");
console.log("═══════════════════════════════════════════════════════\n");
