import assert from "node:assert/strict";
import { test } from "node:test";
import { launch, launchFor } from "../src/open.ts";

const path = "C:\\a b\\作品's & $x.html";

test("Windowsではパスを環境変数で渡し、コマンドに埋め込まない", () => {
  assert.deepEqual(launchFor(path, "win32"), {
    command: "powershell.exe",
    args: ["-NoProfile", "-NonInteractive", "-Command",
      "Invoke-Item -LiteralPath $env:HIRAKU_TARGET -ErrorAction Stop"],
    env: { HIRAKU_TARGET: path },
  });
});

test("macOSとLinuxではパスを1つの引数で渡す", () => {
  assert.deepEqual(launchFor(path, "darwin"), { command: "open", args: [path] });
  assert.deepEqual(launchFor(path, "linux"), { command: "xdg-open", args: [path] });
});

const node = (code: string) => ({ command: process.execPath, args: ["-e", code] });

test("正常に終われば成功し、環境変数も届く", async () => {
  await launch({ ...node("process.exit(process.env.HIRAKU_TARGET === 'あ' ? 0 : 1)"), env: { HIRAKU_TARGET: "あ" } });
});

test("異常終了と起動失敗は例外になる", async () => {
  await assert.rejects(launch(node("process.exit(3)")), /3/);
  await assert.rejects(launch({ command: "hiraku-no-such-command", args: [] }), /ENOENT/);
});

test("開いたまま終わらないアプリは、開けたものとして待つのをやめる", async () => {
  const start = Date.now();
  await launch(node("setTimeout(() => {}, 3000)"), 200);
  assert.ok(Date.now() - start < 2000);
});
