#!/usr/bin/env node
// check-capital-hft-service.mjs — 驗證 CapitalHftService 建置與運行狀態
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const SERVICE_EXE = "D:\\群益及元大API\\CapitalHftService\\out\\CapitalHftService.exe";
const STATE_DIR = "D:\\群益及元大API\\BrokerDesk\\state";
const STATUS_FILE = path.join(STATE_DIR, "hft_service_status.json");
const BUILD_BAT = "D:\\群益及元大API\\CapitalHftService\\build.bat";
const SOURCE_CS = "D:\\群益及元大API\\CapitalHftService\\CapitalHftService.cs";

function readJson(p) {
  if (!existsSync(p)) return null;
  try { return JSON.parse(readFileSync(p, "utf-8")); } catch { return null; }
}

function fileAge(p) {
  if (!existsSync(p)) return null;
  const ms = Date.now() - statSync(p).mtimeMs;
  return Math.round(ms / 1000);
}

const checks = [];
let allPass = true;

function check(name, pass, detail) {
  checks.push({ name, pass, detail });
  if (!pass) allPass = false;
}

check("source_exists", existsSync(SOURCE_CS), SOURCE_CS);
check("build_bat_exists", existsSync(BUILD_BAT), BUILD_BAT);
check("exe_exists", existsSync(SERVICE_EXE), SERVICE_EXE);

if (existsSync(SERVICE_EXE)) {
  const size = statSync(SERVICE_EXE).size;
  check("exe_size_ok", size > 10000, `${size} bytes`);
}

const requiredDlls = ["SKCOM.dll", "Interop.SKCOMLib.dll", "SKTradeLib.dll"];
const outDir = path.dirname(SERVICE_EXE);
for (const dll of requiredDlls) {
  const p = path.join(outDir, dll);
  check(`dll_${dll}`, existsSync(p), p);
}

check("state_dir_exists", existsSync(STATE_DIR), STATE_DIR);

const status = readJson(STATUS_FILE);
if (status) {
  check("status_file_readable", true, STATUS_FILE);
  const age = fileAge(STATUS_FILE);
  check("status_file_fresh", age !== null && age < 300, `${age}s old`);
  check("service_running", status.status === "running" || status.status === "ready", `status=${status.status}`);
  check("quote_connected", !!status.quoteMonitorConnected, `quoteMonitorConnected=${status.quoteMonitorConnected}`);
} else {
  check("status_file_readable", false, "hft_service_status.json 不存在或無法讀取");
}

const result = {
  schema: "openclaw.capital.hft-service-check.v1",
  generatedAt: new Date().toISOString(),
  allPass,
  checks,
};

console.log(JSON.stringify(result, null, 2));
process.exit(allPass ? 0 : 1);
