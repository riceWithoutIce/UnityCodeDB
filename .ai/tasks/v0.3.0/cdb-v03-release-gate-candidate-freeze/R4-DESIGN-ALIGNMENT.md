# R4 设计对齐：查询新鲜度与缺索引后台构建

日期：2026-10-27。状态：PROPOSED / IMPLEMENTATION_NOT_STARTED。
需求源：roadmap Freshness And Language Lanes、Explicit Result Semantics、
Runtime Release Gate 4、Discover Read Release Gate 2。
事实依据：R4-CONTRACT-TRACE.md；当前 preview.5 / poc.46 不变。

## 1. 用户可见行为

| 查询覆盖的索引情况 | 结果契约 | 后台行为 |
| --- | --- | --- |
| 有效索引，且覆盖当前查询源快照的证据成立 | 正常结果；只有此时零命中才是完整 NO HIT | 无需为该查询启动重建 |
| 有效旧索引，已知存在未覆盖变化 | STALE；可附旧快照命中，但明确不是当前完整结果；零命中仍是 STALE，不输出完整 NO HIT | 原有后台所有者合并更新请求 |
| 有效索引，新鲜度无法确认 | UNKNOWN；可附快照命中，明确完整性未确认；不伪装成正常零命中 | 由现有所有者按策略恢复观测，不由查询重试或同步修复 |
| 查询涉及的 lane 缺索引 | STARTING / INDEX_MISSING；不伪装成零命中，不等候完整构建 | 已认证后台所有者串行构建；无该所有者时沿用既有不可用错误 |
| 索引不可读、发布记录不匹配或构建失败 | 保留明确的不可用/失败原因；不能当作有效旧索引 | 保留证据，按已声明恢复预算处置 |

STALE 是返回结果不完整的显式理由，不等于查询传输失败。有效旧索引保持可查，
符合 Runtime Gate；Shader/HLSL 旧命中必须在结果前标明 STALE，不能作为完整
当前结果，符合 Discover Read Gate。UNKNOWN 是证据不足，不能自动升级为 FRESH。
部分 lane 不可用时可返回其他 lane 的命中，但整体必须标明 PARTIAL / 原因；
一个 lane 的健康不能覆盖另一个 lane 的 STALE、UNKNOWN 或缺失。

## 2. 职责收敛

| 层 | 唯一职责 | 不应承担的工作 |
| --- | --- | --- |
| Provider / adapter 索引生产端 | 描述成功发布的索引快照及其实际覆盖内容 | 以进程 Ready 代替索引完整性 |
| Coordinator | 汇总每个 lane 的发布、变化及查询观测；给本次查询绑定新鲜度结论；承接已授权后台更新 | 因每次查询另起维护 owner，或等待重建完成才返回查询 |
| instance worker | 保留规范化的新鲜度与 lane 结果，执行有界合并/去重/输出；context 沿用同一结论 | 从路径、PID、命中数或 watcher 状态重新猜测新鲜度 |
| Supervisor | 认证后台所有权、重操作串行与生命周期延期 | 再造一份索引新鲜度真相或第二条恢复队列 |
| Bridge / Manager | 展示缓存的服务状态、索引状态和已有原因 | 主线程扫描/哈希/构建，或把每个 lane 的缺索引变成所有服务均不可查询 |

“唯一权威”指 lane 的覆盖证据有一个明确来源，由 Coordinator 统一对外表达；
不是要求 Provider 与 adapter 共用一个伪造的时钟或 revision。Provider 如果没有
可归属的覆盖契约，就保持 UNKNOWN，先核清其能力，不用 adapter 的证据替代。

## 3. 跨层返回契约

Provider 结果解析与新鲜度解码分开；Coordinator 到 worker 使用规范化内部记录，
不靠任意日志文本透传。Provider 独立 STALE/错误声明必须在受支持的解码规则中
保留；未知扩展不得推断为 FRESH。字段与 schema 名称在实施任务中一次冻结。

最小语义：lane、availability、freshness、稳定 reason、索引快照标识、观测源
快照/水位及查询观测范围。缺少的证据显式为空；Provider 专有字段不能凭空补造。
进程/owner 身份与索引新鲜度是独立维度，不把此记录当作正式 MCP 身份字段修复。
外部 MCP 保持现有工具名与参数；文本首先输出状态/原因，再输出标注 lane 的
命中。新增结构化外部字段不是本任务前提，若需要则单独闭合其消费者契约。

worker 的 search / text_search / find 及依赖它们的 context 共用结果语义，
不能只改一个 formatter。直接磁盘 read 不声称索引新鲜度，也不扩展为符号导航。

## 4. 新鲜度证明与发布一致性

- watcher 事件水位只能描述已观察到的变化。文件通知延迟、验证定时器尚未执行、
  监听初始化/错误时，不能仅凭 pending=0 或 watching 就报告 FRESH。
- 查询涉及的源集合需要与索引快照关联；glob/全局查询也包含新增、删除、重命名。
  只复核已有命中文件会漏掉新增匹配，不能作为完整性证明。
- 采用后台维护的覆盖证据加有界的查询一致性验证；验证预算耗尽或证据不全返回
  STALE / UNKNOWN，不同步等待全量扫描/构建。精确验证算法及数值预算必须在
  第一实施片的 TASK 中说明，不能用缓存 TTL 冒充查询时新鲜度。
- adapter 当前 files/index/manifest 逐文件发布，单文件替换不等于三件文件的
  一致快照。读者必须绑定同一发布标识；读到发布交错或校验不一致时不报告完整
  成功。先采用与现有发布端直接相关的最小一致性方案，不扩展为存储系统重写。
- 建立中、失败和后续源变化均不能把最后成功快照的覆盖范围向前推进。

## 5. 缺索引路径

CORE_READY 表示经过认证的控制服务可响应；query_ready 独立按 lane 判定。
不得取消路径、实例、generation 和 owner 检查来放行缺文件。仅将索引内容从
“启动控制服务必需的已存在输入”改为该所有者管理的可缺失产品状态。

后台构建沿用现有单一所有者与调度，不在 worker / Manager / watch manager
各加一条兜底。Bootstrap、Install candidate verification、已有实例恢复需分别
保留原准入规则：候选不能因 CORE_READY 就激活，仍须满足已有可用 status/query
验证；已有实例缺索引则可报告 STARTING 并后台恢复。不得把 Installer 的同步
验证承诺偷换为新空索引可接受。

一次查询只做有界观察/读取并返回，不等待构建；后台任务也需有明确终态/超时、
取消/退出归属。不能通过延长现有 90/120 秒预算或无限重试解决缺索引问题。
编译、Asset Update、Play 的维护延期复用 R3 规则，不借本任务另改生命周期策略。

## 6. 实施分片与最小验证

### A：结果语义与新鲜度证据

先冻结规范化记录、直接消费者闭包、Provider 能力来源、adapter 一致性验证算法。
实现查询状态保留、lane 合并、context 语义和 adapter 快照判定。Provider 缺少
权威能力时明确 UNKNOWN，并记录完整 R4 尚未关闭，不能靠永远 UNKNOWN 宣称完工。

聚焦证据覆盖：Provider STALE 不丢失；旧索引有/无命中；UNKNOWN；混合 lane；
source 变化发生于事件验证前/构建中；新增/删除/重命名；发布交错；context。
使用直接生产函数及最邻近协议消费者，模拟 Provider 的用例只证明协议保留。
不立即启动真实 Provider、Unity 或 MCP，不先重跑整套历史 harness。

### B：缺索引后台启动

A 的返回契约稳定后，调整已声明启动链与同一所有者后台任务；聚焦测试分别
证明 lane 缺失、控制服务可响应、查询有界返回、只准入一个构建、失败终态、
候选验证规则不放宽。使用隔离测试根，不删 Test6 索引、不触碰历史 lease。

A、B 的源码验收都不替代真实运行证据。最终对确定的新候选另行对齐一次受控
运行验收，并在可确认维护窗口时补 R3 查询证据；不要求重跑已通过的全部黄金路径。
若实施前无法确定 Provider 权威或无法收敛一致性算法，停在设计对齐，返回具体
依赖问题，不以反复诊断或新增工程绕过。

## 7. 修改与交付边界

本文件仅为方案，未授权产品实现、generation 发布或真实运行。
未来受影响记录须闭合 producer → loader → validator → consumer → serializer →
test 的直接链路。实际改动优先限定 worker、Coordinator、adapter producer 及
必要启动消费者；不会预先把这些文件全部视为必须修改。

poc.46 已冻结且经过真实观察，禁止就地修补。实现需要新 generation 时遵循
Package Identity Authority Gate，届时确定后继身份及导出闭包，不在设计阶段
手写保留一个 sequence。旧候选、旧回执、主仓库 dirty state 均保留。
提交、导出、测试工程交付和真实 Install 是后续独立交付门，不隐含在设计同意中。

延期的退出卡住和 Play Starting 不进入修复范围；不改性能承诺、正式身份字段、
导航/依赖功能、UI 整体设计或历史环境清理。R4 当前仍 OPEN。
