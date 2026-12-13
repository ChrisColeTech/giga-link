import { X509Certificate } from "node:crypto";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { Beacon } from "./config.ts";
import { probe, sender } from "./peer.ts";
import { type Endpoint, name, type Packet, type Receipt } from "./protocol.ts";

const record = z.strictObject({ machine: name, cert: z.string() });

// Keep the original single-peer pin. An explicit roster opts into per-machine pins.
export function trust(c: Beacon, dir: string) {
  const legacy = join(dir, "trusted-peer.json");
  const roster = join(dir, "peers.json");
  const own = new X509Certificate(c.cert).fingerprint256;
  function pin(machine: string): string {
    name.parse(machine);
    if (machine === c.name || machine === "local") throw Error("reserved_machine");
    const multi = existsSync(roster);
    if (multi) {
      const peers = z.array(name).parse(JSON.parse(readFileSync(roster, "utf8")));
      if (!peers.includes(machine)) throw Error("peer_not_allowed");
    }
    if (existsSync(legacy)) {
      const trusted = record.parse(JSON.parse(readFileSync(legacy, "utf8")));
      if (trusted.machine === machine) return legacy;
      if (!multi) throw Error("different_peer_trusted");
    }
    const file = join(dir, `trusted-peer-${machine}.json`);
    if (multi) return file;
    if (existsSync(dir) && readdirSync(dir).some((entry) => entry.startsWith("trusted-peer-")))
      throw Error("peer_roster_required");
    return legacy;
  }
  function known(machine: string): string | undefined {
    const file = pin(machine);
    if (!existsSync(file)) return;
    const trusted = record.parse(JSON.parse(readFileSync(file, "utf8")));
    if (trusted.machine !== machine) throw Error("different_peer_trusted");
    return trusted.cert;
  }
  function remember(machine: string, cert: X509Certificate, first: boolean): void {
    const now = Date.now();
    if (
      cert.fingerprint256 === own ||
      now < Date.parse(cert.validFrom) ||
      now > Date.parse(cert.validTo)
    )
      throw Error("invalid_identity");
    if (!known(machine)) {
      if (!first) throw Error("ping_required");
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const tmp = mkdtempSync(join(dir, "pin-"));
      const path = join(tmp, "peer");
      try {
        writeFileSync(path, JSON.stringify({ machine, cert: cert.toString() }), { mode: 0o600 });
        linkSync(path, pin(machine));
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    }
    const saved = known(machine);
    if (!saved || new X509Certificate(saved).fingerprint256 !== cert.fingerprint256)
      throw Error("peer_identity_changed");
  }
  function verify(data: Packet, cert: X509Certificate): void {
    remember(data.from, cert, data.kind === "ping");
  }
  async function exchange(
    machine: string,
    target: Endpoint,
    data: Packet,
    signal: AbortSignal,
  ): Promise<Receipt> {
    let cert = known(machine);
    if (!cert) {
      const pong = await probe(
        c,
        target,
        machine,
        signal,
        (remote) => remember(machine, remote, true),
        data.kind === "ping" ? data.id : undefined,
      );
      if (data.kind === "ping") return pong;
      cert = known(machine);
    }
    return sender(c, cert)(target, data, signal);
  }
  return { verify, exchange };
}
