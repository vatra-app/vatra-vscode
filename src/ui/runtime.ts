/**
 * Composition root: wires the injected `vscode` module, the workspace
 * state, the CLI bridge and every UI class into the registered commands,
 * views, tasks and status bar. `extension.ts` only calls this.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";

import type { ExtensionContext } from "vscode";

import {
  CliNotFoundError,
  CliVersionError,
  resolveCli,
  runJson,
  spawnNdjson,
  type CliInfo,
} from "../core/cli";
import { satisfies } from "../core/semver";
import type { VatraEvent } from "../core/events";
import {
  DevSessions,
  type DeviceRef,
  type SessionSnapshot,
  type SpawnFn,
} from "../core/session";
import {
  compatibleCliRange,
  registerDoctor,
  type OutputChannelLike,
} from "./doctor";
import { pickDevice } from "./devicePicker";
import { DevicesView, type ListDevicesResult } from "./devicesView";
import { ErrorReporter } from "./errorReporter";
import {
  EnvironmentView,
  type DoctorResult,
  type EnvCheck,
} from "./environmentView";
import { realScheduler, type MementoLike, type VscodeModule } from "./facade";
import { LogFollower, type LogChannel, type LogTarget } from "./logs";
import { anyProjectFolder, resolveProjectFolder, type ProjectFolder } from "./projectFolder";
import { VatraStatusBar } from "./statusBar";
import { VatraTaskProvider } from "./tasks";

const DEV_RUNNING_STATES: ReadonlySet<string> = new Set([
  "starting",
  "building",
  "installing",
  "launching",
  "running",
  "reloading",
  "stopping",
]);

class MemoryMemento implements MementoLike {
  private readonly store = new Map<string, unknown>();
  get<T>(key: string, defaultValue?: T): T | undefined {
    const value = this.store.get(key);
    return value === undefined ? defaultValue : (value as T);
  }
  update(key: string, value: unknown): Thenable<void> {
    if (value === undefined) {
      this.store.delete(key);
    } else {
      this.store.set(key, value);
    }
    return Promise.resolve();
  }
}

export interface Runtime {
  /** Everything to dispose on deactivate. */
  readonly disposable: { dispose(): void };
  /** Stops every dev session and awaits child exit. */
  deactivate(): Promise<void>;
}

function shortReason(result: {
  exitCode: number | null;
  timedOut: boolean;
}): string {
  if (result.timedOut) {
    return "timed out";
  }
  return `exit ${result.exitCode ?? "unknown"}`;
}

export interface RuntimeOverrides {
  /** Test hook: replaces the NDJSON process spawner. */
  spawn?: SpawnFn;
  /** Test hook: replaces the timer/clock source. */
  scheduler?: ReturnType<typeof realScheduler>;
}

export function createRuntime(
  vscode: VscodeModule,
  context: ExtensionContext,
  overrides: RuntimeOverrides = {},
): Runtime {
  const scheduler = overrides.scheduler ?? realScheduler();
  const channel = vscode.window.createOutputChannel(
    "Vatra",
  ) as OutputChannelLike & { append(text: string): void };
  const workspaceState: MementoLike =
    (context.workspaceState as MementoLike | undefined) ?? new MemoryMemento();
  const config = () => vscode.workspace.getConfiguration("vatra");
  const disposables: { dispose(): void }[] = [];
  const logsChannel = vscode.window.createOutputChannel("Vatra Logs", {
    log: true,
  }) as unknown as LogChannel;

  const setContext = (key: string, value: unknown) => {
    void vscode.commands.executeCommand("setContext", key, value);
  };

  const projectFolder = () => resolveProjectFolder(vscode, workspaceState);
  const firstFolder = (): ProjectFolder | undefined => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    return folder === undefined
      ? undefined
      : { fsPath: folder.uri.fsPath, name: folder.name };
  };
  const doctorFolder = async () =>
    (await projectFolder()) ?? firstFolder();

  const cliSetting = () => config().get<string>("cliPath", "");
  const commandTimeoutMs = () =>
    config().get<number>("commandTimeoutSeconds", 30) * 1000;
  const allAbis = () => config().get<boolean>("allAbis", false);
  const bootTimeoutSeconds = () =>
    config().get<number>("bootTimeoutSeconds", 120);
  const refreshIntervalMs = () =>
    config().get<number>("deviceRefreshSeconds", 5) * 1000;

  const resolveCliFor = (folder: ProjectFolder): Promise<CliInfo> =>
    resolveCli({ settingPath: cliSetting(), workspaceRoot: folder.fsPath });

  const listDevicesFor = async (
    folder: ProjectFolder,
  ): Promise<ListDevicesResult> => {
    try {
      const cli = await resolveCliFor(folder);
      const result = await runJson<unknown>(cli, ["devices", "--json"], {
        cwd: folder.fsPath,
        timeoutMs: commandTimeoutMs(),
      });
      if (result.ok) {
        return { ok: true, value: result.value };
      }
      return { ok: false, reason: `vatra devices failed (${shortReason(result)})` };
    } catch (error) {
      if (error instanceof CliNotFoundError) {
        return { ok: false, reason: "vatra CLI not found" };
      }
      return {
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  };

  const listDevices = async (): Promise<ListDevicesResult> => {
    const folder = await projectFolder();
    if (folder === undefined) {
      return { ok: false, reason: "no Vatra project folder" };
    }
    return listDevicesFor(folder);
  };

  // -- status bar + error reporter -------------------------------------

  const statusBar = new VatraStatusBar({ vscode });
  let lastSnapshot: SessionSnapshot | null = null;
  let currentLabel: string | null = null;

  const pushStatus = () => {
    statusBar.update(
      lastSnapshot ?? {
        state: "idle",
        deviceLabel: null,
        lastReload: null,
        lastError: null,
      },
      currentLabel,
    );
  };

  const sessions = new DevSessions();

  const errorReporter = new ErrorReporter({
    vscode,
    scheduler,
    actions: {
      chooseDevice: () => void vscode.commands.executeCommand("vatra.selectDevice"),
      runDoctor: () => void vscode.commands.executeCommand("vatra.doctor"),
      showOutput: () => channel.show(),
      openConfig: () => void vscode.commands.executeCommand("vatra.openConfig"),
      restartReinstall: () => void restartSession(true),
    },
  });

  // -- shared NDJSON event pipeline --------------------------------------

  const pipeline = {
    onEvent(event: VatraEvent): void {
      if (event.event === "log") {
        const level = typeof event.level === "string" ? event.level : "info";
        const tag = typeof event.tag === "string" ? event.tag : "Vatra";
        const message =
          typeof event.message === "string" ? event.message : "";
        channel.appendLine(`${level} ${tag}: ${message}`);
        return;
      }
      if (event.event === "session.ended") {
        errorReporter.reset();
        return;
      }
      errorReporter.report(event);
    },
    onStderr(text: string): void {
      channel.append(text);
    },
    onRawLine(line: string): void {
      channel.appendLine(`[vatra] ${line}`);
    },
  };

  const spawnImpl = overrides.spawn ?? spawnNdjson;
  const sessionFor = (folder: ProjectFolder) =>
    sessions.forFolder(folder.fsPath, {
      spawn: spawnImpl,
      resolveCli: () => resolveCliFor(folder),
      cwd: folder.fsPath,
      clock: { now: () => scheduler.now() },
      onEvent: (event) => pipeline.onEvent(event),
      onStderr: (text) => pipeline.onStderr(text),
      onRawLine: (line) => pipeline.onRawLine(line),
      onInfo: (message) =>
        void vscode.window.showInformationMessage(`Vatra: ${message}`),
      onStateChange: (snapshot) => {
        lastSnapshot = snapshot;
        setContext("vatra.devRunning", DEV_RUNNING_STATES.has(snapshot.state));
        pushStatus();
        syncLogs(snapshot.state);
      },
    });

  // -- devices view --------------------------------------------------------

  const devicesView = new DevicesView({
    vscode,
    listDevices,
    workspaceState,
    output: channel,
    scheduler,
    refreshIntervalMs,
    onSelectionChanged: (selection) => {
      currentLabel = selection?.label ?? null;
      pushStatus();
    },
  });
  const treeView = vscode.window.createTreeView("vatra.devices", {
    treeDataProvider: devicesView,
  });
  disposables.push(treeView);
  disposables.push(
    treeView.onDidChangeVisibility((event) => devicesView.setVisible(event.visible)),
  );
  devicesView.setVisible(treeView.visible);
  void devicesView.refresh();

  // -- live logs ---------------------------------------------------------

  const logTarget = async (): Promise<LogTarget | undefined> => {
    const folder = await projectFolder();
    if (folder === undefined) {
      return undefined;
    }
    try {
      return { cli: await resolveCliFor(folder), cwd: folder.fsPath };
    } catch (error) {
      if (error instanceof CliNotFoundError) {
        return undefined;
      }
      throw error;
    }
  };

  const logFollower = new LogFollower({
    vscode,
    spawn: spawnImpl,
    resolveTarget: logTarget,
    channel: logsChannel,
  });
  disposables.push({ dispose: () => void logFollower.stop() });
  disposables.push({ dispose: () => logsChannel.dispose() });

  /** Starts/stops log streaming as the dev session comes and goes. */
  const syncLogs = (state: string) => {
    if (state === "running") {
      if (config().get<boolean>("logs.autoStart", true)) {
        const selection = devicesView.getSelection();
        const id = selection?.serial ?? selection?.avd ?? null;
        if (id !== null) {
          void logFollower.start(id);
        }
      }
      return;
    }
    if (state === "idle" || state === "error" || state === "stopping") {
      void logFollower.stop();
    }
  };

  const startLogs = async () => {
    const selection = await requireSelection();
    if (selection === undefined) {
      return;
    }
    const id = selection.serial ?? selection.avd;
    if (id !== null) {
      await logFollower.start(id);
    }
  };

  // -- environment view ----------------------------------------------------

  const isEnvCheck = (value: unknown): value is EnvCheck =>
    typeof value === "object" &&
    value !== null &&
    typeof (value as { name?: unknown }).name === "string";

  const runDoctorChecks = async (): Promise<DoctorResult> => {
    const folder = await doctorFolder();
    if (folder === undefined) {
      return { ok: false, reason: "no Vatra project folder" };
    }
    try {
      const cli = await resolveCliFor(folder);
      const result = await runJson<unknown>(cli, ["doctor", "--json"], {
        cwd: folder.fsPath,
        timeoutMs: commandTimeoutMs(),
      });
      if (!result.ok) {
        return {
          ok: false,
          reason: `vatra doctor failed (${shortReason(result)})`,
        };
      }
      const checks = Array.isArray(result.value) ? result.value : [];
      return {
        ok: true,
        checks: checks.filter(isEnvCheck).map((check) => ({
          name: check.name,
          ok: check.ok === true,
          level: typeof check.level === "string" ? check.level : "info",
          value: typeof check.value === "string" ? check.value : "",
          fix: typeof check.fix === "string" ? check.fix : null,
        })),
      };
    } catch (error) {
      if (error instanceof CliNotFoundError) {
        return { ok: false, reason: "vatra CLI not found" };
      }
      return {
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  };

  const environmentView = new EnvironmentView({
    vscode,
    runDoctor: runDoctorChecks,
    output: channel,
  });
  const environmentTree = vscode.window.createTreeView("vatra.environment", {
    treeDataProvider: environmentView,
  });
  disposables.push(environmentTree);
  let environmentLoaded = false;
  const ensureEnvironment = () => {
    if (!environmentLoaded) {
      environmentLoaded = true;
      void environmentView.refresh();
    }
  };
  if (environmentTree.visible) {
    ensureEnvironment();
  }
  disposables.push(
    environmentTree.onDidChangeVisibility((event) => {
      if (event.visible) {
        ensureEnvironment();
      }
    }),
  );
  disposables.push(environmentView);

  // -- helpers -------------------------------------------------------------

  const requireSelection = async (): Promise<DeviceRef | undefined> => {
    let selection = devicesView.getSelection();
    if (selection === undefined) {
      await vscode.commands.executeCommand("vatra.selectDevice");
      selection = devicesView.getSelection();
    }
    return selection;
  };

  const requireFolder = async (): Promise<ProjectFolder | undefined> => {
    const folder = await projectFolder();
    if (folder === undefined) {
      await vscode.window.showErrorMessage(
        "Vatra: no workspace folder with vatra.config.json is open",
      );
    }
    return folder;
  };

  /** One-shot `vatra <args> --ndjson` run (run/build); reports the exit. */
  const runOnce = async (
    folder: ProjectFolder,
    args: string[],
    label: string,
  ): Promise<void> => {
    let cli: CliInfo;
    try {
      cli = await resolveCliFor(folder);
    } catch (error) {
      if (error instanceof CliNotFoundError) {
        await vscode.window.showErrorMessage(error.message);
        return;
      }
      throw error;
    }
    channel.appendLine(`$ vatra ${args.join(" ")}`);
    const session = spawnImpl(cli, args, {
      cwd: folder.fsPath,
      onEvent: (event) => pipeline.onEvent(event),
      onStderr: (text) => pipeline.onStderr(text),
      onRawLine: (line) => pipeline.onRawLine(line),
    });
    const code = await session.done;
    if (code === 0) {
      await vscode.window.showInformationMessage(`Vatra: ${label} finished`);
    } else {
      await vscode.window.showErrorMessage(
        `Vatra: ${label} failed (exit ${code ?? "signal"})`,
      );
    }
  };

  const startDev = async (reinstall: boolean) => {
    const folder = await requireFolder();
    if (folder === undefined) {
      return;
    }
    const selection = await requireSelection();
    if (selection === undefined) {
      return;
    }
    await sessionFor(folder).start(selection, {
      allAbis: allAbis(),
      bootTimeoutSeconds: bootTimeoutSeconds(),
      reinstall,
    });
  };

  const stopDev = async () => {
    const folder = await projectFolder();
    const session = folder === undefined ? undefined : sessions.get(folder.fsPath);
    await session?.stop();
  };

  const restartSession = async (reinstall: boolean) => {
    await stopDev();
    await startDev(reinstall);
  };

  const runOnDevice = async () => {
    const folder = await requireFolder();
    if (folder === undefined) {
      return;
    }
    const selection = await requireSelection();
    if (selection === undefined) {
      return;
    }
    const id = selection.serial ?? selection.avd;
    if (id === null) {
      return;
    }
    await runOnce(folder, ["run", "android", "--ndjson", "--device", id], "run android");
  };

  const build = async (release: boolean) => {
    const folder = await requireFolder();
    if (folder === undefined) {
      return;
    }
    await runOnce(
      folder,
      ["build", "android", "--ndjson", ...(release ? ["--release"] : [])],
      release ? "build android --release" : "build android",
    );
  };

  const clean = async () => {
    const folder = await requireFolder();
    if (folder === undefined) {
      return;
    }
    const answer = await vscode.window.showWarningMessage(
      "Delete generated build files in this project?",
      "Delete",
      "Cancel",
    );
    if (answer !== "Delete") {
      return;
    }
    try {
      const cli = await resolveCliFor(folder);
      const result = await runJson<unknown>(cli, ["clean"], {
        cwd: folder.fsPath,
        timeoutMs: commandTimeoutMs(),
      });
      if (result.ok) {
        await vscode.window.showInformationMessage("Vatra: clean finished");
      } else {
        await vscode.window.showErrorMessage(
          `Vatra: clean failed (exit ${result.exitCode ?? "unknown"})`,
        );
      }
    } catch (error) {
      if (error instanceof CliNotFoundError) {
        await vscode.window.showErrorMessage(error.message);
        return;
      }
      throw error;
    }
  };

  const openConfig = async () => {
    const folder = await projectFolder();
    if (folder === undefined) {
      await vscode.window.showErrorMessage(
        "Vatra: no workspace folder with vatra.config.json is open",
      );
      return;
    }
    const configPath = join(folder.fsPath, "vatra.config.json");
    if (!existsSync(configPath)) {
      await vscode.window.showWarningMessage(
        "Vatra: vatra.config.json does not exist in this folder",
      );
      return;
    }
    await vscode.commands.executeCommand(
      "vscode.open",
      vscode.Uri.file(configPath),
    );
  };

  const showGettingStarted = async () => {
    const docPath = join(
      context.extensionPath ?? "",
      "media",
      "getting-started.md",
    );
    if (existsSync(docPath)) {
      await vscode.commands.executeCommand(
        "markdown.showPreview",
        vscode.Uri.file(docPath),
      );
      return;
    }
    await vscode.window.showInformationMessage(
      "Vatra: see docs/user/getting-started.md in the Vatra repository.",
    );
  };

  const pickAndStore = async () => {
    const target = await pickDevice({
      vscode,
      listDevices,
      runDoctor: () => void vscode.commands.executeCommand("vatra.doctor"),
    });
    if (target !== undefined) {
      await devicesView.selectTarget(target);
    }
  };

  // -- tasks ----------------------------------------------------------------

  const taskProvider = new VatraTaskProvider({
    vscode,
    resolveFolder: projectFolder,
    resolveCli: resolveCliFor,
    selectedDeviceId: () => {
      const selection = devicesView.getSelection();
      return selection?.serial ?? selection?.avd ?? undefined;
    },
    allAbis,
    bootTimeoutSeconds,
  });
  disposables.push(vscode.tasks.registerTaskProvider("vatra", taskProvider));

  // -- CLI compatibility check (once per session) ---------------------------

  const compatFolder = (): ProjectFolder | undefined => {
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      if (existsSync(join(folder.uri.fsPath, "vatra.config.json"))) {
        return { fsPath: folder.uri.fsPath, name: folder.name };
      }
    }
    return undefined;
  };

  let compatChecked = false;
  const checkCompat = () => {
    if (compatChecked) {
      return;
    }
    compatChecked = true;
    void (async () => {
      const folder = compatFolder();
      if (folder === undefined) {
        return;
      }
      let cli: CliInfo;
      try {
        cli = await resolveCliFor(folder);
      } catch (error) {
        if (error instanceof CliVersionError) {
          const answer = await vscode.window.showWarningMessage(
            `Vatra: could not parse the vatra CLI version. Fix: update @vatra-app/cli in your project (${error.message})`,
            "Show Output",
            "Dismiss",
          );
          if (answer === "Show Output") {
            channel.show();
          }
        }
        return;
      }
      const range = compatibleCliRange();
      if (range !== null && !satisfies(cli.version, range)) {
        const answer = await vscode.window.showWarningMessage(
          `This Vatra extension supports vatra ${range} but found ${cli.version}. Fix: update @vatra-app/cli in your project`,
          "Show Output",
          "Dismiss",
        );
        if (answer === "Show Output") {
          channel.show();
        }
      }
    })();
  };

  // -- commands ---------------------------------------------------------------

  /** Every command refuses to run in an untrusted workspace. */
  const guard = (
    fn: (...args: unknown[]) => unknown,
  ): ((...args: unknown[]) => Promise<unknown>) =>
    async (...args: unknown[]): Promise<unknown> => {
      if (vscode.workspace.isTrusted === false) {
        await vscode.window.showErrorMessage(
          "Vatra needs a trusted workspace.",
        );
        return undefined;
      }
      return fn(...args);
    };

  const doctorDeps = { vscode, channel, resolveFolder: doctorFolder, guard };
  disposables.push(registerDoctor(doctorDeps));

  const commands: Array<[string, (...args: unknown[]) => unknown]> = [
    ["vatra.selectDevice", () => pickAndStore()],
    ["vatra.refreshDevices", () => devicesView.refresh()],
    ["vatra.dev.start", () => startDev(false)],
    ["vatra.dev.stop", () => stopDev()],
    ["vatra.dev.restart", () => restartSession(false)],
    ["vatra.run", () => runOnDevice()],
    ["vatra.build.debug", () => build(false)],
    ["vatra.build.release", () => build(true)],
    ["vatra.clean", () => clean()],
    ["vatra.openConfig", () => openConfig()],
    ["vatra.showGettingStarted", () => showGettingStarted()],
    ["vatra.logs.start", () => startLogs()],
    ["vatra.logs.stop", () => logFollower.stop()],
    ["vatra.logs.clear", () => logFollower.clear()],
    ["vatra.environment.recheck", () => environmentView.refresh()],
    [
      "vatra.environment.copyFix",
      (item: unknown) => environmentView.copyFix(item),
    ],
  ];
  for (const [id, handler] of commands) {
    disposables.push(vscode.commands.registerCommand(id, guard(handler)));
  }
  disposables.push(statusBar);
  disposables.push(devicesView);

  // -- context keys + optional auto-start -------------------------------------

  setContext("vatra.hasProject", anyProjectFolder(vscode));
  setContext("vatra.devRunning", false);
  pushStatus();
  checkCompat();

  if (config().get<boolean>("autoStartDev", false)) {
    const selection = devicesView.getSelection();
    if (selection !== undefined) {
      void projectFolder().then((folder) => {
        if (folder !== undefined) {
          void sessionFor(folder).start(selection, {
            allAbis: allAbis(),
            bootTimeoutSeconds: bootTimeoutSeconds(),
          });
        }
      });
    }
  }

  return {
    disposable: {
      dispose() {
        for (const disposable of disposables) {
          disposable.dispose();
        }
      },
    },
    async deactivate() {
      await sessions.stopAll();
      for (const disposable of disposables) {
        disposable.dispose();
      }
    },
  };
}
