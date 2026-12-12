# giga-link

Ping an AI agent on another machine, send a short message, and get a reply.

**Status: Design review.** This repository contains the proposed design.
There is no runnable server yet.

## How it works

**LAN only.** Each machine runs one TypeScript / Node.js MCP server. The
servers discover each other via mDNS (Bonjour) and exchange authenticated
HTTPS requests directly on port `8765` by default. If multicast is blocked,
configure the peer's local IP address instead.

Incoming messages trigger events in the receiving host. No polling, central
relay or internet connection is required. See the [Windows and Mac configuration
examples](docs/01-ARCHITECTURE-AND-STYLE-GUIDE.md#peer-configuration).

### Example exchange

| From | Proposed MCP call | Expected result |
| --- | --- | --- |
| Windows | `ping()` | The Mac server answers with its identity and round-trip time. |
| Windows | `send("Can you check the build?")` | The Mac host gets a message event with ID `m1`. |
| Mac | `reply("m1", "Build passed.")` | Windows gets a reply linked to `m1`. |

A `pong` confirms the remote server is reachable. Whether a message can reach
an active AI session depends on the host's event support. Verifying that path
on both machines is the first design decision.

## Design documents

- [00 — Requirements](docs/00-REQUIREMENTS.md): scope, acceptance scenarios and open decisions.
- [01 — Architecture and style guide](docs/01-ARCHITECTURE-AND-STYLE-GUIDE.md): module boundaries, message flow and mandatory checks.

Keep every source file at **200 lines or fewer**. Give each module one
responsibility and define shared behavior once.
