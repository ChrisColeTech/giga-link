import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";

test("idle unnamed OpenCode chats leave the directory and return when used", {
  timeout: 15000,
}, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "giga-"));
  const presence = join(dir, "presence");
  mkdirSync(presence);
  const chat = (id: string, title: string) =>
    writeFileSync(join(presence, id), JSON.stringify({ app: "OpenCode", title }));
  const old = (id: string) => {
    const then = new Date(Date.now() - 3 * 3600000);
    utimesSync(join(presence, id), then, then);
  };
  chat("ses_fresh", "Fresh");
  chat("ses_stale", "Stale");
  old("ses_stale");
  const clients: Client[] = [];
  t.after(async () => {
    await Promise.all(clients.map((client) => client.close()));
    rmSync(dir, { recursive: true, force: true });
  });
  async function start(name: string, args: string[], env: Record<string, string>) {
    const client = new Client({ name, version: "1" });
    clients.push(client);
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["src/main.ts", ...args],
        env: { HOME: dir, USERPROFILE: dir, GIGA_LINK_LOCAL_ONLY: "1", ...env },
      }),
    );
    return client;
  }
  const opencode = await start("opencode", [], {
    GIGA_LINK_PRESENCE: presence,
    GIGA_LINK_IDLE_HOURS: "1",
  });
  const claude = await start("claude-code", ["--claude-channel"], {});
  async function titles(): Promise<string[]> {
    const response = await claude.callTool({ name: "sessions", arguments: { as: "watcher" } });
    const [{ text }] = z.tuple([z.object({ text: z.string() })]).parse(response.content);
    const { result } = z
      .object({ result: z.array(z.looseObject({ title: z.string().optional() })) })
      .parse(JSON.parse(text));
    return result.flatMap(({ title }) => (title === "Fresh" || title === "Stale" ? [title] : []));
  }
  assert.deepEqual(await titles(), ["Fresh"]);
  chat("ses_stale", "Stale");
  await delay(500);
  assert.deepEqual((await titles()).sort(), ["Fresh", "Stale"]);
  // A chat that chose a name with `as` stays reachable however long it is idle.
  chat("ses_named", "Named");
  await delay(500);
  await opencode.callTool({
    name: "ping",
    arguments: { as: "kept" },
    _meta: { "ai.opencode/sessionID": "ses_named" },
  });
  old("ses_named");
  old("ses_stale");
  chat("ses_other", "Other"); // any change in the folder makes giga-link look again
  await delay(500);
  const listed = await claude.callTool({ name: "sessions", arguments: { as: "watcher" } });
  const [{ text }] = z.tuple([z.object({ text: z.string() })]).parse(listed.content);
  const addresses = z
    .object({ result: z.array(z.object({ address: z.string() }).loose()) })
    .parse(JSON.parse(text))
    .result.map(({ address }) => address);
  assert.ok(addresses.includes("local/kept"), addresses.join(" "));
  assert.deepEqual((await titles()).sort(), ["Fresh"]);
});
