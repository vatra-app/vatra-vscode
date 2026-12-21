import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { createRuntime } from "../src/ui/runtime";
import {
  EnvironmentView,
  firstBacktickCommand,
  type DoctorResult,
  type EnvCheck,
} from "../src/ui/environmentView";
import {
  fakeCli,
  fakeSpawn,
  flush,
  tempDir,
  vscodeMock,
} from "./helpers";
import { mock, mockContext, Uri } from "./mocks/vscode";

const CLI_SCRIPT = `const a = process.argv.slice(2);
if (a[0] === "--version") {
  console.log("vatra 0.1.0-preview.6 (engine 0123456789abcdef)");
  process.exit(0);
}
if (a[0] === "devices" && a[1] === "--json") {
  console.log("[]");
  process.exit(0);
}
process.exit(0);`;

const CHECKS: EnvCheck[] = [
  { name: "node", ok: true, level: "pass", value: "v22", fix: null },
  {
    name: "adb",
    ok: false,
    level: "fail",
    value: "not found",
    fix: "Install the Android SDK, then run `sdkmanager --install platform-tools`",
  },
  {
    name: "java",
    ok: true,
    level: "warn",
    value: "openjdk 17",
    fix: "Consider upgrading: `vatra doctor --fix`",
  },
];

function makeView(result: DoctorResult | (() => Promise<DoctorResult>)) {
  const runDoctor =
    typeof result === "function" ? result : async () => result;
  return new EnvironmentView({
    vscode: vscodeMock,
    runDoctor,
    output: { appendLine: () => {} },
  });
}

test("environment_tree_icons_and_tooltips", async () => {
  const view = makeView({ ok: true, checks: CHECKS });
  await view.refresh();
  const nodes = view.getChildren();
  assert.equal(nodes.length, 3);

  const items = nodes.map((node) => view.getTreeItem(node));
  const byName = new Map(items.map((item) => [item.label, item]));

  const nodeItem = byName.get("node");
  assert.ok(nodeItem);
  assert.equal((nodeItem.iconPath as { id: string }).id, "check");
  assert.equal(nodeItem.description, "v22");
  assert.equal(nodeItem.contextValue, "vatra.env.item");

  const adbItem = byName.get("adb");
  assert.ok(adbItem);
  assert.equal((adbItem.iconPath as { id: string }).id, "error");
  assert.equal(adbItem.description, "not found");
  assert.equal(
    adbItem.tooltip,
    "Install the Android SDK, then run `sdkmanager --install platform-tools`",
  );
  assert.equal(adbItem.contextValue, "vatra.env.fix");

  const javaItem = byName.get("java");
  assert.ok(javaItem);
  assert.equal((javaItem.iconPath as { id: string }).id, "warning");
  assert.equal(javaItem.contextValue, "vatra.env.fix");
});

test("copy_fix_extracts_backtick_command", async () => {
  assert.equal(
    firstBacktickCommand("Fix: run `vatra dev --reinstall`"),
    "vatra dev --reinstall",
  );
  assert.equal(firstBacktickCommand("no backticks here"), null);
  assert.equal(firstBacktickCommand(null), null);
  assert.equal(
    firstBacktickCommand("run `first` then `second`"),
    "first",
  );

  const view = makeView({ ok: true, checks: CHECKS });
  await view.refresh();
  const adbNode = view.getChildren()[1];
  assert.ok(adbNode);
  const item = view.getTreeItem(adbNode);
  assert.equal(await view.copyFix(item), true);
  assert.equal(mock.clipboardText, "sdkmanager --install platform-tools");

  const nodeNode = view.getChildren()[0];
  assert.ok(nodeNode);
  const plainItem = view.getTreeItem(nodeNode);
  assert.equal(await view.copyFix(plainItem), false);
  assert.equal(mock.clipboardText, "sdkmanager --install platform-tools");
});

test("environment_recheck_not_reentrant", async () => {
  let calls = 0;
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const view = makeView(async () => {
    calls += 1;
    await gate;
    return { ok: true, checks: CHECKS };
  });
  const first = view.refresh();
  const second = view.refresh();
  assert.equal(calls, 1, "recheck started a second concurrent run");
  release?.();
  await Promise.all([first, second]);
  assert.equal(calls, 1);

  await view.refresh();
  assert.equal(calls, 2, "refresh after completion did not rerun");
});

function setupRuntime(withConfig: boolean) {
  mock.reset();
  mock.workspaceFolders = undefined;
  const projectDir = tempDir("vatra-proj-");
  if (withConfig) {
    writeFileSync(join(projectDir, "vatra.config.json"), "{}");
  }
  mock.workspaceFolders = [
    { uri: Uri.file(projectDir), name: "proj", index: 0 },
  ];
  const cliPath = fakeCli(tempDir("vatra-bin-"), "vatra", CLI_SCRIPT);
  mock.settings["vatra.cliPath"] = cliPath;
  const context = mockContext(join(__dirname, ".."));
  const { spawn } = fakeSpawn(undefined, 0, true);
  createRuntime(vscodeMock, context as never, { spawn });
  return context;
}

test("welcome_view_context_key_when_no_project", async () => {
  setupRuntime(false);
  await flush();
  assert.equal(mock.contexts["vatra.hasProject"], false);

  mock.reset();
  setupRuntime(true);
  await flush();
  assert.equal(mock.contexts["vatra.hasProject"], true);
});
