import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { createRuntime } from "../src/ui/runtime";
import {
  FakeScheduler,
  fakeCli,
  flush,
  tempDir,
  vscodeMock,
} from "./helpers";
import { mock, mockContext, Uri } from "./mocks/vscode";

function cliScript(versionOutput: string): string {
  return `const a = process.argv.slice(2);
if (a[0] === "--version") {
  console.log(${JSON.stringify(versionOutput)});
  process.exit(0);
}
if (a[0] === "devices" && a[1] === "--json") {
  console.log("[]");
  process.exit(0);
}
if (a[0] === "doctor" && a[1] === "--json") {
  console.log("[]");
  process.exit(0);
}
process.exit(0);`;
}

function setup(versionOutput: string) {
  mock.reset();
  const projectDir = tempDir("vatra-proj-");
  writeFileSync(join(projectDir, "vatra.config.json"), "{}");
  mock.workspaceFolders = [
    { uri: Uri.file(projectDir), name: "proj", index: 0 },
  ];
  const cliPath = fakeCli(
    tempDir("vatra-bin-"),
    "vatra",
    cliScript(versionOutput),
  );
  mock.settings["vatra.cliPath"] = cliPath;
  const context = mockContext(join(__dirname, ".."));
  createRuntime(vscodeMock, context as never, {
    scheduler: new FakeScheduler(),
  });
  return context;
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 400));
  await flush(6);
}

function compatWarnings(): typeof mock.messages {
  return mock.messages.filter(
    (m) => m.kind === "warning" && m.text.includes("supports vatra"),
  );
}

test("compat_warning_once_per_session", async () => {
  setup("vatra 9.9.9 (engine 0123456789abcdef)");
  await settle();
  assert.equal(compatWarnings().length, 1);
  const warning = compatWarnings()[0];
  assert.ok(warning);
  assert.match(warning.text, /supports vatra >=0\.1\.0-preview\.9 <0\.2\.0/);
  assert.match(warning.text, /found 9\.9\.9/);
  assert.deepEqual(warning.items, ["Show Output", "Dismiss"]);

  // A later command resolves the CLI again; the warning must not repeat.
  const doctor = mock.commands.get("vatra.doctor");
  assert.ok(doctor);
  await doctor();
  await settle();
  assert.equal(compatWarnings().length, 1);
});

test("compat_ok_silent", async () => {
  setup("vatra 0.1.1-preview.3 (engine 0123456789abcdef)");
  await settle();
  assert.equal(compatWarnings().length, 0);
  assert.equal(
    mock.messages.filter((m) => m.kind === "warning").length,
    0,
    "no warning of any kind expected for an in-range CLI",
  );
});

test("compat_unparseable_version_warns_differently", async () => {
  setup("this is not a version");
  await settle();
  assert.equal(compatWarnings().length, 0);
  const warning = mock.messages.find(
    (m) => m.kind === "warning" && m.text.includes("could not parse"),
  );
  assert.ok(warning, "expected a distinct unparseable-version warning");
  assert.match(warning.text, /update @vatra-app\/cli/);
});
