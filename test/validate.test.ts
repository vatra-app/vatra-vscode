import assert from "node:assert/strict";
import test from "node:test";

import {
  UnsafeDeviceIdError,
  assertSafeDeviceId,
  isSafeDeviceId,
} from "../src/core/validate";

test("device_id_validation_rejects", () => {
  const rejected = [
    "a;b",
    "$(id)",
    "a b",
    'a"b',
    "",
    "a".repeat(81),
  ];
  for (const id of rejected) {
    assert.equal(isSafeDeviceId(id), false, JSON.stringify(id));
    assert.throws(() => assertSafeDeviceId(id), UnsafeDeviceIdError);
  }
  const accepted = [
    "emulator-5554",
    "R5CT123",
    "pixel_7.avd",
    "192.168.1.10:5555",
    "a".repeat(80),
  ];
  for (const id of accepted) {
    assert.equal(isSafeDeviceId(id), true, JSON.stringify(id));
    assert.equal(assertSafeDeviceId(id), id);
  }
});
