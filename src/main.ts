import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { lan } from "./lan.ts";
import { link } from "./link.ts";
import { local } from "./local.ts";
import { mcp } from "./mcp.ts";
import { settings } from "./start.ts";

async function main(): Promise<void> {
  const { c, machine, timeout, dir, store } = await settings();
  const sessions = await local(dir, machine, c?.peer ?? machine, timeout);
  const network = c ? await lan(c, sessions, dir) : undefined;
  const tools = link(machine, sessions, c?.peer, network?.send, network?.discover);
  const server = mcp(process.argv.includes("--claude-channel"), tools, timeout, store);
  let closed = false;
  function close(): void {
    if (closed) return;
    closed = true;
    network?.close();
    // Recorded OpenCode names pass to the background service, if it runs.
    sessions.close((alias) => store.get(alias) !== undefined);
  }
  server.server.onclose = close;
  const stop = (): void => {
    close();
    void server.close();
  };
  for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, stop);
  // The host closing stdin ends the session; the SDK transport does not notice by itself.
  process.stdin.once("end", stop);
  await server.connect(new StdioServerTransport());
}

main().catch((error) => {
  console.error(
    "giga-link startup failed:",
    error instanceof Error ? error.message : "check settings",
  );
  process.exit(1);
});
