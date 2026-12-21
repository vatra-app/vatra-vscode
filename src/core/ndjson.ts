/**
 * NDJSON session streaming for `vatra --ndjson` commands.
 *
 * Lines are reassembled across chunk boundaries and CRLF endings; every
 * complete line is JSON.parse'd. Contract-shaped objects (`v === 1` with a
 * string `event`) go to `onEvent` — unknown event names are still delivered,
 * flagged with `unknown: true` for forward compatibility — and everything
 * else goes to `onRawLine`.
 */

import { execFile, spawn, type ChildProcess } from "node:child_process";

import { isKnownEvent, type VatraEvent } from "./events";
import type { CliInfo } from "./cli";

/** Handlers for {@link spawnNdjson}. */
export interface NdjsonHandlers {
  /** Called for every parsed line with `v === 1` and a string `event`. */
  onEvent: (event: VatraEvent) => void;
  /** Called with raw stderr chunks. */
  onStderr?: (text: string) => void;
  /** Called for stdout lines that are not contract events. */
  onRawLine?: (line: string) => void;
}

export interface SpawnNdjsonOptions extends NdjsonHandlers {
  cwd?: string;
  /** Injectable delay used by {@link NdjsonSession.stop}; tests record it. */
  sleep?: (ms: number) => Promise<void>;
}

/** A running NDJSON session. */
export interface NdjsonSession {
  /** Sends SIGINT, then SIGTERM after ~3 s, then SIGKILL after ~6 s. */
  stop(): Promise<void>;
  /** Resolves with the exit code, or null when killed by a signal/error. */
  done: Promise<number | null>;
}

const STOP_SIGINT_DELAY_MS = 3_000;
const STOP_SIGKILL_DELAY_MS = 3_000;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

/** Kills a child and its whole process tree (POSIX group / Windows taskkill). */
export function killProcessTree(child: ChildProcess): void {
  const pid = child.pid;
  if (pid === undefined) {
    return;
  }
  if (process.platform === "win32") {
    execFile("taskkill", ["/pid", String(pid), "/T", "/F"], () => {});
    return;
  }
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      child.kill("SIGTERM");
    } catch {
      // The process already exited.
    }
  }
}

/**
 * Spawns `vatra <args>` and streams its NDJSON stdout. The returned session
 * exposes `stop()` (SIGINT -> SIGTERM -> SIGKILL escalation, or `taskkill`
 * on Windows) and `done` (exit code, or null on signal/error).
 */
export function spawnNdjson(
  cli: CliInfo | string,
  args: string[],
  options: SpawnNdjsonOptions,
): NdjsonSession {
  const file = typeof cli === "string" ? cli : cli.path;
  const isWindows = process.platform === "win32";
  const child = spawn(file, args, {
    cwd: options.cwd,
    env: { ...process.env, NO_COLOR: "1" },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    detached: !isWindows,
  });
  const sleep = options.sleep ?? defaultSleep;

  let buffer = "";
  let closed = false;
  let stopping = false;

  const done = new Promise<number | null>((resolvePromise) => {
    child.on("error", () => {
      closed = true;
      resolvePromise(null);
    });
    child.on("close", (code) => {
      closed = true;
      resolvePromise(typeof code === "number" ? code : null);
    });
  });

  const handleLine = (line: string) => {
    if (line.length === 0) {
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      options.onRawLine?.(line);
      return;
    }
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      (parsed as { v?: unknown }).v === 1 &&
      typeof (parsed as { event?: unknown }).event === "string"
    ) {
      const record = parsed as Record<string, unknown>;
      const eventName = record.event as string;
      options.onEvent({
        ...(record as unknown as VatraEvent),
        unknown: !isKnownEvent(eventName),
      });
      return;
    }
    options.onRawLine?.(line);
  };

  const drain = (final: boolean) => {
    for (;;) {
      const newline = buffer.indexOf("\n");
      if (newline === -1) {
        break;
      }
      let line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (line.endsWith("\r")) {
        line = line.slice(0, -1);
      }
      handleLine(line);
    }
    if (final && buffer.length > 0) {
      let line = buffer;
      buffer = "";
      if (line.endsWith("\r")) {
        line = line.slice(0, -1);
      }
      handleLine(line);
    }
  };

  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    buffer += chunk;
    drain(false);
  });
  child.stdout?.on("end", () => drain(true));
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => options.onStderr?.(chunk));

  const signal = (name: NodeJS.Signals) => {
    try {
      child.kill(name);
    } catch {
      // The process already exited.
    }
  };

  const stop = async (): Promise<void> => {
    if (closed) {
      await done;
      return;
    }
    if (stopping) {
      await done;
      return;
    }
    stopping = true;
    if (isWindows) {
      const pid = child.pid;
      if (pid !== undefined) {
        await new Promise<void>((resolvePromise) => {
          execFile("taskkill", ["/pid", String(pid), "/T", "/F"], () =>
            resolvePromise(),
          );
        });
      }
      await done;
      return;
    }
    signal("SIGINT");
    await sleep(STOP_SIGINT_DELAY_MS);
    if (!closed) {
      signal("SIGTERM");
    }
    await sleep(STOP_SIGKILL_DELAY_MS);
    if (!closed) {
      signal("SIGKILL");
    }
    await done;
  };

  return { stop, done };
}
