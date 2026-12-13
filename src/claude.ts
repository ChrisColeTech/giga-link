import { readFileSync, unwatchFile, watchFile } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { z } from "zod";
import type { Detail } from "./protocol.ts";

const state = z.object({ name: z.string().optional(), cwd: z.string() });

// Claude Code keeps each running chat's title and folder in a file named by its process ID.
// The file is undocumented, so treat a missing or changed format as "no details".
export function watchClaude(pid: number, update: (data: Detail) => void): () => void {
  const root = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");
  const file = join(root, "sessions", `${pid}.json`);
  function read(): void {
    let data: z.infer<typeof state>;
    try {
      data = state.parse(JSON.parse(readFileSync(file, "utf8")));
    } catch {
      return;
    }
    update({
      app: "Claude Code",
      title: data.name?.slice(0, 80),
      folder: basename(data.cwd).slice(0, 80),
    });
  }
  watchFile(file, { interval: 2000, persistent: false }, read);
  read();
  return () => unwatchFile(file, read);
}
