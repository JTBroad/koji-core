---
name: tailscale-instances
description: Run several Koji agents on one machine over Tailscale. Use when adding a second agent to `tailscale serve`, picking its ports, fixing logins that bounce or a terminal that won't open on the second agent, or checking what is served.
---

# Tailscale for several agents

One machine, one tailnet name (`<machine>.<tailnet>.ts.net`). Each agent gets its own **app port** and its own
**Tailscale HTTPS port**. Tailscale only allows **443, 8443 and 10000**, so three agents per machine is the limit.

| Agent | App `PORT` | `TS_HTTPS_PORT` | URL |
| --- | --- | --- | --- |
| first | 4321 | 443 | `https://<machine>.<tailnet>.ts.net` |
| second | 4322 | 8443 | `https://<machine>.<tailnet>.ts.net:8443` |
| third | 4323 | 10000 | `https://<machine>.<tailnet>.ts.net:10000` |

## Check first
Run `node .claude/skills/tailscale-instances/check.mjs [<other agent folder> ...]`. It is read-only: it lists each
agent's ports from `state/app.json`, compares them with `tailscale serve status`, and prints the next free ports and
the exact commands. Done when every row says `ok`, or you've run the printed fix and re-checked.

## Add an agent
In the new agent's folder, using the ports the check printed. In a shell inside Koji (a chat, a beat, the web terminal),
first clear the first agent's settings: `unset KOJI_HOME PORT TERM_PORT TS_HTTPS_PORT` (`up.mjs` stops if `KOJI_HOME`
points elsewhere).
```sh
PORT=4322 TS_HTTPS_PORT=8443 node app/up.mjs     # remembered in state/app.json, so later runs need no variables
tailscale serve --bg --https=8443 4322
```
Then re-run the check. The agent's folder must be on the engine that has `TS_HTTPS_PORT` (README: "Two agents on one
machine"); if its `app/start.mjs` doesn't mention it, update the engine first (Status page, Engine card).

## Remove or undo
`tailscale serve --https=8443 off` removes that agent's address and its `/term` with it. Nothing else is touched.
Never `tailscale serve reset`: it removes every agent's address.

## Why it's built this way
- **Cookies ignore ports.** The login cookie is named `koji_session_<app port>`, so two agents on one hostname keep
  separate logins. Two agents on the same app port would clash, but that is already impossible.
- **The terminal's `/term` path** is mounted on the agent's own HTTPS port by `app/term-host.mjs`. It only reads
  `TS_HTTPS_PORT` at start, so changing it needs the supervisor restarted (`supervisorPid` in `state/app.json`,
  then `node app/up.mjs`).
- **Origin check** (`app/src/middleware.ts`) ignores the port: any `https://*.ts.net` origin passes, any other origin
  doesn't. Astro's own form check still wants the Origin to match the host the browser used, port included.

## Symptoms
| Seen | Cause |
| --- | --- |
| Second agent shows the first one's pages | `tailscale serve` for it used 443; add `--https=8443` |
| Logged out of one agent when logging into the other | an old build with the shared `koji_session` cookie; rebuild |
| Terminal opens on agent 1 but not agent 2 | `TS_HTTPS_PORT` unset or the supervisor not restarted after setting it |
| `403` on a button or form from the phone | the page's address doesn't match the one the browser used (port or `http`) |
