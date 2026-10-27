# S45 result — focused implementation / integration PASS

2026-10-27. Successor `poc.49`, Package `0.3.0-preview.5`.
Machine receipt: [RESULT.json](RESULT.json). No commit/export/delivery performed.

## Resulting behavior

- `index.jsonl` schema 2 is the sole query authority. One production codec is
  projected byte-for-byte from Tools into generation shared; PS calls the same
  codec. Raw source hash, byte size and decoded lines come from one buffer.
- Reader validates the full envelope, footer digest, path/file/line structure and
  capacity limits before exposing hits. Strict UTF-8/BOM UTF-16 and ReadLine rules
  are enforced. Source junctions are not traversed.
- Each FRESH claim enumerates and hashes this request's scope and rechecks its
  path set and metadata. STALE, missing/STARTING, unreadable, invalid, legacy,
  unattested policy, exhausted budgets and output truncation remain distinct.
- PS publication keeps the existing lock and atomic File.Replace, publishes
  diagnostic projections first, commits index last. A held destination makes
  replacement fail without deleting or changing the previous index.
- `search/text_search/find` consume the same decoded result/proof. Adapter
  `context` carries lines from that same snapshot. Explicit read remains a live
  source read. Provider has no new freshness claim or extra RPC.
- Coordinator queues one initial missing/legacy build, consumes the real adapter
  worker/builder, and verifies the committed snapshot ID against the producer's
  completion receipt. Missing manifest/files projections alone queue no build.
- Automatic Ensure keeps Provider checking independent and defers adapter
  rebuilding to Coordinator. PS diagnostics/config validation use the authority
  index; auxiliary manifest is no longer a readiness prerequisite.
- Failed-candidate ownership inventory accepts bound schema-2 diagnostic output
  while retaining providerName/output checks. The retained-candidate fixture uses
  the actual schema-2 producer. Output cleanup paths remain unchanged.
- Editor manifest row remains diagnostic UI; it does not authorize snapshot
  freshness. No Editor source or main-thread work was added.

## Evidence

26 focused case groups across codec, atomic publication and actual Coordinator
startup scenarios passed. The final tightly coupled run is source-hash matched
to the current generation in RESULT.json. Earlier focused runs drove the direct
consumer closure; the final decoder policy-shape change justified rerunning its
three affected scenarios. No broader historical suite was run.

Actual PS producer -> Node reader and PS reader passed zero files, supported
encodings/newlines/non-ASCII path/line numbers; same-snapshot context; content and
set changes; deterministic concurrent mutation; corruption and legacy refusal;
policy downgrade; byte/record/file/line/directory budget boundaries; strict
encoding failure retention; junction exclusion; and actual cleanup inventory.

Actual PS publication used a synchronization barrier: old snapshot was usable
before commit, new snapshot after commit. Replacement failure preserved old
bytes. An exclusive file handle independently proved INDEX_UNREADABLE rather
than INDEX_MISSING. No sleep was used to catch those windows.

Actual Coordinator + persistent PS worker + PS builder: initial missing query
STARTING, building query STARTING, completed query FRESH; attempts=1,
completions=1, maximum parallel builds observed=1 in this scenario. A separate
legacy startup rebuilt once. Auxiliary-loss startup built zero times and kept
index bytes. Each daemon stopped through authenticated IPC. Provider was a
compiled **synthetic fixture**; Editor demand was a synthetic lease bound to the
actual controller PID/start ticks. These are not real Provider or Unity evidence.

The first suite stopped on a harness output-decoding assertion (WinPS OEM stdout
read as UTF-8). Its failed receipt is retained. Correcting test Console.OutputEncoding
made the real PS consumer's non-ASCII result attributable; no product acceptance
was inferred from the failed run. Initial successor command also required an
explicit PackageRoot because WinPS parameter-default PSScriptRoot was empty;
the corrected command used the same canonical route.

Syntax and package byte closure / production payload admission passed. Protected
poc.46/47/48 files match their original declared hashes; manifest hashes remain
fcf62785e22adf18068c16483e17d5318f50cc09cf291ac79c6d215313e96c58,
c4545e4bdded738d6f80fde600126db7b861f56d65688de12e388428005576bb,
d31c2fe829041274bcf89cb6f197bbc0ae0f5c81149ebcc1a9ab3cf80b891c7f.

## Limits / remaining gates

This closes the adapter implementation and focused isolated integration slice.
It does not close full R4. Provider remains pinned/unattested; no real Unity,
Codex MCP, Install/Uninstall, client identity attribution, long-duration stability,
representative latency, exact commit export or release acceptance ran here.
Test6/Test7 and their runtime data were not read or changed.

The one-second budget is cooperative application work checking, not a hard
preemption guarantee for in-flight OS operations or arbitrary regular expressions.
FRESH proves the observed supported source scope, not filesystem linearizability
under arbitrary transient concurrent edits. Existing UI/Play/exit bugs stay open.

Direct consumer coverage is source closure plus the named dynamic scenarios;
real automatic Ensure/config-registration/Editor acceptance remains a separate
candidate gate. No independent Verifier or subagent was dispatched.

## Pre-freeze follow-up — 2026-10-27

The required path-provenance check was missing from the original final checklist.
Its first execution rejected the harness's fixed Windows PowerShell drive path.
Only Tests~/test-codedb-adapter-snapshot.mjs changed: it now requires an absolute
SystemRoot from the process environment and derives the existing PowerShell path.
No product, contract, generation, or metadata bytes changed in this follow-up.

- `test-codedb-package-boundary.ps1 -PathProvenanceOnly`: PASS after repair;
  helper projections=3, PS decoding/admission bindings=2, Node caller bindings=2.
- `node com.rice.ai-codedb/Tests~/test-codedb-adapter-snapshot.mjs --only atomic`:
  PASS, three atomic case groups. Receipt:
  `.artifacts/tests/cdb-v03-adapter-snapshot/2026-10-27T13-48-25.453Z-2f5167/result.json`.
- Read-only comparison against RESULT.json: all five production metadata/tool
  hashes and all seven selected-generation source hashes match. Canonical
  helpers equal their generation projections byte for byte.
- Git filtered/unfiltered object comparison: all 107 changed/untracked Package
  files preserve their current bytes. Existing Package .gitattributes protects
  immutable generations with `Payload~/Generations/** -text`.
- `git diff --check`: PASS. Index remained empty; no commit/export was run.

This is a non-independent pre-freeze check, not a Verifier result. The original
26-group result and failed harness receipt remain attributable to their original
bytes. See PRE-FREEZE-REVIEW.md and COMMIT-EXPORT-PLAN.md for the proposed gate.

Current task: cdb-v0.3-p0-s45-adapter-snapshot
Current status: FOCUSED_IMPLEMENTATION_INTEGRATION_PASS; freeze preparation complete
Next notification: WAITING_FOR_USER_DECISION
Next action: approve or revise the exact local commit/export proposal
Human decision or authorization required: local commit plus one commit-derived
export and exact-artifact checks; delivery and real-environment gates remain separate.
