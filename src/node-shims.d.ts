// The plugin's type config ships no Node typings; declare the Node APIs the worker uses.
declare module 'node:child_process' {
  export function execFile(
    file: string,
    args: readonly string[],
    options: {
      timeout?: number
      maxBuffer?: number
      windowsHide?: boolean
      // No `cwd`: on Windows a bare binary name is looked up in the working directory first, so
      // the worker never starts a process inside a project folder (see Runner in worker.ts).
      env?: Record<string, string | undefined>
    },
    callback: (error: (Error & { code?: string | number }) | null, stdout: string, stderr: string) => void
  ): void
}

declare const process: { env: Record<string, string | undefined>; platform: string; execPath: string }
