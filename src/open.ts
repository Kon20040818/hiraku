import { spawn } from "node:child_process";

export type Launch = { command: string; args: string[]; env?: Record<string, string> };

/** 既定のアプリでファイルを開く。失敗したら例外 */
export type Opener = (path: string) => Promise<void>;

export function launchFor(path: string, platform: NodeJS.Platform): Launch {
  if (platform === "win32") {
    return {
      command: "powershell.exe",
      args: ["-NoProfile", "-NonInteractive", "-Command",
        "Invoke-Item -LiteralPath $env:HIRAKU_TARGET -ErrorAction Stop"],
      env: { HIRAKU_TARGET: path },
    };
  }
  return { command: platform === "darwin" ? "open" : "xdg-open", args: [path] };
}

/** 開いたアプリが終わるまで戻らない環境もあるので、timeoutMs を過ぎたら開けたとみなす */
export function launch({ command, args, env }: Launch, timeoutMs = 5000): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: { ...process.env, ...env },
      // Windows以外では、フックの終了に巻き込まれてアプリが閉じるのを防ぐ
      detached: process.platform !== "win32",
      shell: false,
      stdio: "ignore",
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      child.unref();
      resolve();
    }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${command} が終了コード ${code} で失敗しました`));
    });
  });
}

export const openPath: Opener = (path) => launch(launchFor(path, process.platform));
