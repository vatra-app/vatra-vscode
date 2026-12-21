/**
 * Device picker QuickPick for `vatra.selectDevice` (and pre-start prompts).
 * Items are grouped with separators, blocked devices warn on pick, and the
 * title bar carries a Refresh button that reloads the list in place.
 */

import type { QuickPickItem, QuickPickItemKind } from "vscode";

import {
  deviceGroup,
  deviceIconId,
  deviceId,
  isSelectable,
  parseDevicesJson,
  stateText,
  type DeviceTarget,
} from "../core/devices";
import type { VscodeModule } from "./facade";
import type { ListDevicesResult } from "./devicesView";

export interface DevicePickerDeps {
  vscode: VscodeModule;
  listDevices: () => Promise<ListDevicesResult>;
  /** Invoked for "Run Doctor" on the empty-list message. */
  runDoctor?: () => void;
}

interface PickerItem extends QuickPickItem {
  target?: DeviceTarget;
}

const EMPTY_MESSAGE =
  "No devices found. Connect a phone with USB debugging or create an emulator.";

function blockedDetail(target: DeviceTarget): string {
  const id = deviceId(target) ?? target.label;
  if (target.state === "unauthorized") {
    return `unauthorized — accept the USB debugging prompt on the phone (${id})`;
  }
  return `${stateText(target.state)} — ${id}`;
}

function pickerItems(
  vscode: VscodeModule,
  targets: readonly DeviceTarget[],
): PickerItem[] {
  const items: PickerItem[] = [];
  const groups: Array<[ReturnType<typeof deviceGroup>, string]> = [
    ["connected", "Connected devices"],
    ["emulators", "Emulators"],
  ];
  for (const [id, label] of groups) {
    const members = targets.filter((t) => deviceGroup(t) === id);
    if (members.length === 0) {
      continue;
    }
    items.push({
      label,
      kind: vscode.QuickPickItemKind.Separator as QuickPickItemKind,
    });
    for (const target of members) {
      const selectable = isSelectable(target);
      items.push({
        label: `$(${deviceIconId(target)}) ${target.label}`,
        description: stateText(target.state),
        detail: selectable
          ? (deviceId(target) ?? target.label)
          : blockedDetail(target),
        target,
      });
    }
  }
  return items;
}

/**
 * Shows the device QuickPick. Resolves with the chosen selectable target,
 * or `undefined` when dismissed, when a blocked device is picked, or when
 * the list is empty (an information message with actions is shown instead).
 */
export function pickDevice(
  deps: DevicePickerDeps,
): Promise<DeviceTarget | undefined> {
  const vscode = deps.vscode;
  return new Promise<DeviceTarget | undefined>((resolvePromise) => {
    const quickPick = vscode.window.createQuickPick<PickerItem>();
    let settled = false;
    let suppressHide = false;
    const finish = (value: DeviceTarget | undefined) => {
      if (!settled) {
        settled = true;
        quickPick.dispose();
        resolvePromise(value);
      }
    };

    const showEmpty = async (reason: string | null) => {
      suppressHide = true;
      quickPick.hide();
      const message =
        reason === null ? EMPTY_MESSAGE : `Could not list devices — ${reason}`;
      const answer = await vscode.window.showInformationMessage(
        message,
        "Run Doctor",
        "Refresh",
      );
      if (settled) {
        return;
      }
      if (answer === "Run Doctor") {
        deps.runDoctor?.();
        finish(undefined);
      } else if (answer === "Refresh") {
        void pickDevice(deps).then(finish);
      } else {
        finish(undefined);
      }
    };

    const load = async () => {
      quickPick.busy = true;
      const result = await deps.listDevices();
      quickPick.busy = false;
      if (settled) {
        return;
      }
      const targets = result.ok ? parseDevicesJson(result.value) : [];
      if (!result.ok) {
        await showEmpty(result.reason);
        return;
      }
      if (targets.length === 0) {
        await showEmpty(null);
        return;
      }
      quickPick.items = pickerItems(vscode, targets);
    };

    quickPick.title = "Select a device";
    quickPick.placeholder = "Choose a phone or emulator";
    quickPick.buttons = [
      { iconPath: new vscode.ThemeIcon("refresh"), tooltip: "Refresh" },
    ];
    quickPick.onDidTriggerButton(() => {
      void load();
    });
    quickPick.onDidAccept(() => {
      const item = quickPick.selectedItems[0] ?? quickPick.activeItems[0];
      const target = item?.target;
      if (target === undefined) {
        finish(undefined);
        return;
      }
      if (!isSelectable(target)) {
        void vscode.window.showWarningMessage(
          `${target.label} is ${stateText(target.state)}. ${blockedDetail(target)}`,
        );
        finish(undefined);
        return;
      }
      finish(target);
    });
    quickPick.onDidHide(() => {
      if (!suppressHide) {
        finish(undefined);
      }
    });

    quickPick.show();
    void load();
  });
}
