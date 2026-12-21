import { networkInterfaces } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import mdns from "multicast-dns";
import { subnet } from "./config.ts";
import { service } from "./discovery.ts";
import { type Endpoint, name, port } from "./protocol.ts";

type Advertisement = Endpoint & { name: string };

export async function hosts(
  selected?: string,
  duration = 3000,
  open = mdns,
  interfaces = networkInterfaces,
): Promise<Advertisement[]> {
  if (process.env.GIGA_LINK_LOCAL_ONLY === "1") return [];
  const found = new Map<string, Advertisement>();
  const sockets: mdns.MulticastDNS[] = [];
  const retries: NodeJS.Timeout[] = [];
  const problems = new Set<string>();
  try {
    for (const nic of Object.values(interfaces()).flat()) {
      if (!nic || nic.internal || nic.family !== "IPv4") continue;
      const ip = nic.address;
      if (selected && ip !== selected) continue;
      let allowed: (address: string) => boolean;
      try {
        allowed = subnet(ip, nic.netmask);
      } catch {
        continue;
      }
      const dns = open({ interface: ip, bind: "0.0.0.0" });
      sockets.push(dns);
      const failed = (): void => {
        problems.add(ip);
      };
      dns.on("error", failed);
      dns.on("warning", failed);
      dns.on("response", ({ answers, additionals }, remote) => {
        if (!allowed(remote.address)) return;
        for (const entry of [...answers, ...additionals]) {
          if (entry.type !== "SRV" || !entry.name.endsWith(`.${service}`)) continue;
          const label = name.safeParse(entry.name.slice(0, -service.length - 1));
          if (!label.success || !port.safeParse(entry.data.port).success) continue;
          const key = `${label.data}@${remote.address}:${entry.data.port}`;
          if (!entry.ttl) found.delete(key);
          else found.set(key, { name: label.data, host: remote.address, port: entry.data.port });
        }
      });
      const query = (): void =>
        dns.query(service, "PTR", (err) => {
          if (err) failed();
        });
      dns.once("ready", () => {
        query();
        // Retry only discovery, never the application message.
        for (const ms of [200, 450]) {
          if (ms < duration) retries.push(setTimeout(query, ms));
        }
      });
    }
    if (!sockets.length) throw Error("no_private_ipv4_interface");
    await delay(duration);
    if (!found.size && problems.size) throw Error("mdns_scan_incomplete");
    return [...found.values()];
  } finally {
    for (const timer of retries) clearTimeout(timer);
    for (const dns of sockets) {
      dns.removeAllListeners("ready");
      dns.destroy();
    }
  }
}
