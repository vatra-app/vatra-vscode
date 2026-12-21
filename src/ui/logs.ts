/**
 * Live log streaming: runs `vatra logs --ndjson --device <id>` through the
 * shared NDJSON spawner and writes each `log` event to the "Vatra Logs"
 * LogOutputChannel using the method matching its level.
 */

import type { CliInfo } from "../core/cli";
import type { VatraEvent } from "../core/events";
import type { NdjsonSession, SpawnNdjsonOptions } from "../core/ndjson";
import type { SpawnFn } from "../core/session";
import { isSafeDeviceId } from "../core/validate";
import type { VscodeModule } from "./facade";

/** The LogOutputChannel surface used here (real or mock). */
export interface LogChannel {
  trace(text: string): void;
  debug(text: string): void;
  info(text: string): void;
  warn(text: string): void;
  error(text: string): void;
  appendLine(text: string): void;
  clear(): void;
  show(): void;
  dispose(): void;
}

type LogMethod = "trace" | "debug" | "info" | "warn" | "error";

const LEVEL_METHODS: Record<string, LogMethod> = {
  verbose: "trace",
  debug: "debug",
  info: "info",
  warn: "warn",
  error: "error",
};

export interface LogTarget {
  cli: CliInfo;
  /** Working directory for the child process. */
  cwd: string;
}

export interface LogFollowerDeps {
  vscode: VscodeModule;
  spawn: SpawnFn;
  /**
   * Resolves the CLI and working directory for a log stream; returns
   * undefined when no project folder/CLI is available.
   */
  resolveTarget: () => Promise<LogTarget | undefined>;
  channel: LogChannel;
}

/**
 * Owns at most one `vatra logs` child. `start` while running is a no-op;
 * `stop` awaits the child's exit.
 */
export class LogFollower {
  private handle: NdjsonSession | null = null;
  private starting = false;

  constructor(private readonly deps: LogFollowerDeps) {}

  get running(): boolean {
    return this.handle !== null || this.starting;
  }

  /** Starts streaming logs for `deviceId`; false when already running. */
  async start(deviceId: string): Promise<boolean> {
    if (this.running) {
      return false;
    }
    if (!isSafeDeviceId(deviceId)) {
      this.deps.channel.appendLine(
        `Vatra Logs: refused unsafe device id ${JSON.stringify(deviceId)}`,
      );
      return false;
    }
    this.starting = true;
    let target: LogTarget | undefined;
    try {
      target = await this.deps.resolveTarget();
    } catch (error) {
      this.starting = false;
      this.deps.channel.appendLine(
        `Vatra Logs: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
    if (target === undefined) {
      this.starting = false;
      this.deps.channel.appendLine(
        "Vatra Logs: no Vatra project folder or CLI available",
      );
      return false;
    }
    const args = ["logs", "--ndjson", "--device", deviceId];
    const options: SpawnNdjsonOptions = {
      cwd: target.cwd,
      onEvent: (event) => this.applyEvent(event),
      onStderr: (text) => this.deps.channel.appendLine(text),
      onRawLine: (line) => this.deps.channel.appendLine(`[vatra] ${line}`),
    };
    const handle = this.deps.spawn(target.cli, args, options);
    this.starting = false;
    this.handle = handle;
    void handle.done.then(() => {
      if (this.handle === handle) {
        this.handle = null;
      }
    });
    return true;
  }

  /** Stops the log stream and awaits the child's exit. */
  async stop(): Promise<void> {
    const handle = this.handle;
    if (handle === null) {
      return;
    }
    this.handle = null;
    await handle.stop();
  }

  /** Clears the channel content. */
  clear(): void {
    this.deps.channel.clear();
  }

  private applyEvent(event: VatraEvent): void {
    if (event.event !== "log") {
      return;
    }
    const level = typeof event.level === "string" ? event.level : "info";
    const method = LEVEL_METHODS[level] ?? "info";
    const tag = typeof event.tag === "string" ? event.tag : "Vatra";
    const message = typeof event.message === "string" ? event.message : "";
    this.deps.channel[method](`${tag}: ${message}`);
  }
}
