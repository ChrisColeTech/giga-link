import mdns from "multicast-dns";
import type { Config } from "./config.ts";
import { type Endpoint, endpoint } from "./protocol.ts";

export const service = "_giga-link._tcp.local";
const lifetime = 30;

export function discovery(c: Config, change: (peer?: Endpoint) => void): () => void {
  if (c.fixed) {
    change(c.fixed);
    return () => {};
  }
  const dns = mdns({ interface: c.host, bind: "0.0.0.0" });
  const instance = `${c.name}.${service}`;
  const target = `giga-link-${c.name}.local`;
  let current: Endpoint | undefined;
  let expiry: NodeJS.Timeout | undefined;
  function advertise(ttl: number, done?: () => void): void {
    dns.respond(
      [
        { type: "PTR", name: service, data: instance, ttl },
        {
          type: "SRV",
          name: instance,
          data: { target, port: c.port, weight: 0, priority: 0 },
          ttl,
        },
        { type: "TXT", name: instance, data: Buffer.alloc(0), ttl },
        { type: "A", name: target, data: c.host, ttl },
      ],
      done,
    );
  }
  function expire(): void {
    current = undefined;
    change();
  }
  dns.on("response", ({ answers, additionals }, remote) => {
    if (!c.allowed(remote.address)) return;
    for (const entry of [...answers, ...additionals]) {
      if (entry.type !== "SRV" || entry.name !== `${c.peer}.${service}`) continue;
      const result = endpoint.safeParse({ host: remote.address, port: entry.data.port });
      if (!result.success) continue;
      const same = current?.host === remote.address && current.port === entry.data.port;
      if (!entry.ttl && !same) continue;
      clearTimeout(expiry);
      if (!entry.ttl) return expire();
      expiry = setTimeout(expire, Math.min(entry.ttl, lifetime) * 1000);
      if (!same) {
        current = result.data;
        change(current);
      }
    }
  });
  dns.on("query", ({ questions }, remote) => {
    if (
      c.allowed(remote.address) &&
      questions.some((q) => [instance, service, target].includes(q.name))
    )
      advertise(lifetime);
  });
  const query = (): void => dns.query(service, "PTR");
  dns.on("ready", () => {
    advertise(lifetime);
    query();
  });
  dns.on("error", () => console.error("mDNS unavailable; check UDP 5353 or configure peerAddress"));
  const timer = setInterval(query, 10000);
  return () => {
    clearInterval(timer);
    clearTimeout(expiry);
    advertise(0, () => dns.destroy());
  };
}
