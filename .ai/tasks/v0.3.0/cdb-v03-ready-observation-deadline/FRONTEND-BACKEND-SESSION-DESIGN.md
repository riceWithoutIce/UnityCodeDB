# CodeDB 前后台职责与多客户端设计草案

日期：2026-10-29  
状态：`DESIGN_ALIGNED / P1_P2_FROZEN / REMAINING_PRINCIPLES_FROZEN / CONTRACT_DETAILS_PENDING / IMPLEMENTATION_NOT_STARTED`
源码核对基线：`3beb2c7ff35ce2159273a5f795b6f2e54ff427fb`，`poc.52`。

## 1. 问题与边界

人工报告：首次打开、Unity 挂机、Manager 重开及 Play -> Edit 前后，有较长的
unconfirmed / Starting / Ready 变化。恢复可见不代表稳定性和延迟已验收。截图
不能单独证明后台真的重启，也不能证明 MCP 查询正常。

目标：后台按项目持续服务，窗口快速取得可信状态，多个客户端共享重资源，后台
退出和资源数量均有边界。本文只讨论设计、记录源码差距，不授权生产改动、POC、
Unity/MCP、Test8 操作、提交或交付。“拟定”不代表现有实现已具备或已验收。

## 2. 已核实的基线

路径均相对 `com.rice.ai-codedb/`。

| 源码/文档 | 已核实内容 | 设计意义 |
|---|---|---|
| `Tools~/codedb-project-supervisor.mjs` 的 queueQuery / drainRequestQueue | 已有锁、owner epoch、按 key 合并；pending query 上限 16、maintenance 上限 1；queryRunning 使 query 串行 | 复用 authority；提高优先级不能绕过正在执行的慢 query，快读要有独立入口 |
| `Documentation~/v0.3.0-p1-supervisor-lifecycle.md` | Unity 已定位为薄生命周期客户端；后台跨 managed domain；最终 Editor 退出仍提交 authenticated shutdown | 外部客户端仍使用时保持后台，是需要迁移的行为，不是现有完成项 |
| `Editor/AICodedbEditorLifecycle.cs` | 已有 Editor lease、5 s heartbeat、reload 恢复 | 复用，不新增与窗口绑定的持久 lease |
| `Payload~/Generations/poc.52/wrapper/codedb-project-instance-worker.mjs` | 已有 MCP instance lifetime lease、generation lease；status/query 各自有时限 | 保留 ownership；不能把所有查询套进 observation 的 15 s 预算 |
| `Payload~/Generations/poc.52/coordinator/codedb-watch-coordinator.mjs` | 持有 Provider；providerQueryFlights 合并等价请求，providerQueryTail 串行执行 | 数据查询共享 Coordinator；全链路容量上限仍须覆盖入口核实 |
| `Documentation~/provider-installation-contract.md` | 版本化受验 Provider 二进制在机器范围分发 | 共享二进制不等于跨项目共享可变进程和索引 |

上述结构差距不能直接解释每次人工延迟；完整运行归因尚未完成。

## 3. 第一版收敛范围

第一版只承诺 **Unity Editor 在线时的 CodeDB 服务**。这是为了缩小开发、测试和
验收边界，不提前承担 headless 数据能力。

第一版允许的使用方式：

- Unity Editor 持有有效 Editor lease 时，Supervisor、Coordinator、Provider 和
  观察任务按项目共享。
- Manager 是查看和操作客户端；关闭/重开只影响窗口订阅，不创建新的后台副本。
- 多个 MCP 会话可以同时接入，但必须共享同项目的 Provider、watcher、索引和观察
  任务；每条 stdio 连接可能有薄适配进程，但不拥有自己的后台 authority。
- MCP 会话的连接可以暂时保留，但第一版不能让 MCP 单独维持 CodeDB 后台；后台服务
  资格仍由 Unity Editor lease 提供。
- Unity Play/Edit、编译或 managed-domain 变化只使托管连接和等待失效，恢复时重新
  Attach 原项目会话；不能因为这些事件自动复制实例或 generation。

第一版明确不承诺：

- Unity 完全关闭后仍可首次拉起 CodeDB 或继续提供代码查询；
- 没有 Editor lease 时刷新、重建或证明 Unity 相关 integration evidence；
- 将磁盘上的旧索引、快照或历史结果当作当前 Unity 状态；
- 为了兼容未来 headless 而增加第二套全局 daemon、项目身份算法或独立索引。

第一版的离线行为应是明确且有界的：外部请求返回 `EDITOR_OFFLINE`（或等价的
“需要打开 Unity”结果），不自动启动、不无限重试、不创建新的后台实例。Unity
最后一个 Editor lease 消失后，后台进入有界 drain 并停止；外部 MCP transport
进程不被 CodeDB 杀掉，但不能继续获得查询服务，直到 Unity 重新上线。Manager
订阅与这个停止规则分开。

这样后续增加无 Unity 查询时，主要扩展启动准入、使用者 lease、退出条件和数据
新鲜度/能力矩阵；项目单例、共享 Coordinator、快照、观察合并和单 writer 规则
保持不变。该后续能力仍需独立设计和验收，不能视为第一版的隐藏承诺。

## 4. 第一版生命周期状态矩阵

第一版对外组合状态按以下事件解释；`Starting` 只表示确有后台启动过程：

| 事件 | BackendState | Editor/服务资格 | 查询能力 | Observation |
|---|---|---|---|---|
| Unity 未打开，尚无 Editor lease | `Stopped` 或 `Unavailable` | offline | 快速返回 `EDITOR_OFFLINE` | 保留历史，当前不宣称 Ready |
| Unity 已上线，后台正在唯一启动 | `Starting` | online / starting | 返回进度或有界等待结果，不重复启动 | `Checking` 可并行，但不伪造 Ready |
| 后台已运行，观察尚未完成 | `Running` | online | 可按已发布能力提供服务 | `Checking` / 历史 Ready 分开显示 |
| 后台运行且证据有效 | `Running` | online | 可用 | `Ready` |
| 观察失败但后台仍运行 | `Running` 或 `Degraded` | online | 按能力矩阵决定 | `Unconfirmed`，保留失败原因和旧证据 |
| 最后 Editor lease 消失，后台收尾 | `Draining` | offline / closing | 返回 `EDITOR_OFFLINE`，不再接收新查询 | 当前证据不再续期 |
| 收尾完成 | `Stopped` | offline | 返回 `EDITOR_OFFLINE` | 历史结果保留但不作当前结论 |

Manager 重开、Play/Edit、编译和 managed-domain reload 都属于重新 Attach 或恢复托管
连接的事件，不得直接把 BackendState 改成 `Starting`。只有唯一启动裁决实际开始
时才进入 `Starting`。`ReadSnapshot` 在所有状态都应快速返回已发布事实；它不等待
后台启动，也不因为离线历史而自动拉起后台。

第一版的查询准入必须检查 Editor 服务资格。即使磁盘上有旧索引或旧 Ready，也只能
作为历史展示；查询、刷新和依赖 Unity 的操作在 offline/draining 时返回明确错误，
不把 `EDITOR_OFFLINE` 包装成普通超时或无限重试。

## 5. `ReadSnapshot` 最小契约

以下是第一版的逻辑字段，具体传输格式可以沿用现有 IPC/Manager 协议，不要求现在
新增一条消息通道：

```text
Snapshot {
  schemaVersion,
  projectIdentity,
  binding: { packageContract, runtimeContract, instanceId, generationId, activationEpoch },
  revision,
  snapshotPublishedAt,
  backend: { state, lifecycleId, observedAt, reason },
  editor: { serviceEligibility, lastLeaseObservedAt },
  observation: {
    state, operationId, acceptedEvidenceObservedAt, resultRevision, reason
  },
  refresh: { state, operationId, startedAt, deadlineAt, completedAt, failure },
  capabilities: {
    query, refresh, install, repair, upgrade, uninstall
  }
}
```

字段规则：

- `revision` 在项目会话内单调递增；同一 revision 的重复读取必须得到等价快照。
- `snapshotPublishedAt`、`backend.observedAt` 和 `observation.acceptedEvidenceObservedAt`
  各自表达不同时间，不能相互覆盖或用转发时间续期证据。
- `binding` 是发布围栏事实；Attach 不因读取快照创建 instance、generation 或
  activation epoch。没有有效绑定时只能返回原因和能力禁用状态。
- `backend.state` 只描述后台生命周期；`observation.state` 只描述集成证据；
  `capabilities` 表示对应操作是否允许，不能由 UI 自己推导。
- 每个 capability 至少包含 `state`、`reason` 和 `revision`；`state` 使用
  `available`、`starting`、`blocked`、`offline` 或 `stale` 之一。能力状态不能只用
  一个全局 Ready 布尔值替代。
- `refresh` 的 `failure` 可以与仍有效的 accepted Ready 同时存在。失败不会伪造
  成功，也不会仅因刷新开始就清空旧结论。
- 快照返回不得启动 PowerShell、执行同步进程探测、递归 hash、reconcile、Provider
  查询或卸载 preflight；不得等待这些工作完成。
- 慢订阅者只保留最新 revision；不会在内存中按更新次数无限积压快照。

调用规则：

| 调用 | 立即返回内容 | 是否允许启动慢工作 |
|---|---|---|
| `AttachClient` | 绑定结果、当前快照、必要时的启动票据 | 只能触发唯一异步启动裁决，不能等待其完成 |
| `ReadSnapshot` | 当前不可变快照 | 不允许 |
| `SubscribeSnapshot` | 当前快照和后续最新 revision | 不允许 |
| `RefreshIntegration` | 合并后的 operation id 和当前进度 | 允许进入共享 observation |
| 代码查询 | 结果，或明确的 `EDITOR_OFFLINE` / `BACKEND_STARTING` / `BACKEND_UNAVAILABLE`，并带 operation id（若存在） | 允许走既有 Coordinator，但不隐式启动第二套后台，也不长时间挂起等待启动 |

因此 Manager 重开时预期是 `AttachClient -> ReadSnapshot`，而不是重新执行一次完整
启动或 observation。这个契约先作为设计目标，性能时限和实际 IPC 字段需要在后续
接口冻结阶段单独确认。

## 6. 现有 IPC 的映射与差距

只读核对现有源码后，可以先复用这些字段：

| 目标字段 | 现有来源 | 当前判断 |
|---|---|---|
| `binding`、`lifecycleId`、`ownerEpoch`、`instanceId`、`generationId`、`activationEpoch` | Supervisor owner/state record 与 operational readiness | 可直接作为身份/发布围栏，但仍需统一成快照映射 |
| `backend.state`、原因、观察时间 | Supervisor `operational_readiness`，以及 Coordinator `provider_state` / `last_event` | 可组合，但不能让 wrapper 文本状态覆盖权威原值 |
| Editor 服务资格 | Coordinator `editor_demand`、`editor_session_count`，以及 Editor lease 扫描结果 | 有原始字段；v1 需要明确 offline 时的准入语义 |
| 查询/Provider 能力 | Coordinator `provider_state`、查询队列/共享计数和生命周期 id | 可作为能力依据；队列统计不能代替快照读取 |
| maintenance/refresh 进度 | Supervisor `operation`、`event_sequence`、`updated_at_utc` | 可映射到 `refresh`，但 operation 语义需和 observation 分开 |
| adapter/index freshness | Coordinator adapter 状态、snapshot id、错误和 build 时间 | 只能作为对应能力的证据，不得续期整体 Ready |

当前差距有三项：

1. wrapper 的 `getStatusText()` 会同步读取 lifecycle、Coordinator status、进程和文件
   状态，并把结果压成 `active / starting / unreachable / editor_offline` 文本；它不宜
   作为第一版 `ReadSnapshot` 的热路径。
2. Supervisor 查询队列仍由 `queryRunning` 串行控制；即使已有 query 优先级，慢查询
   仍可能阻塞后续请求。快照入口必须绕开该队列，或读取已发布内存/状态记录。
3. Coordinator 已有 Provider query 合并和串行 tail，但这只证明共享执行结构存在，
   还不能替代每客户端、每项目和订阅容量的准入规则。

因此当前建议是：先在现有 Supervisor/Coordinator authority 内定义一层**纯映射的
published snapshot**；不新增 daemon，不把 wrapper 文本改造成第二套状态机。字段
映射完成后，再单独设计 fast lane 和容量准入。

## 7. 严格身份与退出约定

第一版采用严格边界，旧数据不作为兜底路径：

- 旧 schema、旧字段组合、缺失的必需字段或无法验证的字段，返回明确的
  `INCOMPATIBLE_SCHEMA` / `BINDING_CONFLICT`；不按默认值、旧字段别名、文本推断或
  当前文件位置继续运行。
- `projectIdentity`、Package/runtime contract、instance、generation、activation
  epoch 和 owner epoch 必须完整匹配。任一不匹配都没有 Attach、查询或发布权限；不
  通过“同项目大致相同”“旧 identity 仍可用”或旧 active pointer 兜底。
- 旧 authority、旧 generation 或旧 owner 的晚到结果一律丢弃。它们不能覆盖新的
  snapshot、Ready 或 active pointer。
- 版本切换、回退和归档是显式 operation。新 authority 取得发布权后，旧 authority
  进入 `Draining -> Stopped`；旧 wrapper/transport 不得继续冒充当前服务。
- 归档保留只读历史、审计和必要的恢复证据，不代表旧运行实例继续在线；受有效 lease
  或回滚保护的数据不得被清理流程误删。
- 若严格校验失败且无法完成受控交接，默认结果是拒绝并退出当前 authority，不自动
  降级到旧字段、旧身份或另一套实例。错误必须可见、可定位、可重试于新的明确操作。

这条约定会牺牲一部分自动兼容和无感恢复，但能避免旧身份重新获得发布权、避免
并行后台不断累积，也使回退/归档后的运行状态可判定。后续若需要兼容旧客户端，必须
作为单独版本适配层设计和验收，不能偷偷加入本规则的兜底分支。

### 回退与归档的受控顺序

回退不是旧版本自动兜底，而是一次新的、可审计的 mutation：

1. 请求必须明确目标 generation/instance、期望当前 binding 和 operation key；目标
   必须是已验证且仍可恢复的不可变记录。
2. 取得项目 authority lock 后，先验证当前 owner epoch、lease 和 active pointer，
   再 fencing 当前 authority；旧 authority 进入 `Draining`，不再接受新查询或写入。
3. 旧 authority 完成有界 drain 后退出。旧 generation 的晚到结果、旧 lease 和旧
   wrapper 没有新目标的发布权。
4. 只有旧 authority 退出并完成绑定核对后，目标 generation 才能取得新的 owner epoch
   并发布 active pointer；新的 snapshot 从新的 binding 开始。
5. 目标启动或绑定验证失败时，结果是明确的 `STOPPED` / `FAULTED` / operation
   failure；不自动恢复刚退出的旧 authority，也不创建第三套实例。
6. 旧 generation 只有在没有有效 lease、未受 rollback 保护且历史证据已持久化后才可
   归档。归档记录只读，不能重新作为普通 Attach 的隐式候选。

该顺序牺牲故障时的自动可用性，换取身份、发布权和磁盘实例数量可证明地收敛。

## 8. 后台按项目唯一

**拟定：逻辑后台仅按既有 projectIdentity 唯一，不引入新身份算法。**

- Package/runtime contract hash 用于兼容性校验，不能作为再开一个后台的唯一键。
- instance、generation、activation/owner epoch 是绑定事实与发布围栏，不按客户端复制。
- 同项目不同 contract/selection 返回绑定冲突，由显式迁移处理，不并开第二个 authority。
- 普通 Attach 不创建 instance/generation，不修改 active pointer。
- Supervisor 承接逻辑 Project Session；不增加一个 Session daemon。Coordinator
  继续管理 Provider、watcher、索引和查询。
- 复用现有锁和 fencing；跨 Package/generation 的 authority 发现和锁范围须在接口
  阶段确认，不能假设现有所有入口已满足。
- 正常服务是一项目一套活动后台；显式升级可有单独受控、有界的交接，普通重连
  不得产生永久并行副本。

## 9. 职责分配

| 角色 | 负责 | 生命周期 |
|---|---|---|
| Manager 窗口 | 读快照、订阅、提交用户操作、取消自己的等待 | 窗口订阅，不算后台持久使用者 |
| Unity Editor 客户端 | Editor 会话身份、使用 lease、生命周期信号 | 属于 Editor 进程，跨 Manager 重开与 managed-domain 变化恢复原身份 |
| MCP transport 客户端 | 协议适配、客户端身份、使用 lease、转发查询 | 属于各自宿主连接；stdio 可能需要每连接一个薄 wrapper |
| Supervisor | 项目归属、绑定校验、快照、观察调度、操作准入、lease 汇总与退出 | 复用既有 authority，独立于窗口 |
| Observation worker | 异步收集并校验 integration evidence | 每项目一个有效共享 observation；慢工作不在快读链路 |
| Coordinator / Provider | 共享查询、watch/index、权威运行事实 | 既有后台 ownership；不解释 UI Checking |
| Materializer | 明确维护操作、确有必要的异步诊断 | 不进入 ReadSnapshot，不因显示窗口自动安装/修复 |

一项目一后台不等于只有一个进程。多个 MCP 薄适配可存在，但不能各自复制 Provider、
watcher、索引和实例；薄适配、连接数本身也需要上限。

## 10. 快读与慢工作

拟定入口名称仅用于表达职责，协议尚未冻结：

| 入口 | 规则 |
|---|---|
| ReadSnapshot / 订阅 | 有界读取不可变已发布数据，独立于慢工作队列 |
| AttachClient / heartbeat / detach | 校验真正使用者及绑定；必要时只触发唯一异步启动，立即返回快照/启动票据 |
| RefreshIntegration | 合并异步 observation，返回 operation/progress |
| 查询 / mutation | 查询走共享 Coordinator；维护单 writer，各自有界准入 |

快读不启动 PS，不做同步进程扫描、递归 hash、reconcile、health probe 或卸载检查，
也不排在这些任务后面。handler 同步开销和响应大小需受控，避免同一事件循环中的
同步重活阻塞“独立队列”。后台尚未起来时返回已知事实和进度，不等待完整启动。
Manager 只订阅读取；Unity/MCP 的使用 Attach 才可能请求后台恢复。

快照至少分别保存 snapshotPublishedAt、backendObservedAt、acceptedEvidenceObservedAt、
refreshStartedAt/CompletedAt。读取、转发、重发或磁盘恢复均不能给旧证据重新计时。
Supervisor 重启后磁盘快照只是历史线索，不能凭新发布时间或 PID 文本宣称存活。

## 11. 四个独立维度

| 维度 | 内容 |
|---|---|
| 后台运行事实 | Starting / Running / Degraded / Stopping / Stopped / Faulted；来源和原始时间 |
| 最后接受的集成结论 | 结论、project/contract/instance/epoch/revision、paired evidence、原始时间和有效性 |
| 刷新过程 | idle / queued / running / failed；operation、截止时间、失败原因 |
| 各操作能力 | query/install/repair/upgrade/uninstall 各自可用、禁用或待确认；对应 preflight revision |

拟定展示规则：

1. 刷新开始不清空仍有效的 Ready；刷新失败或单个等待取消也不自动覆盖它，但必须
   保留真实失败信息，不能当作刷新成功。
2. 已确认故障、selection/contract 变化或 epoch 失效，立即使相关旧证据失去当前
   适用性，不等待 freshness 到期。
3. 旧证据到期且没有新合格证据则显示集成未确认/过期。缓存发布时间或普通 heartbeat
   不能续期 paired Ready；不得靠延长 freshness 掩盖问题。
4. Starting 必须来自真实启动事实；窗口初始化、观察失败、reload 本身不能推导它。
5. Running 不独自证明集成 Ready；集成未确认也不独自证明后台停止。可以显示
   “后台运行中；集成检查未确认”，避免混成一个状态。

日常健康事实应通过轻量权威通道持续更新；完整 integration 检查的启动/配置变化/
周期触发另行设计。减少重检查不等于伪造当前 Ready；当前 30 s evidence 门槛在
另行对齐前保持不变。

拟将重型 UninstallPreflight 从普通快读和日常运行展示中拆出。未知/过期时卸载保持
禁用或待检查；执行前必须在对应 authority 下确认当前 preflight、精确 revision 和
lease，处理检查与执行间的变化，不符即拒绝。这是待冻结的安全契约，不能削弱既有
卸载 ownership 或外部客户端保护。

## 12. 多会话如何共享

```mermaid
flowchart LR
    E[Unity Editor 使用 lease] --> S[现有 Supervisor：项目归属与快照]
    M[Manager 窗口订阅] --> S
    A[MCP 会话 A 薄适配] --> C[同项目 Coordinator：共享有界查询]
    B[MCP 会话 B 薄适配] --> C
    A -.使用 lease / 状态.-> S
    B -.使用 lease / 状态.-> S
    S --> O[一个共享 observation]
    S --> W[一个维护 writer]
    S --> C
    C --> P[同项目 Provider / watcher / 索引]
```

图为逻辑职责；lease 的文件/IPC 路由待冻结，不代表已有新增通道。

| 资源/请求 | 拟定规则 |
|---|---|
| 重复 Attach | 同使用者幂等续接；重连不持续留下持久身份 |
| 订阅 | 有数目上限；慢消费者只保留最新 revision，不堆积更新 |
| Observation | 一个有效共享工作；同绑定合并；失效绑定晚到结果无发布权 |
| 查询 | 等价、同绑定且同数据 revision 的并发请求可合并；不同请求有界排队，不改变既有一致性语义 |
| 单客户端取消 | 只结束自己的等待，不取消他人共享工作；无人等待的处理按工作类型另定 |
| Mutation | 一个 active writer；有界 pending；operation key + 规范化 payload + expected revision 判重 |
| 同 key 不同 payload | 明确拒绝冲突，不串结果或偷偷再执行 |
| 完成后的重试 | 返回保留结果；记录到期或结果未知时核实当前事实/revision，不盲目重复破坏性操作 |
| 洪泛/慢请求 | 每客户端 inflight、项目总队列、请求/结果字节和等待时间均受限，超限明确 BUSY/限流 |
| 公平性 | 单个客户端不能占满全部配额；维护不能被持续查询永久饿死；快读不参与慢队列竞争 |

共享 observation 自己持有绝对预算，调用者加入不能重置。单个客户端离开不使其他
客户端的观察失效；owner epoch、绑定、revision 才决定发布权。

## 13. 生命周期草案

| 事件 | 拟定行为 |
|---|---|
| Manager 关闭/重开 | 仅释放/恢复订阅；Editor lease 保持；复用快照，不新建后台、实例或检查任务 |
| Play/Edit、编译、reload | 处理托管连接/等待失效，恢复同一 Editor 身份；不因事件本身重启后台，不保证故障后台 epoch 不变 |
| 一个 MCP 离开 | 释放自身连接；不影响仍在线的 Unity 服务 |
| 最后 Editor 退出但 MCP 仍在 | 第一版进入有界 drain 并停止后台；MCP 保留连接但收到 `EDITOR_OFFLINE`，不提供查询 |
| Unity 重新上线 | 重新取得 Editor lease，按项目唯一规则恢复原会话或进行唯一启动裁决 |
| 所有使用者离开 | 在 Unity 在线期间进入有界 grace；重新加入可复用尚存后台，随后安全 drain 和受认证停止 |
| 异常退出/恢复 | 依既有身份/lease 判断；恢复有退避、次数/时间窗上限，不能无限重启或自动新增实例 |

退出前需确认 Unity 服务 lease 已失效、维护已安全收尾，实例/generation 的保护
条件没有被绕过。cleanup 不应成为永久不退出的理由；超时记录并延期回收，不误杀
外部 MCP transport 进程或删除仍受有效 lease 保护的数据。

后续版本再决策：无 Unity 时外部 MCP 能否首次启动已安装后台、哪些索引可以独立
更新、无人使用时的长期保活策略。第一版的最终 Editor shutdown 仍需按上述规则
实现和验证，不能把此草案当作已实现的 headless 承诺。

## 14. 防止无限增加

| 范围 | 必须控制 |
|---|---|
| 每客户端 | transport、inflight、请求大小、排队占用、订阅、超时 |
| 每项目 | 后台归属、Provider/索引、observation、mutation、查询队列、客户端数、恢复次数 |
| 磁盘 | instance/generation 保留量、操作历史、失效 lease、日志/缓存字节和保留期 |
| 整机多项目 | 后台总量、总进程/内存/磁盘；每项目上限不等于整机硬上限 |

会话增加不创建 generation/实例。显式升级的历史保留另有策略；active、rollback、
有效 lease 保护的数据不得为凑配额被删除，容量不足应拒绝新增。清理也不授权删除
历史验收证据或用户配置。

先保障同项目增加会话时重资源不复制。任意数量项目间的严格整机总配额，需要跨
项目原子准入；单项目 Supervisor 不能独自提供。是否需要机器级裁决单独评估，
当前不引入全局 daemon，不承诺未实现的整机硬上限。

具体客户端数、队列数、TTL、磁盘限额、grace、恢复预算待定。现有 1500 ms 连接
子时限、15000 ms observation 总预算、10 s cadence、30 s freshness、5 s heartbeat
是对照基线，不是快读延迟目标。快读目标须独立约定，测冷/热读、并发、慢工作占用
和故障情形；当前没有性能 PASS。

## 15. 方案筛选（technology-selection）

证据来源为上述源码、生命周期/队列/Provider 分发文档和仓库 .gitignore。当前未选
新外部依赖，因此不涉及外部项目下载或接入；比较三种架构路径。

| 方案 | 环境/成熟度/分发 | 存储、隔离和维护 | 职责边界与基线收益 | 建议 |
|---|---|---|---|---|
| A 继续 timeout/cache 局部补丁 | 既有 Windows Unity/Node/PS Package | 延续数据边界，但跨层条件继续增加 | 可修单点，未切断快读与慢任务、窗口与后台的耦合 | 不作主线 |
| B 现有 Supervisor/Coordinator 内重划职责 | 沿用组件/分发，新行为待验 | 不新加运行根/服务安装；协议兼容及迁移待设计 | 直接处理快读和资源归属，保留 trust/fencing | 建议进入接口规划 |
| C 新建机器级全局 daemon | 新安装/自启动/升级支持未知 | 新全局状态、跨项目故障域和维护成本 | 或能提供跨项目准入，不能独自解决证据/快读问题 | DEFER |

| Gate | A | B | C |
|---|---|---|---|
| 目标环境支持 | PASS：沿用组件 | PASS：沿用组件，新流程运行效果 UNKNOWN | UNKNOWN |
| 支持的分发/构建路径 | PASS：既有 Package | PASS：沿用 Package，协议兼容待设计 | UNKNOWN |
| 生成数据边界 | PASS：不新增根 | PASS：限定既有项目 runtime/版本化 machine binary 根，retention UNKNOWN | UNKNOWN |
| ignore/隔离 | PASS：沿用边界 | PASS：设计不新增根；消费项目隔离实施时仍须核实，仓库 ignore 不可代替 | UNKNOWN |
| 网络/凭据/文件副作用 | UNKNOWN：按补丁评估 | UNKNOWN：退出/租约迁移需证明，无新增下载/注册 | UNKNOWN |
| 可重复安装/刷新/验证/移除 | PASS：仅既有流程 | UNKNOWN：新版回滚、移除和兼容待设计 | UNKNOWN |
| 清晰集成边界 | FAIL：作为主线仍耦合 | PASS：逻辑职责已划分，协议未冻结 | UNKNOWN |
| 相对基线优势 | UNKNOWN：局部收益 | PASS：结构优势假设明确，性能/资源收益 UNKNOWN | UNKNOWN |

决定：**建议 B 进入集成规划**。PASS 仅覆盖可复用基线和拟定边界；不关闭未知项，
不等于 POC/实现批准。A 保留必要安全修复，C 当前无必要性证据，延期。

## 16. 后续冻结与验收目标

1. 快读在慢 observation/查询/维护占用时仍满足独立时限，不触发 PS。
2. 重开、挂机、Play/Edit 不因观察者变化创建副本，不无依据显示 Starting。
3. 真实多 MCP 共享重资源；一个断开不伤害另一个；Editor 退出尊重其他使用者。
4. contract/selection 冲突明确拒绝；启动竞争只有合法 owner；晚到结果不发布。
5. 原始合格 evidence 决定 freshness；刷新不清空仍有效结果，故障/过期及时降级。
6. 破坏性操作重验 revision/lease/preflight；幂等不串结果、不重复写。
7. 队列/订阅/客户端/历史/磁盘超额明确拒绝；重连取消后资源收敛，公平性可验证。
8. 旧客户端兼容、异常退出、grace、恢复封顶、升级交接及回滚单独证明。

这些均是待冻结的目标，尚无实现或运行 PASS。下一步先对齐使用者身份与生命周期，
再确定消息契约、状态展示、数值预算和最小迁移切片。

## 17. 建议的最小实现顺序

本节只是已冻结方向下的规划，不授权开始生产实现：

### Slice A：严格契约与身份准入

- 固定 snapshot schema、必需字段和拒绝码。
- 将 project/contract/instance/generation/epoch 校验集中到一个 authority gate。
- 清除旧字段、旧 identity 和旧 active pointer 的隐式兜底路径。
- 只验证拒绝、fencing、晚到结果丢弃和旧 authority 退出；不改变 Manager 展示路径。

Slice A 的候选判定表：

| 输入情况 | 结果 | 允许的副作用 |
|---|---|---|
| schema 完整且 binding/epoch 全部匹配 | `ACCEPTED` | 继续当前请求或发布 |
| schema 过旧、缺失必需字段或字段无法验证 | `INCOMPATIBLE_SCHEMA` | 记录原因；不 Attach、不启动、不发布 |
| project/contract/instance/generation 不匹配 | `BINDING_CONFLICT` | 不切换 active pointer；等待显式迁移 |
| owner epoch 不匹配 | `OWNER_EPOCH_INVALIDATED` | 丢弃请求或结果；旧 owner 不得继续发布 |
| 结果 revision 落后于已发布 revision | `LATE_RESULT_DISCARDED` | 记录事件；不覆盖快照、Ready 或 active pointer |
| 当前 authority 已进入 draining/stopped | `AUTHORITY_RETIRING` | 拒绝新工作；只允许有界收尾 |

这些拒绝是入口无关的：Manager、MCP wrapper、Supervisor、Coordinator 和后台 worker
不能各自定义一套“尽量兼容”的分支。严格失败只允许停止 CodeDB 自己拥有的
authority/worker；不得向不属于本项目的外部 MCP transport、Unity 或其他进程发送
终止信号。

### Slice B：Published Snapshot 投影

- 从现有 Supervisor/Coordinator 权威状态生成不可变 snapshot。
- 保留 binding、backend、Editor 资格、observation、refresh、capabilities 和时间戳。
- 先让 Manager 读取投影，旧状态文本暂时只作为诊断，不再作为权威状态源。
- 验收重点是字段身份、revision 单调和旧结果不能发布。

Slice B 的字段来源和发布规则：

| 快照部分 | 权威来源 | 投影要求 |
|---|---|---|
| `projectIdentity` / `binding` | Supervisor owner/state record、当前 selected instance/generation | 必须通过 Slice A gate；缺失或冲突时发布拒绝原因，不猜测替代值 |
| `backend` | Supervisor operational readiness + Coordinator authenticated status | 只使用同 lifecycle/owner epoch 的响应；不得从 wrapper 文本反推 |
| `editor.serviceEligibility` | Supervisor 已验证的 Editor lease 汇总 | 由内部事实记录 revision；Coordinator demand 不能代替有效 lease |
| `observation` | observation worker 的 accepted result、revision 和原始 evidence 时间 | 没有合格结果就保持 `None/Unconfirmed`，不拿 backend Ready 填充 |
| `refresh` | Supervisor 共享 observation 调度记录 | 独立内部 revision；不混入全部维护 operation，进度与 accepted 结论分开 |
| `capabilities` | 各能力 owner 的适用结果与 Supervisor 统一 gate | owner 提供结果；gate 只进一步限制，UI 不自行拼接允许条件 |

一次发布必须按以下顺序完成：

1. 在同一 authority 下读取/锁定当前 binding、owner epoch、lifecycle id 和各来源
   revision；任何来源不匹配就拒绝本次组装。
2. 读取已发布的 Supervisor/Coordinator/observation 结果；不得为补齐字段启动慢
   查询、Provider、PowerShell、递归 hash 或 preflight。
3. 以同一组 binding 和 source revisions 组装完整不可变对象，计算 capability 状态，
   写入 `snapshotPublishedAt`，但保留每个来源的原始 observed/evidence 时间。
4. 通过一致性校验后，由 Supervisor 单调递增 `snapshot.revision`，原子替换当前
   published snapshot；不得先发布半成品再补字段。
5. 只广播最新 revision。慢订阅者重新读取当前快照，不回放无限事件队列。

当前 binding 完整且可验证时，启动/来源缺失按完整 schema 发布实际状态；绑定冲突或
无法验证时返回错误 envelope。`Unavailable` 和 `BINDING_CONFLICT` 不作为 backend
状态。不借用旧 binding 或把旧 observation 重新标成当前有效；旧 authority 在校验
失败后没有发布资格。

### Slice C：ReadSnapshot Fast Lane

- 建立不经过慢 query/maintenance 队列的读取入口。
- 读取只访问已发布内存/受控状态记录，不启动 PS、Provider、递归 hash 或 preflight。
- 后台启动、observation 和查询继续使用各自的异步路径。
- 在冷读、热读、慢 observation、慢查询和 backend starting 情况下测量时限。

Slice C 的隔离规则：

- `ReadSnapshot` 使用已认证的 `snapshot` 请求/投影路径，直接读取 Supervisor 当前
  immutable snapshot；不得调用 `queueQuery`、`queueMaintenance` 或等待
  `queryRunning` 变为 false。是否复用现有 pipe 由接口设计决定，但 handler 必须
  保持 O(1) 级别，不能在同一事件循环中同步做重活。
- 快照只允许从当前 owner epoch 的内存发布指针读取。进程刚启动、没有可验证的当前
  snapshot 时，返回结构完整的 `SNAPSHOT_UNAVAILABLE` / `STARTING`；不能为了响应快
  而把任意旧磁盘 state 当作当前快照。
- 读取返回 immutable 对象或等价的不可变序列化结果；读取不会递增 snapshot revision，
  不续期任何 evidence，也不改变 backend/observation/capability 状态。
- 响应大小、并发读取数和订阅数受限；超限返回明确 `BUSY`，不得排队等待慢任务释放。
  订阅只保留最新 revision，断线重连重新读取当前快照。
- 客户端取消只结束本次读取或订阅，不触发 backend、observation、query 或 maintenance
  的取消；服务端不得为每个窗口复制一份后台快照。

Fast Lane 的最小观测指标：`request_received_at`、`response_sent_at`、snapshot revision、
是否发生 queue wait、是否启动外部进程、响应字节数和拒绝原因。性能目标先作为待测
工程目标，不把现有 1500 ms 连接预算或 2 s status IPC timeout 直接当作快读 SLA。

Slice C 的验收场景：

1. 人为保持 observation 或 Provider query 长时间运行，连续读取仍能返回同一或更新的
   immutable snapshot，且记录 `queue_wait=0`。
2. Manager 关闭/重开、Play/Edit 和 domain reload 期间读取不会创建 Supervisor、
   Coordinator、Provider、instance 或 generation。
3. backend `Starting`、`Draining`、`Stopped`、binding 冲突和旧 revision 情况均能
   快速返回对应状态，不被包装成普通超时。
4. 快照读取不会启动 PowerShell、Provider 请求、递归 hash、reconcile 或
   UninstallPreflight；失败时只报告当前已发布事实和原因。

### Slice D：多客户端与容量准入

- 增加真正使用者 lease 与 Manager 订阅的分离。
- 合并相同 observation，限制每客户端 inflight、项目队列、订阅和结果大小。
- 保证一个客户端取消或断开不影响其他客户端；超额返回明确 `BUSY`。
- 暂不加入无 Unity 查询，也不引入机器级全局 daemon。

Slice D 的身份和配额规则：

| 对象 | 是否维持后台 | 断开影响 | 必须限制 |
|---|---|---|---|
| Unity Editor lease | 是，第一版唯一服务资格 | lease 失效触发后台 drain 判定 | 每项目有效 Editor lease 数、心跳和失效扫描 |
| MCP 使用者 lease | 第一版不单独维持后台，但可记录已绑定会话 | 只结束该会话；Unity 在线时不影响其他客户端 | 每客户端连接、inflight、请求字节、等待时间 |
| Manager view subscription | 否 | 只移除订阅 | 每项目订阅数、发送队列和最大快照大小 |
| Observation waiter | 否；共享 operation 才可能被 Editor 服务执行 | 只结束自己的等待，不取消共享 operation | 每 operation 等待者、超时和结果保留 |

并发处理规则：

- 相同 project binding、相同观察输入和仍有效的 observation revision 只能有一个 active
  observation；后续请求加入已有 operation，不能各自启动 materializer 或 classifier。
- 不同 binding、不同 expected revision 或不同 payload 不得强行合并；按严格 gate
  返回 `BINDING_CONFLICT` 或 `OPERATION_CONFLICT`。
- MCP 查询可以共享 Coordinator 的等价 Provider flight，但每个客户端仍受 inflight
  和结果大小限制；共享结果不能绕过调用者的取消、权限和 revision 校验。
- mutation 采用单 writer：规范化 `operationKey + payload + expectedRevision`。同 key
  同 payload 返回原 operation；同 key 不同 payload 返回 `OPERATION_CONFLICT`。
- 客户端取消不会终止其他等待者使用的 observation/query/mutation。没有等待者时，
  是否取消共享工作按操作类型决定；破坏性 mutation 默认继续到明确终态或进入安全
  停止，不因窗口关闭而中断。
- 订阅发送失败只移除该订阅；不能触发后台退出、active pointer 变化或旧 authority
  恢复。

配额耗尽时的结果必须可解释：

```text
BUSY {
  scope: client | project | subscription | operation,
  reason,
  retryAfterMs: optional,
  currentRevision: optional
}
```

第一版不在本切片内冻结具体数值。冻结前需要用真实 Unity/MCP 运行测量客户端数、
查询耗时、Provider 内存、快照大小、订阅发送和 observation 等待者占用；不能直接把
现有 `MAX_PENDING_QUERY_REQUESTS=16` 或 maintenance=1 当作完整产品配额。

Slice D 验收重点：

1. 两个 MCP 会话和一个 Manager 同时存在时，只保留一套同项目重资源和一个共享
   observation；订阅关闭不改变后台状态。
2. 一个客户端取消/断开后，另一个客户端的查询或 observation 结果仍可正常发布。
3. 相同 operation key 幂等返回；不同 payload 不串结果、不重复写。
4. 达到客户端、项目或订阅配额时返回结构化 `BUSY`，不隐式新建后台、generation
   或 transport。
5. Unity lease 失效后，按第一版规则 drain/stop；保留的 MCP transport 不获得离线
   查询能力，也不能阻止旧 authority 收尾。

### Slice E：显式回退与归档

- 只接受带目标 binding、expected revision 和 operation key 的回退请求。
- 按既定 fencing、旧 authority 退出、新 owner epoch 发布顺序执行。
- 归档只读历史与证据；目标启动失败不复活旧 authority。
- 这是破坏性生命周期操作，应在前述切片稳定后单独授权和验收。

Slice E 的开始条件和停止规则：

**开始前必须满足：**

- Slice A 的严格 gate、Slice B 的完整 snapshot 和 Slice C 的快照读取已经形成可归因
  的稳定快照；Slice D 的 lease/operation 规则至少通过 source/isolated 验证。
- 回退目标的 generation/instance manifest、contract、owner identity、恢复路径和
  历史证据已验证；目标不能只是目录存在或旧 active pointer 指向。
- 当前项目没有未决的冲突 mutation、无法解释的 active lease、未收尾的破坏性操作，
  且可以保存当前 binding、snapshot 和 operation history。
- 请求包含授权的 `operationKey`、`expectedRevision`、当前 binding 和明确目标；不接收
  “恢复到上次可用”或“自动选择旧版本”这类模糊指令。

**执行中必须：**

- 先在项目 authority lock 下重新读取并严格校验当前 snapshot/revision、owner epoch、
  lease 和 active pointer；校验失败立即返回 `STALE_OPERATION` 或 `BINDING_CONFLICT`，
  不 fencing 当前 authority。
- fencing 后只允许当前 owner 完成有界 drain；超时进入明确 `DRAIN_TIMEOUT`，不启动
  第二套并行 authority，不向外部 MCP/Unity 进程发送终止信号。
- 旧 authority 停止、历史证据持久化和目标 binding 验证完成前，不发布新 active pointer。
- 目标取得新 owner epoch 后，重新生成完整 snapshot；旧 revision、旧 Ready 和旧
  wrapper 没有新目标的发布权。

**失败结果：**

```text
ROLLBACK_FAILED {
  code: STALE_OPERATION | BINDING_CONFLICT | DRAIN_TIMEOUT |
        TARGET_INVALID | TARGET_START_FAILED | PUBLISH_FAILED,
  currentSnapshotRevision,
  oldAuthorityState,
  targetState,
  recoveryAction: explicit_new_operation
}
```

失败后保持 `STOPPED` / `FAULTED` 或已知的旧 authority 收尾状态；不能自动回到旧
字段、旧 identity、旧 active pointer，也不能创建第三套后台。归档只能在 operation
终态、无有效 lease、无 rollback 保护且历史证据完整后执行；归档产物只读并带原始
binding/revision/时间，不参与普通运行准入。

每个切片都要分别报告 source/isolated、Unity/runtime、MCP/consumer、性能和 release
证据；前一个切片未形成稳定快照时，不进入下一个切片的实现或审核。

## 18. P1 Review Disposition（已冻结）

本节是 2026-10-29 设计审查后的冻结决定；若前文存在相同主题的宽泛表述，以本节
为准。它不授权实现或运行操作。

### P1-1：单一发布权，事实分层

- Supervisor 是唯一的 `PublishedSnapshot`、snapshot revision、项目生命周期和
  authority gate 发布者。
- Coordinator 只提供经过认证的 backend/Provider 运行事实；不能直接发布 UI 状态或
  覆盖 snapshot。
- Observation worker 只发布带原始时间和 revision 的 integration evidence；不能
  直接改变 Ready、capability 或 active pointer。
- Install/Repair/Upgrade/Uninstall 的 preflight 和允许条件由对应 operation owner
  计算。此前“统一 capability evaluator”仅表示统一输出格式和汇总入口，不表示一个
  组件拥有全部操作规则；Supervisor 只汇总已验证的 capability 结果。
- Manager、wrapper 和 UI 只能读取 snapshot，不能自行拼接后台状态或 capability。

### P1-2：请求拒绝与 authority 失效分离

- 客户端 schema 过旧、binding 不匹配、revision 过期、payload 冲突等属于当前请求
  的拒绝，只返回 `INCOMPATIBLE_SCHEMA`、`BINDING_CONFLICT`、`STALE_OPERATION` 或
  `OPERATION_CONFLICT`；健康的当前 authority 继续运行。
- 只有当前 authority 自身无法验证 project identity、owner lock、owner epoch、
  active pointer 或持久发布状态时，才进入 `Faulted -> Draining -> Stopped`，并撤销
  自己的发布权。
- 新候选或旧 authority 的身份冲突不能 fencing 一个仍健康的当前 owner；也不能因
  一条错误请求停止 Unity、外部 MCP transport 或其他不属于 CodeDB 的进程。
- authority 失效后的恢复必须是新的、明确绑定的 operation；不自动切回旧字段、旧
  identity 或旧 active pointer。

### P1-3：最后 Editor lease 的有界收尾

- 最后一个 Editor lease 消失时，当前 authority 进入 `Draining`，立即停止新查询、
  新 observation、刷新和 mutation 的准入，并向 MCP 返回 `EDITOR_OFFLINE`。
- 已准入的只读查询可以在 drain budget 内完成；超过预算即结束并返回明确的离线/收尾
  错误，不无限等待。
- 已准入的 mutation 只允许完成当前原子阶段并写入明确终态；不得在 drain 期间开始
  下一项副作用。无法安全完成时返回 `DRAIN_TIMEOUT` 或 operation failure，并保留
  可恢复记录。
- Editor 在最终停止前以相同 project binding 重新上线，可以取消 drain 并恢复当前
  authority；已经 `Stopped` 后必须按唯一启动裁决重新建立 owner，不能复活旧 owner。
- MCP transport 进程始终不由 CodeDB 终止；在 Unity 离线期间只保留连接和错误反馈，
  不获得第一版查询服务。

### P1-4：项目唯一锁独立于 Package/generation

- 项目唯一的 authority locator、lock、owner record 和 active pointer 必须位于由既有
  `projectIdentity` 确定的项目级控制根，不随 Package、runtime contract、instance
  或 generation 改变。
- Attach、start、query、mutation、rollback 和 archive 的所有入口必须先解析同一个
  项目级控制根，再读取/竞争同一把 authority lock；候选 Package 不能在自己的目录
  另开一把等价锁。
- contract/selection 不匹配只产生 `BINDING_CONFLICT`，不产生第二个 Supervisor、
  Coordinator、Provider、index 或 generation。
- Slice A 在实现前必须冻结控制根定位、锁竞争、owner fencing 和跨 Package/generation
  发现路径的设计、入口清单与验证方法；实现后提供实际调用关系和隔离测试证据。运行时
  无法验证唯一 authority 时拒绝启动，不以“不同 runtime 路径”作为回避。

## 19. P2 Review Disposition（已冻结）

本节是 P2 审查后的冻结决定；它补充并服从第 18 节的 P1 规则，不授权实现或运行
操作。

### P2-1：规范状态词汇

- `BackendState` 只使用：`Starting | Running | Degraded | Draining | Stopped | Faulted`。
  `Stopping` 不再作为并列状态；停止过程统一表达为 `Draining`。`Unavailable` 不属于
  BackendState，作为 capability/service eligibility 的原因或结果。
- `ObservationState` 只使用：`None | Checking | Ready | Unconfirmed | Stale`。
- `EditorServiceEligibility` 第一版只使用：`Online | Offline | Unknown`；没有有效
  Editor lease 时为 `Offline`，无法验证 lease/控制根时为 `Unknown`，不能猜成 `Online`。
- `CapabilityState` 只使用：`Available | Starting | Blocked | Offline | Stale`，并且
  必须带 `reason` 和对应 revision。
- Supervisor 负责把这些规范字段组合进 snapshot；wrapper 文本和 Manager UI 不得
  自行把 `Offline`、`Unconfirmed` 或查询超时翻译成 `Starting`。
- `Starting` 只有在有唯一、可验证的后台启动 operation 时才能出现；观察开始、窗口
  重开、Play/Edit、reload 或普通 IPC 超时都不能产生 `Starting`。

### P2-2：Published Snapshot 一致性协议

- Supervisor 是唯一 snapshot publisher；Coordinator、observation 和 operation owner
  发布各自带 `sourceRevision`、`observedAt`、binding、lifecycle id 和 owner epoch 的
  source fact。
- Supervisor 组装前捕获一组 source fact，组装后再次验证 binding、epoch 和各
  `sourceRevision` 未变化；不一致就放弃本次组装，不发布半成品。
- source 在组装期间变化时，保留上一份完整 snapshot，记录
  `SNAPSHOT_SOURCE_CHANGED`，并由已有 coalescing 机制进行一次有界的后续组装；不得
  无限重试或让 `ReadSnapshot` 等待组装。
- 不要求不同进程的 observedAt 完全相同。snapshot 必须保留各来源原始时间，并明确
  表示它们属于同一 binding/owner epoch；不能把 `snapshotPublishedAt` 当作 evidence
  或 backend 事实时间。
- 来源缺失、身份不匹配或超出 freshness 时，发布结构完整的降级/不可用 snapshot，
  或保留上一份完整 snapshot 并标注 refresh/source failure；不能填默认值、旧字段或
  未验证的磁盘数据。
- `ReadSnapshot` 只读取当前已发布指针；它不执行组装、重读来源或触发重试。快照
  组装失败不会阻塞快读，也不会递增 revision。

### P2-3：Observation 与 operation preflight 解耦

- Observation worker 只负责收集和验证 integration evidence，包括必要的有限 fallback；
  它不执行 Install/Repair/Upgrade/Uninstall 的 action preflight，也不直接改变 Ready、
  capability 或 active pointer。
- 每种 operation 有自己的 preflight/authorization owner，使用当前 snapshot、lease、
  expected revision 和 operation-specific evidence；未知或过期时只禁用该操作。
- `UninstallPreflight` 只在卸载准入或明确的卸载复核中执行，不进入 `ReadSnapshot`、
  普通 heartbeat 或日常 observation。
- Supervisor 只负责接收带 identity/revision 的结果、执行统一 gate 并发布 snapshot；
  它不代替 worker 重新解释 Provider 或文件证据。
- observation 失败不会自动清空仍有效的 Ready；operation preflight 失败也不能把
  整个后台改成 `Starting`，只影响对应 capability。

### P2-4：第一版容量边界

- 第一版冻结**项目级硬边界**：一个 projectIdentity 只能有一个活动 authority；客户端、
  inflight、observation waiter、mutation、订阅、请求/结果字节和历史记录都必须有上限。
- 每客户端和每项目的上限分别计算；同项目多个客户端不能通过各自配额相加绕过项目上限。
- 超限统一返回结构化 `BUSY`，不得隐式启动第二套 authority、generation、Provider、
  index 或 transport，也不得通过无限重试绕过配额。
- 具体数值必须在 Slice D 实现前由受控 Unity/MCP 测量冻结；现有 query=16、maintenance=1
  只作为源码基线，不自动成为产品配额。
- 第一版暂不承诺跨多个项目的机器级全局硬上限；这列为后续独立能力。即使没有全局
  裁决者，单项目边界也必须先能阻止同一项目无限增加后台和重资源。
- 历史证据、active/rollback 保护和有效 lease 引用不能为满足配额被删除；容量不足时
  拒绝新的创建或 mutation，并保留可解释原因。

## 20. 实施准备门槛

当前状态：`DESIGN_ALIGNED / P1_P2_FROZEN / IMPLEMENTATION_PREPARATION_READY /
IMPLEMENTATION_NOT_STARTED`。本节是进入 Slice A 实现前的准备清单，不授权修改生产代码。

| 准备项 | 状态 | 进入实现前必须产出 |
|---|---|---|
| 项目级 authority control root | `MIGRATION_POLICY_BUDGET_FROZEN / EXECUTION_DETAILS_PENDING` | 入口清单与预算已形成；剩余具体项见第 43 节及 Slice A 实施准备卡，实际接入证明在实现后提交 |
| Snapshot wire schema | `SNAPSHOT_DRAFT_ALIGNED / IDENTITY_REFINEMENTS_FROZEN` | 设计 schema/样例已形成；生产 artifact 绑定属于获授权实施交付 |
| Authority gate | `DESIGN_READY` | project/contract/instance/generation/epoch 的单一校验顺序和请求拒绝/authority 失效分支 |
| Snapshot publisher | `DESIGN_READY` | Supervisor 单一发布权、source fact 输入格式、revision 单调和晚到结果规则 |
| Source revision protocol | `SOURCE_CONTENT_FROZEN / PUBLICATION_CONTENT_FROZEN / DESIGN_ARTIFACT_CHECK_PASS` | 来源/登记/提交设计已形成；真实 gate/恢复验证属于实施后证据 |
| Editor lease drain | `BLOCKED` | drain budget、准入关闭点、in-flight query/mutation 的安全终态和重连窗口 |
| Slice D quotas | `BLOCKED` | 每客户端/项目/订阅/operation/history 的上限和 `BUSY` 行为 |
| Slice A validation | `DESIGN_READY` | 只读 source/isolated 场景、拒绝/fencing/late-result 证据格式 |
| Unity/MCP/runtime acceptance | `NOT_RUN` | 保持独立，不得用设计或静态证据代替人工运行验收 |

Slice A 只有在前五项（control root、wire schema、authority gate、publisher、source
revision）形成可审阅的稳定快照后，才可以进入生产实现。Editor drain 和 Slice D
配额可以在后续切片实现，但必须在各自切片开始前冻结；它们不能通过默认值、无限重试
或旧字段兼容来绕过。

第一张实施任务卡应只覆盖 Slice A：不切换 Manager 展示、不引入 Fast Lane、不改变
Unity/MCP 真实生命周期，只建立严格校验和拒绝/发布围栏。Coder 完成后需提供稳定
快照、Base/Head SHA 和边界证据，才能进入只读复审。

## 21. 实施准备项原则对齐（已冻结）

以下五项原则已对齐；它们冻结方向，不等于对应的具体实现工件已经完成。

### 21.1 项目级 control root

- control root 必须由既有 `projectIdentity` 确定，且独立于 Package、runtime contract、
  instance 和 generation。
- lock、owner record、published snapshot、active pointer 和 operation history 的
  所有入口都先解析这一 control root；不能按调用者当前目录选择另一套根。
- 不能读取到旧根、候选根或多个根时，不做猜测和 fallback，返回明确冲突/不可用结果。
- 具体路径、迁移已有 runtime 文件的方式和跨入口发现证明，列为 Slice A 前的正式工件。

### 21.2 Snapshot wire schema

- 第一版使用严格 schema version；必需字段、枚举、时间戳、binding、source revision、
  capability 和拒绝码都必须显式存在。
- 缺字段、旧版本、未知关键枚举或无法验证的值直接返回 `INCOMPATIBLE_SCHEMA`，不按
  默认值、旧字段别名或文本状态继续处理。
- schema 同时约束 Supervisor snapshot、source fact、operation result 和客户端响应；
  不允许每个入口定义自己的兼容形状。
- 具体 wire 格式、字段类型、大小上限和版本升级规则，列为 Slice A 前的正式工件。

### 21.3 Source revision protocol

- Coordinator、observation worker 和 operation owner 各自维护单调的 `sourceRevision`；
  不要求不同来源共享一个计数器。
- 每个 source fact 必须携带 binding、lifecycle id、owner epoch、sourceRevision、
  observedAt 和事实内容/原因。
- Supervisor 维护独立的 `snapshotRevision`，只有完整一致的 source fact 集合成功发布
  后才递增；组装失败不消耗发布 revision。
- source 变化导致组装失效时保留上一份完整 snapshot，记录
  `SNAPSHOT_SOURCE_CHANGED`，并进行一次有界合并；不无限重试。
- sourceRevision 的持久化位置、重启后的起始规则和跨进程读取格式，列为 Slice A 前的
  正式工件。

### 21.4 Editor lease drain

- 最后一个 Editor lease 消失即关闭新查询、observation、refresh 和 mutation 准入，
  authority 进入 `Draining`。
- 已准入只读查询只能在独立 drain budget 内完成；已准入 mutation 只能完成当前原子
  阶段，不开始下一项副作用。
- 无法安全收尾时返回 `DRAIN_TIMEOUT` 或 operation failure，并保存可恢复记录；不无限
  等待、不复活旧 authority。
- Editor 在最终停止前以同一 binding 重新上线可以取消 drain；停止后只能按唯一启动
  裁决建立新 owner。
- drain budget、重连窗口和 mutation 安全终态的具体数值，列为对应切片前的正式工件。

### 21.5 项目级容量硬边界

- 第一版保证每个 `projectIdentity` 只有一个活动 authority，并对客户端、inflight、
  observation waiter、mutation、订阅、请求/结果字节和历史记录设上限。
- 每客户端和每项目分别计量；客户端配额之和不能绕过项目总配额。
- 超限只返回结构化 `BUSY`，不能启动第二套后台、generation、Provider、index 或
  transport，也不能通过自动重试绕过。
- 具体数值在 Slice D 前通过受控 Unity/MCP 测量冻结；跨项目机器级总配额继续作为
  后续能力，不作为第一版隐式承诺。

## 22. 实施前源码对齐检查点

本轮只读核对发现，原则已经冻结，但现有路径和字段还不能直接当作最终工件：

- 当前 `codedb-project-supervisor.mjs` 的 `getSupervisorRuntimePath()` 将
  `supervisor.lock`、`supervisor-state.json`、operation 和 event 文件放在
  `AIWork/.runtime/codedb/control/contracts/<controlContract.id>/v<version>/supervisor`。
  `current-instance.json` 位于上层 `control` 根，但 authority lock 仍然是 contract
  分目录的。这与第 18 节 P1-4 的项目级 control root 原则冲突，不能直接宣称已满足。
- 当前源码已有可复用的严格来源：Supervisor state schema `3`、Bridge-facing status
  schema `2`、operational readiness schema `1`；后者已有 `revision` 和
  `observed_at_utc`，但它只是 readiness source revision，不能直接充当最终
  `snapshotRevision`，也不能代表 Coordinator、observation 和 operation 的共同 revision。
- 当前 public status 同时暴露 Supervisor、Coordinator、Provider、adapter 和 operation
  字段，适合作为受认证 source fact 输入；它缺少第一版 snapshot 的统一 capability、
  Editor eligibility、source revision 集合和 `snapshotPublishedAt`，不能直接作为最终
  wire schema。
- 现有文档与实现也存在路径分歧：`v0.3.0-p1-supervisor-commands.md` 描述
  `AIWork/.runtime/codedb/control/supervisor/`，而当前 Node/C# 路由和多项测试仍使用
  `control/contracts/<id>/v<version>/supervisor`。两者不能凭文档名称自动视为兼容；必须
  先决定新的项目级 authority 路径和旧路径的退出/归档规则。
- 因此 Slice A 前仍需单独产出：项目级 authority root 的迁移/兼容边界、旧 contract
  分目录如何退出、正式 snapshot wire schema，以及各 source revision 的映射规则；在
  这些工件确定前，不得通过把现有 contract 路径简单改名来假装完成 P1-4。

### Control root 解决方案（已冻结）

2026-10-29 已确认采用“项目级 supervisor 仲裁根 + contract 子目录资料”方案。

为同时满足“项目只有一个 authority”和“旧 contract 资料隔离”，目录拆分如下：

```text
AIWork/.runtime/codedb/control/
  supervisor/                         # 项目级唯一仲裁根
    supervisor.lock
    owner-record.json
    publication-state.json            # 第 30 节：唯一提交记录
    published-snapshot.json            # 如保留，仅为投影/诊断
    active-operation.json              # 如保留，仅为投影/诊断
  current-instance.json               # 项目选中实例指针
  contracts/<id>/v<version>/          # contract 绑定、activation、旧历史和归档资料
```

- `control/supervisor/` 是唯一项目 authority lock 和发布仲裁位置；所有 contract 请求
  先竞争这一把锁，再校验自己的 binding。
- `contracts/<id>/v<version>/` 可以保留不可变 contract 记录、activation、旧 operation
  历史和归档证据，但其中的文件不能单独启动 Supervisor、Coordinator、Provider 或
  index，也不能成为第二把 authority lock。
- active owner record 必须记录当前 contract binding；contract 变化是显式 operation，
  不能通过切换子目录绕过项目级冲突。
- 当前 `control/contracts/.../supervisor` 运行目录应被视为旧 authority 证据：严格
  读取、证明其 owner 已退出后才能归档；不能作为新请求的 fallback，也不能与新的
  `control/supervisor` 并行运行。
- 该方案保留 contract 隔离的历史安全边界，同时把“是否允许项目内再开一套后台”的
  裁决集中到项目级根。Slice A 仍需把旧路径迁移、锁竞争和崩溃恢复写成正式工件，
  但不得以旧 contract authority 并行运行作为迁移过渡方案。

迁移顺序冻结为：

1. 按固定形状和有限预算只读 discovery，分类 owner 和布局，不递归扫描全部
   contract 子目录；不提前冻结仍活跃源的文件 hash，不按旧字段猜测。
2. contract 旧根：项目级 lock 先用于迁移仲裁，旧源经认证收尾，退出前不得启动新
   Coordinator/Provider。fixed 同锁：只读冲突，由旧入口先退出，取锁前不越权控制。
   旧源稳定退出后才冻结最终 inventory；两段扫描共用原预算，冻结后源变化仍拒绝。
3. 旧 contract 目录中的 state/lock/operation/event 迁移为只读历史或归档证据；新
   owner record、snapshot 和 active operation 只在项目级仲裁根发布。
4. 新 authority 取得新的 owner epoch 后，所有旧路径请求返回
   `AUTHORITY_RETIRING` / `BINDING_CONFLICT`，不得作为 fallback 或第二入口。
5. 任何迁移失败都保持明确的 `STOPPED` / `FAULTED` / `REINSTALL_REQUIRED`，不自动
   复活旧 authority，也不创建第三套后台。

## 23. Snapshot wire schema 结构（已冻结）

2026-10-29 已确认冻结第一版客户端快照结构。它采用现有 IPC 使用的 `snake_case` 命名，
但不兼容现有 public status 的完整字段集合；字段类型、大小限额、非关键未知字段策略
和版本升级规则仍作为 Slice A 前的独立正式工件。

### 23.1 顶层严格字段

```text
{
  schema_version: 1,
  kind: "codedb_snapshot",
  project_identity,
  control_root,
  binding,
  snapshot_revision,
  snapshot_published_at,
  backend,
  editor,
  observation,
  refresh,
  capabilities
}
```

顶层字段集合严格匹配；缺字段、未知关键字段、schema 不是 `1` 或值无法验证时，拒绝
整个 snapshot，返回 `INCOMPATIBLE_SCHEMA`，不按旧 status、旧字段或磁盘文件补齐。

### 23.2 身份与时间字段

```text
control_root: {
  project_root,
  authority_relative_path: "AIWork/.runtime/codedb/control/supervisor"
}

binding: {
  control_contract_id,
  control_contract_version,
  control_contract_sha256,
  runtime_contract_sha256,
  instance_id,
  generation_id,
  activation_epoch,
  lifecycle_id,
  owner_epoch
}
```

`project_identity`、`control_root` 和 `binding` 是当前发布围栏。它们全部必需；没有
完整 binding 时只能返回结构化错误 envelope，不能生成一个带空 binding 的“当前快照”。
路径必须通过现有 no-reparse、project-root containment 和 canonical identity 校验。

`snapshot_revision` 由 Supervisor 独立维护，项目 authority 内单调递增；
`snapshot_published_at` 只表示这份快照何时发布，不表示 backend 或 evidence 的观察时间。

### 23.3 后台、Editor 和 observation 区块

```text
backend: {
  state: Starting | Running | Degraded | Draining | Stopped | Faulted,
  observed_at,
  reason,
  source_revision
}

editor: {
  service_eligibility: Online | Offline | Unknown,
  last_lease_observed_at,
  source_revision
}

observation: {
  state: None | Checking | Ready | Unconfirmed | Stale,
  operation_id,
  accepted_evidence_observed_at,
  result_revision,
  reason,
  source_revision
}
```

`operation_id`、`accepted_evidence_observed_at` 和 `result_revision` 在没有对应结果时
可以为 `null`；区块本身不能缺失。第 33 节已冻结：没有当前 observation 来源事实时
`observation.source_revision` 也为 null；accepted evidence 的时间和结果 revision
同时存在或同时为空。第 34 节已冻结：backend/editor/refresh 使用各自 Supervisor
内部事实 revision，observation 使用真实来源 revision，result 使用 accepted evidence
版本；它们不互相复用，也不能代替 `snapshot_revision`。

### 23.4 刷新与能力区块

```text
refresh: {
  state: Idle | Queued | Running | Failed,
  operation_id,
  started_at,
  deadline_at,
  completed_at,
  failure,
  source_revision
}

capabilities: {
  query:    { state, reason, revision },
  refresh:  { state, reason, revision },
  install:  { state, reason, revision },
  repair:   { state, reason, revision },
  upgrade:  { state, reason, revision },
  uninstall:{ state, reason, revision }
}
```

`refresh` 的时间和失败可以为空，但 `state` 必须存在。每个 capability 必须使用
`Available | Starting | Blocked | Offline | Stale` 之一，并带对应 operation/preflight
revision；第 33 节修订为：没有当前适用的 owner/preflight 结果时 revision 为 null，
state 只能为 `Blocked | Offline | Stale`。未知或过期只禁用该能力，不改变后台状态。
能力结果由对应 owner 提供：query 为查询服务事实，refresh 为调度准入事实，四种维护
能力为各自 preflight。Supervisor 只做 identity/revision gate 和汇总发布，不能为
缺失结果分配假的 owner revision。

### 23.5 正常响应与错误响应

- 正常 `ReadSnapshot` 只返回完整 `codedb_snapshot`，不夹带旧 status 文本。
- 无当前可验证快照时返回错误 envelope：`SNAPSHOT_UNAVAILABLE`、`STARTING`、
  `EDITOR_OFFLINE`、`AUTHORITY_RETIRING` 或 `BINDING_CONFLICT` 之一，并带当前已知
  binding（如果能严格验证）和 operation id（如果存在）。
- 错误 envelope 不得伪装成正常 snapshot，也不得用旧磁盘 snapshot 续期当前 evidence。
- public status、operational readiness、Coordinator status 和 operation record 都是
  source fact 或诊断输入；它们不自动成为 wire snapshot 的兼容别名。

结构范围已标记为 `SCHEMA_STRUCTURE_FROZEN`；wire 细节由第 24 节单独冻结，contract
文件工件仍未完成，因此不标记为完整 `DESIGN_READY`，也不开始生产实现。

## 24. Snapshot wire 细节（已冻结）

### 24.1 编码和严格字段

- 传输为 UTF-8 JSON、无 BOM、单个对象；拒绝重复或大小写冲突字段。
- 所有顶层和嵌套对象使用 exact field set；不允许未知字段、旧字段别名或隐式默认值。
- 新增、删除、重命名字段或改变字段类型都提升 `schema_version`；旧客户端不双读新
  schema，收到未知版本只返回 `INCOMPATIBLE_SCHEMA`。
- `kind` 只允许 `codedb_snapshot` 或 `codedb_error`，不得用普通文本代替结构化响应。

### 24.2 类型和长度上限

| 类型 | 约束 |
|---|---|
| JSON 响应 | UTF-8 编码后最多 65536 bytes；超过直接返回 `RESPONSE_TOO_LARGE` |
| `schema_version` | 正整数，第一版为 `1` |
| `snapshot_revision` / 非空的各 revision | `1..9007199254740991` 的安全整数；仅第 25.4/33 节明确列出的字段允许 null |
| identity / lifecycle / owner / operation 字符串 | 仅允许既定 ASCII identity 字符，最大 128 chars |
| SHA-256 | 小写十六进制 64 chars |
| `project_root` | 绝对规范化路径，最大 4096 chars；必须通过 containment/no-reparse 校验 |
| `authority_relative_path` | 必须精确为 `AIWork/.runtime/codedb/control/supervisor` |
| 时间字段 | RFC3339 UTC 字符串，最大 64 chars；无值使用 `null` |
| `reason` / `detail` / failure detail | UTF-8 字符串，最大 256 chars，禁止 CR/LF |
| `retry_after_ms` | `null` 或 `0..900000` 安全整数 |

数值和长度限制同时适用于正常 snapshot、错误 envelope、source fact 和 operation result；
不因来源不同而放宽。

### 24.3 错误 envelope

```text
{
  schema_version: 1,
  kind: "codedb_error",
  code,
  reason,
  project_identity,
  binding,
  current_snapshot_revision,
  operation_id,
  retry_after_ms
}
```

错误对象也使用 exact field set；没有值的字段显式为 `null`。`code` 第一版只允许：

```text
INCOMPATIBLE_SCHEMA
SNAPSHOT_UNAVAILABLE
STARTING
EDITOR_OFFLINE
BACKEND_UNAVAILABLE
AUTHORITY_RETIRING
BINDING_CONFLICT
OWNER_EPOCH_INVALIDATED
BUSY
RESPONSE_TOO_LARGE
```

错误响应不能包含正常 snapshot 的半套字段，也不能把操作失败包装成 transport timeout。
`binding` 只有在严格验证成功时返回，否则为 `null`；`current_snapshot_revision` 只有
在当前 authority 可验证时返回，否则为 `null`。

### 24.4 版本升级和兼容边界

- 第一版只接受 `schema_version=1`；版本不匹配直接 `INCOMPATIBLE_SCHEMA`。
- 向后兼容的诊断变化也不能偷偷添加字段；必须通过新的 schema 版本或独立诊断通道
  处理，不能污染 snapshot contract。
- schema 升级由显式 Package/control contract operation 完成，必须先验证新 authority
  和新客户端，再退出旧 authority；不在一个响应中混合两套 schema。
- 旧 public status、旧 operational readiness、旧 contract Supervisor 路径都不是
  wire schema 的 fallback；它们只能作为已认证 source fact 或迁移历史。

2026-10-29 已确认冻结：**全字段严格、未知字段拒绝、64 KiB 响应上限、版本变更显式升级**。
当前状态为 `WIRE_DETAILS_FROZEN / ARTIFACT_DETAILS_PENDING / CONTRACT_FILE_NOT_CREATED`。
contract 文件本身仍需在实现切片中按第 25 节生成并纳入 generation manifest；在此之前
不进入生产实现。

## 25. Snapshot contract artifact（设计工件定义，未创建生产文件）

本节记录第 24 节的 contract 文件候选定义；结构和 wire 原则已冻结，不代表下面所有
类型映射、状态空值关系和身份范围都已完成逐项核对。它描述将来应放入生成包的不可变
文件；本轮只改设计文档。

### 25.1 文件位置与不可变绑定

正式文件路径固定为：

```text
Payload~/Generations/<generation_id>/shared/codedb-snapshot-contract.json
```

选择生成目录是为了让 wire contract 与已经验收的 payload 一起版本化；它不是项目级
authority 状态，也不能从 `AIWork/.runtime/codedb/control/` 复制一份可变副本。文件
必须以 UTF-8 无 BOM 写入，并作为 `generation-manifest.json` 的一条普通 `files[]`
记录参与 SHA-256 校验：

```text
{ "path": "shared/codedb-snapshot-contract.json", "sha256": "<lowercase hex>" }
```

这里不把 `generation_manifest_sha256` 写回 contract 文件，避免 manifest 与自身条目
形成哈希递归。验证顺序固定为：

1. 读取并严格验证 generation manifest，确认 `generation_id` 与目录和 binding 一致。
2. 在 `files[]` 中找到且只找到上述精确路径，计算 contract 原始字节的 SHA-256 并与
   manifest 条目逐字节（小写十六进制）比较。
3. 严格解析 contract，确认其 `generation_id` 与 manifest、路径组件一致，且
   `snapshot_schema_version` 为当前支持版本。

缺失、重复、路径大小写不同、哈希不匹配或 generation 不一致，均返回
`INCOMPATIBLE_SCHEMA` / `BINDING_CONFLICT`；不得从另一 generation、旧 contract
目录或项目状态文件 fallback。

### 25.2 Contract 文件 exact fields

contract 文件自身使用以下单一对象字段集合；未知字段、缺字段和重复字段都拒绝：

```text
{
  schema_version: 1,
  kind: "codedb_snapshot_contract",
  managed_by: "com.rice.ai-codedb",
  generation_id,
  snapshot_schema_version: 1,
  encoding: {
    charset: "utf-8",
    bom: "forbidden",
    json_document: "single-object",
    duplicate_fields: "reject",
    unknown_fields: "reject"
  },
  limits: {
    max_response_bytes: 65536,
    max_reason_chars: 256,
    max_reason_bytes: 1024,
    max_project_root_chars: 4096,
    max_identity_chars: 128,
    max_time_chars: 64
  },
  identity_patterns: {
    project_identity: "^sha256:[0-9a-f]{64}$",
    control_contract_id: "^[A-Za-z0-9._-]{1,64}$",
    instance_id: "^[0-9a-f]{32}$",
    generation_id: "^poc\\.[1-9][0-9]*$",
    lifecycle_id: "^[A-Za-z0-9._-]{1,128}$",
    epoch_or_operation_id: "^[0-9a-f]{32}$",
    sha256: "^[0-9a-f]{64}$"
  },
  nullable_fields: [
    "editor.last_lease_observed_at",
    "observation.operation_id",
    "observation.accepted_evidence_observed_at",
    "observation.result_revision",
    "observation.source_revision",
    "refresh.operation_id",
    "refresh.started_at",
    "refresh.deadline_at",
    "refresh.completed_at",
    "refresh.failure",
    "capabilities.query.revision",
    "capabilities.refresh.revision",
    "capabilities.install.revision",
    "capabilities.repair.revision",
    "capabilities.upgrade.revision",
    "capabilities.uninstall.revision",
    "error.project_identity",
    "error.binding",
    "error.current_snapshot_revision",
    "error.operation_id",
    "error.retry_after_ms"
  ],
  enums: {
    backend_state: ["Starting", "Running", "Degraded", "Draining", "Stopped", "Faulted"],
    editor_service_eligibility: ["Online", "Offline", "Unknown"],
    observation_state: ["None", "Checking", "Ready", "Unconfirmed", "Stale"],
    refresh_state: ["Idle", "Queued", "Running", "Failed"],
    capability_state: ["Available", "Starting", "Blocked", "Offline", "Stale"],
    error_code: ["INCOMPATIBLE_SCHEMA", "SNAPSHOT_UNAVAILABLE", "STARTING", "EDITOR_OFFLINE", "BACKEND_UNAVAILABLE", "AUTHORITY_RETIRING", "BINDING_CONFLICT", "OWNER_EPOCH_INVALIDATED", "BUSY", "RESPONSE_TOO_LARGE"]
  },
  fields: {
    snapshot: [
      "schema_version", "kind", "project_identity", "control_root", "binding",
      "snapshot_revision", "snapshot_published_at", "backend", "editor", "observation",
      "refresh", "capabilities"
    ],
    control_root: ["project_root", "authority_relative_path"],
    binding: [
      "control_contract_id", "control_contract_version", "control_contract_sha256",
      "runtime_contract_sha256", "instance_id", "generation_id", "activation_epoch",
      "lifecycle_id", "owner_epoch"
    ],
    backend: ["state", "observed_at", "reason", "source_revision"],
    editor: ["service_eligibility", "last_lease_observed_at", "source_revision"],
    observation: [
      "state", "operation_id", "accepted_evidence_observed_at", "result_revision",
      "reason", "source_revision"
    ],
    refresh: [
      "state", "operation_id", "started_at", "deadline_at", "completed_at", "failure",
      "source_revision"
    ],
    capability: ["state", "reason", "revision"],
    error: [
      "schema_version", "kind", "code", "reason", "project_identity", "binding",
      "current_snapshot_revision", "operation_id", "retry_after_ms"
    ]
  },
  types: {
    schema_version: "safe_integer",
    kind: "snapshot_or_error_kind",
    project_identity: "project_identity",
    control_root: "control_root_object",
    binding: "binding_object",
    "error.binding": "binding_object_or_null",
    snapshot_revision: "positive_safe_integer",
    "observation.source_revision": "positive_safe_integer_or_null",
    "observation.result_revision": "positive_safe_integer_or_null",
    "capability.revision": "positive_safe_integer_or_null",
    snapshot_published_at: "rfc3339_utc",
    backend: "backend_object",
    editor: "editor_object",
    observation: "observation_object",
    refresh: "refresh_object",
    capabilities: "capability_map",
    reason: "reason_text",
    failure: "reason_text_or_null",
    operation_id: "lowercase_id_or_null",
    current_snapshot_revision: "positive_safe_integer_or_null",
    retry_after_ms: "safe_integer_0_to_900000_or_null"
  }
}
```

`fields` 是 snapshot、各嵌套对象和 error envelope 的 exact-field 描述表；六个 capability
键固定为 `query`、`refresh`、`install`、`repair`、`upgrade`、`uninstall`，不能增删。
它不是运行时可扩展的 JSON Schema。实现必须按本文件列出的字段集合、类型和枚举逐项
校验，不能把未知字段当作诊断扩展。`control_contract_version` 在 wire 中仍为 JSON
正 Int32（1..2147483647）；它是数值约束，不使用正则替代整数/范围检查。generation
在上述格式之外还须满足最多 64 字符；正则需要匹配整个字符串，不接受尾随换行。

`types` 中的别名是以下固定定义，不允许由实现自行扩展：`safe_integer` 为 JSON 安全
整数；`positive_safe_integer` 为 `1..9007199254740991`；`project_identity`、
`lowercase_id` 和 SHA-256 使用 25.2 的正则；`rfc3339_utc` 为带 `Z`、可无损解析和
规范化的时间文本；`reason_text` 为非空、无控制字符、最多 256 个 Unicode scalar value
且 UTF-8 不超过 1024 bytes 的
字符串；各 `*_object` 使用对应 `fields` 集合和第 25.4 节的 null 关系；
`capability_map` 是六个固定 capability key 到 `capability` 对象的映射；
`snapshot_or_error_kind` 只允许 `codedb_snapshot` 或 `codedb_error`。

### 25.3 Identity、路径与时间的精确定义

- `project_identity` 沿用现有算法：对项目根的规范化小写、`/` 分隔 UTF-8 字节做
  SHA-256，wire 值为 `sha256:` 加 64 位小写十六进制；contract 不引入新的项目身份
 计算方式。
- `control_contract_id`、`lifecycle_id` 和 `generation_id` 使用 ASCII 字符集及
  25.2 的正则；control id 最多 64 字符，lifecycle id 最多 128 字符，generation
  必须为 `poc.<正整数>` 且最多 64 字符。control version 为正 Int32，不增加九位
  十进制上限，也不能按普通 revision 的更大范围放宽。
- `instance_id`、`activation_epoch`、`owner_epoch`、`operation_id` 和错误 envelope
  中的 operation id 都是 32 位小写十六进制；没有值时使用 JSON `null`，不能使用空串。
- SHA-256 字段只能是 64 位小写十六进制；大写、`sha256:` 前缀、短 hash 和非字符串
  值都拒绝。
- `project_root` 必须是绝对、规范化、项目根 containment/no-reparse 校验通过的路径；
  wire 长度按 UTF-16 code unit 限制为 4096 chars，响应大小仍按 UTF-8 bytes 计算。
- 时间字段必须是 RFC3339 UTC（`Z`）文本，解析后必须能无损规范化到同一时刻；长度
  上限 64 chars。没有对应事实时使用 `null`，不使用 epoch 0、空串或当前时间填充。

### 25.4 `null` 与状态的固定关系

只有下列字段允许 `null`，其余字段必须出现且为非空、正确类型：

| 字段 | 允许 `null` 的条件 |
|---|---|
| `editor.last_lease_observed_at` | 当前 authority 从未观察到 Editor lease |
| `observation.operation_id` | 当前没有可关联的已准入检查，不仅限于 `None` |
| `observation.accepted_evidence_observed_at`、`result_revision` | 没有 accepted evidence 时同时为 null；否则同时非空，原时间不续期 |
| `observation.source_revision` | 当前 binding/来源上下文没有已接受 observation fact |
| 六个 capability `revision` | 没有当前适用的 owner/preflight 结果；state 仅可为 `Blocked | Offline | Stale` |
| `refresh.operation_id` | `Idle` 且没有保留最后一次完成记录 |
| `refresh.started_at` | `Queued`、从未实际开始的 `Failed`，或 `Idle` 无完成记录 |
| `refresh.deadline_at` | `Idle` 无完成记录；`Queued/Running/Failed` 必须保留准入起算的 deadline |
| `refresh.completed_at` | `Queued/Running`，或 `Idle` 无完成记录 |
| `refresh.failure` | `refresh.state` 不为 `Failed` |
| error `project_identity`、`binding`、`current_snapshot_revision`、`operation_id`、`retry_after_ms` | 该事实尚未严格验证或该错误不关联 operation |

`Idle` 如保留最后成功刷新记录，operation/time 均来自同一次真实刷新；清空时整组清空。
`Queued` 必有 operation id/deadline，`Running` 另须真实 started_at，`Failed` 必有
operation id/deadline/completed_at/failure。成功回到 Idle，失败为 Failed，不重置期限。

`observation.reason`、`refresh.failure`（在 `Failed` 时）、各 backend/capability
的 `reason` 必须是非空 UTF-8 文本；没有原因使用协议保留词 `NONE`，不使用 `null`。
`null` 不能通过 JSON 字符串、数字 0 或缺字段替代。违反状态与空值关系时返回
`INCOMPATIBLE_SCHEMA`。

### 25.5 UTF-8 字节数与错误 envelope

- 先取得待发送的完整 JSON 文本，再以严格 UTF-8（fatal decoder、无 BOM）编码；
  `Buffer.byteLength(text, "utf8")` 即响应字节数，包含所有空白和换行，不按字符数或
  UTF-16 长度估算。大于 `65536` 立即返回 `RESPONSE_TOO_LARGE`，不得截断、压缩或
  改发旧 status。
- contract 与 wire JSON 都必须是一个对象；解析器必须拒绝重复/大小写冲突字段、非法
  UTF-8、BOM、尾随第二个 JSON 值和非空尾随字节。字段顺序不参与语义比较；manifest
  哈希比较的是 contract 原始字节。
- `reason`、`detail` 和 failure 文本保留第 24 节冻结的最多 256 字符限制；字符数按
  Unicode scalar value 计数，拒绝未配对 surrogate。UTF-8 bytes 同时不得超过 1024，
  并禁止 `CR`、`LF` 和控制字符；任一限制超出即拒绝，不能以字节上限放宽字符上限。
- error envelope 继续使用第 24 节的 exact fields 和 10 个错误码。`binding` 只能在
  全部 identity 严格通过后返回，否则必须为 `null`；`current_snapshot_revision`
  只有当前 authority 可验证时返回，否则为 `null`。错误本身也受 64 KiB 上限约束，
  超限时只允许返回固定的最小 `RESPONSE_TOO_LARGE` envelope，不递归附加 detail。

### 25.6 状态与准备门槛更新

当前为 `STRUCTURE_WIRE_FROZEN / ARTIFACT_DETAILS_PENDING / CONTRACT_FILE_NOT_CREATED`。
正常 snapshot 的 binding 必须完整非空，只有 error binding 可以为 null。正式工件仍需
逐字段核对类型、状态空值关系和现有身份 gate；不能只凭字段名数组生成完整 validator。
Slice A 的三个准备工件仍未完成，本节不授权生产实现或运行时验收。

## 26. Source revision protocol（设计工件定义，未实现）

`snapshot_revision` 是 Supervisor 的发布计数，不能替代来源事实的版本。来源负责形成
不可变事实并产生 `source_revision`，Supervisor 负责校验和记录已接受版本。计数作用域
必须包含当前 binding、owner epoch、来源标识和生产者任期；operation 还须区分其
operation id。不同 stream 的数字不能比较或相互替代。

### 26.1 已接受版本与持久化职责

持久化位于项目级 authority 根。以下文件保留为已接受版本的候选投影位置：

```text
AIWork/.runtime/codedb/control/supervisor/source-revisions.json
```

它记录 Supervisor 已接受到哪里，不能成为来源计数的分配器，也不能与 snapshot、
operation 文件分别充当成功凭据。第 30 节已冻结 `publication-state.json` 为唯一提交
记录；以下仅为可选投影候选结构，不是新增必需写入目标：

```text
{
  schema_version: 1,
  kind: "codedb_source_revision_state",
  project_identity,
  binding,
  owner_epoch,
  coordinator: { producer_epoch, source_revision, observed_at, fact_sha256 },
  observation: { producer_epoch, source_revision, observed_at, fact_sha256 },
  operations: [
    { operation_id, producer_epoch, source_revision, observed_at, fact_sha256 }
  ],
  updated_at
}
```

同一项目锁只保证单 writer，不能让多文件更新成为崩溃原子事务。必须有一个明确的提交
点，将已接受版本、snapshot 和关联 operation 状态绑定到同一次提交；未提交的准备数据
没有成功或发布权。提交位置、职责和恢复顺序已按第 30 节冻结，exact schema 与内部
容量等实施细节仍待补齐。
operation 的业务 journal 继续归 operation owner 所有，不能由快照提交记录取代其副作用
收尾或恢复职责。历史保留和配额按对应切片冻结。

### 26.2 产生、恢复和单调规则

1. 来源形成新不可变事实时递增自己的计数；Supervisor 拒收不会使来源回退或复用编号，
   因此允许跳号。重发同一事实保留原编号和原观察时间。
2. 同一完整 stream key 下，同号且内容、binding、任期与摘要完全相同视为幂等重发；
   同号异内容、倒退号和已失效任期的结果拒绝，不能覆盖已接受事实。
3. 来源进程重启必须以新生产者任期重新登记，计数从 `1` 开始。普通 reconnect、Manager
   重开和 Play/Edit 不自动改变仍存活来源的任期。任期注册、替换与失效由 Supervisor
   按第 28 节统一围栏；登记字段与幂等规则已按第 29 节冻结。
4. Supervisor 重启必须取得新 owner epoch。旧提交记录只作为历史、operation 恢复和
   审计依据，不能直接恢复成当前在线事实；各来源重新登记并提供新事实。
5. `observed_at` 保留来源观察时间，不因转发或恢复而续期；排序由 stream key 和
   revision 决定。freshness、时钟异常与 evidence gate 的细则不得靠重写时间绕过。

### 26.3 跨进程 source fact envelope

Coordinator、observation 和 operation owner 通过第 31 节已冻结的严格 envelope 交接
事实；内层 `fact_json` 内容继续使用各自的 exact contract，不让 Supervisor 按文本猜测：

```text
{
  schema_version: 1,
  kind: "codedb_source_fact",
  project_identity,
  binding,
  source_kind,
  operation_id,
  producer_epoch,
  source_revision,
  observed_at,
  fact_json,
  fact_sha256
}
```

envelope 身份与摘要字节规则已按第 31 节冻结；完整 source-specific fact 内容和拒绝
原因映射仍需正式工件补齐。lifecycle id 和 owner epoch 从完整 binding 读取，不增加
外层重复字段；不再使用旧候选的 `fact` 对象字段或未定义的 canonical JSON 摘要。

接收顺序为：严格解码和类型校验 → 校验当前 project/binding/lifecycle/owner epoch 及
生产者登记 → 比较来源版本和幂等性 → 准备一致发布数据 → 完成唯一提交 → 发布内存
快照指针。请求校验失败只拒绝该事实；authority 自身持久化故障必须显式报告，不能将
未提交数据宣称成功，具体恢复动作随提交协议冻结。

### 26.4 组装与发布围栏

- Supervisor 为每个 source 保存最后一份已接受 fact；用于当前结论的输入都必须与当前
  binding 可配对。按第 32 节，来源缺失或尚未成功不阻塞首份快照：如实发布完整的
  未确认/能力禁用状态，无法满足严格字段契约则返回结构化不可用错误，不等待慢检查。
- 组装期间任一 source revision 改变，当前组装直接丢弃并保留上一份完整 snapshot；由
  单一发布循环合并一次最新事实。`ReadSnapshot` 不重读来源、不等待重组装，也不因
  组装失败递增 `snapshot_revision`。
- 晚到结果必须同时匹配 project identity、contract/instance/generation、activation
  epoch、lifecycle id、owner epoch 和当前已登记生产者任期；任何不匹配都没有 Ready、
  capability 或 active pointer 的发布权。
- source revision 只证明“来源事实较新”，不独自授予 Ready。Observation 仍需通过
  其 evidence gate，operation 仍需通过自己的 preflight；Supervisor 只负责统一身份、
  版本和发布围栏。

当前为 `PRINCIPLES_FROZEN / DETAILS_PENDING`。2026-10-29 用户已同意：来源产生与
Supervisor 接受分离、独立生产者任期、Supervisor 重启换 owner epoch、单一提交记录和
恢复规则。第 28 节注册、第 29 节消息/幂等、第 30 节提交/恢复、第 31 节 source fact
身份/摘要、第 32 节来源职责、第 33 节缺失值及第 34 节 revision 归属已确认；剩余为
各来源 exact 内容、正式工件的类型/容量细节和迁移入口清单，见独立工件计划。
此处只更新设计，不创建 runtime 文件或修改现有 readiness revision。

## 27. Project control-root locator（设计工件定义，未迁移实现）

项目级 control root 的 locator 不读取 Package、contract、instance 或 generation 来
决定根目录；它只接受已验证的项目根，并使用固定相对路径：

```text
<validated-project-root>/AIWork/.runtime/codedb/control/
```

authority root 固定为其下的 `supervisor/`，因此以下路径是唯一发布仲裁位置：

```text
control/supervisor/supervisor.lock
control/supervisor/owner-record.json
control/supervisor/publication-state.json
```

第 30 节已冻结 publication state 为唯一提交记录。`published-snapshot.json`、
`active-operation.json`、`source-revisions.json` 如保留，仅为可选投影/诊断，不能
作为多个独立提交点；operation 的业务 journal 继续由其原 owner 管理。

`current-instance.json` 和 `contracts/<id>/v<version>/` 仍属于 control root 的资料区；
它们只能作为 binding、activation、历史和归档输入，不能改变 authority root。locator
返回的结构化结果必须同时包含 `project_root`、`project_identity`、`control_root` 和
`authority_relative_path`，供后续 gate 复用；任何入口不得重新拼接另一条 supervisor 路径。

### 27.1 Locator 的固定顺序

1. 将调用方提供的项目目录做绝对化、规范化和 no-reparse/containment 检查；失败立即
   返回 `BINDING_CONFLICT`，不读取任何候选状态。
2. 按现有算法计算 `project_identity`，并确认项目标志文件和 root containment 通过。
3. 只拼接固定的 `AIWork/.runtime/codedb/control/` 与 `supervisor/`；不使用当前
   Package 版本、control contract id/version、Manager 工作目录或旧 active pointer
   作为根选择输入。
4. 对 `control/`、`control/supervisor/` 及其父目录逐级执行 no-reparse 检查。发现
   junction、symbolic link、路径大小写歧义或多个物理根时 fail-closed。
5. locator 通过后才读取 `supervisor.lock`、owner record 和唯一 publication state；
   再由 authority gate 校验 binding。必需资料缺失时返回明确的
   `SNAPSHOT_UNAVAILABLE` / `BINDING_CONFLICT`，不切换到 contract 子目录。

### 27.2 旧 contract authority 的迁移分类

显式迁移的有限只读 inventory 仅识别以下形状，并遵守第 43 节预算，不全量展开通配符后再限额：

```text
control/contracts/<id>/v<version>/supervisor/
control/supervisor/  # 仅完整 schema/ownership 确认为旧 fixed layout 时
```

每个候选必须完整读取并验证 project identity、contract binding、instance/generation、
owner epoch、lifecycle id、lock 和 state；分类结果只能是：

| 分类 | 后续动作 |
|---|---|
| `CURRENT_OWNER` | 通过其认证 drain/stop 协议有界收尾；不能发送任意进程 kill |
| `PROVABLY_STOPPED` | 记录只读迁移证据，随后归档资料 |
| `INCOMPATIBLE` | 保留原物并返回 `BINDING_CONFLICT` / `REINSTALL_REQUIRED` |
| `AMBIGUOUS` | 不猜测、不并行启动，保持 `STOPPED` / `FAULTED` 等待显式修复 |

只有项目级 `supervisor.lock` 成功取得后才能执行分类后的受控迁移。旧路径任何资料
都不参与普通 Attach、ReadSnapshot、source revision 恢复或 active pointer 发布；迁移
失败不复活旧 authority，也不创建第二或第三套后台。旧 fixed layout 若占用同路径
项目锁，先保持只读冲突，由旧 authority 通过其已有受控退出流程释放；新入口不得
在取锁前越权 stop/kill 或搬文件，亦不得整体移动新旧共用目录。

### 27.3 跨入口一致性证明要求

实施前对以下入口冻结当前路径、目标 locator、调用职责、差距与验收场景清单；实现后
再提交稳定源码上的实际调用关系和隔离测试证据：

- Unity Editor lease attach / heartbeat / detach；
- Manager AttachClient、ReadSnapshot、SubscribeSnapshot；
- MCP transport attach、query、refresh 和 detach；
- Supervisor 启动、恢复、迁移、停止以及 source fact 接收；
- Coordinator/Provider 启动和 operation owner 的 callback。

实施后的证据至少覆盖：同项目不同 contract 只能争用同一把项目锁；伪造 contract 子目录无法
单独启动；两个并行旧根被拒绝；junction/路径大小写冲突被拒绝；新 owner epoch 发布
后旧路径晚到结果没有写权限。仅有文档路径或现有 `getSupervisorRuntimePath()` 的静态
字符串不足以证明完成，因为当前实现仍按 contract 子目录返回 Supervisor runtime。

当前为 `MIGRATION_POLICY_BUDGET_FROZEN / EXECUTION_DETAILS_PENDING`。locator、迁移分类、
入口差距及验证方法草稿见第 42 节；实施后用实际调用证明和场景结果关闭验收项，不能将尚未编写的
代码证据列为实施前门槛。本节不移动现有目录、不改 lock、不启动或停止进程。

## 28. 生产者任期注册（已冻结）

2026-10-29 用户已同意本节规则，标记为 `REGISTRATION_RULES_FROZEN`。本节冻结来源
身份和发布权职责；消息字段与提交机制仍需补齐，不授权创建登记文件或接入生产代码。

| 项目 | 冻结规则 |
|---|---|
| 任期签发 | 当前 Supervisor 在严格验证 binding 和启动/operation 准入凭据后签发 `producer_epoch`；来源不能通过自报新任期覆盖登记 |
| 来源槽位 | Coordinator、共享 observation 各一个当前槽位；operation 按已准入 operation id 关联槽位，不能靠任意 id 新增后台或绕过配额 |
| 首次登记 | 仅已由 authority 准入的来源可登记；登记不隐式启动服务、修改 active pointer 或授予 Ready |
| 重复登记 | 使用同一登记请求标识返回相同结果；普通重连复用已登记任期，保留来源计数。生产者进程重启须重新准入和登记 |
| 替换 | 普通 Attach 不替换生产者；显式替换须携带预期旧任期，先 fence 旧结果，完成旧自有来源的有界停止/退出确认后再激活新来源。无法确认时保留不可用状态，不并开新来源 |
| 晚到登记/结果 | 已关闭的登记请求不能重新激活；旧任期、旧 owner epoch、旧 binding 的回调均拒绝，不能使已退休生产者重新有效 |
| authority 重启 | 新 owner epoch 下旧登记全部失效；需要新准入和新登记，磁盘登记只作历史依据 |
| 生命周期隔离 | Manager 重开、Play/Edit 和普通 transport reconnect 不自动注销仍存活的来源；登记变化不独自推导 BackendState=Starting |

这里只规定来源身份和发布权；各来源的启动停止继续归其现有生命周期 owner，Supervisor
负责准入与围栏。登记消息的 exact fields、幂等记录保留边界以及崩溃恢复和唯一提交记录的
绑定继续补齐；不能将待定细节称为正式 contract。

## 29. 登记消息与幂等规则（已冻结）

2026-10-29 用户已同意本节规则，标记为 `REGISTRATION_WIRE_IDEMPOTENCY_FROZEN`。
不得将消息字段存在视为通过认证。沿用现有受认证 IPC，
Supervisor 从已准入的启动/operation 记录验证实际生产者身份和所属槽位，PID 或客户端
自报字段不能单独作为身份凭据。

### 29.1 登记请求与成功响应

请求 exact fields：

```text
{
  schema_version: 1,
  kind: "codedb_register_producer",
  registration_request_id,
  admission_id,
  project_identity,
  binding,
  source_kind,
  operation_id,
  expected_producer_epoch
}
```

- `registration_request_id` 为请求方生成的 32 位小写十六进制幂等标识；它没有启动或
  替换权限。网络等待重试必须沿用原标识和原内容。
- `admission_id` 为 Supervisor 的当前准入记录引用，同为 32 位小写十六进制。它绑定
  当前 owner/binding、槽位、已验证生产者身份和替换预期；每次准入最多签发一个任期。
- `source_kind` 仅允许 `coordinator | observation | operation`。`operation_id` 仅对
  operation 非空，必须对应已准入操作；另两种来源必须显式为 null。
- `expected_producer_epoch` 首次占用槽位为 null；显式替换为精确旧任期。它必须与准入
  记录相符，不能把替换请求伪装成首次登记。普通 reconnect 使用原登记请求。
- `binding` 使用完整非空身份区块；重复身份必须一致。所有未知字段和类型错误按严格
  wire 规则拒绝。

成功响应 exact fields：

```text
{
  schema_version: 1,
  kind: "codedb_producer_registered",
  registration_request_id,
  admission_id,
  project_identity,
  binding,
  source_kind,
  operation_id,
  producer_epoch
}
```

`producer_epoch` 由 Supervisor 签发，为 32 位小写十六进制；来源自行维护 revision，
响应不返回由 Supervisor 分配的“下一编号”。失败使用结构化错误，不能返回半份登记成功。

### 29.2 幂等、退休和容量

1. 幂等比较限定当前 owner epoch、准入和请求 id，并比较经严格类型校验后的全部请求
   字段；同 key 同内容且登记仍有效，返回同一任期，不新增槽位或重置计数。
2. 同 key 异内容、同准入改用另一请求 id、槽位或替换预期不符，均拒绝；不能用换 id
   绕过一次准入只产生一个任期的规则。
3. 先完成登记的持久化提交，再响应成功。响应丢失而 authority 仍存活时，原请求可以
   幂等读取结果；提交前崩溃不构成成功，authority 重启后按新 owner epoch 重新准入。
4. 已退休登记即使收到完全相同的请求也不重放有效成功，而返回 `AUTHORITY_RETIRING`；
   旧 owner epoch 返回 `OWNER_EPOCH_INVALIDATED`。重发不触发启动、替换或恢复。
5. 有效登记和防止重放所必需的退休/准入记录不得按连接超时随意删除；记录容量有上限，
   达到上限返回 `BUSY`，不能通过删除围栏让旧请求重新有效。具体限额须在该能力启用
   前冻结；不把 Slice D 的待定数值当作无限容量许可。

登记记录及准入引用如何绑定唯一提交点，按第 30 节提交/恢复规则落实；字段和幂等
规则冻结不代表持久化已实现或验收。这里不新增独立数据库、daemon 或启动裁决者。

## 30. 唯一提交记录与崩溃恢复（已冻结）

2026-10-29 用户已同意本节方案，标记为 `COMMIT_RECOVERY_RULES_FROZEN`；冻结逻辑提交
边界和恢复职责，exact schema、容量及目标平台实现验证仍待完成。

### 30.1 单文件提交与职责

在既有项目 authority 根确定一个内部提交文件：

```text
control/supervisor/publication-state.json
```

它是 Supervisor 对“已提交的登记/已接受事实/快照”的唯一成功依据；仍由唯一 Supervisor
写入，不新增服务、数据库或跨项目仲裁层。内容职责分为：

| 区块 | 职责 |
|---|---|
| schema、project identity、完整 binding | 严格识别格式与所属 authority |
| commit revision | 对本 owner epoch 内每次成功提交排序；独立于来源和 snapshot 的 revision |
| admissions / registrations | 当前有效准入、登记幂等结果及必需的退休围栏 |
| accepted sources | 当前 stream key、已接受 revision、原观察时间及重组快照所需的有限事实 |
| operation observations | 已接受的操作事实和对应 journal revision/摘要引用，不能代替业务 journal |
| published snapshot | 完整 wire snapshot；尚无可验证快照时显式为 null |

记录登记结果也会改变 commit revision，但不应仅因此改变 snapshot revision。
`snapshot_revision` 仍只在新的完整 snapshot 成功发布时递增；source revision 仍由来源
产生。三个计数分别表达提交、发布和来源顺序，不互相替代。

此前布局中的 `published-snapshot.json`、`source-revisions.json`、`active-operation.json`
若保留，均为带同一 commit revision 的投影/诊断文件；它们单独存在、较新或写入成功
都不能证明整次提交成功。普通客户端仍通过 ReadSnapshot/订阅读取已提交内存快照，
不读取这些文件自行组装。本次确认同步收敛第 22/27 节的文件职责：项目级锁和仲裁根
不变；publication state 成为唯一提交记录，其他上述文件仅为可选投影。

项目锁和 owner record 继续负责所有权，提交文件不能代替取得项目锁。operation owner
的 journal 继续负责实际副作用及恢复；快照只能记录严格验证的操作事实，不能因缺少
发布记录就断言副作用未发生，也不能自动重做业务 mutation。active pointer 的发布
继续服从其既有 operation 契约，不由普通 snapshot 提交隐式修改。

### 30.2 提交顺序与成功时点

1. Supervisor 在有界串行发布流程中捕获输入，验证当前 authority、producer epoch、
   source revision 和 operation journal 引用；准备完整的下一份提交对象。
2. 严格编码并检查提交文件自身的独立字节/记录上限；wire snapshot 仍受 65536 bytes
   限制，内部提交文件不能冒充 wire 响应。具体内部限额在启用前单独冻结。
3. 在同一已验证目录以排他方式写入唯一临时文件，完成写入与 flush；再次检查发布
   围栏和捕获的来源版本，失败则丢弃准备结果，不更新内存已接受版本。
4. 原子替换 `publication-state.json`。这是唯一逻辑提交点；替换完成后才更新已提交
   内存状态/快照指针，随后回复成功。投影更新不参与这一成功判定。
5. 同一 owner 内，提交完成但响应丢失时，重发按该提交中的幂等记录处理；不能再次
   分配 producer epoch 或重复承认另一份同号事实。

本设计不把磁盘写入或同步重试放入 ReadSnapshot handler。发布期间快读继续读取上一份
完整的内存快照；磁盘工作不得在快读所用事件循环执行同步阻塞，具体执行方式在实施
任务卡中落实。不能仅靠“另一个队列”宣称快读不会被 flush 阻塞。

### 30.3 崩溃点与恢复判定

| 中断位置 | 判定 |
|---|---|
| 替换前，仅有临时文件 | 未提交；临时文件没有发布权，不能自动晋升 |
| 替换完成，内存指针/响应尚未更新 | 磁盘提交已存在；若进程仍存活则从唯一提交状态完成本次发布；若重启则遵守新 owner epoch 的历史规则 |
| 投影写入失败 | 不撤销已完成提交；投影不得被解释为另一份当前真相，不得借失败重做 mutation |
| 替换结果无法判定 | 停止新的事实接受和 mutation 准入；未确认前不回复成功，只能有界核对唯一提交文件，不能猜测或无限重试 |
| 提交文件损坏、schema/身份错误 | 当前快照不可用，保留证据并明确报错；不选“最新临时文件”或旧投影恢复 Ready |

Supervisor 重启先取得项目锁和新 owner epoch。旧提交只作历史、幂等审计及 operation
恢复线索；旧登记全部失效，旧 snapshot 不直接作为当前在线状态。新来源重新准入、
登记并提供事实后，才能形成新 owner 的当前快照。旧自有进程的处理仍需验证 ownership
并按既有生命周期 owner 有界收尾，不能因提交文件有 PID 就终止进程。

authority 自身存储故障必须显式报告；无法确认当前发布安全时，ReadSnapshot 返回
`SNAPSHOT_UNAVAILABLE` 或 `BACKEND_UNAVAILABLE`，不能继续将失效快照当作当前 Ready。
这些错误不单独证明 Provider 已停止，也不授权杀进程或自动重做 mutation。

### 30.4 证据范围与待补工件

本设计承诺的逻辑边界是进程崩溃时只接受完整提交；实际原子替换/flush 行为需要在目标
Windows 文件系统上验证。现有工具里的 fsync/rename 函数只能作为实现参考，不能直接
证明断电持久性、硬盘故障恢复或多文件事务保证。存在文件损坏时按上表明确拒绝。

后续工件必须补齐：提交文件 exact schema、内部容量限额、临时文件 ownership/清理规则、
唯一提交核对的有界预算，以及各崩溃点的隔离验证方法。这里不执行验证或创建 runtime
文件。当前为 `COMMIT_RECOVERY_RULES_FROZEN / ARTIFACT_DETAILS_PENDING / IMPLEMENTATION_NOT_STARTED`。

## 31. Source fact 身份与摘要字节（已冻结）

用户已同意本节规则，标记为 `SOURCE_FACT_BYTES_FROZEN`。用显式 `operation_id` 补齐
stream key，并把待摘要事实作为 JSON 字符串传输；第 26 节 envelope 已同步，避免
引入跨语言 canonical JSON 序列化器。

### 31.1 Envelope exact fields

```text
{
  schema_version: 1,
  kind: "codedb_source_fact",
  project_identity,
  binding,
  source_kind,
  operation_id,
  producer_epoch,
  source_revision,
  observed_at,
  fact_json,
  fact_sha256
}
```

- `binding` 必须完整非空；其中已有 lifecycle id 和 owner epoch，不在 envelope 再
  复制两份。project identity、binding、来源槽位与当前登记必须全部一致。
- `source_kind` 固定为 `coordinator | observation | operation`；operation 来源的
  `operation_id` 必须为已准入操作的 32 位小写十六进制 id，其余两种必须为 null。
- `producer_epoch` 必须为当前槽位登记任期，32 位小写十六进制；revision 为
  `1..9007199254740991` 的 JSON 安全整数，禁止字符串、浮点非整数和隐式转换。
- 比较作用域为完整 binding + project identity + source kind + operation id +
  producer epoch；只有同一作用域内的来源版本才能比较。快照里的 source revision
  数值不能脱离 Supervisor 保存的 stream 关联被客户端用于跨任期排序。

### 31.2 精确字节摘要

1. 来源只生成一次严格 JSON 对象文本，保存为 `fact_json` 字符串。文本必须为无 BOM、
   无未配对 surrogate 的 Unicode；编码成 UTF-8，SHA-256 结果写入 `fact_sha256`。
2. Supervisor 先验证外层 envelope。解析外层 JSON 后得到 `fact_json` 字符串，按严格
   UTF-8 编码并计算摘要；不对它排序字段、重新序列化、归一化换行或做 Unicode 归一化。
   摘要覆盖内层文本全部字节，包括空白；不包含外层转义、引号和其他 envelope 字段。
3. 摘要匹配后仍须严格解析内层单一 JSON 对象，并按 source-specific schema 验证类型、
   exact fields、重复/大小写冲突字段和状态关系；hash 正确不代替 schema 或身份认证。
4. 幂等重发复用相同 `fact_json` 字节、revision、身份及原 observed_at。同号事实不仅
   比较摘要，还比较这些内容；内层字段重排或空白改变即为不同事实，不能用相同编号
   重发。外层转义写法不同但解码后相同，不单独构成新事实。
5. 完整 envelope 编码后最多 65536 bytes，包含 fact_json 的外层转义成本；不能以
   内层较小为由绕过。过大明确拒绝，不拆成无限片段或降级为另一来源形状。

时间继续保留来源观察时间；外层 `observed_at` 为严格 UTC 时间，不能被重发时间替换。
`fact_sha256` 是内容一致性校验，不是签名或来源授权。正常与错误身份 gate 不受本规则
放宽。source-specific 内容类型与错误/拒绝原因映射继续补齐。

本节为 `SOURCE_FACT_BYTES_FROZEN / CONTENT_CONTRACTS_PENDING`，只更新设计，未创建
生产 contract 文件或接入运行时。

## 32. 来源事实内容与投影边界（职责与缺失语义已冻结）

用户已确认本节职责与缺失/失败规则，标记为 `SOURCE_CONTENT_RESPONSIBILITIES_FROZEN`。
确切字段、枚举、理由码和 source revision
到 snapshot 各区块的映射随后形成有限字段表，不引入可扩展字典或客户端自定义来源。

| 事实 owner | 可以报告 | 不具有的发布权 |
|---|---|---|
| Coordinator | 自有 Provider、watch/index、查询服务的运行事实、故障和原观察时间 | 不能报告整体 integration Ready、Editor 服务资格或维护授权 |
| Observation worker | 集成检查进度、配对 evidence、检查结果/失败及 evidence 原时间 | 不能把开始/超时变成后台 Starting，不能授权 mutation 或续期旧 evidence |
| Operation owner | 对应操作的 preflight、journal 阶段/结果及适用 revision/有效条件 | 不能让单项失败改变整体后台状态，也不能覆盖其他操作的 capability |
| Supervisor 内部事实 | 已验证 Editor lease 汇总、真实 authority 启动/drain、来源登记失效、有效性到期 | 不能代替来源解释 Provider/文件证据，不能通过内部观察生成集成成功 |

### 32.1 内外事实分开

- 外部三种来源遵守第 31 节 envelope；Editor 服务资格和 authority 生命周期由
  Supervisor 的既有职责产生内部事实，不假扮 Coordinator 或 observation 来源。
- 内部事实也需要显式版本和原观察时间，并参与同一提交与发布围栏；不新增内部 worker
  注册槽位、第二个 publisher 或“通用健康检查”职责。具体内部字段/映射待工件补齐。
- operation 内容只能关联已准入操作。尚未执行 preflight 时，对应能力保持明确未知/
  禁用；不能为了填满快照自动运行所有 preflight。如何表示未执行检查需在内容表定义，
  不能伪造一个已完成 operation 或有效 preflight revision。

### 32.2 缺失、失败与到期

- 不要求所有来源成功后才发布首份快照。binding 完整且 authority 可验证时，来源缺失
  应发布结构完整、如实表达 Starting/Unknown/None/Blocked 等实际状态的快照；无法满足
  严格字段契约则返回结构化不可用错误，不能填默认成功值或等待重检查完成。
- 新启动、旧来源退休和 lease 变化属于已验证的 authority 事实；据此关闭相关能力或
  标记来源未确认，不必等待旧生产者再提交失败结果。内部事实不能据此冒充 Provider
  已退出或整体 integration 成功。
- observation 刷新失败不抹除仍有效的 accepted evidence；进度、失败和 accepted
  evidence 分别保留。到期由 Supervisor 调度明确的有效性失效更新，不在 ReadSnapshot
  中临时重算、不改写 evidence 时间；不延长已冻结 freshness。
- 最后 Editor lease 消失按既定规则关闭新准入并进入 drain；不能因 Provider 仍能查询
  而继续提供第一版离线服务。operation preflight 失败只影响对应 capability。

第 26.4 节“所有必需来源可配对”的含义是输入必须属于同一当前身份；不能解释为每个
来源都必须提交成功结果，否则会重新让首次快照和离线状态等待慢检查。第 26 节已同步
这一冻结规则；有限的内容字段表仍待完成。

当前为 `SOURCE_CONTENT_RESPONSIBILITIES_FROZEN / CONTENT_FIELDS_PENDING`。这里未增加新的后台进程、状态
枚举或运行时校验代码。

## 33. 无来源/未检查时的字段表达（已冻结）

用户已同意本节修订，标记为 `ABSENCE_NULLABILITY_FROZEN`。第 24/25 节已同步 nullable
表、类型及状态关系；不能靠填 `1` 或旧编号表达缺失。新 snapshot wire schema 尚未
实现或发布，这次修订属于同一设计候选的冻结记录，不授权旧运行协议兼容兜底。

### 33.1 缺失 revision

| 字段/条件 | 冻结表达 |
|---|---|
| `observation.source_revision`，当前 binding/来源上下文尚无已接受 observation fact | null；保持区块与明确状态/原因，不能伪造来源版本 |
| `observation.result_revision` 与 `accepted_evidence_observed_at` | 有已接受 evidence 时两者同时非空；无 evidence 时同时为 null |
| capability `revision`，没有当前适用的 owner/preflight 结果 | null；state 必须为 `Blocked`、`Offline` 或 `Stale`，`Available` 禁止 |
| 已有适用结果，但 Editor 离线或统一 gate 拒绝 | 可保留该结果 revision，state 仍按 gate 禁用；有编号不等于准入成功 |
| Supervisor 自己明确产生的 lease 汇总、生命周期及 refresh 调度事实 | 使用真实内部事实 revision；初始化也必须是已发生且有记录的事件，不能充当外部来源事实 |

backend、editor、refresh 各区块的 source revision owner 与输入已按第 34 节冻结，
不得把 snapshot revision 复制到所有区块。证据到期时只更新实际内部失效事实与发布
revision，保留 evidence 的来源编号/原时间，不能冒充 observation 新成功。

### 33.2 Observation 与 refresh 的空值关系

- `observation.operation_id` 在当前无可关联检查时允许 null，不再仅由 `state=None`
  判定；内部发现来源失效可为 `Unconfirmed` 而没有新检查 id。任何非空 id 都必须对应
  已准入检查，不能为填字段创建虚构 operation。
- 无 accepted evidence 时，检查尚未开始为 `None`，正在检查为 `Checking`；检查失败
  为 `Unconfirmed`。仍有效 evidence 不因刷新开始/失败而丢弃，accepted 结论与 refresh
  进度分开；过期 evidence 只作历史并标记 `Stale`。
- `refresh=Idle` 表示无当前排队/运行的刷新。它可没有历史，也可保留最后终态的
  operation/time；同一对象只能引用同一次真实刷新，不能拼接多次操作的时间。
- `Queued` 必须有准入 operation id 与完整 deadline；`started_at`、`completed_at`
  为 null。`Running` 必须有开始时间与 deadline，完成时间为 null。
- `Failed` 必须有真实 operation id、失败原因与完成时间；若失败发生在排队阶段，
  `started_at` 可为 null，不能为了满足必填回填假开始时间。deadline 是从准入起的
  同一有界尝试期限，不在入队后或进入 Running 时重新计时。
- 成功完成回到 `Idle`，可保留该次完成记录，failure 为 null；失败完成为 `Failed`。
  不新增刷新状态枚举。用户已确认 terminal 保留到下一次刷新成功准入或当前 binding/
  owner 退出，由调度 owner 更新；普通读取不清除，准入失败或合并到原检查不清除。
  accepted evidence 独立保留，不随刷新终态的替换而删除或续期。

本节只修订缺失值和真实事件的表达，不放宽正常 binding、来源登记、身份、字节上限
或 action preflight gate。当前为 `ABSENCE_NULLABILITY_FROZEN / IMPLEMENTATION_NOT_STARTED`；
正式 contract 文件仍待生成，不据此开始实现。

## 34. Snapshot 区块 revision 的归属（已冻结）

用户已同意本节规则，标记为 `BLOCK_REVISION_OWNERSHIP_FROZEN`。本节确定有限的内部
事实映射，避免把外部来源版本、内部投影版本和 preflight 结果混为一个计数；第 23 节
及前文字段来源表已同步。源事实内容的 exact schema 仍需独立工件完成。

| 区块/字段 | 冻结 owner 与含义 |
|---|---|
| `backend.source_revision` | Supervisor 生命周期投影的内部 revision；输入包含真实启动/drain/停止事实及已接受 Coordinator 运行事实，内容或适用性改变时更新 |
| `editor.source_revision` | Supervisor 已验证 lease 汇总的内部 revision；首次扫描得出 Online/Offline/Unknown 也是真实事件，普通读取不产生新版本 |
| `refresh.source_revision` | Supervisor 共享 observation 调度记录的内部 revision，覆盖准入/排队/开始/终态；不代表检查成功，也不表示所有维护 mutation |
| `observation.source_revision` | 当前已接受 observation fact 的真实来源版本；没有当前事实为 null，检查超时或内部失效不能伪造新来源结果 |
| `observation.result_revision` | accepted evidence 对应结果版本；与最近进度 fact 可以不同，刷新失败不覆盖仍有效的 accepted evidence |

内部三个计数各自独立，始终有实际事件记录及完整 binding/owner epoch，并在 publication
state 中记录输入来源的 stream/revision 引用；不创建新的进程、注册来源或发布 authority。
backend.observed_at 保留所报告事实的原观察时间，不能用投影提交时间替代。

六个 capability 的 `revision` 继续关联对应 owner 的适用结果：query 来自查询服务事实，
refresh 来自调度准入事实，install/repair/upgrade/uninstall 来自各自 preflight。没有
适用结果按第 33 节为 null 并禁用；统一 gate 可以进一步拒绝，但不能伪造一个通过的
owner 结果。各能力确切输入和理由码仍由有限的内容表定义。

任何 revision 都不能单独授权执行。动作准入仍在当前 authority 下检查 binding、lease、
owner 结果及期望版本；客户端以完整 snapshot binding + snapshot revision 判断发布
顺序，不比较不同 owner/生产者任期的裸编号。

本节为 `BLOCK_REVISION_OWNERSHIP_FROZEN / CONTRACT_ARTIFACTS_PENDING`。剩余工件
整理见同目录 `CONTRACT-ARTIFACT-PLAN.md`；不重新打开已确认原则，也不开始生产实现。

## 35. Snapshot 独立设计工件状态

已整理 `SNAPSHOT-CONTRACT-DRAFT.md`、`snapshot-wire.schema.draft.json` 和
`snapshot-wire.examples.json`。它们位于任务设计目录，不是 generation 的生产 contract。
本地约束检查覆盖 exact fields、局部引用和 19 个合成样例；不证明当前项目身份、后台
连续运行、标准 JSON Schema validator 兼容性或 Unity/MCP 验收。

用户已同意身份细化，状态为 `SNAPSHOT_DRAFT_ALIGNED / IDENTITY_REFINEMENTS_FROZEN`。
第 25.2/25.3 节与独立草稿已同步现有 gate 的共同接受范围：control id 最多 64 个
ASCII identity 字符、control version 为正 Int32（1..2147483647）、generation 为
`poc.<正整数>` 且最多 64 字符。
三项已确认，不代表现有各入口已统一实现；其余已冻结职责、空值和 revision 归属保持一致。

source reason code 的有限集合已在独立草稿第 1–4/9 节冻结；Snapshot 正常 reason 是
有界说明文本，固定 error.code 十码不扩展，不增加第二套 wire 状态字段。

## 36. Source / publication 独立内容草稿状态

已形成 `SOURCE-PUBLICATION-CONTRACT-DRAFT.md`，包含外部三类事实、FactRef/RecordRef、
登记记录、内部事实及 publication state 的字段表。已冻结的提交点、任期和 revision
归属不变；三类来源字段与引用已按第 38 节冻结，publication/内部内容已按第 40 节冻结。
设计冻结不视为已验收运行协议。

用户已确认两条行为：preflight 仅绑定本次已准入 operation，旧检查不自动授权下一次
mutation，执行前仍核对当前身份/lease；refresh terminal 按第 33.2 节保留，accepted
evidence 独立保留。各动作 preflight 有效窗口及到期规则已按第 39 节另行冻结。

当前为 `SOURCE_CONTENT_FROZEN / PUBLICATION_CONTENT_FROZEN / OPERATION_SCOPE_TERMINAL_FROZEN / PUBLICATION_LIMITS_FROZEN / PREFLIGHT_VALIDITY_FROZEN`。
用户已同意 `PUBLICATION-BUDGET-PROPOSAL.md` 的容量、临时文件 ownership 和有界提交
核对预算，冻结记录及全部分项限制见该工件；这些数值尚未运行测量。
来源与 publication 内容已完成对齐，完整设计 schema、样例与离线报告已形成，见
第 41 节；迁移边界/预算已按第 43 节冻结，具体剩余准备项见实施准备卡，整组尚未 DESIGN_READY，也未接入生产 runtime。

## 37. Publication 容量与提交预算（已冻结）

2026-10-29 用户已同意本组候选，标记为 `PUBLICATION_LIMITS_FROZEN`：

- publication state 最多 4 MiB；admissions/registrations 各最多 256 条，含退休；
  当前 operation 事实最多 16 条。各条目组合字节上限及保留空间按独立预算工件。
- 周期刷新、普通 reconnect 与窗口重开不新增 producer 登记；真实 producer 替换和
  维护操作消耗 owner 任期额度。用户接受满额 BUSY、必要时安排正常结束/重开服务的
  取舍；不自动换 owner、不删除有效围栏、不创建第二套后台。
- 最多一个准备文件和一份失败诊断，按精确路径与已验证 ownership 清理；不能因
  保留失败证据而无限增加文件。普通 ReadSnapshot 不参与清理或等待磁盘工作。
- 单次提交总逻辑预算 1500 ms；结果不明最多核对一次、500 ms，包含在总预算和父
  剩余 deadline 内。Windows I/O 迟到不能触发第二 writer、过期成功响应或重做副作用。

冻结的是设计预算与行为，尚无性能、崩溃点或 Unity/MCP 验收证据。本节不冻结整体
source 内容 schema、preflight 有效预算、Editor drain 时间或 Slice D 全部配额，
也不授权生产实现。

## 38. Source 内容契约（已冻结）

2026-10-29 用户已同意独立草稿第 9 节四项内容规则，标记为 `SOURCE_CONTENT_FROZEN`。
完整来源字段、枚举、理由码与跨字段约束见该草稿第 1–4/9 节：

- Coordinator 分别报告组件运行与查询能力，不能把一个可用查询路径的结论泛化到其他
  路径，也不报告整体集成 Ready、Editor 资格或维护权限。
- Observation 执行失败不覆盖仍有效旧证据；可验证的新 Completed 否定结果替换旧
  accepted evidence，使旧 Ready 失效。未执行检查不能冒充否定或通过结论。
- Operation 只报告本次 preflight、阶段与真实 journal 结果；Allowed 不单独授权副作用，
  执行前仍检查当前身份、lease、结果版本、有效条件及 journal 阶段。
- FactRef/RecordRef 严格匹配父身份、真实任期/版本/摘要及受控路径；引用不产生权限，
  旧字段、虚构版本、动态扩展字典与前台补探测不作兜底。

本节不冻结 publication 根结构、内部事实理由码或 preflight 有效时长，不代表生产
parser、journal 版本协议、证据链或真实运行验证已经完成；不授权生产实现。

## 39. Preflight 有效时长与到期行为（已冻结）

2026-10-29 用户已同意 `PREFLIGHT-VALIDITY-PROPOSAL.md`，标记为
`PREFLIGHT_VALIDITY_FROZEN`，完整语义与时间异常规则见该工件：

- install/repair/upgrade/uninstall 统一最长 10000 ms，有效截止取实际结论时间加窗口
  与原 operation deadline 的更早者；接收、提交、重发或显示不续期。
- operation owner 在执行机会到来时检查；排队继续消耗父预算，不在显示/快读时检查。
  检查结论之外仍要验证实际执行前的当前身份、lease、结果 revision 和业务条件。
- 首次副作用前到期结束本次尝试，记录真实无副作用失败；不在同次 operation 内自动
  重查，不自动创建新操作。明确再次发起时创建新 operation，重新检查并受容量限制。
- 已开始执行后，不因该窗口到期而中断、回滚或重做；后续阶段继续按 journal、父
  deadline 和生命周期 gate 执行，身份/lease 失效与 drain 规则不因曾经 Allowed 放宽。

这是设计窗口，不是操作总耗时、Editor drain 或 publication 预算。数值尚未测量，
生产实现、时钟关联机制和隔离场景验证仍未完成；不据此开始生产实现。

## 40. Publication 内部结构（已冻结）

2026-10-29 用户已同意独立草稿第 10 节五项规则，状态为 `PUBLICATION_CONTENT_FROZEN`：
完整提交根、准入/登记原子转换、最新来源与历史检查依据、backend/editor/refresh
三个内部区块、派生操作索引和输出 snapshot。exact 字段、理由码和语义以该工件
第 5/6/10 节为准。历史 evidence 引用不因无关 Coordinator revision 推进自动失效，
实际身份/任期/必要条件和 freshness gate 不放宽。

接下来产出设计目录的机器 schema、合成样例与语义拒绝矩阵，并补迁移入口清单。
这些是实施准备工件；生产 parser、并发/崩溃点、Windows I/O 与 Unity/MCP 验证未运行，
不标记整体 DESIGN_READY，也不授权生产实现。

## 41. Source/Publication 设计 schema 与样例状态

已生成三份独立设计 schema（来源内容、来源/登记 wire、完整 publication）、49 个
合成样例和离线报告，详见 `SOURCE-PUBLICATION-ARTIFACT-CHECK.md`。49/49 样例符合
预期：19 接受、30 拒绝；其中 16 个结构拒绝、14 个文档引用/身份/摘要/时间等约束
拒绝。跨文件 47 处 exact object 和 245 个本地引用已审查，9 个 ECMA 正则编译通过。

这是草稿使用关键字与纯合成文档条件的审查，不是完整标准 validator、生产 parser
或运行认证。实际来源/lease/journal、历史 evidence 接收、Windows 替换/flush、
崩溃恢复、并发快读、性能、Unity/MCP 及人工验收均未运行。公共 Snapshot schema
与样例原文件未修改。Control-root migration / entry map 的草稿状态见第 42 节，
不据此标记整个 Slice A DESIGN_READY 或开始生产实现。

## 42. Control-root 迁移入口草稿状态

`CONTROL-ROOT-MIGRATION-ENTRY-MAP.md` 与 `control-root.entry-map.json` 已形成只读
源码清单，20 个唯一锚点、行号和文件 SHA-256 已核对。清单覆盖当前 package、稳定
wrapper 与 poc.52 基线入口，目标均为同一项目级 authority；没有假称新代码调用已存在。

源码确认旧 LEGACY_FIXED 使用的 control/supervisor 与新根同路径。已冻结：
旧锁/退出归属无法证明时拒绝新启动，取得新 ownership 后只逐文件归档旧资料，绝不
整体移动 authority 目录。具体前置规则及 inventory/归档有限预算已按第 43 节获确认。
状态为 `STATIC_ENTRY_ANCHORS_VERIFIED / MIGRATION_POLICY_BUDGET_FROZEN`；未扫描真实
runtime、未取锁、未停进程或迁移目录，不授权生产实现。

## 43. 迁移前置规则与有限预算（已冻结）

2026-10-29 用户已确认 `MIGRATION-POLICY-BUDGET-PROPOSAL.md` 的整组规则，状态为
`MIGRATION_POLICY_BUDGET_FROZEN / NOT_MEASURED / NOT_IMPLEMENTED`。同路径旧锁先由
旧 authority 受控退出；新入口无 ownership 不停进程、不搬文件。取锁且验证退出后
才按冻结清单逐文件归档，不整体移动 control/supervisor，不处置其他 owner 的
journal、active/rollback 或有效 lease 保护资料。

预算：旧根 8 个；目录项累计 512 个加 1 个超限探针；待归档普通文件 128 个；
单文件最多 4 MiB 且遵守旧格式更小上限；源文件合计及 archive payload 各 32 MiB。
inventory 最多 5000 ms，从本次迁移准入起扫描/受控收尾/归档总逻辑预算 20000 ms，
受父剩余 deadline 限制，阶段不重置。每文件 inventory/复制/目标验证/源复核各最多
一轮。Windows 在途 I/O 仍按迟到围栏处理，不能称为硬实时返回保证。

每项目 archive 最多一份，含准备/失败/完成，路径为
control/authority-archive/<32hex migration_id>/。journal/其准备文件/失败诊断各一份，
上限分别 256 KiB/256 KiB/4 KiB，目录合计最多 33 MiB。先 copy、flush、验目标并
持久记录凭据，再在源/ownership/deadline 均有效时移出源文件。中断保留原 archive
与 journal，不自动重试/覆盖/清理；已有需保留 archive 时新迁移 BUSY，须显式转存
旧证据，普通无需迁移的读取/运行不受影响。完整约束及拒绝分类以独立冻结工件为准。

当前进入 Slice A 范围与准备门槛复核，见 `SLICE-A-IMPLEMENTATION-READINESS.md`。
迁移 journal exact schema、旧 owner 具体受控收尾协议、跨进程 deadline/时钟关联
仍需补齐；不重开本节已确认预算，也不以生产实现完成代替设计准备完成。
本轮没有运行 inventory/归档或修改生产代码，尚未授权实施。

## 44. 迁移 journal 字段与恢复规则（已冻结）

`MIGRATION-JOURNAL-CONTRACT-PROPOSAL.md` 已形成精确字段与恢复矩阵，状态为
`MIGRATION_JOURNAL_FROZEN / NOT_IMPLEMENTED / NOT_RUN`。
单份 journal 保留原请求终态及当前恢复尝试，引用同一冻结清单；每文件进度为
Planned/CopyIntent/Archived/RemoveIntent/Removed。复制、移出先提交意图；目标
flush/验真且凭据已提交才允许移出源。显式恢复不改原失败结果、不覆盖半成品、
不把缺源推断为上次调用成功，不让未知在途 I/O 与新 writer 并存。

沿用每项目一份 archive 和 journal 256 KiB 限额，先为完整组合预留；意图/凭据
提交有额外磁盘成本，保守每尝试最多 515 次提交/128.75 MiB 准备写入，全部包含
在原尝试剩余总期限内。没有测量，不承诺最大清单一定在 20 秒内完成。
上述字段/状态与恢复边界已于 2026-10-30 按推荐确认冻结；A2 收尾职责、A3 时钟原则、
A4 范围与 A5 证据停止矩阵同步冻结。未改变已冻结预算或 Slice E 门槛；具体机器工件、
协议细节、实现与运行证据仍须完成。

## 45. A1–A5 批量冻结记录

2026-10-30 用户通过“统一冻结 A1-A5”确认项回复“按推荐整体冻结”。采用
`BATCH-ALIGNMENT-DECISION-DRAFT.md`：A1 journal 字段/恢复规则、A2 旧 owner 收尾
职责与原则、A3 唯一计时 owner/剩余预算原则、A4 Slice A 范围和 A5 证据/停止矩阵
均已冻结。各配套文件保留原文件名，以文件内状态为准，不重新询问这些已确认决定。

下一步为设计目录的 journal 机器 schema/有限合成样例，以及收尾消息、grant 和子
预算等具体工件与实施任务卡。A2/A3 未列出 exact 类型或数值的部分仍未完成，不用
“原则已冻结”冒充完整协议已可执行。生产实现、委派、提交、打包、真实迁移和
Unity/MCP 操作均未由本次冻结授权；所有实际运行证据保持 NOT_RUN。

## 46. Journal 机器工件、协议细节与实施任务卡

已生成 journal 设计 schema、52 文档/8 转换及离线报告，60/60 符合预期；10 个 exact
对象、44 处 local refs、10 个 ECMA patterns/4 个结束锚点已检查，具体边界见
`MIGRATION-JOURNAL-ARTIFACT-CHECK.md`。没有改旧 schema 或生成生产 contract。

收尾/grant exact 候选与子预算现集中于 `MIGRATION-PROTOCOL-DETAILS-DRAFT.md`。R1
指出剩余时长不含远端收包前延迟；R2 分开旧服务收尾声明与外部退出证明；R3 明确
不同锁布局及最终 inventory 冻结时点。用户现已确认本批修订/字段/子预算；修订
已同步旧文本，但并未将它们实现。具体实施卡见
`SLICE-A-IMPLEMENTATION-TASK-DRAFT.md`，状态仍为 IMPLEMENTATION_NOT_AUTHORIZED。

## 47. 协议细节冻结及设计准备关闭

2026-10-30 用户确认“按本批建议整体冻结”：R1 grant 不授权跨进程副作用、R2 服务
收尾声明与外部退出证明分开、R3 按锁布局裁决且稳定退出后冻结最终 inventory，
连同消息 exact 字段和子预算均已冻结。相关旧文本明确修正，不保留冲突的有效规则。

Grant/DrainRequest/DrainStatus/ExitCheck/StageResult 的机器 schema、60 文档/5 数字
模型及两份离线报告已形成，65/65 符合预期，具体边界见
`MIGRATION-PROTOCOL-ARTIFACT-CHECK.md`。journal 及旧 Snapshot/Source/Publication
机器工件未修改，无故重复运行未发生。设计工件通过不是生产 parser/平台认证。

具体任务卡 `SLICE-A-IMPLEMENTATION-TASK-DRAFT.md` 已形成可审阅实施范围。下一步
只在明确实施授权后开工，先复核基线与 dirty 状态。当前不改生产代码、不开新
subagent、不提交/导出/切换消费者、不执行真实迁移或 Unity/MCP；真实运行和发布
门槛保留，远端 drain deadline 的证明仍按 R1 在对应生命周期切片前关闭。
