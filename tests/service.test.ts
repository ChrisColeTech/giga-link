import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { scene } from "./scene.ts";

const result = z.object({ result: z.object({ id: z.uuid(), text: z.string() }).loose() });

// The bug: OpenCode closes an idle instance and its MCP process (stdin closes).
// Nothing then answered for the chat, so nothing could wake it.
async function closedChat(t: TestContext) {
  const world = await scene(t);
  const service = await world.startService();
  world.chat("ses_astra", "Astra");
  const first = await world.opencode();
  await first.call("ping", { as: "astra" }, "ses_astra");
  const closing = Date.now();
  await first.close();
  // Closing stdin alone ends it, without the client's fallback signal after 2 s.
  assert.ok(Date.now() - closing < 1500, "the MCP process exits when stdin closes");
  const boss = await world.start("test");
  const send = (to: string, text: string) => boss.call("send", { as: "boss", to, text });
  return { ...world, service, boss, send };
}

test("an OpenCode chat's fixed and automatic names still wake it after its MCP process exits", {
  timeout: 20000,
}, async (t) => {
  const world = await closedChat(t);
  assert.match(await world.send("local/astra", "wake up"), /forwarded/);
  const oc = world.automatic("ses_astra");
  assert.match(await world.send(`local/${oc}`, "and you"), /forwarded/);
  const posted = world.prompts();
  assert.deepEqual(
    posted.map(({ event }) => [event.to, event.text, event.sender]),
    [
      ["astra", "wake up", "boss"],
      [oc, "and you", "boss"],
    ],
  );
  for (const entry of posted) {
    assert.equal(entry.parent, world.service);
    assert.equal(entry.cwd, realpathSync(world.project));
    assert.deepEqual(entry.args.slice(0, 4), [
      "api",
      "post",
      "/api/session/ses_astra/prompt",
      "--data",
    ]);
  }
  // Still listed while closed, with the details the chat last had.
  const listed = await world.boss.call("sessions", { as: "boss" });
  assert.match(listed, /"address":"local\/astra","app":"OpenCode","title":"Astra"/);
});

test("the chat's next MCP process takes its names back without losing or repeating a message", {
  timeout: 30000,
}, async (t) => {
  const world = await closedChat(t);
  assert.match(await world.send("local/astra", "while closed"), /forwarded/);
  const [woken] = world.prompts();
  assert.ok(woken);
  // OpenCode wakes the chat: a new instance starts a new MCP process while messages keep coming.
  let stop = false;
  const texts: string[] = [];
  const stream = (async () => {
    for (let i = 0; !stop || i < 5; i++) {
      const batch = [`m${i}a`, `m${i}b`, `m${i}c`];
      texts.push(...batch);
      for (const sent of await Promise.all(batch.map((text) => world.send("local/astra", text))))
        assert.match(sent, /forwarded/);
    }
  })();
  const second = await world.opencode();
  await second.call("ping", {}, "ses_astra");
  stop = true;
  await stream;
  assert.match(await world.send("local/astra", "after"), /forwarded/);
  const posted = world.prompts();
  assert.deepEqual(
    posted.map(({ event }) => event.text).sort(),
    ["while closed", ...texts, "after"].sort(),
    "every message reaches the chat exactly once",
  );
  assert.equal(posted.at(-1)?.parent, second.pid, "the chat's own process delivers again");
  // The new process answers a message the service delivered, without `as`.
  const reply = world.boss.call("wait", { as: "boss" });
  await world.boss.call("ping", { as: "boss" });
  assert.match(
    await second.call("reply", { messageId: woken.event.id, text: "on it" }, "ses_astra"),
    /"self":"local\/astra".*forwarded/,
  );
  const answer = result.parse(JSON.parse(await reply)).result;
  assert.equal(answer.text, "on it");
  assert.equal(answer.sender, "astra");
  // OpenCode closes it again: the service answers at once, with no gap.
  await second.close();
  assert.match(await world.send("local/astra", "closed again"), /forwarded/);
  assert.equal(world.prompts().at(-1)?.parent, world.service);
});

test("archived chats and idle unnamed addresses are not woken; named ones are", {
  timeout: 20000,
}, async (t) => {
  const world = await scene(t, { GIGA_LINK_IDLE_HOURS: "1" });
  await world.startService();
  world.chat("ses_gone", "Gone");
  world.chat("ses_kept", "Kept");
  const mcp = await world.opencode();
  await mcp.call("ping", { as: "gone" }, "ses_gone");
  await mcp.call("ping", { as: "kept" }, "ses_kept");
  // The plugin removes the marker when the chat is archived or deleted.
  rmSync(join(world.presence, "ses_gone"));
  // Last used three hours ago.
  const then = new Date(Date.now() - 3 * 3600000);
  utimesSync(join(world.presence, "ses_kept"), then, then);
  world.chat("ses_other", "Other");
  await delay(500);
  await mcp.close();
  // Unused for three hours by the time OpenCode closed it.
  const other = join(
    world.dir,
    ".giga-link",
    "opencode",
    "local",
    `${world.automatic("ses_other")}.route`,
  );
  if (existsSync(other))
    writeFileSync(
      other,
      JSON.stringify({ ...JSON.parse(readFileSync(other, "utf8")), used: then.getTime() }),
    );
  const boss = await world.start("test");
  const send = (to: string) => boss.call("send", { as: "boss", to, text: "hello" });
  assert.match(await send("local/kept"), /forwarded/);
  assert.match(await send("local/gone"), /notification_unavailable/);
  assert.match(await send(`local/${world.automatic("ses_gone")}`), /notification_unavailable/);
  // A chat that chose a name keeps its automatic address too, as while it is open.
  assert.match(await send(`local/${world.automatic("ses_kept")}`), /forwarded/);
  assert.match(await send(`local/${world.automatic("ses_other")}`), /notification_unavailable/);
});
