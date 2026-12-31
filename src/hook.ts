import { appendFileSync, mkdirSync } from "node:fs";
import { basename, join } from "node:path";
import type { Deps } from "./commands.ts";
import { scan } from "./scan.ts";
import { isPaused, loadConfig, loadState, saveState, withLock } from "./store.ts";

/** これらが動いている間は、まだ成果物を書き換える可能性がある */
const WORKER_TYPES = new Set(["subagent", "workflow", "teammate"]);

const SESSION_NOTE = `hiraku is active: when you finish responding, build outputs that changed and are \
registered with hiraku open automatically for the user. Do not open them yourself, \
unless the user asks you to open something.`;

/** Claude Codeの作業を止めないよう、何が起きても例外を出さない */
export async function onStop(input: unknown, deps: Deps): Promise<{ systemMessage?: string }> {
  try {
    if (hasRunningWorker(input)) return {};
    const message = await withLock(deps.home, () => openChanged(deps));
    return message ? { systemMessage: message } : {};
  } catch (error) {
    logError(deps.home, error);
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

async function openChanged({ home, now, open }: Deps): Promise<string | undefined> {
  const config = loadConfig(home);
  if (config.rules.length === 0) return undefined;
  const prev = loadState(home);
  const { changed, files } = await scan(config, prev);
  const paused = prev !== null && isPaused(prev, now());
  const [latest, ...others] = paused ? [] : changed;
  // 開けなかったときは保存せず、次の応答でもう一度試す
  if (latest) await open(latest);
  saveState(home, { files, pausedUntil: paused ? prev.pausedUntil : null });
  if (!latest) return undefined;
  const rest = others.map((path) => basename(path)).join(", ");
  return `▶ ${basename(latest)} を開きました${rest && ` (ほかに変更: ${rest})`}`;
}

function hasRunningWorker(input: unknown): boolean {
  const tasks = (input as { background_tasks?: unknown } | null)?.background_tasks;
  return Array.isArray(tasks) && tasks.some((task) =>
    WORKER_TYPES.has(task?.type) && task.status === "running");
}

function logError(home: string, error: unknown): void {
  try {
    mkdirSync(home, { recursive: true });
    const message = error instanceof Error ? error.message : String(error);
    appendFileSync(join(home, "error.log"), `${new Date().toISOString()} ${message}\n`);
  } catch {
    // 記録できなくても、Claude Codeの作業は止めない
  }
}
