import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";

test("independent MCP processes and subagents sharing one process route by session", {
  timeout: 15000,
}, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "giga-"));
  const clients: Client[] = [];
  t.after(async () => {
    await Promise.all(clients.map((client) => client.close()));
    rmSync(dir, { recursive: true, force: true });
  });
  async function start(): Promise<Client> {
    const client = new Client({ name: "test", version: "1" });
    clients.push(client);
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["src/main.ts"],
        env: { HOME: dir, USERPROFILE: dir, GIGA_LINK_LOCAL_ONLY: "1" },
      }),
    );
    return client;
  }
  const [one, two] = await Promise.all([start(), start()]);
  const invoke = async (
    client: Client,
    name: string,
    args: Record<string, string>,
    id?: string,
  ): Promise<string> => {
    const response = await client.callTool({
      name,
      arguments: args,
      _meta: id ? { "ai.opencode/sessionID": id } : {},
    });
    return z.tuple([z.object({ text: z.string() })]).parse(response.content)[0].text;
  };
  const first = await invoke(one, "ping", {}, "ses_first");
  const second = await invoke(one, "ping", {}, "ses_second");
  const self = z.object({ self: z.string() });
  const parent = self.parse(JSON.parse(first)).self;
  const child = self.parse(JSON.parse(second)).self;
  assert.notEqual(parent, child);
  assert.match(await invoke(two, "ping", { as: "tester" }), new RegExp(child));
  const waiting = invoke(one, "wait", {}, "ses_second");
  // A subsequent call on the same ordered transport acts as a readiness barrier.
  await invoke(one, "ping", {}, "ses_first");
  const sent = await invoke(two, "send", { as: "tester", to: child, text: "check build" });
  assert.match(sent, /forwarded/);
  const { result } = z
    .object({ result: z.object({ id: z.uuid(), text: z.string() }) })
    .parse(JSON.parse(await waiting));
  assert.equal(result.text, "check build");
  assert.equal(
    await invoke(one, "reply", { messageId: result.id, text: "wrong" }, "ses_first"),
    "unknown_message",
  );
  const response = invoke(two, "wait", { as: "tester" });
  await invoke(two, "ping", { as: "tester" });
  assert.match(
    await invoke(one, "reply", { messageId: result.id, text: "passed" }, "ses_second"),
    /forwarded/,
  );
  assert.match(await response, /passed/);
  assert.match(
    await invoke(one, "send", { to: "local/tester", text: "offline" }, "ses_first"),
    /notification_unavailable/,
  );
});
