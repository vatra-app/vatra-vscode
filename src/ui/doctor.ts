/**
 * `vatra.doctor` / `vatra.showOutput`: resolve the CLI, run
 * `doctor --json` and report the results in the "Vatra" output channel.
 * All vscode access is injected so the mock can drive it in tests.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  CliNotFoundError,
  resolveCli,
  runJson,
  type CliInfo,
} from "../core/cli";
import { satisfies } from "../core/semver";
import { firstBacktickCommand } from "./environmentView";
import type { ProjectFolder } from "./projectFolder";
import type { VscodeModule } from "./facade";

export interface OutputChannelLike {
  appendLine(text: string): void;
  append?(text: string): void;
  show(): void;
}

export interface DoctorDeps {
  vscode: VscodeModule;
  channel: OutputChannelLike;
  /** Resolves the project folder (multi-root aware). */
  resolveFolder: () => Promise<ProjectFolder | undefined>;
  /** Optional wrapper applied to every registered command (trust gate). */
  guard?: (
    fn: (...args: unknown[]) => unknown,
  ) => (...args: unknown[]) => unknown;
}

interface DoctorCheck {
  name: string;
  ok: boolean;
  level: string;
  value: string;
  fix: string | null;
}

function checkLabel(check: DoctorCheck): string {
  if (!check.ok) {
    return "FAIL";
  }
  return check.level === "warn" ? "WARN" : "PASS";
}

function firstBacktickedSegment(text: string): string | null {
  return firstBacktickCommand(text);
}

/** Reads `vatraCompatibleCli` from the extension's own package.json. */
export function compatibleCliRange(): string | null {
  try {
    const manifestPath = join(dirname(__filename), "..", "package.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      vatraCompatibleCli?: unknown;
    };
    return typeof manifest.vatraCompatibleCli === "string"
      ? manifest.vatraCompatibleCli
      : null;
  } catch {
    return null;
  }
}

async function warnIfIncompatibleCli(
  vscode: VscodeModule,
  cli: CliInfo,
): Promise<void> {
  const range = compatibleCliRange();
  if (range !== null && !satisfies(cli.version, range)) {
    await vscode.window.showWarningMessage(
      `Vatra CLI ${cli.version} is outside the supported range (${range})`,
    );
  }
}

async function runDoctor(deps: DoctorDeps): Promise<void> {
  const vscode = deps.vscode;
  const channel = deps.channel;
  const folder = await deps.resolveFolder();
  if (folder === undefined) {
    await vscode.window.showErrorMessage(
      "Vatra: no workspace folder with vatra.config.json is open",
    );
    return;
  }
  const config = vscode.workspace.getConfiguration("vatra");
  const settingPath = config.get<string>("cliPath", "");
  const timeoutSeconds = config.get<number>("commandTimeoutSeconds", 30);

  let cli: CliInfo;
  try {
    cli = await resolveCli({
      settingPath,
      workspaceRoot: folder.fsPath,
    });
  } catch (error) {
    if (error instanceof CliNotFoundError) {
      channel.appendLine(`FAIL cli: ${error.message}`);
      channel.show();
      await vscode.window.showErrorMessage(error.message);
      return;
    }
    throw error;
  }
  await warnIfIncompatibleCli(vscode, cli);

  const result = await runJson<DoctorCheck[]>(cli, ["doctor", "--json"], {
    cwd: folder.fsPath,
    timeoutMs: timeoutSeconds * 1000,
  });
  if (!result.ok) {
    channel.appendLine(
      `FAIL cli: 'vatra doctor --json' failed (exit ${result.exitCode ?? "unknown"}${result.timedOut ? ", timed out" : ""})`,
    );
    const detail = result.stderr.trim() || result.stdout.trim();
    if (detail.length > 0) {
      channel.appendLine(`  ${detail}`);
    }
    channel.show();
    await vscode.window.showErrorMessage(
      `Vatra: doctor failed${result.timedOut ? " (timed out)" : ""}`,
    );
    return;
  }

  const checks = Array.isArray(result.value) ? result.value : [];
  for (const check of checks) {
    channel.appendLine(`${checkLabel(check)} ${check.name}: ${check.value}`);
    if (check.fix) {
      channel.appendLine(`  Fix: ${check.fix}`);
    }
  }

  const failures = checks.filter((check) => !check.ok);
  if (failures.length === 0) {
    await vscode.window.showInformationMessage("Vatra environment looks good");
    return;
  }

  const fixWithCommand = failures
    .map((check) => check.fix)
    .find(
      (fix): fix is string =>
        typeof fix === "string" && firstBacktickedSegment(fix) !== null,
    );
  const buttons = fixWithCommand
    ? ["Show Output", "Copy fix command"]
    : ["Show Output"];
  const answer = await vscode.window.showErrorMessage(
    `Vatra: ${failures.length} problem(s) found`,
    ...buttons,
  );
  if (answer === "Show Output") {
    channel.show();
  } else if (answer === "Copy fix command" && fixWithCommand) {
    const segment = firstBacktickedSegment(fixWithCommand);
    if (segment !== null) {
      await vscode.env.clipboard.writeText(segment);
    }
  }
}

/** Registers `vatra.doctor` and `vatra.showOutput`; returns a disposable. */
export function registerDoctor(deps: DoctorDeps): {
  dispose(): void;
} {
  const vscode = deps.vscode;
  const channel = deps.channel;
  const wrap =
    deps.guard ??
    ((fn: (...args: unknown[]) => unknown) => fn);
  const disposables = [
    vscode.commands.registerCommand("vatra.doctor", wrap(() => runDoctor(deps))),
    vscode.commands.registerCommand("vatra.showOutput", wrap(() => channel.show())),
  ];
  return {
    dispose() {
      for (const disposable of disposables) {
        disposable.dispose();
      }
    },
  };
}
