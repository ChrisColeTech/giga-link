import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";

test("sessions show chat details, the chosen startup name and extra names", {
  timeout: 15000,
}, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "giga-"));
  const presence = join(dir, "presence");
  mkdirSync(join(dir, ".claude", "sessions"), { recursive: true });
  mkdirSync(presence);
  const state = { name: "Fix the build", cwd: join(dir, "app") };
  writeFileSync(join(dir, ".claude", "sessions", `${process.pid}.json`), JSON.stringify(state));
  writeFileSync(
    join(presence, "ses_one"),
    JSON.stringify({ app: "OpenCode", title: "Review", folder: "lib", model: "qwen4" }),
  );
  const clients: Client[] = [];
  t.after(async () => {
    await Promise.all(clients.map((client) => client.close()));
    rmSync(dir, { recursive: true, force: true });
  });
  async function start(name: string, args: string[], env: Record<string, string>): Promise<Client> {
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
  await start("opencode", [], { GIGA_LINK_PRESENCE: presence });
  const claude = await start("claude-code", ["--claude-channel"], { GIGA_LINK_NAME: "main" });
  const response = await claude.callTool({ name: "sessions", arguments: { as: "extra" } });
  const [{ text }] = z.tuple([z.object({ text: z.string() })]).parse(response.content);
  const { result } = z
    .object({ result: z.array(z.looseObject({ address: z.string() })) })
    .parse(JSON.parse(text));
  const chat = { app: "Claude Code", title: "Fix the build", folder: "app" };
  const open = result.find(({ address }) => address.startsWith("local/oc-"));
  assert.equal(open?.title, "Review");
  assert.equal(open?.model, "qwen4");
  assert.deepEqual(
    result.filter((entry) => entry !== open),
    [
      { address: "local/claude-main", ...chat },
      { address: "local/extra", ...chat, chat: "claude-main" },
    ],
  );
});
