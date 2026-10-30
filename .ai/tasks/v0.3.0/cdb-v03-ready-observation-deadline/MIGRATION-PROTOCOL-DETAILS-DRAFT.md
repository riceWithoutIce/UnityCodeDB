# 迁移收尾消息、grant 与子预算（已冻结）

状态：`DETAILS_FROZEN / THREE_REVISIONS_ACCEPTED / NOT_IMPLEMENTED / NOT_RUN`。
日期：2026-10-30。A1–A5 的已冻结原则沿用。本批 R1–R3、消息字段和子预算已获用户“按本批建议整体冻结”确认。
以下明确记录修订，原冲突文本同步改正；本文件不作为实现授权。

## 1. 本批决策总表

| 编号 | 问题 | 已确认处理 | 对已冻结设计的影响 |
|---|---|---|---|
| R1 | 接收端从收包时开始倒数剩余时长，会忽略消息传输/收包前排队；仅传 remaining_ms 不能证明远端严格服从父截止 | Slice A 的 grant 仅为解析/模拟契约，禁止据其启动跨进程副作用；真实迁移文件副作用由同一 operation owner 及其本地单调时钟执行。远端 drain 的完整期限 gate 留实际生命周期切片前关闭 | 保留唯一 deadline owner/UTC 不裁决/不扩张 A；明确冻结原则目前不能提供的证明，不能称“时钟问题已实现解决” |
| R2 | 已退出进程不能自行报告“进程已退出”；独立 review Verifier 也不应成为运行所需组件 | 将 old owner 的服务收尾声明与退出证据分开。operation owner 内部的只读证据读取函数形成最终结论，不增加常驻 verifier/第二 authority | 修订 A2 中 Stopped 自报即退出的歧义；独立人工/agent Verifier 仍仅审稳定代码 |
| R3 | 文档同时要求“先取得新项目锁才能 stop”与“旧退出前不能取新锁”；提前冻结源 hash 又会被正常 stop 改变 | contract 旧根：新项目锁仅供迁移仲裁，旧来源退出前不得启动新 Coordinator/Provider；fixed 同锁：保持冲突，由旧入口先退出。本次最终 inventory 在旧来源稳定退出后冻结；冻结后任何源变化仍拒绝 | 需明确主设计迁移顺序。前置 discovery 只识别身份/布局，不冒充已冻结文件清单；5 秒 inventory 总额度不重置 |

R1 不以反复握手、猜测延迟或 UTC 截止作为兜底。当前用户已授权设计工件制作；R1–R3
及本批新数值已于 2026-10-30 一次确认。真实跨进程副作用入口仍依 R1 保持封闭，
不能把设计冻结误当作远端期限 gate 已实现。

## 2. 消息通用约束与类型

新消息只用于经认证的本地控制边界；不声称旧 v1/v2 进程已经实现这些字段。旧协议
不支持时只能由明确审阅的适配器转换已验证记录，不能向未知协议发送猜测命令。
认证通道、旧身份解码和 containment 都是外部门槛；字段/hash 相等本身不认证发送者。

- strict UTF-8、无 BOM、单对象、exact 字段，拒绝重复/大小写冲突、未知字段；每个
  完整消息最多 65536 bytes。正常 Snapshot 的十个 error.code 不变。
- Id、Hash、Revision、ProjectIdentity、UtcTime、ReasonText、Binding 沿用已冻结类型。
  以下整数均拒绝 bool/非整数；所有字段 required，仅 Nullable 可 null。
- OldTarget exact：`{ root_id, layout, relative_root, identity_evidence }`。root_id 为 Id，
  layout 为 VERSIONED_V1/VERSIONED_V2/LEGACY_FIXED，relative_root 服从迁移根约束。
- identity_evidence exact：`{ relative_path, byte_length, sha256 }`，引用旧身份记录
  原字节，byte_length=0..262144。不能使用带虚构 revision 的 RecordRef，也不能
  给缺字段的旧身份填一套新 Binding。完整旧 owner/lifecycle/进程身份由旧解码器验证。
- 这里的 target.root_id 在准备与最终 inventory 中保持相同；旧状态文件变化时
  最终清单记录其真实新摘要，不能用旧请求的 identity_evidence 当最终文件 hash。
  原始收尾身份仍保留可归因请求证据，不能在同请求内换指另一个 owner。

## 3. drain_request 与 drain_status exact 定义

DrainRequest exact：

```text
schema_version=1, kind="codedb_migration_drain_request",
project_identity, migration_id, operation_id, binding, target,
request_kind="DrainThenStop", budget_grant
```

project_identity/migration_id/operation_id/binding 全部为当前已准入迁移身份；target 为
OldTarget。budget_grant 为第 5 节 Grant，stage_id=OldOwnerDrain，entry_id=null。
同 operation/target 的收尾请求最多一次，不因回复丢失改 id 重发 stop。

DrainStatus exact（由仍存活的旧 owner 或其审阅适配器提供）：

```text
schema_version=1, kind="codedb_migration_drain_status",
project_identity, migration_id, operation_id, target, grant_sequence,
state, accepted_at, reported_at, active_work_count,
terminal_evidence, failure_code, reason
```

| 字段 | 类型/有限值 | 条件 |
|---|---|---|
| state | Accepted/Draining/ServiceStopped/Failed/Unknown | ServiceStopped 只声明其自有工作已收尾，不能证明进程退出 |
| accepted_at | Nullable(UtcTime) | Unknown/未准入 Failed 可 null；其余非空 |
| reported_at | UtcTime | 真实形成声明的时间，不续期 |
| active_work_count | Nullable(integer 0..16) | ServiceStopped 必须为 0，Unknown 可 null；包含所有被迁移阻断的自有工作 |
| terminal_evidence | Nullable(identity_evidence 同形对象) | ServiceStopped 必须引用真实终态证据，其他状态可 null；不是 publication |
| failure_code | Nullable(enum) | Failed/Unknown 非空，其余 null |
| reason | Nullable(ReasonText) | 与 failure_code 同时非空或同时 null |

failure_code 仅 `DRAIN_REJECTED / DRAIN_TIMEOUT / OWNER_CHANGED / EVIDENCE_UNAVAILABLE /
INCOMPATIBLE_PROTOCOL`。active_work_count=16 是已冻结表示上限，遇旧系统无法完整
计量/超限不能截断为 16 或 0，应输出 Unknown。来源状态不能直接改写 journal 阶段。

## 4. 独立退出证据 ExitCheck（内存结论，非新持久文件）

operation owner 内的只读 evidence reader 形成 exact 对象：

```text
schema_version=1, kind="codedb_migration_exit_check",
project_identity, migration_id, operation_id, target,
checked_at, terminal_evidence, process_evidence,
lock_disposition, protected_references_clear, outcome, failure_code, reason
```

ProcessEvidence exact：`{ pid, start_identity, disposition }`。
pid 为 integer 1..2147483647；start_identity 为 1..128 个 ASCII `[A-Za-z0-9._-]`，必须
经该旧布局已审阅的启动身份解码器比较，不能跨旧版本单位强行等同。
disposition 为 `OriginalExited / OriginalAlive / Unverifiable`。必要字段无法验证时
整个 process_evidence=null，而非生成 PID=0 或伪造启动时间。

lock_disposition 为 `Released / StillHeld / Unverifiable`，必须匹配同一原 owner/锁对象，
不能仅凭锁文件不存在。protected_references_clear 为 boolean：只在原 owner 已收尾
或已明确排除全部保护引用时 true，不能清理引用来制造 true。

outcome 为 `VerifiedStopped / NotStopped / Unknown`。VerifiedStopped 必须同时满足：
terminal_evidence 可验证；process_evidence.OriginalExited；lock Released；保护引用
clear；所有身份与当次 target 严格配对。PID 被复用只能证明原进程不在该 PID 上，
不赋予操作替代进程的权限；证据链不全仍 Unknown。

failure_code/reason 仅 VerifiedStopped 为 null；NotStopped/Unknown 使用
`OWNER_STILL_ACTIVE / LOCK_STILL_HELD / EVIDENCE_UNAVAILABLE / BINDING_CONFLICT /
PROTECTED_REFERENCE` 及 ReasonText。checked_at 是读取时间，不作为新期限。
原来源已被分类 PROVABLY_STOPPED 时，也可直接读其完整原终态作同一组验证，不要求
已退出进程再次回复。ExitCheck 无运行 writer、无独立 revision，不落盘为额外 sidecar。

## 5. BudgetGrant/StageResult exact 定义

BudgetGrant exact：

```text
schema_version=1, kind="codedb_migration_budget_grant",
project_identity, migration_id, operation_id, binding,
stage_id, entry_id, grant_sequence,
granted_budget_ms, parent_remaining_ms, issued_at
```

- stage_id 为 `Discovery / OldOwnerDrain / ExitVerify / Inventory / Copy / TargetVerify /
  SourceVerify / Remove / JournalCommit / Finalize`；entry_id 仅 Copy/TargetVerify/SourceVerify/Remove 非空 Id，
  其他为 null。JournalCommit 不凭 entry_id 选路径，由 owner 当前受控上下文确定。
- operation_id 已唯一标识本次尝试；不另造 attempt_id。旧草图 attempt_id 若需要
  表达只能与 operation_id 相同，不能成为另一套可选身份。
- grant_sequence 为 Revision，在本次操作递增，最多 1024 次（已冻结）；一个
  operation 同时最多一个有效 grant。子进程不能代发/续期；序号相同内容不同拒绝。
- granted_budget_ms 与 parent_remaining_ms 为 integer 1..20000，前者不大于后者；
  向下取整不足 1ms 时不得准入新阶段。issued_at 为 UtcTime，仅记录。
- R1 下，Grant 是记录/解析接口，不能单独作为跨进程副作用的授权凭据。实际本地
  执行使用 operation owner 保存的原 deadline 和阶段窗口，执行前再检查身份及剩余。

StageResult exact：

```text
schema_version=1, kind="codedb_migration_stage_result",
project_identity, migration_id, operation_id, stage_id, entry_id,
grant_sequence, elapsed_ms, disposition, observed_at, failure_code, reason
```

disposition 为 `Completed / Failed / TimedOut / Unknown`；elapsed_ms 为非负整数，
最多 2147483647ms，它是本地耗时报告而非父时钟。Completed 仅在 elapsed_ms 不超过
发放 grant 时可接受；超出绝不靠“记录误差”回复成功，超时/迟到按原父期限围栏。
Windows I/O 可迟到，超时结果的 elapsed_ms 可大于 grant，不能因报告超时而把它当
格式异常丢掉真实现场。observed_at 只记录。failure_code/reason 仅 Completed 为
null；其他使用 `STAGE_FAILED / DEADLINE_EXCEEDED / OWNER_INVALIDATED / IO_UNCONFIRMED`。
具体结果事实、文件 receipt、journal 版本仍走各自已冻结对象，不塞进动态 data 字段。

## 6. 子预算（已冻结，未测量）

| 范围 | 已冻结上限 | 计量规则 |
|---|---|---|
| 同次总期限 | 20000ms（已冻结） | 原准入到结束，父更短取更短 |
| discovery + 最终 inventory | 累计 5000ms（已冻结 inventory 限额） | 两段扫描共用额度，不每根/每段重置；不提前 hash 不稳定来源 |
| 所有旧 owner drain 合计 | 8000ms | 内含最多一次 500ms 只读核对；不发第二 stop |
| 项目锁/退出复核 | 累计 500ms | 各根共享；取不到 ownership 立即冲突，不无限等待锁 |
| 归档执行窗口 | 累计 6000ms | 含 Copy/TargetVerify/SourceVerify/Remove 及过程中全部 journal 提交 |
| 最终完成/停止记录窗口 | 最多 500ms | 不是超时后的额外宽限；必须还在原总期限内 |
| 单次 journal 准备/flush/replace/核对 | 最多 200ms | 取所在窗口和父剩余最小值；不自动替换重试，未明结果保留现场 |
| 不明结果只读观测 | 每尝试最多一次、最多 500ms | 包含所在窗口及原总期限；不是每个文件各给一次，也不等待迟到删除 |

5+8+0.5+6+0.5=20 秒是分配上界，各预算是限制而非性能承诺。前阶段提前结束不
自动抬高其他阶段上限；最大清单可能无法在 6 秒归档窗口完成，这只能报告预算耗尽。
200ms 单提交上限不代表 515 次各可消耗 200ms；总窗口始终优先。没有为结果不明
无限等待旧 I/O 的余地，允许安全停止并保留未明状态。

## 7. R1 的技术筛选（只读，未采用平台能力）

依据 technology-selection 工作流，比较的是时钟与副作用归属，不安装新库或运行 POC。
证据是当前冻结工件及延迟反例：父在 t=0 发 100ms grant，子在 t=90 才收到，从本地
再跑 100ms 会到 t=190，超过父 t=100；UTC 或回复确认都不能消除这个窗口。

| 候选 | 价值/限制 | 环境/分发/隔离门槛 | 决定 |
|---|---|---|---|
| 无新增能力：副作用在唯一 owner 内执行，grant 只作声明 | 本地同一单调时钟可查原 deadline；跨进程 drain 实现仍需另证 | 环境/分发沿用基线；本批生成数据仅任务目录；没有新 cache/凭据/网络/注册；真实性能未知 | 推荐进入 A 的接口规划，不宣称远端可执行 |
| 仅传剩余时长并由接收端倒数 | 实现看似简单，但丢失消息在途时间 | 分发/存储可沿用；正确性门槛 FAIL，无法保证原父期限 | 拒绝作为跨进程副作用授权 |
| 验证共同单调时钟域并传绝对截止 | 理论上可解决不同进程的可比性；需要平台、重启域和跨语言实现证据，并修订“只传剩余” | 环境/支持分发 UNKNOWN；数据隔离可规划；实现、安全、维护、可重复验证 UNKNOWN；未查外部 API/发行资料，不认定任何 API 可用 | DEFER，未选择 Windows API、未下载/集成/POC |

当前只有上述三类架构路径，没有引入第三方时钟/进程依赖的必要。若后续选择第三类，
需独立完成官方平台证据和有限 POC 门槛；本批不借原理筛选证明平台实现。

## 8. 冻结记录与后续工件

用户已于 2026-10-30 确认“按本批建议整体冻结”。R1–R3、消息类型/字段/条件空值、
1024 grants/单活上限及子预算表均已冻结；journal 原字段不重开。新消息机器 schema
和数值样例仅作为设计工件，不进入生产协议。最终 inventory 冻结后源变化仍停止，
不在旧 owner 正常写入时开始归档。本文件不提供进程/磁盘/时钟/性能 PASS。

## 9. 机器工件与离线证据

已生成 migration-protocol.schema.draft.json、60 文档/5 数字模型及两份离线报告，
65/65 与预期一致；9 exact 对象、56 local refs、9 ECMA patterns/4 anchors 已核对。
覆盖/未覆盖边界见 `MIGRATION-PROTOCOL-ARTIFACT-CHECK.md`。这是设计文档检查，
不是标准 validator/生产 parser/真实 identity、进程、时钟、I/O 或性能认证。
没有由本次冻结授权生产实现、真实迁移、委派、提交或 Unity/MCP 操作。
