import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fromHostname, machineName } from "../src/config.ts";

function dir(t: { after: (f: () => void) => void }) {
  const d = mkdtempSync(join(tmpdir(), "giga-name-"));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  return d;
}

test("hostnames become names as before", () => {
  assert.equal(fromHostname("MacBook-Pro-M5"), "macbook-pro-m5");
  assert.equal(fromHostname("Mac-Studio-M2-Ultra.local"), "mac-studio-m2-ultra-local");
  assert.equal(fromHostname("4ever.local"), "node-4ever-local");
});

test("the first name is kept when macOS adds or drops .local", (t) => {
  const d = dir(t);
  assert.equal(machineName(d, "MacBook-Pro-M5", undefined), "macbook-pro-m5");
  assert.equal(readFileSync(join(d, "name"), "utf8"), "macbook-pro-m5\n");
  assert.equal(machineName(d, "MacBook-Pro-M5.local", undefined), "macbook-pro-m5");
});

test("a saved name wins over the hostname, and GIGA_LINK_MACHINE over both", (t) => {
  const d = dir(t);
  writeFileSync(join(d, "name"), "mac-studio-m2-ultra-local\n");
  assert.equal(machineName(d, "Mac-Studio-M2-Ultra", undefined), "mac-studio-m2-ultra-local");
  assert.equal(machineName(d, "Mac-Studio-M2-Ultra", "studio"), "studio");
  assert.throws(() => machineName(d, "x", "Bad Name"));
});

test("an unreadable saved name is replaced from the hostname", (t) => {
  const d = dir(t);
  writeFileSync(join(d, "name"), "Not A Name\n");
  assert.equal(machineName(d, "MacBook-Pro-M2", undefined), "macbook-pro-m2");
  assert.equal(readFileSync(join(d, "name"), "utf8"), "macbook-pro-m2\n");
});
