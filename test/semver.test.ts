import assert from "node:assert/strict";
import test from "node:test";

import { compare, parse, satisfies } from "../src/core/semver";

test("semver_table", () => {
  const range = ">=0.1.0-preview.2 <0.2.0";
  const cases: Array<[string, string, boolean]> = [
    ["0.1.0-preview.6", range, true],
    ["0.1.1-preview.3", ">=0.1.0-preview.9 <0.2.0", true],
    ["0.1.0-preview.2", range, true],
    ["0.1.0-preview.1", range, false],
    ["0.1.0", range, true],
    ["0.2.0", range, false],
    ["0.0.9", range, false],
    ["1.0.0", range, false],
    ["0.1.0-preview.10", range, true],
    ["0.1.0-prerelease.1", ">=0.1.0-prerelease.1 <0.1.0", true],
    ["0.1.0", ">=0.1.0-prerelease.1 <0.1.0", false],
    ["1.2.3", "=1.2.3", true],
    ["1.2.3", ">1.2.3", false],
    ["1.2.4", ">1.2.3", true],
    ["1.2.3", "<1.2.4", true],
    ["1.2.3", "", false],
    ["not-a-version", range, false],
  ];
  for (const [version, rangeText, expected] of cases) {
    assert.equal(
      satisfies(version, rangeText),
      expected,
      `satisfies(${version}, ${rangeText})`,
    );
  }

  // Prerelease ordering: any prerelease sorts before its release.
  const preview2 = parse("0.1.0-preview.2");
  const release = parse("0.1.0");
  assert.ok(preview2 !== null && release !== null);
  assert.ok(compare(preview2, release) < 0);
  assert.ok(compare(release, preview2) > 0);

  // Numeric prerelease identifiers compare numerically.
  const preview10 = parse("0.1.0-preview.10");
  assert.ok(preview10 !== null);
  assert.ok(compare(preview10, preview2) > 0);

  // "prerelease" sorts before "preview" lexically.
  const prerelease = parse("0.1.0-prerelease.1");
  const preview1 = parse("0.1.0-preview.1");
  assert.ok(prerelease !== null && preview1 !== null);
  assert.ok(compare(prerelease, preview1) < 0);

  assert.equal(parse("1.2"), null);
  assert.equal(parse("1.2.3.4"), null);
  assert.equal(parse("v1.2.3"), null);
});
