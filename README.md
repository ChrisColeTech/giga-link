# giga-link

Connect agents and subagents across chats on one computer or multiple LAN
computers. Addresses identify sessions, not operating systems.

## Find another computer

1. Run `npm ci` and open the project with the MCP server enabled on both
   computers. On first launch, giga-link creates a TLS identity under
   `~/.giga-link` and advertises the lowercase hostname on the first private
   IPv4 interface. No pairing or config file is needed for discovery.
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

Upgrade both sides together and reconnect all giga-link MCP processes. If you
see `peer_upgrade_required`, an older listener is still answering.

Set `GIGA_LINK_INTERFACE` to select a specific network adapter. For loopback
only, set `GIGA_LINK_LOCAL_ONLY=1` before launching the server. A network that
blocks multicast may require static pairing.

## Try it on one computer

Use Node.js 24.11+ and run `npm ci` in the repository. No LAN configuration
is needed. Open two chats in this project under the same OS user.

- **OpenCode v2:** `opencode mcp list` should show `giga-link` connected.
  The project plugin registers new chats and subagents on creation or first
  prompt, and removes routes on archive, deletion or moving out of the project.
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
| `sessions({machine: "other-host"})` | Find registered addresses on another computer, automatically pairing on first use. |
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

`sessions` returns each address with the app, chat title, folder name and model
when the host provides them. Claude Code does not provide the model. An entry
with `chat` is an extra name (`as`) for that chat. Paired computers can see
these details. An older peer still connects, but returns addresses only.

Set `GIGA_LINK_NAME=main` before starting Claude Code for the fixed address
`claude-main`. If the name is in use, an automatic address is chosen instead.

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
