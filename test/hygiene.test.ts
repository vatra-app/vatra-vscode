import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { activate } from "../src/extension";
import { mock } from "./mocks/vscode";

const packageRoot = join(__dirname, "..");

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

function sourceFiles(dir: string): string[] {
  return [...walk(dir)].filter((file) => file.endsWith(".ts"));
}

test("no_shell_in_source", () => {
  const banned =
    /shell\s*:|exec\s*\(|execSync|spawnSync\s*\(|child_process\.exec|eval\s*\(|new Function/;
  const offenders: string[] = [];
  for (const file of sourceFiles(join(packageRoot, "src"))) {
    const text = readFileSync(file, "utf8");
    if (banned.test(text)) {
      offenders.push(file);
    }
  }
  assert.deepEqual(offenders, []);
});

test("no_network_in_source", () => {
  const networkImport =
    /from\s+["'](?:node:)?(?:https?|net|dns|tls|undici)["']|require\(\s*["'](?:node:)?(?:https?|net|dns|tls|undici)["']\s*\)/;
  const fetchUse = /\bfetch\s*\(/;
  const offenders: string[] = [];
  for (const file of sourceFiles(join(packageRoot, "src"))) {
    const text = readFileSync(file, "utf8");
    if (networkImport.test(text) || fetchUse.test(text)) {
      offenders.push(file);
    }
  }
  assert.deepEqual(offenders, []);
});

test("manifest_flags", () => {
  const manifest = JSON.parse(
    readFileSync(join(packageRoot, "package.json"), "utf8"),
  ) as Record<string, unknown>;
  assert.equal(manifest.name, "vatra-vscode");
  assert.match(
    manifest.version as string,
    /^\d+\.\d+\.\d+$/,
    "version must be semver without a prerelease suffix",
  );
  assert.equal(manifest.publisher, "vatra-app");
  const engines = manifest.engines as Record<string, unknown>;
  assert.equal(engines.vscode, "^1.85.0");
  const capabilities = manifest.capabilities as Record<string, unknown>;
  const untrusted = capabilities.untrustedWorkspaces as Record<string, unknown>;
  assert.equal(untrusted.supported, false);
  assert.deepEqual(manifest.extensionKind, ["workspace"]);
  assert.equal(manifest.vatraCompatibleCli, ">=0.1.0-preview.9 <0.2.0");

  const configuration = (
    manifest.contributes as Record<string, unknown>
  ).configuration as Record<string, unknown>;
  const properties = configuration.properties as Record<
    string,
    Record<string, unknown>
  >;
  assert.equal(properties["vatra.cliPath"]?.scope, "machine");
  assert.equal(properties["vatra.commandTimeoutSeconds"]?.scope, "window");

  const devDependencies = manifest.devDependencies as Record<string, string>;
  const expected: Record<string, string> = {
    "@types/node": "24.19.2",
    "@types/vscode": "1.85.0",
    esbuild: "0.28.2",
    typescript: "5.9.3",
  };
  for (const [name, version] of Object.entries(expected)) {
    assert.equal(devDependencies[name], version, name);
    assert.match(version, /^\d+\.\d+\.\d+$/, `${name} must be exact`);
  }
  assert.equal(manifest.dependencies, undefined);
});

test("core_has_no_vscode_import", () => {
  const offenders: string[] = [];
  for (const file of sourceFiles(join(packageRoot, "src", "core"))) {
    const text = readFileSync(file, "utf8");
    if (/["']vscode["']/.test(text) || /import\(["']vscode["']\)/.test(text)) {
      offenders.push(file);
    }
  }
  assert.deepEqual(offenders, []);
});

test("manifest_matches_registration", () => {
  const manifest = JSON.parse(
    readFileSync(join(packageRoot, "package.json"), "utf8"),
  ) as {
    contributes?: {
      commands?: Array<{ command: string }>;
      menus?: Record<string, Array<{ command: string }>>;
    };
  };
  const contributed = new Set(
    (manifest.contributes?.commands ?? []).map((entry) => entry.command),
  );
  assert.ok(contributed.size > 0, "manifest contributes no commands");

  mock.reset();
  const context = { subscriptions: [] as { dispose(): void }[] };
  activate(context as never);
  const registered = new Set(mock.commands.keys());

  for (const id of contributed) {
    assert.ok(registered.has(id), `contributed command ${id} not registered`);
  }
  for (const id of registered) {
    assert.ok(contributed.has(id), `registered command ${id} not contributed`);
  }
  for (const [menu, items] of Object.entries(manifest.contributes?.menus ?? {})) {
    for (const item of items) {
      assert.ok(
        contributed.has(item.command),
        `menu ${menu} references unknown command ${item.command}`,
      );
    }
  }
});

test("no_unverified_urls", () => {
  const allowlistPath = join(packageRoot, "urls.allowlist");
  const allowed = new Set(
    readFileSync(allowlistPath, "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith("#")),
  );
  const urlPattern = /https?:\/\/[^\s"'`)\]>]+/g;
  const unknown: string[] = [];
  for (const file of ["package.json", "README.md"]) {
    const text = readFileSync(join(packageRoot, file), "utf8");
    for (const match of text.matchAll(urlPattern)) {
      const url = match[0].replace(/[.,;:]+$/, "");
      if (!allowed.has(url)) {
        unknown.push(`${file}: ${url}`);
      }
    }
  }
  assert.deepEqual(unknown, [], "unverified URLs found");
});

test("marketplace_icon_is_128_png", () => {
  const manifest = JSON.parse(
    readFileSync(join(packageRoot, "package.json"), "utf8"),
  ) as Record<string, unknown>;
  assert.equal(manifest.icon, "media/icon.png");
  const png = readFileSync(join(packageRoot, "media", "icon.png"));
  assert.equal(
    png.subarray(0, 8).toString("hex"),
    "89504e470d0a1a0a",
    "media/icon.png must be a PNG",
  );
  assert.equal(png.readUInt32BE(16), 128, "icon width must be 128");
  assert.equal(png.readUInt32BE(20), 128, "icon height must be 128");
});
