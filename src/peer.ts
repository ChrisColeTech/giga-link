import { randomUUID, timingSafeEqual, X509Certificate } from "node:crypto";
import { createServer, request, type Server } from "node:https";
import { TLSSocket } from "node:tls";
import { readJson, readReceipt } from "./body.ts";
import type { Beacon, Config } from "./config.ts";
import { type Endpoint, type Packet, packet, type Receipt } from "./protocol.ts";

type Receive = (data: Packet) => Promise<Receipt>;
// Older peers reject unknown receipt fields, so send details only when asked.
const wants = { "x-giga-link-details": "1" };
type Verify = (data: Packet, certificate: X509Certificate) => void;
export function listener(c: Beacon, receive?: Receive, verify?: Verify): Server;
export function listener(c: Config, receive: Receive): Server;
export function listener(c: Config | Beacon, receive?: Receive, verify?: Verify): Server {
  const token = c.peer ? Buffer.from(`Bearer ${c.secret}`) : undefined;
  const server = createServer(
    {
      key: c.key,
      cert: c.cert,
      handshakeTimeout: c.timeoutMs,
      requestCert: !!verify,
      rejectUnauthorized: false,
    },
    async (req, res) => {
      res.setHeader("connection", "close");
      const auth = Buffer.from(req.headers.authorization ?? "");
      const mutual = verify && req.headers["x-giga-link"] === "tofu-v1";
      if (
        !c.allowed(req.socket.remoteAddress ?? "") ||
        req.headers.origin !== undefined ||
        (token
          ? auth.length !== token.length || !timingSafeEqual(auth, token)
          : !mutual && req.url !== "/ping")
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
          (c.peer && data.from !== c.peer && c.host !== "127.0.0.1")
        )
          throw Error("invalid");
      } catch {
        res.writeHead(400).end();
        return;
      }
      if (mutual && verify) {
        const cert =
          req.socket instanceof TLSSocket ? req.socket.getPeerX509Certificate() : undefined;
        try {
          if (!cert) throw Error("certificate_required");
          verify(data, cert);
        } catch {
          res.writeHead(403).end();
          return;
        }
        res.setHeader("x-giga-link", "tofu-v1");
      }
      try {
        const result: Receipt =
          (token || mutual) && receive
            ? await receive(data)
            : { id: data.id, from: c.name, status: "pong" };
        if (!req.headers["x-giga-link-details"]) delete result.details;
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(result));
      } catch {
        res.writeHead(503).end();
      }
    },
  );
  server.setTimeout(c.timeoutMs);
  return server;
}

// Only a generated ping can be sent on a first-use connection.
export async function probe(
  c: Beacon,
  target: Endpoint,
  machine: string,
  signal: AbortSignal,
  remember?: (cert: X509Certificate) => void,
  id: string = randomUUID(),
): Promise<Receipt> {
  if (!c.allowed(target.host)) throw Error("outside_lan");
  let remote: X509Certificate | undefined;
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
        ...(remember ? { cert: c.cert, key: c.key } : {}),
        headers: {
          "content-type": "application/json",
          ...(remember ? { ...wants, "x-giga-link": "tofu-v1" } : {}),
        },
      },
      (res) => {
        if (remember && res.headers["x-giga-link"] === "tofu-v1" && res.socket instanceof TLSSocket)
          remote = res.socket.getPeerX509Certificate();
        if (res.statusCode !== 200) {
          res.destroy();
          reject(Error("ping_rejected"));
          return;
        }
        readReceipt(res).then(resolve, reject);
      },
    );
    req.on("error", reject);
    req.end(JSON.stringify({ kind: "ping", id, from: c.name }));
  });
  if (reply.from !== machine || reply.status !== "pong" || reply.id !== id)
    throw Error("invalid_receipt");
  if (remember) {
    if (!remote) throw Error("peer_upgrade_required");
    remember(remote);
    return reply;
  }
  return { id, from: machine, status: "pong" };
}

export function sender(
  c: Config | Beacon,
  trustedCert?: string,
): (target: Endpoint, data: Packet, deadline?: AbortSignal) => Promise<Receipt> {
  const ca = c.peer !== undefined ? c.ca : trustedCert;
  if (!ca) throw Error("certificate_required");
  const pin = new X509Certificate(ca).fingerprint256;
  const auth =
    c.peer !== undefined ? { authorization: `Bearer ${c.secret}` } : { "x-giga-link": "tofu-v1" };
  return async (target, data, deadline) => {
    if (!c.allowed(target.host)) throw Error("outside_lan");
    const signal = deadline ?? AbortSignal.timeout(c.timeoutMs);
    try {
      return await new Promise<Receipt>((resolve, reject) => {
        const req = request(
          {
            host: target.host,
            port: target.port,
            localAddress: c.host,
            method: "POST",
            path: `/${data.kind}`,
            agent: false,
            signal,
            ca,
            ...(c.peer === undefined ? { cert: c.cert, key: c.key } : {}),
            servername: "giga-link.local",
            rejectUnauthorized: true,
            checkServerIdentity: (_, cert) =>
              cert.fingerprint256 === pin ? undefined : Error("pin_mismatch"),
            headers: { ...auth, ...wants, "content-type": "application/json" },
          },
          (res) => {
            if (
              res.statusCode !== 200 ||
              (c.peer === undefined && res.headers["x-giga-link"] !== "tofu-v1")
            ) {
              res.destroy();
              reject(Error(res.statusCode === 403 ? "authentication_failed" : "peer_rejected"));
              return;
            }
            readReceipt(res).then(resolve, reject);
          },
        );
        req.on("error", reject);
        req.end(JSON.stringify(data));
      });
    } catch (error) {
      if (
        c.peer === undefined &&
        error instanceof Error &&
        (error.message === "pin_mismatch" ||
          ("code" in error && /CERT|SELF_SIGNED|ISSUER/.test(String(error.code))))
      )
        throw Error("peer_identity_changed");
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
