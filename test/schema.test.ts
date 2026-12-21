import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const packageRoot = join(__dirname, "..");
const repoRoot = join(packageRoot, "..", "..");

test("config_schema_is_wired", () => {
  const syncedPath = join(
    packageRoot,
    "schemas",
    "vatra.config.schema.json",
  );
  assert.ok(existsSync(syncedPath), "schemas/vatra.config.schema.json missing");

  const synced = JSON.parse(readFileSync(syncedPath, "utf8")) as {
    $schema?: unknown;
    properties?: Record<string, unknown>;
  };
  assert.equal(synced.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.ok(synced.properties !== undefined, "schema has no properties");

  const framework = JSON.parse(
    readFileSync(
      join(repoRoot, "docs", "release", "vatra.config.schema.json"),
      "utf8",
    ),
  ) as { properties?: Record<string, unknown> };
  assert.deepEqual(
    Object.keys(synced.properties).sort(),
    Object.keys(framework.properties ?? {}).sort(),
  );

  const manifest = JSON.parse(
    readFileSync(join(packageRoot, "package.json"), "utf8"),
  ) as {
    contributes?: {
      jsonValidation?: Array<{ fileMatch?: string[]; url?: string }>;
    };
  };
  const validation = manifest.contributes?.jsonValidation ?? [];
  assert.ok(
    validation.some(
      (entry) =>
        entry.fileMatch?.includes("vatra.config.json") === true &&
        entry.url === "./schemas/vatra.config.schema.json",
    ),
    "jsonValidation does not wire vatra.config.json to the synced schema",
  );
});
