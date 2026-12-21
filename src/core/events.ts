/**
 * Stable event names emitted by `vatra --ndjson` commands (schema v1).
 * Mirrors docs/release/cli-events.schema.json and the contract in
 * docs/architecture/cli-json-contract.md.
 */
export const KNOWN_EVENTS = [
  "dev.started",
  "device.selected",
  "step.started",
  "step.finished",
  "apk",
  "app.ready",
  "reload.started",
  "reload.finished",
  "log",
  "error",
  "session.ended",
] as const;

export type KnownEventName = (typeof KNOWN_EVENTS)[number];

const KNOWN_EVENT_SET: ReadonlySet<string> = new Set(KNOWN_EVENTS);

/** One parsed NDJSON line from a `vatra --ndjson` session. */
export interface VatraEvent {
  /** Envelope schema version; always 1 for events this client understands. */
  v: number;
  /** Unix epoch milliseconds. */
  ts: number;
  /** Event name from the contract. */
  event: string;
  /** True when `event` is not part of the v1 contract (forward compatibility). */
  unknown?: boolean;
  /** Remaining event-specific fields. */
  [key: string]: unknown;
}

/** Returns true when `name` is a contract event name. */
export function isKnownEvent(name: string): boolean {
  return KNOWN_EVENT_SET.has(name);
}
