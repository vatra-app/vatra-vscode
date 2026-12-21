#!/usr/bin/env node
/**
 * Creates the repository-root dist-vsix/ directory (recursive) and runs
 * @vscode/vsce `package` through node with an argv array — no shell.
 *
 * Usage: node scripts/package-vsix.mjs   (cwd may be anywhere)
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = join(packageDir, "..", "..");
const outDir = join(repoRoot, "dist-vsix");
mkdirSync(outDir, { recursive: true });

const manifest = JSON.parse(
  readFileSync(join(packageDir, "package.json"), "utf8"),
);
const vsixPath = join(outDir, `vatra-vscode-${manifest.version}.vsix`);
const vscePath = join(packageDir, "node_modules", "@vscode", "vsce", "vsce");

const result = spawnSync(
  process.execPath,
  [
    vscePath,
    "package",
    "--no-dependencies",
    "--out",
    vsixPath,
    "--allow-missing-repository",
  ],
  { cwd: packageDir, stdio: "inherit" },
);
process.exit(result.status ?? 1);
