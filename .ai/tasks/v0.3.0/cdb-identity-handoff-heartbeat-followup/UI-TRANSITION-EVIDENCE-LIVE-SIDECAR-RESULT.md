# Manager transition evidence live sidecar result

Date: 2026-10-24. Source: human-opened `CodedbTest_2` after the focused
EditMode PASS. Read-only inspection only; no MCP call, restart, repair or
configuration change was performed.

Two diagnostic sidecars were present under the project's
`Library/CodeDB/Diagnostics` directory:

| Session | SHA-256 | Records | Disposition |
| --- | --- | ---: | --- |
| `ffc1392386974ca2b2f4468b52861cb9` | `b252f64d9904912ad15ff75560a9043356d58ab53b629141d641ebc2d3cd2a27` | 4 | `COMPLETE_WITHIN_SCOPE` |
| `271af316a0af400a88280937d7a926ab` | `ea3ef872ea6d8ff9c08acf355f0b80a2d8720099bb7e968901121efc4cb70989` | 2 | `COMPLETE_WITHIN_SCOPE` |

Both use schema 1 and `MANAGER_RENDER_INPUT`. The four-record session contains
the useful bounded transition sequence:

1. `15:40:34.991 +08:00`: baseline `Starting`, no candidate evaluated.
2. `15:41:28.504 +08:00`: `Ready`, candidate/applied revision `23`, reason
   `COORDINATOR_OPERATIONAL`, observation `15:41:27.159`.
3. `15:45:46.691 +08:00`: `Starting`, `DISPLAY_BOUNDARY_REJECTED`, disposition
   `READY_OBSERVATION_NOT_FRESH`. The last accepted Ready observation was
   `15:45:11.672`; it was about 35.019 seconds old at this Repaint, beyond the
   existing 30-second freshness boundary. Candidate revision was `270` and
   still reported `COORDINATOR_OPERATIONAL`.
4. `15:45:46.811 +08:00`: `Ready`, candidate/applied revision `308`, reason
   `COORDINATOR_OPERATIONAL`, observation `15:45:46.663` (about 120 ms after
   the rejected render), with the same instance/generation/activation identity.

The second session later established a fresh baseline Starting and a Ready
transition at revision `904`; it contains no additional rejection.

## Interpretation boundary

This is direct evidence of a **display freshness gap**: the Manager deliberately
degrades an old Ready observation to Starting until a fresh lifecycle observation
arrives. It does not show a backend loss of readiness, identity handoff,
heartbeat failure, or MCP failure. The rejected candidate retained the same
`poc.44`, instance `a492a5e936c14e4da3ed7e4cc7c8c16c`, activation epoch
`063aa347f49a4b9f955a5447f293a0ac`, and operational reason as the accepted
observations. The new evidence is sufficient to prioritize observation cadence
and freshness handoff analysis; it does not authorize changing the 30-second
threshold or adding a retry.

The sidecar records render inputs, not independent pixels. No `Needs attention`
or action override was present in these records. The `Starting` interval was
approximately 120 ms between the accepted fresh candidate and the Repaint that
displayed Ready, after the stale candidate had been rejected.

Current gate: live sidecar capture PASS; root-cause fix, heartbeat redesign,
threshold change and release acceptance remain open.
