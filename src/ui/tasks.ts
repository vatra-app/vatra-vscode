/**
 * `vatra` TaskProvider: exposes dev/run/build/doctor as VS Code tasks with
 * ProcessExecution (argument arrays, never a shell).
 */

import { isSafeDeviceId } from "../core/validate";
import type { CliInfo } from "../core/cli";
import type { ProjectFolder } from "./projectFolder";
import type { VscodeModule } from "./facade";

export type VatraTaskCommand = "dev" | "run" | "build" | "doctor";

export interface VatraTaskDefinition {
  type: "vatra";
  command: VatraTaskCommand;
  release?: boolean;
  device?: string;
}

export interface TaskProviderDeps {
  vscode: VscodeModule;
  /** Resolves the project folder (multi-root aware). */
  resolveFolder: () => Promise<ProjectFolder | undefined>;
  /** Resolves the CLI for a folder. */
  resolveCli: (folder: ProjectFolder) => Promise<CliInfo>;
  /** Currently selected device id (serial or AVD), if any. */
  selectedDeviceId: () => string | undefined;
  /** Live `vatra.allAbis` / `vatra.bootTimeoutSeconds` settings. */
  allAbis: () => boolean;
  bootTimeoutSeconds: () => number;
}

interface TaskLike {
  definition: unknown;
}

const COMMANDS: readonly VatraTaskCommand[] = [
  "dev",
  "run",
  "build",
  "doctor",
];

function taskName(definition: VatraTaskDefinition): string {
  switch (definition.command) {
    case "dev":
      return "dev";
    case "run":
      return "run android";
    case "build":
      return definition.release === true
        ? "build android (release)"
        : "build android (debug)";
    case "doctor":
      return "doctor";
  }
}

function taskArgs(
  definition: VatraTaskDefinition,
  device: string | undefined,
  deps: TaskProviderDeps,
): string[] {
  const deviceArgs = device !== undefined ? ["--device", device] : [];
  switch (definition.command) {
    case "dev": {
      const args = ["dev", ...deviceArgs];
      if (deps.allAbis()) {
        args.push("--all-abis");
      }
      args.push("--boot-timeout", String(deps.bootTimeoutSeconds()));
      return args;
    }
    case "run":
      return ["run", "android", ...deviceArgs];
    case "build":
      return [
        "build",
        "android",
        ...(definition.release === true ? ["--release"] : []),
      ];
    case "doctor":
      return ["doctor"];
  }
}

/**
 * Provides `vatra.*` tasks. `provideTasks` lists the five standard tasks;
 * `resolveTask` validates the definition/device and fills in a
 * ProcessExecution pointing at the resolved CLI.
 */
export class VatraTaskProvider {
  constructor(private readonly deps: TaskProviderDeps) {}

  async provideTasks(): Promise<InstanceType<VscodeModule["Task"]>[]> {
    const folder = await this.deps.resolveFolder();
    if (folder === undefined) {
      return [];
    }
    const vscode = this.deps.vscode;
    const definitions: VatraTaskDefinition[] = [
      { type: "vatra", command: "dev" },
      { type: "vatra", command: "run" },
      { type: "vatra", command: "build", release: false },
      { type: "vatra", command: "build", release: true },
      { type: "vatra", command: "doctor" },
    ];
    return definitions.map(
      (definition) =>
        new vscode.Task(
          definition,
          vscode.TaskScope.Workspace,
          taskName(definition),
          "vatra",
          undefined,
        ) as InstanceType<VscodeModule["Task"]>,
    );
  }

  async resolveTask(
    task: TaskLike,
  ): Promise<InstanceType<VscodeModule["Task"]>> {
    const vscode = this.deps.vscode;
    const raw = task.definition;
    const definition =
      typeof raw === "object" && raw !== null
        ? (raw as Partial<VatraTaskDefinition>)
        : {};
    if (
      definition.type !== "vatra" ||
      definition.command === undefined ||
      !COMMANDS.includes(definition.command)
    ) {
      throw new Error(
        `unknown vatra task definition: ${JSON.stringify(raw)}`,
      );
    }
    const typed = definition as VatraTaskDefinition;
    const device = typed.device ?? this.deps.selectedDeviceId();
    if (device !== undefined && !isSafeDeviceId(device)) {
      throw new Error(`unsafe device id: ${JSON.stringify(device)}`);
    }
    const folder = await this.deps.resolveFolder();
    if (folder === undefined) {
      throw new Error("no Vatra project folder found (vatra.config.json missing)");
    }
    const cli = await this.deps.resolveCli(folder);
    const args = taskArgs(typed, device, this.deps);
    const execution = new vscode.ProcessExecution(cli.path, args, {
      cwd: folder.fsPath,
      env: { NO_COLOR: "1" },
    });
    const problemMatchers =
      typed.command === "build" ? ["$tsc"] : [];
    return new vscode.Task(
      typed,
      vscode.TaskScope.Workspace,
      taskName(typed),
      "vatra",
      execution,
      problemMatchers,
    ) as InstanceType<VscodeModule["Task"]>;
  }
}
