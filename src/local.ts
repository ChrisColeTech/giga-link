import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { certificate } from "./certificate.ts";
import type { Config } from "./config.ts";
import { listener, sender } from "./peer.ts";
import {
  type Detail,
  detail,
  type Event,
  name,
  type Packet,
  port,
  type Receipt,
} from "./protocol.ts";

const loopback = "127.0.0.1";
const record = z.object({ port, pid: z.int().positive(), secret: z.string(), cert: z.string() });

export async function local(dir: string, machine: string, peer: string, timeoutMs: number) {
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
  const handlers = new Map<string, (data: Event) => Promise<boolean>>();
  const server = listener(config, async (data) => {
    const delivered = data.kind !== "ping" && (await handlers.get(data.to)?.(data));
    return {
      id: data.id,
      from: machine,
      status: delivered ? "forwarded" : "notification_unavailable",
    };
  });
  server.listen(0, loopback);
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("local_bind_failed");
  const info = JSON.stringify({
    pid: process.pid,
    port: address.port,
    secret: config.secret,
    cert: config.cert,
  });
  const path = (alias: string): string => join(dir, `${name.parse(alias)}.json`);
  const aboutPath = (alias: string): string => join(dir, `${name.parse(alias)}.about`);
  function erase(alias: string): void {
    rmSync(path(alias), { force: true });
    rmSync(aboutPath(alias), { force: true });
  }
  function describe(alias: string, data: Detail): void {
    if (handlers.has(alias)) writeFileSync(aboutPath(alias), JSON.stringify(data), { mode: 0o600 });
  }
  // Missing or half-written details are cosmetic. Never hide the session itself.
  function about(aliases: string[]): Record<string, Detail> {
    const found: Record<string, Detail> = {};
    let budget = 6000;
    for (const alias of aliases) {
      try {
        const data = detail.parse(JSON.parse(readFileSync(aboutPath(alias), "utf8")));
        budget -= Buffer.byteLength(JSON.stringify(data)) + alias.length + 4;
        if (budget < 0) break;
        found[alias] = data;
      } catch {}
    }
    return found;
  }
  function lookup(alias: string): z.infer<typeof record> | undefined {
    try {
      const data = record.parse(JSON.parse(readFileSync(path(alias), "utf8")));
      try {
        process.kill(data.pid, 0);
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ESRCH") erase(alias);
        return undefined;
      }
      return data;
    } catch {
      return undefined;
    }
  }
  function add(alias: string, notify: (data: Event) => Promise<boolean>): void {
    const file = path(alias);
    if (lookup(alias)) throw Error("name_taken");
    try {
      writeFileSync(file, info, { mode: 0o600, flag: "wx" });
    } catch {
      throw Error("name_taken_or_stale");
    }
    handlers.set(alias, notify);
  }
  function list(): string[] {
    return readdirSync(dir)
      .filter((file) => file.endsWith(".json"))
      .map((file) => file.slice(0, -5))
      .filter((alias) => lookup(alias))
      .slice(0, 256);
  }
  async function route(data: Packet): Promise<Receipt> {
    const base = { id: data.id, from: machine };
    if (data.kind === "ping") {
      const sessions = list();
      return { ...base, status: "pong", sessions, details: about(sessions) };
    }
    const dest = lookup(data.to);
    if (!dest) return { ...base, status: "notification_unavailable" };
    const post = sender({ ...config, ca: dest.cert, secret: dest.secret });
    return post({ host: loopback, port: dest.port }, data);
  }
  function remove(alias: string): void {
    if (handlers.delete(alias)) erase(alias);
  }
  function close(): void {
    for (const alias of handlers.keys()) remove(alias);
    server.close();
    server.closeAllConnections();
  }
  return { add, describe, list, route, remove, close };
}
export type Local = Awaited<ReturnType<typeof local>>;
