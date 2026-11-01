# D1 真实宿主与业务适配链准备任务卡

状态：`READ_ONLY_ADAPTER_INVENTORY / SINGLE_OWNER_BOUNDARY_FROZEN / IMPLEMENTATION_NOT_STARTED`

基线：工作树 `cdb-v03-install-quarantine-admission`，分支
`codex/install-quarantine-admission`，HEAD `dc48b60`（D1 host IPC transport）。

## 1. 目标

把 D1 的 Snapshot-only host 与真实业务 owner 之间的接入边界收敛成一份可执行
任务卡。此批只做源码/契约盘点和边界冻结，不启动 Unity、MCP、Provider、真实
Coordinator，不切换 Package，不修改旧 Manager/Bridge/Coordinator/wrapper 入口。

## 2. 单一职责

- `SessionAuthority` 继续拥有项目 ownership、publication worker 和唯一 snapshot
  指针；不创建第二个 authority 或 publisher。
- `WorkAdmission` 继续拥有 work 的 admission、共享、取消、原始 deadline、阶段
  permit、journal 回执和 settle；transport 不实现第二套队列、history 或 deadline。
- 新 business adapter 只负责把已认证的 host work request 映射到真实 owner，并把
  owner 的 typed receipt 转回 `WorkAdmission` 要求的 exact receipt。
- 旧 Coordinator/Provider/instance-engine 仍是候选业务 owner；adapter 不复制其
  调度、不把文本诊断包装成业务成功。
- `SessionHostTransport` 只负责握手、连接/帧/发送资源和 request/membership 路由。
  business session 的生命周期由唯一 `WorkAdmission` owner 管理。

## 3. 已确认的真实入口映射

| 新 route | 现有入口 | 本 Slice 结论 |
|---|---|---|
| `query.find` | poc.52 wrapper `routeSearchTool` → Coordinator `codedb_find` | 可作为候选只读 owner；必须把文本结果标为 `Unknown`，不能直接报 `Complete` |
| `query.search` | `routeSearchTool` → Coordinator `codedb_search` | 可作为候选只读 owner；保持自身语义，不与其它 route 合并 |
| `query.text_search` | `routeSearchTool` → Coordinator `codedb_text_search` | 可作为候选只读 owner；Provider 与 snapshot adapter 的 freshness 分层保留 |
| `query.read` | poc.52 wrapper `routeReadTool` | 只能由已认证项目范围内的 read adapter 执行，受行数/字节预算约束 |
| `query.context` | `routeContextTool`，内部组合 text search/read | 必须在一个 owner deadline 内串行受控，不能再次提交顶层 WorkAdmission 造成自等待 |
| `observation.integration` | `codedb-integration-control.ps1:Get-IntegrationObservation` | 仅为候选事实来源；旧 GUID/revision=1 不足以成为新 producer 任期凭据 |
| `mutation.install` | `Invoke-InstanceConvergence` + activation transaction | 需 journal/preflight/阶段 permit 适配，当前不开放 |
| `mutation.uninstall` | `Invoke-InstanceUninstall` | 需区分逻辑卸载、cleanup、quiescence 和实际进程退出，当前不开放 |
| `mutation.repair` / `mutation.upgrade` | supervisor/materializer/instance-engine 多入口 | 未形成单一 owner 和 exact receipt，当前必须拒绝 |

明确移除 `query.references`/`query.symbols` 的新链映射；不以别名、空结果或旧
wrapper fallback 伪造成功。

## 4. 三个必须先闭合的 seam

### 4.1 业务 session seam

当前 `SessionHostTransport` 只持有 `SnapshotChannel`，其 `firstMethods` 明确只
允许 snapshot/read-only 方法；`work.submit/wait/cancel` 尚未接入。下一实现必须由
一个受信任 business adapter 把当前 endpoint credential 映射为一个同一
`WorkAdmission` session，并为每个 caller 保留有界 `membership_id`。transport 不
能自行产生 `operation_id`、重复认证或维护第二份 operation history。

### 4.2 deadline seam

`WorkAdmission` 的 `execute` 接收的是 owner 原始单调 deadline；Coordinator/Provider
旧查询目前使用独立的固定 timeout 和另一个进程的 `performance.now()` 起点。收包时
重算、传 `remaining_ms` 后重新起算或使用 UTC 都不能证明原 deadline。未完成共同单调
时钟域/同进程执行方案前，跨进程 work 必须返回明确的 `DEADLINE_UNPROVEN`/不可用
结果，不得继续副作用。

### 4.3 typed receipt / close seam

查询 owner 需返回 exact 的 `result_json`、completeness 和已验证 source refs；旧
文本只能映射为 `Unknown`。mutation 还必须返回持久 journal ref、阶段完成证明和
terminal ref。服务 quiescence 与由 adapter 自己创建并持有的子进程实际退出必须
分别记录；管道断开、Stopped、PID 不存在或 timeout 不能冒充进程退出。

## 5. 本批交付物

- `ROUTE-OWNER-MAP.md`：入口、权限、payload/result、失败与未开放状态。
- `DEADLINE-AND-CLOSEOUT.md`：各进程时钟、原始 deadline 归属、服务收尾与退出证明。
- `ADAPTER-IMPLEMENTATION-BOUNDARY.md`：下一源码片允许新增的 adapter/transport seam
  和禁止触碰的旧入口。
- `PREPARATION-RESULT.md`：只读证据、已闭合项、阻塞项和下一步实施门槛。

## 6. 停止条件

发现真实 owner 无法提供完整 binding、当前资格、原始 deadline、typed receipt 或
journal/退出证明时，停止该 route；不添加 fallback，不启动替代 Provider，不修改
旧入口。Unity/MCP/Provider/Package/消费者验收继续单独记账。
