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

Every generated project pins `@vatra-app/cli` and
`@vatra-app/client-android` in `devDependencies` at the framework version,
so `npm install` is enough — no global CLI install is required, and
`npm run` executes the project-local CLI through `node_modules/.bin/vatra`:

1. `cd myapp`
2. Install Vatra Go on your phone (one time, USB debugging connected):
   `npx vatra client install`; check it with `npx vatra client status`.
3. Develop: `<pm> run dev` — bundles `src/` to `bundle.js`/`bundle.rbc`,
   serves them from a token-scoped dev server (no Gradle, no Rust, no APK
   build), prints the URL and a QR code, and watches for changes. Scan the
   QR code with the phone camera; Android opens the direct `vatra://dev`
   deep link in Vatra Go automatically (no confirmation dialog) over
   LAN/Wi-Fi. Alternatively use `<pm> run dev:device` (`vatra dev --open`)
   to resolve a connected device/emulator, verify the client runtime and
   launch the deep link directly; USB/emulator targets use `adb reverse`
   when available and fall back to the direct LAN URL when it is not.
   Vatra Go reloads the app when the server reports a new bundle generation
   and streams `console.*` output back to the terminal; `<n> device(s)
   connected (LAN: <x>, USB/ADB: <y>)` shows live sessions split by
   transport.
4. Build an APK: `<pm> run build` (`vatra build android --profile preview`,
   which produces a release APK. For production, run `<pm> run release`,
   `<pm> run release` for production; pass `--esbuild` or set
   `VATRA_ESBUILD` when esbuild is not resolvable).
5. Install the produced APK on a device or emulator and launch it.

The legacy push-based dev flow — Gradle debug APK + `adb` bundle pushes —
remains available as `vatra dev --dev-build` (see the project README's
"Development builds (custom native code)" section).

Generated projects have no `android/` folder. The CLI generates the native
Android project on demand at `.vatra/native/android` from the packaged host
template; `npx vatra prebuild android` does it explicitly and skips work when
the inputs are unchanged. `npx vatra prebuild android --eject` writes
`./android` and records `android.eject = true`; from then on builds use that
folder and never regenerate it. Optional `icon` must be a square PNG between
512 and 2048 px (copied to `mipmap-xxxhdpi/ic_launcher.png`; Android scales
it for lower-density launchers), `android.iconBackground` sets the adaptive
icon background, and `scheme` adds a deep-link intent filter.

A global install (`npm install -g @vatra-app/cli`) is optional and only adds
the bare `vatra` command. The template pre-approves esbuild's install script
for npm 12+ (`allowScripts` in `package.json`) and pnpm 11/12
(`allowBuilds` in `pnpm-workspace.yaml`), pinned to the verified
`esbuild@0.28.2`; all other dependency scripts stay blocked by default.

## The starter screen

The generated app opens on one screen: a centred Material 3 card with a tap
counter, a native filled button and a caption. Colours are Material 3 roles
(`useColors()` in `src/theme.ts`), sizes and type come from the same token
file, and `src/App.tsx` contains no colour literals. `theme.dynamicColor` is
`false` in `vatra.config.json`, so the screen uses the baseline scheme; set
it to `true` to follow the wallpaper on Android 12+. See
`docs/design/starter.md` in the framework repository for the layout, roles
and type scale.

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
