import { randomUUID } from "node:crypto";
import type { Local } from "./local.ts";
import { address, type Detail, type Event, type Packet, type Receipt } from "./protocol.ts";

export type Request = (data: Packet) => Promise<Receipt>;

export function link(
  machine: string,
  local: Local,
  peer?: string,
  remote?: Request,
  discover?: (target: string, data: Packet) => Promise<Receipt>,
) {
  async function exchange(destination: string, data: Packet): Promise<Receipt> {
    if (destination === "local" && peer !== "local") destination = machine;
    const route =
      destination === machine
        ? local.route
        : destination === peer
          ? remote
          : !peer && discover
            ? (packet: Packet) => discover(destination, packet)
            : undefined;
    if (!route) throw Error("unknown_machine");
    const result = await route(data);
    if (
      result.id !== data.id ||
      result.from !== destination ||
      (data.kind === "ping") !== (result.status === "pong")
    )
      throw Error("invalid_receipt");
    return result;
  }
  async function ping(target = peer ?? machine) {
    const start = performance.now();
    const result = await exchange(target, { id: randomUUID(), kind: "ping", from: machine });
    const { details, ...receipt } = result;
    return {
      ...receipt,
      ...(details ? { details } : {}),
      sessions: result.sessions?.map((id) => `${result.from}/${id}`),
      verified: true,
      latencyMs: Math.round(performance.now() - start),
    };
  }
  async function sessions(target?: string): Promise<({ address: string } & Detail)[]> {
    const { details, sessions: found = [] } = await ping(target);
    return found.map((id) => ({ address: id, ...details?.[id.slice(id.indexOf("/") + 1)] }));
  }
  // `recall` finds reply references kept outside this process, e.g. by the service.
  type Options = { takeover?: boolean; recall?: (id: string) => string | undefined };
  function connect(alias: string, notify: (data: Event) => Promise<boolean>, o: Options = {}) {
    const replies = new Map<string, string>();
    local.add(
      alias,
      async (data) => {
        if (replies.size >= 256) replies.delete(replies.keys().next().value ?? "");
        if (replies.has(data.id)) return false;
        replies.set(data.id, `${data.from}/${data.sender}`);
        const forwarded = await notify(data);
        if (!forwarded) replies.delete(data.id);
        return forwarded;
      },
      o.takeover,
    );
    async function send(target: string, text: string, replyTo?: string): Promise<Receipt> {
      const [dest, to] = address.parse(target).split("/");
      if (!dest || !to) throw Error("invalid_address");
      const base = { id: randomUUID(), from: machine, sender: alias, to, text };
      return exchange(
        dest,
        replyTo ? { ...base, kind: "reply", replyTo } : { ...base, kind: "message" },
      );
    }
    function reply(id: string, text: string): Promise<Receipt> {
      const dest = replies.get(id) ?? o.recall?.(id);
      if (!dest) throw Error("unknown_message");
      return send(dest, text, id);
    }
    return {
      send,
      reply,
      self: `${machine}/${alias}`,
      close: () => local.remove(alias),
      describe: (data: Detail) => local.describe(alias, data),
      hasMessage: (id: string) => replies.has(id) || !!o.recall?.(id),
    };
  }
  return { connect, ping, sessions, list: () => local.list().map((id) => `${machine}/${id}`) };
}
