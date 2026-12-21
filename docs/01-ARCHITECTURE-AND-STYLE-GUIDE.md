# 01 — Architecture and style guide

**Status:** Initial implementation · Mandatory engineering rules

## Session routing

```text
Host sessions                                     Host sessions
     | MCP over stdio                                  | MCP over stdio
     |                                                 |
  giga-link  <---- HTTPS / TCP 8765, same LAN ---->  giga-link
             <---- mDNS discovery / UDP 5353 ----->
```

Each MCP connection starts a Node.js process. Multiple sessions can share that
connection. The address is `machine/alias`. Use the advertised hostname for LAN
addresses and `local` as shorthand for the current machine.

- The OpenCode v2 plugin, loaded globally or by this project, reports session creation, moves, views,
  archival and deletion. The prompt hook also registers resumed sessions.
  The plugin hands its MCP process a private temporary directory of
  markers named by local session ID, holding only the title, folder name and model. Watch it for changes and reconcile at
  startup. No prompt text or message bodies pass through this directory.
- OpenCode includes `ai.opencode/sessionID` in tool metadata. Map it locally
  to the alias and post through the OpenCode CLI to that session's prompt API.
  The CLI runs without a shell. A peer cannot specify a host session ID.
- Register Claude Code channels at MCP initialization. Claude Code receives `notifications/claude/channel` over its own stdio
  connection when explicitly enabled. It does not acknowledge processing.
- A shared host ID cannot identify a distinct child. Give each child its own
  alias and use `wait` with `exclusive: true` to deliver directly to the
  requesting tool call without fallback to the parent. Ordinary waits restore
  push delivery when finished. Aliases are routing labels, not
  isolation between untrusted callers sharing the same host identity.
- Each process binds an ephemeral loopback HTTPS port. Private per-user files
  in `~/.giga-link/run/<machine>/` hold live routing credentials, never message
  bodies. Protect this directory like a key. Remove registrations on session
  removal or process disconnect. Keep the last 256 reply references per alias
  in memory. Resolve omitted reply aliases within the calling chat only.
- With LAN mode enabled, the process holding the LAN port forwards inbound
  requests through the same local routing path. Remaining processes attempt
  to take over the port every two seconds. No separate daemon is required.
- OpenCode closes an idle instance and its MCP process. The optional
  per-user background service (`src/service.ts`, kept alive by launchd) then
  answers for the chat. Each MCP process records its OpenCode addresses in
  `~/.giga-link/opencode/<machine>/` with the session ID and project folder.
  When none of them is live, the service holds a `standby` registration and
  posts messages with the same CLI call, in that folder. On exit an MCP
  process hands its recorded names straight to a running service. The chat's
  next MCP process replaces a standby registration atomically; the service
  forwards anything that still reaches it, so each message arrives once. The
  service saves reply references, so the woken chat can still `reply`. It
  shares the routing directory, listener rules and LAN handoff with MCP processes.

The OpenCode plugin refreshes details on prompts, renames and model changes.
`claude` reads `sessions/<parent pid>.json` in the Claude Code configuration
directory every two seconds. That format is undocumented, so any failure means
no details. Display details live in an `.about` file beside each registration. Receipts are
strict in older versions, so include details only when a request carries the
`x-giga-link-details` header, and cap their total size. Treat titles as data.

## Peer configuration

Discovery precedes pairing. With no config, reuse or generate the local TLS
identity, select a private IPv4 interface and advertise a normalized hostname
on the LAN. With no suitable interface, or `GIGA_LINK_LOCAL_ONLY=1`, use
loopback only. An advertisement is not proof of identity.

### Default: trust on first use

- `hosts()` only discovers addresses. An anonymous ping returns no sessions.
- A targeted `ping`, `sessions` or first `send` negotiates mutual TLS using
  each machine's certificate. Only a ping can establish a new pin. The server
  pins the first valid client certificate and name before returning sessions.
  The caller checks the matching pong, name, protocol and server certificate
  before saving the pin. Send message bodies only over pinned connections.
- The first contact is trusted, not independently verified. Use a trusted LAN.
  Atomically save each first contact in `~/.giga-link/trusted-peer-<name>.json`.
  Keep the legacy `trusted-peer.json` authoritative for its original name.
  Reject a changed certificate across restarts and IP changes. Never downgrade
  to anonymous messaging on errors.
- In automatic mode `~/.giga-link/peers.json` optionally lists all permitted
  remote names as a JSON array. Check membership on incoming and outgoing
  exchanges, including for the existing partner. Removing a name blocks
  access without erasing trust. Deleting the file restores unrestricted
  first contact for new names. Static pairing is separate.
- To intentionally change peers or renew a certificate, stop the servers,
  confirm the new identity with the other operator, move the old trust record
  aside on both computers, restart and reconnect. Keep your own `key.pem`
  private. `npm run identity` displays the local fingerprint.

### Optional explicit configuration

An existing `config.json` selects the manual mode instead of automatic trust.
Use this mode for static IPs or to pin a peer before first contact:

1. Run `npm ci` and `npm run identity` in each checkout. The latter reuses or
   creates a private key and one-year certificate in `~/.giga-link` and prints the
   certificate fingerprint and available interface names.
2. Copy each **public** `cert.pem` to the other computer as `~/.giga-link/peer.pem`
   over a trusted channel. Compare the received fingerprint with the original
   using `node -p "new (require('node:crypto').X509Certificate)(require('node:fs').readFileSync('peer.pem')).fingerprint256"`
   from the receiving identity directory. Keep `key.pem` private.
3. Generate one secret with `node -p "require('node:crypto').randomBytes(32).toString('hex')"`
   and provide the same value to both MCP processes via `GIGA_LINK_SECRET`.
4. Write `~/.giga-link/config.json` on each computer using the examples below.
   Substitute your actual interface names. Machine names are arbitrary, not OS
   identifiers. Reconnect all MCP processes after changing startup settings so
   an unpaired listener does not keep the LAN port.
5. Ping from both chats, then send to one of the returned addresses. A ping
   lists registered aliases, not proof that an agent will respond.

**Windows**

```json
{ "name": "windows", "interface": "Ethernet", "port": 8765, "peer": "mac" }
```

**macOS**

```json
{ "name": "mac", "interface": "en0", "port": 8765, "peer": "windows" }
```

For a LAN that blocks multicast, add `"peerAddress": "192.168.1.20:8765"` on
Windows and `"peerAddress": "192.168.1.10:8765"` on the Mac, substituting the
actual addresses. Static mode disables advertising and browsing. Configure it
on both machines and update the addresses manually if they change.

### Pairing and LAN limits

- In manual mode, before first contact, exchange each machine's TLS certificate fingerprint
  over a trusted channel. Store the expected peer fingerprint locally. Verify
  it before sending any request, including a ping. Never trust a fingerprint
  supplied by discovery. Keep each TLS private key on its own machine.
- In manual mode, set the same random `GIGA_LINK_SECRET` environment variable on both machines.
  Require it as a bearer token on every paired HTTPS request. Keep it out of config
  files, URLs, logs and advertisements.
- Bind to the selected interface's private IPv4 address. Check incoming source
  and outgoing destination addresses against its directly connected subnet.
  Reject off-subnet traffic, redirects and wildcard binds. Never fall back to
  plaintext, a relay or internet discovery.
- Limit firewall access to the local subnet: TCP on the listener port and,
  in discovery mode, UDP `5353` for mDNS. No router port forwarding.

## Connection lifecycle

1. Validate settings and credentials, then start the HTTPS listener.
2. In discovery mode, advertise `windows._giga-link._tcp.local.` or
   `mac._giga-link._tcp.local.` with the listener port. Browse for the configured
   peer on the selected interface only. In static mode, use `peerAddress`.
3. Treat advertisements only as address hints. Verify the pinned certificate
   on every exchange. A successful ping requires a matching authenticated `pong`.
4. Keep listening if the peer is absent. When a discovery record expires or
   changes, discard the stale address and verify the next candidate. A failed
   request must never cause a message to be resent.
5. On host disconnect, withdraw the advertisement, stop browsing and close the
   listener. No persistent peer connection or WebSocket is required.

## Boundaries

| Module | Owns | Must stay independent of |
| --- | --- | --- |
| `main` | Startup, wiring and shutdown | Message handling rules |
| `config` | Reading and validating settings once at startup | Network I/O |
| `mcp` | Tool registration, session mapping and tool results | HTTP details |
| `registration` | Automatic addresses, chat aliases and removal | LAN transport |
| `opencode` | OpenCode session lifecycle events | Message delivery |
| `claude` | Reading the title and folder of a Claude Code chat | LAN transport |
| `host` | Event delivery to one host session or wait call | LAN discovery |
| `local` | Per-user registrations and loopback delivery | Host APIs |
| `records` | Registration files, ownership and atomic handoff | HTTP, host APIs |
| `routes` | Recorded OpenCode chats, idle rule and saved reply references | HTTP, MCP SDK |
| `start` | Settings shared by MCP processes and the service | Message handling rules |
| `service` | Answering for closed OpenCode chats | MCP SDK |
| `launchd` | Installing the service as a macOS LaunchAgent | Message handling rules |
| `lan` | LAN port ownership and peer address hints | Host APIs |
| `link` | Ping, send, reply and delivery outcomes | MCP SDK, HTTP and environment variables |
| `discovery` | LAN advertisements, browsing and address expiry | Authentication, MCP SDK |
| `peer` | HTTPS requests, listener, authentication and deadlines | MCP SDK, mDNS |
| `trust` | First-use pairing, durable pins and identity checks | MCP SDK, mDNS |
| `protocol` | Shared message schemas, limits and error codes | I/O and runtime state |

Pass transport and notification functions into `link` at startup. Keep the
shared contract independent of the adapters. No cycles.

## Message flow

| MCP tool | Peer endpoint | Success |
| --- | --- | --- |
| `ping()` | `POST /ping` | `pong` with request ID and peer name |
| `sessions({machine})` | `POST /ping` | Registered session addresses, with details when requested |
| `send({to, text})` | `POST /message` | `forwarded` with message ID |
| `reply(messageId, text)` | `POST /reply` | `forwarded` with a new ID linked to the original |

1. The MCP adapter validates tool arguments. `link` assigns a unique request ID.
2. The peer adapter posts a `ping`, `message` or `reply` to the verified
   address. A reply includes the original message ID. Never accept a destination
   URL from a tool argument or incoming message.
3. The receiver authenticates the request, enforces a byte limit while reading
   and validates the envelope. Reject unknown kinds and malformed fields.
4. A ping returns a matching ID and peer identity immediately. For a message or
   reply, forward the event through the host adapter before acknowledging it.
5. The sender checks the response ID. Measure ping latency locally with a
   monotonic clock. Apply one deadline to the whole exchange. No automatic retries.

`pong` means the peer process answered. `forwarded` means the local host
adapter emitted the event, not that the model read it. Only an explicit reply
is a response from the other agent. Return `notification_unavailable` if the
host lacks a supported event path. A timeout after sending leaves delivery unknown.

Verify actual host event delivery separately from transport tests. Do not use
diagnostic logs as message delivery.

## Runtime rules

- Use a supported Node.js LTS release, strict TypeScript and the official MCP SDK.
  Prefer Node built-ins for HTTPS, timing and IDs. Keep the mDNS dependency
  isolated in `discovery`.
- Reserve stdout for MCP. Send diagnostics to stderr. Never log credentials or
  message bodies. Never interpret peer text as code, commands or tool calls.

## Engineering rules

- **200 physical lines maximum per source file.** Count imports, comments and
  blank lines, including a final unterminated line. Applies to application code,
  scripts and tests. No exceptions for entry points. Split by responsibility;
  never compress statements or remove useful comments to fit.
- **Single responsibility (SRP).** Each module has one reason to change. Keep
  parsing, transport, orchestration and presentation separate. Keep functions
  focused on one operation.
- **Don't repeat yourself (DRY).** Define each schema, limit and error code once.
  Derive types from schemas. Share the delivery path for messages and replies.
  Extract common behavior only when it represents the same rule.
- **Keep it simple.** Prefer plain functions and explicit dependencies. No
  speculative abstractions, global mutable state, catch-all utility modules or
  dependencies without a concrete need.
- Use `kebab-case` filenames, `camelCase` values and `PascalCase` types. Use
  named exports, explicit public return types and `unknown` for untrusted input.
  No `any`, unchecked boundary casts or suppressed type errors.
- Validate at boundaries. Map expected failures to stable, actionable errors.
  Never swallow exceptions or return success after a failed operation.

## Merge checks

The first implementation change must add automated line-count, formatting,
lint and strict type checks. Run them and the tests locally and in CI. A failed
check blocks merge. Review module boundaries and duplication on every change.

Test the public behavior with two local peers: ping correlation, bidirectional
delivery, reply references, unavailable notifications, timeouts, invalid input
and authentication failures. Verify actual host events on Windows and macOS
before claiming end-to-end support.
