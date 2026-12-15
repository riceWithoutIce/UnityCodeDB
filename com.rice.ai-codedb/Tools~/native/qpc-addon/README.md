# Raw Windows QPC Node-API reader

Self-authored source under the Package MIT license. Windows x64, Node-API 6.
Public API: synchronous, no-argument `read()` returning exactly
`{ ticks: bigint, frequency: bigint }`. It accepts no external clock values.
QPF is checked and cached separately for each module initialization; QPC is
read on every call. Values use the nonnegative/positive signed-i64 subset.
Equal consecutive ticks are legal. Counter failure, negative ticks or local
regression permanently invalidate that reader. Invalid arguments throw without
reading the counter. There is no fallback or authority/deadline logic here.

Native state is attached to the exported function with a finalizer, so a
detached retained function keeps its state. No global napi_env, JS handles,
worker, timer or external process is created. Different environments must load
and initialize the artifact independently. Reloading a module is not permission
to recover an authority binding; the trusted owner controls qualification.

Build/test entry and exact local profile are recorded in
`.ai/tasks/v0.3.0/cdb-v03-slice-d1-real-adapter-preparation/native-build-preparation/qpc-addon/`.
Headers/libraries and outputs stay outside this source directory. The initial
build uses static CRT (`/MT`); actual PE imports are recorded separately.

Successful loading is not Rust/Node shared-domain qualification, a boot identity,
service-quiescence proof, clean-machine acceptance or a release manifest. This
source is not wired into existing lifecycle/Package runtime consumers yet.
