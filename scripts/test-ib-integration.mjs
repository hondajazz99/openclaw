#!/usr/bin/env node
// test-ib-integration.mjs — IB 整合接線測試（不需要實際連線 TWS）
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENGINE = path.join(__dirname, "strategy-engine");
// ESM dynamic import on Windows requires file:// URLs
const iu = (p) => pathToFileURL(p).href;

let pass = 0,
  fail = 0;
function ok(label, cond) {
  if (cond) {
    console.log(`  ✅ ${label}`);
    pass++;
  } else {
    console.log(`  ❌ ${label}`);
    fail++;
  }
}

console.log("═══════════════════════════════════════════════════════");
console.log("  IB TWS 整合接線測試");
console.log("═══════════════════════════════════════════════════════\n");

// ──────────────────────────────────────────────────────────────
// 【1】DataFeed.pushBar / pushTick
// ──────────────────────────────────────────────────────────────
console.log("【1】DataFeed 新增 pushBar / pushTick");
{
  const { DataFeed } = await import(iu(`${ENGINE}/DataFeed.mjs`));
  const feed = new DataFeed();

  const bars = [];
  feed.subscribe("ES", "ib", (event) => {
    if (event.type === "bar") bars.push(event.bar);
  });

  const testBar = {
    open: 5000,
    high: 5010,
    low: 4995,
    close: 5005,
    volume: 1234,
    time: new Date().toISOString(),
  };
  feed.pushBar("ES", "ib", testBar);

  ok("pushBar 觸發 bar 事件", bars.length === 1);
  ok("pushBar close=5005", bars[0]?.close === 5005);
  ok("pushBar volume=1234", bars[0]?.volume === 1234);

  // pushTick — 累積到 1 分鐘後 emit bar（這裡不等完整分鐘，只確認 API 存在）
  ok("pushTick 是函式", typeof feed.pushTick === "function");
  feed.pushTick("NQ", "ib", 18000); // 不應拋出
  ok("pushTick 不拋出", true);
}

// ──────────────────────────────────────────────────────────────
// 【2】IbAdapter 事件流模擬
// ──────────────────────────────────────────────────────────────
console.log("\n【2】IbAdapter 事件流模擬");
{
  const { IbAdapter, IbOrderRouter } = await import(iu(`${ENGINE}/brokers/IbAdapter.mjs`));

  const adapter = new IbAdapter({ host: "127.0.0.1", port: 7497, clientId: 99, paper: true });
  ok("IbAdapter 建立成功", !!adapter);
  ok("isConnected() 初始 false", adapter.isConnected() === false);

  // 模擬收到事件
  const events = [];
  adapter.on("connected", () => events.push("connected"));
  adapter.on("disconnected", () => events.push("disconnected"));
  adapter.on("error", (e) => events.push(`error:${e.message}`));
  adapter.on("realtimeBar", (b) => events.push(`bar:${b.symbol}`));

  // 手動 emit（模擬 TWS 訊息）
  adapter.emit("connected");
  adapter.emit("realtimeBar", {
    symbol: "ES",
    open: 5000,
    high: 5010,
    low: 4990,
    close: 5005,
    volume: 500,
    time: Math.floor(Date.now() / 1000),
  });

  ok("connected 事件觸發", events.includes("connected"));
  ok(
    "realtimeBar 事件觸發",
    events.some((e) => e.startsWith("bar:")),
  );

  // IbOrderRouter
  const router = new IbOrderRouter(adapter, { dryRun: true });
  ok("IbOrderRouter 建立", !!router);

  const result = await router.routeSignal({ action: "buy", instrument: "ES", qty: 1 }, "20250620");
  ok("dryRun routeSignal 回傳", result?.dryRun === true);
}

// ──────────────────────────────────────────────────────────────
// 【3】OverseasFuturesStrategies + DataFeed pushBar 連通
// ──────────────────────────────────────────────────────────────
console.log("\n【3】OverseasFuturesStrategies + DataFeed 連通");
{
  const { DataFeed } = await import(iu(`${ENGINE}/DataFeed.mjs`));
  const { OpeningRangeBreakoutStrategy } = await import(
    iu(`${ENGINE}/strategies/OverseasFuturesStrategies.mjs`)
  );

  const feed = new DataFeed();
  const strat = new OpeningRangeBreakoutStrategy({
    name: "ES_ORB",
    instrument: "ES",
    broker: "ib",
    auto: false,
    maxQty: 1,
    params: { orbBars: 3, atrMultiple: 0.2, rrRatio: 2, sessionOpen: "00:00" },
  });

  const signals = [];
  feed.subscribe("ES", "ib", (event) => {
    if (event.type === "bar") {
      strat.onBar(event.bar);
      signals.push(...strat.popSignals()); // 訊號存在 _signals，需用 popSignals() 取出
    }
  });

  // 推入 orbBars=3 根 K 累積 range，再推 1 根 transition（觸發 _orbSet=true 但 return），
  // 再推 1 根突破 K 才會觸發訊號（共 5 根）
  const base = 5000;
  for (let i = 0; i < 4; i++) {
    feed.pushBar("ES", "ib", {
      open: base,
      high: base + 10,
      low: base - 10,
      close: base + 2,
      volume: 1000,
      time: new Date(Date.now() - (5 - i) * 60000).toISOString(),
    });
  }
  ok("ORB 建立 range + transition 後無訊號", signals.length === 0);
  ok("_orbHigh 已計算", strat._orbHigh != null && strat._orbHigh > 0);
  ok("_orbSet 已設定", strat._orbSet === true);

  // 推入突破 K（close > orbHigh + minMove）
  feed.pushBar("ES", "ib", {
    open: base + 5,
    high: base + 30,
    low: base + 3,
    close: base + 25,
    volume: 2000,
    time: new Date().toISOString(),
  });
  ok(
    "突破 K 產生 buy 訊號",
    signals.some((s) => s.direction === "buy"),
  );
  if (signals.length) console.log(`  突破訊號: ${JSON.stringify(signals[0]).slice(0, 100)}`);
}

// ──────────────────────────────────────────────────────────────
// 【4】ib-config.example.json 解析 → 策略配置
// ──────────────────────────────────────────────────────────────
console.log("\n【4】ib-config.example.json 策略配置解析");
{
  const { readFileSync } = await import("node:fs");
  const cfgPath = path.join(ENGINE, "brokers", "ib-config.example.json");
  const cfg = JSON.parse(readFileSync(cfgPath, "utf-8"));

  ok("contracts 陣列存在", Array.isArray(cfg.contracts));
  ok("contracts 至少 3 個", cfg.contracts.length >= 3);
  ok("strategies 陣列存在", Array.isArray(cfg.strategies));
  ok("strategies 至少 3 個", cfg.strategies.length >= 3);

  const classNames = cfg.strategies.map((s) => s.class);
  ok("含 OpeningRangeBreakoutStrategy", classNames.includes("OpeningRangeBreakoutStrategy"));
  ok("含 OvernightGapFadeStrategy", classNames.includes("OvernightGapFadeStrategy"));

  for (const c of cfg.contracts) {
    ok(`合約 ${c.symbol} 有 expiry`, !!c.expiry);
  }
}

// ──────────────────────────────────────────────────────────────
// 【5】ContractSpecs 在 IbAdapter.buildContract 中一致性
// ──────────────────────────────────────────────────────────────
console.log("\n【5】ContractSpecs ↔ IbAdapter 一致性");
{
  const { getSpec } = await import(iu(`${ENGINE}/brokers/ContractSpecs.mjs`));
  const { buildContract } = await import(iu(`${ENGINE}/brokers/IbAdapter.mjs`));

  const pairs = [
    ["ES", "CME"],
    ["NQ", "CME"],
    ["GC", "COMEX"],
    ["CL", "NYMEX"],
  ];

  for (const [sym, expectedExch] of pairs) {
    const spec = getSpec(sym);
    const contract = buildContract(sym, "20250620");
    ok(`${sym} ContractSpecs 存在`, !!spec);
    ok(`${sym} buildContract exchange=${expectedExch}`, contract.exchange === expectedExch);
    ok(`${sym} 兩者 exchange 一致`, spec.exchange === contract.exchange);
  }
}

// ──────────────────────────────────────────────────────────────
// 結果
// ──────────────────────────────────────────────────────────────
console.log("\n═══════════════════════════════════════════════════════");
if (fail === 0) {
  console.log(`✅ 全部 ${pass} 項 IB 整合測試通過`);
} else {
  console.log(`❌ ${fail} 項失敗 / ${pass} 項通過`);
  process.exit(1);
}
console.log("═══════════════════════════════════════════════════════\n");
