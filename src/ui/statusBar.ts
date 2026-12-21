/**
 * Left-side status bar item reflecting the dev session state machine.
 * Text and click behaviour follow docs/architecture/cli-json-contract.md
 * states; all vscode access is injected.
 */

import type { SessionErrorInfo, SessionSnapshot } from "../core/session";
import type { VscodeModule } from "./facade";

export interface StatusBarDeps {
  vscode: VscodeModule;
}

const STATE_TEXT: Record<string, string> = {
  starting: "Starting…",
  building: "Building…",
  installing: "Installing…",
  launching: "Launching…",
  reloading: "Reloading…",
  stopping: "Stopping…",
};

/**
 * Wraps `window.createStatusBarItem(Left, 100)`. `update` maps a session
 * snapshot plus the current device label onto text/tooltip/command.
 */
export class VatraStatusBar {
  private readonly item: {
    text: string;
    tooltip?: unknown;
    command?: unknown;
    show(): void;
    hide(): void;
    dispose(): void;
  };

  constructor(deps: StatusBarDeps) {
    const vscode = deps.vscode;
    this.item = vscode.window.createStatusBarItem(
      vscode.StatusBarAlignment.Left,
      100,
    ) as typeof this.item;
    this.item.show();
  }

  /** Pushes the latest session snapshot to the status bar. */
  update(snapshot: SessionSnapshot, deviceLabel: string | null): void {
    const label = deviceLabel ?? "Choose device";
    let text: string;
    switch (snapshot.state) {
      case "idle":
        text = `$(device-mobile) ${label}`;
        break;
      case "running":
        text = snapshot.lastReload
          ? `$(check) ${label} · reloaded ${snapshot.lastReload.ms} ms`
          : `$(check) ${label} · running`;
        break;
      case "error":
        text = "$(error) Vatra error";
        break;
      default:
        text = `$(sync~spin) ${STATE_TEXT[snapshot.state] ?? snapshot.state}`;
        break;
    }
    this.item.text = text;
    this.item.tooltip = tooltipFor(snapshot.lastError);
    this.item.command =
      snapshot.state === "idle" ? "vatra.selectDevice" : "vatra.showOutput";
  }

  dispose(): void {
    this.item.dispose();
  }
}

function tooltipFor(error: SessionErrorInfo | null): string | undefined {
  if (error === null) {
    return undefined;
  }
  return error.fix ? `${error.message}\nFix: ${error.fix}` : error.message;
}
