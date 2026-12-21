import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { home } from "./config.ts";

export const label = "com.giga-link.service";
// Per-chat settings stay with each MCP process; everything else must match them.
const perChat = new Set(["GIGA_LINK_PRESENCE", "GIGA_LINK_DIRECTORY", "GIGA_LINK_NAME"]);
const agents = (): string =>
  process.env.GIGA_LINK_LAUNCH_AGENTS ?? join(homedir(), "Library", "LaunchAgents");
const plistPath = (): string => join(agents(), `${label}.plist`);

const xml = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const string = (text: string): string => `<string>${xml(text)}</string>`;

export function plist(node: string, script: string, env: { [key: string]: string }): string {
  const vars = Object.entries(env)
    .map(([key, value]) => `    <key>${xml(key)}</key>${string(value)}`)
    .join("\n");
  const log = join(home, "service.log");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>${string(label)}
  <key>ProgramArguments</key>
  <array>${string(node)}${string(script)}${string("run")}</array>
  <key>WorkingDirectory</key>${string(dirname(dirname(script)))}
  <key>EnvironmentVariables</key>
  <dict>
${vars}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key>${string("Background")}
  <key>StandardOutPath</key>${string(log)}
  <key>StandardErrorPath</key>${string(log)}
</dict>
</plist>
`;
}

// OpenCode often lives next to a different Node.js version than giga-link.
export function findOpencode(): string | undefined {
  if (process.env.GIGA_LINK_OPENCODE) return resolve(process.env.GIGA_LINK_OPENCODE);
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    const file = join(dir, "opencode");
    if (dir && existsSync(file)) return file;
  }
  const nvm = join(homedir(), ".nvm", "versions", "node");
  const versions = existsSync(nvm) ? readdirSync(nvm).sort().reverse() : [];
  return versions.map((v) => join(nvm, v, "bin", "opencode")).find((file) => existsSync(file));
}

export function environment(opencode: string | undefined): { [key: string]: string } {
  const env: { [key: string]: string } = {};
  for (const [key, value] of Object.entries(process.env))
    if (key.startsWith("GIGA_LINK_") && !perChat.has(key) && value !== undefined) env[key] = value;
  delete env.GIGA_LINK_LAUNCH_AGENTS;
  if (opencode) env.GIGA_LINK_OPENCODE = opencode;
  const path = [opencode && dirname(opencode), dirname(process.execPath)];
  path.push("/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin");
  env.PATH = [...new Set(path.filter(Boolean))].join(":");
  return env;
}

function launchctl(args: string[]): boolean {
  try {
    execFileSync("launchctl", args, { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
const domain = (): string => `gui/${process.getuid?.() ?? 0}`;

export async function install(): Promise<void> {
  if (process.platform !== "darwin") throw Error("the background service needs macOS launchd");
  const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
  if (major < 24 || (major === 24 && minor < 11))
    throw Error(`Node ${process.versions.node} is too old; run this with Node 24.11 or later`);
  const opencode = findOpencode();
  if (!opencode) console.error("opencode not found; set GIGA_LINK_OPENCODE and install again");
  const script = fileURLToPath(new URL("service.ts", import.meta.url));
  mkdirSync(agents(), { recursive: true });
  mkdirSync(home, { recursive: true, mode: 0o700 });
  // May contain GIGA_LINK_SECRET, so keep it private.
  writeFileSync(plistPath(), plist(process.execPath, script, environment(opencode)), {
    mode: 0o600,
  });
  chmodSync(plistPath(), 0o600);
  launchctl(["bootout", `${domain()}/${label}`]);
  for (let attempt = 0; attempt < 10; attempt++) {
    if (launchctl(["bootstrap", domain(), plistPath()])) {
      console.log(`Installed ${label}: ${process.execPath} ${script}`);
      console.log(`OpenCode: ${opencode ?? "not found"}. Log: ${join(home, "service.log")}`);
      return;
    }
    await delay(500);
  }
  throw Error(`launchctl bootstrap failed; see ${plistPath()}`);
}

export function uninstall(): void {
  if (process.platform !== "darwin") throw Error("the background service needs macOS launchd");
  launchctl(["bootout", `${domain()}/${label}`]);
  rmSync(plistPath(), { force: true });
  console.log(`Removed ${label}`);
}
