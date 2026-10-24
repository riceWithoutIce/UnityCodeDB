# C 方案对齐稿：独立只读 operational observation

Date: 2026-10-24. Stage: ALIGN / NOT IMPLEMENTED.

## 目标

让现有 30 秒 Ready freshness contract 获得稳定的观测生产者，消除
“Editor heartbeat 在运行，但 Supervisor observation 长时间不刷新”的
耦合。保持现有 Ready 分类、身份认证、reconcile、lease heartbeat 和 MCP
协议不变。

## 触发与调度

- Editor heartbeat 仍每 5 秒 tick。
- 新增 operational observation cadence，建议每 10 秒一次，为 30 秒 freshness
  留出约两次调度余量；这不是硬 SLA。
- 只在生命周期已初始化、未退出、未编译／更新／Play maintenance、项目根有效
  且没有同类请求在途时调度。
- 一个 in-flight 请求；第二次触发只设置一个 coalesced pending 标记。当前请求
  完成后最多再消费一次 pending，不建立队列、不使用 timer、Thread.Sleep 或重试环。
- 冷启动、域重载、显式恢复继续使用现有 `QueueSupervisorReconnect`；C 方案不
  通过高频 reconnect 间接实现观测。

## Bridge 操作

新增与 reconnect 分开的只读入口，例如
`ObserveOperationalStatusAsync(projectRoot, cancellationToken)`：

1. 读取并认证当前已存在的 Supervisor state/owner identity。
2. 验证现有 control contract、generation、selected instance、activation 和
   protocol predicates。
3. 使用当前已认证 pipe/auth token 发起只读 status 请求并解析完整 coherent
   `AICodedbSupervisorSnapshot`。
4. state 缺失、owner 不匹配、协议不符或 status 失败时返回明确的观察失败结果。

该入口禁止调用 `EnsureStartedAsync`、materialize、cleanup、install、repair、
shutdown 或任何 owner takeover。它可以执行既有的文件读取和 IPC，但在后台
线程完成，不能触碰 Unity API。

## Cache 与失败语义

- 只有完整、通过既有身份／代际／contract 校验的 operational snapshot 才推进
  cache revision 和 `ObservedAtUtc`。
- 新鲜的 `CORE_READY`、`MAINTENANCE`、`STARTING` 等明确 Supervisor 状态可以
  更新完整缓存；这不改变 Lifecycle 的产品分类规则。
- 观察失败不更新 `ObservedAtUtc`，不延长 Ready freshness，也不凭单次读取失败
  清空最后一个完整 accepted snapshot。失败写入诊断计数／原因，等待下一次有界
  cadence；不自动重试当前请求。
- 失败期间 Manager 仍按现有 30 秒边界运行：时间到后降为 Starting。新鲜完整
  观测到达后按现有 display boundary 恢复 Ready。
- 候选 observation、最后 accepted observation、失败原因和 cache revision 必须
  独立记录；不从磁盘补齐缺失身份字段。

## 身份与所有权

沿用现有 Bridge predicates 和 `RememberSupervisorSnapshot` 的完整快照语义。
不新增 Manager 侧 project hash、不把路径或 pipe 名当作 authority，不修改 lease
heartbeat 的存活判定，不改变 Supervisor/Coordinator 所有权。

## 验证边界

实现前必须准备以下 focused tests：

- operation 不调用 `EnsureStartedAsync` 或 mutation command；
- 已存在 state 的成功 status 更新 revision 与 observation time；
- state 缺失／认证失败／IPC 失败不刷新旧时间、不清空 accepted snapshot；
- 明确 Maintenance/Starting 状态可作为完整 observation 传播；
- in-flight 单飞、pending 合并、无无限队列和无自动 retry；
- domain reload、compile/update/play maintenance 会跳过调度；
- 旧 Manager display boundary 和 30 秒 freshness tests 保持原结果；
- 新鲜观测在 30 秒内到达时不出现伪 Starting，超过 30 秒仍按现有规则降级。

## 不纳入本方案

不调整 30 秒阈值，不修改 UI 文案，不添加 Needs attention 新状态，不改 MCP
身份字段，不改 reconcile/cleanup，不建立常驻 watcher/daemon，不承诺 shutdown
或 domain reload 期间无损失，也不把 sidecar 当作运行时 authority。

当前状态：方案 C 已收敛到上述契约，仍未实现。实现需要新的明确授权。
