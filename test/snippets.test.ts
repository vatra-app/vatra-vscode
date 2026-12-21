import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { tempDir } from "./helpers";

const packageRoot = join(__dirname, "..");
const repoRoot = join(packageRoot, "..", "..");
const snippetsPath = join(packageRoot, "snippets", "typescriptreact.json");
const reportPath = join(repoRoot, "docs", "release", "api-report.txt");

/** Components the generator must cover when exported by the SDK. */
const EXPECTED_COMPONENTS = [
  "View",
  "Text",
  "Image",
  "ScrollView",
  "FlatList",
  "TextInput",
  "Pressable",
  "Button",
  "Switch",
  "ActivityIndicator",
  "Divider",
  "StatusBar",
  "SafeAreaView",
  "KeyboardAvoidingView",
  "Modal",
];

interface Snippet {
  prefix: string;
  body: string[];
  description?: string;
}

function loadSnippets(): Record<string, Snippet> {
  return JSON.parse(readFileSync(snippetsPath, "utf8")) as Record<
    string,
    Snippet
  >;
}

function exportedNames(): Set<string> {
  const names = new Set<string>();
  for (const line of readFileSync(reportPath, "utf8").split("\n")) {
    const name = line.split("\t")[0];
    if (name !== undefined && name.length > 0) {
      names.add(name);
    }
  }
  return names;
}

/**
 * Expands one snippet body string: `${n:text}` -> text, `${n}`/`$0` -> "".
 * Brace depth is tracked so placeholders like `${2:style={{ flex: 1 }}}`
 * expand correctly.
 */
function expandSnippet(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    if (text.startsWith("${", i)) {
      let depth = 1;
      let j = i + 2;
      while (j < text.length && depth > 0) {
        if (text[j] === "{") {
          depth += 1;
        } else if (text[j] === "}") {
          depth -= 1;
        }
        j += 1;
      }
      const inner = text.slice(i + 2, j - 1);
      const colon = inner.indexOf(":");
      out += colon === -1 ? "" : inner.slice(colon + 1);
      i = j;
    } else if (text[i] === "$" && /[0-9]/.test(text[i + 1] ?? "")) {
      i += 1;
      while (i < text.length && /[0-9]/.test(text[i] ?? "")) {
        i += 1;
      }
    } else {
      out += text[i];
      i += 1;
    }
  }
  return out;
}

const SDK_IMPORT =
  'import { ActivityIndicator, Button, Divider, FlatList, Image, ' +
  'KeyboardAvoidingView, Modal, Pressable, SafeAreaView, ScrollView, ' +
  'StatusBar, Switch, Text, TextInput, View, useState } from "@vatra-app/sdk";';

test("snippets_cover_every_exported_component", () => {
  const snippets = loadSnippets();
  const exported = exportedNames();
  const covered = EXPECTED_COMPONENTS.filter((name) => exported.has(name));
  assert.ok(covered.length > 0, "no expected components are exported");
  for (const name of covered) {
    const key = `v${name.toLowerCase()}`;
    assert.ok(snippets[key] !== undefined, `missing snippet ${key}`);
  }
  for (const extra of ["vimport", "vcomponent", "vscreen"]) {
    assert.ok(snippets[extra] !== undefined, `missing snippet ${extra}`);
  }
});

test("snippets_are_valid_json", () => {
  const snippets = loadSnippets();
  const entries = Object.entries(snippets);
  assert.ok(entries.length >= EXPECTED_COMPONENTS.length);
  for (const [key, snippet] of entries) {
    assert.equal(typeof snippet.prefix, "string", `${key}: prefix`);
    assert.ok(Array.isArray(snippet.body), `${key}: body`);
    assert.ok(snippet.body.length > 0, `${key}: empty body`);
    for (const line of snippet.body) {
      assert.equal(typeof line, "string", `${key}: body line`);
    }
  }
});

test("snippet_prefixes_are_unique", () => {
  const snippets = loadSnippets();
  const prefixes = Object.values(snippets).map((s) => s.prefix);
  assert.equal(new Set(prefixes).size, prefixes.length);
});

test("snippets_typecheck", () => {
  const snippets = loadSnippets();
  const dir = tempDir("vatra-snippets-");
  const files: string[] = [];

  for (const [key, snippet] of Object.entries(snippets)) {
    const expanded = snippet.body.map(expandSnippet).join("\n");
    const isTopLevel = expanded.trimStart().startsWith("import ");
    const content = isTopLevel
      ? `${expanded}\n`
      : `${SDK_IMPORT}\nexport function __Snippet_${key}() {\n${expanded}\n}\n`;
    const file = join(dir, `${key}.tsx`);
    writeFileSync(file, content);
    files.push(file);
  }

  writeFileSync(
    join(dir, "tsconfig.json"),
    JSON.stringify(
      {
        compilerOptions: {
          target: "ES2020",
          module: "ESNext",
          moduleResolution: "Bundler",
          lib: ["ES2020"],
          strict: true,
          noEmit: true,
          skipLibCheck: true,
          jsx: "react-jsx",
          jsxImportSource: "@vatra-app/sdk",
          paths: {
            "@vatra-app/sdk": [
              join(repoRoot, "packages/vatra-ts/src/index.ts"),
            ],
            "@vatra-app/sdk/jsx-runtime": [
              join(repoRoot, "packages/vatra-ts/src/jsx-runtime.ts"),
            ],
            "@vatra-app/sdk/jsx-dev-runtime": [
              join(repoRoot, "packages/vatra-ts/src/jsx-dev-runtime.ts"),
            ],
          },
        },
        include: ["*.tsx"],
      },
      null,
      2,
    ),
  );

  mkdirSync(join(packageRoot, "node_modules", "typescript"), {
    recursive: true,
  });
  const tsc = join(
    packageRoot,
    "node_modules",
    "typescript",
    "bin",
    "tsc",
  );
  let output = "";
  try {
    output = execFileSync("node", [tsc, "-p", dir], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string };
    output = `${err.stdout ?? ""}${err.stderr ?? ""}`;
    assert.fail(
      `tsc --noEmit failed on ${files.length} expanded snippets:\n${output}`,
    );
  }
  assert.equal(files.length, Object.keys(snippets).length);
  console.log(`snippets_typecheck: ${files.length} files typechecked`);
});
