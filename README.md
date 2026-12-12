# giga-link

Connect agents and subagents across chats on one computer or a pair of LAN
computers. Addresses identify sessions, not operating systems.

## Find another computer

1. Run `npm ci` and open the project with the MCP server enabled on both
   computers. On first launch, giga-link creates a TLS identity under
   `~/.giga-link` and advertises the lowercase hostname on the first private
   IPv4 interface. No pairing or config file is needed for discovery.
2. Run `npm run hosts` on either computer. The results can include this machine.
   Keep the MCP server running; the scan itself does not start an advertiser.
3. Ask the receiving agent to call `ping({as: "developer"})` to register.
4. On the other computer, call `sessions({machine: "other-host"})` using the
   advertised name. Send to a returned address, for example
   `send({to: "other-host/developer", text: "Ready?"})`.

**Automatic pairing:** On a trusted private LAN, the first mutual TLS ping
connects the two machines. `ping`, `sessions` and `send` do this automatically.
No secret or certificate copying is needed. The first peer to connect can
become the trusted peer; `hosts()` alone never establishes trust. Both machines
remember the certificate in `~/.giga-link/trusted-peer.json`. A different
machine or a changed certificate is blocked. See [trust and reset](docs/01-ARCHITECTURE-AND-STYLE-GUIDE.md#peer-configuration).

Upgrade both sides together and reconnect all giga-link MCP processes. If you
see `peer_upgrade_required`, an older listener is still answering.

Set `GIGA_LINK_INTERFACE` to select a specific network adapter. For loopback
only, set `GIGA_LINK_LOCAL_ONLY=1` before launching the server. A network that
blocks multicast may require static pairing.

## Try it on one computer

Use Node.js 24.11+ and run `npm ci` in the repository. No LAN configuration
is needed. Open two chats in this project under the same OS user.

- **OpenCode v2:** `opencode mcp list` should show `giga-link` connected.
  The project config starts it automatically. The `opencode` executable
  must be available to Node for incoming prompts. Set `GIGA_LINK_OPENCODE`
  to its absolute executable path if needed.
- **Claude Code:** run `claude --dangerously-load-development-channels server:giga-link`
  interactively and approve the project server and development channel.
  This [preview flag](https://code.claude.com/docs/en/channels-reference)
  enables custom channel events for this session. Check the Channels banner.
- **Other MCP clients:** launch `node /absolute/path/to/giga-link/src/main.ts`
  over stdio. Use `wait` for direct delivery if the host lacks push support.

In the first chat say **“Use giga-link to ping as reviewer.”** In the second,
say **“Ping as builder, then send ‘Ready?’ to local/reviewer.”** Ask the
reviewer to reply using the received ID. Repeat the same `as` value for each
tool call, or omit it throughout to use an automatically assigned address.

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
the parent's host session, have it call `wait` with a unique alias **before**
sending. Once an alias uses `wait`, it accepts messages only during an active
wait, so they cannot fall through to the parent. No messages are stored.

`pong` confirms a running server. `forwarded` confirms a handoff, not a read
receipt. Claude Code can silently drop events if Channels is disabled. Only
an explicit reply confirms a response. A listed address can outlive a chat
if the host keeps its MCP process open.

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
