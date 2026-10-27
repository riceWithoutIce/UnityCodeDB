# poc.46 byte-policy repair and local export result

Date: 2026-10-27 (Asia/Shanghai). Status: LOCAL_EXPORT_AND_HARNESS_PASS.
User authorization: option 1, preserve poc.46 bytes with generated-file `-text`,
repair only that issue and perform one new export verification.

## Frozen candidate

| Identity | Value |
| --- | --- |
| Repair commit | `e7b65d594601fa9396a25447e144c8d6b572273e` |
| Parent, rejected export retained | `cfefbca98e2f5e44a2d8a683008ae20164aeaa03` |
| Package Git tree | `73d02e8f81c1b533b601c077526322524e57cd7d` |
| Package / generation | `0.3.0-preview.5` / `poc.46`, sequence 46 |
| Full Package inventory | 736 files |
| ZIP bytes | 3,901,136 |
| ZIP SHA-256 | `7ca3923f6775d34a14079b5968918ed889c61b81f177f78da6866205e12b6576` |
| Generation manifest SHA-256 | `fcf62785e22adf18068c16483e17d5318f50cc09cf291ac79c6d215313e96c58` |
| Host-current SHA-256 | `db58da9316199566a8aecbdcb06cc5a96e566f27624581763620a759cff85c65` |
| Payload manifest SHA-256 | `6a66678c743a378cc30b06b61e21365d31944ac230d7c02a9f1e3dee28267eac` |

The Package-owned `.gitattributes` now ends with
`Payload~/Generations/** -text`. Its more specific directory scope overrides
the root text rules; the root `.gitattributes` is unchanged. All working
payload and manifest bytes are preserved. Restaging captures the original
three CR bytes in each poc.45/poc.46 common script. Only those two generation
blobs differ from the rejected parent. No successor identity or manifest was
generated. The rejected parent commit and its export-cfefbca directory remain.

## Verification

- Explicit staged allowlist: Package `.gitattributes`, the two common scripts,
  and the freeze plan only. All 736 staged Package blobs equal working bytes.
- Package path provenance and instance manifest projection/binding checks: PASS.
- Commit-stage Package production admission: PASS, 62 declared payload files.
- Commit-stage Package byte closure: PASS, zero mismatches.
- Exact ZIP production admission and byte closure: PASS, 62 files, zero mismatches.
- All 736 commit-stage and extracted files match frozen Git blob SHA-256 values.
- Exact extracted candidate handoff HARNESS: PASS, 59 checks, one execution.
  Native watch commands, ownership/readiness and stable queries are synthetic.
  Expected rejection/cleanup warnings in this fixture are not real Install results.
- Post-HARNESS extracted source bytes and all six manifest input bindings match
  the frozen inventory. Native closure checks use VerifyOnly; no daemon build/run.
- Working Package differs from pre-repair bytes only in `.gitattributes`.
  Unrelated untracked files, primary checkout status/HEAD and dirty-file hashes
  remain unchanged. No consumer project mutation, real Install, MCP, push or Release.
- Git whitespace checks report six intended CR-at-EOL warnings on the restored
  common-script bytes. The prior freeze also retained two generated strict-json
  EOF blank-line warnings. Neither is silently normalized or reported as clean.

## Mechanical execution interruption

The single new export initially passed production admission, then stopped
because its Windows PowerShell process, started through Node, inherited
PowerShell 7 module paths and could not resolve the standard Get-FileHash
command. The original stdout/stderr and failed receipt remain unchanged.
A diagnostic launcher reproduced the missing command; direct Windows PowerShell
launch resolved it. Corrected only the verification child PSModulePath to the
Windows PowerShell standard module directory, leaving global settings untouched.

Continued the same export from its retained, hash-verified commit-stage Package
using that Package's unchanged exporter functions (LoadFunctionsOnly). No second
git archive, new export directory, product edit or artifact repair occurred.
The validators completed, one ZIP was created, and its exact extraction passed.
This is a recorded mechanical environment correction, not an uninterrupted run.

## Retained local evidence

Artifact: `.artifacts/tests/install-handoff/export-e7b65d5/com.rice.ai-codedb.zip`.
Outer receipts and inventories:
`.artifacts/tests/install-handoff/git-byte-policy-20261027/`, including baseline,
staged/frozen inventories, original export logs/receipt, mechanical correction,
continuation logs/receipt, export-byte-verification and preservation records.
HARNESS manifest/result/log:
`export-e7b65d5/review/.artifacts/tests/candidate-handoff/poc46-byte-policy/`.
The latter path is relative to `.artifacts/tests/install-handoff/`.

This closes local freeze/export verification only. Unity compile, real Install,
handoff, lifecycle, MCP and release acceptance remain separate unexecuted gates.
No Unity project delivery or retry is authorized by this result.
