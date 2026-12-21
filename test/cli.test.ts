import assert from "node:assert/strict";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import {
  CliNotFoundError,
  CliVersionError,
  resolveCli,
  runJson,
} from "../src/core/cli";
import { cliScript, fakeCli, projectCli, tempDir } from "./helpers";

const VERSION_SCRIPT = `console.log("vatra 0.1.0-preview.6 (engine 0123456789abcdef)");`;

test("cli_resolution_prefers_setting", async () => {
  const dir = tempDir();
  const setting = fakeCli(join(dir, "setting"), "vatra", VERSION_SCRIPT);
  const workspace = join(dir, "workspace");
  projectCli(workspace, VERSION_SCRIPT);
  const pathDir = join(dir, "pathbin");
  fakeCli(pathDir, "vatra", VERSION_SCRIPT);

  const info = await resolveCli({
    settingPath: setting,
    workspaceRoot: workspace,
    pathEnv: pathDir,
  });
  assert.equal(info.path, setting);
  assert.equal(info.source, "setting");
  assert.equal(info.version, "0.1.0-preview.6");
  assert.equal(info.engineHash, "0123456789abcdef");
});

test("cli_resolution_project_local_then_path", async () => {
  const dir = tempDir();
  const workspace = join(dir, "workspace");
  const projectPath = projectCli(workspace, VERSION_SCRIPT);
  const pathDir = join(dir, "pathbin");
  fakeCli(pathDir, "vatra", VERSION_SCRIPT);

  const info = await resolveCli({
    settingPath: "",
    workspaceRoot: workspace,
    pathEnv: pathDir,
  });
  assert.equal(info.path, projectPath);
  assert.equal(info.source, "project");
  assert.equal(info.warning, undefined);
});

test("cli_resolution_windows_cmd_and_pathext", async () => {
  const dir = tempDir();
  const workspace = join(dir, "workspace");
  const projectPath = projectCli(workspace, VERSION_SCRIPT, "vatra.cmd");
  const info = await resolveCli({
    workspaceRoot: workspace,
    platform: "win32",
    pathEnv: join(dir, "empty-path"),
    pathExt: ".COM;.EXE;.BAT;.CMD",
  });
  assert.equal(info.path, projectPath);
  assert.equal(info.source, "project");

  const bare = join(dir, "workspace2");
  const pathDir = join(dir, "winpath");
  const pathCli = fakeCli(pathDir, "vatra.cmd", VERSION_SCRIPT);
  const fromPath = await resolveCli({
    workspaceRoot: bare,
    platform: "win32",
    pathEnv: pathDir,
    pathExt: ".COM;.EXE;.BAT;.CMD",
  });
  assert.equal(fromPath.path, pathCli);
  assert.equal(fromPath.source, "path");
});

test("cli_missing_gives_actionable_error", async () => {
  const dir = tempDir();
  await assert.rejects(
    resolveCli({
      settingPath: "",
      workspaceRoot: join(dir, "empty"),
      pathEnv: "",
    }),
    (error: unknown) => {
      assert.ok(error instanceof CliNotFoundError);
      assert.match(error.message, /vatra CLI was not found/);
      assert.match(error.message, /vatra\.cliPath/);
      return true;
    },
  );
});

test("cli_version_parse_and_mismatch_error", async () => {
  const dir = tempDir();
  const good = fakeCli(
    join(dir, "good"),
    "vatra",
    `if (process.argv.includes("--version")) { ${VERSION_SCRIPT} }`,
  );
  const info = await resolveCli({
    settingPath: good,
    workspaceRoot: join(dir, "ws"),
    pathEnv: "",
  });
  assert.equal(info.version, "0.1.0-preview.6");
  assert.equal(info.engineHash, "0123456789abcdef");

  const bad = fakeCli(join(dir, "bad"), "vatra", `console.log("not a version");`);
  await assert.rejects(
    resolveCli({
      settingPath: bad,
      workspaceRoot: join(dir, "ws"),
      pathEnv: "",
    }),
    CliVersionError,
  );
});

test("shadowing_warning_when_path_cli_and_project_cli_exist", async () => {
  const dir = tempDir();
  const workspace = join(dir, "workspace");
  const projectPath = projectCli(workspace, VERSION_SCRIPT);
  // Make the project CLI non-executable so resolution falls through to PATH.
  chmodSync(projectPath, 0o644);
  const pathDir = join(dir, "pathbin");
  const pathCli = fakeCli(pathDir, "vatra", VERSION_SCRIPT);

  const info = await resolveCli({
    settingPath: "",
    workspaceRoot: workspace,
    pathEnv: pathDir,
  });
  assert.equal(info.path, pathCli);
  assert.equal(info.source, "path");
  assert.equal(info.warning, "a global vatra shadows the project's CLI");
});

test("runjson_parses_stdout", async () => {
  const dir = tempDir();
  const cli = fakeCli(join(dir, "bin"), "vatra", cliScript([{ name: "node", ok: true }]));
  const result = await runJson<{ name: string; ok: boolean }[]>(cli, [
    "doctor",
    "--json",
  ]);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.deepEqual(result.value, [{ name: "node", ok: true }]);
  }
});

test("runjson_nonzero_exit_returns_failure", async () => {
  const dir = tempDir();
  const cli = fakeCli(join(dir, "bin"), "vatra", `console.error("boom"); process.exit(3);`);
  const result = await runJson(cli, ["doctor", "--json"]);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.exitCode, 3);
    assert.equal(result.stderr.trim(), "boom");
    assert.equal(result.timedOut, false);
  }
});

test("runjson_non_json_output_is_failure", async () => {
  const dir = tempDir();
  const cli = fakeCli(join(dir, "bin"), "vatra", `console.log("hello");`);
  const result = await runJson(cli, ["--version"]);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.exitCode, 0);
    assert.equal(result.stdout.trim(), "hello");
  }
});

test("runjson_timeout_kills_child", async () => {
  const dir = tempDir();
  const cli = fakeCli(
    join(dir, "bin"),
    "vatra",
    `setTimeout(() => {}, 10000);`,
  );
  const started = Date.now();
  const result = await runJson(cli, ["doctor", "--json"], { timeoutMs: 300 });
  const elapsed = Date.now() - started;
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.timedOut, true);
  }
  assert.ok(elapsed < 5_000, `timeout took ${elapsed}ms`);
});
