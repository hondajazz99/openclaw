#!/usr/bin/env node
// openclaw-capital-hft-service.mjs — 啟動/管理 CapitalHftService 並寫入 OpenClaw 狀態
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { execSync, spawn } from "node:child_process";
import path from "node:path";

const SERVICE_EXE = "D:\\群益及元大API\\CapitalHftService\\out\\CapitalHftService.exe";
const STATE_DIR = "D:\\群益及元大API\\BrokerDesk\\state";
const STATUS_FILE = path.join(STATE_DIR, "hft_service_status.json");
const COMMAND_FILE = path.join(STATE_DIR, "hft_command.json");
const OPENCLAW_UI_DIR = path.resolve(".openclaw", "ui");
const OPENCLAW_TRADING_DIR = path.resolve(".openclaw", "trading");

const args = process.argv.slice(2);
const jsonMode = args.includes("--json");
const checkOnly = args.includes("--check");
const startMode = args.includes("--start");
const stopMode = args.includes("--stop");
const statusMode = args.includes("--status") || (!startMode && !stopMode && !checkOnly);

function log(msg) {
  if (!jsonMode) console.log(`[hft-service] ${msg}`);
}

function readJson(p) {
  if (!existsSync(p)) return null;
  try { return JSON.parse(readFileSync(p, "utf-8")); } catch { return null; }
}

function writeJson(p, obj) {
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(obj, null, 2), "utf-8");
}

function isServiceRunning() {
  const status = readJson(STATUS_FILE);
  if (!status || !status.pid) return false;
  try {
    // tasklist exits 0 even when no match — must inspect output for the process name
    const out = execSync(`tasklist /FI "PID eq ${status.pid}" /NH`, { encoding: "buffer" });
    const text = out.toString("utf8") + out.toString("latin1");
    return text.toLowerCase().includes("capitalh"); // CapitalHftService.exe
  } catch { return false; }
}

function getServiceStatus() {
  const status = readJson(STATUS_FILE);
  const running = isServiceRunning();
  return {
    schema: "openclaw.capital.hft-service-control.v1",
    generatedAt: new Date().toISOString(),
    serviceExe: SERVICE_EXE,
    serviceExeExists: existsSync(SERVICE_EXE),
    statusFileExists: existsSync(STATUS_FILE),
    commandFileExists: existsSync(COMMAND_FILE),
    running,
    pid: status?.pid ?? null,
    status: running ? (status?.status ?? "unknown") : "stopped",
    loginStatus: status?.loginStatus ?? "unknown",
    quoteMonitorConnected: status?.quoteMonitorConnected ?? false,
    orderInitialized: status?.orderInitialized ?? false,
    subscribedStocks: status?.subscribedStocks ?? [],
    subscribedOsStocks: status?.subscribedOsStocks ?? [],
    quoteStats: status?.quoteStats ?? null,
    osQuoteStats: status?.osQuoteStats ?? null,
    osQuoteConnected: status?.osQuoteConnected ?? false,
    orderStats: status?.orderStats ?? null,
    riskControls: status?.riskControls ?? null,
    uptime: status?.uptime ?? null,
    lastUpdatedAt: status?.generatedAt ?? null,
  };
}

function sendCommand(command) {
  writeJson(COMMAND_FILE, {
    ...command,
    sentAt: new Date().toISOString(),
    sentBy: "openclaw-capital-hft-service.mjs",
  });
  log(`命令已寫入: ${command.command}`);
}

if (checkOnly) {
  const status = getServiceStatus();
  if (jsonMode) {
    console.log(JSON.stringify(status, null, 2));
  } else {
    console.log(`服務狀態: ${status.status}`);
    console.log(`PID: ${status.pid ?? "N/A"}`);
    console.log(`報價連線: ${status.quoteMonitorConnected}`);
    console.log(`下單初始化: ${status.orderInitialized}`);
    console.log(`訂閱商品: ${(status.subscribedStocks || []).join(", ") || "無"}`);
  }
  process.exit(0);
}

if (stopMode) {
  sendCommand({ command: "shutdown", requestId: `openclaw-shutdown-${Date.now()}` });
  log("已送出 shutdown 命令");
  const result = { action: "shutdown", sentAt: new Date().toISOString() };
  if (jsonMode) console.log(JSON.stringify(result, null, 2));
  process.exit(0);
}

if (startMode) {
  if (!existsSync(SERVICE_EXE)) {
    console.error(`[錯誤] 找不到 ${SERVICE_EXE}，請先執行 build.bat`);
    process.exit(1);
  }

  if (isServiceRunning()) {
    log("服務已在運行中");
    const status = getServiceStatus();
    if (jsonMode) console.log(JSON.stringify(status, null, 2));
    process.exit(0);
  }

  // Clear stale command file so old shutdown commands don't kill the new service
  try {
    writeFileSync(COMMAND_FILE, JSON.stringify({ command: "noop", clearedAt: new Date().toISOString() }), "utf-8");
    log("舊命令檔已重置");
  } catch { /* best effort */ }

  const extraArgs = [];
  const stocksIdx = args.indexOf("--stocks");
  if (stocksIdx >= 0 && args[stocksIdx + 1]) extraArgs.push("--stocks", args[stocksIdx + 1]);
  const stockStocksIdx = args.indexOf("--stock-stocks");
  if (stockStocksIdx >= 0 && args[stockStocksIdx + 1]) extraArgs.push("--stock-stocks", args[stockStocksIdx + 1]);
  const osStocksIdx = args.indexOf("--os-stocks");
  if (osStocksIdx >= 0 && args[osStocksIdx + 1]) extraArgs.push("--os-stocks", args[osStocksIdx + 1]);
  const marketIdx = args.indexOf("--market");
  if (marketIdx >= 0 && args[marketIdx + 1]) extraArgs.push("--market", args[marketIdx + 1]);
  const stockMarketIdx = args.indexOf("--stock-market");
  if (stockMarketIdx >= 0 && args[stockMarketIdx + 1]) extraArgs.push("--stock-market", args[stockMarketIdx + 1]);
  if (args.includes("--enable-orders")) extraArgs.push("--enable-orders");
  if (args.includes("--paper-only")) extraArgs.push("--paper-only");
  if (args.includes("--no-stock-list")) extraArgs.push("--no-stock-list");

  log(`啟動 CapitalHftService: ${SERVICE_EXE} ${extraArgs.join(" ")}`);

  const child = spawn(SERVICE_EXE, extraArgs, {
    detached: true,
    stdio: "ignore",
    cwd: path.dirname(SERVICE_EXE),
  });
  child.unref();

  log(`已啟動 PID=${child.pid}`);

  // 等待 status 檔案出現
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let waited = 0;
  while (waited < 20000) {
    if (existsSync(STATUS_FILE)) {
      const s = readJson(STATUS_FILE);
      if (s && s.pid === child.pid) break;
    }
    await sleep(1000);
    waited += 1000;
  }

  const status = getServiceStatus();
  if (jsonMode) console.log(JSON.stringify(status, null, 2));
  process.exit(0);
}

// 預設：顯示狀態
if (statusMode) {
  const status = getServiceStatus();
  writeJson(path.join(OPENCLAW_UI_DIR, "capital-hft-service-state.json"), status);

  if (jsonMode) {
    console.log(JSON.stringify(status, null, 2));
  } else {
    console.log("=== CapitalHftService 狀態 ===");
    console.log(`  狀態: ${status.status}`);
    console.log(`  PID: ${status.pid ?? "N/A"}`);
    console.log(`  登入: ${status.loginStatus}`);
    console.log(`  報價連線: ${status.quoteMonitorConnected}`);
    console.log(`  下單: ${status.orderInitialized}`);
    console.log(`  國內商品: ${(status.subscribedStocks || []).join(", ") || "無"}`);
    console.log(`  海外商品: ${(status.subscribedOsStocks || []).join(", ") || "無"}`);
    if (status.quoteStats) {
      console.log(`  國內報價: quotes=${status.quoteStats.quoteCount} ticks=${status.quoteStats.tickCount} best5=${status.quoteStats.best5Count}`);
    }
    if (status.osQuoteStats && (status.subscribedOsStocks || []).length > 0) {
      console.log(`  海外報價: quotes=${status.osQuoteStats.quoteCount} ticks=${status.osQuoteStats.tickCount}`);
    }
    if (status.orderStats) {
      console.log(`  下單統計: sent=${status.orderStats.sent} filled=${status.orderStats.filled} rejected=${status.orderStats.rejected}`);
    }
  }
}
