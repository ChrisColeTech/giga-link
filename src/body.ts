import type { IncomingMessage } from "node:http";
import { maxBytes, type Receipt, receipt } from "./protocol.ts";

export async function readJson(stream: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBytes) throw Error("oversized");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

export async function readReceipt(res: IncomingMessage): Promise<Receipt> {
  try {
    return receipt.parse(await readJson(res));
  } finally {
    res.destroy();
  }
}
