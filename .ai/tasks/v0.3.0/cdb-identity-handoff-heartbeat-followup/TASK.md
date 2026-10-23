# Retained cleanup scheduling repair

Stage: IMPLEMENT, authorized by the user's 2026-10-23 instruction to start.
Baseline: `e642737e3ca253e6b591d0a117a43fc6ca675a51` in the existing
repository-local task worktree. Preserve all pre-existing dirty files.

Objective and source scope: [approved proposal](RETAINED-CLEANUP-SCHEDULING-PLAN.md).
Implement the producer observation, background input revalidation and both
lifecycle scheduling decisions. Preserve cleanup mutation and readiness rules.

L0 tests: PowerShell syntax; focused production cleanup classification and
record/parser/binding tests, with input mutation and unknown evidence cases.
Affected L1 tests: existing retained-MCP Install fixture plus a focused
standalone C# consumer harness exercising the producer record and actual
lifecycle admission/plan functions. Record harness substitutions explicitly.
Explicitly not run: Unity, EditMode, MCP, external consumer operations, full
regression, package delivery, process or machine configuration changes.
Test rationale: the changed behavior spans a PowerShell producer and C#
scheduler; neither side alone proves the contract is consumed before Probe.

Use task-owned repository-local fixture/output directories. No real Provider
or product service launch. Up to the workflow's two causally justified corrected
semantic attempts; do not repeat unchanged checks. No commit or publication.
