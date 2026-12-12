# 01 — Architecture and style guide

**Status:** Proposed architecture · Mandatory engineering rules

## One process per machine

```text
Windows host                                      macOS host
     | MCP over stdio                                  | MCP over stdio
     |                                                 |
  giga-link  <---- authenticated HTTP on private ---->  giga-link
                      encrypted network
```

Each host starts its local Node.js process. Each process exposes MCP tools and
listens for its configured peer. Close the listener when the host disconnects.
Use the same implementation in both directions.

## Boundaries

| Module | Owns | Must stay independent of |
| --- | --- | --- |
| `main` | Startup, wiring and shutdown | Message handling rules |
| `config` | Reading and validating settings once at startup | Network I/O |
| `mcp` | Tool registration, tool results and host event delivery | HTTP details |
| `link` | Ping, send, reply and delivery outcomes | MCP SDK, HTTP and environment variables |
| `peer` | HTTP requests, listener, authentication and deadlines | MCP SDK |
| `protocol` | Shared message schemas, limits and error codes | I/O and runtime state |

These are responsibilities, not a requirement to create empty directories.
Pass transport and notification functions into `link` at startup. Adapters
depend on the shared contract; they must not import each other. No cycles.

## Message flow

1. The MCP adapter validates tool arguments. `link` assigns a unique request ID.
2. The peer adapter posts a `ping`, `message` or `reply` to the configured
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

Verify the host event path on both platforms before selecting an MCP extension
or host-specific adapter. Do not use diagnostic logs as message delivery.

## Runtime rules

- Use a supported Node.js LTS release, strict TypeScript and the official MCP SDK.
  Prefer Node built-ins for HTTP, timing and IDs.
- Bind only to the configured private interface. Require an encrypted private
  network for cross-machine HTTP. Authenticate requests with a shared secret
  supplied at runtime. Fail startup on missing or invalid settings.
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
