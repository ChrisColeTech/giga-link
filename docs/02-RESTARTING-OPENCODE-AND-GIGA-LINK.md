# 02 — Restarting OpenCode and Giga-link

Verified on the Mac Studio with OpenCode 2.5.1, 23 December 2026.

**After editing `src/mcp.ts`, reconnect Giga-link in the OpenCode workspace
that uses it.** This starts a new MCP process and loads the updated instructions.
You do not need to close the chat or restart all of OpenCode.

| What changed or stopped working? | What to restart |
| --- | --- |
| Giga-link rules, tools or code for an open chat | [The workspace's Giga-link MCP connection](#1-reconnect-giga-link-in-opencode) |
| Idle chats no longer wake up, or the background delivery code changed | [The Mac's Giga-link background service](#3-restart-the-giga-link-background-service-on-macos) |
| OpenCode itself is stuck across projects | [The shared OpenCode service](#4-restart-the-shared-opencode-service) |

## 1. Reconnect Giga-link in OpenCode

Run these commands in Terminal. First check which directories OpenCode has open:

```sh
opencode service status
opencode api get /api/info
opencode api get /api/debug/location
```

Use the directory of the **receiving chat**, not necessarily the directory
containing the Giga-link source. On this Mac, `/Users/chris/Projects` and
`/Users/chris` can both be active. An unscoped API call defaulted to
`/Users/chris` even when run from the Projects folder.

For the Projects workspace, run the following in the **same shell**:

```sh
project='/Users/chris/Projects'
encoded=$(node -p 'encodeURIComponent(process.argv[1])' "$project")
scope="location%5Bdirectory%5D=$encoded"
server='/api/experimental/mcp/giga-link'
opencode api get "/api/mcp?$scope"
```

Check that `location.directory` matches `project` and that `data` lists
`giga-link`. Then run these in order:

```sh
opencode api post "$server/disconnect?$scope"
opencode api post "$server/connect?$scope"
opencode api get "/api/mcp?$scope"
```

The two POSTs normally return **204 No Content**: no output is expected.
The last command should show `giga-link` with `status.status` equal to
`connected`. If interrupted after disconnecting, run the connect and GET
commands again. Repeat for other open workspaces that need the update.

The parameter is `location[directory]` with the brackets URL-encoded.
`?directory=…` alone did **not** select the right workspace. The endpoints
are experimental; if they change, check `opencode api get /openapi.json`
or use `/mcps` in the target chat to disconnect and reconnect Giga-link.
For changes to OpenCode configuration or the plugin, use `/reload` in that
workspace as well.

## 2. Verify the updated rules

1. Check that the configured command runs the checkout you edited. On this
   Mac, `~/.config/opencode/opencode.json` points to
   `/Users/chris/Projects/giga-link/src/main.ts`. Check for a project override.
2. Compare the `instructions` in [src/mcp.ts](../src/mcp.ts) with the rules
   the reconnected agent reports. **Connected** confirms transport only.
   Instructions arrive during MCP initialization, not inside each message.
3. In the receiving chat, ask: “Use Giga-link to list sessions with my
   existing alias. Confirm your address and tell me when to request permission,
   where task acknowledgments go, and whether routine updates need replies.”
   For Astra the call is `sessions({as: "astra"})`. Use the chat's own alias.
4. Expected at this revision: ask once per chat session unless already
   authorized; reconnecting does not reset that decision. Acknowledge a new
   task once using `reply` to its sender and begin in the same turn. Do not
   echo the acknowledgment in the owner's chat or acknowledge routine updates.

For a source change, run the repository checks with Node.js 24.11 or newer:

```sh
cd /Users/chris/Projects/giga-link
node --version
npm run check
```

If the shell still uses Node 22, the verified Mac Studio command is
`env PATH="$HOME/.nvm/versions/node/v24.24.0/bin:$PATH" npm run check`.

## 3. Restart the Giga-link background service on macOS

This LaunchAgent runs `src/service.ts` for **idle chats**. It is separate
from the MCP process for an open workspace. To restart an existing installation
without rewriting its saved environment:

```sh
job="gui/$(id -u)/com.giga-link.service"
launchctl kickstart -k "$job"
launchctl print "$job" | grep -E 'state =|pid =|last exit code ='
```

Look for `state = running`. For startup problems, check
`tail -n 40 ~/.giga-link/service.log`. If the job is missing or its Node path,
OpenCode path or `GIGA_LINK_*` settings changed, install it again from a shell
with the intended settings. Installation also restarts it:

```sh
cd /Users/chris/Projects/giga-link
node --version
command -v opencode
npm run service:install
```

Use Node.js 24.11 or newer. Run `npm ci` first for a fresh checkout or changed
dependencies. See [background service setup](../README.md#keep-idle-opencode-chats-reachable).
After an upgrade that affects both processes, also repeat sections 1 and 2.

## 4. Restart the shared OpenCode service

This affects **all workspaces** on the service. Use a separate Terminal
window so the restart cannot interrupt the command that verifies it.

```sh
opencode service restart
opencode service status
opencode api get /api/info
```

Confirm the API responds, reopen the target workspace if needed and check
Giga-link as in sections 1 and 2. OpenCode's log is
`~/.local/share/opencode/log/opencode.log`. There is no need to delete
session data, Giga-link identities or pairings.

References: [OpenCode MCP instructions](https://opencode.ai/docs/mcp-servers#server-instructions)
· [API routes](https://opencode.ai/docs/build/api#tag-mcp)
· [OpenCode service troubleshooting](https://opencode.ai/docs/troubleshooting#check-the-background-service)
· [Giga-link LaunchAgent](../src/launchd.ts)
