# Vatra for VS Code

Editor integration for Vatra projects.
The extension adds a **Vatra** activity-bar view with Devices and Environment
panels, a device picker, a live dev session with status-bar state, log
streaming, VS Code tasks and snippets for the Vatra component API.

## Requirements

- VS Code 1.85.0 or newer.
- A Vatra project containing `vatra.config.json` and the
  `@vatra-app/cli` package (installed via `npm install` or pointed to by
  the `vatra.cliPath` setting).
- The Android SDK and `adb` on the machine (see `vatra doctor`).

## Features

- **Devices view** — phones and emulators from `vatra devices --json`,
  grouped, with the selected device remembered per workspace.
- **Device picker** — blocked devices explain how to unblock them.
- **Dev session** — `vatra dev --ndjson` with live status-bar state
  (Building, Installing, Launching, Reloading) and per-error notifications.
- **Live logs** — `vatra logs --ndjson` streamed into the *Vatra Logs*
  channel, auto-started with the dev session.
- **Environment view** — `vatra doctor --json` results with one-click fix
  commands.
- **Tasks** — `dev`, `run`, `build` and `doctor` tasks for the Run menu.
- **Snippets** — generated TypeScript React snippets for every exported
  component.
- **Config validation** — `vatra.config.json` is validated against the
  framework schema while you edit.

## Commands

<!-- commands:start -->
| Command | Title | Enablement |
| --- | --- | --- |
| `vatra.selectDevice` | Vatra: Select Device |  |
| `vatra.refreshDevices` | Vatra: Refresh Devices |  |
| `vatra.dev.start` | Vatra: Start Dev Session | !vatra.devRunning |
| `vatra.dev.stop` | Vatra: Stop Dev Session | vatra.devRunning |
| `vatra.dev.restart` | Vatra: Restart Dev Session | vatra.devRunning |
| `vatra.run` | Vatra: Run on Device |  |
| `vatra.build.debug` | Vatra: Build (Debug) |  |
| `vatra.build.release` | Vatra: Build (Release) |  |
| `vatra.clean` | Vatra: Clean Build Files |  |
| `vatra.doctor` | Vatra: Doctor |  |
| `vatra.showOutput` | Vatra: Show Output |  |
| `vatra.openConfig` | Vatra: Open vatra.config.json |  |
| `vatra.showGettingStarted` | Vatra: Show Getting Started |  |
| `vatra.logs.start` | Vatra: Start Logs |  |
| `vatra.logs.stop` | Vatra: Stop Logs |  |
| `vatra.logs.clear` | Vatra: Clear Logs |  |
| `vatra.environment.recheck` | Vatra: Re-check Environment |  |
| `vatra.environment.copyFix` | Vatra: Copy Fix Command |  |
<!-- commands:end -->

## Settings

<!-- settings:start -->
| Setting | Type | Default | Description |
| --- | --- | --- | --- |
| `vatra.cliPath` | string | "" | Absolute path to the vatra executable. Leave empty to use the project's node_modules/.bin/vatra, then PATH. Only user settings apply (machine scope) so a repository cannot redirect it. |
| `vatra.commandTimeoutSeconds` | number | 30 |  |
| `vatra.deviceRefreshSeconds` | number | 5 |  |
| `vatra.allAbis` | boolean | false |  |
| `vatra.autoStartDev` | boolean | false |  |
| `vatra.bootTimeoutSeconds` | number | 120 |  |
| `vatra.logs.autoStart` | boolean | true | Automatically stream vatra logs while a dev session is running. |
<!-- settings:end -->

## Troubleshooting

<!-- troubleshooting:start -->
- **`The vatra CLI was not found`** — no `vatra` executable was resolved from
  `vatra.cliPath`, the project's `node_modules/.bin/vatra`, or `PATH`. Fix:
  run `npm install` in the project (it installs `@vatra-app/cli`), or set
  `vatra.cliPath` in the editor settings to the absolute path of the CLI.

- **`no ready device` / listed target with `unauthorized`** — the phone is
  connected but has not accepted the RSA fingerprint prompt. Unlock it and
  accept the dialog (check "always allow"). `vatra devices` lists it with
  state `unauthorized`, and the chooser shows it as blocked.

- **`several devices are available and this is not an interactive terminal. Fix: pass --device <serial|avd name>`** —
  the CLI never guesses between multiple targets when stdin is not a
  terminal. Pin one with `npm run dev -- --device <serial>` (or set
  `ANDROID_SERIAL`). In an interactive terminal you get a numbered chooser;
  `--choose` forces it.

- **`emulator <name> did not finish booting in <s>s. Fix: ...`** — a stopped
  AVD was started but did not report `sys.boot_completed=1` within the boot
  timeout. Raise `--boot-timeout <seconds>` (or `VATRA_BOOT_TIMEOUT`), check
  KVM/hardware acceleration, or open the AVD once from Android Studio. The
  emulator log under `.vatra/emulator-<name>.log` is printed in the message.

### `the app is running but is not confirming reloads`

`vatra dev` pushes the bundle and sends the reload broadcast at most three
times. If the app never logs `reload ok generation=...` on the `Vatra` tag,
it stops with `the app is running but is not confirming reloads. Fix: ...`
and prints the last 15 lines of `adb logcat -d -s Vatra:V AndroidRuntime:E`.

Check these in order:

1. The app is in the foreground and its process was not killed.
2. The debug manifest registers `VatraReloadReceiver` (debug builds only).
3. `adb logcat -d -s Vatra:V AndroidRuntime:E` shows no crash and shows
   `reload ok` or a `reload failed: <reason>` line.
4. The installed APK is current: run `vatra dev --reinstall`.
<!-- troubleshooting:end -->

## Privacy

The extension collects no telemetry and makes no network requests. All work
is done by the local `vatra` CLI and the Android SDK tools on your machine.

## Limitations

- Android only; there is no iOS or web target.
- Local workspaces only — remote and virtual workspaces are not supported.
- Requires a trusted workspace; every command refuses to run otherwise.
