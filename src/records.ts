import { linkSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { name, port } from "./protocol.ts";

// A standby record belongs to the background service. The chat's own MCP
// process may replace it; the service then forwards anything still sent to it.
const record = z.object({
  port,
  pid: z.int().positive(),
  secret: z.string(),
  cert: z.string(),
  standby: z.boolean().optional(),
});
export type Entry = z.infer<typeof record>;

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// Routing files in ~/.giga-link/run/<machine>/. Every write is atomic.
export function records(dir: string) {
  const path = (alias: string): string => join(dir, `${name.parse(alias)}.json`);
  const aboutPath = (alias: string): string => join(dir, `${name.parse(alias)}.about`);
  const servicePath = join(dir, ".service");
  function parse(file: string): Entry | undefined {
    try {
      return record.parse(JSON.parse(readFileSync(file, "utf8")));
    } catch {
      return undefined;
    }
  }
  function atomic(file: string, data: string): void {
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, data, { mode: 0o600 });
    renameSync(tmp, file);
  }
  const same = (a: Entry | undefined, b: Entry): boolean => a?.pid === b.pid && a.port === b.port;
  // Remove a file only while it still holds `owner`; a newer record put back stays.
  function release(file: string, owner: Entry): boolean {
    const tmp = `${file}.${process.pid}.del`;
    try {
      renameSync(file, tmp);
    } catch {
      return false;
    }
    const mine = same(parse(tmp), owner);
    if (!mine)
      try {
        linkSync(tmp, file);
      } catch {}
    rmSync(tmp, { force: true });
    return mine;
  }
  function lookup(alias: string): Entry | undefined {
    const data = parse(path(alias));
    if (!data) return undefined;
    if (alive(data.pid)) return data;
    if (release(path(alias), data)) rmSync(aboutPath(alias), { force: true });
    return undefined;
  }
  function create(alias: string, info: Entry): boolean {
    try {
      writeFileSync(path(alias), JSON.stringify(info), { mode: 0o600, flag: "wx" });
      return true;
    } catch {
      return false;
    }
  }
  const replace = (alias: string, info: Entry): void => atomic(path(alias), JSON.stringify(info));
  function erase(alias: string, owner: Entry): void {
    if (release(path(alias), owner)) rmSync(aboutPath(alias), { force: true });
  }
  function list(): string[] {
    let found: string[] = [];
    try {
      found = readdirSync(dir);
    } catch {}
    return found
      .filter((file) => /^[a-z][a-z0-9-]*\.json$/.test(file))
      .map((file) => file.slice(0, -5))
      .filter((alias) => lookup(alias))
      .slice(0, 256);
  }
  function service(): Entry | undefined {
    const data = parse(servicePath);
    return data && alive(data.pid) ? data : undefined;
  }
  return {
    path,
    aboutPath,
    lookup,
    create,
    replace,
    erase,
    list,
    service,
    mine: (alias: string, owner: Entry): boolean => same(lookup(alias), owner),
    announce: (info: Entry): void => atomic(servicePath, JSON.stringify(info)),
    retire: (owner: Entry): boolean => release(servicePath, owner),
  };
}
