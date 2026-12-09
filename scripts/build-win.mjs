#!/usr/bin/env node
// Builds the Windows installer and, if a signing certificate is available,
// signs it automatically. Loads the certificate from the local per-user folder
// so it works even from a shell that never picked up the CSC_* variables.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import os from "node:os";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const isWindows = process.platform === "win32";

const env = { ...process.env };
const signDir = join(os.homedir(), ".eraeva-signing");
const pfx = join(signDir, "eraeva-codesign.pfx");
const passwordFile = join(signDir, "eraeva-codesign.password");

if (!env.CSC_LINK && existsSync(pfx) && existsSync(passwordFile)) {
  env.CSC_LINK = pfx;
  env.CSC_KEY_PASSWORD = readFileSync(passwordFile, "utf8").trim();
  console.log(`Code signing enabled: ${pfx}`);
} else if (env.CSC_LINK) {
  console.log("Code signing enabled via CSC_LINK environment variable");
} else {
  console.warn("Code signing certificate not found - building UNSIGNED.");
  console.warn("Run scripts/setup-codesign.ps1 from an elevated shell to enable signing.");
}

function run(label, cmd, args) {
  console.log(`\n==> ${label}`);
  const res = spawnSync(cmd, args, { cwd: root, env, stdio: "inherit", shell: isWindows });
  if (res.error) {
    console.error(`Failed to start "${cmd}": ${res.error.message}`);
    process.exit(1);
  }
  if (res.status !== 0) process.exit(res.status ?? 1);
}

run("Cleaning build output", "node", ["scripts/clean-electron.mjs"]);
run("Type-checking", "npx", ["tsc", "-b"]);
run("Building renderer", "npx", ["vite", "build"]);
run("Packaging Windows installer", "npx", ["electron-builder", "--win", "--config", "electron-builder.json"]);

console.log("\nDone. Installers are in: " + join(root, "release"));
