import assert from "node:assert/strict";
import { test } from "node:test";
import { environment, label, plist } from "../src/launchd.ts";

test("the LaunchAgent keeps the service alive with absolute paths and the shared settings", (t) => {
  const saved = { ...process.env };
  t.after(() => {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  });
  process.env.GIGA_LINK_IDLE_HOURS = "12";
  process.env.GIGA_LINK_PRESENCE = "/tmp/one-chat";
  process.env.GIGA_LINK_NAME = "main";
  const env = environment("/Users/me/.nvm/versions/node/v22.20.0/bin/opencode");
  assert.equal(env.GIGA_LINK_IDLE_HOURS, "12");
  assert.equal(env.GIGA_LINK_OPENCODE, "/Users/me/.nvm/versions/node/v22.20.0/bin/opencode");
  assert.equal(env.GIGA_LINK_PRESENCE, undefined, "per-chat settings stay with each chat");
  assert.equal(env.GIGA_LINK_NAME, undefined);
  assert.ok(env.PATH?.startsWith("/Users/me/.nvm/versions/node/v22.20.0/bin:"));
  const xml = plist(
    "/Users/me/.nvm/versions/node/v24.11.0/bin/node",
    "/Users/me/a&b/src/service.ts",
    env,
  );
  assert.match(xml, new RegExp(`<key>Label</key><string>${label}</string>`));
  assert.match(xml, /<key>KeepAlive<\/key><true\/>/);
  assert.match(xml, /<key>RunAtLoad<\/key><true\/>/);
  assert.match(
    xml,
    /<array><string>\/Users\/me\/.nvm\/versions\/node\/v24.11.0\/bin\/node<\/string><string>\/Users\/me\/a&amp;b\/src\/service.ts<\/string><string>run<\/string><\/array>/,
  );
  assert.match(xml, /<key>WorkingDirectory<\/key><string>\/Users\/me\/a&amp;b<\/string>/);
  assert.match(xml, /<key>GIGA_LINK_IDLE_HOURS<\/key><string>12<\/string>/);
});
