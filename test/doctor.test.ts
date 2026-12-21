import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { activate } from "../src/extension";
import { mock, Uri } from "./mocks/vscode";
import { cliScript, fakeCli, tempDir } from "./helpers";

const PASSING_CHECKS = [
  { name: "node", ok: true, level: "pass", value: "v24.22.2", fix: null },
  { name: "adb", ok: true, level: "pass", value: "/sdk/platform-tools/adb", fix: null },
];

const FAILING_CHECKS = [
  { name: "node", ok: true, level: "pass", value: "v24.22.2", fix: null },
  {
    name: "android-sdk",
    ok: false,
    level: "fail",
    value: "ANDROID_HOME is not set",
    fix: "Install the Android SDK and run `sdkmanager --licenses`",
  },
];

function activateExtension(): void {
  const context = { subscriptions: [] as { dispose(): void }[] };
  activate(context as never);
}

async function runDoctorCommand(): Promise<void> {
  const handler = mock.commands.get("vatra.doctor");
  assert.ok(handler, "vatra.doctor was not registered");
  await handler();
}

function lastChannel(): { lines: string[]; shown: number } {
  const channel = mock.outputChannels.find((c) => c.name === "Vatra");
  assert.ok(channel, "no Vatra output channel was created");
  return channel;
}

/** Doctor output lines, ignoring devices-view diagnostics on the shared channel. */
function doctorLines(channel: { lines: string[] }): string[] {
  return channel.lines.filter((line) => !line.startsWith("Could not list devices"));
}

test("doctor_command_pass_and_fail_paths", async (t) => {
  const dir = tempDir();

  await t.test("all checks pass", async () => {
    mock.reset();
    const workspace = join(dir, "pass");
    mkdirSync(workspace, { recursive: true });
    const cli = fakeCli(join(dir, "pass-bin"), "vatra", cliScript(PASSING_CHECKS));
    mock.workspaceFolders = [{ uri: Uri.file(workspace), name: "ws", index: 0 }];
    mock.settings["vatra.cliPath"] = cli;
    activateExtension();

    await runDoctorCommand();

    const channel = lastChannel();
    assert.deepEqual(doctorLines(channel), [
      "PASS node: v24.22.2",
      "PASS adb: /sdk/platform-tools/adb",
    ]);
    assert.equal(channel.shown, 0);
    const info = mock.messages.find((m) => m.kind === "information");
    assert.ok(info, "expected an information message");
    assert.equal(info.text, "Vatra environment looks good");
    assert.equal(mock.messages.filter((m) => m.kind === "error").length, 0);
  });

  await t.test("failures offer Show Output and Copy fix command", async () => {
    mock.reset();
    const workspace = join(dir, "fail");
    mkdirSync(workspace, { recursive: true });
    const cli = fakeCli(join(dir, "fail-bin"), "vatra", cliScript(FAILING_CHECKS));
    mock.workspaceFolders = [{ uri: Uri.file(workspace), name: "ws", index: 0 }];
    mock.settings["vatra.cliPath"] = cli;
    mock.answers = ["Copy fix command"];
    activateExtension();

    await runDoctorCommand();

    const channel = lastChannel();
    assert.deepEqual(doctorLines(channel), [
      "PASS node: v24.22.2",
      "FAIL android-sdk: ANDROID_HOME is not set",
      "  Fix: Install the Android SDK and run `sdkmanager --licenses`",
    ]);
    const error = mock.messages.find((m) => m.kind === "error");
    assert.ok(error, "expected an error message");
    assert.equal(error.text, "Vatra: 1 problem(s) found");
    assert.deepEqual(error.items, ["Show Output", "Copy fix command"]);
    assert.equal(mock.clipboardText, "sdkmanager --licenses");
  });

  await t.test("vatra.showOutput reveals the channel", async () => {
    mock.reset();
    const workspace = join(dir, "output");
    mkdirSync(workspace, { recursive: true });
    mock.workspaceFolders = [{ uri: Uri.file(workspace), name: "ws", index: 0 }];
    activateExtension();
    const handler = mock.commands.get("vatra.showOutput");
    assert.ok(handler);
    await handler();
    const channel = lastChannel();
    assert.equal(channel.shown, 1);
  });
});

test("doctor_shows_error_when_cli_missing", async () => {
  mock.reset();
  const workspace = join(tempDir(), "workspace");
  mkdirSync(workspace, { recursive: true });
  mock.workspaceFolders = [{ uri: Uri.file(workspace), name: "ws", index: 0 }];
  mock.settings["vatra.cliPath"] = join(tempDir(), "definitely-missing", "vatra");
  const originalPath = process.env.PATH;
  process.env.PATH = tempDir();
  try {
    activateExtension();
    await runDoctorCommand();
  } finally {
    process.env.PATH = originalPath;
  }

  const error = mock.messages.find((m) => m.kind === "error");
  assert.ok(error, "expected an error message");
  assert.match(error.text, /vatra CLI was not found/);
  assert.match(error.text, /vatra\.cliPath/);
  const channel = lastChannel();
  assert.ok(
    channel.lines.some((line) => line.startsWith("FAIL cli:")),
    `${channel.lines}`,
  );
});
