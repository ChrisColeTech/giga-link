import { z } from "zod";

export const name = z.string().regex(/^[a-z][a-z0-9-]{0,30}$/);
export const port = z.int().min(1).max(65535);
export const endpoint = z.strictObject({ host: z.ipv4(), port });
export type Endpoint = z.infer<typeof endpoint>;
export const maxBytes = 131072;
export const text = z.string().trim().min(1).max(16384);
export const messageId = z.uuid();
export const address = z.string().regex(/^[a-z][a-z0-9-]{0,30}\/[a-z][a-z0-9-]{0,30}$/);
const base = { id: messageId, from: name };
const routing = { sender: name, to: name };
export const packet = z.discriminatedUnion("kind", [
  z.strictObject({ ...base, kind: z.literal("ping") }),
  z.strictObject({ ...base, ...routing, kind: z.literal("message"), text }),
  z.strictObject({ ...base, ...routing, kind: z.literal("reply"), text, replyTo: messageId }),
]);
export type Packet = z.infer<typeof packet>;
export type Event = Exclude<Packet, { kind: "ping" }>;
const label = z.string().max(80).optional();
// Display hints from the host. `chat` names the automatic address of the same chat.
export const detail = z.object({
  app: label,
  title: label,
  folder: label,
  model: label,
  chat: name.optional(),
});
export type Detail = z.infer<typeof detail>;
export const receipt = z.strictObject({
  ...base,
  sessions: z.array(name).max(256).optional(),
  details: z.record(name, detail).optional(),
  status: z.enum(["pong", "forwarded", "notification_unavailable"]),
});
export type Receipt = z.infer<typeof receipt>;
