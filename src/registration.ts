import { createHash, randomBytes } from "node:crypto";
import { readdirSync, readFileSync, statSync, watch } from "node:fs";
import { join } from "node:path";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { watchClaude } from "./claude.ts";
import { host } from "./host.ts";
import type { link } from "./link.ts";
import { type Detail, detail, name } from "./protocol.ts";
import { idleLimit, type Routes } from "./routes.ts";

type Link = ReturnType<typeof link>;

export type Session = ReturnType<Link["connect"]> & Pick<ReturnType<typeof host>, "wait">;

export function registration(
  server: Server,
  tools: Link,
  channel: boolean,
  timeout: number,
  store?: Routes,
) {
  const chats = new Map<string, Map<string, Session>>();
  const details = new Map<string, Detail>();
  const used = new Map<string, number>();
  // OpenCode chats are recorded so the background service can wake them after
  // OpenCode closes this process. The plugin names the chat's project folder.
  const directory = process.env.GIGA_LINK_DIRECTORY ?? process.cwd();
  const cwd = process.env.GIGA_LINK_DIRECTORY;
  const own = (route: Session): string => route.self.slice(route.self.indexOf("/") + 1);
  function publish(key: string): void {
    const routes = chats.get(key);
    const automatic = routes?.get("")?.self.split("/")[1];
    for (const [alias, route] of routes ?? []) {
      const data = {
        app: server.getClientVersion()?.name.slice(0, 80),
        ...details.get(key),
        ...(alias && automatic ? { chat: automatic } : {}),
      };
      route.describe(data);
      if (key.startsWith("ses_") && store)
        store.save(own(route), {
          session: key,
          directory,
          named: !!alias,
          used: used.get(key) ?? Date.now(),
          details: data,
        });
    }
  }
  function describe(key: string, data: Detail): void {
    details.set(key, data);
    publish(key);
  }
  function connect(
    label: string,
    notify: Parameters<Link["connect"]>[1],
    alias?: string,
    session?: string,
  ) {
    // Reclaim a name this chat held before, from the service, with its reply references.
    const previous = alias && session ? store?.get(alias) : undefined;
    const options =
      alias && store && previous?.session === session
        ? { takeover: true, recall: (id: string) => store.recall(alias, id) }
        : {};
    const chosen = name.safeParse(`${label}-${process.env.GIGA_LINK_NAME ?? ""}`);
    if (!alias && process.env.GIGA_LINK_NAME && chosen.success) {
      try {
        return tools.connect(chosen.data, notify);
      } catch {
        console.error("giga-link: GIGA_LINK_NAME is in use; choosing an automatic address");
      }
    }
    return tools.connect(alias ?? `${label}-${randomBytes(5).toString("hex")}`, notify, options);
  }
  function get(id: unknown, alias?: string, replyId?: string): Session {
    const sessionId = typeof id === "string" && /^ses_[\w-]+$/.test(id) ? id : undefined;
    const key = sessionId ?? "stdio";
    const routes = chats.get(key) ?? new Map<string, Session>();
    if (!chats.has(key)) {
      chats.set(key, routes);
      // Names the chat chose before this process started come back with it.
      for (const [named, route] of store?.all() ?? [])
        if (sessionId && route.session === sessionId && route.named && named !== alias)
          try {
            open(key, sessionId, named);
          } catch {}
    }
    if (!alias && replyId) {
      const recipient = [...routes.values()].find((route) => route.hasMessage(replyId));
      if (recipient) return recipient;
    }
    return routes.get(alias ?? "") ?? open(key, sessionId, alias);
  }
  function open(key: string, sessionId?: string, alias?: string): Session {
    const fixed =
      alias ??
      (sessionId && `oc-${createHash("sha256").update(sessionId).digest("hex").slice(0, 10)}`);
    const adapter = host(server, channel, timeout, sessionId, cwd);
    const session = {
      ...connect(channel ? "claude" : "agent", adapter.notify, fixed, sessionId),
      wait: adapter.wait,
    };
    chats.get(key)?.set(alias ?? "", session);
    publish(key);
    return session;
  }
  // Archived, deleted, moved or idle: the service must not wake this chat either.
  function drop(id: string): void {
    for (const route of chats.get(id)?.values() ?? []) {
      store?.forget(own(route));
      route.close();
    }
    chats.delete(id);
    details.delete(id);
  }
  // A chat that chose a name with `as` stays reachable however long it is idle.
  const named = (id: string): boolean => [...(chats.get(id)?.keys() ?? [])].some(Boolean);
  function watchPresence(dir: string, idleMs = idleLimit()): () => void {
    const previous = new Set<string>();
    function sync(): void {
      try {
        const active = new Set(readdirSync(dir).filter((id) => /^ses_[\w-]+$/.test(id)));
        for (const id of previous)
          if (!active.has(id)) {
            drop(id);
            previous.delete(id);
          }
        const now = Date.now();
        for (const id of active) {
          try {
            const file = join(dir, id);
            // OpenCode rewrites a chat's presence file whenever the chat is used.
            const { mtimeMs } = statSync(file);
            used.set(id, Math.round(mtimeMs));
            const idle = idleMs > 0 && now - mtimeMs > idleMs;
            if (idle && !named(id)) {
              if (previous.delete(id)) drop(id);
              continue;
            }
            if (!previous.has(id)) get(id);
            previous.add(id);
            const content = readFileSync(file, "utf8");
            if (content) describe(id, detail.parse(JSON.parse(content)));
            else publish(id);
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
    const timer = idleMs > 0 ? setInterval(sync, Math.min(idleMs / 4, 600000)) : undefined;
    timer?.unref();
    sync();
    return () => {
      clearInterval(timer);
      watcher.close();
    };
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
