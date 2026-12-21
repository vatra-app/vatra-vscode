/**
 * Minimal semver support for the `vatraCompatibleCli` range declared in
 * package.json. Supports `major.minor.patch` versions with optional
 * `-preview.N` / `-prerelease.N` suffixes and `>=A <B` style ranges.
 */

export interface Semver {
  major: number;
  minor: number;
  patch: number;
  /** Prerelease identifiers (e.g. ["preview", "2"]), or null for a release. */
  prerelease: string[] | null;
}

const VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

/** Parses `major.minor.patch` with an optional `-suffix` prerelease. */
export function parse(version: string): Semver | null {
  const match = version.trim().match(VERSION_PATTERN);
  if (!match) {
    return null;
  }
  const prerelease = match[4];
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: prerelease ? prerelease.split(".") : null,
  };
}

function compareIdentifiers(a: string, b: string): number {
  const aNumeric = /^\d+$/.test(a);
  const bNumeric = /^\d+$/.test(b);
  if (aNumeric && bNumeric) {
    const diff = Number(a) - Number(b);
    return diff === 0 ? 0 : diff < 0 ? -1 : 1;
  }
  if (aNumeric !== bNumeric) {
    return aNumeric ? -1 : 1;
  }
  return a === b ? 0 : a < b ? -1 : 1;
}

/** Three-way comparison; negative when a < b, positive when a > b. */
export function compare(a: Semver, b: Semver): number {
  for (const key of ["major", "minor", "patch"] as const) {
    if (a[key] !== b[key]) {
      return a[key] < b[key] ? -1 : 1;
    }
  }
  if (a.prerelease === null && b.prerelease === null) {
    return 0;
  }
  // A release is greater than any of its prereleases.
  if (a.prerelease === null) {
    return 1;
  }
  if (b.prerelease === null) {
    return -1;
  }
  const length = Math.min(a.prerelease.length, b.prerelease.length);
  for (let index = 0; index < length; index += 1) {
    const result = compareIdentifiers(
      a.prerelease[index] ?? "",
      b.prerelease[index] ?? "",
    );
    if (result !== 0) {
      return result;
    }
  }
  if (a.prerelease.length === b.prerelease.length) {
    return 0;
  }
  return a.prerelease.length < b.prerelease.length ? -1 : 1;
}

type Operator = ">=" | "<=" | ">" | "<" | "=";

interface Comparator {
  operator: Operator;
  version: Semver;
}

function parseComparator(token: string): Comparator | null {
  let operator: Operator = "=";
  let rest = token.trim();
  for (const candidate of [">=", "<=", ">", "<", "="] as const) {
    if (rest.startsWith(candidate)) {
      operator = candidate;
      rest = rest.slice(candidate.length).trim();
      break;
    }
  }
  const version = parse(rest);
  return version ? { operator, version } : null;
}

function holds(comparator: Comparator, version: Semver): boolean {
  const ordering = compare(version, comparator.version);
  switch (comparator.operator) {
    case ">=":
      return ordering >= 0;
    case "<=":
      return ordering <= 0;
    case ">":
      return ordering > 0;
    case "<":
      return ordering < 0;
    case "=":
      return ordering === 0;
  }
}

/**
 * Returns true when `version` satisfies every whitespace-separated
 * comparator in `range` (for example `">=0.1.0-preview.2 <0.2.0"`).
 */
export function satisfies(version: string, range: string): boolean {
  const parsed = parse(version);
  if (!parsed) {
    return false;
  }
  const tokens = range.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) {
    return false;
  }
  return tokens.every((token) => {
    const comparator = parseComparator(token);
    return comparator !== null && holds(comparator, parsed);
  });
}
