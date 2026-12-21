import * as vscode from "vscode";

import { createRuntime, type Runtime } from "./ui/runtime";

// The activated runtime is held here because `deactivate()` receives no
// arguments; VS Code guarantees both run in the same extension host.
let runtime: Runtime | undefined;

export function activate(context: vscode.ExtensionContext): void {
  runtime = createRuntime(vscode, context);
  context.subscriptions.push(runtime.disposable);
}

export async function deactivate(): Promise<void> {
  const active = runtime;
  runtime = undefined;
  if (active !== undefined) {
    await active.deactivate();
  }
}
