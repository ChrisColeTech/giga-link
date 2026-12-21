import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { certificate } from "../src/certificate.ts";
import { local } from "../src/local.ts";
import { sender } from "../src/peer.ts";
import type { Event } from "../src/protocol.ts";

const loopback = "127.0.0.1";

test("a message in flight to the service while the chat takes its name back arrives once", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "giga-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const delivered: string[] = [];
  const record = (who: string) => async (data: Event) => {
    delivered.push(`${who}:${data.text}`);
    return true;
  };
  const service = await local(dir, "local", "local", 3000, {
    standby: true,
    deliver: record("service"),
  });
  t.after(() => service.close());
  assert.ok(service.hold("astra"));
  // A sender looks up the name and is about to post to the service.
  const looked = JSON.parse(readFileSync(join(dir, "astra.json"), "utf8"));
  const chat = await local(dir, "local", "local", 3000);
  const other = await local(dir, "local", "local", 3000);
  t.after(() => other.close());
  // Only the chat that owns the name may take it back.
  assert.throws(() => other.add("astra", record("other")), /name_taken/);
  chat.add("astra", record("chat"), true);
  const post = sender({
    ...(await certificate()),
    name: "local",
    peer: "local",
    timeoutMs: 3000,
    interface: "loopback",
    port: 0,
    host: loopback,
    allowed: (ip) => ip === loopback,
    secret: looked.secret,
    ca: looked.cert,
    fixed: undefined,
  });
  const message = (text: string) => ({
    id: randomUUID(),
    kind: "message" as const,
    from: "local",
    sender: "boss",
    to: "astra",
    text,
  });
  const late = await post({ host: loopback, port: looked.port }, message("in flight"));
  assert.equal(late.status, "forwarded");
  assert.equal((await other.route(message("direct"))).status, "forwarded");
  // Releasing a name it no longer holds leaves the chat's record alone.
  service.remove("astra");
  assert.equal((await other.route(message("still here"))).status, "forwarded");
  // When the chat's process exits, the service answers for it again at once.
  chat.close(() => true);
  assert.equal((await other.route(message("closed"))).status, "forwarded");
  assert.deepEqual(delivered, [
    "chat:in flight",
    "chat:direct",
    "chat:still here",
    "service:closed",
  ]);
  // A stopping service releases the names it held.
  service.close();
  assert.equal((await other.route(message("gone"))).status, "notification_unavailable");
});
