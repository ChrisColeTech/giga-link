import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import type { Event } from "./protocol.ts";

const run = promisify(execFile);

function executable(): string {
  if (process.env.GIGA_LINK_OPENCODE) return process.env.GIGA_LINK_OPENCODE;
  const npmExe = join(dirname(process.execPath), "node_modules/@opencode/cli/bin/opencode.exe");
  if (process.platform === "win32" && existsSync(npmExe)) return npmExe;
  return "opencode";
}

// Post an event into an OpenCode chat as a prompt. OpenCode wakes an idle chat
// for it. `cwd` selects the chat's project folder.
export async function prompt(
  session: string,
  event: Event,
  timeout: number,
  cwd?: string,
): Promise<boolean> {
  if (!/^ses_[\w-]+$/.test(session)) return false;
  const data = JSON.stringify({ text: JSON.stringify(event) });
  return run(executable(), ["api", "post", `/api/session/${session}/prompt`, "--data", data], {
    timeout,
    windowsHide: true,
    ...(cwd ? { cwd } : {}),
  }).then(
    () => true,
    () => {
      console.error("Host notification failed");
      return false;
    },
  );
}

export function host(
  server: Server,
  channel: boolean,
  timeout: number,
  session?: string,
  cwd?: string,
) {
  let pending: ((event?: Event) => void) | undefined;
  let directOnly = false;
  function wait(signal: AbortSignal, exclusive = false): Promise<Event | undefined> {
    if (pending) throw Error("already_waiting");
    directOnly = exclusive;
    return new Promise((resolve) => {
      const abort = () => finish();
      const timer = setTimeout(abort, 45000);
      function finish(event?: Event): void {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        pending = undefined;
        resolve(event);
      }
      pending = finish;
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
    });
  }
  async function notify(event: Event): Promise<boolean> {
    try {
      if (pending) {
        pending(event);
        return true;
      }
      if (directOnly) return false;
      if (channel && /claude/i.test(server.getClientVersion()?.name ?? "")) {
        const { text, ...meta } = event;
        await server.notification({
          method: "notifications/claude/channel",
          params: { content: text, meta },
        });
        return true;
      }
      return session ? await prompt(session, event, timeout, cwd) : false;
    } catch {
      console.error("Host notification failed");
      return false;
    }
  }
  return { wait, notify };
}
