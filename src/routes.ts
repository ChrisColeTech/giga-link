import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { z } from "zod";
import { address, detail, messageId, name } from "./protocol.ts";

// How OpenCode chats stay reachable after OpenCode closes their MCP process.
// Files hold the OpenCode session ID, project folder and display details,
// never message bodies, in ~/.giga-link/opencode/<machine>/.
const route = z.object({
  session: z.string().regex(/^ses_[\w-]+$/),
  directory: z.string().refine(isAbsolute),
  // Chosen with `as`: kept however long the chat is idle.
  named: z.boolean(),
  used: z.number(),
  details: detail.optional(),
});
export type Route = z.infer<typeof route>;
const references = z.array(z.tuple([messageId, address]));

// Hours an unnamed OpenCode chat may sit unused before it leaves the directory.
// It returns the next time it is used. 0 keeps every open chat listed.
export function idleLimit(): number {
  const hours = Number(process.env.GIGA_LINK_IDLE_HOURS ?? 24);
  return Number.isFinite(hours) && hours > 0 ? hours * 3600000 : 0;
}

export function routes(dir: string) {
  const file = (alias: string): string => join(dir, `${name.parse(alias)}.route`);
  const replies = (alias: string): string => join(dir, `${name.parse(alias)}.replies`);
  const written = new Map<string, string>();
  function write(path: string, data: string): void {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, data, { mode: 0o600 });
    renameSync(tmp, path);
  }
  function get(alias: string): Route | undefined {
    try {
      return route.parse(JSON.parse(readFileSync(file(alias), "utf8")));
    } catch {
      return undefined;
    }
  }
  function save(alias: string, data: Route): void {
    const text = JSON.stringify(data);
    if (written.get(alias) === text) return;
    try {
      write(file(alias), text);
      written.set(alias, text);
    } catch {
      console.error("giga-link: unable to save chat route");
    }
  }
  function forget(alias: string): void {
    written.delete(alias);
    rmSync(file(alias), { force: true });
    rmSync(replies(alias), { force: true });
  }
  function all(): [string, Route][] {
    let found: string[] = [];
    try {
      found = readdirSync(dir).filter((entry) => /^[a-z][a-z0-9-]*\.route$/.test(entry));
    } catch {}
    return found.flatMap((entry) => {
      const alias = entry.slice(0, -6);
      const data = get(alias);
      return data ? [[alias, data] as [string, Route]] : [];
    });
  }
  // As while the chat is open: a chat that chose any name keeps all its addresses.
  function expired(data: Route, now = Date.now(), limit = idleLimit()): boolean {
    if (data.named || limit <= 0 || now - data.used <= limit) return false;
    return !all().some(([, other]) => other.session === data.session && other.named);
  }
  function read(alias: string): [string, string][] {
    try {
      return references.parse(JSON.parse(readFileSync(replies(alias), "utf8")));
    } catch {
      return [];
    }
  }
  // Reply references for messages the service delivered, so the chat's next
  // MCP process can answer them. Same limit as in memory: the last 256.
  function remember(alias: string, id: string, sender: string): void {
    const list = read(alias).filter(([known]) => known !== id);
    list.push([id, sender]);
    write(replies(alias), JSON.stringify(list.slice(-256)));
  }
  const recall = (alias: string, id: string): string | undefined =>
    read(alias).find(([known]) => known === id)?.[1];
  return { dir, get, save, forget, all, expired, remember, recall };
}
export type Routes = ReturnType<typeof routes>;
