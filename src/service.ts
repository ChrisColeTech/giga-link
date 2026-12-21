import { mkdirSync, watch } from "node:fs";
import { prompt } from "./host.ts";
import { lan } from "./lan.ts";
import { install, uninstall } from "./launchd.ts";
import { local } from "./local.ts";
import type { Event } from "./protocol.ts";
import { settings } from "./start.ts";

// The background service answers for OpenCode chats whose MCP process OpenCode
// closed while they sat idle. It wakes them with the same CLI call an MCP process
// uses, and yields each name as soon as the chat's own process registers it.
async function run(): Promise<void> {
  const { c, machine, timeout, dir, store } = await settings();
  async function deliver(data: Event): Promise<boolean> {
    const route = store.get(data.to);
    if (!route || store.expired(route)) {
      if (route) store.forget(data.to);
      sessions.remove(data.to);
      return false;
    }
    if (store.recall(data.to, data.id)) return false;
    // Saved before posting, so the woken chat can reply to it.
    store.remember(data.to, data.id, `${data.from}/${data.sender}`);
    // Waking a closed chat can outlast the sender's deadline, which then reports
    // delivery_unknown. The prompt still lands: the CLI is not cut off with it.
    return prompt(route.session, data, 60000, route.directory);
  }
  const sessions = await local(dir, machine, c?.peer ?? machine, timeout, {
    standby: true,
    deliver,
  });
  const network = c ? await lan(c, sessions, dir) : undefined;
  const held = new Set<string>();
  const shown = new Map<string, string>();
  function claim(): void {
    const recorded = new Set<string>();
    for (const [alias, route] of store.all()) {
      recorded.add(alias);
      if (store.expired(route)) {
        if (!sessions.taken(alias)) {
          sessions.remove(alias);
          store.forget(alias);
        }
        continue;
      }
      if (!sessions.hold(alias)) {
        held.delete(alias);
        shown.delete(alias);
        continue;
      }
      held.add(alias);
      const about = JSON.stringify(route.details ?? {});
      if (route.details && shown.get(alias) !== about) {
        sessions.describe(alias, route.details);
        shown.set(alias, about);
      }
    }
    for (const alias of held)
      if (!recorded.has(alias)) {
        held.delete(alias);
        shown.delete(alias);
        sessions.remove(alias);
      }
  }
  let queued = false;
  function soon(): void {
    if (queued) return;
    queued = true;
    setTimeout(() => {
      queued = false;
      try {
        claim();
      } catch {
        console.error("giga-link service: unable to read chat routes");
      }
    }, 50);
  }
  mkdirSync(store.dir, { recursive: true, mode: 0o700 });
  const watchers = [watch(dir, soon), watch(store.dir, soon)];
  for (const watcher of watchers)
    watcher.on("error", () => console.error("giga-link service: watch stopped"));
  // Also catch processes that exited without cleaning up, e.g. when killed.
  const timer = setInterval(soon, 2000);
  claim();
  console.error(`giga-link service: answering for idle OpenCode chats on ${machine}`);
  // MCP processes read the network when they start; this process runs for days.
  // When the machine name or LAN address changes, launchd restarts it to match.
  const moved = setInterval(async () => {
    try {
      const now = await settings();
      if (now.machine !== machine || now.c?.host !== c?.host) stop();
    } catch {}
  }, 30000);
  function stop(): void {
    clearInterval(timer);
    clearInterval(moved);
    for (const watcher of watchers) watcher.close();
    network?.close();
    sessions.close();
    process.exit(0);
  }
  for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, stop);
}

const command = process.argv[2] ?? "run";
try {
  if (command === "run") await run();
  else if (command === "install") await install();
  else if (command === "uninstall") uninstall();
  else throw Error("usage: node src/service.ts run|install|uninstall");
} catch (error) {
  console.error("giga-link service:", error instanceof Error ? error.message : "failed");
  process.exit(1);
}
