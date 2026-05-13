#!/usr/bin/env node
// openclaw-capital-hft-stock-list.mjs — 顯示 CapitalHftService 商品清單
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const STATE_DIR = "D:\\群益及元大API\\BrokerDesk\\state";
const STOCK_LIST_FILE = path.join(STATE_DIR, "hft_stock_list.json");

const args = process.argv.slice(2);
const jsonMode = args.includes("--json");
const marketFilter = (() => {
  const idx = args.indexOf("--market");
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : null;
})();
const filterArg = (() => {
  const idx = args.indexOf("--filter");
  return idx >= 0 && args[idx + 1] ? args[idx + 1].toLowerCase() : null;
})();

if (!existsSync(STOCK_LIST_FILE)) {
  const msg = {
    error: "hft_stock_list.json not found",
    hint: "Start the service first: pnpm brokerdesk:hft:start",
    path: STOCK_LIST_FILE,
  };
  if (jsonMode) { console.log(JSON.stringify(msg, null, 2)); }
  else { console.error("[stock-list] " + msg.error + " — " + msg.hint); }
  process.exit(1);
}

let data;
try {
  data = JSON.parse(readFileSync(STOCK_LIST_FILE, "utf-8"));
} catch (e) {
  console.error("[stock-list] Failed to parse: " + e.message);
  process.exit(1);
}

if (jsonMode) {
  // Apply filters if requested
  if (marketFilter || filterArg) {
    const filtered = {};
    for (const [mkt, entries] of Object.entries(data.markets || {})) {
      if (marketFilter && mkt !== marketFilter) continue;
      const list = filterArg
        ? entries.filter(e =>
            (e.quoteCode || "").toLowerCase().includes(filterArg) ||
            (e.name || "").toLowerCase().includes(filterArg) ||
            (e.type || "").toLowerCase().includes(filterArg))
        : entries;
      if (list.length > 0) filtered[mkt] = list;
    }
    console.log(JSON.stringify({ ...data, markets: filtered }, null, 2));
  } else {
    console.log(JSON.stringify(data, null, 2));
  }
  process.exit(0);
}

// Human-readable output
console.log("=== CapitalHftService 商品清單 ===");
console.log("  產生時間: " + (data.generatedAt || "unknown"));
console.log("  商品總數: " + (data.count || 0));
console.log("");

const MARKET_NAMES = { "0": "上市 (TWSE)", "1": "上櫃 (OTC)", "2": "期貨/海外期貨" };

for (const [mkt, entries] of Object.entries(data.markets || {})) {
  if (marketFilter && mkt !== marketFilter) continue;
  const list = filterArg
    ? entries.filter(e =>
        (e.quoteCode || "").toLowerCase().includes(filterArg) ||
        (e.name || "").toLowerCase().includes(filterArg) ||
        (e.type || "").toLowerCase().includes(filterArg))
    : entries;
  if (list.length === 0) continue;

  console.log(`  市場 ${mkt} ${MARKET_NAMES[mkt] || ""} (${list.length} 檔):`);
  for (const e of list) {
    console.log(`    ${(e.quoteCode || "").padEnd(16)} ${(e.name || "").padEnd(20)} 到期:${e.expiry || "N/A"} 下單:${e.orderCode || "same"} 類型:${e.type || ""}`);
  }
  console.log("");
}

console.log("用法:");
console.log("  pnpm brokerdesk:hft:stock-list --market 2         # 只顯示期貨/海外期貨");
console.log("  pnpm brokerdesk:hft:stock-list --filter OSF        # 過濾含 OSF 的商品");
console.log("  pnpm brokerdesk:hft:stock-list --json              # JSON 格式輸出");
