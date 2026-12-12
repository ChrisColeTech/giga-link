import { createHash, randomBytes } from "node:crypto";
import { readdirSync, watch } from "node:fs";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { host } from "./host.ts";
import type { link } from "./link.ts";

type Link = ReturnType<typeof link>;
export type Session = ReturnType<Link["connect"]> & Pick<ReturnType<typeof host>, "wait">;

export function registration(server: Server, tools: Link, channel: boolean, timeout: number) {
  const chats = new Map<string, Map<string, Session>>();
  function get(id: unknown, alias?: string, replyId?: string): Session {
    const sessionId = typeof id === "string" && /^ses_[\w-]+$/.test(id) ? id : undefined;
    const key = sessionId ?? "stdio";
    const routes = chats.get(key) ?? new Map<string, Session>();
    chats.set(key, routes);
    if (!alias && replyId) {
      const recipient = [...routes.values()].find((route) => route.hasMessage(replyId));
      if (recipient) return recipient;
    }
    const existing = routes.get(alias ?? "");
    if (existing) return existing;
    const label =
      alias ??
      (sessionId
        ? `oc-${createHash("sha256").update(sessionId).digest("hex").slice(0, 10)}`
        : `${channel ? "claude" : "agent"}-${randomBytes(5).toString("hex")}`);
    const adapter = host(server, channel, timeout, sessionId);
    const session = { ...tools.connect(label, adapter.notify), wait: adapter.wait };
    routes.set(alias ?? "", session);
    return session;
  }
  function drop(id: string): void {
    for (const route of chats.get(id)?.values() ?? []) route.close();
    chats.delete(id);
  }
  function watchPresence(dir: string): () => void {
    const previous = new Set<string>();
    function sync(): void {
      try {
        const active = new Set(readdirSync(dir).filter((id) => /^ses_[\w-]+$/.test(id)));
        for (const id of previous)
          if (!active.has(id)) {
            drop(id);
            previous.delete(id);
          }
        for (const id of active) {
          if (previous.has(id)) continue;
          try {
            get(id);
            previous.add(id);
          } catch {
            console.error("giga-link: session registration failed");
          }
        }
      } catch {
        console.error("giga-link: presence directory unavailable");
      }
    }
    const watcher = watch(dir, sync);
    watcher.on("error", () => console.error("giga-link: presence watch stopped"));
    sync();
    return () => watcher.close();
  }
  server.oninitialized = () => {
    if (channel && /claude/i.test(server.getClientVersion()?.name ?? "")) get(undefined);
    const dir = process.env.GIGA_LINK_PRESENCE;
    if (dir && !channel) {
      const stop = watchPresence(dir);
      const previous = server.onclose;
      server.onclose = () => {
        stop();
        previous?.();
      };
    }
  };
  return get;
}
