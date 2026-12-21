/**
 * Devices tree view (`vatra.devices`): Connected / Emulators groups fed by
 * `vatra devices --json`, persisted selection, visibility-gated refresh.
 */

import {
  deviceGroup,
  deviceIconId,
  deviceId,
  isSelectable,
  parseDevicesJson,
  sortTargets,
  stateText,
  type DeviceGroupId,
  type DeviceTarget,
} from "../core/devices";
import type { MementoLike, Scheduler, VscodeModule } from "./facade";

const SELECTION_KEY = "vatra.device";
const GROUP_LABELS: Record<DeviceGroupId, string> = {
  connected: "Connected",
  emulators: "Emulators",
};

/** The persisted device selection stored in workspaceState. */
export interface DeviceSelection {
  serial: string | null;
  avd: string | null;
  label: string;
}

/** Result of one `devices --json` call, already reduced to a reason string. */
export type ListDevicesResult =
  | { ok: true; value: unknown }
  | { ok: false; reason: string };

export interface DevicesViewDeps {
  vscode: VscodeModule;
  /** Runs `vatra devices --json`; process work stays in core/cli.ts. */
  listDevices: () => Promise<ListDevicesResult>;
  workspaceState: MementoLike;
  /** Receives human-readable diagnostics (never popups). */
  output: { appendLine(text: string): void };
  scheduler: Scheduler;
  /** Live `vatra.deviceRefreshSeconds` setting in milliseconds. */
  refreshIntervalMs: () => number;
  /** Fired after the selection changes (status bar, sessions). */
  onSelectionChanged?: (selection: DeviceSelection | undefined) => void;
  /** Fired after every successful device listing. */
  onDevicesChanged?: (targets: readonly DeviceTarget[]) => void;
}

export type DeviceNode =
  | { type: "group"; id: DeviceGroupId }
  | { type: "device"; target: DeviceTarget }
  | { type: "error"; reason: string };

interface GroupNode {
  type: "group";
  id: DeviceGroupId;
}

function isGroupNode(node: DeviceNode): node is GroupNode {
  return node.type === "group";
}

type EmitterInstance = InstanceType<VscodeModule["EventEmitter"]>;

/**
 * TreeDataProvider plus refresh/selection policy for the Devices view.
 * All vscode access goes through the injected module.
 */
export class DevicesView {
  private readonly emitter: EmitterInstance;
  private targets: DeviceTarget[] = [];
  private loadError: string | null = null;
  private selection: DeviceSelection | undefined;
  private visible = false;
  private refreshTimer: unknown = null;
  private inFlight: Promise<void> | null = null;

  constructor(private readonly deps: DevicesViewDeps) {
    this.emitter = new deps.vscode.EventEmitter<void>();
    const stored = deps.workspaceState.get<DeviceSelection>(SELECTION_KEY);
    if (
      stored !== undefined &&
      typeof stored === "object" &&
      typeof stored.label === "string"
    ) {
      this.selection = {
        serial: typeof stored.serial === "string" ? stored.serial : null,
        avd: typeof stored.avd === "string" ? stored.avd : null,
        label: stored.label,
      };
    }
  }

  get onDidChangeTreeData(): EmitterInstance["event"] {
    return this.emitter.event;
  }

  /** Element → children. Roots are the non-empty groups. */
  getChildren(element?: DeviceNode): DeviceNode[] {
    if (element === undefined) {
      if (this.loadError !== null) {
        return [{ type: "error", reason: this.loadError }];
      }
      const groups: DeviceNode[] = [];
      for (const id of ["connected", "emulators"] as const) {
        if (this.targets.some((t) => deviceGroup(t) === id)) {
          groups.push({ type: "group", id });
        }
      }
      return groups;
    }
    if (isGroupNode(element)) {
      return sortTargets(this.targets)
        .filter((t) => deviceGroup(t) === element.id)
        .map((target) => ({ type: "device" as const, target }));
    }
    return [];
  }

  getTreeItem(node: DeviceNode): InstanceType<VscodeModule["TreeItem"]> {
    const vscode = this.deps.vscode;
    if (isGroupNode(node)) {
      const item = new vscode.TreeItem(GROUP_LABELS[node.id]);
      item.collapsibleState = vscode.TreeItemCollapsibleState.Collapsed;
      item.contextValue = "vatra.deviceGroup";
      return item;
    }
    if (node.type === "error") {
      const item = new vscode.TreeItem(`Could not list devices — ${node.reason}`);
      item.iconPath = new vscode.ThemeIcon("error");
      item.contextValue = "vatra.device.error";
      return item;
    }
    const target = node.target;
    const selectable = isSelectable(target);
    const item = new vscode.TreeItem(target.label);
    const selected = this.isSelected(target);
    item.description = `${selected ? "$(check) " : ""}${stateText(target.state)}`;
    item.iconPath = new vscode.ThemeIcon(deviceIconId(target));
    item.tooltip = `${target.detail}\n${deviceId(target) ?? target.label}`;
    item.contextValue = selectable
      ? "vatra.device.ready"
      : "vatra.device.blocked";
    return item;
  }

  /** Current persisted selection, if any. */
  getSelection(): DeviceSelection | undefined {
    return this.selection;
  }

  /** Persists a selection (or clears it with `undefined`). */
  async setSelection(selection: DeviceSelection | undefined): Promise<void> {
    this.selection = selection;
    await this.deps.workspaceState.update(SELECTION_KEY, selection);
    this.deps.onSelectionChanged?.(selection);
    this.emitter.fire(undefined);
  }

  /** Selects a target from the tree/picker; blocked targets are ignored. */
  async selectTarget(target: DeviceTarget): Promise<boolean> {
    if (!isSelectable(target)) {
      return false;
    }
    await this.setSelection({
      serial: target.serial,
      avd: target.avd,
      label: target.label,
    });
    return true;
  }

  /** Current device list (for pickers and commands). */
  getTargets(): readonly DeviceTarget[] {
    return this.targets;
  }

  /**
   * Refresh entry point: requests arriving while a refresh is in flight
   * join that refresh — they never start a second concurrent run.
   */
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

  /** Visibility hook wired to the TreeView's onDidChangeVisibility. */
  setVisible(visible: boolean): void {
    if (visible === this.visible) {
      return;
    }
    this.visible = visible;
    if (visible) {
      void this.refresh();
      this.armTimer();
    } else {
      this.disarmTimer();
    }
  }

  /** Stops the periodic refresh (called on dispose). */
  dispose(): void {
    this.disarmTimer();
    this.emitter.dispose();
  }

  private isSelected(target: DeviceTarget): boolean {
    if (this.selection === undefined) {
      return false;
    }
    const id = deviceId(target);
    const selectedId = this.selection.serial ?? this.selection.avd;
    return id !== null && id === selectedId;
  }

  private async doRefresh(): Promise<void> {
    let result: ListDevicesResult;
    try {
      result = await this.deps.listDevices();
    } catch (error) {
      result = {
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
    if (!result.ok) {
      this.loadError = result.reason;
      this.targets = [];
      this.deps.output.appendLine(`Could not list devices — ${result.reason}`);
    } else {
      this.loadError = null;
      this.targets = parseDevicesJson(result.value);
      this.deps.onDevicesChanged?.(this.targets);
    }
    this.emitter.fire(undefined);
  }

  private armTimer(): void {
    this.disarmTimer();
    const schedule = () => {
      const ms = Math.max(1, this.deps.refreshIntervalMs());
      this.refreshTimer = this.deps.scheduler.setTimeout(() => {
        this.refreshTimer = null;
        void this.refresh().finally(() => {
          if (this.visible) {
            schedule();
          }
        });
      }, ms);
    };
    schedule();
  }

  private disarmTimer(): void {
    if (this.refreshTimer !== null) {
      this.deps.scheduler.clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
  }
}
