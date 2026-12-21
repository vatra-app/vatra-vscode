import assert from "node:assert/strict";
import test from "node:test";

import {
  deviceId,
  isSelectable,
  parseDevicesJson,
  sortTargets,
  stateText,
  type DeviceTarget,
} from "../src/core/devices";
import { DevicesView, type ListDevicesResult } from "../src/ui/devicesView";
import type { Scheduler } from "../src/ui/facade";
import { FakeScheduler, flush, vscodeMock } from "./helpers";
import { mock } from "./mocks/vscode";
import { MockMemento } from "./mocks/vscode";

const PHONE_READY: DeviceTarget = {
  kind: "phone",
  state: "ready",
  serial: "R5CT123",
  avd: null,
  label: "Pixel 7",
  detail: "USB",
};
const EMULATOR_READY: DeviceTarget = {
  kind: "emulator",
  state: "ready",
  serial: "emulator-5554",
  avd: "rune_test",
  label: "rune_test",
  detail: "Android 34",
};
const AVD_STOPPED: DeviceTarget = {
  kind: "avd_stopped",
  state: "not_running",
  serial: null,
  avd: "api30_x86",
  label: "api30_x86",
  detail: "Android 11",
};
const PHONE_UNAUTHORIZED: DeviceTarget = {
  kind: "phone",
  state: "unauthorized",
  serial: "R5CT999",
  avd: null,
  label: "Locked phone",
  detail: "USB",
};

function jsonResult(targets: unknown): ListDevicesResult {
  return { ok: true, value: targets };
}

function makeView(
  listDevices: () => Promise<ListDevicesResult>,
  options: {
    scheduler?: Scheduler;
    workspaceState?: MockMemento;
    refreshIntervalMs?: () => number;
  } = {},
): DevicesView {
  const output: string[] = [];
  void output;
  return new DevicesView({
    vscode: vscodeMock,
    listDevices,
    workspaceState: options.workspaceState ?? new MockMemento(),
    output: { appendLine: (text) => output.push(text) },
    scheduler: options.scheduler ?? new FakeScheduler(),
    refreshIntervalMs: options.refreshIntervalMs ?? (() => 5000),
  });
}

test("devices_parse_strict_and_unknown_kept", () => {
  const parsed = parseDevicesJson([
    {
      kind: "phone",
      state: "ready",
      serial: "S1",
      avd: null,
      label: "Phone",
      detail: "USB",
    },
    { kind: "hologram", state: "ready", serial: "S2", avd: null, label: "Odd", detail: "?" },
    { kind: "phone", state: "limbo", serial: "S3", avd: null, label: "Odd2", detail: "?" },
    { kind: "emulator", state: "ready", serial: 42, avd: null, label: "Bad serial", detail: "" },
    "not an object",
    null,
  ]);
  assert.equal(parsed.length, 4);
  assert.equal(parsed[0]?.kind, "phone");
  assert.equal(parsed[1]?.kind, "unknown");
  assert.equal(parsed[1]?.state, "ready");
  assert.equal(parsed[2]?.state, "unknown");
  assert.equal(parsed[3]?.serial, null);
  assert.equal(parsed[3]?.label, "Bad serial");
  assert.deepEqual(parseDevicesJson({}), []);
  assert.deepEqual(parseDevicesJson("nope"), []);

  const sorted = sortTargets([PHONE_READY, EMULATOR_READY]);
  assert.deepEqual(sorted.map(deviceId), ["R5CT123", "emulator-5554"]);
  assert.equal(isSelectable(PHONE_READY), true);
  assert.equal(isSelectable(AVD_STOPPED), true);
  assert.equal(isSelectable(PHONE_UNAUTHORIZED), false);
  assert.equal(stateText("not_running"), "stopped");
});

test("devices_tree_groups_icons_and_selected_marker", async () => {
  const view = makeView(async () =>
    jsonResult([PHONE_READY, EMULATOR_READY, AVD_STOPPED, PHONE_UNAUTHORIZED]),
  );
  await view.setSelection({ serial: "R5CT123", avd: null, label: "Pixel 7" });
  await view.refresh();

  const roots = view.getChildren();
  assert.deepEqual(
    roots.map((n) => (n.type === "group" ? n.id : n.type)),
    ["connected", "emulators"],
  );

  const connected = roots[0]!;
  const connectedItems = view.getChildren(connected);
  assert.equal(connectedItems.length, 2);
  const phoneNode = connectedItems.find(
    (n) => n.type === "device" && n.target.serial === "R5CT123",
  );
  assert.ok(phoneNode && phoneNode.type === "device");
  const item = view.getTreeItem(phoneNode);
  assert.equal(item.label, "Pixel 7");
  assert.equal(item.description, "$(check) ready");
  assert.equal((item.iconPath as { id: string }).id, "device-mobile");
  assert.equal(item.contextValue, "vatra.device.ready");
  assert.match(String(item.tooltip), /R5CT123/);

  const blockedNode = connectedItems.find(
    (n) => n.type === "device" && n.target.serial === "R5CT999",
  );
  assert.ok(blockedNode && blockedNode.type === "device");
  const blockedItem = view.getTreeItem(blockedNode);
  assert.equal(blockedItem.description, "unauthorized");
  assert.equal((blockedItem.iconPath as { id: string }).id, "warning");
  assert.equal(blockedItem.contextValue, "vatra.device.blocked");

  const emuGroup = roots[1]!;
  const emuItems = view.getChildren(emuGroup);
  const avdItem = view.getTreeItem(
    emuItems.find((n) => n.type === "device" && n.target.avd === "api30_x86")!,
  );
  assert.equal((avdItem.iconPath as { id: string }).id, "vm-outline");
  assert.equal(avdItem.contextValue, "vatra.device.ready");
  const emuItem = view.getTreeItem(
    emuItems.find((n) => n.type === "device" && n.target.kind === "emulator")!,
  );
  assert.equal((emuItem.iconPath as { id: string }).id, "vm");
});

test("devices_empty_groups_hidden", async () => {
  const view = makeView(async () => jsonResult([PHONE_READY]));
  await view.refresh();
  const roots = view.getChildren();
  assert.deepEqual(
    roots.map((n) => (n.type === "group" ? n.id : n.type)),
    ["connected"],
  );
});

test("devices_error_item_instead_of_popup", async () => {
  const output: string[] = [];
  const view = new DevicesView({
    vscode: vscodeMock,
    listDevices: async () => ({ ok: false, reason: "exit 1" }),
    workspaceState: new MockMemento(),
    output: { appendLine: (t) => output.push(t) },
    scheduler: new FakeScheduler(),
    refreshIntervalMs: () => 5000,
  });
  await view.refresh();
  const roots = view.getChildren();
  assert.equal(roots.length, 1);
  assert.equal(roots[0]?.type, "error");
  const item = view.getTreeItem(roots[0]!);
  assert.equal(item.label, "Could not list devices — exit 1");
  assert.deepEqual(output, ["Could not list devices — exit 1"]);
  assert.equal(mock.messages.length, 0);
});

test("refresh_is_not_reentrant", async () => {
  let calls = 0;
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const view = makeView(async () => {
    calls += 1;
    await gate;
    return jsonResult([]);
  });
  const first = view.refresh();
  const second = view.refresh();
  const third = view.refresh();
  assert.equal(calls, 1);
  release?.();
  await Promise.all([first, second, third]);
  assert.equal(calls, 1);
});

test("refresh_only_while_visible", async () => {
  const scheduler = new FakeScheduler();
  let calls = 0;
  const view = makeView(
    async () => {
      calls += 1;
      return jsonResult([]);
    },
    { scheduler, refreshIntervalMs: () => 5000 },
  );

  view.setVisible(false);
  await flush();
  const hiddenCalls = calls;

  view.setVisible(true);
  await flush();
  assert.ok(calls > hiddenCalls, "becoming visible triggers a refresh");
  const afterVisible = calls;

  scheduler.tick(5000);
  await flush();
  assert.ok(calls > afterVisible, "interval tick refreshes while visible");

  view.setVisible(false);
  const beforeHidden = calls;
  scheduler.tick(20000);
  await flush();
  assert.equal(calls, beforeHidden, "no refresh while hidden");
});

test("selection_persists_in_workspace_state", async () => {
  const state = new MockMemento();
  const view = makeView(async () => jsonResult([]), { workspaceState: state });
  await view.setSelection({ serial: "R5CT123", avd: null, label: "Pixel 7" });
  assert.deepEqual(state.get("vatra.device"), {
    serial: "R5CT123",
    avd: null,
    label: "Pixel 7",
  });

  const restored = makeView(async () => jsonResult([]), {
    workspaceState: state,
  });
  assert.deepEqual(restored.getSelection(), {
    serial: "R5CT123",
    avd: null,
    label: "Pixel 7",
  });
});
