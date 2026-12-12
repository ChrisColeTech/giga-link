import { createPrivateKey, X509Certificate } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { generate } from "selfsigned";

export async function certificate(): Promise<{ cert: string; key: string }> {
  const { cert, private: key } = await generate(
    [{ name: "commonName", value: "giga-link.local" }],
    {
      algorithm: "sha256",
      keySize: 2048,
      notAfterDate: new Date(Date.now() + 365 * 86400000),
      extensions: [
        { name: "basicConstraints", cA: false },
        { name: "subjectAltName", altNames: [{ type: 2, value: "giga-link.local" }] },
      ],
    },
  );
  return { cert, key };
}

export async function identity(dir: string): Promise<{ cert: string; key: string }> {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const keyPath = join(dir, "key.pem");
  const certPath = join(dir, "cert.pem");
  if (!existsSync(keyPath) && !existsSync(certPath)) {
    const pair = await certificate();
    try {
      // Exclusive key creation elects the writer when several MCP clients start together.
      writeFileSync(keyPath, pair.key, { flag: "wx", mode: 0o600 });
      writeFileSync(certPath, pair.cert, { flag: "wx", mode: 0o600 });
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    }
  }
  for (let i = 0; i < 40; i++) {
    if (existsSync(keyPath) && existsSync(certPath)) {
      const key = readFileSync(keyPath, "utf8");
      const cert = readFileSync(certPath, "utf8");
      if (cert.includes("END CERTIFICATE")) {
        if (!new X509Certificate(cert).checkPrivateKey(createPrivateKey(key)))
          throw Error("identity_mismatch");
        return { key, cert };
      }
    }
    await delay(25);
  }
  throw Error("incomplete_identity");
}
