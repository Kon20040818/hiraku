import { statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { Opener } from "./open.ts";
import { findFiles, scan, TooWideError } from "./scan.ts";
import {
  isPaused, loadConfig, loadState, saveConfig, saveState, withLock,
  type Config, type Rule, type State,
} from "./store.ts";

export type Deps = {
  home: string;
  cwd: string;
  now: () => number;
  open: Opener;
  out: (line: string) => void;
  /** 別のhirakuが終わるのを待つ時間 */
  lockWaitMs?: number;
  sleep?: (ms: number) => Promise<unknown>;
  /** ファイル探しを打ち切るまでの時間 */
  scanLimitMs?: number;
};

/** 応答のたびに探すので、登録できるのはすぐ終わるものだけにする */
const ADD_LIMIT_MS = 2000;

const HELP = `hiraku - AIが作った成果物を、頼まれる前に開く

使い方:
  hiraku                          最後に変わった成果物を開く
  hiraku add <パターン...>        成果物を登録する
      --exclude <パターン>        除外する (複数指定できます)
  hiraku list                     登録と、見つかったファイルを表示する
  hiraku remove <番号>            登録を外す
  hiraku pause [30m|2h|1d]        自動で開くのを止める
  hiraku resume                   自動で開くのを再開する

例:
  hiraku add "~/*/dist/*.html" --exclude index.html`;

/** 利用者に見せて終了コード1で終わる失敗 */
class UsageError extends Error {}

export async function run(argv: string[], deps: Deps): Promise<number> {
  try {
    const { values, positionals } = parse(argv);
    if (values.help) {
      deps.out(HELP);
      return 0;
    }
    const [command, ...args] = positionals;
    const done = await withLock(deps.home, async () => {
      await dispatch(command, args, values.exclude ?? [], deps);
      return true;
    });
    if (!done) throw new UsageError("別のhirakuが動いています。少し待ってから試してください");
    return 0;
  } catch (error) {
    deps.out(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

function parse(argv: string[]) {
  try {
    return parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        exclude: { type: "string", multiple: true },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (error) {
    throw new UsageError(`${(error as Error).message}\n\n${HELP}`);
  }
}

async function dispatch(
  command: string | undefined, args: string[], exclude: string[], deps: Deps,
): Promise<void> {
  switch (command) {
    case undefined: return openLatest(deps);
    case "add": return add(args, exclude, deps);
    case "list": return list(deps);
    case "remove": return remove(args[0], deps);
    case "pause": return pause(args[0], deps);
    case "resume": return setPaused(null, "自動で開くのを再開しました", deps);
    default: throw new UsageError(`知らないコマンドです: ${command}\n\n${HELP}`);
  }
}

async function openLatest({ home, open, out }: Deps): Promise<void> {
  const prev = loadState(home);
  const { files } = await scan(loadConfig(home), prev);
  const [latest] = Object.entries(files).sort(([, x], [, y]) => y.mtimeMs - x.mtimeMs);
  if (!latest) {
    throw new UsageError('開くものがありません。hiraku add "<パターン>" で登録してください');
  }
  await open(latest[0]);
  saveState(home, { files, pausedUntil: prev?.pausedUntil ?? null });
  out(`▶ ${basename(latest[0])} を開きました`);
}

async function add(patterns: string[], exclude: string[], deps: Deps): Promise<void> {
  const { home, cwd, out, scanLimitMs = ADD_LIMIT_MS } = deps;
  if (patterns.length === 0 || patterns.some((x) => x.trim() === "")) throw new UsageError("登録するパターンを指定してください");
  const before = loadConfig(home);
  const added: Config = {
    rules: patterns.map((pattern) => ({
      pattern: filesIn(absolute(pattern, cwd)),
      exclude: exclude.map((glob) => absoluteExclude(glob, cwd)),
    })),
  };
  const count = findFiles(added, scanLimitMs).length;
  const config: Config = { rules: mergeRules(before.rules, added.rules) };
  const prev = loadState(home);
  const { files } = await scan(config, prev);
  if (prev) {
    // 登録済みの成果物に未確認の変更があれば、次に開けるよう前の記録を残す
    for (const path of findFiles(before)) {
      const known = prev.files[path];
      if (known) files[path] = known;
      else delete files[path];
    }
  }
  saveConfig(home, config);
  saveState(home, { files, pausedUntil: prev?.pausedUntil ?? null });
  out(count > 0
    ? `登録しました。今あるファイル ${count}件は、次に変わったときに開きます`
    : "登録しました。今は合うファイルがありません。できたら開きます");
}

function list({ home, now, out, scanLimitMs = ADD_LIMIT_MS }: Deps): void {
  const { rules } = loadConfig(home);
  if (rules.length === 0) out('登録がありません。hiraku add "<パターン>" で登録してください');
  rules.forEach((rule, index) => {
    out(`${index + 1}. ${rule.pattern}`);
    if (rule.exclude.length > 0) out(`   除外: ${rule.exclude.join(", ")}`);
    try {
      for (const path of findFiles({ rules: [rule] }, scanLimitMs)) out(`   - ${path}`);
    } catch (error) {
      if (!(error instanceof TooWideError)) throw error;
      out(`   ⚠ 広すぎて確かめきれません。hiraku remove ${index + 1} で外してください`);
    }
  });
  const state = loadState(home);
  if (state && isPaused(state, now())) {
    out(state.pausedUntil === "forever"
      ? "停止中です。hiraku resume で再開します"
      : `停止中です (${new Date(state.pausedUntil as number).toLocaleString()} まで)`);
  }
}

function remove(value: string | undefined, { home, out }: Deps): void {
  const { rules } = loadConfig(home);
  const index = /^\d+$/.test(value ?? "") ? Number(value) - 1 : -1;
  const rule = rules[index];
  if (!rule) throw new UsageError("外す番号を指定してください。番号は hiraku list で確認できます");
  saveConfig(home, { rules: rules.filter((x) => x !== rule) });
  out(`外しました: ${rule.pattern}`);
}

async function pause(value: string | undefined, deps: Deps): Promise<void> {
  if (value === undefined) {
    return setPaused("forever", "自動で開くのを止めました。hiraku resume で再開します", deps);
  }
  const duration = parseDuration(value);
  if (duration === null) throw new UsageError("時間は 30m、2h、1d のように指定してください");
  return setPaused(deps.now() + duration, `自動で開くのを ${value} 止めました`, deps);
}

async function setPaused(
  pausedUntil: State["pausedUntil"], message: string, { home, out }: Deps,
): Promise<void> {
  const files = loadState(home)?.files ?? (await scan(loadConfig(home), null)).files;
  saveState(home, { files, pausedUntil });
  out(message);
}

export function parseDuration(text: string): number | null {
  const match = /^(\d+)([mhd])$/.exec(text);
  if (!match) return null;
  const unit = { m: 60_000, h: 3_600_000, d: 86_400_000 }[match[2] as "m" | "h" | "d"];
  return Number(match[1]) * unit || null;
}

function absolute(pattern: string, cwd: string): string {
  const path = resolve(cwd, pattern.replace(/^~(?=[\\/])/, () => homedir()));
  return process.platform === "win32" ? path.replaceAll("\\", "/") : path;
}

/** フォルダなら、その中のHTMLを指すパターンにする */
function filesIn(pattern: string): string {
  const isFolder = statSync(pattern, { throwIfNoEntry: false })?.isDirectory() ?? false;
  return isFolder ? `${pattern.replace(/\/$/, "")}/**/*.html` : pattern;
}

/** 同じパターンが2つあると片方の除外が効かなくなるので、後のものに置き換える */
function mergeRules(before: Rule[], added: Rule[]): Rule[] {
  const key = (rule: Rule) =>
    process.platform === "win32" ? rule.pattern.toLowerCase() : rule.pattern;
  const rules = new Map(before.map((rule) => [key(rule), rule]));
  for (const rule of added) rules.set(key(rule), rule);
  return [...rules.values()];
}

function absoluteExclude(glob: string, cwd: string): string {
  if (glob.startsWith("**")) return glob;
  return /[\\/]/.test(glob) ? absolute(glob, cwd) : `**/${glob}`;
}
