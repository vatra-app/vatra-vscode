import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { createRuntime } from "../src/ui/runtime";
import { LogFollower, type LogChannel } from "../src/ui/logs";
import type { SpawnFn } from "../src/core/session";
import type { VatraEvent } from "../src/core/events";
import {
  FakeScheduler,
  fakeCli,
  fakeSpawn,
  FAKE_CLI,
  flush,
  tempDir,
  vscodeMock,
} from "./helpers";
import { mock, mockContext, Uri } from "./mocks/vscode";

const CLI_SCRIPT = `const a = process.argv.slice(2);
if (a[0] === "--version") {
  console.log("vatra 0.1.1-preview.3 (engine 0123456789abcdef)");
  process.exit(0);
}
if (a[0] === "devices" && a[1] === "--json") {
  console.log("[]");
  process.exit(0);
}
process.exit(0);`;

interface SetupOptions {
  selection?: { serial: string | null; avd: string | null; label: string };
  settings?: Record<string, unknown>;
  spawn?: SpawnFn;
}

function setup(options: SetupOptions = {}) {
  mock.reset();
  const projectDir = tempDir("vatra-proj-");
  writeFileSync(join(projectDir, "vatra.config.json"), "{}");
  mock.workspaceFolders = [
    { uri: Uri.file(projectDir), name: "proj", index: 0 },
  ];
  const cliPath = fakeCli(tempDir("vatra-bin-"), "vatra", CLI_SCRIPT);
  mock.settings["vatra.cliPath"] = cliPath;
  for (const [key, value] of Object.entries(options.settings ?? {})) {
    mock.settings[key] = value;
  }
  const context = mockContext(join(__dirname, ".."));
  if (options.selection !== undefined) {
    context.workspaceState.store.set("vatra.device", options.selection);
  }
  const scheduler = new FakeScheduler();
  const spawn = options.spawn ?? fakeSpawn(undefined, 0, true).spawn;
  const runtime = createRuntime(vscodeMock, context as never, {
    spawn,
    scheduler,
  });
  return { runtime, projectDir, context, scheduler };
}

function command(id: string): (...args: unknown[]) => Promise<unknown> {
  const handler = mock.commands.get(id);
  assert.ok(handler, `${id} was not registered`);
  return handler as (...args: unknown[]) => Promise<unknown>;
}

function logsChannel() {
  const channel = mock.outputChannels.find((c) => c.name === "Vatra Logs");
  assert.ok(channel, "Vatra Logs channel was not created");
  return channel;
}

function logEvent(
  level: string,
  tag: string,
  message: string,
): VatraEvent {
  return { v: 1, ts: 0, event: "log", level, tag, message };
}

test("logs_level_mapping", async () => {
  const channel = {
    calls: [] as { level: string; text: string }[],
    trace(t: string) { this.calls.push({ level: "trace", text: t }); },
    debug(t: string) { this.calls.push({ level: "debug", text: t }); },
    info(t: string) { this.calls.push({ level: "info", text: t }); },
    warn(t: string) { this.calls.push({ level: "warn", text: t }); },
    error(t: string) { this.calls.push({ level: "error", text: t }); },
    appendLine() {},
    clear() {},
    show() {},
    dispose() {},
  } satisfies LogChannel & { calls: { level: string; text: string }[] };
  const { spawn, calls } = fakeSpawn();
  const follower = new LogFollower({
    vscode: vscodeMock,
    spawn,
    resolveTarget: async () => ({ cli: FAKE_CLI, cwd: "/tmp" }),
    channel,
  });
  assert.equal(await follower.start("SER1"), true);
  const handlers = calls[0]?.options;
  assert.ok(handlers?.onEvent);

  const cases: Array<[string, string]> = [
    ["verbose", "trace"],
    ["debug", "debug"],
    ["info", "info"],
    ["warn", "warn"],
    ["error", "error"],
  ];
  for (const [level, expected] of cases) {
    handlers.onEvent(
      logEvent(level, "Vatra", `${level} message`),
    );
    const last = channel.calls[channel.calls.length - 1];
    assert.deepEqual(last, {
      level: expected,
      text: `Vatra: ${level} message`,
    });
  }
});

test("logs_start_stop_follow_session", async () => {
  const { spawn, calls } = fakeSpawn(undefined, null);
  setup({
    selection: { serial: "SER1", avd: null, label: "Phone" },
    spawn,
  });
  await flush();
  await command("vatra.dev.start")();
  await flush();
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.args[0], "dev");

  const devHandlers = calls[0]?.options;
  assert.ok(devHandlers?.onEvent);
  devHandlers.onEvent({
    v: 1,
    ts: 0,
    event: "app.ready",
    appId: "x",
    serial: "SER1",
  });
  // resolveCli runs the fake CLI's --version for real; give it time.
  await new Promise((resolve) => setTimeout(resolve, 400));
  await flush(6);

  const logCall = calls.find((c) => c.args[0] === "logs");
  assert.ok(logCall, "logs --ndjson was not spawned on app.ready");
  assert.deepEqual(logCall.args, [
    "logs",
    "--ndjson",
    "--device",
    "SER1",
  ]);

  const logHandlers = logCall.options;
  assert.ok(logHandlers?.onEvent);
  logHandlers.onEvent(logEvent("info", "Vatra", "app restarted"));
  assert.ok(
    logsChannel().entries.some(
      (e) => e.level === "info" && e.text === "Vatra: app restarted",
    ),
    "app restarted info line missing",
  );

  devHandlers.onEvent({ v: 1, ts: 0, event: "session.ended", reason: "user" });
  await new Promise((resolve) => setTimeout(resolve, 100));
  await flush(6);
  assert.equal(logCall.session.stopped, true, "logs child not stopped");
});

test("logs_autostart_setting_respected", async () => {
  const { spawn, calls } = fakeSpawn(undefined, null);
  setup({
    selection: { serial: "SER1", avd: null, label: "Phone" },
    settings: { "vatra.logs.autoStart": false },
    spawn,
  });
  await flush();
  await command("vatra.dev.start")();
  await flush();
  const devHandlers = calls[0]?.options;
  assert.ok(devHandlers?.onEvent);
  devHandlers.onEvent({
    v: 1,
    ts: 0,
    event: "app.ready",
    appId: "x",
    serial: "SER1",
  });
  await flush(6);
  assert.equal(
    calls.filter((c) => c.args[0] === "logs").length,
    0,
    "logs must not auto-start when vatra.logs.autoStart is false",
  );
});

test("logs_single_process_only", async () => {
  const { spawn, calls } = fakeSpawn(undefined, null);
  setup({
    selection: { serial: "SER1", avd: null, label: "Phone" },
    spawn,
  });
  await flush();
  await command("vatra.logs.start")();
  await flush(6);
  await command("vatra.logs.start")();
  await flush(6);
  const logCalls = calls.filter((c) => c.args[0] === "logs");
  assert.equal(logCalls.length, 1, "second start spawned another process");
});

test("logs_clear_command", async () => {
  const { spawn } = fakeSpawn(undefined, null);
  setup({
    selection: { serial: "SER1", avd: null, label: "Phone" },
    spawn,
  });
  await flush();
  const channel = logsChannel();
  channel.info("noise");
  assert.ok(channel.entries.length > 0);
  await command("vatra.logs.clear")();
  assert.equal(channel.entries.length, 0);
  assert.equal(channel.lines.length, 0);
  assert.equal(channel.cleared, 1);
});
