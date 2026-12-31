# hiraku

[日本語](README.md)

**Opens what your coding agent just built, without being asked.**

If you keep typing "open it" after every change, hiraku does it for you. When Claude Code finishes
responding, hiraku checks your registered build outputs and opens the one that changed.

"Hiraku" (開く) is Japanese for "to open". The command-line messages are currently in Japanese.

## Install

Requires Node.js 22.20 or later.

```sh
npm install -g https://github.com/Kon20040818/hiraku/archive/refs/heads/main.tar.gz
claude plugin marketplace add Kon20040818/hiraku
claude plugin install hiraku@hiraku
```

Then register what you want opened. Keep the quotes around the pattern.

```sh
hiraku add "~/*/dist/*.html" --exclude index.html
```

If you give a folder, every HTML file inside it is included.
Files that already exist are not opened until their contents change.

## When it opens a file

- Claude Code finished responding and the **contents** of a registered file changed. A new timestamp alone does not count
- New files that match a pattern are opened too
- If several files changed, only the most recent one opens. The others are listed by name
- In a session with scheduled prompts, such as `/loop`, hiraku only lists what changed
- If subagents are still working in the background, hiraku waits for them
- If a shell command such as a build is running in the background, hiraku waits until the file has been unchanged for 2 seconds

Every registered file is checked, whichever folder Claude Code is running in.
This means a file another session is still working on may open early.

Changes made while hiraku is paused do not open after you resume. Run `hiraku` to open the latest one.

## Commands

| Command | What it does |
|---|---|
| `hiraku` | Open the most recently changed output |
| `hiraku add <pattern...> [--exclude <pattern>]` | Register outputs |
| `hiraku list` | Show patterns and the files they match |
| `hiraku remove <number>` | Remove a pattern |
| `hiraku pause [30m\|2h\|1d]` | Stop opening automatically. Without a duration, until you resume |
| `hiraku resume` | Start again |

## Safety

Files open in the default app for their type. If you register executables such as `.exe` files, they
**run** whenever they change. Only register locations that contain your own work.

## Troubleshooting

Run `hiraku list` to check that your file is found and hiraku is not paused. Errors are written to
`~/.hiraku/error.log`. All data stays in `~/.hiraku/`, and hiraku makes no network requests.

## Platforms

Tested by hand on Windows 11 only. macOS and Linux are intended to work but have not been checked yet.

## Uninstall

```sh
claude plugin uninstall hiraku@hiraku
claude plugin marketplace remove hiraku
npm uninstall -g hiraku-cli
```

Delete `~/.hiraku/` to remove your settings.

## License

[MIT](LICENSE)
