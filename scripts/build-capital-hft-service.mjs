#!/usr/bin/env node
// build-capital-hft-service.mjs — Compile CapitalHftService.cs via PowerShell
// Works around csc.exe path issues with Chinese characters on Windows
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const SRC = "D:\\群益及元大API\\CapitalHftService\\CapitalHftService.cs";
const OUT = "D:\\群益及元大API\\CapitalHftService\\out\\CapitalHftService.exe";
const DLL_DIR = "D:\\群益及元大API\\CapitalAPI_2.13.58\\CapitalAPI_2.13.58\\元件\\x64";
const REF = path.join(DLL_DIR, "Interop.SKCOMLib.dll");
const CSC = "C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe";

const RUNTIME_DLLS = ["SKCOM.dll", "Interop.SKCOMLib.dll", "SKTradeLib.dll", "SKProxyLIB.dll", "SKWebCALib.dll"];

const psScript = `
$csc = '${CSC.replace(/'/g, "''")}';
$out = '${OUT.replace(/'/g, "''")}';
$src = '${SRC.replace(/'/g, "''")}';
$ref = '${REF.replace(/'/g, "''")}';
$args2 = @(
  '-nologo', '-platform:x64', '-target:exe',
  "-out:$out", "-reference:$ref",
  '-reference:System.dll', '-reference:System.Windows.Forms.dll',
  '-reference:System.Security.dll', '-reference:System.Web.Extensions.dll',
  $src
);
& $csc @args2;
exit $LASTEXITCODE;
`;

console.log("[hft-build] Compiling CapitalHftService.cs...");
const result = spawnSync("powershell.exe", ["-NoProfile", "-Command", psScript], {
  stdio: "inherit",
  encoding: "utf8",
});

if (result.status !== 0) {
  console.error("[hft-build] Compilation failed, exit=" + result.status);
  process.exit(result.status ?? 1);
}

// Copy runtime DLLs
console.log("[hft-build] Copying runtime DLLs...");
const outDir = path.dirname(OUT);
for (const dll of RUNTIME_DLLS) {
  const src = path.join(DLL_DIR, dll);
  const dst = path.join(outDir, dll);
  if (!existsSync(src)) { console.log(`[hft-build] Skipping missing DLL: ${dll}`); continue; }
  const cp = spawnSync("powershell.exe", ["-NoProfile", "-Command",
    `Copy-Item -Force '${src.replace(/'/g, "''")}' '${dst.replace(/'/g, "''")}'`
  ], { stdio: "inherit" });
  if (cp.status === 0) console.log(`[hft-build] Copied ${dll}`);
  else console.warn(`[hft-build] Warning: failed to copy ${dll}`);
}

console.log("[hft-build] Done: " + OUT);
