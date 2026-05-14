#!/usr/bin/env node
import { writeFileSync, unlinkSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BaseStrategy } from "./strategy-engine/BaseStrategy.mjs";
import { DashboardServer } from "./strategy-engine/dashboard/DashboardServer.mjs";
import { StrategyEngine } from "./strategy-engine/StrategyEngine.mjs";
// test-hot-reload-dashboard.mjs — 熱重載 + Dashboard 整合測試
import { ConfigWatcher } from "./strategy-engine/utils/ConfigWatcher.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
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

console.log("═══════════════════════════════════════════════════════");
console.log("  熱重載 + Dashboard 整合測試");
console.log("═══════════════════════════════════════════════════════\n");

// ══════════════════════════════════════════════════════════════════
// 1. BaseStrategy.updateParams()
// ══════════════════════════════════════════════════════════════════
console.log("【1】BaseStrategy.updateParams()\n");
{
  class TestStrat extends BaseStrategy {
    constructor(cfg) {
      super(cfg);
      this.fast = cfg.params?.fast ?? 5;
      this.slow = cfg.params?.slow ?? 20;
    }
  }

  const s = new TestStrat({
    name: "T",
    instrument: "TX",
    broker: "cap",
    params: { fast: 5, slow: 20 },
  });
  assert(s.params.fast === 5, "初始 fast=5");
  assert(s.params.slow === 20, "初始 slow=20");

  const changes = s.updateParams({ fast: 10, slow: 30 });
  assert(s.params.fast === 10, `更新後 fast=10 (${s.params.fast})`);
  assert(s.params.slow === 30, `更新後 slow=30 (${s.params.slow})`);
  assert(changes.length === 2, `changes 有 2 筆 (${changes.length})`);
  assert(
    changes[0].key === "fast" && changes[0].old === 5 && changes[0].new === 10,
    "changes[0] 正確",
  );

  // 無變化不應記錄
  const noChanges = s.updateParams({ fast: 10 });
  assert(noChanges.length === 0, "相同值 updateParams 回傳 0 changes");

  // maxQty 同步
  s.updateParams({}, { maxQty: 3 });
  assert(s.maxQty === 3, `maxQty 同步: ${s.maxQty}`);
}

// ══════════════════════════════════════════════════════════════════
// 2. ConfigWatcher diff 邏輯
// ══════════════════════════════════════════════════════════════════
console.log("\n【2】ConfigWatcher diff 邏輯\n");
{
  // 建立暫存設定檔
  const cfgPath = path.join(__dirname, "_test_config_tmp.json");
  const initCfg = {
    strategies: [
      {
        name: "A",
        class: "MaCrossStrategy",
        instrument: "TX00",
        broker: "capital",
        params: { fast: 5, slow: 20 },
      },
      {
        name: "B",
        class: "RsiStrategy",
        instrument: "TX00",
        broker: "capital",
        params: { period: 14 },
      },
    ],
  };
  writeFileSync(cfgPath, JSON.stringify(initCfg));

  const fakeEngine = {
    strategies: [],
    addStrategy(s) {
      this.strategies.push(s);
    },
    hotReload: async (cfg, diff) => diff,
  };

  const watcher = new ConfigWatcher(cfgPath, fakeEngine, { debounceMs: 50 });
  watcher.start();

  // 驗證 _diff()
  const newCfg = {
    strategies: [
      {
        name: "A",
        class: "MaCrossStrategy",
        instrument: "TX00",
        broker: "capital",
        params: { fast: 10, slow: 20 },
      }, // 修改
      // B 被移除
      {
        name: "C",
        class: "RsiStrategy",
        instrument: "TX00",
        broker: "capital",
        params: { period: 7 },
      }, // 新增
    ],
  };

  const diff = watcher._diff(initCfg, newCfg);
  assert(diff.hasChanges, "hasChanges=true");
  assert(diff.added.length === 1, `added 1 (${diff.added.length})`);
  assert(diff.removed.length === 1, "removed 1 (${diff.removed.length})");
  assert(diff.updated.length === 1, "updated 1 (${diff.updated.length})");
  assert(diff.added[0].name === "C", "新增策略是 C");
  assert(diff.removed[0] === "B", "移除策略是 B");
  assert(diff.updated[0].new.params.fast === 10, "更新 A fast=10");

  // 無變化
  const noDiff = watcher._diff(initCfg, initCfg);
  assert(!noDiff.hasChanges, "相同設定 hasChanges=false");

  // 全域設定 diff
  const globalDiff = watcher._diff(
    { ...initCfg, capital: 1_000_000 },
    { ...initCfg, capital: 2_000_000 },
  );
  assert(globalDiff.globalChanged.capital != null, "capital 全域變動偵測");

  watcher.stop();
  if (existsSync(cfgPath)) unlinkSync(cfgPath);
}

// ══════════════════════════════════════════════════════════════════
// 3. StrategyEngine.hotReload()
// ══════════════════════════════════════════════════════════════════
console.log("\n【3】StrategyEngine.hotReload()\n");
{
  class SimpleStrat extends BaseStrategy {
    onBar(bar) {}
  }

  const engine = new StrategyEngine({ dryRun: true, pollMs: 99999 });
  const s1 = new SimpleStrat({ name: "S1", instrument: "TX", broker: "cap", params: { fast: 5 } });
  const s2 = new SimpleStrat({ name: "S2", instrument: "TX", broker: "cap", params: { fast: 8 } });
  engine.strategies.push(s1, s2);

  const diff = {
    added: [
      {
        name: "S3",
        class: "MaCrossStrategy",
        instrument: "TX00",
        broker: "capital",
        params: { fast: 5, slow: 20 },
      },
    ],
    removed: ["S2"],
    updated: [
      { old: { name: "S1", params: { fast: 5 } }, new: { name: "S1", params: { fast: 12 } } },
    ],
    globalChanged: {},
    ts: new Date().toISOString(),
  };

  await engine.hotReload({ strategies: [] }, diff);

  assert(engine.strategies.find((s) => s.name === "S2") === undefined, "S2 已被移除");
  assert(s1.params.fast === 12, `S1 params.fast 更新為 12 (${s1.params.fast})`);

  // S3 新增（需動態 import，可能失敗 → 驗證不崩潰）
  assert(Array.isArray(engine.strategies), "engine.strategies 仍是 array");
  console.log(`  策略數: ${engine.strategies.length}（S3 import 視環境而定）`);
}

// ══════════════════════════════════════════════════════════════════
// 4. DashboardServer 新 API
// ══════════════════════════════════════════════════════════════════
console.log("\n【4】DashboardServer pushCapital / pushFill / pushHotReload\n");
{
  const fakeEngine = {
    strategies: [],
    riskController: null,
    fillTracker: null,
    _running: false,
  };
  const srv = new DashboardServer({ port: 0, engine: fakeEngine, broadcastMs: 99999 });

  // pushCapital
  srv.pushCapital({
    capital: 1_000_000,
    dailyPnl: 5000,
    drawdownPct: -2.5,
    killed: false,
    blockedCount: 3,
  });
  assert(srv._capital.capital === 1_000_000, `_capital.capital = 1000000`);
  assert(srv._capital.blockedCount === 3, `blockedCount = 3`);

  // pushFill
  const fill = {
    strategy: "T",
    instrument: "TX00",
    direction: "buy",
    qty: 1,
    fillPrice: 18000,
    pnl: 500,
  };
  srv.pushFill(fill);
  assert(srv._fillLog.length === 1, `fillLog 有 1 筆`);
  assert(srv._fillLog[0].pnl === 500, `fill pnl = 500`);

  // pushHotReload（不應拋出錯誤）
  const diff = { added: [{ name: "X" }], removed: [], updated: [], ts: new Date().toISOString() };
  srv.pushHotReload(diff);
  assert(true, "pushHotReload 執行不崩潰");

  // pushPnl 累積歷史
  for (let i = 0; i < 5; i++) srv.pushPnl(i * 100, i * 500);
  assert(srv._pnlHistory.length === 5, `pnlHistory 有 5 個點`);
  assert(srv._pnlHistory[4].value === 2000, `最後一點 value=2000`);

  // _getStrategiesList 空列表
  assert(Array.isArray(srv._getStrategiesList()), "_getStrategiesList 回傳 array");
}

// ══════════════════════════════════════════════════════════════════
// 5. ConfigWatcher forceReload 流程
// ══════════════════════════════════════════════════════════════════
console.log("\n【5】ConfigWatcher forceReload 流程\n");
{
  const cfgPath = path.join(__dirname, "_test_force_reload.json");
  const initCfg = {
    strategies: [
      {
        name: "F1",
        class: "MaCrossStrategy",
        instrument: "TX00",
        broker: "cap",
        params: { fast: 5, slow: 20 },
      },
    ],
  };
  writeFileSync(cfgPath, JSON.stringify(initCfg));

  let reloadCalled = false;
  let reloadDiff = null;

  const fakeEngine = {
    strategies: [
      {
        name: "F1",
        _enabled: true,
        params: { fast: 5, slow: 20 },
        updateParams(p) {
          Object.assign(this.params, p);
          return [];
        },
        disable() {},
      },
    ],
    addStrategy(s) {
      this.strategies.push(s);
    },
    hotReload: async (cfg, diff) => {
      reloadCalled = true;
      reloadDiff = diff;
      return diff;
    },
    _dashboard: null,
    logger: null,
  };

  const watcher = new ConfigWatcher(cfgPath, fakeEngine, { debounceMs: 0, onReload: () => {} });
  watcher.start();

  // 修改設定並 forceReload
  const newCfg = {
    strategies: [
      {
        name: "F1",
        class: "MaCrossStrategy",
        instrument: "TX00",
        broker: "cap",
        params: { fast: 10, slow: 20 },
      },
    ],
  };
  writeFileSync(cfgPath, JSON.stringify(newCfg));
  const diff = await watcher.forceReload();

  assert(diff !== null, "forceReload 回傳 diff (非 null)");
  assert(diff?.hasChanges === true, "diff.hasChanges = true");
  assert(reloadCalled, "engine.hotReload 被呼叫");
  assert(reloadDiff?.updated?.length === 1, `updated 1 筆 (${reloadDiff?.updated?.length})`);
  assert(watcher.status().reloadCount === 1, `reloadCount = 1`);

  watcher.stop();
  if (existsSync(cfgPath)) unlinkSync(cfgPath);
}

// ══════════════════════════════════════════════════════════════════
console.log(`\n${"═".repeat(55)}`);
if (failures === 0) {
  console.log("✅ 所有熱重載 + Dashboard 測試通過");
} else {
  console.error(`❌ ${failures} 個測試失敗`);
  process.exit(1);
}
console.log("═".repeat(55) + "\n");
