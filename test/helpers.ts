import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";

export function tempDir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "hiraku-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** ファイルを書き、更新時刻を秒単位で固定する */
export function put(path: string, text: string, seconds: number): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  utimesSync(path, seconds, seconds);
  return path;
}
