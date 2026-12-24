import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { VatraEvent } from "../src/core/events";
import type { NdjsonSession, SpawnNdjsonOptions } from "../src/core/ndjson";
import type { CliInfo } from "../src/core/cli";
import type { Scheduler, VscodeModule } from "../src/ui/facade";
import * as mockVscodeModule from "./mocks/vscode";

/** The hand-written vscode mock cast to the facade type. */
export const vscodeMock = mockVscodeModule as unknown as VscodeModule;

/** Lets pending promise continuations run. */
export async function flush(times = 3): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

const packageRoot = join(__dirname, "..");

/** Reads a synced CLI fixture (test/fixtures/cli-events/<name>). */
export function fixtureLines(name: string): string[] {
  const path = join(packageRoot, "test", "fixtures", "cli-events", name);
  return readFileSync(path, "utf8").split("\n").filter((l) => l.length > 0);
}

/** Parses a fixture into contract events. */
export function fixtureEvents(name: string): VatraEvent[] {
  return fixtureLines(name).map((line) => JSON.parse(line) as VatraEvent);
}

/** Controllable scheduler for tests. */
export class FakeScheduler implements Scheduler {
  private nowMs = 0;
  private nextId = 1;
  private readonly timers = new Map<
    number,
    { at: number; cb: () => void; cleared: boolean }
  >();

  setTimeout(callback: () => void, ms: number): unknown {
    const id = this.nextId;
    this.nextId += 1;
    this.timers.set(id, { at: this.nowMs + ms, cb: callback, cleared: false });
    return id;
  }

  clearTimeout(handle: unknown): void {
    const entry = this.timers.get(handle as number);
    if (entry !== undefined) {
      entry.cleared = true;
    }
  }

  now(): number {
    return this.nowMs;
  }

  /** Advances the clock, firing due timers in order. */
  tick(ms: number): void {
    this.nowMs += ms;
    for (;;) {
      let next: { id: number; at: number; cb: () => void } | undefined;
      for (const [id, timer] of this.timers) {
        if (!timer.cleared && timer.at <= this.nowMs) {
          if (next === undefined || timer.at < next.at) {
            next = { id, at: timer.at, cb: timer.cb };
          }
        }
      }
      if (next === undefined) {
        return;
      }
      this.timers.delete(next.id);
      next.cb();
    }
  }
}

export interface FakeNdjsonSession extends NdjsonSession {
  stopped: boolean;
}

export interface RecordedSpawn {
  cli: CliInfo | string;
  args: string[];
  options: SpawnNdjsonOptions;
  session: FakeNdjsonSession;
}

/**
 * A spawnNdjson fake. `onStart` receives each spawned session's handlers so
 * tests can feed events; `exitCode` resolves `done`.
 */
export function fakeSpawn(
  onStart?: (recorded: RecordedSpawn) => void,
  exitCode: number | null = 0,
  immediateExit = false,
): {
  spawn: (
    cli: CliInfo | string,
    args: string[],
    options: SpawnNdjsonOptions,
  ) => NdjsonSession;
  calls: RecordedSpawn[];
} {
  const calls: RecordedSpawn[] = [];
  const spawn = (
    cli: CliInfo | string,
    args: string[],
    options: SpawnNdjsonOptions,
  ): NdjsonSession => {
    let resolveDone: (code: number | null) => void = () => {};
    const done = new Promise<number | null>((resolve) => {
      resolveDone = resolve;
    });
    if (immediateExit) {
      queueMicrotask(() => resolveDone(exitCode));
    }
    const session: FakeNdjsonSession = {
      stopped: false,
      done,
      stop: async () => {
        session.stopped = true;
        resolveDone(exitCode);
      },
    };
    const recorded: RecordedSpawn = { cli, args, options, session };
    calls.push(recorded);
    onStart?.(recorded);
    return session;
  };
  return { spawn, calls };
}

/** Fake CliInfo for tests that inject a resolver. */
export const FAKE_CLI: CliInfo = {
  path: "/fake/vatra",
  source: "setting",
  version: "0.1.1-preview.3",
  engineHash: "0123456789abcdef",
};

/** Creates a fresh temporary directory for a test. */
export function tempDir(prefix = "vatra-vscode-test-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** Writes an executable Node script to `path` and returns the path. */
export function writeExecutable(path: string, script: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `#!/usr/bin/env node\n${script}\n`);
  chmodSync(path, 0o755);
  return path;
}

/** Writes a fake `vatra` executable at `dir/name`. */
export function fakeCli(dir: string, name: string, script: string): string {
  return writeExecutable(join(dir, name), script);
}

/** Script body that answers `--version` and `doctor --json`. */
export function cliScript(
  doctorJson: unknown,
  version = "0.1.1-preview.3",
): string {
  return `const args = process.argv.slice(2);
if (args[0] === "--version") {
  console.log("vatra ${version} (engine 0123456789abcdef)");
  process.exit(0);
}
if (args[0] === "doctor" && args[1] === "--json") {
  console.log(${JSON.stringify(JSON.stringify(doctorJson))});
  process.exit(0);
}
process.exit(1);`;
}

/** Writes `<workspaceRoot>/node_modules/.bin/<name>` as a fake CLI. */
export function projectCli(
  workspaceRoot: string,
  script: string,
  name = "vatra",
): string {
  const binDir = join(workspaceRoot, "node_modules", ".bin");
  mkdirSync(binDir, { recursive: true });
  return writeExecutable(join(binDir, name), script);
}
