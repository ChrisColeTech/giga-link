import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { identity } from "../src/certificate.ts";
import type { Beacon } from "../src/config.ts";
import { listener, probe, sender } from "../src/peer.ts";

test("fresh simultaneous starts and restarts reuse the same identity", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "giga-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const [first, second] = await Promise.all([identity(dir), identity(dir)]);
  assert(first.cert === second.cert);
  assert(first.key === (await identity(dir)).key);
});

test("unpaired listener answers only machine pings and rejects message delivery", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "giga-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const host = "127.0.0.1";
  const beacon: Beacon = {
    ...(await identity(dir)),
    host,
    interface: "loopback",
    name: "alpha",
    port: 0,
    peer: undefined,
    fixed: undefined,
    timeoutMs: 2000,
    allowed: (ip) => ip === host,
  };
  const server = listener(beacon);
  t.after(() => {
    server.close();
  });
  server.listen(0, host);
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const target = { host, port: address.port };
  const reply = await probe(
    { ...beacon, name: "beta" },
    target,
    "alpha",
    AbortSignal.timeout(2000),
  );
  assert.equal(reply.status, "pong");
  assert.equal(reply.from, "alpha");
  assert(!("sessions" in reply));
  const send = sender({ ...beacon, ca: beacon.cert, peer: "alpha", secret: "f".repeat(64) });
  await assert.rejects(
    send(target, {
      id: randomUUID(),
      from: "beta",
      kind: "message",
      sender: "one",
      to: "two",
      text: "hello",
    }),
    /authentication_failed/,
  );
});
