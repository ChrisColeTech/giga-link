import { type ChildProcess, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";

// A fake `opencode` that records its parent, folder and arguments. Windows cannot run
// a script as an executable, so there it is a copy of node that a preload takes over.
function fakeOpencode(dir: string, log: string): Record<string, string> {
  const windows = process.platform === "win32";
  const fake = join(dir, windows ? "opencode.exe" : "opencode");
  const record = (args: string): string =>
    `require("node:fs").appendFileSync(${JSON.stringify(log)}, JSON.stringify({
  parent: process.ppid, cwd: process.cwd(), args: ${args},
}) + "\\n");
`;
  if (!windows) {
    const script = `#!${process.execPath}\n${record("process.argv.slice(2)")}`;
    writeFileSync(fake, script, { mode: 0o755 });
    return { GIGA_LINK_OPENCODE: fake };
  }
  copyFileSync(process.execPath, fake);
  const preload = join(dir, "opencode.cjs");
  // Every node process in the scene loads this; only the fake acts on it. Node has
  // already made the first argument an absolute path, as if it were a script.
  writeFileSync(
    preload,
    `const { basename } = require("node:path");
if (basename(process.execPath) === "opencode.exe") {
  ${record("[basename(process.argv[1]), ...process.argv.slice(2)]")}  process.exit(0);
}
`,
  );
  return { GIGA_LINK_OPENCODE: fake, NODE_OPTIONS: `--require ${JSON.stringify(preload)}` };
}

// One Mac: a background service, OpenCode-style MCP processes and a fake
// `opencode` executable that records every prompt it is asked to post.
export async function scene(t: TestContext, env: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "giga-"));
  const presence = join(dir, "presence");
  const project = join(dir, "project");
  mkdirSync(presence);
  mkdirSync(project);
  const log = join(dir, "opencode.log");
  const fake = fakeOpencode(dir, log);
  const base = {
    HOME: dir,
    USERPROFILE: dir,
    GIGA_LINK_LOCAL_ONLY: "1",
    ...fake,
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
