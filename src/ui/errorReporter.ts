/**
 * Maps `error` NDJSON events to deduplicated notifications.
 *
 * One notification per error code per session, suppressed for 10 s after
 * the previous one with the same code. Button sets are fixed per code and
 * dispatch to injected actions — nothing is executed implicitly.
 */

import type { VatraEvent } from "../core/events";
import type { Scheduler, VscodeModule } from "./facade";

export interface ErrorReporterActions {
  chooseDevice: () => void;
  runDoctor: () => void;
  showOutput: () => void;
  openConfig: () => void;
  /** Runs the dev session again with `--reinstall`. */
  restartReinstall: () => void;
}

export interface ErrorReporterDeps {
  vscode: VscodeModule;
  scheduler: Scheduler;
  actions: ErrorReporterActions;
  /** Dedup window; defaults to 10 s. */
  dedupMs?: number;
}

const DEDUP_MS = 10_000;

function buttonsFor(code: string): string[] {
  switch (code) {
    case "AMBIGUOUS_DEVICE":
    case "NO_DEVICE":
    case "UNAUTHORIZED":
      return ["Choose Device", "Run Doctor"];
    case "BUILD_FAILED":
    case "INSTALL_FAILED":
    case "ADB_UNAVAILABLE":
      return ["Show Output", "Run Doctor"];
    case "TOOL_MISSING":
    case "CONFIG_INVALID":
      return ["Run Doctor", "Open Config"];
    case "ACTIVITY_MISSING":
    case "RELOAD_UNCONFIRMED":
    case "APP_CRASHED":
      return ["Show Output", "Restart (reinstall)"];
    default:
      return ["Show Output"];
  }
}

/** Reports contract `error` events; all other events are ignored. */
export class ErrorReporter {
  private readonly lastShown = new Map<string, number>();
  private readonly dedupMs: number;

  constructor(private readonly deps: ErrorReporterDeps) {
    this.dedupMs = deps.dedupMs ?? DEDUP_MS;
  }

  /** Handles one event; returns true when it was an error event. */
  report(event: VatraEvent): boolean {
    if (event.event !== "error") {
      return false;
    }
    const code = typeof event.code === "string" ? event.code : "INTERNAL";
    const now = this.deps.scheduler.now();
    const previous = this.lastShown.get(code);
    if (previous !== undefined && now - previous < this.dedupMs) {
      return true;
    }
    this.lastShown.set(code, now);
    const message =
      typeof event.message === "string" ? event.message : "unknown error";
    const fix = typeof event.fix === "string" ? event.fix : null;
    const text = fix ? `${message}\nFix: ${fix}` : message;
    const buttons = buttonsFor(code);
    void this.deps.vscode.window
      .showErrorMessage(`Vatra: ${text}`, ...buttons)
      .then((answer) => {
        switch (answer) {
          case "Choose Device":
            this.deps.actions.chooseDevice();
            break;
          case "Run Doctor":
            this.deps.actions.runDoctor();
            break;
          case "Show Output":
            this.deps.actions.showOutput();
            break;
          case "Open Config":
            this.deps.actions.openConfig();
            break;
          case "Restart (reinstall)":
            this.deps.actions.restartReinstall();
            break;
          default:
            break;
        }
      });
    return true;
  }

  /** Clears dedup state (for example when a session ends). */
  reset(): void {
    this.lastShown.clear();
  }
}
