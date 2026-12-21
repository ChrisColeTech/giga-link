import { existsSync } from "node:fs";
import { join } from "node:path";
import { automatic, config, home } from "./config.ts";
import { routes } from "./routes.ts";

// Settings shared by every MCP process and the background service, so they agree
// on the machine name and therefore on the routing directory.
export async function settings() {
  const c =
    process.env.GIGA_LINK_LOCAL_ONLY === "1"
      ? undefined
      : existsSync(join(home, "config.json"))
        ? config()
        : await automatic();
  const machine = c?.name ?? "local";
  return {
    c,
    machine,
    timeout: c?.timeoutMs ?? 5000,
    dir: join(home, "run", machine),
    store: routes(join(home, "opencode", machine)),
  };
}
