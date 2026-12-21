import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { tempDir } from "./helpers";

const packageRoot = join(__dirname, "..");
const repoRoot = join(packageRoot, "..", "..");
const distVsixDir = join(repoRoot, "dist-vsix");

const vsceInstalled = existsSync(
  join(packageRoot, "node_modules", "@vscode", "vsce"),
);
const SKIP = vsceInstalled
  ? false
  : "@vscode/vsce is not installed (offline npm cache miss); " +
    "run `npm install` inside packages/vatra-vscode with network access";

const manifest = JSON.parse(
  readFileSync(join(packageRoot, "package.json"), "utf8"),
) as { version: string };
const vsixPath = join(
  distVsixDir,
  `vatra-vscode-${manifest.version}.vsix`,
);

let packaged: Promise<void> | null = null;
function packageOnce(): Promise<void> {
  packaged ??= (async () => {
    execFileSync("npm", ["run", "package"], {
      cwd: packageRoot,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 300_000,
    });
  })();
  return packaged;
}

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      yield* walk(path);
    } else {
      yield path;
    }
  }
}

/** Paths permitted inside the .vsix archive. */
function allowedVsixPath(path: string): boolean {
  if (path === "extension.vsixmanifest" || path === "[Content_Types].xml") {
    return true;
  }
  if (!path.startsWith("extension/")) {
    return false;
  }
  const rest = path.slice("extension/".length);
  // vsce normalizes these names inside the archive.
  if (
    [
      "package.json",
      "readme.md",
      "changelog.md",
      "LICENSE.txt",
      "[Content_Types].xml",
    ].includes(rest)
  ) {
    return true;
  }
  return (
    rest === "dist/extension.js" ||
    rest.startsWith("media/") ||
    rest.startsWith("snippets/") ||
    rest.startsWith("schemas/")
  );
}

function forbiddenVsixPath(path: string): boolean {
  return (
    path.includes("src/") ||
    path.includes("test/") ||
    path.includes("node_modules/") ||
    path.includes(".test-out/") ||
    path.endsWith(".map") ||
    path.includes(".vscode/") ||
    path.split("/").some((part) => part === ".env" || part.startsWith(".env."))
  );
}

function vsixEntries(): string[] {
  const out = execFileSync("unzip", ["-Z1", vsixPath], {
    encoding: "utf8",
  });
  return out.split("\n").filter((line) => line.length > 0);
}

function extractVsix(): string {
  const dir = tempDir("vatra-vsix-");
  execFileSync("unzip", ["-q", vsixPath, "-d", dir]);
  return dir;
}

test("vsix_contents", { skip: SKIP }, async () => {
  await packageOnce();
  assert.ok(existsSync(vsixPath), `missing ${vsixPath}`);
  const entries = vsixEntries();
  assert.ok(entries.length > 0, "vsix archive is empty");
  const disallowed = entries.filter((path) => !allowedVsixPath(path));
  assert.deepEqual(disallowed, [], "vsix contains disallowed paths");
  const forbidden = entries.filter(forbiddenVsixPath);
  assert.deepEqual(forbidden, [], "vsix contains forbidden paths");
});

test("vsix_size_budget", { skip: SKIP }, async () => {
  await packageOnce();
  const archiveBytes = statSync(vsixPath).size;
  const bundleBytes = statSync(
    join(packageRoot, "dist", "extension.js"),
  ).size;
  console.log(`vsix_size_budget: archive=${archiveBytes} bytes, ` +
    `dist/extension.js=${bundleBytes} bytes`);
  assert.ok(
    archiveBytes < 1024 * 1024,
    `vsix archive ${archiveBytes} bytes exceeds 1 MiB`,
  );
  assert.ok(
    bundleBytes < 400 * 1024,
    `dist/extension.js ${bundleBytes} bytes exceeds 400 KiB`,
  );
});

test("package_creates_output_dir", { skip: SKIP }, () => {
  const tmp = tempDir("vatra-pkg-copy-");
  const copyPkg = join(tmp, "repo", "packages", "vatra-vscode");
  mkdirSync(copyPkg, { recursive: true });
  for (const entry of [
    "package.json",
    "README.md",
    "CHANGELOG.md",
    "LICENSE",
    ".vscodeignore",
    ".npmrc",
    "dist",
    "media",
    "snippets",
    "schemas",
    "scripts",
  ]) {
    cpSync(join(packageRoot, entry), join(copyPkg, entry), {
      recursive: true,
    });
  }
  symlinkSync(
    join(packageRoot, "node_modules"),
    join(copyPkg, "node_modules"),
    "dir",
  );
  const outDir = join(tmp, "repo", "dist-vsix");
  rmSync(outDir, { recursive: true, force: true });
  execFileSync(
    process.execPath,
    [join(copyPkg, "scripts", "package-vsix.mjs")],
    { cwd: copyPkg, stdio: "pipe" },
  );
  const expected = join(outDir, `vatra-vscode-${manifest.version}.vsix`);
  assert.ok(existsSync(expected), `missing ${expected}`);
});

test("vsix_has_no_secrets", { skip: SKIP }, async () => {
  await packageOnce();
  const extracted = extractVsix();
  const secretPattern =
    /(ghp_|github_pat_|npm_[A-Za-z0-9]{20,}|BEGIN (RSA|OPENSSH) PRIVATE KEY)/;
  const offenders: string[] = [];
  for (const file of walk(extracted)) {
    const text = readFileSync(file, "utf8");
    if (secretPattern.test(text)) {
      offenders.push(file);
    }
  }
  assert.deepEqual(offenders, []);
});
