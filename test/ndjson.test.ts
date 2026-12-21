import assert from "node:assert/strict";
import test from "node:test";

import { spawnNdjson } from "../src/core/cli";
import type { VatraEvent } from "../src/core/events";
import { fakeCli, tempDir } from "./helpers";

function collect(script: string) {
  const dir = tempDir();
  const cli = fakeCli(dir, "vatra", script);
  const events: VatraEvent[] = [];
  const raw: string[] = [];
  const stderr: string[] = [];
  const session = spawnNdjson(cli, ["--ndjson"], {
    onEvent: (event) => events.push(event),
    onRawLine: (line) => raw.push(line),
    onStderr: (text) => stderr.push(text),
  });
  return { session, events, raw, stderr };
}

test("ndjson_splits_across_chunks", async () => {
  const { session, events } = collect(`const part1 = '{"v":1,"ts":1,"event":"device.selected",';
const part2 = '"serial":"S1","avd":null,"label":"dev"}\\n';
process.stdout.write(part1);
setTimeout(() => process.stdout.write(part2), 50);`);
  await session.done;
  assert.equal(events.length, 1);
  assert.equal(events[0]?.event, "device.selected");
  assert.equal(events[0]?.serial, "S1");
  assert.equal(events[0]?.unknown, false);
});

test("ndjson_crlf", async () => {
  const { session, events } = collect(
    `process.stdout.write('{"v":1,"ts":1,"event":"apk","path":"a.apk","bytes":3}\\r\\n');`,
  );
  await session.done;
  assert.equal(events.length, 1);
  assert.equal(events[0]?.event, "apk");
  assert.equal(events[0]?.path, "a.apk");
});

test("ndjson_invalid_line_goes_to_raw", async () => {
  const { session, events, raw } = collect(
    `process.stdout.write('this is not json\\n');\nprocess.stdout.write('{"v":1,"ts":1,"event":"log","level":"info","tag":"t","message":"m"}\\n');`,
  );
  await session.done;
  assert.equal(events.length, 1);
  assert.deepEqual(raw, ["this is not json"]);
});

test("ndjson_unknown_event_flagged", async () => {
  const { session, events } = collect(
    `process.stdout.write('{"v":1,"ts":1,"event":"future.event","x":1}\\n');\nprocess.stdout.write('{"v":1,"ts":2,"event":"session.ended","reason":"user"}\\n');`,
  );
  await session.done;
  assert.equal(events.length, 2);
  assert.equal(events[0]?.event, "future.event");
  assert.equal(events[0]?.unknown, true);
  assert.equal(events[1]?.event, "session.ended");
  assert.equal(events[1]?.unknown, false);
});

test("ndjson_stop_escalates_signals", async () => {
  const dir = tempDir();
  const cli = fakeCli(
    dir,
    "vatra",
    `process.on("SIGINT", () => {});\nprocess.on("SIGTERM", () => {});\nsetInterval(() => {}, 1000);`,
  );
  const delays: number[] = [];
  const fakeSleep = async (ms: number) => {
    delays.push(ms);
  };
  const session = spawnNdjson(cli, ["--ndjson"], {
    onEvent: () => {},
    sleep: fakeSleep,
  });
  await session.stop();
  const code = await session.done;
  assert.deepEqual(delays, [3000, 3000]);
  assert.equal(code, null);
});
