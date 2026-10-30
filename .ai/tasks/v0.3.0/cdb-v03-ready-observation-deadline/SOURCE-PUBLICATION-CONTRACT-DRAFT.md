# Source / publication contract 内容草稿

状态：`SOURCE_CONTENT_FROZEN / PUBLICATION_CONTENT_FROZEN / OPERATION_SCOPE_TERMINAL_FROZEN / PUBLICATION_LIMITS_FROZEN / PREFLIGHT_VALIDITY_FROZEN / NOT_RUNTIME_CONTRACT`。

第 28–34 节身份、任期、revision、幂等和提交规则已冻结。用户已同意本文件第 9 节四项
内容规则，第 1–4 节来源字段、枚举、理由码及引用按第 9 节约束冻结；用户另已同意
第 10 节五项规则，第 5/6 节 publication 根结构与内部内容按其约束冻结。preflight 有效时长与到期规则已在
`PREFLIGHT-VALIDITY-PROPOSAL.md` 冻结。所有设计均不冒充现有实现。
这里只创建任务设计文档，不创建 payload/runtime contract，不运行 Unity/MCP。

## 1. 通用类型与外层来源身份

沿用 Snapshot 草稿的 Id、Hash、Revision、UtcTime、ReasonText、完整 Binding。所有
object 都为 exact field set；所有字段 required，只有明确的 Nullable(T) 允许 null。
不得使用任意键字典、隐式默认、旧别名或通用 `data` 扩展字段。

外层 SourceFact exact fields 已冻结：

```text
schema_version=1, kind="codedb_source_fact", project_identity, binding,
source_kind, operation_id, producer_epoch, source_revision, observed_at,
fact_json, fact_sha256
```

source_kind 仅 coordinator/observation/operation；operation_id 仅 operation 来源非空。
其余两种来源为 null；observation 检查 id 位于内层。完整编码消息 <=65536 bytes，含
fact_json 的外层转义。hash 覆盖解码后内层文本的 UTF-8 全部字节；不重排或重序列化。

内层 kind 必须与外层 source_kind 一一对应。schema_version 为 1，不能把旧整份 status
或 integration observation 原样当成新 fact。可以复用已经认证和验证的输入，但必须有
明确映射及完整新契约，不能增加双读 fallback。

FactRef 已冻结 exact fields：

```text
{ source_kind, operation_id, producer_epoch, source_revision, fact_sha256 }
```

它在父对象完整 project/binding 下解释。引用必须与已接受的完整 SourceFact 全部一致，
不能仅因 hash 相同、PID 相同或时间较近而配对；引用本身不是认证证据。

## 2. Coordinator fact：运行事实

已冻结 exact fields（状态/理由码关系见第 9.1 节）：

| 字段 | 类型 | 职责 |
|---|---|---|
| schema_version / kind | 1 / `coordinator_fact` | 唯一对应 coordinator 来源 |
| provider_state | starting/ready/draining/stopping/stopped/failed/restarting/exited | Provider 原始运行事实；不直接充当 backend.state |
| adapter_enabled | boolean | adapter 是否为本次配置所需 |
| adapter_state | disabled/starting/pending/building/watching/draining/stopping/stopped/failed/restarting | 当前 adapter 事实 |
| provider_query | ServiceFact | 查询服务 owner 的结论，不包含 Editor lease 裁决 |
| adapter_query | ServiceFact | adapter 查询服务结论，disabled 不伪造成功 |
| reason_code | CoordinatorReason | 有限集合，见下表 |
| detail | ReasonText | 有界说明，不能由 UI 解析成状态 |

ServiceFact exact fields：`{ state, reason_code }`，state 为
`Available | Starting | Unavailable | Disabled`。这些是内部内容枚举，不能添加到外部
CapabilityState；原观察时间沿用外层 observed_at，版本沿用来源 revision。

CoordinatorReason 已冻结集合：`NONE | SERVICE_STARTING | SERVICE_READY | SERVICE_DRAINING |
SERVICE_STOPPED | COMPONENT_FAILED | INDEX_NOT_READY | ADAPTER_DISABLED`。
ServiceFact 的 reason_code 采用同一有限集合，必须与其 state 相符。disabled adapter
使用 Disabled/ADAPTER_DISABLED；外部 query capability 如何对应具体查询路由必须在
接入表固定，不能用总体 Available 覆盖实际不可用的查询路径。

当前源码依据：Coordinator 的 sanitizeStatus、provider_state/adapter_state 赋值和
isLaunchReady/ADAPTER_OPERATIONAL_STATES。这里不搬运 PID、机器进程清单、全部 query
统计或 watched paths；它们是诊断/ownership 输入，不是首版快照热路径字段。

## 3. Observation fact：结果与原始证据关联

已冻结 exact fields（结果语义见第 9.2 节）：

| 字段 | 类型 | 职责 |
|---|---|---|
| schema_version / kind | 1 / `observation_fact` | 唯一对应 observation 来源 |
| check_operation_id | Id | 已准入共享检查，与调度记录关联 |
| phase | Running/Completed/Failed | Queued 由 Supervisor 调度记录表达 |
| evidence | Nullable(IntegrationEvidence) | 本次结果；失败时不能夹带前一次 evidence |
| reason_code | ObservationReason | 有限结果/失败分类 |
| detail | ReasonText | 不授予 capability/preflight 权限 |

IntegrationEvidence 已冻结 exact fields：

```text
{
  evidence_id: Id,
  observed_at: UtcTime,
  prerequisite: CheckResult,
  installed: CheckResult,
  configured: CheckResult,
  mcp_available: CheckResult,
  coordinator_fact_ref: FactRef
}
```

CheckResult 为 `Passed | Failed | NotChecked`。检查 owner 必须先验证实际配对输入，
才能报告结果；不能从 Coordinator ready 推导其他四项为 Passed。Coordinator 引用
必须可与 Supervisor 已接受的当前事实严格配对，并保留 evidence 自身原观察时间。
Supervisor 只做结构、身份、引用、revision、时间与统一发布 gate，不重新运行四项检查。

ObservationReason 已冻结集合：`NONE | CHECK_RUNNING | EVIDENCE_CONFIRMED |
PREREQUISITE_FAILED | INSTALLATION_UNCONFIRMED | CONFIGURATION_UNCONFIRMED |
MCP_UNCONFIRMED | RUNTIME_UNCONFIRMED | CHECK_FAILED | DEADLINE_EXCEEDED | CANCELLED`。

已冻结状态约束（与第 9.2 节共同适用）：

- Running 的 evidence=null，不宣称结果完成。
- Completed 的 evidence 非空；四项 Passed 且引用/当前 backend/lease/原 evidence
  freshness 全部满足才可能接受为当前 Ready。完成检查本身不等于 Ready。
- Failed 的 evidence=null，理由必须是实际失败/截止/取消分类；已有 accepted evidence
  单独保留在提交记录，不能塞进这次失败的 evidence 字段冒充新结果。
- evidence 的结果 revision 来自这份 Completed SourceFact 的来源版本；不是独立
  自报计数。保存其完整 envelope，保留生产者任期，不能跨任期比较裸 result_revision。

配对证明仍需保留检查 owner 对原输入的可归因记录；四个 CheckResult 字段或单独一个
hash 不能代替实际验证证据。具体从现有 materializer/operational observation 到该有限
内容的映射须在实施卡里列明，不引入旧 public status 的兼容别名。

## 4. Operation fact：preflight 与业务阶段

已冻结 exact fields（阶段约束见第 9.3 节）：

| 字段 | 类型 | 职责 |
|---|---|---|
| schema_version / kind | 1 / `operation_fact` | 唯一对应 operation 来源 |
| action | install/repair/upgrade/uninstall | 外层 operation_id 必须与已准入 action 匹配 |
| phase | Preflight/Running/Completed/Failed | 只报告自己操作的阶段 |
| preflight | Nullable(PreflightResult) | 未做检查为 null；不能为填快照自动检查 |
| journal_ref | RecordRef | 当前业务 journal 的严格引用，不是可执行路径 |
| reason_code | OperationReason | 有限分类 |
| detail | ReasonText | 不代表另一个操作的授权 |

PreflightResult 已冻结 exact fields（有效时长见独立冻结工件）：

```text
{ state: Allowed|Blocked, observed_at: UtcTime,
  valid_until: UtcTime, reason_code: OperationReason }
```

适用范围已由用户冻结：结果作用域为外层 binding + action + 本次已准入 operation_id，
旧检查结果不自动授权下一次 mutation。Allowed 不独自授权 mutation；执行
前仍验证当前 lease、身份、期望结果 revision 和 journal 原子阶段。不能用 observation
freshness 代替 operation-specific 的有效条件；四动作统一最长 10000 ms，
valid_until=min(observed_at+10000 ms, 原 operation deadline)，不因接收、重发或发布续期。
完整到期与执行阶段规则见 `PREFLIGHT-VALIDITY-PROPOSAL.md`；该窗口不限制整个操作耗时。

RecordRef 已冻结 exact fields：`{ relative_path, revision, sha256 }`；relative_path 为
项目 control 根内的已审阅 journal 路径（<=4096 UTF-16 units），禁止绝对路径、空组件、
`.`/`..`、反斜线或重定向。它只引用可验证的 owner 记录，不指示 Supervisor 执行脚本。
RecordRef 的 revision 必须由对应 journal owner 真实维护；不能给旧无版本 journal 填 1。

OperationReason 已冻结集合：`NONE | PREFLIGHT_ALLOWED | PREFLIGHT_BLOCKED |
JOURNAL_STAGE_CHANGED | OPERATION_COMPLETED | OPERATION_FAILED | AUTHORITY_DRAINING |
DEADLINE_EXCEEDED | CANCELLED`。

Completed/Failed 必须对应可验证 journal 终态；phase=Preflight 不产生业务副作用。
如果现有 journal 无对应 revision/阶段证据，实施需显式补协议，不能把提交文件成功
当作业务 mutation 成功。这里不改变各操作的 ownership/外部进程终止边界。

## 5. publication-state：唯一提交的已冻结 exact fields

路径已冻结为 `control/supervisor/publication-state.json`。已冻结根对象：

```text
{
  schema_version: 1,
  kind: "codedb_publication_state",
  project_identity: ProjectIdentity,
  binding: Binding,
  commit_revision: Revision,
  committed_at: UtcTime,
  admissions: AdmissionRecord[],
  registrations: RegistrationRecord[],
  accepted_sources: SourceFact[],
  accepted_observation: Nullable(SourceFact),
  internal_facts: InternalFacts,
  operation_observations: OperationObservation[],
  published_snapshot: Nullable(Snapshot)
}
```

各数组必须有有限数量上限、唯一键及稳定排序；已冻结上限见
`PUBLICATION-BUDGET-PROPOSAL.md`。published_snapshot 是嵌入的完整对象，不是只指向可变投影的路径。

| 记录 | 已冻结 exact fields | 唯一键/规则 |
|---|---|---|
| AdmissionRecord | admission_id, source_kind, operation_id, expected_producer_epoch, execution_ref, state | admission_id；state=Admitted/Consumed/Retired；execution_ref 为 RecordRef，指向已验证启动/operation 记录 |
| RegistrationRecord | registration_request, producer_epoch, state | registration_request 使用第 29 节完整请求；state=Active/Retired，作用域/幂等请求内容完整保存 |
| accepted_sources | 第 31 节完整 SourceFact | source_kind + operation_id 当前登记任期；每槽位只保留最新已接受事实 |
| accepted_observation | 完整 observation SourceFact 或 null | 仅有效接收过的 Completed 结果；可早于最新进度/失败 fact，保留原始任期/时间/字节 |
| OperationObservation | operation_id, fact_ref, journal_ref | operation_id；fact_ref 为 FactRef，journal_ref 为 RecordRef，与 accepted operation 事实一致 |

registration_request 的 project/binding 必须与根一致，source/operation/admission 关系必须
可配对。admission 是授权引用，不能仅凭任意 UUID 存在就创建进程。已消费准入不能换
request id 再产生任期；退休记录必须保留防重放效力，不能按连接超时回收。

accepted_observation 用于保留完整旧结果的关联，不直接决定当前 Ready。任期退休、
binding/owner 改变、后台确认故障或 evidence 到期后，旧结果不能自动重获有效性；
是否只作历史由当前统一 gate 明确表示，不能重新发布时间续期。

## 6. Supervisor 内部事实（已冻结）

InternalFacts exact fields：`{ backend, editor, refresh }`。每个内部记录都有真实的
revision 和原 observed_at，并与根 binding/owner 关联；不注册新的内部 producer。

| 区块 | 已冻结 exact fields |
|---|---|
| backend | revision, observed_at, state, reason_code, coordinator_fact_ref |
| editor | revision, observed_at, service_eligibility, last_lease_observed_at, reason_code |
| refresh | revision, observed_at, state, operation_id, started_at, deadline_at, completed_at, failure_code |

backend.state 使用已冻结 BackendState，coordinator_fact_ref 为 Nullable(FactRef)，启动/
停止等内部真实事件允许无 Coordinator 输入，不得伪造 Provider 在线事实。editor 的
资格和 lease 时间分别使用已冻结枚举与 Nullable(UtcTime)。refresh 的状态/时间关系
使用已冻结第 33 节；failure_code 仅 Failed 非空，仍需投影成 wire.failure 说明文本。

内部理由码按固定区块分开，冻结如下；不保留可在所有区块任意使用的 InternalReason：

| 字段 | 有限冻结集合 |
|---|---|
| backend.reason_code | START_ADMITTED / COORDINATOR_FACT_ACCEPTED / SOURCE_UNCONFIRMED / AUTHORITY_DRAINING / AUTHORITY_STOPPED / AUTHORITY_FAULTED |
| editor.reason_code | EDITOR_ONLINE / EDITOR_OFFLINE / LEASE_UNVERIFIED |
| refresh.failure_code | null 或 CHECK_FAILED / RUNTIME_UNCONFIRMED / DEADLINE_EXCEEDED / CANCELLED |

refresh 只有 Failed 时 failure_code 非空；Queued/Running/成功 Idle 不另存一份阶段
reason_code。证据到期、preflight 到期只改变各自适用性和快照投影，不借 backend 的
reason_code 表达；不能把刷新失败映射成后台 Starting。详细条件见第 10.4 节。

reason_code 只在该有限内部内容里使用，不向 wire snapshot 新增字段；描述文本由已
定义的映射生成。后台内部观测不填成集成 Ready，不代替 operation preflight。

## 7. 已冻结行为与剩余有限事项

第 1–4 节来源内容已按第 9 节冻结，第 5/6 节 publication/内部内容已按第 10 节冻结。
以下列明已确认行为与仍待定的具体事项：

1. **preflight 适用范围（已冻结）**：只绑定本次已准入 operation，不让旧检查结果自动授权
   下一次操作；快照展示与执行前检查分离，执行前仍检查当前身份与 lease。
2. **内部容量（已冻结）**：publication 4 MiB，admissions/registrations 各 256 条
   （含退休），operation 当前事实最多 16 条；其余分项上限及准入保留空间规则见预算
   工件。周期刷新不消耗新登记，满额 BUSY，不删除围栏、不自动换 owner。
3. **提交预算（已冻结）**：最多一个准备文件与一份失败诊断；提交总逻辑预算
   1500 ms，结果不明最多核对一次、500 ms，包含在总预算与父剩余 deadline 内。
   命名、ownership、清理、迟到 I/O 围栏和全部附加限制见预算工件。
4. **到期与终态**：refresh terminal 保留到下一次刷新准入或当前 binding/owner 退出
   **已冻结**。普通读取不清除；重复请求合并到已有检查不算下一次准入，准入失败也不
   清除。accepted evidence 独立保留，不能随 terminal 清除。各动作 preflight
   有效窗口及到期规则已在独立工件冻结，最长 10000 ms，不在同次 operation 内自动重查。

第 1–4 项中标明的行为及预算已获用户同意；来源字段、枚举另按第 9 节获批。第 2/3
项完整冻结记录见 `PUBLICATION-BUDGET-PROPOSAL.md`，仍标为未测量的设计预算。
机器 schema 与样例已形成设计工件，见第 11 节。迁移入口草稿已形成，规则/预算已冻结；具体剩余准备项见
`SLICE-A-IMPLEMENTATION-READINESS.md`，不将整组标记 DESIGN_READY；schema 完成也不等于运行 gate 已实现。

## 8. 设计场景与后续证据

| 场景 | 预期 |
|---|---|
| Coordinator ready，但 Editor lease 已失效 | 可保留运行事实；服务准入仍按 EDITOR_OFFLINE 关闭 |
| 最新 observation Failed，旧 accepted result 尚有效 | 保存两份不同事实及原 revision/时间，不用失败替换 accepted evidence |
| old producer 的同号结果晚到 | 登记任期不匹配拒绝，hash 相同也不恢复发布权 |
| Operation preflight Allowed，执行前 binding 或 lease 改变 | 执行准入拒绝，不靠快照 Allowed 重放副作用 |
| 队列过期，尚未开始检查 | Failed/started_at=null，保留原 deadline 与真实 completed_at |
| publication 原子替换完成后响应丢失 | 当前 owner 可幂等重读；重启则换 owner 并重新登记，不恢复旧 Ready |
| 业务 journal 表示阶段已执行，publication 尚未记录 | 由业务 owner 根据原 journal 恢复，不自动再次执行 mutation |

本轮是字段/职责草稿审查，未运行这些场景。正式 schema、有效/无效实例、语义 gate
拒绝矩阵与隔离崩溃点验证分别保留，不把 Markdown 字段表称为已实现 parser。

## 9. 四项来源内容规则（已冻结）

2026-10-29 用户已同意本节四项规则，标记为 `SOURCE_CONTENT_FROZEN`。
本节将第 1–4 节的来源字段与关键语义形成冻结决定。只涉及来源内容；
publication 根结构、内部事实理由码、完整机器 schema 和 preflight 有效时长不随本节
自动获批。字段表与本节的跨字段约束共同构成来源内容设计，不能只检查字段存在。

### 9.1 Coordinator：组件事实与各自查询结论

采用第 2 节 exact 字段集、Provider/adapter 状态枚举和有限 CoordinatorReason；
provider_query 与 adapter_query 各用 `{ state, reason_code }`，不增加总体 Ready 字段。

| ServiceFact.state | 允许的 reason_code |
|---|---|
| Available | SERVICE_READY |
| Starting | SERVICE_STARTING / INDEX_NOT_READY |
| Unavailable | SERVICE_DRAINING / SERVICE_STOPPED / COMPONENT_FAILED / INDEX_NOT_READY |
| Disabled | ADAPTER_DISABLED，仅 adapter_query |

provider_query 不允许 Disabled。adapter_enabled=false 必须对应 adapter_state=disabled、
adapter_query=Disabled/ADAPTER_DISABLED；启用时不能使用 Disabled。组件 ready 或
adapter pending/building/watching 不单独证明查询 Available，仍由实际服务 owner
按该查询路径的可执行条件产生结论。查询入口实施卡须列明路由所需的组件，不能用
provider 可查来授权一个仍需不可用 adapter 的请求。

这些字段不报告 Editor lease、安装/配置检查或维护准入。顶层 reason_code/detail
说明组件总体事实，不替代两个 ServiceFact 的明确结论。NONE 可作顶层无额外说明，
不进入上述 ServiceFact 状态映射。不读取 detail 来改变程序状态。

### 9.2 Observation：检查完成与检查失败分开

采用第 3 节 exact 字段集、IntegrationEvidence 和有限理由码，明确以下两类结果：

| phase | evidence | 含义与旧结果处理 |
|---|---|---|
| Running | null | 只有进度；不替换 accepted evidence |
| Completed | 非空 | 形成新的、可验证的检查结论，可为通过或否定结论 |
| Failed | null | 本轮未形成可接受结论，例如执行失败/超时/取消；不覆盖仍有效旧 evidence |

Completed 不等于全部 Passed。前置检查发现实际失败，后续未执行项可为 NotChecked；
不能填成 Passed。否定 Completed 至少有一个真实 Failed，首个非 Passed 项必须是
Failed；NotChecked 只用于该失败之后因依赖而未执行的项。没有形成结论、只有未检查
项时不能发布 Completed。结构、身份、来源版本、引用与原时间验证通过的新 Completed 结论
替换 accepted_observation；真实发现安装/配置失效等否定结果，必须使旧 Ready 失效。
若本轮只是 Failed，则旧结果按原 freshness 与当前统一 gate 决定是否仍可使用。
拒绝的畸形/外来/过期来源结果不构成新的否定证据。

Completed 全部 Passed 时 reason_code=EVIDENCE_CONFIRMED，这只表示检查结论通过，
整体 Ready 仍需当前 backend、lease、引用有效性和 freshness gate。否定 Completed
按 prerequisite、installed、configured、mcp_available 的固定顺序选择首个非 Passed
项，依次映射 PREREQUISITE_FAILED、INSTALLATION_UNCONFIRMED、CONFIGURATION_UNCONFIRMED、
MCP_UNCONFIRMED，保留所有实际 CheckResult。不从多个失败中任意挑选文本。
Running 使用 CHECK_RUNNING；Failed 使用 CHECK_FAILED/DEADLINE_EXCEEDED/CANCELLED/
RUNTIME_UNCONFIRMED。外层 envelope 或引用校验失败直接拒绝，不能伪造来源的 Failed。

IntegrationEvidence.coordinator_fact_ref 保持非空且仅能引用 coordinator 来源，
operation_id=null。缺少可验证配对事实时不能构造 Completed，也不能用虚构 revision
填满 evidence。原始配对输入的可归因记录仍由检查 owner 保留，Supervisor 不重做检查。

### 9.3 Operation：本次 preflight 与 journal 阶段

采用第 4 节 exact 字段集、PreflightResult、四种 action 和有限 OperationReason。
preflight=null 只表示尚无检查结果，不能因此开始业务 mutation；Blocked 也不能进入
有副作用的 Running 阶段。

| 条件 | 已冻结规则 |
|---|---|
| 尚未完成 preflight | phase=Preflight，preflight=null，无业务副作用 |
| preflight 形成结论 | state=Allowed/Blocked，分别使用 PREFLIGHT_ALLOWED/PREFLIGHT_BLOCKED |
| 开始有副作用阶段 | 必须曾通过本次操作 preflight，并在执行准入时重新验证当前身份、lease、期望 revision、有效条件及 journal 阶段 |
| Completed/Failed | 对应真实 journal 终态；publication 成功不能代替业务成功 |

preflight.observed_at 与 valid_until 都是真实 owner 记录，valid_until 必须晚于
observed_at；有效时长与到期规则已另在 `PREFLIGHT-VALIDITY-PROPOSAL.md` 冻结。本次 preflight 不
跨 operation 复用，普通显示不触发检查。已经准入的原子阶段按既定 journal/drain
规则收尾，不能因时间到期就自动重做副作用或撤销已经发生的阶段。

### 9.4 引用：定位已验证事实，不产生权限

采用第 1/4 节 FactRef、RecordRef 的 exact 字段集及现有长度边界：

- FactRef 在父 project/binding 内解释，匹配 source_kind、operation_id、producer_epoch、
  source_revision 和 fact_sha256 全部字段；coordinator/observation 引用的 operation_id
  为 null，operation 引用必须对应本次已准入操作。
- RecordRef 仅指向对应 owner 的受控记录，由真实 revision 和摘要配对；相对路径遵守
  已审阅 containment/no-reparse gate。路径存在、hash 相同或 PID 相同都不授予权限。
- 不能以旧字段、别名、默认 revision=1 或整份 legacy status 替代新内容；不能加通用
  data、动态扩展字典或前台补探测。缺少必要结果时明确缺失/禁用或拒绝不完整 fact。

本轮已冻结第 1–4 节所列来源字段及本节约束，依然不代表 production
parser、journal revision 改造或证据链已经实现。机器 schema/样例检查与真实运行验证
继续分别交付，不将本次讨论写成运行 PASS。

## 10. Publication 内部结构：五项规则（已冻结）

2026-10-29 用户已同意本节五项规则，状态：`PUBLICATION_CONTENT_FROZEN`。采用第 5/6 节 exact
字段集，并集中补齐引用、登记状态和内部区块的语义。三类外部来源字段、预算及
preflight 规则沿用已冻结决定；这里不新增 publisher、来源进程、动态字典或兼容路径。

### 10.1 根对象是一份完整提交

根使用第 5 节的 13 个 exact 字段，schema_version=1，kind=codedb_publication_state。
所有字段 required，仅 accepted_observation 与 published_snapshot 可为 null；数组
空用 []，不能省略或填 null。完整 project_identity/binding 非空，所有嵌套来源和登记
必须同属该项目及 owner/binding。根的 committed_at 是准备本次提交时捕获的记录时间，
不承诺等于原子替换完成的瞬间，也不能代替来源或 evidence 的原 observed_at。

commit_revision 对每次完整成功提交递增；published_snapshot 的 revision 只在形成
新快照时递增。登记提交若不改变快照内容，可原样携带上份完整 snapshot 及其原发布
时间；不能为刷新时间戳制造新快照。source revision 仍由各自来源维护，不互相复制。

published_snapshot=null 只表示本次尚无可验证快照，不允许省略相关内部事实或从旧
投影补齐 Ready。有 snapshot 时，其 project/binding 与内部事实及已接受结果必须
一致；不能把新登记配一份外来或旧 owner 的 Ready。读者不能读根对象后自行重跑检查
拼出另一份快照；重启恢复仍按新 owner 规则处理，旧 snapshot 仅为历史。

### 10.2 准入与登记只有一套状态机

AdmissionRecord/RegistrationRecord 采用第 5 节 exact 字段。已冻结原子状态转换：

| 事件 | 同一次提交中的结果 |
|---|---|
| 基础准入通过 | admission=Admitted，尚无 registration；已有真实 execution_ref |
| 首次有效登记 | admission=Consumed，创建唯一 registration=Active 及 Supervisor 签发的 producer_epoch |
| 未登记前取消/关闭准入 | admission=Retired，不生成 registration 或 producer 任期 |
| 已登记来源退休 | admission=Retired，关联 registration=Retired；旧任期不再接受新事实 |

已退休状态不能恢复 Active；替换使用新的 admission/登记，并遵守先围栏、验证旧
自有来源退出、再激活新来源的既定顺序。基础准入不等于业务副作用获准，Consumed
只指该准入已用于登记，不能解释为操作成功。execution_ref 的记录由实际启动/
operation owner 维护，Supervisor 只验证引用，不接管其业务 journal。

admissions 按 admission_id 排序；registrations 按 registration_request_id 排序。
两种 id 各自唯一，一条 admission 最多对应一条 registration。当前 coordinator 与
共享 observation 各最多一个 Active 登记；operation 按已准入 operation_id 唯一。
同 key 异内容不覆盖，退休/幂等记录仍受已冻结的 256 条额度与防重放规则约束。

### 10.3 最新来源与已接受检查依据分开

accepted_sources 按 coordinator、observation、operation 的固定来源顺序，再按
operation_id 排序；同槽位最多一份最新已接受事实，遵守已冻结的 18 条/每条 64 KiB
限制。事实必须有对应有效接收时的准入/登记，不能因存入数组就获得发布权。

coordinator/observation 槽位只保留当前任期事实，退休后不作为当前输入。operation
的已验证终态事实允许在来源退休后作为只读结果保留，直到符合已冻结的投影移出条件；
退休来源不能再更新该结果。保存终态与继续授予生产者权限是两件不同的事。

accepted_observation 保留最近一份通过接收 gate 的完整 Completed SourceFact，包含
真实通过或否定结论；新 Running/Failed 不覆盖它。过期/退休后可以保留历史，但历史
不能靠新时间戳重获 Ready，也不能跨 binding/owner 带入当前结果。

Coordinator FactRef 在 observation 结果接受时必须与当时已接受的当前事实严格配对。
接受后，该引用固定表示原检查依据，不因后续普通 revision 推进改写，也不要求每次
Coordinator 更新都使旧 evidence 作废。只有当前运行条件、身份/任期、必要输入或
freshness 等实际有效条件变化，才按统一 gate 失效；不能用“裸 revision 不相等”
作为唯一失效理由。快照读取不重读历史文件验证这条引用。

历史配对的可归因记录仍由检查 owner 按已冻结边界保留；它不要求 publication 增加
无限 Coordinator 历史数组。内部 backend.coordinator_fact_ref 则指向本次投影实际
使用的当前 Coordinator 事实，与原 evidence 的历史依据分开。两种引用不能混用。

### 10.4 内部事实只保留 backend/editor/refresh

采用第 6 节三个 exact 对象与按区块划分的有限理由码，不增加通用健康检查或内部
producer。各自 revision/observed_at 只能由真实事件更新；读取、重复通知或客户端
重连本身不生成新事实，发布时刻不冒充观察时刻。

| 区块 | 允许输入与理由约束 |
|---|---|
| backend | 已验证启动/退休/drain/停止/故障及当前 Coordinator 事实；START_ADMITTED 对应 Starting，AUTHORITY_DRAINING/STOPPED/FAULTED 分别对应 Draining/Stopped/Faulted |
| editor | 已验证 lease 汇总；Online/Offline/Unknown 分别使用 EDITOR_ONLINE/EDITOR_OFFLINE/LEASE_UNVERIFIED |
| refresh | 已准入共享检查的 Queued/Running/Idle/Failed 调度事件；时间及终态保留关系按已冻结规则 |

COORDINATOR_FACT_ACCEPTED 表示使用当前 Coordinator 事实生成 backend 投影，不等于
强制 Running；其结果仍可能为 Starting/Degraded/Faulted 等真实状态。
SOURCE_UNCONFIRMED 表示当前必需来源失去确认，投影为 Degraded，不制造后台重新
启动；真实初始启动仍使用 START_ADMITTED/Starting。没有当前 Coordinator 输入时其引用可
为 null，不能继续引用已退出来源伪造当前运行事实。authority 的真实故障优先于
来源未确认；来源故障、lease 离线和 observation 失败不能互相冒充。

editor.last_lease_observed_at 为最近一次真实验证 lease 的时间；从未验证为 null。
Online 必须有当前有效 lease；Offline 可保留最后真实时间，Unknown 不伪装 Offline
或 Online。refresh.failure_code=CHECK_FAILED/RUNTIME_UNCONFIRMED 用于实际检查失败/
来源不可确认，DEADLINE_EXCEEDED/CANCELLED 用于真实截止/取消，不能只看异常文本猜测。

证据/preflight 到期由现有 owner/调度产生适用性变化，并在同一完整 snapshot 中发布；
不会生成一份新的来源成功、不改写原时间，也不为了放理由码扩展 backend 或把维护
操作塞进 refresh。外部 wire.reason/failure 仍为有界文本，十个 error.code 不扩充。

### 10.5 操作引用是派生索引，snapshot 是输出

operation_observations 只是一份有界已验证索引：按 operation_id 排序并唯一，字段为
operation_id/fact_ref/journal_ref。fact_ref 必须精确匹配本次 accepted_sources 中
对应 operation 的完整事实；journal_ref 必须与该事实内 journal_ref 相同。不得拥有
独立 revision、writer、阶段或另一份成功判据，也不能先写索引再等待事实补齐。

索引与事实及 snapshot 同一次提交更新；无对应操作事实就无索引项。业务 journal
的真实写入和恢复仍属于 operation owner，publication 不能替它补阶段或重做副作用。
published_snapshot 是同次已验证输入的完整输出，不反过来覆盖源事实。检测到引用、
阶段、身份或理由不一致时，拒绝该候选提交，不能任选一份“较新数据”兜底。

本节及第 5/6 节已冻结，继续生成设计目录中的机器 schema、合成样例与语义拒绝矩阵；
文档对齐不代表新 parser 或恢复行为已实现/验证。

## 11. 机器 schema、样例与离线证据

状态：`DESIGN_ARTIFACT_CHECK_PASS / RUNTIME_GATES_NOT_RUN / MIGRATION_POLICY_BUDGET_FROZEN`。
三份 schema 已形成：`source-content.schema.draft.json`、`source-wire.schema.draft.json`、
`publication-state.schema.draft.json`；对应内层来源、外层来源/登记消息和完整内部提交。
它们只位于任务设计目录，不进入 payload 或 manifest。公共 Snapshot schema 原文件
未修改，按本地可达定义复制引用，不引入外部网络 schema。

`source-publication.examples.json` 含 49 个合成样例，`source-publication.design-check.json`
记录 49/49 与预期一致：19 接受、30 拒绝，其中 16 个结构拒绝，14 个结构合法但违反
文档约束。审查覆盖跨 schema 47 处 exact object 定义及 245 个本地引用；不是标准
validator 认证，也不证明实际 producer、lease、历史检查依据或 journal 真实有效。

`source-publication.regex-check.json` 记录 9 个 ECMA 正则编译及 4 个结束锚点样例通过。
完整覆盖范围、生成/检查脚本、静态容量核算及未运行的语义拒绝矩阵见
`SOURCE-PUBLICATION-ARTIFACT-CHECK.md`。真实认证/ownership/单调时钟、Windows I/O、
并发快读、崩溃点、Unity/MCP 和人工验收均未运行。
