import assert from "node:assert/strict";
import test from "node:test";

import type { SessionSnapshot } from "../src/core/session";
import { VatraStatusBar } from "../src/ui/statusBar";
import { vscodeMock } from "./helpers";
import { mock, type MockStatusBarItem } from "./mocks/vscode";

function snap(state: SessionSnapshot["state"], extra: Partial<SessionSnapshot> = {}): SessionSnapshot {
  return {
    state,
    deviceLabel: null,
    lastReload: null,
    lastError: null,
    ...extra,
  };
}

function bar(): { item: MockStatusBarItem; status: VatraStatusBar } {
  mock.reset();
  const status = new VatraStatusBar({ vscode: vscodeMock });
  const item = mock.statusBarItems.at(-1);
  assert.ok(item, "status bar item was not created");
  return { item, status };
}

test("status_bar_text_per_state", () => {
  const { item, status } = bar();
  const cases: Array<[SessionSnapshot, string | null, string]> = [
    [snap("idle"), null, "$(device-mobile) Choose device"],
    [snap("idle"), "Pixel 7", "$(device-mobile) Pixel 7"],
    [snap("starting"), "Pixel 7", "$(sync~spin) Starting…"],
    [snap("building"), "Pixel 7", "$(sync~spin) Building…"],
    [snap("installing"), "Pixel 7", "$(sync~spin) Installing…"],
    [snap("launching"), "Pixel 7", "$(sync~spin) Launching…"],
    [snap("running"), "Pixel 7", "$(check) Pixel 7 · running"],
    [
      snap("running", { lastReload: { ms: 42, generation: 3 } }),
      "Pixel 7",
      "$(check) Pixel 7 · reloaded 42 ms",
    ],
    [snap("reloading"), "Pixel 7", "$(sync~spin) Reloading…"],
    [snap("error"), "Pixel 7", "$(error) Vatra error"],
    [snap("stopping"), "Pixel 7", "$(sync~spin) Stopping…"],
  ];
  for (const [snapshot, label, expected] of cases) {
    status.update(snapshot, label);
    assert.equal(item.text, expected, `state ${snapshot.state}`);
  }
});

test("status_bar_click_actions", () => {
  const { item, status } = bar();
  status.update(snap("idle"), null);
  assert.equal(item.command, "vatra.selectDevice");
  status.update(snap("running"), "Pixel 7");
  assert.equal(item.command, "vatra.showOutput");
  status.update(snap("error"), null);
  assert.equal(item.command, "vatra.showOutput");
  status.update(
    snap("error", {
      lastError: { code: "BUILD_FAILED", message: "gradle failed", fix: "run `gradlew clean`" },
    }),
    null,
  );
  assert.match(String(item.tooltip), /gradle failed/);
  assert.match(String(item.tooltip), /run `gradlew clean`/);
});
