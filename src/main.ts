import { text } from "node:stream/consumers";
import { run, type Deps } from "./commands.ts";
import { onSessionStart, onStop } from "./hook.ts";
import { openPath } from "./open.ts";
import { homeDir } from "./store.ts";

const argv = process.argv.slice(2);
const deps: Deps = {
  home: homeDir(),
  cwd: process.cwd(),
  now: Date.now,
  open: openPath,
  out: (line) => console.log(line),
};

if (argv[0] === "hook") {
  const input = parseJson(await text(process.stdin).catch(() => ""));
  // 入力を読めないと作業中かどうか分からないので、何もしない
  const output = input === undefined ? {} : await onStop(input, deps);
  if (output.systemMessage) process.stdout.write(JSON.stringify(output));
} else if (argv[0] === "session-start") {
  process.stdout.write(onSessionStart(deps));
} else {
  process.exitCode = await run(argv, deps);
}

function parseJson(source: string): unknown {
  try {
    return JSON.parse(source);
  } catch {
    return undefined;
  }
}
