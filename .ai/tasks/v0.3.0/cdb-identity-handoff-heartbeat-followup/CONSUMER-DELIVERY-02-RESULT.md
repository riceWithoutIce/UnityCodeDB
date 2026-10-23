# CodedbTest_2 consumer delivery attempt 02

Date: 2026-10-23. Status: EFFECTIVE_SWITCH_CONFIRMED / SCRIPT_POSTCHECK_FAILED.

The separately authorized delivery attempt copied the exact exported Package and
wrote both consumer references. The task script then stopped in its own
reference-verification expression (`Manifest new reference verification failed`)
after the writes. No retry or rollback was performed.

Read-only postcheck confirms:

- Destination contains 667 files / 14,174,712 bytes, with an exact inventory
  match to the exported Package.
- Export ZIP SHA-256: `6b3c2eef36e12a390298fce6a6996363e5bd1672bf468de3cbbc9fb2f144e08e`.
- `Packages/manifest.json` is exactly the backed-up bytes with the old CodeDB
  reference replaced once. Before SHA-256:
  `29b82fed87577f04be445529d1d7edc0b75d78674bb4f6d549b92b727c67b68e`; after:
  `a1a9fca7d7ffc13cfd2bf1a75a1799bc25283ae2ea2ef1075b1a9c7acf82c18f`.
- `Packages/packages-lock.json` has the same exact replacement. Before SHA-256:
  `79c7976a54e67a10837e1dad7602118db7b9154f7941502e4d8a82d66d1f51c7`; after:
  `e894d21fe2643f27022a39852ff3d23cfc405def740613edcd06f83c980b8134`.
- Project registration, selected pointer, query probe, freshness probe and meta
  files remain unchanged. Unity target process count was zero during preflight.

Raw script receipt: [CONSUMER-DELIVERY-02-EXECUTION.json](CONSUMER-DELIVERY-02-EXECUTION.json).
Independent postcheck: [CONSUMER-DELIVERY-02-POSTCHECK.json](CONSUMER-DELIVERY-02-POSTCHECK.json).

The filesystem delivery effect is complete, but this envelope is recorded with a
script postcheck failure rather than a clean script PASS. Unity has not been
opened, compiled or queried; those are separate gates.