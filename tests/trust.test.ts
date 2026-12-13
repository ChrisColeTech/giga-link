import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { z } from "zod";
import { certificate } from "../src/certificate.ts";
import type { Beacon } from "../src/config.ts";
import { link } from "../src/link.ts";
import { local } from "../src/local.ts";
import { mcp } from "../src/mcp.ts";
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

  // Simulate upgrading an existing pair. A third machine needs no configuration.
  for (const [self, peer] of [
    [a, b],
    [b, a],
  ] as const) {
    writeFileSync(
      join(self.dir, "trusted-peer.json"),
      JSON.stringify({ machine: peer.cfg.name, cert: peer.cfg.cert }),
    );
    rmSync(join(self.dir, `trusted-peer-${peer.cfg.name}.json`));
  }
  const third = await machine("gamma");
  t.after(() => third.close());
  const three = connect(third, a).connect("three", receive);
  const [fromA, fromB] = await Promise.all([
    connect(a, third).ping("gamma"),
    connect(b, third).ping("gamma"),
  ]);
  assert.deepEqual(fromA.sessions, ["gamma/three"]);
  assert.deepEqual(fromB.sessions, ["gamma/three"]);
  assert.equal((await three.send("alpha/one", "status?")).status, "forwarded");
  assert.equal(events.at(-1)?.from, "gamma");
  assert.deepEqual((await left.ping("beta")).sessions, ["beta/two"]);
  await assert.rejects(connect(a, impostor).ping("beta"), /peer_identity_changed/);
  await assert.rejects(connect(third, impostor).ping("beta"), /peer_identity_changed/);
  const roster = (dir: string, ...names: string[]) =>
    writeFileSync(join(dir, "peers.json"), JSON.stringify(names));
  roster(a.dir, "beta");
  await assert.rejects(connect(a, third).ping("gamma"), /peer_not_allowed/);
  await assert.rejects(connect(third, a).ping("alpha"), /authentication_failed/);
  roster(a.dir, "beta", "gamma");
  assert.equal((await connect(a, third).ping("gamma")).status, "pong");

  // Another Windows process uses the existing machine trust without receiving a message first.
  const extra = await local(join(a.dir, "run"), "alpha", "alpha", 3000);
  t.after(() => extra.close());
  const windows = mcp(false, connect({ ...a, sessions: extra }, b), 3000);
  const mac = mcp(true, connect(b, a), 3000);
  const senderClient = new Client({ name: "opencode", version: "1" });
  const receiverClient = new Client({ name: "claude-code", version: "1" });
  const received: string[] = [];
  receiverClient.setNotificationHandler(
    z.object({
      method: z.literal("notifications/claude/channel"),
      params: z.object({ content: z.string() }),
    }),
    (event) => {
      received.push(event.params.content);
    },
  );
  for (const [server, client] of [
    [windows, senderClient],
    [mac, receiverClient],
  ] as const) {
    const [outgoing, incoming] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(incoming), client.connect(outgoing)]);
    t.after(() => client.close());
  }
  const to = (await left.ping("beta")).sessions?.find((address) =>
    address.startsWith("beta/claude-"),
  );
  assert(to);
  const send = () =>
    senderClient.callTool({
      name: "send",
      arguments: { to, text: "Windows two initiating" },
      _meta: { "ai.opencode/sessionID": "ses_windows_two" },
    });
  assert.match(JSON.stringify((await send()).content), /forwarded/);
  assert.deepEqual(received, ["Windows two initiating"]);
  const duringWait = receiverClient.callTool({ name: "wait", arguments: {} });
  await receiverClient.listTools();
  await send();
  assert.match(JSON.stringify((await duringWait).content), /Windows two initiating/);
  await send();
  assert.equal(received.length, 2);
});
