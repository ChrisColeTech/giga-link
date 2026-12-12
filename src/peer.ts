import { randomUUID, timingSafeEqual, X509Certificate } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { createServer, request, type Server } from "node:https";
import type { Beacon, Config } from "./config.ts";
import { type Endpoint, maxBytes, type Packet, packet, type Receipt, receipt } from "./protocol.ts";

async function readJson(stream: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBytes) throw Error("oversized");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

export function listener(c: Beacon): Server;
export function listener(c: Config, receive: (data: Packet) => Promise<Receipt>): Server;
export function listener(c: Config | Beacon, receive?: (data: Packet) => Promise<Receipt>): Server {
  const token = c.peer ? Buffer.from(`Bearer ${c.secret}`) : undefined;
  const server = createServer(
    { key: c.key, cert: c.cert, handshakeTimeout: c.timeoutMs },
    async (req, res) => {
      res.setHeader("connection", "close");
      const auth = Buffer.from(req.headers.authorization ?? "");
      if (
        !c.allowed(req.socket.remoteAddress ?? "") ||
        req.headers.origin !== undefined ||
        (token
          ? auth.length !== token.length || !timingSafeEqual(auth, token)
          : req.url !== "/ping")
      ) {
        res.writeHead(403).end();
        return;
      }
      let data: Packet;
      try {
        data = packet.parse(await readJson(req));
        if (
          req.method !== "POST" ||
          req.url !== `/${data.kind}` ||
          (c.peer && data.from !== c.peer && !(c.host === "127.0.0.1" && data.from === c.name))
        )
          throw Error("invalid");
      } catch {
        res.writeHead(400).end();
        return;
      }
      try {
        const result =
          token && receive ? await receive(data) : { id: data.id, from: c.name, status: "pong" };
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(result));
      } catch {
        res.writeHead(503).end();
      }
    },
  );
  server.setTimeout(c.timeoutMs);
  return server;
}

// Discovery never carries a credential, session name or caller-supplied payload.
export async function probe(
  c: Beacon,
  target: Endpoint,
  machine: string,
  signal: AbortSignal,
): Promise<Receipt> {
  if (!c.allowed(target.host)) throw Error("outside_lan");
  const id = randomUUID();
  const reply = await new Promise<Receipt>((resolve, reject) => {
    const req = request(
      {
        host: target.host,
        port: target.port,
        localAddress: c.host,
        path: "/ping",
        method: "POST",
        signal,
        agent: false,
        rejectUnauthorized: false,
        headers: { "content-type": "application/json" },
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.destroy();
          reject(Error("ping_rejected"));
          return;
        }
        readJson(res)
          .then((body) => receipt.parse(body))
          .then(resolve, reject)
          .finally(() => res.destroy());
      },
    );
    req.on("error", reject);
    req.end(JSON.stringify({ kind: "ping", id, from: c.name }));
  });
  if (reply.from !== machine || reply.status !== "pong" || reply.id !== id)
    throw Error("invalid_receipt");
  return { id, from: machine, status: "pong" };
}

export function sender(c: Config): (target: Endpoint, data: Packet) => Promise<Receipt> {
  const pin = new X509Certificate(c.ca).fingerprint256;
  return async (target, data) => {
    if (!c.allowed(target.host)) throw Error("outside_lan");
    const signal = AbortSignal.timeout(c.timeoutMs);
    try {
      return await new Promise<Receipt>((resolve, reject) => {
        const req = request(
          {
            ...target,
            localAddress: c.host,
            method: "POST",
            path: `/${data.kind}`,
            agent: false,
            signal,
            ca: c.ca,
            servername: "giga-link.local",
            rejectUnauthorized: true,
            checkServerIdentity: (_, cert) =>
              cert.fingerprint256 === pin ? undefined : Error("pin_mismatch"),
            headers: { authorization: `Bearer ${c.secret}`, "content-type": "application/json" },
          },
          (res) => {
            if (res.statusCode !== 200) {
              res.destroy();
              reject(Error(res.statusCode === 403 ? "authentication_failed" : "peer_rejected"));
              return;
            }
            readJson(res)
              .then((body) => receipt.parse(body))
              .then(resolve, reject)
              .finally(() => res.destroy());
          },
        );
        req.on("error", reject);
        req.end(JSON.stringify(data));
      });
    } catch (error) {
      if (signal.aborted) throw Error(data.kind === "ping" ? "ping_timeout" : "delivery_unknown");
      if (
        error instanceof Error &&
        ["authentication_failed", "peer_rejected"].includes(error.message)
      )
        throw error;
      throw Error(data.kind === "ping" ? "peer_unreachable_or_untrusted" : "delivery_unknown");
    }
  };
}
