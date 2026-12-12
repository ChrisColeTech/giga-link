import { X509Certificate } from "node:crypto";
import { networkInterfaces } from "node:os";
import { identity } from "../src/certificate.ts";
import { home } from "../src/config.ts";

const { cert } = await identity(home);
console.log("Identity directory:", home);
console.log("SHA-256:", new X509Certificate(cert).fingerprint256);
console.log("Interfaces:", Object.keys(networkInterfaces()));
