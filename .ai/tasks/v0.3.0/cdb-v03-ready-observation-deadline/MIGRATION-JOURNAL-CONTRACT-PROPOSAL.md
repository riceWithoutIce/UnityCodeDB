# 迁移 journal：精确字段、文件进度与显式恢复候选

状态：`MIGRATION_JOURNAL_FROZEN / NOT_IMPLEMENTED / NOT_RUN`。
日期：2026-10-29。依据已冻结的 `MIGRATION-POLICY-BUDGET-PROPOSAL.md`；本文件是
Slice A 准备项之一的设计候选，不授权操作真实目录、锁、进程或消费者。

## 1. 单一职责与保留位置

journal 只回答本次迁移处理了哪些旧文件、每项完成到哪一步，以及哪些结果仍无法
确定。它不发布 Ready，不授予项目锁/进程退出权限，不替代业务 preflight，也不
充当 Supervisor 的 publication。唯一写者是通过当前准入的迁移 operation owner。

沿用每项目一份 archive，不按恢复次数建新目录：

```text
AIWork/.runtime/codedb/control/authority-archive/<migration_id>/
  journal.json
  journal.pending.json
  failure.json
  payload/<entry_id>.bin
```

后两份 JSON 只在需要时存在，分别是唯一准备文件与唯一有界失败诊断。payload 的
目标名完全由 entry_id 派生；不按源路径拼接子目录，不另开动态日志/receipt 文件。
普通 locator 不搜索 archive；恢复入口先验证项目，再定位唯一已知 migration_id。

先排他保留唯一 archive 目录，再排他准备并原子提交第一份 journal；这两步尚不
复制或移出源文件。目录创建后、首份 journal 提交前中断，属于无有效 journal 的
准备现场：保留、拒绝普通恢复，不自动接管/删除；只能由另行授权的维护处理。
第一份完整 journal 成功提交之前，禁止启动任何 payload 复制。

## 2. 通用类型与完整 journal

所有对象 exact，所有字段 required；只有明确 Nullable 的字段可 null。严格 UTF-8
无 BOM、单根对象、拒绝重复/大小写冲突字段；整个 journal 和其准备文件分别最多
262144 bytes。这里是磁盘业务记录，不套用 65536-byte SourceFact wire 上限。

Id/Hash/Revision/ProjectIdentity/UtcTime/ReasonText/Binding 沿用 Snapshot 已冻结
定义。时间表示实际记录/观察，不通过更新时间延长原请求；UTC 不作为跨进程单调钟。

顶层 exact 字段：

| 字段 | 类型/固定值 | 含义 |
|---|---|---|
| schema_version | integer，1 | 不回读旧 journal 别名或宽松版本 |
| kind | `codedb_authority_migration_journal` | 仅迁移 journal |
| project_identity | ProjectIdentity | 与当前已验证物理项目根一致 |
| migration_id | Id | 与唯一 archive 目录名一致，恢复不更换 |
| journal_revision | Revision | 本 journal 的成功提交版本；不冒充 source/commit/snapshot revision |
| updated_at | UtcTime | 形成本次候选记录的时间，不保证等于 rename 完成时刻 |
| origin_attempt | Attempt | 原迁移请求及其结果；终态一旦记录不再更改 |
| current_attempt | Attempt | 当前或最近一次获准尝试；显式恢复使用新 operation_id |
| inventory_json | 非空 string | 第 3 节完整冻结清单的原 JSON 文本，不含可变进度 |
| inventory_sha256 | Hash | 解码后 inventory_json 文本的严格 UTF-8 原字节摘要，不重排/归一化 |
| migration_state | `Active / Stopped / Completed` | 迁移整体进度，与原请求是否失败分开 |
| file_progress | FileProgress[1..128] | 与清单逐项配对，不作为额外文件发现机制 |

Attempt exact 字段：

```text
operation_id, binding, admitted_at, deadline_at,
state, completed_at, failure_code, reason
```

- operation_id 为 Id；binding 为完整当前请求 Binding；admitted_at/deadline_at 为
  UtcTime。形成准入时 deadline_at 晚于 admitted_at，仍受冻结的 20 秒及父期限约束。
- state 为 `Running / Failed / Completed`。Running 的 completed_at/failure_code/
  reason 均 null；Completed 的 completed_at 非空，其余两项 null；Failed 三项均
  非空，reason 为 ReasonText，failure_code 使用本节有限内部集合。
- 内部 failure_code：`COPY_FAILED / TARGET_UNCONFIRMED / SOURCE_CHANGED /
  REMOVE_UNCONFIRMED / JOURNAL_COMMIT_UNCONFIRMED / DEADLINE_EXCEEDED /
  OWNER_INVALIDATED / BUDGET_EXCEEDED / RECOVERY_BLOCKED`。不新增 wire error.code。
- 首次请求期间 origin_attempt 与 current_attempt 必须完全相同，同次提交更新。
  原请求终态后 origin_attempt 固定；新恢复只替换 current_attempt，不把原失败改成
  成功。历史操作终态由其真实 owner 保留，不在本 journal 累加无界 attempt/event 数组。
- 显式恢复必须携带原 migration_id、expected_journal_revision、新 operation_id 和
  当前绑定，通过项目 ownership 与恢复准入。它不能仅凭 journal 内的历史 binding
  取得权限；同一恢复请求重发保持同 id/同内容，不能重开另一尝试。
- 旧尝试未写终态就中断时，先证明其 writer/在途 I/O 已结束；本次恢复准入提交中
  将该未决尝试关闭为可归因的 Failed（例如 OWNER_INVALIDATED），completed_at 记录
  本次确认关闭的时间，不编造原进程退出时间或宣称原副作用未发生。原尝试若为首次
  请求，origin_attempt 同时固定该终态，再记录新 current_attempt.Running。
  重发已被后续恢复替换的旧请求，expected_journal_revision 不符即拒绝，不再次执行；
  无已保留终态时也不能推断成功或创建同 id 新尝试。

migration_state=Active 仅配 current_attempt.Running；Stopped 仅配 Failed；Completed
仅配 Completed 且全部文件 Removed。恢复成功后允许 origin_attempt.Failed 与
migration_state.Completed 共存，它们分别说明原请求结果和后来完成的迁移进度。
已经 Completed 的 journal 不再恢复写入；重复原操作只返回其已记录原结果。

## 3. 冻结清单与文件身份

inventory_json 解析后 exact 根字段：

```text
schema_version=1, kind="codedb_authority_migration_inventory",
project_identity, migration_id, observed_at, roots, files
```

project_identity/migration_id 与 journal 相同；observed_at 是完成该原始清单时的真实
时间。roots 为 1..8 项、files 为 1..128 项；无需迁移时不创建空 archive 占用额度。
原大小/hash/路径/身份一经首次提交不再
替换。恢复核对原清单，不能把“源已变化”静默变成新 inventory。

RootEntry exact：`{ root_id, layout, relative_path }`。

- root_id 为 Id。layout 仅 `VERSIONED_V1 / VERSIONED_V2 / LEGACY_FIXED`，对应
  当前已审阅的历史解码器，不允许以“任意版本”容纳将来未知格式。
- relative_path 以项目根为基准，只能是已冻结的 contract 旧根或 fixed 根形状；
  格式、完整旧身份/ownership 和退出证明仍须实际验证，layout 标签不是认证结果。
- 本 journal 可以开始复制时，列入处理的旧来源均须已被证明退出。不把原
  CURRENT_OWNER 分类直接等同于可复制；未退出/未知/受保护内容必须先拒绝。
  R3 已确认：旧来源稳定退出后才冻结最终 inventory，此前 discovery 不冻结活跃
  文件 hash。discovery/inventory 共用原扫描预算；最终冻结后任何源变化仍停止，
  不静默重算清单。

FileEntry exact：

```text
entry_id, root_id, relative_path, source_identity, byte_length, sha256
```

- entry_id 为 Id，root_id 必须匹配唯一 RootEntry；relative_path 相对该旧根。
  路径沿用 RecordRef 形状/4096 字符边界，另严格拒绝绝对路径、点段、反斜杠、ADS、
  Windows 非法字符/别名、大小写碰撞及重定向，不能仅因正则通过就访问。
- source_identity 为 FileIdentity：exact `{ volume_serial, file_id }`，分别为
  16 位、32 位小写十六进制，对应 Windows 卷序号和 128-bit 文件 ID；必须从已打开
  的普通文件取得。若所在文件系统不能给出可比较的可靠身份，明确拒绝本次迁移，
  不回退为路径+size/hash 相等。此处是设计要求，未选择或验证具体平台实现。
- byte_length 为 JSON 整数 0..4194304，仍满足对应旧格式更小上限；sha256 为 Hash。
  打开句柄、目录链 containment/no-reparse、原身份、尺寸和内容共同形成验证，文件
  ID 或摘要单独相同都不授予移出权。
- roots 按 root_id、files 按 entry_id 排序，各自唯一；逻辑源路径、物理文件身份
  和派生 payload 目标不得重复/碰撞。文件总大小仍最多 32 MiB。
- 旧 state/lock 的完整解码与配对来自原受验证字节，不伪造新 owner、source_revision
  或新 Binding 填补旧字段。保护资料不因出现在清单中就自动获准移出。

特别是同路径 fixed 旧锁：取得新锁以后，该路径可能已经代表新锁对象。绝不能把
新锁当作原清单文件归档/删除。若旧锁证据保留与新 ownership 无法同时满足，前置
条件不成立，停在旧 owner 收尾协议；不能靠本 schema 赋予覆盖锁的权限。

## 4. 每文件进度：先记意图，再做副作用

FileProgress exact：`{ entry_id, stage, archive_receipt, absence_receipt }`。
entry_id 与清单一一对应并按同序保存，无未知项/遗漏项。

| stage | archive_receipt | absence_receipt | 已持久记录的含义 |
|---|---|---|---|
| Planned | null | null | 尚无复制意图，不允许直接复制 |
| CopyIntent | null | null | 允许本次排他复制；复制是否完成可能仍未知 |
| Archived | 非空 | null | 目标已 flush、尺寸/hash 校验通过，凭据随 journal 成功提交 |
| RemoveIntent | 非空 | null | 已满足本次移出前检查，移出意图已成功提交；不代表源已消失 |
| Removed | 非空 | 非空 | 归档凭据保留，原源路径缺失已获得可归因确认 |

正常转换仅 `Planned -> CopyIntent -> Archived -> RemoveIntent -> Removed`。
每次前进先提交 journal，再开始下项副作用。失败不把 stage 改为笼统 Failed、丢掉
已完成阶段；使用 current_attempt.Failed + migration_state.Stopped 表达本次停止。

ArchiveReceipt exact：`{ target_identity, byte_length, sha256, verified_at }`。
target_identity 为目标 FileIdentity，尺寸/hash 必须与对应 FileEntry 相同；目标只能
是 payload/<entry_id>.bin，排他创建、普通文件、不跟随重定向。verified_at 为目标
检查实际完成时间，不是凭据提交时刻。目标存在但无已提交凭据，不能视为 Archived。

AbsenceReceipt exact：`{ observed_at, basis }`；observed_at 为实际确认缺失的时间，
basis 仅 `RemovalConfirmed / AbsentOnRecovery`。后者不声称上一次删除调用成功，
只记录恢复时已确认原源路径缺失、且其余归档/ownership/退出条件仍满足。

移出前复核必须与实际移出绑定到同一已验证文件对象，排除复核后被写入/替换的
窗口；不能“hash 路径，再按同名路径 delete”。若不能保持这种对象约束，本次拒绝。
移出方法及 Windows I/O 行为在获授权实施时提供独立证据，不以设计要求冒充实现。

## 5. 中断后的显式恢复矩阵

恢复先确认旧尝试 writer 与在途 I/O 已结束、当前项目 ownership 有效，再重新验证
原清单、适用退出证明、保护引用及目标凭据。超时/锁文件较旧/PID 不存在本身不能
证明这些条件。仍有可能迟到的旧 I/O 时，不启动新 writer 或复制/移出。

| 最后有效 stage 与现场 | 显式恢复允许做什么 | 必须停止的情况 |
|---|---|---|
| Planned，目标缺失、原源未变 | 新尝试提交 CopyIntent 后才复制 | 源变更、目标预先存在、保护条件无法证明 |
| CopyIntent，目标完整匹配、原源未变 | 核对排他目标归属，flush 并重新验尺寸/hash，提交 Archived；不再次复制 | 归属不明、半写目标、hash/身份异常；不覆盖/截断/自动删除半成品 |
| CopyIntent，目标缺失 | 证明原 writer/在途 I/O 结束且无目标副作用后，新尝试才可执行尚未发生的排他复制 | 无法证明无迟到 I/O；不能仅凭一次不存在就重试 |
| Archived，目标凭据匹配、原源未变 | 新尝试重新做移出前检查并提交 RemoveIntent | 目标变化、源丢失/变化；未记录移出意图却缺源时不推断本次已移出 |
| RemoveIntent，目标凭据匹配、原源仍是同一对象 | 新尝试重新检查并持久记录其当前尝试身份后处理尚未完成的移出 | 旧调用仍可能在途、源换成另一对象、目标无有效凭据 |
| RemoveIntent，原源路径已缺失 | 条件全部可证后提交 Removed + AbsentOnRecovery，不再次移出 | 路径/身份/目标或退出证明不完整；源路径出现替代文件时绝不删替代物 |
| Removed | 核对已存凭据；不再复制或移出该项 | 目标篡改或同路径出现未经解释的新资料，不自动清理 |

在 CopyIntent/RemoveIntent 上继续工作时，先持久提交新 current_attempt；各项即将
继续副作用前重做本项检查并提交当前意图，即使 stage 未变化也不能绕过。每项这种
恢复意图提交及其剩余阶段合计仍至多 4 次。已经 Removed 的项不再读取原源
payload，也不为方便恢复而重置 Planned。若需验证原 state/lock 等身份资料而源已
移出，只能使用已认证 archive 凭据所指的原字节；这只服务恢复，不作为运行 fallback。

原尝试的“每文件每轮最多一次”不因恢复静默续期。显式恢复是新有界尝试，只做未
完成部分、单项每轮仍至多一次；重新核对所需读量计入本次 32 MiB/四轮 128 MiB
及总期限。无法在剩余预算完成就停止，不以恢复为由循环重读。

## 6. journal 提交、大小预留与结果不明

- journal 自身只有同目录一个准备文件，排他准备、flush、原子替换 journal.json
  才是成功提交点；成功后 journal_revision 才推进。准备文件不自动晋升为有效记录。
  不复用 publication 文件、writer 或提交版本，不借 ReadSnapshot 做 journal I/O。
- 先对完整原清单、最终所有 receipt、双 Attempt 终态和最长理由预留编码空间，再
  开始首项 payload 副作用。完整组合超过 256 KiB 就提前拒绝，不边移出边发现满额。
  128 项与 4096 字符是分别的上限，不承诺最长路径下仍能同时容纳 128 项。
- 单次尝试初始/恢复准入提交最多 1 次，每项正常进度最多 4 次，再加最终完成或
  停止记录：保守计最多 515 次成功提交；不做 heartbeat/空轮询落盘，不产生第二份
  无界事件日志。515 次均按 256 KiB 上限计，journal 准备写入保守为 128.75 MiB，
  不能只按 payload 32 MiB 估计迁移成本。这是静态上界，尚无性能测量。
- 对 journal 写入/替换结果不明，不开始下一项副作用、不回复成功，不自动 retry。
  journal 可能仍停在上一已提交意图；不能声称失败状态一定已持久化。失败诊断只在
  能安全形成且不覆盖已有诊断时写入，最多一份/4 KiB，不具有成功/恢复授权作用。
- 同次恢复/迁移所有 journal I/O 都包含在原尝试剩余总期限内，不阶段重置；具体
  I/O 子预算与跨进程时钟关联在对应准备项落实。不擅自把 publication 的
  1500/500 ms 预算套用到业务 journal，也不把原子替换称为硬实时返回保证。
- 在途旧写入是否完成无法证明时保留同一现场；不能启动新尝试覆盖它。已结束 writer
  的显式恢复只采纳最终 journal.json 的完整有效内容，不用 pending 或 failure 拼接
  成功记录；缺失/损坏/不相容的有效 journal 交受控维护，不自动重建清单。

已冻结目录容量核算：32 MiB payload + 两份各 256 KiB JSON + 4 KiB 诊断小于
33 MiB。可用空间不足不能通过删除已保留证据腾空间。多个尝试仍共用同一份完整
journal 与进度，不保留每次 revision 的额外副本。

## 7. 冻结结果与后续工件

建议集中确认四项：

1. 单份业务 journal、原请求终态与当前恢复尝试分开；不生成 Ready/额外 authority。
2. 冻结原清单及文件对象身份，五阶段记录；复制/移出均先持久记意图，目标验真
   凭据先于移出，缺源确认不冒充上次调用成功。
3. 仅显式恢复同一 migration_id，半成品/来源变化/在途不明保留并停止；没有 journal
   的准备现场与损坏记录交受控维护，不自动覆盖/重建。
4. 完整组合先预留 256 KiB，所有 journal 读写计入同次剩余预算；接受静态写入上界
   的成本，运行是否达标留实施后测量，不承诺 20 秒内必然完成最大清单。

上述四项及字段/枚举已于 2026-10-30 按推荐整体冻结。下一步可生成本目录机器 schema、
有限合成样例与离线检查；这些只检查文档条件。实际文件身份、锁、flush/rename、
崩溃恢复、Windows 时序与性能仍未验证。旧 owner 具体实现和跨进程运行证据保持各自
实施后交付边界。

## 8. 机器设计工件状态

已生成 migration-journal.schema.draft.json、52 个合成文档、8 对转换和本目录两份
离线报告。60/60 与预期一致；10 个 exact 对象、44 处 local refs、10 个 ECMA patterns
及 4 个结束锚点已检查。详见 `MIGRATION-JOURNAL-ARTIFACT-CHECK.md`，不作为标准
validator/生产 parser/文件系统恢复的认证。真实 identity/锁/崩溃/I/O/性能未运行。
新协议 R1–R3 与字段/子预算已单独确认冻结，见 `MIGRATION-PROTOCOL-DETAILS-DRAFT.md`。
