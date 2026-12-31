#!/usr/bin/env node

// src/main.ts
import { text } from "node:stream/consumers";

// src/commands.ts
import { statSync as statSync3 } from "node:fs";
import { homedir as homedir2 } from "node:os";
import { basename as basename2, resolve as resolve2 } from "node:path";
import { parseArgs } from "node:util";

// src/scan.ts
import { createHash } from "node:crypto";
import { createReadStream, existsSync, globSync, statSync } from "node:fs";
import { basename, isAbsolute, join, matchesGlob, parse, relative, resolve } from "node:path";
var SEPARATOR = process.platform === "win32" ? /[\\/]/ : /\//;
var TooWideError = class extends Error {
  constructor(pattern) {
    super(`\u30D1\u30BF\u30FC\u30F3\u304C\u5E83\u3059\u304E\u3066\u3001\u63A2\u3059\u306E\u306B\u6642\u9593\u304C\u304B\u304B\u308A\u3059\u304E\u307E\u3059: ${pattern}`);
  }
};
function findFiles(config, limitMs = Infinity) {
  const start = performance.now();
  const found = /* @__PURE__ */ new Set();
  for (const { pattern, exclude } of config.rules) {
    const search = (glob, cwd) => globSync(glob, {
      cwd,
      // フォルダやファイルを見るたびに呼ばれるので、ここで時間切れを確かめる
      exclude: () => {
        if (performance.now() - start >= limitMs) throw new TooWideError(pattern);
        return false;
      }
    });
    const { base, rest } = splitPattern(pattern);
    const paths = rest === "" ? [resolve(base)] : search(rest, base).map((x) => resolve(base, x));
    for (const path of paths) {
      if (!exclude.some((glob) => isExcluded(path, base, glob))) found.add(path);
    }
  }
  return [...found];
}
function splitPattern(pattern) {
  const { root } = parse(pattern);
  const segments = pattern.slice(root.length).split(SEPARATOR).filter(Boolean);
  let base = root;
  while (segments[0] !== void 0 && existsSync(join(base, segments[0]))) {
    base = join(base, segments.shift());
  }
  return { base, rest: segments.join("/") };
}
function isExcluded(path, ruleBase, exclude) {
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
function showDots(path) {
  return path.replace(/(^|[\\/])\./g, "$1");
}
async function scan(config, prev, limitMs = Infinity) {
  const files = {};
  const changed = [];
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
  const time = (path) => files[path]?.mtimeMs ?? 0;
  changed.sort((x, y) => time(y) - time(x));
  return { changed, files };
}
async function readEntry(path, before) {
  try {
    const stat = statSync(path);
    if (!stat.isFile()) return "missing";
    const { mtimeMs, size } = stat;
    if (before && before.mtimeMs === mtimeMs && before.size === size) return before;
    return { mtimeMs, size, hash: await hashFile(path) };
  } catch (error) {
    return error.code === "ENOENT" ? "missing" : "unreadable";
  }
}
async function hashFile(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

// src/store.ts
import { mkdirSync, readFileSync, renameSync, rmSync, statSync as statSync2, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join as join2 } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
var STALE_LOCK_MS = 3e4;
function homeDir(env = process.env) {
  return env.HIRAKU_HOME || join2(homedir(), ".hiraku");
}
function loadConfig(home) {
  const path = join2(home, "config.json");
  const text2 = readIfExists(path);
  if (text2 === null) return { rules: [] };
  const value = parse2(text2);
  if (!isConfig(value)) throw new Error(`\u8A2D\u5B9A\u30D5\u30A1\u30A4\u30EB\u3092\u8AAD\u3081\u307E\u305B\u3093: ${path}`);
  return value;
}
function saveConfig(home, config) {
  writeJson(home, "config.json", config);
}
function loadState(home) {
  const text2 = readIfExists(join2(home, "state.json"));
  const value = text2 === null ? null : parse2(text2);
  return isState(value) ? value : null;
}
function saveState(home, state) {
  writeJson(home, "state.json", state);
}
function isPaused(state, now) {
  if (state.pausedUntil === null) return false;
  return state.pausedUntil === "forever" || state.pausedUntil > now;
}
async function withLock(home, fn, waitMs = 3e3) {
  mkdirSync(home, { recursive: true });
  const lock = join2(home, "lock");
  const deadline = Date.now() + waitMs;
  while (!tryLock(lock)) {
    if (Date.now() >= deadline) return void 0;
    await sleep(20);
  }
  try {
    return await fn();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}
function tryLock(lock) {
  try {
    mkdirSync(lock);
    return true;
  } catch (error) {
    if (!["EEXIST", "EPERM"].includes(codeOf(error) ?? "")) throw error;
  }
  const made = statSync2(lock, { throwIfNoEntry: false })?.mtimeMs;
  if (made !== void 0 && Date.now() - made > STALE_LOCK_MS) {
    rmSync(lock, { recursive: true, force: true });
  }
  return false;
}
function readIfExists(path) {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (codeOf(error) === "ENOENT") return null;
    throw error;
  }
}
function writeJson(home, name, value) {
  mkdirSync(home, { recursive: true });
  const temp = join2(home, `${name}.${process.pid}.tmp`);
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}
`);
  renameSync(temp, join2(home, name));
}
function parse2(text2) {
  try {
    return JSON.parse(text2.replace(/^\ufeff/, ""));
  } catch {
    return void 0;
  }
}
function codeOf(error) {
  return error?.code;
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isConfig(value) {
  return isRecord(value) && Array.isArray(value.rules) && value.rules.every((rule) => isRecord(rule) && typeof rule.pattern === "string" && Array.isArray(rule.exclude) && rule.exclude.every((x) => typeof x === "string"));
}
function isState(value) {
  if (!isRecord(value) || !isRecord(value.files)) return false;
  const until = value.pausedUntil;
  if (until !== null && until !== "forever" && typeof until !== "number") return false;
  return Object.values(value.files).every((entry) => isRecord(entry) && typeof entry.mtimeMs === "number" && typeof entry.size === "number" && typeof entry.hash === "string");
}

// src/commands.ts
var ADD_LIMIT_MS = 2e3;
var HELP = `hiraku - AI\u304C\u4F5C\u3063\u305F\u6210\u679C\u7269\u3092\u3001\u983C\u307E\u308C\u308B\u524D\u306B\u958B\u304F

\u4F7F\u3044\u65B9:
  hiraku                          \u6700\u5F8C\u306B\u5909\u308F\u3063\u305F\u6210\u679C\u7269\u3092\u958B\u304F
  hiraku add <\u30D1\u30BF\u30FC\u30F3...>        \u6210\u679C\u7269\u3092\u767B\u9332\u3059\u308B
      --exclude <\u30D1\u30BF\u30FC\u30F3>        \u9664\u5916\u3059\u308B (\u8907\u6570\u6307\u5B9A\u3067\u304D\u307E\u3059)
  hiraku list                     \u767B\u9332\u3068\u3001\u898B\u3064\u304B\u3063\u305F\u30D5\u30A1\u30A4\u30EB\u3092\u8868\u793A\u3059\u308B
  hiraku remove <\u756A\u53F7>            \u767B\u9332\u3092\u5916\u3059
  hiraku pause [30m|2h|1d]        \u81EA\u52D5\u3067\u958B\u304F\u306E\u3092\u6B62\u3081\u308B
  hiraku resume                   \u81EA\u52D5\u3067\u958B\u304F\u306E\u3092\u518D\u958B\u3059\u308B

\u4F8B:
  hiraku add "~/*/dist/*.html" --exclude index.html`;
var UsageError = class extends Error {
};
async function run(argv2, deps2) {
  try {
    const { values, positionals } = parse3(argv2);
    if (values.help) {
      deps2.out(HELP);
      return 0;
    }
    const [command, ...args] = positionals;
    const done = await withLock(deps2.home, async () => {
      await dispatch(command, args, values.exclude ?? [], deps2);
      return true;
    });
    if (!done) throw new UsageError("\u5225\u306Ehiraku\u304C\u52D5\u3044\u3066\u3044\u307E\u3059\u3002\u5C11\u3057\u5F85\u3063\u3066\u304B\u3089\u8A66\u3057\u3066\u304F\u3060\u3055\u3044");
    return 0;
  } catch (error) {
    deps2.out(error instanceof Error ? error.message : String(error));
    return 1;
  }
}
function parse3(argv2) {
  try {
    return parseArgs({
      args: argv2,
      allowPositionals: true,
      options: {
        exclude: { type: "string", multiple: true },
        help: { type: "boolean", short: "h" }
      }
    });
  } catch (error) {
    throw new UsageError(`${error.message}

${HELP}`);
  }
}
async function dispatch(command, args, exclude, deps2) {
  switch (command) {
    case void 0:
      return openLatest(deps2);
    case "add":
      return add(args, exclude, deps2);
    case "list":
      return list(deps2);
    case "remove":
      return remove(args[0], deps2);
    case "pause":
      return pause(args[0], deps2);
    case "resume":
      return setPaused(null, "\u81EA\u52D5\u3067\u958B\u304F\u306E\u3092\u518D\u958B\u3057\u307E\u3057\u305F", deps2);
    default:
      throw new UsageError(`\u77E5\u3089\u306A\u3044\u30B3\u30DE\u30F3\u30C9\u3067\u3059: ${command}

${HELP}`);
  }
}
async function openLatest({ home, open, out }) {
  const prev = loadState(home);
  const { files } = await scan(loadConfig(home), prev);
  const [latest] = Object.entries(files).sort(([, x], [, y]) => y.mtimeMs - x.mtimeMs);
  if (!latest) {
    throw new UsageError('\u958B\u304F\u3082\u306E\u304C\u3042\u308A\u307E\u305B\u3093\u3002hiraku add "<\u30D1\u30BF\u30FC\u30F3>" \u3067\u767B\u9332\u3057\u3066\u304F\u3060\u3055\u3044');
  }
  await open(latest[0]);
  saveState(home, { files, pausedUntil: prev?.pausedUntil ?? null });
  out(`\u25B6 ${basename2(latest[0])} \u3092\u958B\u304D\u307E\u3057\u305F`);
}
async function add(patterns, exclude, deps2) {
  const { home, cwd, out, scanLimitMs = ADD_LIMIT_MS } = deps2;
  if (patterns.length === 0 || patterns.some((x) => x.trim() === "")) throw new UsageError("\u767B\u9332\u3059\u308B\u30D1\u30BF\u30FC\u30F3\u3092\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
  const before = loadConfig(home);
  const added = {
    rules: patterns.map((pattern) => ({
      pattern: filesIn(absolute(pattern, cwd)),
      exclude: exclude.map((glob) => absoluteExclude(glob, cwd))
    }))
  };
  const count = findFiles(added, scanLimitMs).length;
  const config = { rules: mergeRules(before.rules, added.rules) };
  const prev = loadState(home);
  const { files } = await scan(config, prev);
  if (prev) {
    for (const path of findFiles(before)) {
      const known = prev.files[path];
      if (known) files[path] = known;
      else delete files[path];
    }
  }
  saveConfig(home, config);
  saveState(home, { files, pausedUntil: prev?.pausedUntil ?? null });
  out(count > 0 ? `\u767B\u9332\u3057\u307E\u3057\u305F\u3002\u4ECA\u3042\u308B\u30D5\u30A1\u30A4\u30EB ${count}\u4EF6\u306F\u3001\u6B21\u306B\u5909\u308F\u3063\u305F\u3068\u304D\u306B\u958B\u304D\u307E\u3059` : "\u767B\u9332\u3057\u307E\u3057\u305F\u3002\u4ECA\u306F\u5408\u3046\u30D5\u30A1\u30A4\u30EB\u304C\u3042\u308A\u307E\u305B\u3093\u3002\u3067\u304D\u305F\u3089\u958B\u304D\u307E\u3059");
}
function list({ home, now, out, scanLimitMs = ADD_LIMIT_MS }) {
  const { rules } = loadConfig(home);
  if (rules.length === 0) out('\u767B\u9332\u304C\u3042\u308A\u307E\u305B\u3093\u3002hiraku add "<\u30D1\u30BF\u30FC\u30F3>" \u3067\u767B\u9332\u3057\u3066\u304F\u3060\u3055\u3044');
  rules.forEach((rule, index) => {
    out(`${index + 1}. ${rule.pattern}`);
    if (rule.exclude.length > 0) out(`   \u9664\u5916: ${rule.exclude.join(", ")}`);
    try {
      for (const path of findFiles({ rules: [rule] }, scanLimitMs)) out(`   - ${path}`);
    } catch (error) {
      if (!(error instanceof TooWideError)) throw error;
      out(`   \u26A0 \u5E83\u3059\u304E\u3066\u78BA\u304B\u3081\u304D\u308C\u307E\u305B\u3093\u3002hiraku remove ${index + 1} \u3067\u5916\u3057\u3066\u304F\u3060\u3055\u3044`);
    }
  });
  const state = loadState(home);
  if (state && isPaused(state, now())) {
    out(state.pausedUntil === "forever" ? "\u505C\u6B62\u4E2D\u3067\u3059\u3002hiraku resume \u3067\u518D\u958B\u3057\u307E\u3059" : `\u505C\u6B62\u4E2D\u3067\u3059 (${new Date(state.pausedUntil).toLocaleString()} \u307E\u3067)`);
  }
}
function remove(value, { home, out }) {
  const { rules } = loadConfig(home);
  const index = /^\d+$/.test(value ?? "") ? Number(value) - 1 : -1;
  const rule = rules[index];
  if (!rule) throw new UsageError("\u5916\u3059\u756A\u53F7\u3092\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044\u3002\u756A\u53F7\u306F hiraku list \u3067\u78BA\u8A8D\u3067\u304D\u307E\u3059");
  saveConfig(home, { rules: rules.filter((x) => x !== rule) });
  out(`\u5916\u3057\u307E\u3057\u305F: ${rule.pattern}`);
}
async function pause(value, deps2) {
  if (value === void 0) {
    return setPaused("forever", "\u81EA\u52D5\u3067\u958B\u304F\u306E\u3092\u6B62\u3081\u307E\u3057\u305F\u3002hiraku resume \u3067\u518D\u958B\u3057\u307E\u3059", deps2);
  }
  const duration = parseDuration(value);
  if (duration === null) throw new UsageError("\u6642\u9593\u306F 30m\u30012h\u30011d \u306E\u3088\u3046\u306B\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044");
  return setPaused(deps2.now() + duration, `\u81EA\u52D5\u3067\u958B\u304F\u306E\u3092 ${value} \u6B62\u3081\u307E\u3057\u305F`, deps2);
}
async function setPaused(pausedUntil, message, { home, out }) {
  const files = loadState(home)?.files ?? (await scan(loadConfig(home), null)).files;
  saveState(home, { files, pausedUntil });
  out(message);
}
function parseDuration(text2) {
  const match = /^(\d+)([mhd])$/.exec(text2);
  if (!match) return null;
  const unit = { m: 6e4, h: 36e5, d: 864e5 }[match[2]];
  return Number(match[1]) * unit || null;
}
function absolute(pattern, cwd) {
  const path = resolve2(cwd, pattern.replace(/^~(?=[\\/])/, () => homedir2()));
  return process.platform === "win32" ? path.replaceAll("\\", "/") : path;
}
function filesIn(pattern) {
  const isFolder = statSync3(pattern, { throwIfNoEntry: false })?.isDirectory() ?? false;
  return isFolder ? `${pattern.replace(/\/$/, "")}/**/*.html` : pattern;
}
function mergeRules(before, added) {
  const key = (rule) => process.platform === "win32" ? rule.pattern.toLowerCase() : rule.pattern;
  const rules = new Map(before.map((rule) => [key(rule), rule]));
  for (const rule of added) rules.set(key(rule), rule);
  return [...rules.values()];
}
function absoluteExclude(glob, cwd) {
  if (glob.startsWith("**")) return glob;
  return /[\\/]/.test(glob) ? absolute(glob, cwd) : `**/${glob}`;
}

// src/hook.ts
import { appendFileSync, mkdirSync as mkdirSync2 } from "node:fs";
import { basename as basename3, join as join3 } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
var WORKER_TYPES = /* @__PURE__ */ new Set(["subagent", "workflow", "teammate"]);
var MAX_TRIES = 3;
var SCAN_LIMIT_MS = 3e3;
var SHELL_TYPES = /* @__PURE__ */ new Set(["shell", "monitor"]);
var SETTLE_MS = 2e3;
var SESSION_NOTE = `hiraku is active: when you finish responding, build outputs that changed and are registered with hiraku open automatically for the user. Do not open them yourself, unless the user asks you to open something.`;
async function onStop(input, deps2) {
  try {
    if (hasRunning(input, WORKER_TYPES)) return {};
    const result = await withLock(deps2.home, async () => ({ message: await openChanged(deps2, {
      unattended: isUnattended(input),
      settle: hasRunning(input, SHELL_TYPES)
    }) }), deps2.lockWaitMs);
    if (!result) throw new Error("\u5225\u306Ehiraku\u304C\u52D5\u3044\u3066\u3044\u305F\u305F\u3081\u3001\u4ECA\u56DE\u306F\u78BA\u8A8D\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F");
    return result.message ? { systemMessage: result.message } : {};
  } catch (error) {
    logError(deps2.home, error);
    if (error instanceof TooWideError) {
      return { systemMessage: `\u26A0 ${error.message}
hiraku list \u3067\u756A\u53F7\u3092\u78BA\u304B\u3081\u3001hiraku remove \u3067\u5916\u3057\u3066\u304F\u3060\u3055\u3044` };
    }
    return {};
  }
}
function onSessionStart({ home, now }) {
  try {
    const state = loadState(home);
    if (loadConfig(home).rules.length === 0 || state && isPaused(state, now())) return "";
    return SESSION_NOTE;
  } catch (error) {
    logError(home, error);
    return "";
  }
}
async function openChanged({ home, now, open, sleep: sleep2 = wait, scanLimitMs = SCAN_LIMIT_MS }, { unattended, settle }) {
  const config = loadConfig(home);
  if (config.rules.length === 0) return void 0;
  const prev = loadState(home);
  let { changed, files } = await scan(config, prev, scanLimitMs);
  if (settle) {
    const restMs = () => {
      const age = now() - (files[changed[0] ?? ""]?.mtimeMs ?? 0);
      return age >= 0 && age < SETTLE_MS ? Math.ceil(SETTLE_MS - age) : 0;
    };
    if (restMs() > 0) {
      await sleep2(restMs());
      ({ changed, files } = await scan(config, prev, scanLimitMs));
      if (restMs() > 0) return void 0;
    }
  }
  const paused = prev !== null && isPaused(prev, now());
  const failed = [];
  let opened;
  for (const path of paused || unattended ? [] : changed.slice(0, MAX_TRIES)) {
    try {
      await open(path);
      opened = path;
      break;
    } catch (error) {
      logError(home, error, path);
      failed.push(path);
      const before = prev?.files[path];
      if (before) files[path] = before;
      else delete files[path];
    }
  }
  saveState(home, { files, pausedUntil: paused ? prev.pausedUntil : null });
  if (paused) return void 0;
  if (unattended && changed.length > 0) {
    return `\u5909\u66F4: ${names(changed)} (\u81EA\u52D5\u5B9F\u884C\u4E2D\u306A\u306E\u3067\u958B\u3044\u3066\u3044\u307E\u305B\u3093\u3002hiraku \u3067\u6700\u65B0\u3092\u958B\u3051\u307E\u3059)`;
  }
  if (opened === void 0) {
    return failed.length > 0 ? `\u26A0 ${names(failed)} \u3092\u958B\u3051\u307E\u305B\u3093\u3067\u3057\u305F\u3002\u8A73\u3057\u304F\u306F ~/.hiraku/error.log` : void 0;
  }
  const others = changed.filter((path) => path !== opened && !failed.includes(path));
  const notes = [
    failed.length > 0 ? `\u958B\u3051\u306A\u304B\u3063\u305F: ${names(failed)}` : "",
    others.length > 0 ? `\u307B\u304B\u306B\u5909\u66F4: ${names(others)}` : ""
  ].filter(Boolean);
  return `\u25B6 ${basename3(opened)} \u3092\u958B\u304D\u307E\u3057\u305F${notes.length > 0 ? ` (${notes.join("\u3001")})` : ""}`;
}
function names(paths) {
  return paths.map((path) => basename3(path)).join(", ");
}
function isUnattended(input) {
  const crons = input?.session_crons;
  return Array.isArray(crons) && crons.length > 0;
}
function hasRunning(input, types) {
  const tasks = input?.background_tasks;
  return Array.isArray(tasks) && tasks.some((task) => types.has(task?.type) && task.status === "running");
}
function logError(home, error, path) {
  try {
    mkdirSync2(home, { recursive: true });
    const message = error instanceof Error ? error.message : String(error);
    appendFileSync(join3(home, "error.log"), `${(/* @__PURE__ */ new Date()).toISOString()} ${path ? `${path}: ` : ""}${message}
`);
  } catch {
  }
}

// src/open.ts
import { spawn } from "node:child_process";
function launchFor(path, platform) {
  if (platform === "win32") {
    return {
      command: "powershell.exe",
      args: [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Invoke-Item -LiteralPath $env:HIRAKU_TARGET -ErrorAction Stop"
      ],
      env: { HIRAKU_TARGET: path }
    };
  }
  return { command: platform === "darwin" ? "open" : "xdg-open", args: [path] };
}
function launch({ command, args, env }, timeoutMs = 5e3) {
  return new Promise((resolve3, reject) => {
    const child = spawn(command, args, {
      env: { ...process.env, ...env },
      // Windows以外では、フックの終了に巻き込まれてアプリが閉じるのを防ぐ
      detached: process.platform !== "win32",
      shell: false,
      stdio: "ignore",
      windowsHide: true
    });
    const timer = setTimeout(() => {
      child.unref();
      resolve3();
    }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve3();
      else reject(new Error(`${command} \u304C\u7D42\u4E86\u30B3\u30FC\u30C9 ${code} \u3067\u5931\u6557\u3057\u307E\u3057\u305F`));
    });
  });
}
var openPath = (path) => launch(launchFor(path, process.platform));

// src/main.ts
var argv = process.argv.slice(2);
var deps = {
  home: homeDir(),
  cwd: process.cwd(),
  now: Date.now,
  open: openPath,
  out: (line) => console.log(line)
};
if (argv[0] === "hook") {
  const input = parseJson(await text(process.stdin).catch(() => ""));
  const output = input === void 0 ? {} : await onStop(input, deps);
  if (output.systemMessage) process.stdout.write(JSON.stringify(output));
} else if (argv[0] === "session-start") {
  process.stdout.write(onSessionStart(deps));
} else {
  process.exitCode = await run(argv, deps);
}
function parseJson(source) {
  try {
    return JSON.parse(source);
  } catch {
    return void 0;
  }
}
