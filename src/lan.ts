import { lookup } from "node:dns/promises";
import { once } from "node:events";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { type Beacon, type Config, home } from "./config.ts";
import { discovery } from "./discovery.ts";
import { hosts } from "./hosts.ts";
import type { Local } from "./local.ts";
import { listener, sender } from "./peer.ts";
import { endpoint, type Packet, type Receipt } from "./protocol.ts";
import { trust } from "./trust.ts";

const bonjour = (name: string) => lookup(name, { family: 4, all: true });

// Only the process holding the LAN port advertises. Other sessions share its address hint.
export async function lan(
  c: Config | Beacon,
  local: Pick<Local, "route">,
  dir: string,
  { root = home, announce = discovery, scan = hosts, resolve = bonjour } = {},
) {
  const file = join(dir, "peer-address");
  const post = c.peer ? sender(c) : undefined;
  const automatic = c.peer === undefined ? trust(c, root) : undefined;
  let stopped = false;
  let release: (() => void) | undefined;
  let retry: NodeJS.Timeout | undefined;
  async function acquire(): Promise<void> {
    const server =
      c.peer !== undefined ? listener(c, local.route) : listener(c, local.route, automatic?.verify);
    server.listen(c.port, c.host);
    try {
      await once(server, "listening");
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "EADDRINUSE") {
        if (!stopped)
          retry = setTimeout(
            () => void acquire().catch(() => console.error("LAN bind failed")),
            2000,
          );
        return;
      }
      throw error;
    }
    if (stopped) {
      server.close();
      return;
    }
    rmSync(file, { force: true });
    const stop = announce(
      c,
      (peer) => {
        if (peer) writeFileSync(file, JSON.stringify(peer), { mode: 0o600 });
        else rmSync(file, { force: true });
      },
      root,
    );
    release = () => {
      stop();
      rmSync(file, { force: true });
      server.close();
      server.closeAllConnections();
    };
  }
  await acquire();
  async function send(data: Packet): Promise<Receipt> {
    if (!post) throw Error("pairing_required");
    let target = c.fixed;
    if (!target) {
      try {
        target = endpoint.parse(JSON.parse(readFileSync(file, "utf8")));
      } catch {
        throw Error("peer_not_discovered");
      }
    }
    return post(target, data);
  }
  function close(): void {
    if (stopped) return;
    stopped = true;
    clearTimeout(retry);
    release?.();
  }
  async function discover(machine: string, data: Packet): Promise<Receipt> {
    if (!automatic) throw Error("unknown_machine");
    const signal = AbortSignal.timeout(c.timeoutMs);
    const matches = (await scan(c.host, 750)).filter((candidate) => candidate.name === machine);
    if (matches.length > 1) throw Error("ambiguous_name");
    let target = matches.at(0);
    // Bonjour may still have the A record when our short SRV scan misses it.
    // Never use a DNS-only result to establish a new pairing.
    const requiredPin = target ? undefined : automatic.known(machine);
    if (!target && requiredPin) {
      const records = await Promise.race([
        resolve(`giga-link-${machine}.local`).catch(() => []),
        delay(750, [], { ref: false }),
      ]);
      const ips = new Set(records.map((r) => r.address));
      if (ips.size > 1) throw Error("ambiguous_name");
      const [host] = ips;
      if (host && c.allowed(host)) target = { name: machine, host, port: c.port };
    }
    if (!target) throw Error("peer_not_discovered");
    try {
      return await automatic.exchange(machine, target, data, signal, requiredPin);
    } catch (error) {
      if (signal.aborted) throw Error(data.kind === "ping" ? "ping_timeout" : "delivery_unknown");
      throw error;
    }
  }
  return { send, close, discover };
}
