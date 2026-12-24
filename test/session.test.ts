import assert from "node:assert/strict";
import test from "node:test";

import type { NdjsonSession } from "../src/core/ndjson";
import { DevSession, DevSessions, type SpawnFn } from "../src/core/session";
import type { VatraEvent } from "../src/core/events";
import { ErrorReporter } from "../src/ui/errorReporter";
import { FAKE_CLI, FakeScheduler, fixtureEvents, vscodeMock } from "./helpers";
import { mock } from "./mocks/vscode";

function makeSession(overrides: {
  spawn?: SpawnFn;
  onStateChange?: (s: { state: string }) => void;
  onInfo?: (m: string) => void;
  onEvent?: (e: VatraEvent) => void;
}): { session: DevSession; spawnCalls: string[][] } {
  const spawnCalls: string[][] = [];
  const spawn: SpawnFn =
    overrides.spawn ??
    (((_cli, args) => {
      spawnCalls.push(args);
      return {
        stop: async () => {},
        done: new Promise<number | null>(() => {}),
      } as NdjsonSession;
    }) as SpawnFn);
  const session = new DevSession({
    spawn,
    resolveCli: async () => FAKE_CLI,
    cwd: "/tmp/project",
    onStateChange: overrides.onStateChange as never,
    onInfo: overrides.onInfo,
    onEvent: overrides.onEvent,
  });
  return { session, spawnCalls };
}

const TARGET = { serial: "R5CT123", avd: null, label: "Pixel 7" };

test("session_state_sequence_from_fixture", async () => {
  const states: string[] = [];
  const { session } = makeSession({
    onStateChange: (s) => states.push(s.state),
  });
  for (const event of fixtureEvents("dev-session.ndjson")) {
    session.applyEvent(event);
  }
  assert.deepEqual(states, [
    "starting", // dev.started
    "starting", // device.selected (label only)
    "building", // step.started bundle
    "building", // step.started bundle (JS)
    "building", // step.started native
    "building", // step.started gradle
    "installing", // step.started install
    "launching", // step.started launch
    "reloading", // reload.started
    "running", // reload.finished ok
    "running", // app.ready
    "idle", // session.ended
  ]);
  assert.equal(session.state.lastReload?.ms, 0);
  assert.equal(session.state.deviceLabel, "Pixel 7");
});

test("session_error_ambiguous_from_fixture", async () => {
  mock.reset();
  const scheduler = new FakeScheduler();
  const reporter = new ErrorReporter({
    vscode: vscodeMock,
    scheduler,
    actions: {
      chooseDevice: () => {},
      runDoctor: () => {},
      showOutput: () => {},
      openConfig: () => {},
      restartReinstall: () => {},
    },
  });
  const states: string[] = [];
  const { session } = makeSession({
    onStateChange: (s) => states.push(s.state),
    onEvent: (event) => reporter.report(event),
  });
  const events = fixtureEvents("dev-error-ambiguous.ndjson");
  for (const event of events) {
    session.applyEvent(event);
  }
  assert.ok(states.includes("error"), `expected error state, got ${states}`);
  assert.equal(session.state.lastError?.code, "AMBIGUOUS_DEVICE");
  await new Promise((r) => setImmediate(r));
  const errorMessage = mock.messages.find((m) => m.kind === "error");
  assert.ok(errorMessage, "expected one error notification");
  assert.deepEqual(errorMessage.items, ["Choose Device", "Run Doctor"]);
  assert.equal(
    mock.messages.filter((m) => m.kind === "error").length,
    1,
    "exactly one notification per error",
  );
});

test("extension_maps_adb_unavailable", async () => {
  mock.reset();
  const scheduler = new FakeScheduler();
  const reporter = new ErrorReporter({
    vscode: vscodeMock,
    scheduler,
    actions: {
      chooseDevice: () => {},
      runDoctor: () => {},
      showOutput: () => {},
      openConfig: () => {},
      restartReinstall: () => {},
    },
  });
  const events = fixtureEvents("dev-error-adb-unavailable.ndjson");
  const errorEvent = events.find((event) => event.event === "error");
  assert.ok(errorEvent, "fixture has an error event");
  reporter.report(errorEvent);
  await new Promise((r) => setImmediate(r));
  const errorMessage = mock.messages.find((m) => m.kind === "error");
  assert.ok(errorMessage, "expected one error notification");
  assert.deepEqual(errorMessage.items, ["Show Output", "Run Doctor"]);
  assert.match(errorMessage.text, /ADB_UNAVAILABLE|adb is not responding/);
});

test("notification_deduplicated_within_10s", async () => {
  mock.reset();
  const scheduler = new FakeScheduler();
  const reporter = new ErrorReporter({
    vscode: vscodeMock,
    scheduler,
    dedupMs: 10_000,
    actions: {
      chooseDevice: () => {},
      runDoctor: () => {},
      showOutput: () => {},
      openConfig: () => {},
      restartReinstall: () => {},
    },
  });
  const errorEvent = (code: string): VatraEvent => ({
    v: 1,
    ts: 0,
    event: "error",
    code,
    message: `${code} happened`,
    fix: null,
  });
  reporter.report(errorEvent("BUILD_FAILED"));
  scheduler.tick(5_000);
  reporter.report(errorEvent("BUILD_FAILED")); // suppressed
  reporter.report(errorEvent("INSTALL_FAILED")); // different code -> shown
  scheduler.tick(6_000); // now 11 s after first
  reporter.report(errorEvent("BUILD_FAILED")); // shown again
  await new Promise((r) => setImmediate(r));
  const errors = mock.messages.filter((m) => m.kind === "error");
  assert.equal(errors.length, 3);
  assert.deepEqual(errors[0]?.items, ["Show Output", "Run Doctor"]);
  assert.deepEqual(errors[1]?.items, ["Show Output", "Run Doctor"]);
  assert.deepEqual(errors[2]?.items, ["Show Output", "Run Doctor"]);
});

test("start_while_running_is_noop", async () => {
  const infos: string[] = [];
  let spawnCount = 0;
  const spawn: SpawnFn = () => {
    spawnCount += 1;
    return {
      stop: async () => {},
      done: new Promise<number | null>(() => {}),
    };
  };
  const { session } = makeSession({
    spawn,
    onInfo: (m) => infos.push(m),
  });
  await session.start(TARGET);
  assert.equal(spawnCount, 1);
  await session.start(TARGET);
  assert.equal(spawnCount, 1, "second start must not spawn");
  assert.equal(infos.length, 1);
  assert.match(infos[0] ?? "", /already running/);
});

test("stop_waits_for_exit", async () => {
  let releaseStop: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    releaseStop = resolve;
  });
  let stopCalled = false;
  const spawn: SpawnFn = () => ({
    stop: () => {
      stopCalled = true;
      return gate;
    },
    done: new Promise<number | null>(() => {}),
  });
  const { session } = makeSession({ spawn });
  await session.start(TARGET);
  let stopped = false;
  const pending = session.stop().then(() => {
    stopped = true;
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(stopCalled, true);
  assert.equal(stopped, false, "stop() must wait for the child to exit");
  releaseStop?.();
  await pending;
  assert.equal(stopped, true);
  assert.equal(session.state.state, "idle");
});

test("dev_args_include_flags", async () => {
  const { session, spawnCalls } = makeSession({});
  await session.start(TARGET, {
    allAbis: true,
    bootTimeoutSeconds: 45,
    reinstall: true,
  });
  assert.deepEqual(spawnCalls, [
    ["dev", "--ndjson", "--device", "R5CT123", "--all-abis", "--boot-timeout", "45", "--reinstall"],
  ]);
});

test("unsafe_device_id_never_reaches_spawn", async () => {
  let spawnCount = 0;
  const spawn: SpawnFn = () => {
    spawnCount += 1;
    return { stop: async () => {}, done: new Promise(() => {}) };
  };
  const { session } = makeSession({ spawn });
  await session.start({ serial: "a;b", avd: null, label: "Evil" });
  assert.equal(spawnCount, 0);
  assert.equal(session.state.state, "error");
  assert.equal(session.state.lastError?.code, "CONFIG_INVALID");
});

test("sessions_stop_all_awaits_children", async () => {
  const sessions = new DevSessions();
  const alive = new Set<string>();
  const makeDeps = (key: string) => ({
    spawn: (() => {
      const id = key;
      alive.add(id);
      return {
        stop: async () => {
          alive.delete(id);
        },
        done: new Promise<number | null>(() => {}),
      };
    }) as SpawnFn,
    resolveCli: async () => FAKE_CLI,
    cwd: "/tmp",
  });
  const a = sessions.forFolder("a", makeDeps("a"));
  const b = sessions.forFolder("b", makeDeps("b"));
  await a.start(TARGET);
  await b.start(TARGET);
  assert.equal(alive.size, 2);
  await sessions.stopAll();
  assert.equal(alive.size, 0);
});
