# Snapshot wire contract：完整字段草稿

状态：`SNAPSHOT_DRAFT_ALIGNED / IDENTITY_REFINEMENTS_FROZEN / NOT_RUNTIME_CONTRACT`。

依据主设计第 23–34 节。配套文件为 `snapshot-wire.schema.draft.json`（JSON Schema
2020-12）和 `snapshot-wire.examples.json`（合成样例）。本草稿没有修改生成包、manifest、
现有 wire 协议或项目 runtime 文件；所有合成身份/哈希均不能作为实际项目证据。

## 1. 类型和精确字段

每个对象的字段全部 required，additionalProperties=false；允许 null 不等于允许省略。
schema 的 oneOf 精确区分正常 snapshot 和 error。数组或原始值都不能作为 wire 根对象。

| 类型 | 定义 |
|---|---|
| Revision | JSON 整数，1..9007199254740991；拒绝 bool、字符串、非整数和超界值 |
| Nullable(T) | T 或 JSON null；省略、空串、0 都不是 null 的替代 |
| Id | 32 位小写十六进制 |
| Hash | 64 位小写十六进制，不带前缀 |
| ProjectIdentity | `sha256:` + Hash；还须与现有根身份算法一致 |
| UtcTime | RFC3339 的 Z 时区文本，最多 64 字符，必须为真实日历时间；不把转发时间填成观察时间 |
| ReasonText | 1..256 Unicode scalar values，严格 UTF-8 <=1024 bytes，无 C0/C1 控制字符及未配对 surrogate |

下表列出完整字段。capabilities 的六个固定 key 逐项套用相同三字段对象，不能动态添加
动作；binding 在 snapshot 中不允许 null。

| 字段路径 | 类型/固定值 | 备注 |
|---|---|---|
| schema_version | integer，固定 1 | 两类 envelope 都有 |
| kind | `codedb_snapshot` / `codedb_error` | 不能混合两套字段 |
| snapshot.project_identity | ProjectIdentity | 必须为当前严格验证身份 |
| snapshot.control_root | object | 仅下列两个字段 |
| control_root.project_root | 非空 string | <=4096 UTF-16 units；绝对规范路径及文件系统 gate 另验 |
| control_root.authority_relative_path | 固定字符串 | `AIWork/.runtime/codedb/control/supervisor` |
| snapshot.binding | Binding object | 不能为空；见下表 |
| snapshot.snapshot_revision | Revision | 只对完整发布计数 |
| snapshot.snapshot_published_at | UtcTime | 不是 evidence 观察时间 |
| snapshot.backend | object | 四字段如下 |
| backend.state | Starting/Running/Degraded/Draining/Stopped/Faulted | 不允许 Unconfirmed/Unavailable |
| backend.observed_at | UtcTime | 实际所报告事实的原观察时间 |
| backend.reason | ReasonText | 人可读原因，不用文本反推 state |
| backend.source_revision | Revision | Supervisor 生命周期投影内部版本 |
| snapshot.editor | object | 三字段如下，无 reason 扩展字段 |
| editor.service_eligibility | Online/Offline/Unknown | 来自已验证 lease 汇总 |
| editor.last_lease_observed_at | Nullable(UtcTime) | 从未观察到 lease 时为 null |
| editor.source_revision | Revision | Supervisor lease 汇总内部版本 |
| snapshot.observation | object | 六字段如下 |
| observation.state | None/Checking/Ready/Unconfirmed/Stale | 与 backend state 独立 |
| observation.operation_id | Nullable(Id) | 当前无可关联检查时 null |
| observation.accepted_evidence_observed_at | Nullable(UtcTime) | 与结果 revision 成对 |
| observation.result_revision | Nullable(Revision) | accepted evidence 的结果版本 |
| observation.reason | ReasonText | 不因失败续期旧 evidence |
| observation.source_revision | Nullable(Revision) | 当前无已接受来源事实时 null |
| snapshot.refresh | object | 八字段如下，仅共享集成刷新 |
| refresh.state | Idle/Queued/Running/Failed | 成功完成回 Idle |
| refresh.operation_id | Nullable(Id) | 无历史的 Idle 可为 null |
| refresh.started_at | Nullable(UtcTime) | 排队失败允许从未开始 |
| refresh.deadline_at | Nullable(UtcTime) | 准入起的同一期限；入队后不重置 |
| refresh.completed_at | Nullable(UtcTime) | 当前刷新真实完成时间 |
| refresh.failure | Nullable(ReasonText) | Failed 必填，其余 null |
| refresh.source_revision | Revision | Supervisor 调度内部版本 |
| snapshot.capabilities | object | 固定 query/refresh/install/repair/upgrade/uninstall |
| capabilities.{action}.state | Available/Starting/Blocked/Offline/Stale | gate 只进一步限制 owner 结果 |
| capabilities.{action}.reason | ReasonText | 没结果须明确禁用原因 |
| capabilities.{action}.revision | Nullable(Revision) | owner 适用结果版本；null 时只允许 Blocked/Offline/Stale |

| Binding 字段 | 类型 | 约束 |
|---|---|---|
| control_contract_id | ASCII string | 已冻结：沿用当前 gate 的 1..64 个 `[A-Za-z0-9._-]` |
| control_contract_version | integer，1..2147483647 | 已冻结：沿用 execution binding 的正 Int32，不用新增 9 位十进制上限 |
| control_contract_sha256 | Hash | 必须匹配当前 control contract |
| runtime_contract_sha256 | Hash | 必须匹配当前 runtime contract |
| instance_id | Id | 当前选中实例 |
| generation_id | ASCII string，<=64 | 已冻结：结合 Supervisor 名称长度与 execution binding 的 `^poc\.[1-9][0-9]*$` gate |
| activation_epoch | Id | 当前 activation |
| lifecycle_id | ASCII string | `[A-Za-z0-9._-]{1,128}` |
| owner_epoch | Id | 当前 authority；重启不能复用旧 owner |

| Error 字段 | 类型 | 规则 |
|---|---|---|
| schema_version / kind | 1 / `codedb_error` | 精确类型和常量 |
| code | 固定十码之一 | INCOMPATIBLE_SCHEMA/SNAPSHOT_UNAVAILABLE/STARTING/EDITOR_OFFLINE/BACKEND_UNAVAILABLE/AUTHORITY_RETIRING/BINDING_CONFLICT/OWNER_EPOCH_INVALIDATED/BUSY/RESPONSE_TOO_LARGE |
| reason | ReasonText | 不混入半套 snapshot |
| project_identity | Nullable(ProjectIdentity) | 仅返回已验证身份 |
| binding | Nullable(Binding) | 验证完整才返回，不能半套 |
| current_snapshot_revision | Nullable(Revision) | 当前 authority 可验证时才有值 |
| operation_id | Nullable(Id) | 无关联操作为 null |
| retry_after_ms | null 或整数 0..900000 | 不授权客户端无限重试 |

## 2. 状态与空值约束

- observation 的 accepted time 与 result revision 同时非空或同时为 null；Ready 必须
  有 accepted time、result revision 和来源 revision，进一步配对/时效仍由 evidence gate
  验证。刷新失败仍可保留有效 Ready，不能用 refresh.failure 抹除 accepted result。
- Idle 无完成记录：operation/start/deadline/completed/failure 都为 null；保留成功完成
  记录时 operation/start/deadline/completed 都非空且属于同一次刷新，failure=null。
- Queued：operation、deadline 非空，start/completed/failure=null。
- Running：operation、deadline、start 非空，completed/failure=null。
- Failed：operation、deadline、completed、failure 非空；start 可为空，不能伪造开始。
- capability revision=null 时只能 Blocked/Offline/Stale；非空也不自动授予 Available。

## 3. Schema 之外必须验证的条件

schema 检查只是其中一步。JSON 解析前必须有 65536 bytes 上限、无 BOM、严格 UTF-8、
重复/大小写冲突字段拒绝和单对象检查；不能用 JSON.parse 丢弃重复字段后再称通过。
字符串须拒绝未配对 surrogate；project_root 的 maxLength 在 JSON Schema 按 Unicode
code point 计数，既定 4096 UTF-16 units 限制必须额外检查。ReasonText 还要检查 UTF-8
bytes。所有输入上限都在实际编码字节层执行，不能依赖 schema 注释。

路径 no-reparse/containment、canonical identity、当前锁/owner/binding、producer 注册、
source revision 顺序、Ready 配对/时效、操作 journal、deadline 原值及时间顺序都需运行
gate。纯样例 schema_valid 不意味着这些条件通过。fixture 路径和 hash 均为虚构，不读
该路径，不连接服务，也不证明任何实际后台正常。

## 4. 理由文本与程序判断

已冻结 wire 的 reason/failure 是有长度上限的字符串，只有 error.code 是固定十码枚举。
本草稿保持此结构：程序按明确 state/error.code 和内部 source reason code 工作，不能
解析人可读 reason。`NONE` 保留为无额外说明时的值，不向正常 snapshot 偷加 reason_code。

source-specific 理由码的有限集合将在下一组 source contract 中定义并投影成 ReasonText；
它们不能自动扩展当前 wire.error.code，也不能把 operation failure 伪装成 transport timeout。

## 5. 已确认的身份细化

用户已同意下列三项身份细化，主草案第 25.2/25.3 节与机器草稿已同步：

1. control id 上限 64；
2. version 为 1..2147483647 的整数，保留 execution binding 的正 Int32 边界；
3. generation 必须符合现有 `poc.<正整数>`，且最多 64 字符。

源码依据：`codedb-execution-binding.mjs` 第 103/112 行及 PS 对应 gate、Supervisor 的
`requiredGenerationId()`。各入口限制并不完全一致，此定义取其共同可接受范围，不声称
当前入口已经统一实现。

这些是已确认设计定义，未改变现有实现。以后更换 generation 命名需显式修改契约，
不能隐式放宽。

## 6. 样例与证据边界

19 个合成样例中，6 个预期接受：无来源、排队未开始、排队失败、刷新失败仍有有效
accepted evidence、Idle 保留真实完成记录、未验证身份的错误包。13 个预期拒绝分别
覆盖未知字段、嵌套缺字段、空 binding、无 revision 的 Available、单边 evidence、
排队缺 deadline、失败缺原因、状态维度混用、字符串/超界版本、超长原因、未知错误码
及不符合现有 gate 的 generation。

配套 schema 全对象使用 exact field set。当前环境没有现成 JSON Schema validator；
工件检查可核对 JSON 解析、引用闭合、字段集和本草稿所用关键字的约束，但不能称为
第三方标准 validator 认证。正式实现后仍需独立解析器/语义 gate 证据，Unity/MCP 未运行。
