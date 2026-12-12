import { X509Certificate } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { certificate } from "../src/certificate.ts";
import { home } from "../src/config.ts";

mkdirSync(home, { recursive: true, mode: 0o700 });
const { cert, key } = await certificate();
for (const [file, data] of [
  ["key.pem", key],
  ["cert.pem", cert],
] as const) {
  writeFileSync(join(home, file), data, { flag: "wx", mode: 0o600 });
}
console.log("Identity directory:", home);
console.log("SHA-256:", new X509Certificate(cert).fingerprint256);
console.log("Interfaces:", Object.keys(networkInterfaces()));
