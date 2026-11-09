# M2 无模型 search/context：离线实现阶段结果

日期：2026-11-09
分类：`MAINLINE_CODEDB`
状态：`NODE_OFFLINE_PASS / NATIVE_SOURCE_STATIC_PASS / CARGO_BLOCKED / CONSUMERS_NOT_SWITCHED`

本片按当前主线计划开始实施。目标是给 `query.search` 和 `query.context` 增加明确的无模型 profile，复用同一 authority、ProviderPort、WorkAdmission、stdio child 和生命周期收尾；语义模型扩展保持原入口与 qualification 约束。

## Node 侧交付

新增 deterministic profile 的显式构造器和能力验证：

- `createControlledProviderDeterministicQueryAdapter`
- `createControlledDeterministicQueryStdioTransport`
- `createDeterministicQueryComposition`
- `createDeterministicQueryHost`
- `createControlledDeterministicQueryProviderHost`
- `validateControlledDeterministicQueryCapabilities`

The launcher handoff carries `query_profile: "codedb-deterministic-v1"`; the
native runtime accepts that exact descriptor and selects `Engine::new_deterministic`.
Semantic preparation cannot be combined with this profile.

该 profile 严格要求五路能力矩阵和原始非 find deadline proof，但不接受 `qualification`、`semanticPreparation` 或模型回执。工具表仍使用同一五个 canonical schema；无模型 profile 不通过传入空资源或 semantic fallback 放行。

Node 定向回归：

```text
node --test Tests~/test-codedb-session-query-search-context.mjs
125 tests / 125 pass / 0 fail
```

覆盖 deterministic adapter、composition、host 五工具 bootstrap，以及既有 semantic/indexed 回归。该测试使用 fake child、内存 transport 和 synthetic authority，不创建真实 Provider、IPC、Unity 或 MCP。

## 原生侧状态

原生侧已补显式 deterministic `Engine` / typed query 分支。`search/context` 使用文本、符号和索引上下文的确定性算法；semantic `Search/Context` 继续要求原 `ReadySemanticResources`。deterministic 分支不调用 `embedding_model`、`vector_store` 或旧 hybrid fallback。

原生源码静态边界检查通过；Rust 编译未通过，原因是 `cargo check --locked --offline` 缺少本地缓存的 `bincode` 包，未联网补包。Rust 测试和真实 Provider 运行尚未执行；模型文件、decoder、embedding、向量缓存和资格材料不在本片输入范围。

## 后续门槛

- 默认 `sessionRuntimeFactories` 已接 deterministic provider factory，并保留同名
  `deterministicSessionRuntimeFactories`；普通消费者尚未切换到该离线组合。
- 原生编译/运行证据尚未获得；当前阻断是离线依赖缺口，不改变主线范围。
- M1 限定出口已沿用封存记录，不因本片重开；正式 R1、M2 C 和 M3 仍保持原状态。
