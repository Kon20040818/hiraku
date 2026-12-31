import { createHash } from "node:crypto";
import { createReadStream, globSync, statSync } from "node:fs";
import { matchesGlob, resolve } from "node:path";
import type { Config, Entry, State } from "./store.ts";

export type ScanResult = {
  /** 前回から中身が変わったファイル。更新時刻の新しい順 */
  changed: string[];
  /** 次の比較のために保存する記録 */
  files: Record<string, Entry>;
};

export function findFiles(config: Config): string[] {
  const found = new Set<string>();
  for (const { pattern, exclude } of config.rules) {
    for (const match of globSync(pattern)) {
      const path = resolve(match);
      if (!exclude.some((glob) => matchesGlob(path, glob))) found.add(path);
    }
  }
  return [...found];
}

/** prev が null なら比べる相手がないので、何も変更ありとせず記録だけ作る */
export async function scan(config: Config, prev: State | null): Promise<ScanResult> {
  const files: Record<string, Entry> = {};
  const changed: string[] = [];
  for (const path of findFiles(config)) {
    const before = prev?.files[path];
    const now = await readEntry(path, before);
    if (now === "missing") continue;
    if (now === "unreadable") {
      if (before) files[path] = before;
      continue;
    }
    files[path] = now;
    if (prev && before?.hash !== now.hash) changed.push(path);
  }
  const time = (path: string) => files[path]?.mtimeMs ?? 0;
  changed.sort((x, y) => time(y) - time(x));
  return { changed, files };
}

async function readEntry(
  path: string,
  before: Entry | undefined,
): Promise<Entry | "missing" | "unreadable"> {
  try {
    const stat = statSync(path);
    if (!stat.isFile()) return "missing";
    const { mtimeMs, size } = stat;
    if (before && before.mtimeMs === mtimeMs && before.size === size) return before;
    return { mtimeMs, size, hash: await hashFile(path) };
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "unreadable";
  }
}

async function hashFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}
