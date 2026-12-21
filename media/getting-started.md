# Getting started

Vatra App compiles TypeScript into a plain JavaScript bundle and runs it on
the VatraJS engine. Your app imports the declarative API from `@vatra-app/sdk`.

## Create a project

The official project creator supports every major package manager:

```sh
npx create-vatra-app myapp
# or: npm create vatra-app myapp
# or: bun create vatra-app myapp / bunx create-vatra-app myapp
# or: yarn create vatra-app myapp
# or: pnpm create vatra-app myapp
```

It scaffolds the project and installs dependencies automatically
(`--no-install` to skip). `vatra create myapp` / `vatra init myapp` remain
supported for existing CLI users and automation; pass `--help` for options.

## Develop and build

Every generated project pins `@vatra-app/cli` in `devDependencies` at the
framework version, so `npm install` is enough — no global CLI install is
required, and `npm run` executes the project-local CLI through
`node_modules/.bin/vatra`:

1. `cd myapp`
2. Verify the toolchain: `<pm> run doctor` (e.g. `npm run doctor`).
3. Develop: `<pm> run dev` — builds `bundle.js`/`bundle.rbc`, serves them on
   the configured `devPort`, watches for changes, and pushes the bundle to a
   connected Android device over `adb`. On a fresh project it first builds,
   installs and launches the debug APK, recording the install fingerprint in
   `build/install-state.json` (reusing it on later runs unless the native
   inputs change; `npm run dev -- --reinstall` forces a fresh install,
   `--no-install` skips it). With `--push` (the default), `dev` selects one
   target before building and uses that serial for the session; a ready
   device is used directly, while several devices or stopped AVDs open the
   interactive chooser (a stopped AVD is started for you). If the device
   disconnects, the session waits for that serial to reconnect and resumes
   deploying. Use `--no-push` for server-only work. Every reload is
   confirmed by the app on the `Vatra` logcat tag.
4. Build an APK: `<pm> run build` (`vatra build android`; pass `--esbuild`
   or set `VATRA_ESBUILD` when esbuild is not resolvable).
5. Install the produced APK on a device or emulator and launch it.

A global install (`npm install -g @vatra-app/cli`) is optional and only adds
the bare `vatra` command. The template pre-approves esbuild's install script
for npm 12+ (`allowScripts` in `package.json`) and pnpm 11/12
(`allowBuilds` in `pnpm-workspace.yaml`), pinned to the verified
`esbuild@0.28.2`; all other dependency scripts stay blocked by default.

## Choosing a device

`vatra dev` and `vatra run android` share one device-selection path. It picks
the target in this order:

1. `--device <serial|avd|prefix>` (an explicit serial, AVD name, or unique
   label/serial prefix).
2. `ANDROID_SERIAL` from the environment.
3. The saved choice in `.vatra/device.json` (when that target is still
   available).
4. The single ready device, with no prompt.
5. If several targets or only stopped AVDs are available, an interactive
   numbered chooser on stdin/stdout. On a non-interactive terminal the command
   exits with the target list and asks for `--device`.

Stopped AVDs appear in the chooser (or can be named with `--device`) and are
started automatically; the command waits up to `--boot-timeout <seconds>`
(default `VATRA_BOOT_TIMEOUT`, or 120). Add `--choose` to force the chooser
even when a saved choice or a single ready device exists, and
`--no-remember` to avoid writing `.vatra/device.json`. If a saved choice has
gone away, the command prints one line (`saved device <label> is not
available; choosing again`) and chooses again.

Inspect targets and the saved choice with:

```sh
vatra devices            # table of phones, emulators and AVDs
vatra devices --json     # machine-readable array
vatra devices --forget   # delete .vatra/device.json
```

`.vatra/` is ignored by the generated project's ignore template, so device
choices and emulator logs are not committed.

See `packages/vatra-ts/README.md` for the package API and a minimal component
example, and `docs/architecture/04-typescript-api.md` for the full surface.
