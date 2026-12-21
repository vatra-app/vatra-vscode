/**
 * Environment tree view (`vatra.environment`): one item per `doctor --json`
 * check with level icons, fix tooltips and an inline "Copy fix command"
 * action when the fix contains a backticked command.
 */

import type { VscodeModule } from "./facade";

/** One `doctor --json` check as consumed by the view. */
export interface EnvCheck {
  name: string;
  ok: boolean;
  level: string;
  value: string;
  fix: string | null;
}

/** Result of one doctor run, reduced for the view. */
export type DoctorResult =
  | { ok: true; checks: EnvCheck[] }
  | { ok: false; reason: string };

export interface EnvironmentViewDeps {
  vscode: VscodeModule;
  /** Runs `vatra doctor --json`; process work stays in core/cli.ts. */
  runDoctor: () => Promise<DoctorResult>;
  /** Receives human-readable diagnostics (never popups). */
  output: { appendLine(text: string): void };
}

export type EnvNode =
  | { type: "check"; check: EnvCheck }
  | { type: "error"; reason: string };

/** First backticked segment of a fix string, or null. */
export function firstBacktickCommand(text: string | null | undefined): string | null {
  if (typeof text !== "string") {
    return null;
  }
  const match = text.match(/`([^`\n]+)`/);
  return match?.[1] ?? null;
}

const LEVEL_ICONS: Record<string, string> = {
  pass: "check",
  warn: "warning",
  info: "info",
  fail: "error",
};

type EmitterInstance = InstanceType<VscodeModule["EventEmitter"]>;
type TreeItemInstance = InstanceType<VscodeModule["TreeItem"]>;

/**
 * TreeDataProvider for the Environment view. Refresh requests coalesce:
 * a second trigger while a run is in flight joins it.
 */
export class EnvironmentView {
  private readonly emitter: EmitterInstance;
  private checks: EnvCheck[] = [];
  private loadError: string | null = null;
  private inFlight: Promise<void> | null = null;
  /** TreeItem → fix command, for the inline copy action. */
  private readonly fixByItem = new Map<TreeItemInstance, string>();

  constructor(private readonly deps: EnvironmentViewDeps) {
    this.emitter = new deps.vscode.EventEmitter<void>();
  }

  get onDidChangeTreeData(): EmitterInstance["event"] {
    return this.emitter.event;
  }

  getChildren(element?: EnvNode): EnvNode[] {
    void element;
    if (this.loadError !== null) {
      return [{ type: "error", reason: this.loadError }];
    }
    return this.checks.map((check) => ({ type: "check" as const, check }));
  }

  getTreeItem(node: EnvNode): TreeItemInstance {
    const vscode = this.deps.vscode;
    if (node.type === "error") {
      const item = new vscode.TreeItem(
        `Could not run doctor — ${node.reason}`,
      );
      item.iconPath = new vscode.ThemeIcon("error");
      item.contextValue = "vatra.env.error";
      return item;
    }
    const check = node.check;
    const item = new vscode.TreeItem(check.name);
    item.description = check.value;
    item.iconPath = new vscode.ThemeIcon(
      LEVEL_ICONS[check.level] ?? "info",
    );
    item.tooltip = check.fix ?? `${check.name}: ${check.value}`;
    const command = firstBacktickCommand(check.fix);
    if (command !== null) {
      item.contextValue = "vatra.env.fix";
      this.fixByItem.set(item, command);
    } else {
      item.contextValue = "vatra.env.item";
    }
    return item;
  }

  /** Runs `doctor --json`; in-flight requests are coalesced. */
  refresh(): Promise<void> {
    if (this.inFlight !== null) {
      return this.inFlight;
    }
    const run = this.doRefresh();
    this.inFlight = run;
    void run.finally(() => {
      if (this.inFlight === run) {
        this.inFlight = null;
      }
    });
    return run;
  }

  /**
   * Copies the fix command attached to a tree item. Returns false when the
   * item carries no backticked command.
   */
  async copyFix(item: unknown): Promise<boolean> {
    const command = this.fixByItem.get(item as TreeItemInstance);
    if (command === undefined) {
      return false;
    }
    await this.deps.vscode.env.clipboard.writeText(command);
    return true;
  }

  /** Stops pending work (called on deactivate). */
  dispose(): void {
    this.emitter.dispose();
    this.fixByItem.clear();
  }

  /** Current checks (for tests and diagnostics). */
  getChecks(): readonly EnvCheck[] {
    return this.checks;
  }

  private async doRefresh(): Promise<void> {
    let result: DoctorResult;
    try {
      result = await this.deps.runDoctor();
    } catch (error) {
      result = {
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
    this.fixByItem.clear();
    if (!result.ok) {
      this.loadError = result.reason;
      this.checks = [];
      this.deps.output.appendLine(`Could not run doctor — ${result.reason}`);
    } else {
      this.loadError = null;
      this.checks = result.checks;
    }
    this.emitter.fire(undefined);
  }
}
