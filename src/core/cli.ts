/**
 * Resolution and execution of the `vatra` CLI.
 *
 * Resolution order: `vatra.cliPath` setting -> project
 * `node_modules/.bin/vatra` -> PATH. All child processes are spawned
 * without a shell and with argument arrays only.
 */

import { execFile, type ExecFileOptionsWithStringEncoding } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import { access, stat } from "node:fs/promises";
import {
  isAbsolute,
  join,
  win32 as win32Path,
} from "node:path";

import { killProcessTree } from "./ndjson";

export {
  spawnNdjson,
  type NdjsonHandlers,
  type NdjsonSession,
  type SpawnNdjsonOptions,
} from "./ndjson";

/** Where the resolved CLI binary came from. */
export type CliSource = "setting" | "project" | "path";

/** A resolved `vatra` executable plus its reported version. */
export interface CliInfo {
  /** Absolute or PATH-resolved path to the executable. */
  path: string;
  /** Which resolution step produced this path. */
  source: CliSource;
  /** Version string from `vatra --version` (for example `0.1.0-preview.6`). */
  version: string;
  /** Engine hash reported by `vatra --version`. */
  engineHash: string;
  /** Non-fatal warning, for example a global CLI shadowing the project CLI. */
  warning?: string;
}

/** Options for {@link resolveCli}; every field is injectable for tests. */
export interface ResolveCliOptions {
  /** Value of the `vatra.cliPath` setting (may be empty). */
  settingPath?: string;
  /** Absolute path of the workspace root. */
  workspaceRoot: string;
  /** Platform override (defaults to `process.platform`). */
  platform?: string;
  /** PATH override (defaults to `process.env.PATH`). */
  pathEnv?: string;
  /** PATHEXT override on Windows (defaults to `process.env.PATHEXT`). */
  pathExt?: string;
}

/** Thrown when no usable `vatra` executable can be found. */
export class CliNotFoundError extends Error {
  constructor() {
    super(
      "The vatra CLI was not found. Fix: run `npm install` in the project (it installs @vatra-app/cli), or set `vatra.cliPath`.",
    );
    this.name = "CliNotFoundError";
  }
}

/** Thrown when `vatra --version` output cannot be parsed. */
export class CliVersionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliVersionError";
  }
}

const VERSION_PATTERN = /^vatra (\S+) \(engine ([0-9a-f]+)\)$/;
const DEFAULT_PATHEXT = ".COM;.EXE;.BAT;.CMD";
const MAX_BUFFER = 10 * 1024 * 1024;

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

async function isExecutable(path: string, isWindows: boolean): Promise<boolean> {
  if (!(await isFile(path))) {
    return false;
  }
  if (isWindows) {
    return true;
  }
  try {
    await access(path, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function isAbsoluteFor(path: string, isWindows: boolean): boolean {
  return isAbsolute(path) || (isWindows && win32Path.isAbsolute(path));
}

function pathExtensions(isWindows: boolean, pathExt: string | undefined): string[] {
  if (!isWindows) {
    return [""];
  }
  const raw = pathExt ?? process.env.PATHEXT ?? DEFAULT_PATHEXT;
  const extensions = [""];
  for (const entry of raw.split(";")) {
    const trimmed = entry.trim();
    if (trimmed.length === 0) {
      continue;
    }
    // PATHEXT entries are uppercase but the filesystem may be
    // case-sensitive; try both spellings.
    extensions.push(trimmed, trimmed.toLowerCase());
  }
  return extensions;
}

async function queryVersion(path: string): Promise<{ version: string; engineHash: string }> {
  const output = await new Promise<{ stdout: string; stderr: string }>(
    (resolve, reject) => {
      execFile(
        path,
        ["--version"],
        {
          env: { ...process.env, NO_COLOR: "1" },
          maxBuffer: MAX_BUFFER,
          windowsHide: true,
          timeout: 15_000,
        },
        (error, stdout, stderr) => {
          if (error) {
            reject(error);
            return;
          }
          resolve({ stdout: String(stdout), stderr: String(stderr) });
        },
      );
    },
  );
  const line = output.stdout.trim().split("\n")[0] ?? "";
  const match = line.match(VERSION_PATTERN);
  if (!match || match[1] === undefined || match[2] === undefined) {
    throw new CliVersionError(
      `unexpected 'vatra --version' output from ${path}: ${JSON.stringify(output.stdout.trim())}`,
    );
  }
  return { version: match[1], engineHash: match[2] };
}

interface Candidate {
  path: string;
  source: CliSource;
}

/**
 * Resolves the `vatra` executable. Throws {@link CliNotFoundError} when no
 * candidate exists and {@link CliVersionError} when `--version` output is
 * not understood.
 */
export async function resolveCli(options: ResolveCliOptions): Promise<CliInfo> {
  const platform = options.platform ?? process.platform;
  const isWindows = platform === "win32";
  const candidates: Candidate[] = [];

  const setting = options.settingPath?.trim();
  if (setting && isAbsoluteFor(setting, isWindows)) {
    if (await isExecutable(setting, isWindows)) {
      candidates.push({ path: setting, source: "setting" });
    }
  }

  const projectBin = join(
    options.workspaceRoot,
    "node_modules",
    ".bin",
    isWindows ? "vatra.cmd" : "vatra",
  );
  if (await isExecutable(projectBin, isWindows)) {
    candidates.push({ path: projectBin, source: "project" });
  }

  const pathEnv = options.pathEnv ?? process.env.PATH ?? "";
  const pathSeparator = isWindows ? ";" : ":";
  const extensions = pathExtensions(isWindows, options.pathExt);
  for (const directory of pathEnv.split(pathSeparator)) {
    if (directory.length === 0) {
      continue;
    }
    for (const extension of extensions) {
      const candidate = join(directory, `vatra${extension}`);
      if (await isExecutable(candidate, isWindows)) {
        candidates.push({ path: candidate, source: "path" });
        break;
      }
    }
  }

  const selected = candidates[0];
  if (!selected) {
    throw new CliNotFoundError();
  }

  let versionInfo: { version: string; engineHash: string };
  try {
    versionInfo = await queryVersion(selected.path);
  } catch (error) {
    if (error instanceof CliVersionError) {
      throw error;
    }
    throw new CliVersionError(
      `cannot run '${selected.path} --version': ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const info: CliInfo = { ...selected, ...versionInfo };
  if (selected.source === "path" && (await isFile(projectBin))) {
    info.warning = "a global vatra shadows the project's CLI";
  }
  return info;
}

/** Result of {@link runJson}: parsed JSON on success, diagnostics otherwise. */
export type RunJsonResult<T> =
  | { ok: true; value: T }
  | {
      ok: false;
      exitCode: number | null;
      stderr: string;
      stdout: string;
      timedOut: boolean;
    };

export interface RunJsonOptions {
  cwd?: string;
  timeoutMs?: number;
}

/**
 * Runs `vatra <args>` with an argument array (never a shell) and parses
 * stdout as a single JSON value. A timeout kills the whole process tree.
 */
export function runJson<T = unknown>(
  cli: CliInfo | string,
  args: string[],
  options: RunJsonOptions = {},
): Promise<RunJsonResult<T>> {
  const file = typeof cli === "string" ? cli : cli.path;
  return new Promise((resolvePromise) => {
    let timedOut = false;
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const finish = (result: RunJsonResult<T>) => {
      if (!settled) {
        settled = true;
        resolvePromise(result);
      }
    };

    // execFile never invokes a shell; `args` is always an array. `detached`
    // is forwarded to spawn at runtime so the timeout can signal the whole
    // process tree on POSIX (it is absent from the public option types).
    const execOptions: ExecFileOptionsWithStringEncoding & {
      detached?: boolean;
    } = {
      cwd: options.cwd,
      env: { ...process.env, NO_COLOR: "1" },
      maxBuffer: MAX_BUFFER,
      windowsHide: true,
      detached: process.platform !== "win32",
      encoding: "utf8",
    };
    const child = execFile(file, args, execOptions, (error, stdout, stderr) => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      const out = String(stdout);
      const err = String(stderr);
      if (error === null) {
        try {
          finish({ ok: true, value: JSON.parse(out) as T });
          return;
        } catch {
          // Fall through: exit 0 with non-JSON stdout is a failure.
        }
        finish({ ok: false, exitCode: 0, stderr: err, stdout: out, timedOut });
        return;
      }
      finish({
        ok: false,
        exitCode: typeof error.code === "number" ? error.code : null,
        stderr: err,
        stdout: out,
        timedOut,
      });
    });

    if (options.timeoutMs !== undefined && options.timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        killProcessTree(child);
      }, options.timeoutMs);
    }
  });
}

