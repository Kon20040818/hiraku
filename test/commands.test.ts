import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { parseDuration, run } from "../src/commands.ts";
import { scan } from "../src/scan.ts";
import { loadConfig, loadState } from "../src/store.ts";
import { put, tempDir } from "./helpers.ts";

const slash = (path: string) => path.replaceAll("\\", "/");

function setup(t: TestContext) {
  const dir = tempDir(t);
  const home = join(dir, "home");
  const a = put(join(dir, "a/dist/A.html"), "a1", 1000);
  const b = put(join(dir, "b/dist/B.html"), "b1", 1001);
  const opened: string[] = [];
  const lines: string[] = [];
  const deps = {
    home, cwd: dir, now: () => 5000,
    open: async (path: string) => { opened.push(path); },
    out: (line: string) => { lines.push(line); },
  };
  const hiraku = (...argv: string[]) => { lines.length = 0; return run(argv, deps); };
  return { dir, home, a, b, opened, lines, deps, hiraku, text: () => lines.join("\n") };
}

test("add は今あるファイルを記録し、何も開かない", async (t) => {
  const { home, a, b, opened, hiraku, text } = setup(t);
  assert.equal(await hiraku("add", "*/dist/*.html"), 0);
  assert.match(text(), /2件/);
  assert.deepEqual(opened, []);
  assert.deepEqual(Object.keys(loadState(home)!.files).sort(), [a, b].sort());
});

test("add は相対パスとホームを絶対パスに直す", async (t) => {
  const { dir, home, hiraku } = setup(t);
  await hiraku("add", "*/dist/*.html", "~/hiraku-none/*.html");
  assert.deepEqual(loadConfig(home).rules.map((r) => r.pattern), [
    `${slash(dir)}/*/dist/*.html`,
    `${slash(homedir())}/hiraku-none/*.html`,
  ]);
});

test("add の除外は複数指定でき、名前だけでも効く", async (t) => {
  const { dir, home, hiraku } = setup(t);
  await hiraku("add", "*/dist/*.html", "--exclude", "A.html", "--exclude", "b/**");
  assert.deepEqual(loadConfig(home).rules[0]?.exclude, ["**/A.html", `${slash(dir)}/b/**`]);
  assert.deepEqual(loadState(home)?.files, {});
});

test("add にパターンが無ければ失敗する", async (t) => {
  assert.equal(await setup(t).hiraku("add"), 1);
});

test("2つ目の add は、まだ開いていない変更を消さない", async (t) => {
  const { dir, home, a, hiraku } = setup(t);
  await hiraku("add", "a/dist/*.html");
  put(a, "a2", 2000);
  await hiraku("add", "b/dist/*.html");
  assert.ok(dir);
  assert.deepEqual((await scan(loadConfig(home), loadState(home))).changed, [a]);
});

test("引数なしは最新の1件を開き、確認済みにする", async (t) => {
  const { home, a, opened, hiraku, text } = setup(t);
  await hiraku("add", "*/dist/*.html");
  put(a, "a2", 2000);
  assert.equal(await hiraku(), 0);
  assert.deepEqual(opened, [a]);
  assert.match(text(), /A\.html を開きました/);
  assert.deepEqual((await scan(loadConfig(home), loadState(home))).changed, []);
});

test("引数なしで対象が無ければ add を案内する", async (t) => {
  const { hiraku, text } = setup(t);
  assert.equal(await hiraku(), 1);
  assert.match(text(), /hiraku add/);
});

test("list は番号、パターン、除外、ファイル、停止中かどうかを表示する", async (t) => {
  const { a, hiraku, text } = setup(t);
  await hiraku("add", "*/dist/*.html", "--exclude", "B.html");
  await hiraku("pause");
  assert.equal(await hiraku("list"), 0);
  assert.match(text(), /1\. .*\/\*\/dist\/\*\.html/);
  assert.match(text(), /\*\*\/B\.html/);
  assert.ok(text().includes(a));
  assert.match(text(), /停止中/);
});

test("remove は番号で外し、無い番号は失敗する", async (t) => {
  const { home, hiraku } = setup(t);
  await hiraku("add", "a/*", "b/*");
  assert.equal(await hiraku("remove", "9"), 1);
  assert.equal(await hiraku("remove", "x"), 1);
  assert.equal(await hiraku("remove", "1"), 0);
  assert.match(loadConfig(home).rules.map((r) => r.pattern).join(), /^[^,]*\/b\/\*$/);
});

test("pause と resume", async (t) => {
  const { home, hiraku } = setup(t);
  assert.equal(await hiraku("pause", "2h"), 0);
  assert.equal(loadState(home)?.pausedUntil, 5000 + 7_200_000);
  assert.equal(await hiraku("pause"), 0);
  assert.equal(loadState(home)?.pausedUntil, "forever");
  assert.equal(await hiraku("pause", "abc"), 1);
  assert.equal(await hiraku("resume"), 0);
  assert.equal(loadState(home)?.pausedUntil, null);
});

test("状態が無いまま pause しても、今あるファイルを新しい変更とみなさない", async (t) => {
  const { home, hiraku } = setup(t);
  await hiraku("add", "*/dist/*.html");
  writeFileSync(join(home, "state.json"), "壊れ");
  await hiraku("pause");
  assert.deepEqual((await scan(loadConfig(home), loadState(home))).changed, []);
});

test("parseDuration", () => {
  assert.equal(parseDuration("30m"), 1_800_000);
  assert.equal(parseDuration("2h"), 7_200_000);
  assert.equal(parseDuration("1d"), 86_400_000);
  for (const bad of ["0h", "2", "h", "-1h", "1.5h"]) assert.equal(parseDuration(bad), null, bad);
});

test("help は成功、知らないコマンドとオプションは失敗", async (t) => {
  const { hiraku, text } = setup(t);
  assert.equal(await hiraku("--help"), 0);
  assert.match(text(), /hiraku pause/);
  assert.equal(await hiraku("nope"), 1);
  assert.equal(await hiraku("list", "--nope"), 1);
});

test("設定が壊れていれば、理由を出して失敗する", async (t) => {
  const { home, hiraku, text } = setup(t);
  await hiraku("add", "*/dist/*.html");
  writeFileSync(join(home, "config.json"), "壊れ");
  assert.equal(await hiraku("add", "x/*"), 1);
  assert.match(text(), /config\.json/);
});

test("探すのに時間がかかりすぎるパターンは、登録を断る", async (t) => {
  const { home, deps, text } = setup(t);
  assert.equal(await run(["add", "**/*.html"], { ...deps, scanLimitMs: 0 }), 1);
  assert.match(text(), /広すぎ/);
  assert.deepEqual(loadConfig(home).rules, []);
});

test("広すぎる登録があっても、list で番号を確かめて外せる", async (t) => {
  const { home, deps, hiraku, text } = setup(t);
  await hiraku("add", "**/*.html");
  assert.equal(await run(["list"], { ...deps, scanLimitMs: 0 }), 0);
  assert.match(text(), /1\. .*\n.*広すぎ/);
  assert.equal(await run(["remove", "1"], { ...deps, scanLimitMs: 0 }), 0);
  assert.deepEqual(loadConfig(home).rules, []);
});

test("フォルダを登録すると、中のHTMLが対象になる", async (t) => {
  const { dir, home, hiraku } = setup(t);
  assert.equal(await hiraku("add", "a/dist"), 0);
  assert.deepEqual(loadConfig(home).rules.map((r) => r.pattern), [`${slash(dir)}/a/dist/**/*.html`]);
  const added = put(join(dir, "a/dist/sub/N.html"), "n", 2000);
  assert.deepEqual((await scan(loadConfig(home), loadState(home))).changed, [added]);
});

test("空のパターンは断る", async (t) => {
  const { home, hiraku } = setup(t);
  assert.equal(await hiraku("add", ""), 1);
  assert.equal(await hiraku("add", "a/*", " "), 1);
  assert.deepEqual(loadConfig(home).rules, []);
});

test("同じパターンは増やさず、除外だけを更新する", async (t) => {
  const { home, hiraku } = setup(t);
  await hiraku("add", "a/*", "b/*", "a/*");
  await hiraku("add", "a/*", "--exclude", "x.html");
  assert.deepEqual(loadConfig(home).rules.map((r) => r.exclude), [["**/x.html"], []]);
});
