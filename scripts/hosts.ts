import { hosts } from "../src/hosts.ts";

try {
  const visible = await hosts();
  if (visible.length) console.table(visible);
  else console.log("No giga-link hosts advertised on this LAN.");
} catch (error) {
  console.error(error instanceof Error ? error.message : "Discovery failed");
  process.exitCode = 1;
}
