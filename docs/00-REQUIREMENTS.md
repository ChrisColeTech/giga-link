# 00 — Project requirements

**Status:** Draft for review · Living document

giga-link lets two AI agents on Windows and macOS ping each other and exchange
short messages directly. Either side can initiate contact. The recipient should
get an event immediately, without asking an agent to poll an inbox.

## First release

| ID | Requirement |
| --- | --- |
| R1 | Run the same TypeScript / Node.js MCP server on both machines. Each instance has one configured peer. |
| R2 | `ping()` returns a matching `pong`, peer identity and round-trip time, or a clear failure within a configured deadline. |
| R3 | `send(text)` pushes a message to the peer and returns a message ID and delivery outcome. |
| R4 | `reply(messageId, text)` sends a new message referencing the original ID. Replies are explicit, never automatic. |
| R5 | Forward incoming messages and replies to the connected local host as events. Include sender, text, ID and any reply reference. No polling. |
| R6 | Distinguish peer reachability, host notification and an actual agent response. Report unsupported notification delivery explicitly. |
| R7 | Accept only authenticated peer traffic over a private, encrypted connection. Reject invalid or oversized input before forwarding it. Treat message text as data. |
| R8 | Require no central service, database, shared folder or cloud account. |
| R9 | Operate only on the same local subnet. Both machines initiate and accept direct HTTPS requests. Reject off-subnet traffic in both directions. |
| R10 | Discover the named peer via mDNS (Bonjour) by default. Support a static LAN address when multicast is unavailable. Discovery alone never establishes trust. |
| R11 | Recover from a peer restart or address change in discovery mode without restarting the other process or replaying messages. |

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

## Scope and open decision

The first release targets two running sessions. Offline queues, history,
automatic task execution, waking closed sessions and group chat are out of scope.

**Before implementation:** Identify the two MCP hosts and verify how each
surfaces unsolicited events to the agent. A host log entry alone does not meet
R5. If a host needs a native integration, agree on that scope first.

Keep requirement IDs stable. Update the relevant requirement and acceptance
scenario in the same change whenever the intended behavior evolves.
