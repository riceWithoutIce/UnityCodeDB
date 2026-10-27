# S45 non-independent pre-freeze check

Date: 2026-10-27. Worktree: `.worktrees/cdb-v03-install-quarantine-admission`.
Branch: `codex/install-quarantine-admission`.
Base HEAD: `4d2f60a583fe4c8d0046335e5c25f81ea3002306`.

## Candidate and evidence

Package `0.3.0-preview.5`, selected generation `poc.49`, still uncommitted.
Generation manifest SHA-256:
`43e9ea35867156415d2a035b3d2b89b1af5e27ba5e149adc5b6f5fefedd2f652`.
host-current SHA-256:
`197ab58a8beaf899b09ca76b007e4244199ef9d931250c39276ffd6b4074bc8c`.
payload-manifest SHA-256:
`0541e04577b0b403b9712a5d35ed11a5484d50fd3fca0515bed073daf76c110e`.

All declared production/source hashes in RESULT.json still match. The three
canonical Tools helpers equal their poc.49 shared projections. Git object
filtering preserves all 107 proposed Package file bytes. No generation was
resealed or rewritten during this check. Existing package byte/admission PASS
is reused; the unchanged broad suite was not replayed.

The normal affected path was checked against the accepted adapter contract:
actual schema-2 PS writer -> shared Node codec -> PS/Node consumers; snapshot
proof and same-snapshot context; missing/legacy background startup; auxiliary
loss; failed-candidate inventory and materializer helper admission. The named
26-group isolated result covers those boundaries with the evidence limits in
RESULT.md. This check adds no independent review or real-runtime claim.

The previously omitted path-provenance gate exposed one test-only fixed drive
path. Environment-derived SystemRoot repair, gate PASS and the three nearest
atomic regression groups are recorded in RESULT.md. An initial scratch audit
command also had a JavaScript syntax error before evaluation; correcting that
read-only command produced the object/hash comparison above, with no mutation.

## Scope disposition

The Package diff includes inherited, previously uncommitted S43/poc.47 freshness
semantics and S44/poc.48 background startup. They must be included and named;
poc.49 alone is not the whole proposed commit. Their generation files are
retained unchanged. S43 historical hash records refer to their original stages,
not the identity of this candidate.

Include S43/S44/S45 records and the release-gate candidate-freeze directory to
retain the accepted contract and design/evidence chain. That directory contains
historical poc.46/48 records: neither its old CANDIDATE.json nor an older commit
identity is the poc.49 freeze identity. The new commit/export receipt must bind
the actual new commit, tree and artifact hashes.

Leave runtime-manager-reload and selected-instance-client-acceptance task dirs
outside this commit. Do not stage unrelated state or generated .artifacts.
COMMIT-FILES.json enumerates the exact proposed paths.

## Disposition and remaining gates

No new normal-path blocker was identified by this bounded self-check. This is
not independent Verifier acceptance. An independent targeted review remains
required before external candidate acceptance under the guarded/release workflow.
Full R4 stays OPEN: Provider freshness is pinned/unattested. Exact-artifact
closure, real Unity/Provider/MCP, response identity, stability, performance and
release acceptance are not established by the source result. Existing UI/Play/
exit issues remain open. No target-project files or runtime data were accessed.
