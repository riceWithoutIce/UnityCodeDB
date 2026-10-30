# Slice A 前置事项批量对齐表

状态：`BATCH_ALIGNMENT_FROZEN / ITEM_DECISIONS_FROZEN / IMPLEMENTATION_NOT_AUTHORIZED`。
日期：2026-10-30。此文件把当前剩余事项放在同一张评审表中，方便一次检查职责、
耦合、收敛和兜底边界。批量评审不把五项合并成一个职责；每项仍需独立冻结、独立
形成证据，并继续遵守“不授权生产实现”的边界。

## 1. 批量评审原则

- 先确认每项的 owner、输入、输出和失败边界，再确认实现顺序。
- 允许共享身份、项目锁和 deadline 上下文，但不共享写者、业务职责或成功判据。
- 一个项目的确认不能自动替另一个项目授予运行权限；所有旧字段、旧身份和旧
  authority 仍按已冻结规则退出或归档。
- 静态/合成设计证据、隔离测试、Unity/MCP 人工验收、性能和发布证据分开记录。
- 任一项若需要扩大另一项职责，先列为修订决定，不在实现中隐式兜底。

## 2. 五项集中对齐

| 编号 | 项目与唯一职责 | 依赖输入 | 产出/成功判据 | 明确不负责 | 当前状态 |
|---|---|---|---|---|---|
| A1 | **迁移 journal**：记录一次迁移清单、逐文件阶段和恢复进度 | 已冻结 inventory、migration_id、项目 ownership、deadline | 可表达复制前、复制意图、归档验真、移出意图、已确认缺源；恢复可判断是否允许继续 | 不发布 Ready、不发放 owner 权限、不替业务 journal | `MIGRATION_JOURNAL_FROZEN`，见 journal 工件 |
| A2 | **旧 owner 受控收尾**：证明旧 authority 是否按授权退出 | A1 的迁移准入；旧 owner 身份/分类；项目锁冲突结果 | 旧 fixed 同路径只能由旧 owner 受控释放；退出已证实或明确超时/不明 | 不按 PID 猜测、不任意 kill、不覆盖锁、不搬整个 control 根 | `OLD_OWNER_DRAIN_FROZEN`，见收尾协议工件 |
| A3 | **跨进程 deadline/时钟**：保证同一 operation 的剩余期限只减少 | operation owner 的准入时间、父 deadline、各阶段耗时报告 | 任何进程只消费剩余预算；排队、重启、UTC 回拨不延长原期限 | 不负责决定业务是否 Allowed，不把 UTC 时间当单调时钟，不替恢复创建新 operation | `DEADLINE_CLOCK_FROZEN`，见时钟协议工件 |
| A4 | **Slice A 实现边界**：严格契约、唯一 locator、authority gate、登记/提交围栏基础 | A1–A3 的可验证接口；已冻结 schema/容量/迁移规则 | 入口共享同一根和 gate；旧任期/旧来源无写权；成功回复在提交后 | 不改 Manager 展示、不接 Fast Lane、不提前实现真实归档/回退、不改变 Unity 生命周期 | 范围已对齐，实施仍未授权 |
| A5 | **验收与停止条件**：定义每项完成时允许声称的证据 | A1–A4 的实现快照和测试计划 | 每项能区分静态、隔离、Unity/MCP、性能、发布证据；异常时能停止并保留现场 | 不用设计样例冒充运行 PASS，不把人工验收替代源码/隔离证据 | `EVIDENCE_STOP_MATRIX_FROZEN`，见证据矩阵 |

## 3. 推荐依赖顺序

```text
A1 journal schema
      ├── A2 old-owner drain protocol
      └── A3 deadline/clock protocol
               ↓
       A4 Slice A implementation boundary
               ↓
       A5 evidence and stop matrix
```

A2 与 A3 可以并行设计，但两者都要引用 A1 的 operation、阶段和结果不明语义。A4
只消费三项协议提供的接口，不把它们的未决细节复制到 locator、gate 或 Manager。
A5 最后统一证据命名和停止条件，但不能把未运行项改写为已完成。

## 4. 每项的集中决策点

### A1 Journal

- 是否冻结单份 journal、单份 archive、原清单不可变和五阶段文件状态。
- 是否接受原请求终态与显式恢复尝试分开保存，恢复不改写原失败。
- 是否接受目标验真凭据先于源移出，以及源缺失时只能由恢复重新确认。
- 是否接受完整 journal 先预留 256 KiB，所有提交计入同次 deadline。

### A2 旧 owner 收尾

- `CURRENT_OWNER`、`PROVABLY_STOPPED`、`INCOMPATIBLE`、`AMBIGUOUS` 四类分别由谁
  认证和推进。
- 同路径 fixed legacy 占锁时，新入口能否只读返回冲突，等待旧 owner 退出。
- 退出证据采用什么身份组合；PID 不存在、锁较旧、心跳超时是否一律不足以证明退出。
- 退出结果不明时是否保留 journal 并禁止新 authority、复制和移出。

### A3 Deadline/clock

- operation owner 是否唯一持有单调 deadline，并向子进程传递“剩余时长”而不是裸
  单调时间戳。
- 跨进程只比较剩余预算；UTC 仅用于人类记录和证据排序。
- 接收、排队、复制、flush、rename、恢复各阶段是否只扣减，不重置。
- 进程重启或显式恢复是否必须新建 operation/admission，且不自动重放已完成副作用。

### A4 Slice A 边界

- 是否只实现严格解析、项目 locator、authority gate、登记/提交基础和历史入口隔离。
- 是否明确 B/C/D/E 的功能不会以“临时接通”为由进入 A。
- 是否把旧 owner 真实 drain、archive 文件移出和 rollback 执行留给独立授权。
- 是否要求 C#/Node/PowerShell 使用同一 locator/身份样例，而不共用实现代码。

### A5 证据与停止

- 每项是否分别提供设计、source/isolated、runtime/Unity、MCP/consumer、性能和
  release 状态。
- 任一锁冲突、未知文件、预算满、身份不明、在途 I/O 不明时是否停止并保留现场。
- 是否禁止“重试一次看看”把失败操作变成未记录的新 mutation。
- Verifier 是否只在稳定 Coder 快照后进行只读复核，并一次性返回 findings。

## 5. 统一职责审查结果（候选）

当前没有发现需要新增“通用健康检查”“legacy fallback”“第二 publication writer”
的理由。最容易产生职责兜底的三个位置是：

1. A2 若直接替旧 owner 执行 kill，会同时变成 lifecycle owner 和 migration owner；
   建议只认证受控退出结果，不能扩大为任意进程控制器。
2. A3 若在各入口自行重新计算 deadline，会形成多个时钟 owner；建议只由 operation
   owner 产生原始期限，其余组件消费剩余预算并返回实际耗时。
3. A4 若为了证明 Ready 提前接入 Manager/observation/回退，会把 B/C/E 的职责塞入
   首个切片；建议只验证 gate/fencing/提交围栏，状态投影留给后续切片。

## 6. 批量确认后的交付顺序

五项已于 2026-10-30 按推荐整体冻结。下一步补机器 schema/样例与具体实施任务卡；
真实证据在实现后交付。生产修改、委派和 Unity/MCP 操作仍须对应授权。

## 7. 当前候选工件

- A1：`MIGRATION-JOURNAL-CONTRACT-PROPOSAL.md`
- A2：`OLD-OWNER-DRAIN-PROTOCOL-PROPOSAL.md`
- A3：`CROSS-PROCESS-DEADLINE-CLOCK-PROPOSAL.md`
- A5：`SLICE-A-EVIDENCE-STOP-MATRIX.md`

四份配套工件已冻结；A4 的边界仍由本表与
`SLICE-A-IMPLEMENTATION-READINESS.md`共同约束。

五项的统一决策草案见 `BATCH-ALIGNMENT-DECISION-DRAFT.md`；它只提供一次确认所需的
已确认的冻结内容和后续实施边界。

## 8. 新细节批次入口

已冻结 A1–A5 不重开；本批 journal 机器工件结果见
`MIGRATION-JOURNAL-ARTIFACT-CHECK.md`。新收尾/grant 字段、子预算、R1–R3 一次评审入口
为 `MIGRATION-PROTOCOL-DETAILS-DRAFT.md`，具体实施卡见
`SLICE-A-IMPLEMENTATION-TASK-DRAFT.md`。新细节已于 2026-10-30 冻结，生产实施仍未授权。

## 9. 本批完成记录

R1–R3、消息字段/子预算已确认，A2/A3 和迁移步骤已同步修订；消息工件结果见
`MIGRATION-PROTOCOL-ARTIFACT-CHECK.md`，65/65 为设计预期符合。本批不再请求确认
这些设计内容；下一门槛是 Slice A 的具体实施授权，现有 scope/排除项仍有效。
