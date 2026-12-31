import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export type Rule = { pattern: string; exclude: string[] };
export type Config = { rules: Rule[] };
export type Entry = { mtimeMs: number; size: number; hash: string };
export type State = {
  files: Record<string, Entry>;
  /** 自動で開くのを止める期限 (ミリ秒)。null は停止していない */
  pausedUntil: number | "forever" | null;
};

const STALE_LOCK_MS = 30_000;

export function homeDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.HIRAKU_HOME || join(homedir(), ".hiraku");
}

/** 利用者が書いた設定なので、壊れていても黙って捨てず例外にする */
export function loadConfig(home: string): Config {
  const path = join(home, "config.json");
  const text = readIfExists(path);
  if (text === null) return { rules: [] };
  const value = parse(text);
  if (!isConfig(value)) throw new Error(`設定ファイルを読めません: ${path}`);
  return value;
}

export function saveConfig(home: string, config: Config): void {
  writeJson(home, "config.json", config);
}

/** 状態は作り直せるので、壊れていれば無いものとして扱う */
export function loadState(home: string): State | null {
  const text = readIfExists(join(home, "state.json"));
  const value = text === null ? null : parse(text);
  return isState(value) ? value : null;
}

export function saveState(home: string, state: State): void {
  writeJson(home, "state.json", state);
}

export function isPaused(state: State, now: number): boolean {
  if (state.pausedUntil === null) return false;
  return state.pausedUntil === "forever" || state.pausedUntil > now;
}

/** 他のプロセスと重ならないように fn を動かす。待っても空かなければ undefined */
export async function withLock<T>(
  home: string,
  fn: () => Promise<T>,
  waitMs = 3000,
): Promise<T | undefined> {
  mkdirSync(home, { recursive: true });
  const lock = join(home, "lock");
  const deadline = Date.now() + waitMs;
  while (!tryLock(lock)) {
    if (Date.now() >= deadline) return undefined;
    await sleep(20);
  }
  try {
    return await fn();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

function tryLock(lock: string): boolean {
  try {
    mkdirSync(lock);
    return true;
  } catch (error) {
    // Windowsでは、削除中のフォルダを作ろうとすると EPERM になる
    if (!["EEXIST", "EPERM"].includes(codeOf(error) ?? "")) throw error;
  }
  const made = statSync(lock, { throwIfNoEntry: false })?.mtimeMs;
  if (made !== undefined && Date.now() - made > STALE_LOCK_MS) {
    rmSync(lock, { recursive: true, force: true });
  }
  return false;
}

function readIfExists(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (codeOf(error) === "ENOENT") return null;
    throw error;
  }
}

function writeJson(home: string, name: string, value: unknown): void {
  mkdirSync(home, { recursive: true });
  const temp = join(home, `${name}.${process.pid}.tmp`);
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temp, join(home, name));
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text.replace(/^\ufeff/, ""));
  } catch {
    return undefined;
  }
}

function codeOf(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | null)?.code;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isConfig(value: unknown): value is Config {
  return isRecord(value) && Array.isArray(value.rules) && value.rules.every((rule) =>
    isRecord(rule) && typeof rule.pattern === "string" &&
    Array.isArray(rule.exclude) && rule.exclude.every((x) => typeof x === "string"));
}

function isState(value: unknown): value is State {
  if (!isRecord(value) || !isRecord(value.files)) return false;
  const until = value.pausedUntil;
  if (until !== null && until !== "forever" && typeof until !== "number") return false;
  return Object.values(value.files).every((entry) =>
    isRecord(entry) && typeof entry.mtimeMs === "number" &&
    typeof entry.size === "number" && typeof entry.hash === "string");
}
