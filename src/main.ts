import { existsSync } from "node:fs";
import { join } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { automatic, config, home } from "./config.ts";
import { lan } from "./lan.ts";
import { link } from "./link.ts";
import { local } from "./local.ts";
import { mcp } from "./mcp.ts";

async function main(): Promise<void> {
  const c =
    process.env.GIGA_LINK_LOCAL_ONLY === "1"
      ? undefined
      : existsSync(join(home, "config.json"))
        ? config()
        : await automatic();
  const machine = c?.peer ? c.name : "local";
  const timeout = c?.timeoutMs ?? 5000;
  const dir = join(home, "run", machine);
  const sessions = await local(dir, machine, c?.peer ?? machine, timeout);
  const network = c ? await lan(c, sessions, dir) : undefined;
  const tools = link(machine, sessions, c?.peer, network?.send, network?.discoverPing);
  const server = mcp(process.argv.includes("--claude-channel"), tools, timeout);
  let closed = false;
  function close(): void {
    if (closed) return;
    closed = true;
    network?.close();
    sessions.close();
  }
  server.server.onclose = close;
  for (const signal of ["SIGTERM", "SIGINT"])
    process.once(signal, () => {
      close();
      void server.close();
    });
  await server.connect(new StdioServerTransport());
}

main().catch((error) => {
  console.error(
    "giga-link startup failed:",
    error instanceof Error ? error.message : "check settings",
  );
  process.exit(1);
});
