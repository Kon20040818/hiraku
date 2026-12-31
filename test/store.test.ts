import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import {
  homeDir, isPaused, loadConfig, loadState, saveConfig, saveState, withLock, type State,
} from "../src/store.ts";
import { tempDir } from "./helpers.ts";

test("HIRAKU_HOME があれば保存先に使う", () => {
  assert.equal(homeDir({ HIRAKU_HOME: "X" }), "X");
  assert.match(homeDir({}), /\.hiraku$/);
});

test("保存した設定と状態をそのまま読める", (t) => {
  const home = join(tempDir(t), "まだ無い");
  const config = { rules: [{ pattern: "C:/a/*.html", exclude: ["**/index.html"] }] };
  const state: State = {
    files: { "C:\\a\\作品.html": { mtimeMs: 1.5, size: 2, hash: "h" } },
    pausedUntil: "forever",
  };
  saveConfig(home, config);
  saveState(home, state);
  assert.deepEqual(loadConfig(home), config);
  assert.deepEqual(loadState(home), state);
});

test("設定が無ければ空、状態が無ければ null", (t) => {
  const home = tempDir(t);
  assert.deepEqual(loadConfig(home), { rules: [] });
  assert.equal(loadState(home), null);
});

test("壊れた設定は例外になり、ファイルは書き換わらない", (t) => {
  const home = tempDir(t);
  for (const bad of ["{ 壊れ", "null", '{"rules":[{"pattern":1}]}']) {
    writeFileSync(join(home, "config.json"), bad);
    assert.throws(() => loadConfig(home), /config\.json/);
    assert.equal(readFileSync(join(home, "config.json"), "utf8"), bad);
  }
});

test("壊れた状態は null", (t) => {
  const home = tempDir(t);
  for (const bad of ["{ 壊れ", "null", "{}", '{"files":{"a":null},"pausedUntil":null}']) {
    writeFileSync(join(home, "state.json"), bad);
    assert.equal(loadState(home), null, bad);
  }
});

test("isPaused は期限まで true", () => {
  const at = (pausedUntil: State["pausedUntil"]) => isPaused({ files: {}, pausedUntil }, 1000);
  assert.equal(at(null), false);
  assert.equal(at("forever"), true);
  assert.equal(at(1001), true);
  assert.equal(at(1000), false);
});

test("withLock を同時に2つ呼ぶと順番に動く", async (t) => {
  const home = tempDir(t);
  const log: string[] = [];
  const job = (name: string) => withLock(home, async () => {
    log.push(`${name}開始`);
    await sleep(60);
    log.push(`${name}終了`);
  });
  await Promise.all([job("a"), job("b")]);
  assert.deepEqual(log, ["a開始", "a終了", "b開始", "b終了"]);
});

test("ロックが取れなければ undefined を返し、fn を呼ばない", async (t) => {
  const home = tempDir(t);
  mkdirSync(join(home, "lock"));
  let called = false;
  assert.equal(await withLock(home, async () => { called = true; return 1; }, 80), undefined);
  assert.equal(called, false);
});

test("30秒より古いロックは捨てて進む", async (t) => {
  const home = tempDir(t);
  const lock = join(home, "lock");
  mkdirSync(lock);
  const old = Date.now() / 1000 - 31;
  utimesSync(lock, old, old);
  assert.equal(await withLock(home, async () => 1, 80), 1);
});

test("fn が失敗してもロックは残らない", async (t) => {
  const home = tempDir(t);
  await assert.rejects(withLock(home, async () => { throw new Error("x"); }), /x/);
  assert.equal(existsSync(join(home, "lock")), false);
});

test("BOM付きで保存された設定も読める", (t) => {
  const home = tempDir(t);
  writeFileSync(join(home, "config.json"), '\ufeff{"rules":[]}');
  assert.deepEqual(loadConfig(home), { rules: [] });
});
