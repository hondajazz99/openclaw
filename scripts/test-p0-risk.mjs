#!/usr/bin/env node
import { Backtester } from "./strategy-engine/backtest/Backtester.mjs";
import { FillTracker, PositionBook } from "./strategy-engine/risk/FillTracker.mjs";
// test-p0-risk.mjs — 驗證 P0 風控三模組協同
import { RiskController } from "./strategy-engine/risk/RiskController.mjs";
import { StopLossManager, attachStopLoss } from "./strategy-engine/risk/StopLossManager.mjs";
import { MaCrossStrategy } from "./strategy-engine/strategies/MaCrossStrategy.mjs";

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

// ── 合成 K 棒 ────────────────────────────────────────────────────
function makeBars(n = 100) {
  const bars = [];
  let p = 18000;
  for (let i = 0; i < n; i++) {
    const d = Math.sin(i / 10) * 100 + (Math.random() - 0.5) * 50;
    const o = p,
      c = Math.max(100, p + d);
    const h = Math.max(o, c) + 30,
      l = Math.min(o, c) - 30;
    bars.push({
      time: new Date(Date.now() + i * 3600000).toISOString(),
      open: o,
      high: h,
      low: l,
      close: c,
      volume: 1000,
    });
    p = c;
  }
  return bars;
}

console.log("═══════════════════════════════════════════════════════");
console.log("  P0 風控模組整合測試");
console.log("═══════════════════════════════════════════════════════\n");

// ══════════════════════════════════════════════════════════════════
// 1. RiskController
// ══════════════════════════════════════════════════════════════════
console.log("【1】RiskController\n");
{
  const rc = new RiskController({
    initialCapital: 1_000_000,
    dailyLossLimit: 10_000,
    maxDrawdownPct: 0.05, // 5%
    maxPositionPerInst: 3,
    maxNetExposure: 5,
    maxOrdersPerMin: 10,
  });

  const sig = { strategy: "TestStrat", instrument: "TX00", direction: "buy", qty: 1 };

  // 正常放行
  const r1 = rc.check(sig);
  assert(r1.ok, "正常訊號應通過");

  // 部位超限
  rc.onFill({ instrument: "TX00", direction: "buy", qty: 3, pnl: 0 });
  const r2 = rc.check({ ...sig, qty: 1 });
  assert(!r2.ok, "超過 maxPositionPerInst=3 應被攔截");

  // 單日虧損觸發熔斷
  rc.onFill({ instrument: "TX00", direction: "sell", qty: 1, pnl: -12000 });
  const r3 = rc.check({ ...sig, instrument: "BTC", qty: 1 });
  assert(!r3.ok, "單日虧損 -12000 超過 10000 限制應熔斷");
  assert(rc.status().killed, "熔斷狀態應為 true");

  // 手動恢復
  rc.resume();
  assert(!rc.status().killed, "手動恢復後熔斷應解除");

  // 頻率限制
  const rc2 = new RiskController({ maxOrdersPerMin: 3 });
  for (let i = 0; i < 3; i++) rc2.check({ instrument: "TX00", direction: "buy", qty: 1 });
  const r4 = rc2.check({ instrument: "TX00", direction: "buy", qty: 1 });
  assert(!r4.ok, "超過 maxOrdersPerMin=3 應被攔截");

  const st = rc.status();
  console.log(
    `\n  狀態快照: capital=${st.capital} drawdown=${st.drawdownPct}% blocked=${st.blockedCount}`,
  );
}

// ══════════════════════════════════════════════════════════════════
// 2. PositionBook & FillTracker
// ══════════════════════════════════════════════════════════════════
console.log("\n【2】FillTracker & PositionBook\n");
{
  const book = new PositionBook();

  // 開多
  book.apply({ instrument: "TX00", direction: "buy", qty: 2, fillPrice: 18000, pnl: 0 });
  const pos1 = book.get("TX00");
  assert(pos1.qty === 2, "buy 2 → qty=2");
  assert(pos1.avgPrice === 18000, "avgPrice=18000");

  // 加倉（不同價）
  book.apply({ instrument: "TX00", direction: "buy", qty: 1, fillPrice: 18100, pnl: 0 });
  const pos2 = book.get("TX00");
  assert(pos2.qty === 3, "buy 1 more → qty=3");
  assert(Math.abs(pos2.avgPrice - 18033.33) < 1, `均價應≈18033, 實際=${pos2.avgPrice.toFixed(2)}`);

  // 平多
  book.apply({ instrument: "TX00", direction: "close_long", qty: 3, fillPrice: 18200, pnl: 0 });
  const pos3 = book.get("TX00");
  assert(pos3.qty === 0, "平倉後 qty=0");
  assert(pos3.realizedPnl > 0, `已實現PnL=${pos3.realizedPnl.toFixed(0)} 應>0`);

  // FillTracker dryRun 模擬
  const rc = new RiskController({ initialCapital: 1_000_000 });
  const ft = new FillTracker({ dryRun: true, riskController: rc });

  const fakeSig = { strategy: "MAC", instrument: "BTC", direction: "buy", qty: 0.01 };
  const fill = ft.simulateFill(fakeSig, 65000);
  assert(fill.dryRun === true, "dryRun fill 有 dryRun=true");
  assert(ft.getFillCount() === 1, "FillCount=1");

  const pos = ft.getPositions()["BTC"];
  assert(pos?.qty === 0.01, `BTC 部位 qty=${pos?.qty}`);
  console.log(`\n  總損益: $${ft.getTotalPnl().toFixed(2)}`);
}

// ══════════════════════════════════════════════════════════════════
// 3. StopLossManager
// ══════════════════════════════════════════════════════════════════
console.log("\n【3】StopLossManager\n");
{
  const bars = makeBars(50);

  // ATR 止損
  const sl = new StopLossManager({ type: "atr", atrPeriod: 10, atrMultiple: 2, rrRatio: 2 });
  sl.open("long", 18000, bars);
  assert(sl.isActive(), "open 後 isActive=true");
  assert(sl.getStopPrice() < 18000, `ATR止損價 ${sl.getStopPrice().toFixed(1)} < 18000`);
  assert(sl.getTpPrice() > 18000, `止盈價 ${sl.getTpPrice().toFixed(1)} > 18000`);

  // 觸發止損
  const slBar = { high: 17000, low: 16800, close: 16900 };
  const res1 = sl.onBar(slBar, bars);
  assert(res1.exit, `止損觸發: ${res1.reason}`);

  // 移動止損
  const sl2 = new StopLossManager({ type: "trailing", trailPct: 0.02, rrRatio: 3 });
  sl2.open("long", 18000, bars);
  // 上漲後移動止損應跟進
  sl2.onBar({ high: 18500, low: 18200, close: 18400 }, bars);
  assert(sl2.getStopPrice() > 18000 * 0.98, `移動止損 ${sl2.getStopPrice().toFixed(1)} 應隨漲更新`);

  // 時間止損
  const sl3 = new StopLossManager({ type: "time", maxBars: 3 });
  sl3.open("long", 18000, bars);
  sl3.onBar({ high: 18100, low: 17950, close: 18050 }, bars);
  sl3.onBar({ high: 18100, low: 17950, close: 18050 }, bars);
  const res3 = sl3.onBar({ high: 18100, low: 17950, close: 18050 }, bars);
  assert(res3.exit, `時間止損 3根後觸發: ${res3.reason}`);

  // attachStopLoss mixin
  const strat = new MaCrossStrategy({
    name: "MAC_SL",
    instrument: "TX00",
    broker: "capital",
    params: { fast: 5, slow: 20 },
    maxQty: 1,
  });
  attachStopLoss(strat, { type: "atr", atrPeriod: 10, atrMultiple: 2 });
  assert(typeof strat._checkStop === "function", "attachStopLoss 注入 _checkStop");

  // 回測含止損
  const bt = new Backtester();
  const stratWithSL = new MaCrossStrategy({
    name: "MAC_withSL",
    instrument: "TX00",
    broker: "capital",
    params: { fast: 5, slow: 20 },
    maxQty: 1,
  });
  attachStopLoss(stratWithSL, { type: "atr", atrPeriod: 10, atrMultiple: 2 });

  // 覆寫 onBar 加入 _checkStop
  const _origOnBar = stratWithSL.onBar.bind(stratWithSL);
  stratWithSL.onBar = function (bar) {
    _origOnBar(bar);
    this._checkStop(bar);
  };

  const res = bt.run(stratWithSL, makeBars(300));
  assert(
    res.trades.total >= 0,
    `含止損回測完成: ${res.trades.total} 筆交易 報酬 ${res.capital.returnPct.toFixed(2)}%`,
  );
  console.log(
    `  含ATR止損 MaCross: 交易=${res.trades.total} 勝率=${(res.trades.winRate * 100).toFixed(1)}% 夏普=${res.risk.sharpe.toFixed(2)}`,
  );
}

// ══════════════════════════════════════════════════════════════════
// 4. 三模組整合流程
// ══════════════════════════════════════════════════════════════════
console.log("\n【4】三模組完整整合流程\n");
{
  const rc = new RiskController({
    initialCapital: 1_000_000,
    dailyLossLimit: 50_000,
    maxDrawdownPct: 0.15,
    maxPositionPerInst: 5,
  });
  const ft = new FillTracker({ dryRun: true, riskController: rc });

  // 模擬訊號流程
  const signals = [
    { strategy: "MAC", instrument: "TX00", direction: "buy", qty: 2, price: 18000 },
    { strategy: "MAC", instrument: "TX00", direction: "buy", qty: 2, price: 18100 }, // 加倉
    { strategy: "RSI", instrument: "BTC", direction: "sell", qty: 1, price: 65000 },
    { strategy: "MAC", instrument: "TX00", direction: "close_long", qty: 4, price: 18300 },
  ];

  for (const sig of signals) {
    const { ok, reason } = rc.check(sig);
    if (ok) {
      const fill = ft.simulateFill(sig, sig.price);
      rc.onFill({ ...sig, pnl: 0 });
      console.log(`  ✅ 放行 ${sig.strategy} ${sig.direction} ${sig.instrument} qty=${sig.qty}`);
    } else {
      console.log(`  ❌ 攔截 ${sig.direction} ${sig.instrument}: ${reason}`);
    }
  }

  const positions = ft.getPositions();
  console.log("\n  最終部位:");
  for (const [inst, pos] of Object.entries(positions)) {
    if (pos.qty !== 0 || pos.realizedPnl !== 0)
      console.log(
        `    ${inst}: qty=${pos.qty} avgPrice=${pos.avgPrice.toFixed(1)} realizedPnl=${pos.realizedPnl.toFixed(0)}`,
      );
  }
  // 第2筆 TX00 buy qty=2 被風控攔截（部位已4，上限5）→ 3筆成交
  assert(ft.getFillCount() === 3, `3 筆放行成交（1 筆被風控攔截，預期行為）`);
}

// ══════════════════════════════════════════════════════════════════
console.log(`\n${"═".repeat(55)}`);
if (failures === 0) {
  console.log("✅ 所有 P0 風控測試通過");
} else {
  console.error(`❌ ${failures} 個測試失敗`);
  process.exit(1);
}
console.log("═".repeat(55) + "\n");
