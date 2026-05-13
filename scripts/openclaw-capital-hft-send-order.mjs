#!/usr/bin/env node
// openclaw-capital-hft-send-order.mjs — 透過 HFT Service 送出期貨委託單
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const STATE_DIR = "D:\\群益及元大API\\BrokerDesk\\state";
const COMMAND_FILE = path.join(STATE_DIR, "hft_command.json");
const STATUS_FILE = path.join(STATE_DIR, "hft_service_status.json");
const ORDER_RESULT_FILE = path.join(STATE_DIR, "hft_order_result.json");

const args = process.argv.slice(2);
const jsonMode = args.includes("--json");

function getArg(name) {
  const idx = args.indexOf(name);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : null;
}

function readJson(p) {
  if (!existsSync(p)) return null;
  try { return JSON.parse(readFileSync(p, "utf-8")); } catch { return null; }
}

function writeJson(p, obj) {
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(obj, null, 2), "utf-8");
}

const stockNo = getArg("--stock");
const buySell = getArg("--side");
const price = getArg("--price");
const qty = getArg("--qty") || "1";
const tradeType = getArg("--trade-type") || "IOC";
const dayTrade = args.includes("--day-trade") ? "Y" : "N";

if (!stockNo || !buySell) {
  console.error("用法: openclaw-capital-hft-send-order.mjs --stock TX00 --side buy [--price 20000] [--qty 1] [--trade-type IOC|ROD|FOK] [--day-trade]");
  console.error("  --side: buy 或 sell");
  console.error("  --price: 委託價格 (不指定則市價)");
  console.error("  --trade-type: ROD, IOC (預設), FOK");
  process.exit(1);
}

const status = readJson(STATUS_FILE);
if (!status || status.status !== "running") {
  const err = { error: "HFT Service 未運行", status: status?.status ?? "unknown" };
  if (jsonMode) console.log(JSON.stringify(err, null, 2));
  else console.error(`[錯誤] ${err.error} (status=${err.status})`);
  process.exit(1);
}

if (!status.orderInitialized) {
  const err = { error: "下單模組尚未初始化", orderInitialized: false };
  if (jsonMode) console.log(JSON.stringify(err, null, 2));
  else console.error("[錯誤] 下單模組尚未初始化");
  process.exit(1);
}

const sBuySell = buySell.toLowerCase() === "buy" ? 0 : 1;
const sTradeType = { ROD: 0, IOC: 1, FOK: 2 }[tradeType.toUpperCase()] ?? 1;
const requestId = `openclaw-order-${Date.now()}`;

const command = {
  command: "send_future_order",
  requestId,
  stockNo,
  buySell: sBuySell,
  tradeType: sTradeType,
  dayTrade,
  price: price || "",
  qty: parseInt(qty, 10),
  sentAt: new Date().toISOString(),
  sentBy: "openclaw-capital-hft-send-order.mjs",
};

writeJson(COMMAND_FILE, command);

const result = {
  schema: "openclaw.capital.hft-order-sent.v1",
  requestId,
  stockNo,
  side: buySell,
  price: price || "市價",
  qty: parseInt(qty, 10),
  tradeType: tradeType.toUpperCase(),
  dayTrade,
  commandWrittenAt: new Date().toISOString(),
  note: "委託已送出，請查看 hft_order_result.json 取得回報",
};

if (jsonMode) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`[送單] ${stockNo} ${buySell} ${qty}口 @ ${price || "市價"} (${tradeType})`);
  console.log(`[requestId] ${requestId}`);
  console.log("[提示] 等待回報中，可用 pnpm brokerdesk:hft:check 查看結果");
}
