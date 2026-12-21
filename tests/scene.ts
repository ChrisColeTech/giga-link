import { type ChildProcess, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";

// One Mac: a background service, OpenCode-style MCP processes and a fake
// `opencode` executable that records every prompt it is asked to post.
export async function scene(t: TestContext, env: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "giga-"));
  const presence = join(dir, "presence");
  const project = join(dir, "project");
  mkdirSync(presence);
  mkdirSync(project);
  const log = join(dir, "opencode.log");
  const fake = join(dir, "opencode");
  writeFileSync(
    fake,
    `#!${process.execPath}
require("node:fs").appendFileSync(${JSON.stringify(log)}, JSON.stringify({
  parent: process.ppid, cwd: process.cwd(), args: process.argv.slice(2),
}) + "\\n");
`,
    { mode: 0o755 },
  );
  const base = {
    HOME: dir,
    USERPROFILE: dir,
    GIGA_LINK_LOCAL_ONLY: "1",
    GIGA_LINK_OPENCODE: fake,
    ...env,
  };
  const clients: Client[] = [];
  let service: ChildProcess | undefined;
  t.after(async () => {
    await Promise.all(clients.map((client) => client.close()));
    service?.kill("SIGTERM");
    if (service?.exitCode === null) await new Promise((done) => service?.once("exit", done));
    rmSync(dir, { recursive: true, force: true });
  });
  // Waits only a little: on a version without a service, the test then fails on delivery.
  async function startService(): Promise<number | undefined> {
    service = spawn(process.execPath, ["src/service.ts", "run"], {
      env: { ...process.env, ...base },
      stdio: "ignore",
    });
    service.on("error", () => {});
    const ready = join(dir, ".giga-link", "run", "local", ".service");
    for (let i = 0; i < 100 && !existsSync(ready) && service.exitCode === null; i++)
      await delay(50);
    return service.pid;
  }
  async function start(name: string, extra: Record<string, string> = {}) {
    const client = new Client({ name, version: "1" });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ["src/main.ts"],
      env: { ...base, ...extra },
    });
    clients.push(client);
    await client.connect(transport);
    async function call(tool: string, args: Record<string, unknown>, session?: string) {
      const response = await client.callTool({
        name: tool,
        arguments: args,
        _meta: session ? { "ai.opencode/sessionID": session } : {},
      });
      return z.tuple([z.object({ text: z.string() })]).parse(response.content)[0].text;
    }
    return { call, pid: transport.pid, close: () => client.close() };
  }
  // An OpenCode instance: the plugin's presence folder and the MCP process it starts.
  const opencode = () =>
    start("opencode", { GIGA_LINK_PRESENCE: presence, GIGA_LINK_DIRECTORY: project });
  const chat = (id: string, title: string): void =>
    writeFileSync(join(presence, id), JSON.stringify({ app: "OpenCode", title }));
  const automatic = (id: string): string =>
    `oc-${createHash("sha256").update(id).digest("hex").slice(0, 10)}`;
  const event = z.object({ id: z.uuid(), text: z.string(), to: z.string(), sender: z.string() });
  // Every prompt posted so far, with the process that posted it.
  function prompts() {
    const lines = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
    return lines.filter(Boolean).map((line) => {
      const entry = z
        .object({ parent: z.number(), cwd: z.string(), args: z.array(z.string()) })
        .parse(JSON.parse(line));
      const body = z.object({ text: z.string() }).parse(JSON.parse(entry.args[4] ?? "{}"));
      return { ...entry, event: event.parse(JSON.parse(body.text)) };
    });
  }
  return { dir, presence, project, startService, start, opencode, chat, automatic, prompts };
}
