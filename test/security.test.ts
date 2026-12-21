import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { createRuntime } from "../src/ui/runtime";
import type { SpawnFn } from "../src/core/session";
import {
  FakeScheduler,
  fakeSpawn,
  flush,
  tempDir,
  vscodeMock,
} from "./helpers";
import { mock, mockContext, Uri } from "./mocks/vscode";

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

test("all_commands_check_workspace_trust", async () => {
  mock.reset();
  mock.isTrusted = false;
  const projectDir = tempDir("vatra-proj-");
  const { spawn, calls } = fakeSpawn(undefined, null);
  mock.workspaceFolders = [
    { uri: Uri.file(projectDir), name: "proj", index: 0 },
  ];
  mock.settings["vatra.cliPath"] = join(tempDir(), "missing-vatra");
  const context = mockContext(join(__dirname, ".."));
  createRuntime(vscodeMock, context as never, {
    spawn: spawn as SpawnFn,
    scheduler: new FakeScheduler(),
  });
  await flush(6);

  const ids = [...mock.commands.keys()].sort();
  assert.ok(ids.length >= 15, `expected all commands, got ${ids.length}`);
  for (const id of ids) {
    const handler = mock.commands.get(id);
    assert.ok(handler, id);
    await handler();
  }
  await flush(6);

  const trustMessages = mock.messages.filter(
    (m) => m.text === "Vatra needs a trusted workspace.",
  );
  assert.equal(
    trustMessages.length,
    ids.length,
    `every command must show the trust message (got ${trustMessages.length}/${ids.length})`,
  );
  assert.equal(
    calls.length,
    0,
    "no NDJSON process may start in an untrusted workspace",
  );
});

test("cli_path_setting_is_machine_scoped", () => {
  const manifest = JSON.parse(
    readFileSync(join(packageRoot, "package.json"), "utf8"),
  ) as {
    contributes?: {
      configuration?: {
        properties?: Record<string, { scope?: string }>;
      };
    };
  };
  const properties =
    manifest.contributes?.configuration?.properties ?? {};
  assert.equal(properties["vatra.cliPath"]?.scope, "machine");
});

test("no_telemetry", () => {
  const banned = /telemetry|analytics|appInsights/i;
  const offenders: string[] = [];
  for (const file of walk(join(packageRoot, "src"))) {
    if (!file.endsWith(".ts")) {
      continue;
    }
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(new RegExp(banned, "gi"))) {
      offenders.push(`${file}: ${match[0]}`);
    }
  }
  assert.deepEqual(offenders, []);

  const readme = readFileSync(join(packageRoot, "README.md"), "utf8");
  assert.match(
    readme,
    /collects no (telemetry|data)|no telemetry/i,
    "README must state the extension collects no data",
  );
});

test("openExternal_only_constant_urls", () => {
  const offenders: string[] = [];
  const callPattern = /openExternal\s*\(\s*([^,)]+)/g;
  for (const file of walk(join(packageRoot, "src"))) {
    if (!file.endsWith(".ts")) {
      continue;
    }
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(callPattern)) {
      const arg = match[1]?.trim() ?? "";
      if (!/^["'`]/.test(arg)) {
        offenders.push(`${file}: openExternal(${arg})`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});
