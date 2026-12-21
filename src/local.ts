import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { certificate } from "./certificate.ts";
import type { Config } from "./config.ts";
import { listener, sender } from "./peer.ts";
import { type Detail, detail, type Event, type Packet, type Receipt } from "./protocol.ts";
import { type Entry, records } from "./records.ts";

const loopback = "127.0.0.1";
type Notify = (data: Event) => Promise<boolean>;
type Options = {
  // Set by the background service: its records yield to the chat's own MCP process.
  standby?: boolean;
  // Delivers to an alias this process holds a record for but no handler.
  deliver?: Notify;
};

export async function local(
  dir: string,
  machine: string,
  peer: string,
  timeoutMs: number,
  options: Options = {},
) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const config: Config = {
    ...(await certificate()),
    name: machine,
    peer,
    timeoutMs,
    interface: "loopback",
    port: 0,
    host: loopback,
    allowed: (ip) => ip === loopback,
    secret: randomBytes(32).toString("hex"),
    ca: "",
    fixed: undefined,
  };
  const files = records(dir);
  const handlers = new Map<string, Notify>();
  const server = listener(config, async (data) => {
    const base = { id: data.id, from: machine };
    if (data.kind === "ping") return { ...base, status: "notification_unavailable" };
    // A newer owner took the name after the sender looked it up: pass it on, exactly once.
    if (!files.mine(data.to, own)) {
      handlers.delete(data.to);
      return files.lookup(data.to) ? route(data) : { ...base, status: "notification_unavailable" };
    }
    const deliver = handlers.get(data.to) ?? options.deliver;
    const delivered = (await deliver?.(data)) ?? false;
    return { ...base, status: delivered ? "forwarded" : "notification_unavailable" };
  });
  server.listen(0, loopback);
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("local_bind_failed");
  const own: Entry = {
    pid: process.pid,
    port: address.port,
    secret: config.secret,
    cert: config.cert,
    ...(options.standby ? { standby: true } : {}),
  };
  if (options.standby) files.announce(own);
  function describe(alias: string, data: Detail): void {
    if (handlers.has(alias) || (options.standby && files.mine(alias, own)))
      writeFileSync(files.aboutPath(alias), JSON.stringify(data), { mode: 0o600 });
  }
  // Missing or half-written details are cosmetic. Never hide the session itself.
  function about(aliases: string[]): { [alias: string]: Detail } {
    const found: { [alias: string]: Detail } = {};
    let budget = 6000;
    for (const alias of aliases) {
      try {
        const data = detail.parse(JSON.parse(readFileSync(files.aboutPath(alias), "utf8")));
        budget -= Buffer.byteLength(JSON.stringify(data)) + alias.length + 4;
        if (budget < 0) break;
        found[alias] = data;
      } catch {}
    }
    return found;
  }
  // `takeover` lets a chat reclaim its own name from the background service.
  function add(alias: string, notify: Notify, takeover = false): void {
    const yields = (entry?: Entry): boolean => takeover && !options.standby && !!entry?.standby;
    const current = files.lookup(alias);
    if (current) {
      if (!yields(current)) throw Error("name_taken");
      files.replace(alias, own);
    } else if (!files.create(alias, own)) {
      if (!yields(files.lookup(alias))) throw Error("name_taken_or_stale");
      files.replace(alias, own);
    }
    handlers.set(alias, notify);
  }
  // Service only: hold a record for a chat whose MCP process is gone.
  function hold(alias: string): boolean {
    return files.mine(alias, own) || (!files.lookup(alias) && files.create(alias, own));
  }
  async function route(data: Packet): Promise<Receipt> {
    const base = { id: data.id, from: machine };
    if (data.kind === "ping") {
      const sessions = files.list();
      return { ...base, status: "pong", sessions, details: about(sessions) };
    }
    const dest = files.lookup(data.to);
    if (!dest) return { ...base, status: "notification_unavailable" };
    const post = sender({ ...config, ca: dest.cert, secret: dest.secret });
    return post({ host: loopback, port: dest.port }, data);
  }
  function remove(alias: string): void {
    handlers.delete(alias);
    files.erase(alias, own);
  }
  // Hand names that should outlive this process to a running service instead of dropping them.
  let closed = false;
  function close(keep: (alias: string) => boolean = () => false): void {
    if (closed) return;
    closed = true;
    const service = options.standby ? undefined : files.service();
    for (const alias of handlers.keys()) {
      if (service && keep(alias) && files.mine(alias, own))
        files.replace(alias, { ...service, standby: true });
      else files.erase(alias, own);
    }
    handlers.clear();
    if (options.standby) {
      for (const alias of files.list()) files.erase(alias, own);
      files.retire(own);
    }
    server.close();
    server.closeAllConnections();
  }
  const holds = (alias: string): boolean => files.mine(alias, own);
  const taken = (alias: string): boolean => !!files.lookup(alias) && !holds(alias);
  return { add, hold, holds, taken, describe, list: files.list, route, remove, close };
}
export type Local = Awaited<ReturnType<typeof local>>;
