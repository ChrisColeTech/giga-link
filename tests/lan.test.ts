import assert from "node:assert/strict";
import { randomUUID, X509Certificate } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import type mdns from "multicast-dns";
import { certificate } from "../src/certificate.ts";
import type { Beacon } from "../src/config.ts";
import { discovery, service } from "../src/discovery.ts";
import { hosts } from "../src/hosts.ts";
import { lan } from "../src/lan.ts";
import { listener } from "../src/peer.ts";
import { trust } from "../src/trust.ts";

const host = "127.0.0.1";
const local = { route: async () => assert.fail("unexpected local delivery") };
async function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "giga-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const c: Beacon = {
    ...(await certificate()),
    host,
    name: "alpha",
    interface: "loopback",
    port: 0,
    timeoutMs: 3000,
    peer: undefined,
    fixed: undefined,
    allowed: (ip) => ip === host,
  };
  return { c, root };
}

test("a 750 ms scan survives two lost queries and deduplicates responses", async (t) => {
  const saved = process.env.GIGA_LINK_LOCAL_ONLY;
  delete process.env.GIGA_LINK_LOCAL_ONLY;
  t.after(() => {
    if (saved !== undefined) process.env.GIGA_LINK_LOCAL_ONLY = saved;
  });
  const socket = new EventEmitter() as mdns.MulticastDNS;
  let attempts = 0;
  socket.query = () => {
    if (++attempts < 3) return;
    const srv = { type: "SRV", name: `beta.${service}`, ttl: 30, data: { port: 8765 } };
    for (const address of ["192.168.2.3", "192.168.1.3", "192.168.1.3"])
      socket.emit("response", { answers: [srv], additionals: [] }, { address });
  };
  socket.destroy = t.mock.fn();
  const nic = {
    address: "192.168.1.2",
    netmask: "255.255.255.0",
    family: "IPv4" as const,
    internal: false,
    mac: "",
    cidr: null,
  };
  const scan = hosts(
    undefined,
    750,
    () => socket,
    () => ({ test: [nic] }),
  );
  socket.emit("ready");
  assert.deepEqual(await scan, [{ name: "beta", host: "192.168.1.3", port: 8765 }]);
  assert.equal(attempts, 3);
});

test("standby inherits shared beacon policy despite opposite launch flags", async (t) => {
  const { c, root } = await fixture(t);
  const saved = process.env.GIGA_LINK_FAST_BEACON;
  t.after(() => {
    if (saved === undefined) delete process.env.GIGA_LINK_FAST_BEACON;
    else process.env.GIGA_LINK_FAST_BEACON = saved;
  });
  const reservation = createServer().listen(0, host);
  await once(reservation, "listening");
  const address = reservation.address();
  assert(address && typeof address !== "string");
  c.port = address.port;
  reservation.close();
  await once(reservation, "close");
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const sockets: mdns.MulticastDNS[] = [];
  const packets: number[] = [];
  const announce: typeof discovery = (cfg, change, dir) =>
    discovery(cfg, change, dir, () => {
      const socket = new EventEmitter() as mdns.MulticastDNS;
      sockets.push(socket);
      socket.respond = (answers, done) => {
        assert(Array.isArray(answers));
        assert(answers[0]?.type === "PTR");
        packets.push(answers[0].ttl ?? -1);
        if (typeof done === "function") done(null);
      };
      socket.destroy = () => {};
      return socket;
    });
  process.env.GIGA_LINK_FAST_BEACON = "1";
  const a = await lan(c, local, root, { root, announce });
  t.after(a.close);
  sockets[0]?.emit("ready");
  t.mock.timers.tick(1500);
  assert.deepEqual(packets, [30, 30]);
  sockets[0]?.emit("query", { questions: [{ name: service }] }, { address: host });
  t.mock.timers.tick(250);
  assert.deepEqual(packets.splice(0), [30, 30, 30, 30]);
  delete process.env.GIGA_LINK_FAST_BEACON;
  const b = await lan(c, local, root, { root, announce });
  t.after(b.close);
  assert.equal(sockets.length, 1);
  writeFileSync(join(root, "legacy-beacon"), "");
  a.close();
  t.mock.timers.tick(2000);
  await setImmediate();
  assert.equal(sockets.length, 2);
  sockets[1]?.emit("ready");
  t.mock.timers.tick(500);
  t.mock.timers.tick(500);
  b.close();
  t.mock.timers.tick(1000);
  assert.deepEqual(packets, [0, 30, 30, 30, 0]);
});

test("Bonjour requires a unique LAN result and an unchanged pin, without replay", async (t) => {
  const { c, root } = await fixture(t);
  const peer = { ...c, ...(await certificate()), name: "beta" };
  const received: string[] = [];
  const server = listener(
    peer,
    async (p) => {
      received.push(p.id);
      throw Error("lost_receipt");
    },
    trust(peer, join(root, "remote")).verify,
  );
  server.listen(0, host);
  t.after(() => {
    server.close();
  });
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  c.port = address.port;
  const pin = join(root, "trusted-peer-beta.json");
  const save = (cert: string) => writeFileSync(pin, JSON.stringify({ machine: "beta", cert }));
  let addresses = [host];
  let remove = false;
  const resolve = t.mock.fn(async (name: string) => {
    assert.equal(name, "giga-link-beta.local");
    if (remove) rmSync(pin);
    return addresses.map((address) => ({ address, family: 4 }));
  });
  let results: Awaited<ReturnType<typeof hosts>> = [];
  const client = await lan(c, local, root, {
    root,
    scan: async () => results,
    resolve,
    announce: () => () => {},
  });
  t.after(client.close);
  const send = () =>
    client.discover("beta", {
      id: randomUUID(),
      kind: "message",
      from: "alpha",
      sender: "one",
      to: "two",
      text: "hello",
    });
  await assert.rejects(send(), /peer_not_discovered/);
  save(peer.cert);
  results = [1, 2].map((port) => ({ name: "beta", host, port }));
  await assert.rejects(send(), /ambiguous_name/);
  assert.equal(resolve.mock.callCount(), 0);
  results = [];
  addresses = ["192.168.1.1"];
  await assert.rejects(send(), /peer_not_discovered/);
  addresses.push(host);
  await assert.rejects(send(), /ambiguous_name/);
  addresses = [host, host];
  remove = true;
  await assert.rejects(send(), /peer_identity_changed/);
  remove = false;
  save(c.cert);
  await assert.rejects(send(), /peer_identity_changed/);
  assert.deepEqual(received, []);
  save(peer.cert);
  trust(peer, join(root, "remote")).verify(
    { kind: "ping", from: "alpha", id: randomUUID() },
    new X509Certificate(c.cert),
  );
  await assert.rejects(send(), /peer_rejected/);
  assert.equal(received.length, 1);
});
