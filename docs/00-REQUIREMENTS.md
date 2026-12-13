# 00 — Project requirements

**Status:** Living document

giga-link lets agents and subagents in separate sessions exchange messages on
one computer or between paired LAN computers. The recipient should
get an event immediately, without asking an agent to poll an inbox.

## First release

| ID | Requirement |
| --- | --- |
| R1 | Run the same TypeScript / Node.js MCP server on each host. Local sessions require no pairing. LAN mode supports multiple automatic pairings without a roster. |
| R2 | `ping()` returns a matching `pong`, peer identity and round-trip time, or a clear failure within a configured deadline. |
| R3 | `send({to, text})` targets one machine/session address and returns a message ID and delivery outcome. |
| R4 | `reply(messageId, text)` sends a new message referencing the original ID. Replies are explicit, never automatic. |
| R5 | Forward incoming messages and replies to the connected local host as events. Include sender, text, ID and any reply reference. No polling. |
| R6 | Distinguish peer reachability, host notification and an actual agent response. Report unsupported notification delivery explicitly. |
| R7 | Authenticate all session traffic over a private, encrypted connection. Only discovery and machine-only pings may be unauthenticated. Reject invalid or oversized input before forwarding it. Treat message text as data. |
| R8 | Require no central service, database, shared folder or cloud account. |
| R9 | Restrict traffic to loopback and the configured local subnet. Reject off-subnet traffic in both directions. |
| R10 | Discover the named peer via mDNS (Bonjour) by default. Support a static LAN address when multicast is unavailable. Discovery alone never establishes trust. |
| R11 | Recover from a peer restart or address change in discovery mode without restarting the other process or replaying messages. |
| R12 | Register OpenCode sessions on creation or first prompt and Claude Code channels at initialization. Fall back to first messaging tool use for other clients. Never send host IDs over the LAN. |
| R13 | Offer a named, one-shot `wait` for subagents without independent host routing. Only explicit exclusive mode suppresses subsequent push notifications. |
| R14 | On first launch, create a machine identity automatically. Advertise on a private LAN before pairing. `hosts()` must find unpaired machines without credentials. |
| R15 | An unpaired host may answer a machine-only ping. Require pairing to list remote sessions, send or reply. Preserve same-machine operation offline. |
| R16 | Automatically pair on the first mutual TLS ping, including one initiated by `sessions({machine})` or `send`. Persist both identities. No manual secrets in default mode. |
| R17 | Pin each new machine independently. Reject changed certificates. An optional roster restricts both directions to its listed names. Never silently replace trust or downgrade to anonymous message delivery. |
| R18 | Any session may start a conversation with `send`, even when another process owns the LAN listener. Only `reply` requires a prior message. |
| R19 | `sessions` identifies each chat by app, title, folder name and model when the host exposes them. Share these only with paired peers that request them. Missing details never hide a session. |
| R20 | Let the user choose a fixed address at startup. Fall back to an automatic address if it is invalid or in use. Mark extra names with the address of the chat they belong to. |
| R21 | Support installation for all projects as well as this folder alone. |

## Discovery-first implementation plan

1. Generate and reuse one local TLS identity, including during simultaneous starts.
2. Select a private IPv4 interface and announce the machine name and port over
   mDNS. Support an explicit local-only mode and retain static pairing.
3. Keep unpaired discovery separate from authenticated session routing.
4. Verify discovery, restart stability, message rejection before pairing and
   normal communication after pairing.

## What counts as success?

1. From Windows, ping the Mac and see its identity and latency. Repeat in reverse.
2. Send “Can you check the build?” The Mac host gets an event without a manual
   check. Reply “Passed.” Windows gets an event linked to the original message.
3. Stop the Mac server. A Windows ping ends within the deadline. A timed-out
   send reports an unknown outcome, never a false success.
4. Try an invalid credential and an oversized message. Neither produces a host event.
5. Connect a host without the required event support. A ping may still succeed,
   but a message must report that notification is unavailable.
6. Disconnect the LAN from the internet. Start both hosts, discover each other
   and complete the exchange. Restart the Mac with a new LAN address and ping again.
7. Disable multicast and configure static LAN addresses. Confirm both directions
   still work. Reject off-subnet addresses in configuration and discovery results.
8. Advertise the expected peer name with an untrusted certificate. Confirm no
   credentials or messages are sent to the impersonator.

9. Register two independent processes and two sessions on one transport. Address
   one child, verify only its wait receives the message, and reject a reply
   attempted from a different session.
10. Start two fresh machines without credentials. Each should see the other in
    `hosts()`. An anonymous ping must not disclose session names. The first
    targeted send pairs automatically and delivers exactly once. Restart,
    verify the same peer can reply, then replace either certificate and
    confirm the request fails without altering stored trust.
11. Open a second Windows session. Its first tool call sends to a newly
    connected Mac channel that has not called any tools. Verify the same
    session receives another push after a normal `wait` completes.
12. Create an OpenCode session in the project, verify its automatic address
    appears without a tool call, then delete it and verify removal.
13. List sessions from another computer. Each shows its title and app. Rename a
    chat and verify the new title. An older peer still pairs, lists and sends.
14. Start Claude Code with `GIGA_LINK_NAME=main` and verify `claude-main`. Start
    a second one with the same name and verify it gets an automatic address.
15. Install for all projects, open an OpenCode chat in an unrelated folder and
    verify it is listed and receives a message.

## Scope

The first release targets active sessions. Offline queues, history,
automatic task execution, waking closed sessions and group chat are out of scope.

Host targets: OpenCode v2 session prompts and Claude Code Channels. Verify
real delivery separately from protocol tests. A host log entry alone does not
meet R5. An agent needs MCP tool access to participate.

Keep requirement IDs stable. Update the relevant requirement and acceptance
scenario in the same change whenever the intended behavior evolves.
