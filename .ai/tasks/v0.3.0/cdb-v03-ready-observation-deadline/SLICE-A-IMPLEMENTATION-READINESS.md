# Slice A 实施范围与准备复核

状态：`SCOPE_ALIGNED / THREE_DETAILS_FROZEN / IMPLEMENTATION_NOT_AUTHORIZED`。
日期：2026-10-29。源码基线：`3beb2c7ff35ce2159273a5f795b6f2e54ff427fb`，poc.52。
本卡是可审阅的实施边界候选，不授权 Coder、生产改造、运行迁移或提交/打包。

五项剩余事项已合并到 `BATCH-ALIGNMENT-REVIEW.md` 做集中评审；该表只合并评审上下文，
不合并职责、写者或成功判据。

本轮新增 A2、A3 和 A5 候选工件；它们只细化批量评审内容，不改变已经冻结的迁移预算、
publication、preflight 或 Slice E 门槛。

本轮文档一致性检查通过：7 份 Markdown 的围栏、任务工件引用与迁移状态一致；
33 MiB 组合预算算术通过；20 个基线源码锚点/行号/摘要仍匹配。既有 schema/样例未
修改，未重复运行其检查；tracked diff 为空，设计文档为 untracked，不代表未写文件。

## 1. 复核结论

三组设计工件已形成：Snapshot schema/样例，Source/Publication schema/样例，以及
20 个源码入口锚点和迁移规则/预算。迁移预算已由用户确认；没有新的容量决策待定。
Slice A 范围已对齐，尚不能宣布生产实施准备全部完成。

此前三项设计已批量冻结；第 4 节列出其具体工件完成条件。生产 parser、真实调用链、崩溃点测试与
人工验收是实施后交付，不要求在代码尚未编写时取得 PASS。后续如发现已冻结设计
无法落地，明确返回冲突与影响，不静默增加 fallback 或扩大职责。

## 2. 拟实施范围

| 工作单元 | Slice A 边界 | 完成证据 |
|---|---|---|
| 严格输入解析 | Snapshot/error、SourceFact、登记和 Publication 的 exact 类型、字节/字段拒绝；解析前保留重复字段等信息 | 原始字节正反例，拒绝发生在信息丢失前；不以草稿检查器充当生产 parser |
| 项目 locator | C#/Node/PS 复用同一项目根规则；contract 只参与 binding，不选择第二 authority 根 | 对应入口接入表、共享路径/身份样例、同项目不同 contract 的唯一根验证 |
| Authority gate | project/contract/instance/generation/lifecycle/owner 与已准入 producer 任期；请求拒绝不误停健康后台 | 单一校验次序、身份不符/退休/晚到结果与无副作用证据 |
| 登记和提交围栏基础 | 实现 A 的 gate 所必需的准入/登记持久化、幂等、退休与唯一提交校验；按冻结容量预留 | 成功回复在提交后、同号异内容拒绝、旧任期无写权、提交结果不明不回复成功 |
| 历史入口隔离 | 旧身份与旧根只进入显式迁移分类；正常入口不导入旧 Ready、revision 或 authority | 有界分类/冲突场景；同路径旧锁不覆盖、不整体搬目录 |

登记与提交基础不扩张为 Slice B 的完整事实组装、能力投影或 Manager 展示切换。
表中入口接入以 `control-root.entry-map.json` 为差距索引；A/B、A/C、A/D 共用入口只
处理 A 的路径/身份 gate，不代表该文件全部职责均纳入 A。

当前 `LATE_RESULT_DISCARDED` 等设计事件名不新增 wire error.code；错误 envelope
仍使用已冻结十码，来源拒绝与操作终态按各自消息表达，不把事件名直接上网线。

## 3. 与后续切片的依赖边界

- Slice B 才接完整 Published Snapshot 投影与共享 observation 来源；A 不靠伪造
  snapshot/revision 或前台补探测来演示 Ready。
- Slice C 才接 Fast Lane/订阅和 Manager 读取切换；A 不承诺状态响应时间已改善。
- Slice D 才落实多客户端配额和对应在线资格/drain 规则；A 不提前改变实际 Unity、
  Play/Edit、MCP 会话与后台生命周期，不在真实消费者上切换新候选。
- Slice E 的显式回退/归档仍保留独立授权及其前序验收条件。A 可建立严格历史分类、
  拒绝与围栏；本卡不自动把真实旧 owner 退出、文件移出或回退执行提前到 A。

主设计早期所述 A 验证“旧 authority 退出”在这里需明确为：隔离场景证明退出 gate
和旧来源失权；真实进程收尾与历史资料处置仍须有具体协议、操作授权及对应实施卡。
这项范围解释已随 A1–A5 批量决策对齐，不修改 Slice E 已冻结的开始条件。

## 4. 三项具体准备与完成条件

| 准备项 | 需要补齐的设计工件 | 关闭条件 |
|---|---|---|
| 迁移 journal exact schema | 根/逐文件记录的精确字段、身份/原清单摘要、阶段和归档凭据；源移出结果不明的表达；显式恢复身份与保留位置 | 能表达复制前、复制后未记录、凭据已提交未移源、移源结果不明、完成；所有状态有有限样例及拒绝规则，满足现有 256 KiB/33 MiB 预算 |
| 旧 owner 受控收尾协议 | 对四类迁移分类分别定义谁认证/发起、旧退出请求与回复、如何证明退出、超时与结果不明；区分旧 fixed 同锁与 contract 旧根 | 无新锁 ownership 不越权停旧 fixed；持锁也不能任意 kill；必要子预算在已冻结 20 秒及父剩余时间内，未证实退出不启动新 authority |
| 跨进程 deadline/时钟关联 | 哪个 owner 持有单调计时、请求如何传剩余期限、接收/排队/提交如何只扣减；UTC 与单调钟关系、重启/恢复和迟到完成规则 | 不比较不同进程的裸单调时间；UTC 回拨、排队、重发、重启均不延长原请求；显式恢复形成新有界准入且不自动重复已完成副作用 |

第一项已形成 `MIGRATION-JOURNAL-CONTRACT-PROPOSAL.md`：单份 journal、冻结原清单、
原请求与当前恢复尝试、五阶段文件进度、凭据和结果不明的恢复矩阵。状态为
`MIGRATION_JOURNAL_FROZEN`；A2/A3/A5 同步冻结，机器工件和实现证据仍须完成，不代表获准实施。

三项设计按批次确认；下一步完成机器工件和具体实施任务卡，再集中取得实施授权。三项草稿只写设计目录和合成数据；发现需修改已冻结内容时单列修订决定。
不为了填满 journal 字段而引用未验证 runtime、枚举真实目录或编造 source_revision。

## 5. 获授权实施后的验证与交付

实施前保存获授权范围、基线 SHA、实际文件清单与原有 dirty 状态。若届时源码摘要
发生变化，先更新受影响入口差距，不用旧行号/SHA 冒充新代码证据。

实施后按稳定快照交付：

1. Base/Head 或等价可归因的内容摘要、变更清单、新调用链和冻结条款对应关系。
2. 原始 wire 拒绝、身份/任期 fencing、登记幂等/容量、同项目唯一根、同路径旧锁
   冲突及晚到结果的 source/isolated 证据。提交基础涉及的崩溃点单独记录。
3. 未运行项明确标记：Unity/runtime、MCP/consumer、Windows 真实故障注入、性能、
   人工验收及发布。静态/合成结果不能提升为这些验收结论。

复审仅在开发交付稳定快照后进入，只读集中核对冻结需求与约定证据；findings 一次性
返回用户。没有授权不委派子 agent，不在审核中直接追加开发工作或启动自动修复。

## 6. 停止与交还条件

旧锁占用、混合布局、未知文件、ownership 无法证明、保护 journal/lease 未收尾、
预算满或 I/O 结果不明，都保留现场并按冻结规则拒绝。不尝试兼容旧格式继续运行、
删除围栏腾容量、自动换 owner、扩大扫描或重做业务副作用。

若 A 必须提前接入 B/C/D/E 才能完成约定验证，先列出最小依赖与证据影响交用户对齐；
不能将“接通调用链”作为一次完成全套重设计的默认授权。

## 7. 具体工件与实施卡进度

journal 机器 schema、52 文档/8 转换及离线报告已形成，60/60 符合预期，证据边界见
`MIGRATION-JOURNAL-ARTIFACT-CHECK.md`。收尾/grant exact 候选及子预算见
`MIGRATION-PROTOCOL-DETAILS-DRAFT.md`；R1–R3 和数值已确认，相关冲突文本明确修订。
具体文件范围、顺序、验证和稳定交付已整理为 `SLICE-A-IMPLEMENTATION-TASK-DRAFT.md`。
当前本批设计准备已完成，实施任务卡可审阅；尚未授权实施/委派/提交。

消息机器工件现已形成，60 文档/5 模型（65/65 预期符合），详见
`MIGRATION-PROTOCOL-ARTIFACT-CHECK.md`。下一门槛为明确实施授权与开工基线复核；
不把运行未验证解释成设计字段仍需重问，也不提前开放 R1 限制的远端副作用。
