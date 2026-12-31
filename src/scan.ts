import { createHash } from "node:crypto";
import { createReadStream, existsSync, globSync, statSync } from "node:fs";
import { basename, isAbsolute, join, matchesGlob, parse, relative, resolve } from "node:path";
import type { Config, Entry, State } from "./store.ts";

const SEPARATOR = process.platform === "win32" ? /[\\/]/ : /\//;

export type ScanResult = {
  /** 前回から中身が変わったファイル。更新時刻の新しい順 */
  changed: string[];
  /** 次の比較のために保存する記録 */
  files: Record<string, Entry>;
};

/** 広すぎるパターンで、決めた時間内に探し終わらなかった */
export class TooWideError extends Error {
  constructor(pattern: string) {
    super(`パターンが広すぎて、探すのに時間がかかりすぎます: ${pattern}`);
  }
}

export function findFiles(config: Config, limitMs = Infinity): string[] {
  const start = performance.now();
  const found = new Set<string>();
  for (const { pattern, exclude } of config.rules) {
    const search = (glob: string, cwd: string) => globSync(glob, {
      cwd,
      // フォルダやファイルを見るたびに呼ばれるので、ここで時間切れを確かめる
      exclude: () => {
        if (performance.now() - start >= limitMs) throw new TooWideError(pattern);
        return false;
      },
    });
    const { base, rest } = splitPattern(pattern);
    const paths = rest === "" ? [resolve(base)] : search(rest, base).map((x) => resolve(base, x));
    for (const path of paths) {
      if (!exclude.some((glob) => isExcluded(path, base, glob))) found.add(path);
    }
  }
  return [...found];
}

/**
 * 実在するところまでを base、残りをパターンとして分ける。
 * 「work [v2]」のようなフォルダ名の記号を、パターンと取り違えないため
 */
function splitPattern(pattern: string): { base: string; rest: string } {
  const { root } = parse(pattern);
  const segments = pattern.slice(root.length).split(SEPARATOR).filter(Boolean);
  let base = root;
  while (segments[0] !== undefined && existsSync(join(base, segments[0]))) {
    base = join(base, segments.shift()!);
  }
  return { base, rest: segments.join("/") };
}

/** 除外に合うのがフォルダなら、その中身も除く */
function isExcluded(path: string, ruleBase: string, exclude: string): boolean {
  let from = ruleBase;
  let glob = exclude;
  if (!exclude.startsWith("**")) ({ base: from, rest: glob } = splitPattern(exclude));
  const inside = relative(from, path);
  if (inside.startsWith("..") || isAbsolute(inside)) return false;
  if (glob === "") return true;
  const target = showDots(inside || basename(path));
  const wanted = showDots(glob.replace(/[\\/]+$/, ""));
  return matchesGlob(target, wanted) || matchesGlob(target, `${wanted}/**`);
}

/** matchesGlob の ** は「.」で始まる名前を飛ばすので、先頭の「.」を別の文字に置き換えて比べる */
function showDots(path: string): string {
  return path.replace(/(^|[\\/])\./g, "$1\u0001");
}

/** prev が null なら比べる相手がないので、何も変更ありとせず記録だけ作る */
export async function scan(
  config: Config, prev: State | null, limitMs = Infinity,
): Promise<ScanResult> {
  const files: Record<string, Entry> = {};
  const changed: string[] = [];
  for (const path of findFiles(config, limitMs)) {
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
