import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { findFiles, scan } from "../src/scan.ts";
import type { State } from "../src/store.ts";
import { put, tempDir } from "./helpers.ts";

function setup(t: TestContext) {
  const dir = tempDir(t);
  const a = put(join(dir, "game a/dist/A.html"), "a1", 1000);
  const b = put(join(dir, "作品/dist/B.html"), "b1", 1001);
  put(join(dir, "c/dist/index.html"), "c1", 1002);
  const pattern = `${dir.replaceAll("\\", "/")}/*/dist/*.html`;
  const config = { rules: [{ pattern, exclude: ["**/index.html"] }] };
  const first = async (): Promise<State> => ({
    files: (await scan(config, null)).files,
    pausedUntil: null,
  });
  return { dir, a, b, pattern, config, first };
}

test("除外したものを除いて見つける", (t) => {
  const { a, b, config } = setup(t);
  assert.deepEqual(findFiles(config).sort(), [a, b].sort());
});

test("2つのパターンに合うファイルも1件", (t) => {
  const { config, pattern } = setup(t);
  const twice = { rules: [...config.rules, { pattern, exclude: ["**/index.html"] }] };
  assert.equal(findFiles(twice).length, 2);
});

test("前回の状態が無ければ、変更なしとして全件を記録する", async (t) => {
  const { a, b, config } = setup(t);
  const result = await scan(config, null);
  assert.deepEqual(result.changed, []);
  assert.deepEqual(Object.keys(result.files).sort(), [a, b].sort());
});

test("中身が同じなら変更なし", async (t) => {
  const { config, first } = setup(t);
  assert.deepEqual((await scan(config, await first())).changed, []);
});

test("時刻だけ変わったら変更なしで、記録の時刻は新しくなる", async (t) => {
  const { a, config, first } = setup(t);
  const prev = await first();
  put(a, "a1", 2000);
  const result = await scan(config, prev);
  assert.deepEqual(result.changed, []);
  assert.equal(result.files[a]?.mtimeMs, 2_000_000);
});

test("中身が変わったものを、新しい順に返す", async (t) => {
  const { a, b, config, first } = setup(t);
  const prev = await first();
  put(a, "a2", 2000);
  put(b, "b2", 2001);
  assert.deepEqual((await scan(config, prev)).changed, [b, a]);
});

test("新しく増えたファイルは変更あり", async (t) => {
  const { dir, config, first } = setup(t);
  const prev = await first();
  const added = put(join(dir, "new/dist/N.html"), "n", 2000);
  assert.deepEqual((await scan(config, prev)).changed, [added]);
});

test("消えたファイルは記録から外れる", async (t) => {
  const { a, b, config, first } = setup(t);
  const prev = await first();
  rmSync(a);
  const result = await scan(config, prev);
  assert.deepEqual(result.changed, []);
  assert.deepEqual(Object.keys(result.files), [b]);
});

test("パターンに合うフォルダは無視する", async (t) => {
  const { dir, config, first } = setup(t);
  const prev = await first();
  put(join(dir, "d/dist/folder.html/x.txt"), "x", 2000);
  assert.deepEqual((await scan(config, prev)).changed, []);
});
