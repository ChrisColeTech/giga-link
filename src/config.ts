import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isIPv4 } from "node:net";
import { homedir, hostname, networkInterfaces } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { identity } from "./certificate.ts";
import { endpoint, name, port } from "./protocol.ts";

export const home = join(homedir(), ".giga-link");
const settings = z.strictObject({
  name,
  peer: name,
  interface: z.string().min(1),
  port: port.default(8765),
  peerAddress: z
    .string()
    .regex(/^[\d.]+:\d{1,5}$/)
    .optional(),
  timeoutMs: z.int().min(500).max(30000).default(5000),
});

function numberOf(ip: string): number {
  return ip.split(".").reduce((n, v) => n * 256 + Number(v), 0);
}

export function subnet(ip: string, mask: string): (address: string) => boolean {
  const privateIp = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
  const bits = numberOf(mask);
  const network = numberOf(ip) & bits;
  if (!isIPv4(ip) || !privateIp.test(ip) || !isIPv4(mask) || !bits)
    throw Error("Select a private LAN interface");
  return (address) =>
    isIPv4(address) && privateIp.test(address) && (numberOf(address) & bits) === network;
}

export function config() {
  const read = (file: string): string => readFileSync(join(home, file), "utf8");
  const conf = settings.parse(JSON.parse(read("config.json")));
  if (conf.name === conf.peer) throw Error("Choose distinct names");
  const nic = networkInterfaces()[conf.interface]?.find((a) => a.family === "IPv4" && !a.internal);
  if (!nic) throw Error("LAN interface unavailable");
  const allowed = subnet(nic.address, nic.netmask);
  const [host, p] = conf.peerAddress?.split(":") ?? [];
  const fixed = host ? endpoint.parse({ host, port: Number(p) }) : undefined;
  if (fixed && !allowed(fixed.host)) throw Error("Peer outside LAN");
  const secret = process.env.GIGA_LINK_SECRET;
  if (!secret || !/^[a-f0-9]{64}$/i.test(secret))
    throw Error("Set GIGA_LINK_SECRET to 64 hex characters");
  return {
    ...conf,
    allowed,
    fixed,
    host: nic.address,
    secret,
    cert: read("cert.pem"),
    key: read("key.pem"),
    ca: read("peer.pem"),
  };
}
export type Config = ReturnType<typeof config>;
export type Beacon = Omit<Config, "peer" | "secret" | "ca" | "fixed"> & {
  peer: undefined;
  fixed: undefined;
};

export function fromHostname(host: string): string {
  const label = host.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
  return (/^[a-z]/.test(label) ? label : `node-${label}`).slice(0, 31);
}

// The machine's address must not change: peers, routes and chats are keyed by it.
// macOS reports the hostname with or without ".local" depending on network state,
// so the first name worked out is kept in <dir>/name and reused from then on.
// GIGA_LINK_MACHINE overrides it.
export function machineName(
  dir = home,
  host = hostname(),
  env = process.env.GIGA_LINK_MACHINE,
): string {
  if (env !== undefined) return name.parse(env);
  const file = join(dir, "name");
  if (existsSync(file)) {
    const saved = name.safeParse(readFileSync(file, "utf8").trim());
    if (saved.success) return saved.data;
  }
  const machine = fromHostname(host);
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, `${machine}\n`);
  return machine;
}

export async function automatic(): Promise<Beacon | undefined> {
  const pair = await identity(home);
  const machine = machineName();
  for (const [iface, addresses] of Object.entries(networkInterfaces())) {
    if (process.env.GIGA_LINK_INTERFACE && process.env.GIGA_LINK_INTERFACE !== iface) continue;
    for (const nic of addresses ?? []) {
      if (nic.internal || nic.family !== "IPv4") continue;
      let allowed: (ip: string) => boolean;
      try {
        allowed = subnet(nic.address, nic.netmask);
      } catch {
        continue;
      }
      return {
        ...pair,
        interface: iface,
        name: machine,
        host: nic.address,
        allowed,
        port: 8765,
        timeoutMs: 5000,
        peer: undefined,
        fixed: undefined,
      };
    }
  }
  return undefined;
}
