import assert from "node:assert/strict";
import test from "node:test";

import { pickDevice } from "../src/ui/devicePicker";
import type { DeviceTarget } from "../src/core/devices";
import type { ListDevicesResult } from "../src/ui/devicesView";
import { flush, vscodeMock } from "./helpers";
import { mock, type MockQuickPick } from "./mocks/vscode";

const PHONE: DeviceTarget = {
  kind: "phone",
  state: "ready",
  serial: "R5CT123",
  avd: null,
  label: "Pixel 7",
  detail: "USB",
};
const EMULATOR: DeviceTarget = {
  kind: "emulator",
  state: "ready",
  serial: "emulator-5554",
  avd: "rune_test",
  label: "rune_test",
  detail: "Android 34",
};
const UNAUTHORIZED: DeviceTarget = {
  kind: "phone",
  state: "unauthorized",
  serial: "R5CT999",
  avd: null,
  label: "Locked phone",
  detail: "USB",
};

function ok(targets: DeviceTarget[]): ListDevicesResult {
  return { ok: true, value: targets };
}

function lastPick(): MockQuickPick {
  const pick = mock.quickPicks.at(-1);
  assert.ok(pick, "no quick pick was created");
  return pick;
}

test("quickpick_groups_and_separators", async () => {
  mock.reset();
  const promise = pickDevice({
    vscode: vscodeMock,
    listDevices: async () => ok([PHONE, EMULATOR]),
  });
  await flush();
  const pick = lastPick();
  assert.equal(pick.title, "Select a device");
  assert.equal(pick.busy, false);
  const separators = pick.items.filter((i) => i.kind === -1);
  assert.deepEqual(
    separators.map((i) => i.label),
    ["Connected devices", "Emulators"],
  );
  const phoneItem = pick.items.find((i) => i.label.includes("Pixel 7"));
  assert.ok(phoneItem);
  assert.equal(phoneItem.description, "ready");
  assert.equal(phoneItem.detail, "R5CT123");
  assert.equal(phoneItem.label, "$(device-mobile) Pixel 7");
  const emuItem = pick.items.find((i) => i.label.includes("rune_test"));
  assert.equal(emuItem?.label, "$(vm) rune_test");
  assert.equal(emuItem?.detail, "emulator-5554");
  pick.simulateHide();
  assert.equal(await promise, undefined);
});

test("quickpick_blocked_device_warns_and_keeps_selection", async () => {
  mock.reset();
  const promise = pickDevice({
    vscode: vscodeMock,
    listDevices: async () => ok([PHONE, UNAUTHORIZED]),
  });
  await flush();
  const pick = lastPick();
  const blocked = pick.items.find((i) => i.label.includes("Locked phone"));
  assert.ok(blocked);
  assert.match(String(blocked.detail), /unauthorized — accept the USB debugging/);
  pick.accept(blocked);
  const result = await promise;
  assert.equal(result, undefined);
  const warning = mock.messages.find((m) => m.kind === "warning");
  assert.ok(warning, "expected a warning for the blocked device");
  assert.match(warning.text, /Locked phone/);
});

test("quickpick_selectable_device_resolves", async () => {
  mock.reset();
  const promise = pickDevice({
    vscode: vscodeMock,
    listDevices: async () => ok([PHONE, EMULATOR]),
  });
  await flush();
  const pick = lastPick();
  const item = pick.items.find((i) => i.label.includes("Pixel 7"));
  assert.ok(item);
  pick.accept(item);
  const result = await promise;
  assert.equal(result?.serial, "R5CT123");
});

test("quickpick_empty_list_buttons", async () => {
  mock.reset();
  mock.answers.push("Refresh");
  let calls = 0;
  const promise = pickDevice({
    vscode: vscodeMock,
    listDevices: async () => {
      calls += 1;
      return calls === 1 ? ok([]) : ok([PHONE]);
    },
  });
  await flush(6);
  const info = mock.messages.find((m) => m.kind === "information");
  assert.ok(info, "expected the empty-list information message");
  assert.match(info.text, /No devices found/);
  assert.deepEqual(info.items, ["Run Doctor", "Refresh"]);
  // The scripted "Refresh" answer re-opened the picker with the device list.
  await flush(6);
  const repick = mock.quickPicks.at(-1);
  assert.ok(repick);
  assert.ok(repick.items.some((i) => i.label.includes("Pixel 7")));
  const item = repick.items.find((i) => i.label.includes("Pixel 7"));
  assert.ok(item);
  repick.accept(item);
  const result = await promise;
  assert.equal(result?.serial, "R5CT123");
});

test("quickpick_refresh_button_reloads", async () => {
  mock.reset();
  let calls = 0;
  const promise = pickDevice({
    vscode: vscodeMock,
    listDevices: async () => {
      calls += 1;
      return ok(calls === 1 ? [PHONE] : [PHONE, EMULATOR]);
    },
  });
  await flush();
  const pick = lastPick();
  assert.equal(calls, 1);
  assert.equal(pick.items.filter((i) => i.label.includes("rune_test")).length, 0);
  pick.triggerButton(pick.buttons[0]);
  await flush();
  assert.equal(calls, 2);
  assert.ok(pick.items.some((i) => i.label.includes("rune_test")));
  const item = pick.items.find((i) => i.label.includes("Pixel 7"));
  assert.ok(item);
  pick.accept(item);
  const result = await promise;
  assert.equal(result?.serial, "R5CT123");
});
