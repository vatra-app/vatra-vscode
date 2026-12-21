# Changelog

## 0.1.1
- Added the Marketplace icon.

## 0.1.0

Initial release of the Vatra VS Code extension.

- Activity-bar **Vatra** container with Project, Devices and Environment
  views.
- Devices view and device picker backed by `vatra devices --json`, with
  persisted selection and blocked-device explanations.
- Dev session (`vatra dev --ndjson`) with a live status bar, per-error-code
  notifications and restart/reinstall actions.
- Live log streaming (`vatra logs --ndjson`) into a dedicated *Vatra Logs*
  channel with auto-start tied to the dev session.
- Environment view rendering `vatra doctor --json` with copy-fix-command
  actions.
- `dev`/`run`/`build`/`doctor` task provider, one-shot run/build/clean
  commands, and getting-started/config opening commands.
- Generated TypeScript React snippets for every exported component.
- `vatra.config.json` schema validation while editing.
- Workspace-trust gate on every command; no telemetry, no network access.
