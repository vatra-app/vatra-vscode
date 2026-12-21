import { build } from "esbuild";
import { readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const production = process.argv.includes("--production");
const test = process.argv.includes("--test");
const vscodeMock = join(root, "test", "mocks", "vscode.ts");

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      yield* walk(path);
    } else {
      yield path;
    }
  }
}

if (test) {
  rmSync(join(root, ".test-out"), { recursive: true, force: true });
  const testsDir = join(root, "test");
  const entryPoints = [...walk(testsDir)].filter((file) =>
    file.endsWith(".test.ts"),
  );
  if (entryPoints.length === 0) {
    console.error("esbuild: no test/**/*.test.ts entry points found");
    process.exit(1);
  }
  await build({
    entryPoints,
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node18",
    outdir: join(root, ".test-out"),
    outbase: testsDir,
    alias: { vscode: vscodeMock },
    sourcemap: true,
    logLevel: "warning",
  });
} else {
  rmSync(join(root, "dist"), { recursive: true, force: true });
  await build({
    entryPoints: [join(root, "src", "extension.ts")],
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node18",
    external: ["vscode"],
    outfile: join(root, "dist", "extension.js"),
    sourcemap: !production,
    minify: production,
    logLevel: "warning",
  });
}
