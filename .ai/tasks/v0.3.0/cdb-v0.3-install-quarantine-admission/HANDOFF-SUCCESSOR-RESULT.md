# Install handoff successor generation result

Date: 2026-10-26. Outcome: `FOCUSED_SUCCESSOR_SOURCE_PASS /
REAL_INSTALL_NOT_RUN / UNITY_NOT_RUN`.

Authority: user approved HANDOFF-SUCCESSOR-PROPOSAL.md. The work stayed in the
repository-local worktree. No real project, Provider, MCP, Unity process or
historical receipt was modified. No commit, export, delivery or Install retry
was performed.

## Successor identity

The existing canonical `test-codedb-package-release-closure.ps1` route produced
successor generation `poc.45` from the frozen `poc.44` source. Package version
remains `0.3.0-preview.5`; payload sequence is `45`. The route rebuilt the
generation manifest, host-current pointer and payload file closure, then ran the
production payload admission reader.

| Contract | SHA-256 |
| --- | --- |
| `Payload~/payload-manifest.json` | `00c974b624e5370fbedb91c4a7bf5e5762ebf3a91f1fb134871b7ed3a3381b5d` |
| `Payload~/host-current.json` | `6a9055fe7d99e70d83f49dc7d1c79a53189bde54bd10d18c931d5ade0485bd7d` |
| `Payload~/Generations/poc.44/generation-manifest.json` | `f7ff1d0777b6d7e4daa846139b22bdf86686e7778234a2a7e8264f6d61694fbb` |
| `Payload~/Generations/poc.45/generation-manifest.json` | `e904216041d478cbb1d6937e29d211a5386225b6d75817ae490979f271b14627` |

The pointer selects `poc.45`, has one `poc.44` bootstrap transition, retains
the predecessor targets, and contains 62 declared payload files. `poc.44`
remains byte stable; its generation manifest hash is unchanged and
`git diff --quiet` passes for that directory.

## Successor changes

`poc.45/scripts/manage-codedb-project-watch.ps1` and the Package caller now:

1. bypasses the existing running-service shortcut only when `RequireNewOwner`
   is false, so a require-new handoff always reaches Coordinator admission;
2. accept the Coordinator's existing operational adapter states `watching`,
   `pending` and `building` after Provider `ready` and matching generation
   checks.

The successor keeps the existing strict lifecycle/action/exclusive-owner checks.
The Coordinator producer already checks ready adapter worker liveness before
reporting launch readiness; no second worker/PID authority was introduced.
The successor also carries the existing instance-contract and native-launch
projections from the canonical closure route. `poc.44` was not edited.

## Evidence

| Check | Result | Receipt |
| --- | --- | --- |
| canonical package successor closure and production admission | PASS | `.artifacts/tests/successor-poc45/generation-closure-v3.log` |
| successor identity/watch-manager/Package caller/Coordinator static contract | 13 PASS | `.artifacts/tests/successor-poc45/static-contract-03/result.json` |
| candidate handoff harness on current successor identity | 58 PASS | `.artifacts/tests/candidate-handoff/handoff-11/result.json` |
| affected pre-child producer/locked consumer | 12 PASS | `.artifacts/tests/s32-install/handoff-prechild-consumer-05/consumer-result.json` |
| Editor and Manager test assembly compilation | PASS | `.artifacts/tests/candidate-handoff/manager-compile-01/result.json` |
| Package path provenance and canonical caller bindings | PASS | command output retained in task turn |
| PowerShell parse and Node syntax | PASS | static contract receipt and handoff log |
| `poc.44` immutable predecessor | PASS | unchanged generation hash and diff check |

The broad `test-codedb-package-boundary.ps1` invocation was also attempted and
stopped at its pre-existing forbidden-provider/archive-binary policy check. It
reported the already present native daemon binaries across historical
generations, including the new successor; this is not a successor identity or
watch-contract failure. The targeted `-PathProvenanceOnly` gate and the formal
package-release-closure admission both passed.

Receipt hashes:

- `generation-closure-v3.log`: `0f26fb5193d27480a1c4e13668ce8b838f26f35f072e0d6b5fe4cefcdacc649f`
- `static-contract-03/result.json`: `c9f6d7df9c84f9934b692c790a218280158e2d8e3538b6fdf179bd5c94916de7`
- `handoff-11/result.json`: `d7386ef2e31352cbee0330db5ca4b887316945ce03602748b99a20dcc6ecfbaf`
- `handoff-prechild-consumer-05/consumer-result.json`: `6b26b1ff075262da0597708129daadf34caf486defea83db81fe80a64bc0c230`
- `manager-compile-01/result.json`: `e742718057fa8214fc3144aafb4e002108024aa95254460528b29660c383b5c4`

## Limits

This closes the source and offline successor-generation gate only. Test4's
exact rejected runtime field remains unknown because its original structured
return was not retained. The source evidence does not prove real Install,
Uninstall, Unity reload, MCP response identity, long-term heartbeat stability,
or release readiness. The focused Manager conflict tests remain compile-only;
they require the real Unity Editor main-thread test gate and are `NOT_RUN` here.

The new generation is a reviewable local snapshot. It must not be delivered to
a consumer or used for a real Install until an independent review admits this
snapshot and a separate human Unity/real-client authorization is granted.
