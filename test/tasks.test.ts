import assert from "node:assert/strict";
import test from "node:test";

import { VatraTaskProvider, type VatraTaskDefinition } from "../src/ui/tasks";
import { FAKE_CLI, vscodeMock } from "./helpers";
import { mock } from "./mocks/vscode";

const PROJECT = { fsPath: "/tmp/vatra-project", name: "proj" };

function makeProvider(overrides: {
  selectedDeviceId?: () => string | undefined;
  allAbis?: () => boolean;
  bootTimeoutSeconds?: () => number;
}): VatraTaskProvider {
  return new VatraTaskProvider({
    vscode: vscodeMock,
    resolveFolder: async () => PROJECT,
    resolveCli: async () => FAKE_CLI,
    selectedDeviceId: overrides.selectedDeviceId ?? (() => undefined),
    allAbis: overrides.allAbis ?? (() => false),
    bootTimeoutSeconds: overrides.bootTimeoutSeconds ?? (() => 120),
  });
}

interface ResolvedTask {
  definition: VatraTaskDefinition;
  name: string;
  execution?: { process: string; args: string[]; options?: { cwd?: string } };
  problemMatchers?: unknown;
}

test("task_provider_definitions_and_resolve_validation", async () => {
  mock.reset();
  const provider = makeProvider({ selectedDeviceId: () => "SER1" });
  const tasks = (await provider.provideTasks()) as unknown as ResolvedTask[];
  assert.equal(tasks.length, 5);
  const commands = tasks.map((t) => t.definition.command).sort();
  assert.deepEqual(commands, ["build", "build", "dev", "doctor", "run"]);

  const buildTask = tasks.find(
    (t) => t.definition.command === "build" && t.definition.release === false,
  );
  assert.ok(buildTask);
  const resolved = (await provider.resolveTask(buildTask)) as unknown as ResolvedTask;
  assert.deepEqual(resolved.execution?.args, ["build", "android"]);
  assert.equal(resolved.execution?.process, FAKE_CLI.path);
  assert.equal(resolved.execution?.options?.cwd, PROJECT.fsPath);
  assert.deepEqual(resolved.problemMatchers, ["$tsc"]);

  const devTask = tasks.find((t) => t.definition.command === "dev");
  assert.ok(devTask);
  const resolvedDev = (await provider.resolveTask(devTask)) as unknown as ResolvedTask;
  assert.deepEqual(resolvedDev.execution?.args, [
    "dev",
    "--device",
    "SER1",
    "--boot-timeout",
    "120",
  ]);
  assert.deepEqual(resolvedDev.problemMatchers, []);

  const releaseTask = tasks.find(
    (t) => t.definition.command === "build" && t.definition.release === true,
  );
  assert.ok(releaseTask);
  const resolvedRelease = (await provider.resolveTask(releaseTask)) as unknown as ResolvedTask;
  assert.deepEqual(resolvedRelease.execution?.args, [
    "build",
    "android",
    "--release",
  ]);

  await assert.rejects(
    provider.resolveTask({ definition: { type: "vatra", command: "explode" } }),
    /unknown vatra task/,
  );
  await assert.rejects(
    provider.resolveTask({
      definition: { type: "vatra", command: "run", device: "a;b" },
    }),
    /unsafe device id/,
  );
});

test("task_provider_uses_definition_device_and_flags", async () => {
  mock.reset();
  const provider = makeProvider({
    allAbis: () => true,
    bootTimeoutSeconds: () => 60,
  });
  const resolved = (await provider.resolveTask({
    definition: { type: "vatra", command: "dev", device: "AVD1" },
  })) as unknown as ResolvedTask;
  assert.deepEqual(resolved.execution?.args, [
    "dev",
    "--device",
    "AVD1",
    "--all-abis",
    "--boot-timeout",
    "60",
  ]);
});
