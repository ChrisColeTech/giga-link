import { createHash, randomBytes } from "node:crypto";
import { readdirSync, readFileSync, watch } from "node:fs";
import { join } from "node:path";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { watchClaude } from "./claude.ts";
import { host } from "./host.ts";
import type { link } from "./link.ts";
import { type Detail, detail, name } from "./protocol.ts";

type Link = ReturnType<typeof link>;
export type Session = ReturnType<Link["connect"]> & Pick<ReturnType<typeof host>, "wait">;

export function registration(server: Server, tools: Link, channel: boolean, timeout: number) {
  const chats = new Map<string, Map<string, Session>>();
  const details = new Map<string, Detail>();
  function publish(key: string): void {
    const routes = chats.get(key);
    const automatic = routes?.get("")?.self.split("/")[1];
    for (const [alias, route] of routes ?? [])
      route.describe({
        app: server.getClientVersion()?.name.slice(0, 80),
        ...details.get(key),
        ...(alias && automatic ? { chat: automatic } : {}),
      });
  }
  function describe(key: string, data: Detail): void {
    details.set(key, data);
    publish(key);
  }
  function connect(label: string, notify: Parameters<Link["connect"]>[1], alias?: string) {
    const chosen = name.safeParse(`${label}-${process.env.GIGA_LINK_NAME ?? ""}`);
    if (!alias && process.env.GIGA_LINK_NAME && chosen.success) {
      try {
        return tools.connect(chosen.data, notify);
      } catch {
        console.error("giga-link: GIGA_LINK_NAME is in use; choosing an automatic address");
      }
    }
    return tools.connect(alias ?? `${label}-${randomBytes(5).toString("hex")}`, notify);
  }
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
    const fixed =
      alias ??
      (sessionId && `oc-${createHash("sha256").update(sessionId).digest("hex").slice(0, 10)}`);
    const adapter = host(server, channel, timeout, sessionId);
    const session = {
      ...connect(channel ? "claude" : "agent", adapter.notify, fixed),
      wait: adapter.wait,
    };
    routes.set(alias ?? "", session);
    publish(key);
    return session;
  }
  function drop(id: string): void {
    for (const route of chats.get(id)?.values() ?? []) route.close();
    chats.delete(id);
    details.delete(id);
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
          try {
            if (!previous.has(id)) get(id);
            previous.add(id);
            const content = readFileSync(join(dir, id), "utf8");
            if (content) describe(id, detail.parse(JSON.parse(content)));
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
    if (/claude/i.test(server.getClientVersion()?.name ?? "")) {
      if (channel) get(undefined);
      const stop = watchClaude(process.ppid, (data) => describe("stdio", data));
      const previous = server.onclose;
      server.onclose = () => {
        stop();
        previous?.();
      };
    }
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
