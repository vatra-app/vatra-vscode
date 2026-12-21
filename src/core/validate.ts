/**
 * Validation for device identifiers that are interpolated into CLI
 * arguments. Only characters that cannot alter command structure are
 * accepted: letters, digits, dot, underscore, colon and dash.
 */

const SAFE_DEVICE_ID = /^[A-Za-z0-9._:\-]{1,80}$/;

/** Error thrown when a device id fails {@link isSafeDeviceId}. */
export class UnsafeDeviceIdError extends Error {
  /** The rejected device id. */
  readonly deviceId: string;

  constructor(deviceId: string) {
    super(
      `unsafe device id ${JSON.stringify(deviceId)}: only [A-Za-z0-9._:-] up to 80 characters are allowed`,
    );
    this.name = "UnsafeDeviceIdError";
    this.deviceId = deviceId;
  }
}

/** Returns true when `id` is safe to pass to the vatra CLI as a device target. */
export function isSafeDeviceId(id: string): boolean {
  return SAFE_DEVICE_ID.test(id);
}

/**
 * Returns `id` unchanged when safe, otherwise throws
 * {@link UnsafeDeviceIdError}. Every device id that reaches CLI arguments
 * must pass through this guard.
 */
export function assertSafeDeviceId(id: string): string {
  if (!isSafeDeviceId(id)) {
    throw new UnsafeDeviceIdError(id);
  }
  return id;
}
