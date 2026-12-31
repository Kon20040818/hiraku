// 数日分の使い方を仮想の時計で再現し、毎回の動きを「あるべき動き」と比べる
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import { run } from "../src/commands.ts";
import { onStop } from "../src/hook.ts";
import { put, tempDir } from "./helpers.ts";

const DAYS = 5;
const TURNS_PER_DAY = 120;
const MINUTE = 60_000;

/** 種が同じなら同じ順番になる乱数 */
function randomFrom(seed: number): () => number {
  let x = seed;
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x / 2 ** 32;
  };
}

for (const seed of [1, 2, 3]) {
  test(`${DAYS}日分の使い方を再現する (種 ${seed})`, async (t) => {
    const dir = tempDir(t);
    const home = join(dir, "home");
    const random = randomFrom(seed);
    const chance = (p: number) => random() < p;
    const pick = <T>(xs: T[]): T => xs[Math.floor(random() * xs.length)]!;

    let now = Date.UTC(2027, 0, 1);
    let opened: string[] = [];
    const broken = new Set<string>();
    const deps = {
      home, cwd: dir, now: () => now, out: () => {},
      open: async (path: string) => {
        if (broken.has(path)) throw new Error("開けない");
        opened.push(path);
      },
    };

    // あるべき動きを決めるための、道具とは別の記録
    const works = new Map<string, { text: string; time: number }>();
    let seen: Map<string, string> | null = new Map();
    let pausedUntil = 0;
    let version = 0;
    const count = { opened: 0, quiet: 0, paused: 0, waited: 0, failed: 0, corrupt: 0, twice: 0 };

    const save = (path: string, text: string) => {
      now += 1000;
      works.set(path, { text, time: now });
      put(path, text, now / 1000);
    };
    const newWork = () => save(join(dir, `作品 ${++version}`, "dist", `W${version}.html`), `v${version}`);

    for (let i = 0; i < 4; i++) newWork();
    assert.equal(await run(["add", "*/dist/*.html", "--exclude", "index.html"], deps), 0);
    for (const [path, { text }] of works) seen.set(path, text);

    for (let turn = 0; turn < DAYS * TURNS_PER_DAY; turn++) {
      now += Math.floor(random() * 24 * MINUTE);

      if (chance(0.5)) for (let n = pick([1, 1, 1, 2, 4]); n > 0; n--) save(pick([...works.keys()]), `v${++version}`);
      if (chance(0.1)) { const path = pick([...works.keys()]); save(path, works.get(path)!.text); }
      if (chance(0.04)) newWork();
      if (chance(0.03)) put(join(dir, "作品 1", "dist", "index.html"), `${++version}`, now / 1000);
      if (chance(0.02) && works.size > 3) { const path = pick([...works.keys()]); rmSync(path); works.delete(path); }
      if (chance(0.03)) { await run(["pause", "2h"], deps); pausedUntil = now + 120 * MINUTE; seen ??= current(); }
      if (chance(0.02)) { await run(["pause"], deps); pausedUntil = Infinity; seen ??= current(); }
      if (chance(0.06)) { await run(["resume"], deps); pausedUntil = 0; seen ??= current(); }
      if (chance(0.01)) { writeFileSync(join(home, "state.json"), "{壊れ"); seen = null; pausedUntil = 0; count.corrupt++; }
      broken.clear();
      if (chance(0.1)) {
        // 直したばかりのものほど開かれるので、新しい順に選ぶ
        const recent = [...works].sort(([, x], [, y]) => y.time - x.time).map(([path]) => path);
        for (const path of recent.slice(0, pick([1, 2, 3, 4]))) broken.add(path);
      }
      const working = chance(0.1);
      const twice = !working && broken.size === 0 && chance(0.1);

      const expected: string[] = [];
      const failed: string[] = [];
      if (working) {
        count.waited++;
      } else {
        const changed = [...works.entries()]
          .filter(([path, { text }]) => seen !== null && seen.get(path) !== text)
          .sort(([, x], [, y]) => y.time - x.time).map(([path]) => path);
        const before = seen;
        seen = current();
        if (pausedUntil > now) count.paused++;
        else for (const path of changed.slice(0, 3)) {
          if (!broken.has(path)) { expected.push(path); break; }
          failed.push(path);
          const old = before?.get(path);
          if (old === undefined) seen.delete(path); else seen.set(path, old);
        }
      }

      opened = [];
      const input = { background_tasks: working ? [{ type: "subagent", status: "running" }] : [] };
      const results = await Promise.all(Array.from({ length: twice ? 2 : 1 }, () => onStop(input, deps)));
      const where = `種 ${seed}、${turn}回目`;
      assert.deepEqual(opened, expected, where);
      const message = results.map((x) => x.systemMessage ?? "").join("");
      for (const path of [...expected, ...failed]) assert.ok(message.includes(basename(path)), where);
      if (expected.length + failed.length === 0) assert.equal(message, "", where);

      if (twice) count.twice++;
      if (failed.length > 0) count.failed++;
      if (expected.length > 0) count.opened++; else count.quiet++;
    }
    for (const [name, n] of Object.entries(count)) assert.ok(n > 0, `${name} の場面が一度も無い`);
    t.diagnostic(JSON.stringify(count));

    function current(): Map<string, string> {
      return new Map([...works].map(([path, { text }]) => [path, text]));
    }
  });
}
