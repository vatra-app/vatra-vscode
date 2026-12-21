/**
 * Device model parsed from `vatra devices --json`.
 *
 * The parser is strict about types but tolerant about values: an unknown
 * `kind` or `state` becomes `"unknown"` and the target is still shown —
 * never dropped — so the UI can surface CLI drift instead of hiding it.
 */

export type DeviceKind = "phone" | "emulator" | "avd_stopped" | "unknown";
export type DeviceState =
  | "ready"
  | "unauthorized"
  | "offline"
  | "not_running"
  | "unknown";

/** One entry of `vatra devices --json`. */
export interface DeviceTarget {
  kind: DeviceKind;
  state: DeviceState;
  serial: string | null;
  avd: string | null;
  label: string;
  detail: string;
}

const KINDS: ReadonlySet<string> = new Set([
  "phone",
  "emulator",
  "avd_stopped",
]);
const STATES: ReadonlySet<string> = new Set([
  "ready",
  "unauthorized",
  "offline",
  "not_running",
]);

function asKind(value: unknown): DeviceKind {
  return typeof value === "string" && KINDS.has(value)
    ? (value as DeviceKind)
    : "unknown";
}

function asState(value: unknown): DeviceState {
  return typeof value === "string" && STATES.has(value)
    ? (value as DeviceState)
    : "unknown";
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function asString(value: unknown, fallback: string): string {
  return typeof value === "string" && value.length > 0 ? value : fallback;
}

/** Parses the `vatra devices --json` payload into targets. */
export function parseDevicesJson(value: unknown): DeviceTarget[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const targets: DeviceTarget[] = [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) {
      continue;
    }
    const record = entry as Record<string, unknown>;
    targets.push({
      kind: asKind(record.kind),
      state: asState(record.state),
      serial: asNullableString(record.serial),
      avd: asNullableString(record.avd),
      label: asString(record.label, "Unknown device"),
      detail: asString(record.detail, ""),
    });
  }
  return targets;
}

/**
 * Stable ordering: the CLI already emits targets in display order, so this
 * returns a copy without reordering (kept as a named operation so callers
 * never sort ad hoc).
 */
export function sortTargets(targets: readonly DeviceTarget[]): DeviceTarget[] {
  return [...targets];
}

/** A target can be selected when it is ready or is a stopped AVD (bootable). */
export function isSelectable(target: DeviceTarget): boolean {
  return target.state === "ready" || target.kind === "avd_stopped";
}

export type DeviceGroupId = "connected" | "emulators";

/** View group: phones are "Connected", everything else "Emulators". */
export function deviceGroup(target: DeviceTarget): DeviceGroupId {
  return target.kind === "phone" ? "connected" : "emulators";
}

/** The identifier passed to `--device`: serial for phones, AVD name otherwise. */
export function deviceId(target: DeviceTarget): string | null {
  return target.serial ?? target.avd;
}

/** Human-readable state text used in descriptions and pickers. */
export function stateText(state: DeviceState): string {
  switch (state) {
    case "ready":
      return "ready";
    case "unauthorized":
      return "unauthorized";
    case "offline":
      return "offline";
    case "not_running":
      return "stopped";
    default:
      return "unknown";
  }
}

/** Codicon id for a target, honouring blocked states first. */
export function deviceIconId(target: DeviceTarget): string {
  if (target.state === "unauthorized" || target.state === "offline") {
    return "warning";
  }
  switch (target.kind) {
    case "phone":
      return "device-mobile";
    case "emulator":
      return "vm";
    case "avd_stopped":
      return "vm-outline";
    default:
      return "question";
  }
}
