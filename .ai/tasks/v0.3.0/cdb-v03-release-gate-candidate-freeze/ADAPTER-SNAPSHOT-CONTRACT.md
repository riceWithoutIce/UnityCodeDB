# Adapter 快照、覆盖判定与执行预算

日期：2026-10-27。状态：CONTRACT_READY_FOR_IMPLEMENTATION_REVIEW。
本轮产物为契约文档；未改产品、生成 successor、执行测试或改变 Test7。
继承 R4-MINIMUM-INTERFACE-PROPOSAL.md；Provider 保持 pinned/UNKNOWN，完整 R4 OPEN。

## 1. 独立完成目标

Shader/HLSL adapter 的文本结果、文件集合及源内容哈希属于同一成功发布快照；
查询明确区分有效当前观测、有效旧快照、缺快照和不可读快照。单一后台 owner
构建，查询不等候重建。目标不包含 Provider 改造、Install 准入放宽、UI 状态
交接修复、退出卡住、长期稳定性或完整 Discover Read 发布。

## 2. 格式与唯一权威

runtime 权威仍位于当前实例 `adapter/text-index/index.jsonl`。新格式为 schema 2：
UTF-8 无 BOM，LF 分隔，每条记录以 LF 结束。记录顺序固定：

1. **header**：`type=header`、`schema_version=2`、`snapshot_id`、`policy`、
   `policy_id`、`generated_at_utc`。snapshot_id 沿用一次 builder 的唯一 build ID；
   UTC 只作诊断，不证明 freshness。
2. **file**：每个文件一次，包含项目相对 path、原始 byte_size、原始 bytes 的
   SHA-256、line_count、encoding。按规范路径 ordinal 排序，无重复/大小写冲突。
3. **line**：紧随所属 file，path、从 1 起连续的 line、textBase64。文本内容和
   file 哈希由**同一次打开并读取的 byte buffer**产生，不分别读取文本/哈希。
4. **footer**：`type=footer`、snapshot_id、file_count、line_count、
   `content_bytes`、`content_sha256`。摘要覆盖 footer 前全部精确字节（含 header、
   file、line 的 LF）；不把 footer 自身放入摘要，避免循环定义。

reader 必须消费到 footer 并校验计数、摘要和结构后，才能把任何行作为有效快照
命中返回。缺 footer、额外尾记录、错误 schema、路径逃逸、重复文件、line 计数
矛盾或非法编码都属于 invalid，不可跳过坏行继续完整成功。

源编码支持严格 UTF-8（含 BOM）及 BOM 标识的 UTF-16 LE/BE；未识别或非法字节
使构建失败，不以替换字符静默成功。换行规则匹配 .NET ReadLine：LF/CRLF/CR
分行，终止换行不额外制造一行，空文件零行。file hash 始终对原始字节计算。

policy 固定记录 effective roots、四种 extensions、排除前缀/目录片段、大小写
比较方式、reparse 处理及编码/换行规则。策略 ID 是这些字段按合同固定顺序
编码的 UTF-8 SHA-256，不分别依赖 PS/JS 默认对象序列化顺序。版本或策略不识别
不得默认为当前策略。索引和查询验证使用相同路径集规则。

roots 沿用 Assets、Packages、ProjectSettings；只覆盖 .shader/.hlsl/.compute/
.cginc，保留当前 excludes。路径比较在 Windows 大小写不敏感，序列化保留
原始规范相对路径，使用 `/`；拒绝路径冲突与逃逸。目录符号链接/reparse 不跟随，
不得通过 PackageCache 或目录链接拓展到未授权源码。该限制必须进入 policy。

## 3. 发布与失败边界

沿用现有临时构建目录、锁和 owner；不新增并行构建入口。builder 完整生成并
自校验新 index 后原子替换正式 index；替换是查询快照唯一提交点。

manifest.json、files.jsonl 是诊断投影，携带同一 snapshot_id 和 index 摘要，
不能反向授权查询完整性。保留它们以兼容路径/清理合同，但读者不能把不同
build 的投影与 index 拼成一个快照。

辅助投影先生成/发布，权威 index 最后提交；此前失败时旧 index 不变。提交
前失败/取消/超时不得覆盖旧成功快照。提交后若辅助记录丢失/不匹配，报告
diagnostic projection mismatch，查询仍按自描述 index 判定；不能再触发“缺
manifest 必须全量重建”的循环。运行态成功标记必须验证新 index 的 snapshot
身份，不再只看 manifest 的 mtime。无法原子替换时保留旧快照并报发布失败，
不得以 delete-then-move 降级。

建中、建失败的状态与成功快照独立。存在有效旧快照时允许查询旧命中；不存在
任何成功快照才是 STARTING。坏快照是 unavailable，不归为正常缺失。旧 schema
由新 reader 明确标为 legacy/unattested 并要求现有 owner 生成新快照，不悄悄
按 schema 2 解释；既有 generation 继续使用既有 reader，不就地修改。

## 4. FRESH / STALE 的精确定义

FRESH 的 scope 是本次查询的受支持源路径集合，证明方式为
`scoped_content_validation`：

1. 打开并有界解码一个自描述快照，固定其 snapshot_id；本次不重开追逐新快照。
2. 按当前合同解析 path_glob/默认范围，在源码根内枚举本次 scope 的受支持
   路径，涵盖新增/删除/rename；路径遍历预算包括非匹配目录项，不能先全盘
   枚举再对结果计数。精确文件 scope 只检查该规范文件。
3. 对 scope 内当前源字节计算哈希，与该快照的 file 记录和路径集合比较。
   内容复核前后检查文件身份/元数据变化，并做一次末尾集合及元数据复核；
   发现并发变化，不重试。不能只验证有命中的文件。
4. 从固定快照选择命中，返回它的 snapshot_id、scope、验证方式及观察开始/
   结束时间。内容/集合相符且预算内、无观测到并发变化，才报告 FRESH。

这是查询期间**实际复核过的源观测**，不是任意并发写入下全文件系统的原子
线性一致快照。未观测到的瞬时修改后恢复等行为无法被绝对排除；对这类更强
保证不作承诺。不得用 watcher 安静、缓存 TTL 或一个 PID 推导 FRESH。

| 条件 | availability / freshness / reason |
| --- | --- |
| 没有成功 index | missing / STARTING / INDEX_MISSING |
| 有效快照，scope 的集合或内容与之不同 | usable / STALE / SOURCE_CHANGED |
| 验证期间观察到源变化 | usable / STALE / SOURCE_CHANGED_DURING_VALIDATION |
| 有效快照，owner 仍有 pending/building，不能证明涵盖本次 scope | usable / STALE / ADAPTER_BUILD_PENDING |
| 完整 scope 内容复核成立，且无相关 pending 变化 | usable / FRESH / SCOPED_CONTENT_VERIFIED |
| 验证数值预算耗尽或策略未识别 | usable / UNKNOWN / VALIDATION_BUDGET_EXCEEDED 或 POLICY_UNATTESTED |
| 源权限/编码/瞬态 I/O 导致无法完整复核 | usable / UNKNOWN / SOURCE_VALIDATION_UNAVAILABLE |
| index 缺 footer、坏摘要、非法格式或不可读 | unavailable / UNKNOWN / INDEX_INVALID 或 INDEX_UNREADABLE |
| index 超出读取预算 | unavailable / UNKNOWN / INDEX_READ_BUDGET_EXCEEDED |

已确认 STALE 不因后续预算耗尽被降为普通 UNKNOWN；同时保留预算限制。
有源范围不支持/输出截断时分别保留 UNSUPPORTED/TRUNCATED，不能用 FRESH
覆盖这些维度。UNKNOWN/STALE 可附已验证快照命中，但零命中不写完整 NO HIT。

coverage 不从辅助 manifest 读取，不复用前一请求的 TTL 证明；使用相同快照
的已验证内存解码缓存可以减少解析，但每次声明 FRESH 仍须本次 scope 复核。
scope 过大则明确降级；不因此触发查询内同步构建、额外全量 Provider RPC。

## 5. 第一实施片的数值预算

以下为防止无界输入的初始工程上限，不是代表性性能数据或最终产品容量承诺。
统一合同承载，PS/JS loader 投影同一数值；fixture 可在明确 test-only seam
收小预算以确定性验证边界，生产不能接受任意调用方放大参数。

| 项目 | 初始值 | 达限行为 |
| --- | --- | --- |
| 单快照总字节 | 64 MiB | writer 发布前失败；reader 读取前及过程中拒绝超限 |
| 单条 JSONL 字节 | 1 MiB | writer/reader 拒绝，不能 split 全文后才判断 |
| 单快照 file 数 | 8192 | writer/reader 拒绝，不静默截断索引 |
| 单快照 line 数 | 500000 | 同上 |
| 源文件单次读取 | 4 MiB | builder 失败保留旧快照；验证不足明确降级 |
| 单查询验证目录项 | 16384（含目录及不匹配文件） | 停止继续枚举，UNKNOWN |
| 单查询验证匹配文件数 | 1024 | UNKNOWN |
| 单查询验证源字节总量 | 16 MiB | UNKNOWN |
| 单次 read chunk | 64 KiB | 分块检测大小、deadline 和取消 |
| adapter 查询应用层 deadline | 1000 ms（读取/解析/复核/匹配共用） | deadline 处停止发起后续 I/O、丢弃未完成证明，明确 reason |
| 生产后台 worker 构建预算 | 沿用现有 120000 ms | 不扩时，不在查询中等待 |
| 隔离测试单子场景 | 30 s | 停止场景，清理仅本任务拥有的进程 |
| 隔离动态测试整轮 | 180 s | 产物保留，首个意外失败停止，不扩大预算补证 |

deadline 是应用工作预算：异步分块读取/枚举必须检查取消，避免同步全文件读取；
操作系统已在途 I/O 与 CPU/regex 不能凭 timer 宣称可硬抢占。若当前 regex 执行
无法在独立可取消单元内有界完成，则保持其既有功能限制并明确 UNKNOWN/预算
能力未证明，不将 1000ms 写成任意输入硬实时保证。实施必须验证直接回归，但
不借该切片引入新 regex 引擎。200ms p95 发布指标保持独立未验收。

超过初始容量上限时不提供完整结果是明确限制；不能靠首次超限自动扩容或跳过
文件。后续如代表性工程需要更大容量，另以证据调整合同，而非现场放宽。

## 6. 生产者到消费者闭包

实施使用一个新的 successor，序号由 canonical generation 流程生成，当前不预占。
格式/策略/预算的源合同建议为 Package `Tools~/codedb-text-adapter-snapshot-contract.json`；
release-closure 将同字节投影到 successor `shared/codedb-text-adapter-snapshot-contract.json`。
Node/PS 的专用 reader helpers 消费该合同，不新增通用 schema 平台。新 payload
文件须显式进入生产 admission allowlist 和 canonical generator，不偷偷绕过现有门。

| 改动面 | 必须闭合的入口/影响 |
| --- | --- |
| builder | successor scripts/build-codedb-project-text-adapter.ps1；单 buffer、临时写、自校验、原子发布、辅助投影 |
| 查询 reader | successor wrapper/codedb-project-instance-worker.mjs；search/text_search/find/context 同一语义；专用 Node helper |
| 后台消费者 | successor coordinator/codedb-watch-coordinator.mjs；启动 missing 判定、published 校验、pending/failed 与成功 snapshot 分开 |
| PS 查询/检查 | successor scripts/probe-codedb-project-text-adapter.ps1 与 check-codedb-project-freshness.ps1，专用 PS helper；不再从三个独立文件猜一致性 |
| 间接 PS 入口 | successor scripts/codedb-project-common.ps1 与 manage-codedb-project-watch.ps1；健康/Ensure 不以辅助 manifest 缺失为 query 不可用；refresh-if-stale 保留 Provider lane 独立判定 |
| 稳定入口/Editor | 沿用 AICodedbPaths 的 selected-generation 路由；AICodedbStatusSnapshot 的 manifest 行保持诊断用途，不将其当作 snapshot proof；若实际生命周期准入依赖该行，实施范围须闭合对应直接分支 |
| Package/保留/清理 | Tools~/codedb-instance-engine.ps1、materialize-codedb-host-payload.ps1 和 Tests~/test-codedb-package-release-closure.ps1；保留同三条输出路径，验证新增 helper 和 descriptor，fixture 使用真实 writer 输出 |
| 直接回归测试 | 新聚焦 adapter 测试；现有 host-payload-materializer 中受影响 fixture/断言、candidate-watch-handoff、retained-entry-routing 中的直接输出消费者按调用链选择受影响场景，不重跑全部历史测试 |

bootstrap/历史 generation 文件不批量重写；仍有前代直读者时使用既有版本路由，
不能把新 schema 投影回旧 generation。实施发现允许范围以外的必要消费者时先
收敛范围，不遗漏它后宣布完成。

## 7. 必须执行的动态证据与归属

仅在未来已授权任务内运行；fixture 根归本 worktree `.artifacts/tests/cdb-v03-adapter-snapshot/`
的独立 RunId。不能读写 Test7/6 的 runtime、索引、lease 或日志。

- 生产 PS builder 写出实际 schema 2 → 实际 Node/PS reader 解码/查询；零文件、
  单行、UTF-8/UTF-16、CRLF/LF、非 ASCII 路径和 marker 行号的紧邻回归。
- 无 index、有效快照、旧快照、坏 footer/hash、策略不匹配、限额前/后各一个输入；
  测试实际消费者，不从文件里抠函数后只做 regex 断言。
- 同步屏障控制首次缺索引查询、开始构建、提交前读、提交后读；不靠 sleep 抓
  窗口。构建中保留旧快照、发布失败保持原字节、源增删改/rename 可见为 STALE。
- 真实 Coordinator + adapter worker/builder 启动链执行初始恢复；Provider 可为
  显式 fixture，但不模拟 adapter producer/reader，不把 fixture 称真实 Provider。
- owner/instance/generation 通过实际隔离合同准备；若只能绕过认证才能开跑，
  报告阻断，不伪造可用性。测试只可停止自己创建且保存身份的子进程。
- 明确 query 数、build attempts/completions、最大并行数、snapshot_id、reason、
  终态和退出清理。预期 STARTING/STALE 不算异常；首个非预期错误停止。

测试命令与正式 TASK 在实施授权时固定；本文件只冻结要测的行为及预算，未运行。
本片 PASS 只关闭 adapter 的实现/聚焦集成子项；真实 Unity/MCP、外部 Provider、
精确提交导出和完整 R4 发布验收分别保留。

## 8. 本次交接

设计与直接消费者范围已具体化。尚待用户审定上述新格式、观察一致性和初始
容量/工作预算后进入产品实施。既有 poc.46/47/48、导出回执及 Test7 均保护。
