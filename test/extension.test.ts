import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { createRuntime } from "../src/ui/runtime";
import type { SpawnFn } from "../src/core/session";
import {
  FakeScheduler,
  fakeCli,
  fakeSpawn,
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
  scheduler?: FakeScheduler;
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
  const context = mockContext();
  if (options.selection !== undefined) {
    context.workspaceState.store.set("vatra.device", options.selection);
  }
  const scheduler = options.scheduler ?? new FakeScheduler();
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

test("run_and_build_use_expected_args", async () => {
  const { spawn, calls } = fakeSpawn(undefined, 0, true);
  setup({
    selection: { serial: "SER1", avd: null, label: "Phone" },
    spawn,
  });
  await flush();

  await command("vatra.run")();
  await flush();
  assert.deepEqual(calls[0]?.args, [
    "run",
    "android",
    "--ndjson",
    "--device",
    "SER1",
  ]);

  await command("vatra.build.debug")();
  await flush();
  assert.deepEqual(calls[1]?.args, ["build", "android", "--ndjson"]);

  await command("vatra.build.release")();
  await flush();
  assert.deepEqual(calls[2]?.args, [
    "build",
    "android",
    "--ndjson",
    "--release",
  ]);
});

test("allabis_and_boot_timeout_args", async () => {
  const { spawn, calls } = fakeSpawn();
  setup({
    selection: { serial: "SER1", avd: null, label: "Phone" },
    settings: { "vatra.allAbis": true, "vatra.bootTimeoutSeconds": 45 },
    spawn,
  });
  await flush();
  await command("vatra.dev.start")();
  await flush();
  assert.deepEqual(calls[0]?.args, [
    "dev",
    "--ndjson",
    "--device",
    "SER1",
    "--all-abis",
    "--boot-timeout",
    "45",
  ]);
});

test("unsafe_device_id_never_reaches_spawn", async () => {
  const { spawn, calls } = fakeSpawn();
  setup({
    selection: { serial: "a;b", avd: null, label: "Evil" },
    spawn,
  });
  await flush();
  await command("vatra.dev.start")();
  await flush();
  assert.equal(calls.length, 0, "spawn must not be called for unsafe ids");
  assert.equal(mock.contexts["vatra.devRunning"], false);
});

test("deactivate_stops_sessions_and_leaves_no_child", async () => {
  const alive = new Set<string>();
  const spawn: SpawnFn = () => {
    const id = `child-${alive.size}`;
    alive.add(id);
    const session = {
      stopped: false,
      done: new Promise<number | null>(() => {}),
      stop: async () => {
        session.stopped = true;
        alive.delete(id);
      },
    };
    return session;
  };
  const { runtime } = setup({
    selection: { serial: "SER1", avd: null, label: "Phone" },
    spawn,
  });
  await flush();
  await command("vatra.dev.start")();
  await flush();
  assert.equal(alive.size, 1);
  await runtime.deactivate();
  assert.equal(alive.size, 0, "deactivate must await every child exit");
});

test("context_keys_follow_session", async () => {
  const { spawn, calls } = fakeSpawn();
  setup({
    selection: { serial: "SER1", avd: null, label: "Phone" },
    spawn,
  });
  await flush();
  assert.equal(mock.contexts["vatra.hasProject"], true);
  assert.equal(mock.contexts["vatra.devRunning"], false);

  await command("vatra.dev.start")();
  await flush();
  assert.equal(mock.contexts["vatra.devRunning"], true);

  const handlers = calls[0]?.options;
  assert.ok(handlers?.onEvent);
  handlers.onEvent({ v: 1, ts: 0, event: "app.ready", appId: "x", serial: "SER1" });
  assert.equal(mock.contexts["vatra.devRunning"], true);
  handlers.onEvent({ v: 1, ts: 0, event: "session.ended", reason: "user" });
  assert.equal(mock.contexts["vatra.devRunning"], false);
});

test("dev_stop_command_stops_session", async () => {
  const { spawn, calls } = fakeSpawn();
  setup({
    selection: { serial: "SER1", avd: null, label: "Phone" },
    spawn,
  });
  await flush();
  await command("vatra.dev.start")();
  await flush();
  await command("vatra.dev.stop")();
  await flush();
  assert.equal(calls[0]?.session.stopped, true);
});
