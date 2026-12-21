#!/usr/bin/env bash
# Optional real-host smoke test: runs the extension inside a real VS Code
# extension host against test/fixtures/smoke-app.
set -euo pipefail

cd "$(dirname "$0")/.."
PKG_DIR="$(pwd)"

if ! command -v code >/dev/null 2>&1; then
  echo "SKIPPED: VS Code is not installed"
  exit 0
fi

WORK_DIR="$(mktemp -d /tmp/vatra-vscode-smoke.XXXXXX)"
RESULT_FILE="$WORK_DIR/result.json"
USER_DATA_DIR="$WORK_DIR/user-data"
mkdir -p "$USER_DATA_DIR"

cleanup() {
  pkill -f "user-data-dir $USER_DATA_DIR" 2>/dev/null || true
  sleep 1
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT

export VATRA_SMOKE_RESULT="$RESULT_FILE"

# `code` returns once the window is open; the test runner executes
# asynchronously in the extension host, so poll for the result file.
code \
  --extensionDevelopmentPath="$PKG_DIR" \
  --extensionTestsPath="$PKG_DIR/scripts/ext-host-runner.js" \
  --disable-extensions \
  --user-data-dir "$USER_DATA_DIR" \
  "$PKG_DIR/test/fixtures/smoke-app" || true

for _ in $(seq 1 120); do
  if [[ -f "$RESULT_FILE" ]]; then
    echo "ext-host smoke: PASS ($(cat "$RESULT_FILE"))"
    exit 0
  fi
  sleep 1
done

echo "ext-host smoke: FAIL (runner did not report within 120s)" >&2
exit 1
