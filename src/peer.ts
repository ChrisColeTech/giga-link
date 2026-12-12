import { timingSafeEqual, X509Certificate } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { createServer, request, type Server } from "node:https";
import type { Config } from "./config.ts";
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

export function listener(c: Config, receive: (data: Packet) => Promise<Receipt>): Server {
  const token = Buffer.from(`Bearer ${c.secret}`);
  const server = createServer(
    { key: c.key, cert: c.cert, handshakeTimeout: c.timeoutMs },
    async (req, res) => {
      res.setHeader("connection", "close");
      const auth = Buffer.from(req.headers.authorization ?? "");
      if (
        !c.allowed(req.socket.remoteAddress ?? "") ||
        req.headers.origin !== undefined ||
        auth.length !== token.length ||
        !timingSafeEqual(auth, token)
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
          (data.from !== c.peer && !(c.host === "127.0.0.1" && data.from === c.name))
        )
          throw Error("invalid");
      } catch {
        res.writeHead(400).end();
        return;
      }
      try {
        const result = await receive(data);
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(result));
      } catch {
        res.writeHead(503).end();
      }
    },
  );
  server.setTimeout(c.timeoutMs);
  return server;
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
