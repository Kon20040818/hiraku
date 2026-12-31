import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { run } from "../src/commands.ts";
import { onSessionStart, onStop } from "../src/hook.ts";
import { put, tempDir } from "./helpers.ts";

async function setup(t: TestContext) {
  const dir = tempDir(t);
  const home = join(dir, "home");
  const file = (name: string) => join(dir, name, `dist/${name}.html`);
  for (const name of ["A", "B", "C"]) put(file(name), "1", 1000);
  const opened: string[] = [];
  const deps = {
    home, cwd: dir, now: () => 5000,
    open: async (path: string) => { opened.push(path); },
    out: () => {},
  };
  await run(["add", "*/dist/*.html"], deps);
  const change = (name: string, seconds: number) => put(file(name), `${seconds}`, seconds);
  const errors = () => existsSync(join(home, "error.log")) ? readFileSync(join(home, "error.log"), "utf8") : "";
  return { dir, home, opened, deps, file, change, errors };
}

test("変わった成果物を1回だけ開く", async (t) => {
  const { opened, deps, file, change } = await setup(t);
  change("A", 2000);
  assert.deepEqual(await onStop({}, deps), { systemMessage: "▶ A.html を開きました" });
  assert.deepEqual(await onStop({}, deps), {});
  assert.deepEqual(opened, [file("A")]);
});

test("複数変わったら最新だけ開き、残りは名前を出して次に持ち越さない", async (t) => {
  const { opened, deps, file, change } = await setup(t);
  change("C", 2000); change("B", 2001); change("A", 2002);
  assert.deepEqual(await onStop({}, deps), {
    systemMessage: "▶ A.html を開きました (ほかに変更: B.html, C.html)",
  });
  assert.deepEqual(await onStop({}, deps), {});
  assert.deepEqual(opened, [file("A")]);
});

test("変更が無ければ何もしない", async (t) => {
  const { opened, deps } = await setup(t);
  assert.deepEqual(await onStop({}, deps), {});
  assert.deepEqual(opened, []);
});

test("停止中の変更は開かず、再開後にも持ち越さない", async (t) => {
  const { opened, deps, change } = await setup(t);
  await run(["pause"], deps);
  change("A", 2000);
  assert.deepEqual(await onStop({}, deps), {});
  await run(["resume"], deps);
  assert.deepEqual(await onStop({}, deps), {});
  assert.deepEqual(opened, []);
});

test("停止の期限が過ぎたら開く", async (t) => {
  const { opened, deps, file, change } = await setup(t);
  await run(["pause", "1m"], deps);
  change("A", 2000);
  await onStop({}, { ...deps, now: () => 5000 + 60_000 });
  assert.deepEqual(opened, [file("A")]);
});

test("裏でエージェントが作業中なら待ち、終わってから開く", async (t) => {
  const { opened, deps, file, change } = await setup(t);
  change("A", 2000);
  for (const type of ["subagent", "workflow", "teammate"]) {
    const input = { background_tasks: [{ id: "1", type, status: "running" }] };
    assert.deepEqual(await onStop(input, deps), {}, type);
  }
  assert.deepEqual(opened, []);
  await onStop({ background_tasks: [{ id: "1", type: "subagent", status: "completed" }] }, deps);
  assert.deepEqual(opened, [file("A")]);
});

test("開発サーバーなどのシェルは待たない", async (t) => {
  const { opened, deps, file, change } = await setup(t);
  change("A", 2000);
  await onStop({ background_tasks: [{ id: "1", type: "shell", status: "running" }] }, deps);
  assert.deepEqual(opened, [file("A")]);
});

test("状態が壊れていれば開かずに記録し直す", async (t) => {
  const { home, opened, deps, file, change } = await setup(t);
  writeFileSync(join(home, "state.json"), "壊れ");
  assert.deepEqual(await onStop({}, deps), {});
  assert.deepEqual(opened, []);
  change("A", 2000);
  await onStop({}, deps);
  assert.deepEqual(opened, [file("A")]);
});

test("開けなければ記録に残し、次にもう一度試す", async (t) => {
  const { opened, deps, file, change, errors } = await setup(t);
  change("A", 2000);
  const failing = { ...deps, open: async () => { throw new Error("開けない"); } };
  assert.deepEqual(await onStop({}, failing), {
    systemMessage: "⚠ A.html を開けませんでした。詳しくは ~/.hiraku/error.log",
  });
  assert.match(errors(), /A\.html.*開けない/);
  await onStop({}, deps);
  assert.deepEqual(opened, [file("A")]);
});

test("最新が開けなければ次を開き、開けなかったものだけ次に試す", async (t) => {
  const { opened, deps, file, change } = await setup(t);
  change("A", 2001); change("B", 2000);
  const partly = { ...deps, open: async (path: string) => {
    if (path === file("A")) throw new Error("開けない");
    opened.push(path);
  } };
  assert.deepEqual(await onStop({}, partly), {
    systemMessage: "▶ B.html を開きました (開けなかった: A.html)",
  });
  await onStop({}, deps);
  assert.deepEqual(opened, [file("B"), file("A")]);
});

test("設定が壊れていても例外を出さず、記録に残す", async (t) => {
  const { home, deps, errors } = await setup(t);
  writeFileSync(join(home, "config.json"), "壊れ");
  assert.deepEqual(await onStop({}, deps), {});
  assert.match(errors(), /config\.json/);
});

test("同時に2回呼ばれても開くのは1回", async (t) => {
  const { opened, deps, file, change } = await setup(t);
  change("A", 2000);
  await Promise.all([onStop({}, deps), onStop({}, deps)]);
  assert.deepEqual(opened, [file("A")]);
});

test("想定外の入力でも動く", async (t) => {
  const { opened, deps, file, change } = await setup(t);
  change("A", 2000);
  await onStop(null, deps);
  assert.deepEqual(opened, [file("A")]);
  for (const input of ["x", { background_tasks: 1 }, { background_tasks: [null] }]) {
    assert.deepEqual(await onStop(input, deps), {});
  }
});

test("セッション開始時に、自分で開かなくてよいと伝える", async (t) => {
  const { home, deps } = await setup(t);
  assert.match(onSessionStart(deps), /hiraku.*Do not open/s);
  await run(["pause"], deps);
  assert.equal(onSessionStart(deps), "");
  await run(["resume"], deps);
  await run(["remove", "1"], deps);
  assert.equal(onSessionStart(deps), "");
  writeFileSync(join(home, "config.json"), "壊れ");
  assert.equal(onSessionStart(deps), "");
});

test("コマンドとして呼ぶと、入力が壊れていても終了コード0で、余計な出力をしない", async (t) => {
  const { home, deps } = await setup(t);
  const call = (command: string, input: string) => {
    const { status, stdout } = spawnSync(process.execPath,
      ["--experimental-strip-types", "src/main.ts", command],
      { input, encoding: "utf8", env: { ...process.env, HIRAKU_HOME: home } });
    return { status, stdout };
  };
  assert.deepEqual(call("hook", "壊れ"), { status: 0, stdout: "" });
  assert.deepEqual(call("hook", "{}"), { status: 0, stdout: "" });
  assert.deepEqual(call("session-start", "{}"), { status: 0, stdout: onSessionStart(deps) });
});

test("登録が広すぎて確かめきれなければ、打ち切って理由を出す", async (t) => {
  const { opened, deps, change, errors } = await setup(t);
  change("A", 2000);
  const { systemMessage } = await onStop({}, { ...deps, scanLimitMs: 0 });
  assert.match(systemMessage ?? "", /⚠.*広すぎ.*hiraku remove/s);
  assert.match(errors(), /広すぎ/);
  assert.deepEqual(opened, []);
});

test("定期実行の予定があるセッションでは開かず、名前だけ出して持ち越さない", async (t) => {
  const { opened, deps, change } = await setup(t);
  change("A", 2001); change("B", 2000);
  const input = { session_crons: [{ id: "1", schedule: "*/10 * * * *", recurring: true }] };
  assert.deepEqual(await onStop(input, deps), {
    systemMessage: "変更: A.html, B.html (自動実行中なので開いていません。hiraku で最新を開けます)",
  });
  assert.deepEqual(await onStop({ session_crons: [] }, deps), {});
  assert.deepEqual(opened, []);
});

/** 眠っている間に時計を進め、必要ならファイルを書き換える */
function clock(start: number, onSleep: (now: number) => void = () => {}) {
  let now = start;
  return {
    now: () => now,
    sleep: async (ms: number) => { now += ms; onSleep(now); },
  };
}
const building = { background_tasks: [{ id: "1", type: "shell", status: "running" }] };

test("裏のシェルが動いているときは、更新が落ち着いてから開く", async (t) => {
  const { opened, deps, file, change } = await setup(t);
  change("A", 2000);
  const { now, sleep } = clock(2_000_500);
  await onStop(building, { ...deps, now, sleep });
  assert.deepEqual(opened, [file("A")]);
  assert.ok(now() >= 2_002_000, "書き込みから2秒待つ");
});

test("裏のシェルが書き続けているなら開かず、次の応答で1回だけ開く", async (t) => {
  const { opened, deps, file, change } = await setup(t);
  change("A", 2000);
  const time = clock(2_000_500, (now) => change("A", now / 1000));
  assert.deepEqual(await onStop(building, { ...deps, ...time }), {});
  assert.deepEqual(opened, []);
  await onStop({}, deps);
  assert.deepEqual(opened, [file("A")]);
});

test("裏のシェルが無ければ待たない", async (t) => {
  const { opened, deps, file, change } = await setup(t);
  change("A", 2000);
  await onStop({}, { ...deps, now: () => 2_000_500, sleep: async () => assert.fail("待った") });
  assert.deepEqual(opened, [file("A")]);
});

test("ロックを待って諦めたら、開かずに理由を残す", async (t) => {
  const { home, opened, deps, change, errors } = await setup(t);
  change("A", 2000);
  mkdirSync(join(home, "lock"));
  assert.deepEqual(await onStop({}, { ...deps, lockWaitMs: 50 }), {});
  assert.match(errors(), /別のhiraku/);
  assert.deepEqual(opened, []);
});
