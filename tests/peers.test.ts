import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { z } from "zod";
import { certificate } from "../src/certificate.ts";
import { type Config, subnet } from "../src/config.ts";
import { link } from "../src/link.ts";
import { local as directory } from "../src/local.ts";
import { mcp } from "../src/mcp.ts";
import { listener, sender } from "../src/peer.ts";
import { type Event, maxBytes, receipt } from "../src/protocol.ts";

const local = "127.0.0.1";
const [win, mac] = await Promise.all([certificate(), certificate()]);
const a: Config = {
  ...win,
  ca: mac.cert,
  name: "windows",
  peer: "mac",
  timeoutMs: 2000,
  port: 0,
  host: local,
  interface: "loopback",
  secret: "a".repeat(64),
  allowed: (ip) => ip === local,
  fixed: undefined,
};
const b: Config = { ...a, ...mac, ca: win.cert, name: "mac", peer: "windows" };

async function start(
  server: ReturnType<typeof createServer>,
): Promise<{ host: string; port: number }> {
  server.listen(0, local);
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  return { host: local, port: address.port };
}

test("private LAN only", () => {
  const allowed = subnet("192.168.5.1", "255.255.254.0");
  assert(allowed("192.168.4.5"));
  for (const ip of ["192.168.6.5", "localhost", "127.0.0.1", "1.2.3.4"]) assert(!allowed(ip));
  assert.throws(() => subnet("0.0.0.0", "255.255.255.0"));
});

test("MCP ping, push to a Claude channel and linked reply over two TLS listeners", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "giga-"));
  const west = await directory(join(dir, "a"), a.name, a.peer, 2000);
  const east = await directory(join(dir, "b"), b.name, b.peer, 2000);
  const inbox: Event[] = [];
  const lhs = listener(a, west.route),
    rhs = listener(b, east.route);
  t.after(() => {
    lhs.close();
    rhs.close();
    west.close();
    east.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const leftAddress = await start(lhs);
  const rightAddress = await start(rhs);
  const left = link(a.name, west, a.peer, (data) => sender(a)(rightAddress, data));
  const agent = left.connect("one", async (event) => {
    inbox.push(event);
    return true;
  });
  const right = link(b.name, east, b.peer, (data) => sender(b)(leftAddress, data));
  const server = mcp(true, right, 2000);
  const client = new Client({ name: "claude-code", version: "1" });
  const events: string[] = [];
  client.setNotificationHandler(
    z.object({
      method: z.literal("notifications/claude/channel"),
      params: z.object({ content: z.string(), meta: z.object({ id: z.uuid() }) }),
    }),
    (msg) => {
      events.push(`${msg.params.meta.id}:${msg.params.content}`);
    },
  );
  const [one, two] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(one), client.connect(two)]);
  t.after(() => client.close());
  const pong = await client.callTool({ name: "ping", arguments: { as: "two" } });
  assert.match(JSON.stringify(pong.content), /pong/);
  assert.deepEqual((await left.ping()).sessions, ["mac/two"]);
  const message = await agent.send("mac/two", "Hello");
  assert.equal(message.status, "forwarded");
  assert.deepEqual(events, [`${message.id}:Hello`]);
  const reply = await client.callTool({
    name: "reply",
    arguments: { as: "two", messageId: message.id, text: "Hi" },
  });
  assert.match(JSON.stringify(reply.content), /forwarded/);
  assert.equal(inbox[0]?.kind === "reply" && inbox[0].replyTo, message.id);
});

test("invalid, oversized, unauthenticated and untrusted requests cannot notify", async (t) => {
  let calls = 0;
  const server = listener(b, async (data) => {
    calls++;
    return { id: data.id, status: "forwarded", from: b.name };
  });
  t.after(() => {
    server.close();
  });
  const address = await start(server);
  const message = {
    kind: "message",
    text: "hello",
    id: randomUUID(),
    from: a.name,
    sender: "one",
    to: "two",
  } as const;
  await assert.rejects(
    sender({ ...a, secret: "wrong" })(address, message),
    /authentication_failed/,
  );
  await assert.rejects(sender({ ...a, ca: win.cert })(address, message), /delivery_unknown/);
  for (const text of ["", "x".repeat(maxBytes + 1)])
    await assert.rejects(sender(a)(address, { ...message, text }), /peer_rejected/);
  assert.equal(calls, 0);
});

test("stalled TLS is bounded, and timed-out sends are not retried", async (t) => {
  let connections = 0;
  const server = createServer((socket) => {
    connections++;
    socket.resume();
  });
  t.after(() => {
    server.close();
  });
  const address = await start(server);
  const post = sender({ ...a, timeoutMs: 150 });
  await assert.rejects(
    post(address, {
      kind: "message",
      text: "hello",
      id: randomUUID(),
      from: a.name,
      sender: "one",
      to: "two",
    }),
    /delivery_unknown/,
  );
  assert.equal(connections, 1);
});

test("mismatched responses", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "giga-"));
  const sessions = await directory(dir, "windows", "mac", 1000);
  t.after(() => {
    sessions.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const tools = link("windows", sessions, "mac", async () =>
    receipt.parse({ id: randomUUID(), from: "mac", status: "pong" }),
  );
  await assert.rejects(tools.ping(), /invalid_receipt/);
});
