import { appendFileSync, mkdirSync } from "node:fs";
import { basename, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import type { Deps } from "./commands.ts";
import { scan, TooWideError } from "./scan.ts";
import { isPaused, loadConfig, loadState, saveState, withLock } from "./store.ts";

/** これらが動いている間は、まだ成果物を書き換える可能性がある */
const WORKER_TYPES = new Set(["subagent", "workflow", "teammate"]);

/** フックの制限時間を使い切らないよう、続けて試す数を抑える */
const MAX_TRIES = 3;

/** 応答を待たせすぎないよう、ファイル探しを打ち切る時間 */
const SCAN_LIMIT_MS = 3000;

/** 裏で動くシェルは終わらないこともあるので、終了ではなく更新が止まるのを待つ */
const SHELL_TYPES = new Set(["shell", "monitor"]);
const SETTLE_MS = 2000;

const SESSION_NOTE = `hiraku is active: when you finish responding, build outputs that changed and are \
registered with hiraku open automatically for the user. Do not open them yourself, \
unless the user asks you to open something.`;

/** Claude Codeの作業を止めないよう、何が起きても例外を出さない */
export async function onStop(input: unknown, deps: Deps): Promise<{ systemMessage?: string }> {
  try {
    if (hasRunning(input, WORKER_TYPES)) return {};
    const result = await withLock(deps.home, async () => ({ message: await openChanged(deps, {
      unattended: isUnattended(input),
      settle: hasRunning(input, SHELL_TYPES),
    }) }), deps.lockWaitMs);
    if (!result) throw new Error("別のhirakuが動いていたため、今回は確認できませんでした");
    return result.message ? { systemMessage: result.message } : {};
  } catch (error) {
    logError(deps.home, error);
    if (error instanceof TooWideError) {
      return { systemMessage: `⚠ ${error.message}\nhiraku list で番号を確かめ、hiraku remove で外してください` };
    }
    return {};
  }
}

export function onSessionStart({ home, now }: Deps): string {
  try {
    const state = loadState(home);
    if (loadConfig(home).rules.length === 0 || (state && isPaused(state, now()))) return "";
    return SESSION_NOTE;
  } catch (error) {
    logError(home, error);
    return "";
  }
}

async function openChanged(
  { home, now, open, sleep = wait, scanLimitMs = SCAN_LIMIT_MS }: Deps,
  { unattended, settle }: { unattended: boolean; settle: boolean },
): Promise<string | undefined> {
  const config = loadConfig(home);
  if (config.rules.length === 0) return undefined;
  const prev = loadState(home);
  let { changed, files } = await scan(config, prev, scanLimitMs);
  if (settle) {
    // changed は新しい順なので、先頭が落ち着いていれば全て落ち着いている
    const restMs = () => {
      const age = now() - (files[changed[0] ?? ""]?.mtimeMs ?? 0);
      return age >= 0 && age < SETTLE_MS ? Math.ceil(SETTLE_MS - age) : 0;
    };
    if (restMs() > 0) {
      await sleep(restMs());
      ({ changed, files } = await scan(config, prev, scanLimitMs));
      // まだ書いている途中なら記録もせず、次の応答で判定し直す
      if (restMs() > 0) return undefined;
    }
  }
  const paused = prev !== null && isPaused(prev, now());
  const failed: string[] = [];
  let opened: string | undefined;
  for (const path of paused || unattended ? [] : changed.slice(0, MAX_TRIES)) {
    try {
      await open(path);
      opened = path;
      break;
    } catch (error) {
      logError(home, error, path);
      failed.push(path);
      // 前の記録に戻し、次の応答でもう一度試す
      const before = prev?.files[path];
      if (before) files[path] = before;
      else delete files[path];
    }
  }
  saveState(home, { files, pausedUntil: paused ? prev.pausedUntil : null });
  if (paused) return undefined;
  if (unattended && changed.length > 0) {
    return `変更: ${names(changed)} (自動実行中なので開いていません。hiraku で最新を開けます)`;
  }
  if (opened === undefined) {
    return failed.length > 0
      ? `⚠ ${names(failed)} を開けませんでした。詳しくは ~/.hiraku/error.log`
      : undefined;
  }
  const others = changed.filter((path) => path !== opened && !failed.includes(path));
  const notes = [
    failed.length > 0 ? `開けなかった: ${names(failed)}` : "",
    others.length > 0 ? `ほかに変更: ${names(others)}` : "",
  ].filter(Boolean);
  return `▶ ${basename(opened)} を開きました${notes.length > 0 ? ` (${notes.join("、")})` : ""}`;
}

function names(paths: string[]): string {
  return paths.map((path) => basename(path)).join(", ");
}

/** /loop などの予定があるなら、見ている人がいないかもしれない */
function isUnattended(input: unknown): boolean {
  const crons = (input as { session_crons?: unknown } | null)?.session_crons;
  return Array.isArray(crons) && crons.length > 0;
}

function hasRunning(input: unknown, types: Set<string>): boolean {
  const tasks = (input as { background_tasks?: unknown } | null)?.background_tasks;
  return Array.isArray(tasks) && tasks.some((task) =>
    types.has(task?.type) && task.status === "running");
}

function logError(home: string, error: unknown, path?: string): void {
  try {
    mkdirSync(home, { recursive: true });
    const message = error instanceof Error ? error.message : String(error);
    appendFileSync(join(home, "error.log"), `${new Date().toISOString()} ${path ? `${path}: ` : ""}${message}\n`);
  } catch {
    // 記録できなくても、Claude Codeの作業は止めない
  }
}
