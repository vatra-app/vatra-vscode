import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { resolveProjectFolder } from "../src/ui/projectFolder";
import { flush, tempDir, vscodeMock } from "./helpers";
import { mock, Uri, type MockQuickPick } from "./mocks/vscode";
import { MockMemento } from "./mocks/vscode";

function projectDir(name: string): string {
  const dir = tempDir(`vatra-${name}-`);
  writeFileSync(join(dir, "vatra.config.json"), "{}");
  return dir;
}

function lastPick(): MockQuickPick {
  const pick = mock.quickPicks.at(-1);
  assert.ok(pick, "no quick pick was created");
  return pick;
}

test("multi_root_folder_choice_remembered", async () => {
  mock.reset();
  const dirA = projectDir("a");
  const dirB = projectDir("b");
  mock.workspaceFolders = [
    { uri: Uri.file(dirA), name: "alpha", index: 0 },
    { uri: Uri.file(dirB), name: "beta", index: 1 },
  ];
  const state = new MockMemento();

  const first = resolveProjectFolder(vscodeMock, state);
  await flush();
  const pick = lastPick();
  const beta = pick.items.find((i) => i.label === "beta");
  assert.ok(beta);
  pick.accept(beta);
  const chosen = await first;
  assert.equal(chosen?.fsPath, dirB);
  assert.equal(state.get("vatra.projectFolder"), dirB);

  // Second call uses the remembered choice without asking again.
  const quickPickCount = mock.quickPicks.length;
  const second = await resolveProjectFolder(vscodeMock, state);
  assert.equal(second?.fsPath, dirB);
  assert.equal(mock.quickPicks.length, quickPickCount, "must not ask twice");
});

test("single_project_folder_needs_no_prompt", async () => {
  mock.reset();
  const dir = projectDir("solo");
  mock.workspaceFolders = [{ uri: Uri.file(dir), name: "solo", index: 0 }];
  const chosen = await resolveProjectFolder(vscodeMock, new MockMemento());
  assert.equal(chosen?.fsPath, dir);
  assert.equal(mock.quickPicks.length, 0);
});

test("no_project_folder_returns_undefined", async () => {
  mock.reset();
  mock.workspaceFolders = [
    { uri: Uri.file(tempDir("plain-")), name: "plain", index: 0 },
  ];
  const chosen = await resolveProjectFolder(vscodeMock, new MockMemento());
  assert.equal(chosen, undefined);
});
