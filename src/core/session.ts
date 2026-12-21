/**
 * Dev session state machine driven by `vatra dev --ndjson` events.
 *
 * The machine is pure: it consumes parsed {@link VatraEvent}s and exposes a
 * {@link SessionSnapshot}; all side effects (spawn, notifications, clocks)
 * are injected so tests can replay fixture NDJSON line by line.
 */

import type { NdjsonSession, SpawnNdjsonOptions } from "./ndjson";
import type { CliInfo } from "./cli";
import type { VatraEvent } from "./events";
import { isSafeDeviceId } from "./validate";

export type DevState =
  | "idle"
  | "starting"
  | "building"
  | "installing"
  | "launching"
  | "running"
  | "reloading"
  | "error"
  | "stopping";

export interface ReloadInfo {
  ms: number;
  generation: number;
}

export interface SessionErrorInfo {
  code: string;
  message: string;
  fix: string | null;
}

/** Immutable view of a session consumed by the status bar and commands. */
export interface SessionSnapshot {
  state: DevState;
  /** Label of the device selected by the CLI (`device.selected`). */
  deviceLabel: string | null;
  lastReload: ReloadInfo | null;
  lastError: SessionErrorInfo | null;
}

/** The subset of a device the session needs to build `--device`. */
export interface DeviceRef {
  serial: string | null;
  avd: string | null;
  label: string;
}

export type SpawnFn = (
  cli: CliInfo | string,
  args: string[],
  options: SpawnNdjsonOptions,
) => NdjsonSession;

export interface DevSessionDeps {
  /** Process spawner; defaults to the real `spawnNdjson` at the wiring layer. */
  spawn: SpawnFn;
  /** Resolves the CLI at start time (settings may change between runs). */
  resolveCli: () => Promise<CliInfo>;
  /** Working directory for the child process. */
  cwd: string;
  /** Wall clock for future timing needs; injectable. */
  clock?: { now(): number };
  /** Called for every NDJSON event after the state transition. */
  onEvent?: (event: VatraEvent) => void;
  /** Called with raw stderr chunks from the child. */
  onStderr?: (text: string) => void;
  /** Called for stdout lines that are not contract events. */
  onRawLine?: (line: string) => void;
  /** Called whenever the snapshot changes. */
  onStateChange?: (snapshot: SessionSnapshot) => void;
  /** Information-level messages (for example "already running"). */
  onInfo?: (message: string) => void;
}

export interface StartOptions {
  allAbis?: boolean;
  bootTimeoutSeconds?: number;
  /** Pass `--reinstall` (used by the "Restart (reinstall)" action). */
  reinstall?: boolean;
}

const BUILD_STEP_IDS: ReadonlySet<string> = new Set([
  "native",
  "gradle",
  "bundle",
]);

function idleSnapshot(): SessionSnapshot {
  return {
    state: "idle",
    deviceLabel: null,
    lastReload: null,
    lastError: null,
  };
}

function stringField(event: VatraEvent, key: string): string | null {
  const value = event[key];
  return typeof value === "string" ? value : null;
}

function numberField(event: VatraEvent, key: string): number | null {
  const value = event[key];
  return typeof value === "number" ? value : null;
}

/**
 * One `vatra dev --ndjson` session. Only one may be active; `start` while
 * active is a no-op reported through `onInfo`.
 */
export class DevSession {
  private snapshot: SessionSnapshot = idleSnapshot();
  private handle: NdjsonSession | null = null;
  private starting = false;

  constructor(private readonly deps: DevSessionDeps) {}

  get state(): SessionSnapshot {
    return this.snapshot;
  }

  private setState(patch: Partial<SessionSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.deps.onStateChange?.(this.snapshot);
  }

  private get active(): boolean {
    return this.handle !== null || this.starting;
  }

  /** Builds the exact argv for `vatra dev --ndjson`. */
  static devArgs(
    target: DeviceRef,
    options: StartOptions = {},
  ): string[] {
    const id = target.serial ?? target.avd;
    if (id === null || !isSafeDeviceId(id)) {
      throw new Error(`unsafe device id: ${JSON.stringify(id)}`);
    }
    const args = ["dev", "--ndjson", "--device", id];
    if (options.allAbis === true) {
      args.push("--all-abis");
    }
    if (options.bootTimeoutSeconds !== undefined) {
      args.push("--boot-timeout", String(options.bootTimeoutSeconds));
    }
    if (options.reinstall === true) {
      args.push("--reinstall");
    }
    return args;
  }

  /** Starts a dev session; a no-op (with a message) while one is active. */
  async start(target: DeviceRef, options: StartOptions = {}): Promise<void> {
    if (this.active || this.starting) {
      this.deps.onInfo?.("A Vatra dev session is already running.");
      return;
    }
    const id = target.serial ?? target.avd;
    if (id === null || !isSafeDeviceId(id)) {
      this.setState({
        state: "error",
        lastError: {
          code: "CONFIG_INVALID",
          message: `unsafe device id: ${JSON.stringify(id)}`,
          fix: null,
        },
      });
      return;
    }
    this.starting = true;
    let cli: CliInfo;
    try {
      cli = await this.deps.resolveCli();
    } catch (error) {
      this.starting = false;
      this.setState({
        state: "error",
        lastError: {
          code: "TOOL_MISSING",
          message: error instanceof Error ? error.message : String(error),
          fix: null,
        },
      });
      return;
    }
    const args = DevSession.devArgs(target, options);
    this.starting = false;
    this.setState({ state: "starting", lastError: null });
    const handle = this.deps.spawn(cli, args, {
      cwd: this.deps.cwd,
      onEvent: (event) => this.applyEvent(event),
      onStderr: (text) => this.deps.onStderr?.(text),
      onRawLine: (line) => this.deps.onRawLine?.(line),
    });
    this.handle = handle;
    void handle.done.then((code) => {
      if (this.handle === handle) {
        this.handle = null;
      }
      if (this.snapshot.state === "stopping") {
        this.setState({ state: "idle" });
      } else if (code === null && this.snapshot.state !== "idle") {
        this.setState({
          state: "error",
          lastError: {
            code: "INTERNAL",
            message: "the vatra dev process exited unexpectedly",
            fix: null,
          },
        });
      }
    });
  }

  /** Stops the session; resolves once the child has exited. */
  async stop(): Promise<void> {
    const handle = this.handle;
    if (handle === null) {
      if (this.snapshot.state !== "idle") {
        this.setState({ state: "idle" });
      }
      return;
    }
    this.setState({ state: "stopping" });
    await handle.stop();
    if (this.snapshot.state === "stopping") {
      this.setState({ state: "idle" });
    }
  }

  /** Applies one NDJSON event to the state machine, then notifies. */
  applyEvent(event: VatraEvent): void {
    switch (event.event) {
      case "dev.started":
        this.setState({ state: "starting" });
        break;
      case "device.selected": {
        const label = stringField(event, "label");
        if (label !== null) {
          this.setState({ deviceLabel: label });
        }
        break;
      }
      case "step.started": {
        const id = stringField(event, "id");
        if (id !== null && BUILD_STEP_IDS.has(id)) {
          this.setState({ state: "building" });
        } else if (id === "install") {
          this.setState({ state: "installing" });
        } else if (id === "launch") {
          this.setState({ state: "launching" });
        }
        break;
      }
      case "app.ready":
        this.setState({ state: "running" });
        break;
      case "reload.started":
        this.setState({ state: "reloading" });
        break;
      case "reload.finished": {
        const ms = numberField(event, "ms");
        const generation = numberField(event, "generation");
        const ok = event.ok === true;
        this.setState({
          state: "running",
          lastReload:
            ok && ms !== null && generation !== null
              ? { ms, generation }
              : this.snapshot.lastReload,
        });
        break;
      }
      case "error":
        this.setState({
          state: "error",
          lastError: {
            code: stringField(event, "code") ?? "INTERNAL",
            message:
              stringField(event, "message") ?? "unknown vatra error",
            fix: stringField(event, "fix"),
          },
        });
        break;
      case "session.ended":
        this.setState({ state: "idle" });
        break;
      default:
        break;
    }
    this.deps.onEvent?.(event);
  }
}

/**
 * One session per workspace folder. `stopAll` is used by `deactivate` and
 * awaits every child's exit.
 */
export class DevSessions {
  private readonly sessions = new Map<string, DevSession>();

  /** Returns the session for `key`, creating it on first use. */
  forFolder(key: string, deps: DevSessionDeps): DevSession {
    let session = this.sessions.get(key);
    if (session === undefined) {
      session = new DevSession(deps);
      this.sessions.set(key, session);
    }
    return session;
  }

  get(key: string): DevSession | undefined {
    return this.sessions.get(key);
  }

  /** Stops every live session and waits for all children to exit. */
  async stopAll(): Promise<void> {
    await Promise.all([...this.sessions.values()].map((s) => s.stop()));
  }
}
