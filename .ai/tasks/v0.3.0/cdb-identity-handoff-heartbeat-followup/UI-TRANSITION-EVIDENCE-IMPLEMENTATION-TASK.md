# Manager render-input evidence implementation

Date: 2026-10-24. Review: NORMAL. User authorization: approved implementation
and focused offline verification of UI-TRANSITION-EVIDENCE-PROPOSAL-01.md.

Baseline HEAD: f9737b5, branch codex/retained-cleanup-scheduling. Existing dirty
observer, payload, validation-project and task files are outside this slice.

Implement Repaint baseline/semantic changes, separate candidate/applied cache
context, pre-expiry Ready timestamp, and bounded supplementary BCL output.
No change to classification, authority, thresholds, UI text or scheduling.
Output: project Library/CodeDB/Diagnostics; at most 64 events / 128 KiB per
Editor domain diagnostic session, single writer with coalesced publication.
Evidence is MANAGER_RENDER_INPUT, never independent pixels or runtime authority.

Verification: standalone compilation of the exact BCL helper; semantic dedup,
bounded admission, publication concurrency and failure; source wiring checks;
applicable path-provenance gate. Relevant Editor tests may be prepared; Unity,
EditMode, Package delivery, real observation, commit and push are NOT authorized.
Preserve receipts on failure; correct only causally related fixture/product
issues before a new bounded attempt. No unchanged-success reruns.

Completion: implementation and focused offline verification complete; see
[implementation result](UI-TRANSITION-EVIDENCE-IMPLEMENTATION-RESULT.md).
Unity/live acceptance and delivery remain pending and separately authorized.
