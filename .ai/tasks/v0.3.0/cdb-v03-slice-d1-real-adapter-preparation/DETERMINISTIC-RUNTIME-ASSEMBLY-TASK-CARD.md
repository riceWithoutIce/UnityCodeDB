# Deterministic runtime assembly task card

日期：2026-11-09
分类：`MAINLINE_CODEDB`
状态：`OFFLINE_IMPLEMENTED / CONSUMERS_NOT_SWITCHED`

## 目标

把主线 runtime 的查询 profile 收敛到 `codedb-deterministic-v1`，让同一
authority、ProviderPort、WorkAdmission、stdio child 和收尾路径承载
`find/read/text_search/search/context` 五路查询。语义模型 profile 继续作为
隔离扩展，不能由默认装配、资格回执或用户安装条件带入主线。

## 允许的源码范围

- `com.rice.ai-codedb/Tools~/codedb-session-runtime.mjs`
- `com.rice.ai-codedb/Tools~/codedb-session-query-find-provider-host.mjs`
- `com.rice.ai-codedb/Tools~/codedb-session-query-find-owner.mjs`
- 对应 `Tests~/test-codedb-session-runtime.mjs` 及 deterministic 五路定向测试

不得修改旧 semantic 准备、模型 manifest、embedding/vector 代码或历史任务卡。

## 接线合同

1. 默认主线组合只能选择 deterministic profile；不得通过 `undefined`、空资源、
   `qualification` 或 semantic fallback 进入五路查询。
2. deterministic host 必须使用显式五路能力矩阵和原始 clock/deadline proof，
   且继续复用已有 authority、ProviderPort、WorkAdmission、SnapshotChannel、
   单一 stdio transport 和原有 close/release 顺序。
3. `query.find` 保留其原有父侧 deadline 例外；其他四路继续携带并验证原始
   QPC proof。未知执行仍保留占用直到真实 terminal/exit，不能因前台撤销或
   观察超时提前释放。
4. Provider launcher descriptor 固定带
   `query_profile: "codedb-deterministic-v1"`；native 端必须进入
   `Engine::new_deterministic`，不得调用模型加载、embedding 或 vector store。
5. 生产消费者暂不切换。此卡完成只能证明离线接线和隔离边界，不能升级 M2 C、
   R1 或 M3，也不能替代 Rust 编译、真实 Provider/IPC/Unity/MCP 证据。

## 实施前阻断

- 当前 `sessionRuntimeFactories` 仍是显式注入 seam，仓库没有普通消费者使用它；
  需要先决定是否把该 seam 的 provider factory 改为 deterministic，还是新增一个
  明确命名的 deterministic factory，不能静默改变旧调用者语义。
- controlled Provider identity 与现有发行描述尚未形成同一可运行工件；不能用
  fake identity 充当真实资格。
- 原生 `cargo check --locked --offline` 仍因本机缺少 `bincode` 缓存而阻断；不
  通过联网下载补齐，也不据此宣称 native PASS。

## 离线验收

- 构造测试证明 deterministic factory 能完成五路 bootstrap 和 host assembly；
  semantic preparation、qualification、model input 任何一个被传入都在派发前拒绝。
- 检查 launcher descriptor、工具表和 native source 边界；确认没有模型调用路径。
- 运行 deterministic 定向 Node 回归及 runtime 相邻回归；记录 fake/Node 证据，
  不把它们写成真实资格。
- 只有上述证据闭合后，才另建消费者切换卡；该卡不授权真实运行或 Package 切换。

## 当前结果

已完成窄源码接线：`sessionRuntimeFactories` 与明确命名的
`deterministicSessionRuntimeFactories` 共享同一 deterministic provider factory；
`createSessionRuntime` 的显式 factory 注入合同未放宽，普通消费者也未切换。

验证：runtime 相邻回归 `21/21 PASS`，query/provider 相邻回归 `67/67 PASS`；
原生静态检查通过，编译因离线依赖缺口保持 `BLOCKED`。这些是 Node/fake/源码
证据，不是实际 Provider、IPC、Unity 或 MCP 资格。
