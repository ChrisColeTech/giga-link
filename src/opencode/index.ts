import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

// Only use the OpenCode v2 server hook surface. No plugin runtime is bundled.
type Location = { directory: string };
type Model = { id: string };
type Info = { title?: string; model?: Model; location: Location };
type Lifecycle = {
  type: string;
  location?: Location;
  data: { sessionID: string; location?: Location; model?: Model };
};
type Context = {
  location: Location;
  event: { subscribe(options: { types: string[]; signal: AbortSignal }): AsyncIterable<Lifecycle> };
  session: {
    get(input: { sessionID: string }): Promise<Info>;
    hook(name: "prompt", callback: (event: { sessionID: string }) => void): Promise<unknown>;
  };
  mcp: {
    transform(
      callback: (editor: {
        get(name: string): { type: string } | undefined;
        update(
          name: string,
          callback: (server: { environment?: Record<string, string> }) => void,
        ): void;
      }) => void,
    ): Promise<unknown>;
  };
};

export default {
  id: "giga-link-presence",
  async setup(ctx: Context): Promise<() => void> {
    const dir = mkdtempSync(join(tmpdir(), "giga-link-presence-"));
    const controller = new AbortController();
    const signal = controller.signal;
    const active = new Set<string>();
    const models = new Map<string, string>();
    const here = (location: Location): boolean =>
      resolve(location.directory) === resolve(ctx.location.directory);
    function report(id: string, online: boolean): void {
      if (signal.aborted || !/^ses_[\w-]+$/.test(id) || active.has(id) === online) return;
      try {
        const file = join(dir, id);
        if (online) {
          writeFileSync(file, "", { mode: 0o600 });
          active.add(id);
        } else {
          rmSync(file, { force: true });
          active.delete(id);
        }
      } catch {
        console.error("giga-link: unable to publish chat presence");
      }
    }
    // Runs after presence, so a slow or failed lookup never delays registration.
    async function describe(id: string, model?: Model): Promise<void> {
      if (model) models.set(id, model.id);
      try {
        const info = await ctx.session.get({ sessionID: id });
        const used = models.get(id) ?? info.model?.id;
        if (signal.aborted || !active.has(id)) return;
        const data = {
          app: "OpenCode",
          title: info.title?.slice(0, 80),
          folder: basename(info.location.directory).slice(0, 80),
          model: used?.slice(0, 80),
        };
        writeFileSync(join(dir, id), JSON.stringify(data), { mode: 0o600 });
      } catch {
        console.error("giga-link: session details unavailable");
      }
    }
    await ctx.session.hook("prompt", ({ sessionID }) => {
      report(sessionID, true);
      void describe(sessionID);
    });
    async function follow(): Promise<void> {
      const types = [
        "session.created",
        "session.viewed",
        "session.moved",
        "session.archived",
        "session.deleted",
        "session.unarchived",
        "session.renamed",
        "session.model.selected",
        "session.step.started",
      ];
      for await (const event of ctx.event.subscribe({ types, signal })) {
        const { sessionID: id, model } = event.data;
        if (event.type === "session.step.started" && models.get(id) === model?.id) continue;
        if (event.type === "session.archived" || event.type === "session.deleted")
          report(id, false);
        else if (event.type === "session.moved")
          report(id, !!event.data.location && here(event.data.location));
        else {
          const location = event.data.location ?? event.location;
          if (location && here(location)) report(id, true);
        }
        if (active.has(id)) void describe(id, model);
        else models.delete(id);
      }
    }
    void follow().catch(() => {
      if (!signal.aborted) console.error("giga-link: session event stream unavailable");
    });
    await ctx.mcp.transform((editor) => {
      if (editor.get("giga-link")?.type === "local")
        editor.update("giga-link", (server) => {
          server.environment = {
            ...server.environment,
            GIGA_LINK_PRESENCE: dir,
            // Lets the background service wake this folder's chats after OpenCode closes it.
            GIGA_LINK_DIRECTORY: resolve(ctx.location.directory),
          };
        });
    });
    // Closing the instance is not archiving its chats. Remove the folder in one
    // step, so the MCP process never sees chats vanish one by one and forgets them.
    return () => {
      controller.abort();
      const closed = `${dir}-closed`;
      try {
        renameSync(dir, closed);
      } catch {}
      rmSync(closed, { recursive: true, force: true });
      rmSync(dir, { recursive: true, force: true });
    };
  },
};
