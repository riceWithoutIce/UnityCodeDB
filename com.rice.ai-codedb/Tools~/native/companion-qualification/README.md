# Fixed console file qualification — offline source

This separate Windows x64 / Node-API 6 module is a qualification-stage tool,
not an observer, business backend, runtime import, certificate service, or
profile issuer. Existing observer and QPC source/artifacts remain unchanged.
Builds use development-side MSVC/SDK and Node inputs; no end-user compiler or
new dependency is required by this source plan.

**The native entry now calls the fixed-file qualification backend.** This is
source wiring only: no build, addon load, real trust call or profile issuance has
been performed. Import/initialization only exports the method; actual IO starts
only when an explicitly authorized qualification host calls it without arguments.
All trust, file-identity, strong-digest, Microsoft-root and cleanup gates remain.

The previous unconditional UNKNOWN gate was based on an incomplete reading of
the SDK's CRL/AIA comment. The official
[WINTRUST_DATA documentation](https://learn.microsoft.com/en-us/windows/win32/api/wintrust/ns-wintrust-wintrust_data),
under `fdwRevocationChecks`, states: "To ensure the WinVerifyTrust function does
not attempt any network retrieval when verifying code signatures,
WTD_CACHE_ONLY_URL_RETRIEVAL must be set in the dwProvFlags parameter."
The backend already sets that flag in its fixed `0x3080` policy. This supports
the existing no-network API contract; absence of an explicit root-update flag
in WINTRUST_DATA does not by itself establish a missing guarantee.

The exported method therefore keeps `WINTRUST_ACTION_GENERIC_VERIFY_V2` and
the same policy ID/flags. No generic-chain callback, custom Authenticode or
timestamp policy, online retry, trust-store mutation or machine-level network
configuration is added. Missing cached trust/revocation facts still return
UNKNOWN; real validation results must meet every gate before TRUSTED. This
documentation establishes the API contract, not measured network behavior or
a process-wide/OS-wide network sandbox. Actual Windows qualification remains open.

## Public API and exact receipt

The addon exports only `qualifyFixedConsoleFile()`; any argument rejects before
work. It never accepts a path, PID, policy override or `verified` flag. In a
future qualified backend the file is resolved by `GetSystemDirectoryW` plus
`conhost.exe`; neither basename nor caller-supplied path grants the role.

The receipt has exactly:

```
{
  schema: 'companion-file-qualification/v1',
  status: 'TRUSTED' | 'REJECTED' | 'UNKNOWN',
  file: null | {path, volumeId, fileId, size, sha256},
  policy: {
    id: 'windows-console-cache-only:v1',
    wintrustFlags: 12416,
    revocationChecks: 1,
    rootFlags: 262144,
    catalogAlgorithm: 'SHA256',
    maxCatalogs: 8, maxChain: 16, maxSignatures: 1
  },
  signature: null | {
    source: 'embedded' | 'catalog',
    algorithm: null | digestOid,
    wintrustStatus: null | uint32,
    rootPolicyStatus: null | uint32,
    chain: [sha256OfCertificateDer, ...],
    catalog: null | {path, memberTag, memberHash}
  },
  cleanup: {closed: boolean, errors: [{kind, code}, ...]},
  failure: null | {stage, code}
}
```

The file identity uses the existing observer format: ordinary local absolute
UTF-16 path, 16 lowercase hex volume ID, 32 lowercase hex file ID, positive
BigInt size no larger than 256MiB, and 64 lowercase hex SHA256. Runtime tokens
and bare OS handles never leave this module. A stage not reached is represented
by null, not an invented successful status 0. Partial chain entries, if any,
describe only entries actually extracted. Catalog is null until its held file
identity and member association are complete.

WinTrust LONG results are preserved as their unsigned 32-bit representation,
separately named from root-policy status and Win32 errors. Failure `stage`
identifies the originating namespace, including explicit crypto NTSTATUS
stages. A WinVerifyTrust result is successful only when exactly zero;
`GetLastError`/`SUCCEEDED` are not substitutes. Only SHA256/SHA384/SHA512 digest
OIDs (`2.16.840.1.101.3.4.2.1/2/3`) can reach trusted backend status.

`memberHash` is the 32-byte SHA256 Authenticode/catalog member digest calculated
from the same held member file by `CryptCATAdminCalcHashFromFileHandle2`.
It is **not** the raw file-byte SHA256 in `file.sha256`. `memberTag` is the
uppercase hexadecimal member digest used by WinTrust; `memberHash` is lowercase.
The catalog path is an ordinary fixed-disk path, up to 4096 UTF-16 units.

## Backend and resource ownership

`qualification-core.h` contains injected, platform-neutral one-shot sequencing,
original-deadline checks supplied by a test owner, and bounded resource cleanup.
The Windows adapter reuses the observer's read-only `observer-win32.h` file
acquisition/release routines; it does not duplicate or modify their path/hash
rules. This is an explicit source dependency on that header and its
`observer-core.h`, which must be included in future build snapshots.

That shared acquisition retains the target and non-reparse ancestors with no
write/delete sharing, hashes the held target, and attaches partial resources
before reporting failure. The catalog, when used, is also held under those
same rules. File limits remain 4096 UTF-16 units, 256MiB and 128 file handles
per acquired file bundle. At most the member and one catalog are acquired.

The backend first performs an embedded-signature query using
`WSS_GET_SECONDARY_SIG_COUNT`, closes that query state, and permits at most one
signature (zero secondary signatures). A successful query is followed by
`WSS_VERIFY_SPECIFIC` for index 0, with its own trust state. Only an exact
`TRUST_E_NOSIGNATURE` result from the embedded query permits the catalog branch.
Invalid, revoked, unknown or failed-cleanup results are not rescued by switching
to catalog or a weaker policy. No unbounded signature search occurs.

Catalog discovery uses a fixed SHA256 admin context and the held member handle.
The bounded enumeration walks to its end before accepting a result, with a
maximum of eight returned contexts. The first profile deliberately accepts only
one matching catalog: multiple matching catalogs are `UNKNOWN/catalog-ambiguous`,
and over-capacity is `UNKNOWN/catalog-capacity`. It never searches multiple
catalogs for whichever verification happens to succeed. The enumeration API
consumes a previous context when advancing; a cursor owns only the current
context, released explicitly if the enumeration stops early. On successful
exhaustion no stale context is released again. Errors stay distinct from the
normal end condition.

For successful WinTrust validation, evidence comes from
`WTHelperProvDataFromStateData` and its actual signer `pChainContext`, not an
independently rebuilt chain. The backend requires one signer and one simple
chain, between 1 and 16 elements, with each DER certificate bounded to 1MiB.
It hashes each actual chain certificate and evaluates
`CERT_CHAIN_POLICY_MICROSOFT_ROOT` on that same chain, disallowing test and
application-root flags and setting DISABLE_FLIGHT_ROOT. Borrowed provider,
signer, chain and certificate pointers are not independently freed.

Every attempted trust verification has a `WTD_STATEACTION_CLOSE`. Independent
file/catalog/admin/cursor resources have their own release. The ledger retains
up to 32 resources and records up to 33 cleanup failures (including the resource
obtained just before capacity rejection). An injected operation must stop
acquiring as soon as `Ownership.add` returns false. The capacity failure is
recorded before releasing that overflow resource. Already retained resources
still receive independent close attempts. Original error wins, close errors
remain separately visible, and a failed close is not retried by the destructor.
No cleanup failure can yield a trusted receipt. Failed underlying resources
may remain unreleased; UNKNOWN is not a claim of complete OS-handle reclamation.

## Trusted JS owner

`codedb-companion-profile-qualification.mjs` is separate pure logic. Its
`qualificationReceiptSha256(receipt)` helper fingerprints the exact receipt;
`createFixedFixtureProfile({receipt,qualificationContext})` requires a complete,
trusted, timely and explicitly bound context before returning the existing
`companion-profile/v1` schema with the fixed console role and idle-fixture scope.
It neither loads the addon nor reads files, spawns, signs, polls or performs IO.

The context has exactly `evidenceKind`, `policyId`, `expectedFile`,
`receiptSha256`, `sourceSha256`, `artifactSha256`, `nodeSha256`, `startedAt`,
`completedAt`, `now`, and `deadline`. `evidenceKind='native-cache-only'` is an
explicit trusted-owner assertion, not an authentication mechanism for client
payloads. Synthetic facts are used only in fake tests and must not produce a
real profile. The trusted owner independently binds source, binary, Node and
receipt digests. All time values share the supplied monotonic `now` domain.
Normal query/Manager use never calls this issuer or automatically requalifies
a changed file.

Evidence encoding is a typed tree: null becomes `['null']`; uint64 BigInt becomes
`['u64',decimalString]`; scalar becomes `[typeof value,value]`; arrays become
`['array',taggedValuesArray]`; records become
`['record',sortedKeyAndTaggedValuePairsArray]`. Both containers remain nested as
the second element. JSON of that tree is SHA256 hashed. Fixed UTF-8 vectors are:

| Input | Exact encoded bytes | SHA256 |
| --- | --- | --- |
| null | `["null"]` | `53b41ab0dae62befcb8708620b6d14794a24fedad6c24c03dd01e51fa698ff0b` |
| empty array | `["array",[]]` | `377a0f672f66d9c1f778275404da357c06dc59f7c06c3f31d82b864cd366bdb8` |
| empty record | `["record",[]]` | `86ff7f8fa572b3ea9ded1c863711547bcec0f09ffe1ba3c35822c0d269a52eda` |
| record with size=64n | `["record",[["size",["u64","64"]]]]` | `cb564361d3478e47126d578ec517a78faa1c671444e443144f6053ddb75b63e8` |

Profile evidence binds the receipt plus context except the callable `now`,
including `receiptSha256`; serialization does not coerce BigInt into Number or
accept ambiguous record/BigInt substitutions. The colon in the policy ID is
intentional: existing observer profile IDs disallow slash.

## Evidence and remaining qualification

This slice writes 18 pure C++ fake groups covering embedded/catalog paths,
forbidden fallback, partial acquisition, late success, independent cleanup,
capacity/overflow, query-error-before-CLOSE, and late catalog success. The C++ tests are **source
only, not compiled or executed**. Parent-delivered JS fake and adjacent
regressions are reported separately in the task result, bound to a snapshot.

There has been no compilation, addon loading, signature/chain/catalog API
execution, certificate-store mutation, network, fixture/Provider/Unity/MCP run,
or consumer switch in this source slice. A parent original deadline must bound
a future qualification host: synchronous file/WinTrust calls cannot be forcibly
interrupted by a timer in their own Node process. Native backend clock callbacks
do not establish a shared cross-process clock or qualify late results.

The former cache-only documentation blocker is resolved at the API-contract
level; the current source and policy still require actual build and runtime
qualification. Runtime signature or role qualification, actual companion signal/exit, mapped image-byte
binding, console-exclusive attribution, worker/GC behavior and complete service
stop remain unproved. This source does not modify prior FAIL evidence or make
the original MSVC VCTIP environment an allowed runtime companion.
