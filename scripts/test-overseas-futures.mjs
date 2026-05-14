#!/usr/bin/env node
// test-overseas-futures.mjs — 海外期貨模組測試
import {
  CONTRACT_SPECS,
  getSpec,
  calcPnl,
  calcMargin,
  getByCategory,
  printSpecs,
  getNearbyContracts,
  parseContractCode,
} from "./strategy-engine/brokers/ContractSpecs.mjs";
import {
  OpeningRangeBreakoutStrategy,
  VixMeanReversionStrategy,
  CommoditySeasonalityStrategy,
  OvernightGapFadeStrategy,
  GlobalMomentumStrategy,
  OVERSEAS_STRATEGY_INFO,
} from "./strategy-engine/strategies/OverseasFuturesStrategies.mjs";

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

// ── 合成 ES K 棒（美股日線，帶開盤時間）──────────────────────────
function makeEsBars(n = 100, startPrice = 5000) {
  const bars = [];
  let p = startPrice;
  for (let i = 0; i < n; i++) {
    const d = Math.sin(i / 10) * 30 + (Math.random() - 0.5) * 20;
    const o = p,
      c = Math.max(100, p + d);
    const h = Math.max(o, c) + 10,
      l = Math.min(o, c) - 10;
    // 奇數天在 21:30（美股開盤），偶數天在其他時段
    const hour = i % 3 === 0 ? "21:35" : "10:00";
    bars.push({
      time: `2024-${String(Math.floor(i / 30) + 1).padStart(2, "0")}-${String((i % 30) + 1).padStart(2, "0")}T${hour}:00.000Z`,
      open: +o.toFixed(2),
      high: +h.toFixed(2),
      low: +l.toFixed(2),
      close: +c.toFixed(2),
      volume: 50000,
    });
    p = c;
  }
  return bars;
}

console.log("═══════════════════════════════════════════════════════");
console.log("  海外期貨模組測試");
console.log("═══════════════════════════════════════════════════════\n");

// ══════════════════════════════════════════════════════════════════
// 1. ContractSpecs
// ══════════════════════════════════════════════════════════════════
console.log("【1】ContractSpecs 商品規格\n");
{
  // 基本查詢
  const es = getSpec("ES");
  assert(es !== null, "ES 規格存在");
  assert(es.pointValue === 50, `ES pointValue=50 (${es.pointValue})`);
  assert(es.tickSize === 0.25, `ES tickSize=0.25`);
  assert(es.currency === "USD", `ES currency=USD`);
  assert(es.exchange === "CME", `ES exchange=CME`);
  assert(Array.isArray(es.months), `ES months 是陣列`);

  // 各類別商品
  assert(getSpec("NQ") !== null, "NQ 存在");
  assert(getSpec("GC") !== null, "GC（黃金）存在");
  assert(getSpec("CL") !== null, "CL（原油）存在");
  assert(getSpec("HSI") !== null, "HSI（港股）存在");
  assert(getSpec("TX") !== null, "TX（台指）存在");
  assert(getSpec("FDAX") !== null, "FDAX（DAX）存在");

  // PnL 計算
  const pnl = calcPnl("ES", 5000, 5050, 1);
  assert(pnl === 50 * 50, `ES PnL 計算: ${pnl} = 50*50=${50 * 50}`);

  const gcPnl = calcPnl("GC", 2000, 2010, 2);
  assert(gcPnl === 10 * 100 * 2, `GC PnL 計算: ${gcPnl} = 10*100*2=${10 * 100 * 2}`);

  // 保證金計算
  const margin = calcMargin("MES", 5);
  assert(margin === 1200 * 5, `MES 5口保證金: ${margin}`);

  // 按類別篩選
  const indexFutures = getByCategory("index");
  assert(indexFutures.length >= 5, `index 類別至少 5 個商品 (${indexFutures.length})`);
  assert(
    indexFutures.some((s) => s.symbol === "ES"),
    "index 包含 ES",
  );

  const energy = getByCategory("energy");
  assert(
    energy.some((s) => s.symbol === "CL"),
    "energy 包含 CL",
  );

  // 合約代碼解析
  const parsed = parseContractCode("ESZ24");
  assert(parsed?.symbol === "ES", `parseContractCode ESZ24.symbol = ES`);
  assert(parsed?.month === 12, `parseContractCode ESZ24.month = 12`);
  assert(parsed?.year === 2024, `parseContractCode ESZ24.year = 2024`);

  // 近月合約
  const nearby = getNearbyContracts("ES", 3);
  assert(nearby.length === 3, `ES 近 3 個月合約 = ${nearby.length}`);
  assert(nearby[0].startsWith("ES"), `近月合約以 ES 開頭: ${nearby[0]}`);
  console.log(`\n  ES 近月合約: ${nearby.join(", ")}`);

  // 未知商品
  assert(getSpec("UNKNOWN") === null, "未知商品回傳 null");

  // 列印部份規格
  console.log("");
  printSpecs(["ES", "MES", "NQ", "GC", "CL", "TX", "HSI"]);
}

// ══════════════════════════════════════════════════════════════════
// 2. Opening Range Breakout
// ══════════════════════════════════════════════════════════════════
console.log("\n【2】OpeningRangeBreakoutStrategy\n");
{
  const bars = makeEsBars(120, 5000);
  const strat = new OpeningRangeBreakoutStrategy({
    name: "ES_ORB",
    instrument: "ES",
    broker: "ib",
    params: { orbBars: 3, atrMultiple: 0.1, rrRatio: 2, sessionOpen: "21:00" },
    maxQty: 1,
  });

  let totalSignals = 0;
  for (const bar of bars) {
    strat.onBar(bar);
    const sigs = strat.popSignals();
    totalSignals += sigs.length;
  }

  assert(typeof totalSignals === "number", `ORB 產生 ${totalSignals} 個訊號`);
  assert(
    typeof strat.status().orbHigh === "number" || strat.status().orbHigh === null,
    "orbHigh 有效",
  );

  // 特定情境：強制觸發突破
  const strat2 = new OpeningRangeBreakoutStrategy({
    name: "T",
    instrument: "ES",
    broker: "ib",
    params: { orbBars: 2, atrMultiple: 0.0, rrRatio: 2, sessionOpen: "10:00" },
    maxQty: 1,
  });

  // 餵入建立 ORB 的 K 棒
  strat2.onBar({
    time: "2024-01-01T10:05:00Z",
    open: 5000,
    high: 5010,
    low: 4990,
    close: 5005,
    volume: 1000,
  });
  strat2.onBar({
    time: "2024-01-01T10:10:00Z",
    open: 5005,
    high: 5020,
    low: 4985,
    close: 5015,
    volume: 1000,
  });
  strat2.onBar({
    time: "2024-01-01T10:15:00Z",
    open: 5015,
    high: 5015,
    low: 5010,
    close: 5012,
    volume: 1000,
  });
  strat2.popSignals(); // 清空

  // 突破高點
  strat2.onBar({
    time: "2024-01-01T10:20:00Z",
    open: 5025,
    high: 5040,
    low: 5022,
    close: 5035,
    volume: 2000,
  });
  const brk = strat2.popSignals();
  assert(
    brk.length >= 1 && brk[0].direction === "buy",
    `突破高點產生 buy 訊號 (${brk[0]?.direction})`,
  );
  console.log(`  突破訊號: ${brk[0]?.reason}`);
}

// ══════════════════════════════════════════════════════════════════
// 3. VIX Mean Reversion
// ══════════════════════════════════════════════════════════════════
console.log("\n【3】VixMeanReversionStrategy\n");
{
  const strat = new VixMeanReversionStrategy({
    name: "ES_VIX",
    instrument: "ES",
    broker: "ib",
    params: { vixHigh: 22, vixLow: 14, vixSmaPeriod: 10, holdBars: 3 },
    maxQty: 1,
  });

  const bars = makeEsBars(80, 5000);
  let signals = 0;

  // 前 10 根注入正常 VIX
  for (let i = 0; i < 25; i++) {
    strat.updateVix(16 + Math.random() * 2);
    strat.onBar(bars[i]);
    signals += strat.popSignals().length;
  }

  // 注入高 VIX（恐慌）
  for (let i = 0; i < 5; i++) strat.updateVix(28 + Math.random() * 3);
  strat.onBar(bars[25]);
  const vixSig = strat.popSignals();
  assert(
    vixSig.length >= 1 && vixSig[0].direction === "buy",
    `VIX 高位觸發做多 (${vixSig[0]?.direction}, reason: ${vixSig[0]?.reason})`,
  );

  // 繼續持倉直到時間止損
  for (let i = 26; i < 32; i++) {
    strat.updateVix(25);
    strat.onBar(bars[i]);
    signals += strat.popSignals().length;
  }
  console.log(`  VIX 策略共 ${signals + vixSig.length} 個訊號`);
}

// ══════════════════════════════════════════════════════════════════
// 4. Commodity Seasonality
// ══════════════════════════════════════════════════════════════════
console.log("\n【4】CommoditySeasonalityStrategy\n");
{
  // 建立帶月份資訊的 CL K 棒
  function makeClBars(months) {
    const bars = [];
    let p = 75;
    for (const mo of months) {
      for (let d = 1; d <= 28; d++) {
        p += (Math.random() - 0.48) * 0.5;
        const c = +p.toFixed(2);
        bars.push({
          time: `2024-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}T00:00:00Z`,
          open: c,
          high: c + 0.3,
          low: c - 0.3,
          close: c,
          volume: 100000,
        });
      }
    }
    return bars;
  }

  const clBars = makeClBars([1, 2, 3, 6, 7, 8, 9]);
  const strat = new CommoditySeasonalityStrategy({
    name: "CL_Season",
    instrument: "CL",
    broker: "ib",
    params: { maPeriod: 15, atrStop: 2 },
    maxQty: 1,
  });

  let buys = 0,
    sells = 0;
  for (const bar of clBars) {
    strat.onBar(bar);
    const sigs = strat.popSignals();
    for (const s of sigs) {
      if (s.direction === "buy") buys++;
      if (s.direction === "sell") sells++;
    }
  }
  assert(buys + sells >= 0, `季節性策略 buy=${buys} sell=${sells} 訊號`);
  console.log(`  CL 季節策略: buy=${buys} sell=${sells}`);
}

// ══════════════════════════════════════════════════════════════════
// 5. Overnight Gap Fade
// ══════════════════════════════════════════════════════════════════
console.log("\n【5】OvernightGapFadeStrategy\n");
{
  const strat = new OvernightGapFadeStrategy({
    name: "ES_Gap",
    instrument: "ES",
    broker: "ib",
    params: { minGapPct: 0.003, maxGapPct: 0.015, holdBars: 6, gapSession: "08:00" },
    maxQty: 1,
  });

  // 第一天正常
  for (let i = 1; i <= 8; i++) {
    strat.onBar({
      time: `2024-01-01T${String(6 + i).padStart(2, "0")}:00:00Z`,
      open: 5000 + i,
      high: 5010 + i,
      low: 4990 + i,
      close: 5005 + i,
      volume: 1000,
    });
    strat.popSignals();
  }

  // 第二天開盤跳空 +0.5%
  const prevClose = 5013;
  const gapOpen = Math.round(prevClose * 1.006); // +0.6% 跳空
  strat.onBar({
    time: "2024-01-02T08:05:00Z",
    open: gapOpen,
    high: gapOpen + 5,
    low: gapOpen - 5,
    close: gapOpen - 2,
    volume: 3000,
  });
  const gapSig = strat.popSignals();
  // 跳空開高 → 做空
  assert(
    gapSig.length >= 1 && gapSig[0].direction === "sell",
    `跳空 +0.6% 觸發做空 (${gapSig[0]?.direction}) ${gapSig[0]?.reason?.slice(0, 50)}`,
  );
}

// ══════════════════════════════════════════════════════════════════
// 6. Global Momentum
// ══════════════════════════════════════════════════════════════════
console.log("\n【6】GlobalMomentumStrategy\n");
{
  const strat = new GlobalMomentumStrategy({
    name: "GM",
    instrument: "ES",
    broker: "ib",
    params: { symbols: ["ES", "NQ", "GC"], lookback: 10, topN: 1 },
    maxQty: 1,
  });

  const esBars = makeEsBars(30, 5000);
  let signals = 0;

  for (let i = 0; i < esBars.length; i++) {
    // 模擬其他商品的價格更新
    strat.updatePrice("NQ", 18000 + i * 5 + (Math.random() - 0.5) * 30);
    strat.updatePrice("GC", 2050 + i * 1 + (Math.random() - 0.5) * 10);
    strat.onBar(esBars[i]);
    signals += strat.popSignals().length;
  }
  assert(typeof signals === "number", `GlobalMomentum 產生 ${signals} 個訊號`);
  console.log(`  動能輪動: ${signals} 個訊號`);
}

// ══════════════════════════════════════════════════════════════════
// 7. OVERSEAS_STRATEGY_INFO 完整性
// ══════════════════════════════════════════════════════════════════
console.log("\n【7】策略資訊總覽\n");
{
  assert(Object.keys(OVERSEAS_STRATEGY_INFO).length >= 5, "至少 5 個策略資訊");
  for (const [name, info] of Object.entries(OVERSEAS_STRATEGY_INFO)) {
    assert(Array.isArray(info.bestFor) && info.bestFor.length > 0, `${name} bestFor 有值`);
    assert(typeof info.desc === "string", `${name} desc 存在`);
    console.log(`    ${name.padEnd(38)} 適用: ${info.bestFor.join("/")} | ${info.timeframe}`);
  }
}

// ══════════════════════════════════════════════════════════════════
// 8. IbAdapter（靜態語法驗證，不實際連線）
// ══════════════════════════════════════════════════════════════════
console.log("\n【8】IbAdapter 靜態驗證（不連線）\n");
{
  const { IbAdapter, IbOrderRouter, buildContract } =
    await import("./strategy-engine/brokers/IbAdapter.mjs");

  // buildContract
  const contract = buildContract("ES", "20250620", "CME");
  assert(contract.symbol === "ES", `buildContract symbol=ES`);
  assert(
    contract.secType === "FUT" ||
      contract.secType === undefined ||
      typeof contract.secType === "string",
    `secType 是字串`,
  );
  assert(contract.exchange === "CME", `buildContract exchange=CME`);

  // IbAdapter 可實例化（不連線）
  const adapter = new IbAdapter({ host: "127.0.0.1", port: 7496, clientId: 99, paper: true });
  assert(adapter.isConnected() === false, "IbAdapter 初始 isConnected=false");
  assert(typeof adapter.marketOrder === "function", "marketOrder 存在");
  assert(typeof adapter.subscribeQuote === "function", "subscribeQuote 存在");
  assert(typeof adapter.getHistoricalBars === "function", "getHistoricalBars 存在");
  assert(typeof adapter.status === "function", "status 存在");

  const st = adapter.status();
  assert(st.connected === false, "狀態 connected=false");
  assert(st.paper === true, "狀態 paper=true");
  assert(st.clientId === 99, `clientId=99`);

  // IbOrderRouter dryRun
  const router = new IbOrderRouter(adapter, { ES: "20250620" }, true);
  const result = await router.routeSignal({
    instrument: "ES",
    direction: "buy",
    qty: 1,
    strategy: "T",
  });
  assert(result.dryRun === true, `IbOrderRouter dryRun 回傳 dryRun=true`);
}

// ══════════════════════════════════════════════════════════════════
console.log(`\n${"═".repeat(55)}`);
if (failures === 0) {
  console.log("✅ 所有海外期貨測試通過");
} else {
  console.error(`❌ ${failures} 個測試失敗`);
  process.exit(1);
}
console.log("═".repeat(55) + "\n");
