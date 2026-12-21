/**
 * Picks the workspace folder that contains `vatra.config.json`.
 * With several candidates the user is asked once and the choice is
 * remembered in workspaceState.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";

import type { MementoLike, VscodeModule } from "./facade";

const REMEMBERED_KEY = "vatra.projectFolder";
const CONFIG_NAME = "vatra.config.json";

export interface ProjectFolder {
  /** workspaceState-persisted absolute path. */
  fsPath: string;
  /** Display name from the workspace folder. */
  name: string;
}

interface WorkspaceFolderLike {
  uri: { fsPath: string };
  name: string;
}

function hasConfig(fsPath: string): boolean {
  return existsSync(join(fsPath, CONFIG_NAME));
}

/**
 * Returns the project folder, or `undefined` when no folder contains a
 * `vatra.config.json`. With several candidates a QuickPick asks once and
 * the answer is stored under `vatra.projectFolder`.
 */
export async function resolveProjectFolder(
  vscode: VscodeModule,
  workspaceState: MementoLike,
): Promise<ProjectFolder | undefined> {
  const folders = (vscode.workspace.workspaceFolders ??
    []) as readonly WorkspaceFolderLike[];
  const candidates = folders.filter((folder) => hasConfig(folder.uri.fsPath));
  if (candidates.length === 0) {
    return undefined;
  }
  if (candidates.length === 1) {
    return { fsPath: candidates[0]!.uri.fsPath, name: candidates[0]!.name };
  }
  const remembered = workspaceState.get<string>(REMEMBERED_KEY);
  if (remembered !== undefined) {
    const match = candidates.find((f) => f.uri.fsPath === remembered);
    if (match !== undefined) {
      return { fsPath: match.uri.fsPath, name: match.name };
    }
  }
  const quickPick = vscode.window.createQuickPick<{
    label: string;
    description?: string;
    folder?: WorkspaceFolderLike;
  }>();
  quickPick.title = "Select a Vatra project";
  quickPick.placeholder = "Several folders contain vatra.config.json";
  quickPick.items = candidates.map((folder) => ({
    label: folder.name,
    description: folder.uri.fsPath,
    folder,
  }));
  const chosen = await new Promise<WorkspaceFolderLike | undefined>(
    (resolvePromise) => {
      quickPick.onDidAccept(() => {
        const item = quickPick.selectedItems[0] ?? quickPick.activeItems[0];
        quickPick.dispose();
        resolvePromise(item?.folder);
      });
      quickPick.onDidHide(() => resolvePromise(undefined));
      quickPick.show();
    },
  );
  if (chosen === undefined) {
    return undefined;
  }
  await workspaceState.update(REMEMBERED_KEY, chosen.uri.fsPath);
  return { fsPath: chosen.uri.fsPath, name: chosen.name };
}

/** True when any workspace folder contains a `vatra.config.json`. */
export function anyProjectFolder(vscode: VscodeModule): boolean {
  const folders = (vscode.workspace.workspaceFolders ??
    []) as readonly WorkspaceFolderLike[];
  return folders.some((folder) => hasConfig(folder.uri.fsPath));
}
