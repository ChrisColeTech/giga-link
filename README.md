# giga-link

Connect agents and subagents across chats on one computer or multiple LAN
computers. Addresses identify sessions, not operating systems.

## Install for every project

Opening this repository enables giga-link only in this folder. To use it
everywhere, run `npm ci` here, then add it to each app you use. Each app keeps
its own list of servers. Replace `/absolute/path/to` with your checkout.

**Claude Code**

```sh
claude mcp add -s user giga-link -- node /absolute/path/to/giga-link/src/main.ts --claude-channel
```

This is enough to list chats, send, and receive through `wait`. For messages to
arrive by themselves, also start Claude Code with the channel flag, as in
[Start Claude Code with messages on](#start-claude-code-with-messages-on).

**OpenCode v2** — merge into `~/.config/opencode/opencode.jsonc`, then `/reload`:

```json
{
  "plugins": ["/absolute/path/to/giga-link/src/opencode"],
  "mcp": {
    "giga-link": {
      "type": "local",
      "command": ["node", "/absolute/path/to/giga-link/src/main.ts"],
      "enabled": true
    }
  }
}
```

The plugin lists chats automatically and supplies their titles and models. No
special start command is needed for incoming messages.

On a Mac, also install the [background service](#keep-idle-opencode-chats-reachable)
so OpenCode chats keep receiving messages after OpenCode puts them to sleep.

## Keep idle OpenCode chats reachable

For restart commands and checks, see [Restarting OpenCode and Giga-link](docs/02-RESTARTING-OPENCODE-AND-GIGA-LINK.md).

OpenCode closes a project's instance, and with it the giga-link process, after
about two hours without activity. Without the service, that chat's addresses
then disappear and messages to them return `notification_unavailable`. The
background service is a small per-user process that macOS keeps running. When
a chat's own giga-link process is gone, the service answers for its addresses,
both `oc-…` and names chosen with `as`, and posts each message into the chat.
OpenCode wakes the chat for it. The woken chat's giga-link process takes its
names back by itself, and `reply` works for messages the service delivered.
No new network port is opened. Claude Code chats are not affected.

Install it once on each Mac, with the Node.js 24.11+ that runs giga-link:

```sh
cd /absolute/path/to/giga-link
npm ci
npm run service:install   # or: ~/.nvm/versions/node/v24.x/bin/node src/service.ts install
```

Then `/reload` OpenCode in every open project. A chat is remembered once the
new version has seen it: send it a prompt, or for a fixed name call any tool
with `as` once. Run the install from a shell with the same `GIGA_LINK_*`
settings as your MCP configuration, such as `GIGA_LINK_LOCAL_ONLY`,
`GIGA_LINK_INTERFACE` or `GIGA_LINK_SECRET`; it copies them into the service.
It also records absolute paths to `node` and `opencode`. If `opencode` is not
on your `PATH`, set `GIGA_LINK_OPENCODE` to its path before installing.

- Check: `launchctl print gui/$(id -u)/com.giga-link.service | head`. Problems
  are logged to `~/.giga-link/service.log`.
- Remove: `npm run service:uninstall`.
- Forgetting: archiving, deleting or moving a chat to another folder removes
  its addresses. An unnamed chat leaves after `GIGA_LINK_IDLE_HOURS` (24 by
  default) without use, as while it is open. Named chats stay reachable.
- Records are in `~/.giga-link/opencode/<machine>/`: the OpenCode session ID,
  project folder, display details and the senders of the last 256 messages the
  service delivered. No message text is stored.
- A closed chat can take longer to wake than the sender waits. The sender then
  sees `delivery_unknown`, but the message still arrives. Do not resend it.

## Start Claude Code with messages on

Claude Code delivers pushed messages only when started with
`--dangerously-load-development-channels server:giga-link`. It asks you to
accept development channels on every start. A shortcut saves typing the flag:

```sh
# ~/.zshrc or ~/.bashrc
claude-link() {
  if [ -n "$1" ] && [ "${1#-}" = "$1" ]; then
    local name="$1"; shift
    set -- --name "$name" "$@"
    local -x GIGA_LINK_NAME="$name"
  fi
  claude --dangerously-load-development-channels server:giga-link "$@"
}
```

`claude-link main` starts a chat listed as `claude-main`. Other Claude Code
options still work, e.g. `claude-link main --continue`. On Windows, put an
equivalent `claude-link.cmd` in a folder on your `PATH`.

## Delegating work

Ask the owner once at the start of the chat session for permission to accept
delegated work, unless they have already given it. Respect the decision for the
whole session, including follow-ups and MCP reconnects. Do not ask per task.

To acknowledge a new task, call Giga-link's `reply` tool once with the incoming
message's `id` as `messageId`. This sends the acknowledgment to the assigning
agent. Use `reply` for questions from other agents too. Never post or repeat
these acknowledgments or replies in the owner's chat.

With session permission, start work immediately in the same turn, even when a
reply assigns a new task.
Do not acknowledge routine updates, repeated messages or other acknowledgments.

## Find another computer

1. Install giga-link on both computers and open a chat that uses it. On first launch, giga-link creates a TLS identity under
   `~/.giga-link` and advertises the lowercase hostname on the first private
   IPv4 interface. No pairing or config file is needed for discovery.
   The name is saved in `~/.giga-link/name` the first time and kept from then
   on, because macOS reports the hostname with or without `.local` depending on
   the network, and a changed name loses the machine's chats and pairings. Edit
   that file, or set `GIGA_LINK_MACHINE`, to choose the name.
2. Run `npm run hosts` on either computer. The results can include this machine.
   Keep the MCP server running; the scan itself does not start an advertiser.
3. Call `sessions({machine: "other-host"})` using the advertised machine
   name. OpenCode and Claude Code sessions appear automatically with the
   included project integrations. Send to a returned address, for example
   `send({to: "other-host/claude-1234567890", text: "Ready?"})`.
   Either side can send first. The recipient does not have to ping or introduce itself.

**Automatic pairing:** On a trusted private LAN, the first mutual TLS ping
connects the two machines. `ping`, `sessions` and `send` do this automatically.
Each new machine name pairs independently, with no roster or secret to copy.
`hosts()` alone never establishes trust. A changed certificate for a known
name is rejected. Existing pairings survive upgrades.

To restrict automatic pairing, optionally list all allowed remote names in
`~/.giga-link/peers.json`, e.g. `["studio", "desktop"]`. Use `[]` to block all
remote sessions. Deleting the file restores automatic pairing for new names.
See [trust and reset](docs/01-ARCHITECTURE-AND-STYLE-GUIDE.md#default-trust-on-first-use).

**Upgrading:** run `git pull` and `npm ci`, then `npm run service:install` if
you use the background service (it restarts it), `/reload` OpenCode and restart
Claude Code chats. Running chats keep the old version until then. Versions
before chat details still connect, but list addresses only. If you see
`peer_upgrade_required`, a much older listener is still answering.

Automatic scans query at 0, 200 and 450 ms. The listener announces on startup
and answers queries immediately, repeating once after 250 ms of quiet. There
is no periodic beacon by default. If a 750 ms targeted scan misses a paired
machine, giga-link tries its Bonjour IPv4 name for up to 750 ms. It requires
one same-subnet address and the existing TLS pin. Messages are never retried.

**Older scanners:** If their only query is lost, they may hear nothing in
750 ms. To cover that window, create an empty `~/.giga-link/legacy-beacon`
file on the advertising computer. This adds two multicast packets per second
(every 500 ms), even when idle. Delete it once scanners are upgraded.
Remove `GIGA_LINK_FAST_BEACON` from launch settings; updated servers ignore it.
Every automatic listener checks the shared file when it takes the port,
including on takeover. After changing it, reload all OpenCode instances and
restart all Claude Code chats using giga-link to apply it immediately. Restart
the background service too, with `npm run service:install`.

Set `GIGA_LINK_INTERFACE` to select a specific network adapter. For loopback
only, set `GIGA_LINK_LOCAL_ONLY=1` before launching the server. A network that
blocks multicast may require static pairing.

## Try it on one computer

Use Node.js 24.11+ and run `npm ci` in the repository. No LAN configuration
is needed. The repository already configures both apps for this folder. Open
two chats in it under the same OS user.

- **OpenCode v2:** `opencode mcp list` should show `giga-link` connected.
  The plugin registers new chats and subagents on creation or first
  prompt, and removes routes on archive, deletion or moving to another folder.
  Use `/reload` after upgrading. The `opencode` executable
  must be available to Node for incoming prompts. Set `GIGA_LINK_OPENCODE`
  to its absolute executable path if needed.
- **Claude Code:** run `claude --dangerously-load-development-channels server:giga-link`
  interactively and approve the project server and development channel.
  This [preview flag](https://code.claude.com/docs/en/channels-reference)
  enables custom channel events for this session. Check the Channels banner.
  Each channel registers as soon as the MCP connection initializes.
- **Other MCP clients:** launch `node /absolute/path/to/giga-link/src/main.ts`
  over stdio. Use `wait` for direct delivery if the host lacks push support.

Open two chats in this project. In either one say **“Use giga-link to list
sessions and send ‘Ready?’ to the other chat.”** No registration step is
needed. `as` creates an optional extra address. Without `as`, replies select
the address that received the message in this chat.

## Tools

Run `npm run hosts` in this checkout or ask your agent to call `hosts()`.
It listens for three seconds on private IPv4 interfaces. Results are unverified
advertisements, not proof of pairing. Local-only and static peers do not
advertise. Use `ping` to check a paired machine and list registered sessions.

| Tool | Purpose |
| --- | --- |
| `hosts()` | List LAN advertisements by name, IPv4 address and port. |
| `sessions({machine: "other-host"})` | List chats on another computer with their app, title, folder and model, automatically pairing on first use. |
| `ping({as: "builder"})` | Join, show your address, list local sessions and ping the paired machine if configured. |
| `send({as: "builder", to: "local/reviewer", text: "Ready?"})` | Send to exactly one address. |
| `reply({as: "reviewer", messageId, text: "Yes"})` | Return to the original sender without copying its address. |
| `wait({as: "worker"})` | Receive the next event directly through this call, for up to 45 seconds. |

OpenCode provides its own session ID on tool calls. giga-link keeps that ID
local. Claude Code channels target the connected chat. If a subagent shares
the parent's host session, have it call `wait({as: "worker", exclusive: true})`
before sending. Exclusive waits prevent fallback to the parent. Ordinary waits
resume host notifications after the call ends. No messages are stored.

`pong` confirms a running server. `forwarded` confirms a handoff, not a read
receipt. Claude Code can silently drop events if Channels is disabled. Only
an explicit reply confirms a response. A listed address can outlive a chat
if the host keeps its MCP process open. `notification_unavailable` means the
remote machine could not hand the message to that session. Refresh the session
list and check that the receiving host has its channel or plugin enabled.

## Tell chats apart

`sessions` describes each chat when its host provides the details:

```json
[
  { "address": "studio/oc-111a4b3d8e", "app": "OpenCode", "title": "Review the parser", "folder": "app", "model": "qwen4-35b" },
  { "address": "studio/claude-main", "app": "Claude Code", "title": "Fix the build", "folder": "app" },
  { "address": "studio/builder", "app": "Claude Code", "title": "Fix the build", "folder": "app", "chat": "claude-main" }
]
```

- Ask for a chat by title or model: *“Use giga-link to message the qwen4 chat on studio.”*
- `chat` marks an extra name, created with `as`, and gives that chat's main address.
- Titles follow renames. Claude Code does not provide the model. Its title and
  folder come from an undocumented local file, so a future release may omit them.
- Paired computers that ask can see these details. `folder` is the last part of
  the path, never the full path.
- An address without details usually belongs to a process started before the
  upgrade, or to a client that does not provide them.

Automatic addresses are `oc-…` for OpenCode, `claude-…` for Claude Code channels
and `agent-…` for other clients. OpenCode addresses stay the same for a chat.
The others change on every start. For a fixed Claude Code address, set
`GIGA_LINK_NAME=main` before starting it to get `claude-main`. Use lowercase
letters, digits and hyphens, up to 24 characters. If the name is invalid or in
use, an automatic address is chosen instead. Other clients get `agent-main`.

An OpenCode chat that has not been used for 24 hours leaves the list, and
messages to its `oc-…` address are refused until it is used again. Without the
background service, every address of a chat also goes when OpenCode closes its
instance. A chat that
chose a name with `as` stays listed however long it is idle, so give agents that
must stay reachable a name. Set `GIGA_LINK_IDLE_HOURS` in the giga-link server's
environment to change the limit; `0` keeps every open chat listed.

## How it works

Local routing uses authenticated loopback HTTPS. `local` is shorthand for
this machine. Remote routing uses direct HTTPS on port `8765` and mDNS
discovery. Manual configuration is optional for fixed LAN addresses.

Run `npm run check` for strict types, lint, formatting, line limits and tests.
Tests use loopback peers and simulated host metadata; verify live host delivery
and discovery on your actual LAN before relying on them.

## Design documents

- [00 — Requirements](docs/00-REQUIREMENTS.md): scope, acceptance scenarios and open decisions.
- [01 — Architecture and style guide](docs/01-ARCHITECTURE-AND-STYLE-GUIDE.md): module boundaries, message flow and mandatory checks.

Keep every source file at **200 lines or fewer**. Give each module one
responsibility and define shared behavior once.
