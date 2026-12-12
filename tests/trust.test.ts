import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { certificate } from "../src/certificate.ts";
import type { Beacon } from "../src/config.ts";
import { link } from "../src/link.ts";
import { local } from "../src/local.ts";
import { listener, probe, sender } from "../src/peer.ts";
import type { Event } from "../src/protocol.ts";
import { trust } from "../src/trust.ts";

test("first send pins both machines, replies survive reconnect and changed identities fail closed", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "giga-"));
  const host = "127.0.0.1";
  const deadline = () => AbortSignal.timeout(3000);
  async function machine(name: string) {
    const dir = join(root, randomUUID());
    const cfg: Beacon = {
      ...(await certificate()),
      name,
      host,
      allowed: (ip) => ip === host,
      timeoutMs: 3000,
      interface: "loopback",
      port: 0,
      fixed: undefined,
      peer: undefined,
    };
    const sessions = await local(join(dir, "run"), name, name, 3000);
    const server = listener(cfg, sessions.route, trust(cfg, dir).verify);
    server.listen(0, host);
    await once(server, "listening");
    const address = server.address();
    assert(address && typeof address !== "string");
    return {
      cfg,
      dir,
      sessions,
      target: { host, port: address.port },
      close: () => {
        server.close();
        sessions.close();
      },
    };
  }
  const [a, b, impostor] = await Promise.all([machine("alpha"), machine("beta"), machine("beta")]);
  t.after(() => {
    a.close();
    b.close();
    impostor.close();
    rmSync(root, { recursive: true, force: true });
  });
  const connect = (self: typeof a, other: typeof a) =>
    link(self.cfg.name, self.sessions, undefined, undefined, (name, packet) =>
      trust(self.cfg, self.dir).exchange(name, other.target, packet, deadline()),
    );
  const events: Event[] = [];
  const receive = async (e: Event) => {
    events.push(e);
    return true;
  };
  const left = connect(a, b);
  const one = left.connect("one", receive);
  const two = connect(b, a).connect("two", receive);
  const publicPing = await probe(a.cfg, b.target, "beta", deadline());
  assert.equal(publicPing.sessions, undefined);
  const sent = await one.send("beta/two", "hello");
  assert.equal(sent.status, "forwarded");
  assert.equal(events[0]?.from, "alpha");
  assert.deepEqual((await left.ping("beta")).sessions, ["beta/two"]);
  assert.equal((await two.reply(sent.id, "hi")).status, "forwarded");
  assert.equal(events[1]?.kind === "reply" && events[1].replyTo, sent.id);
  await assert.rejects(connect(a, impostor).ping("beta"), /peer_identity_changed/);
  await assert.rejects(
    sender(impostor.cfg, a.cfg.cert)(a.target, {
      kind: "message",
      from: "beta",
      sender: "two",
      to: "one",
      id: randomUUID(),
      text: "forged",
    }),
    /authentication_failed/,
  );
  assert.equal(events.length, 2);
  assert.equal((await left.ping("beta")).status, "pong");
});
