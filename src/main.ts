import { run } from "./commands.ts";
import { openPath } from "./open.ts";
import { homeDir } from "./store.ts";

process.exitCode = await run(process.argv.slice(2), {
  home: homeDir(),
  cwd: process.cwd(),
  now: Date.now,
  open: openPath,
  out: (line) => console.log(line),
});
