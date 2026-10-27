# R4 最小接口方案与 Provider 能力确认

日期：2026-10-27。状态：PROPOSED / PRODUCT_IMPLEMENTATION_NOT_STARTED。
承接 R4-CAPABILITY-COVERAGE-RECONCILIATION.md。仅完成固定依赖源码检查及接口
方案；没有下载/执行二进制、修改产品、创建 generation、运行 Unity/MCP 或变更 Test7。

## 1. Provider 能力：从未知收敛到固定源码事实

本地权威：Tools~/codedb-provider-distribution.json 与
Documentation~/provider-installation-contract.md。
Provider 身份仍为 `0.5.0-28e3912-c2`，upstream commit 为
`28e3912d5cd67ff3499734984f3e3d626a204796`。

本轮通过 GitHub API 只读该固定 commit 的文件，不查询 latest、不更换依赖。
raw.githubusercontent.com 读取失败后改用同 commit 的 contents API；未产生运行证据。

| 源码 | 本轮确认 | Git blob SHA |
| --- | --- | --- |
| src/mcp.rs:191–200 | dispatch_tool 返回字符串，封装单个 MCP text；以 error: 前缀决定 isError | 1e28431ea0bac8c402825da24ea7a0659e7e6007 |
| src/tools.rs:893–913 | text_search_one 调用 text_line_hits，再 format_line_hits；未附查询 freshness 或 snapshot attestation | c4bdee9164d552e333b890237d4294351343911c |
| src/tools.rs:80–125、641–656 | ProjectManager.get 缺内存对象时进入 Codebase::index；普通工具先 get，再 dispatch | 同上 |
| src/tools.rs:1562–1602 | 独立 status 暴露 seq；独立 snapshot 暴露 seq/files/stats/deps/graph；没有与单次搜索原子绑定 | 同上 |
| src/indexer.rs:76–80、2054–2065 | 默认源码后缀不含 .unity；最终准入按配置的 extensions 过滤 | 6aad1634bca62c13abd06c310bd7273adf272aef |
| src/watcher.rs | 有文件监听与索引更新路径；这本身不是查询时覆盖证明 | dbf1b846e601cea259b4c977e03374f5b3d86939 |
| src/text_search.rs | 此文件未见 freshness attestation 标记 | 13aebcc9b874f5062997755930dd84869c9587cf |

上述判断只覆盖所读固定源码，不把源代码身份等同于本次机器二进制构建证明。
本地 descriptor 固定了 binary SHA，但本轮未执行或重哈希机器 Provider。

结论：不能等待该版本自行产生新协议；单独 snapshot/status RPC 也不能直接充当
搜索证明。若利用这些工具，必须另设计索引版本绑定、源覆盖验证、并发更新与预算，
不能悄悄在每次查询后追加全量 snapshot 并称为接口已完成。

源码链接：
- https://github.com/killop/codedb-mcp/blob/28e3912d5cd67ff3499734984f3e3d626a204796/src/tools.rs
- https://github.com/killop/codedb-mcp/blob/28e3912d5cd67ff3499734984f3e3d626a204796/src/mcp.rs
- https://github.com/killop/codedb-mcp/blob/28e3912d5cd67ff3499734984f3e3d626a204796/src/indexer.rs

## 2. 统一最小查询记录

统一是语义一致，不要求两条 lane 伪造相同生产协议。建议由各 lane 返回以下内部
记录，经 Coordinator/worker 明确来源后合并；外部工具名和参数不扩大。

| 字段 | 最小语义 |
| --- | --- |
| schema_version | 内部协议版本，未知版本拒绝解读 |
| lane | provider / shader-adapter |
| availability | usable / missing / unavailable；与 freshness 独立 |
| freshness | FRESH / STALE / UNKNOWN / STARTING |
| reason | 稳定枚举；不能用任意异常字符串作为成功证明 |
| snapshot_id | 本次实际查询的数据快照标识；未证明则 null |
| policy_id | effective roots/extensions/excludes/文件大小规则等索引策略标识 |
| scope | 本次规范化查询范围；glob 必须包括新增、删除和重命名的路径集合 |
| coverage | 已证明匹配的源覆盖标识、证明方式及观察范围；缺证明确为空 |
| entries / truncated | 该快照的命中与输出截断；freshness 不掩盖截断 |

FRESH 只在快照有效、覆盖证据足够且本次预算内完成验证时使用。已确认源与快照
不符返回 STALE 并可附旧命中；缺索引返回 STARTING；坏索引/构建失败区分
unavailable，不能伪装成 missing 或完整零命中。证据不足为 UNKNOWN。
完整零命中须同时满足可用、范围受支持、覆盖已证明、未因预算/错误遗漏结果。

该记录不修复 MCP 正式项目身份字段，不把 snapshot_id 当作 instance 身份。

## 3. Adapter 建议：一个可原子发布的查询快照

保持当前 instance-local adapter/text-index 根和单一 builder owner，不建立新
Supervisor 队列。建议 successor 使用自描述的 index.jsonl：

- header：schema、snapshot/build ID、policy ID、源文件集合及同一读入字节的
  hashes、记录数/大小声明；
- body：从上述同一源字节生成的文本记录；
- footer：完整性结束标记及 body 摘要，拒绝部分写入或版本不匹配。

builder 写入临时文件并校验完成后，原子替换 index.jsonl；reader 从同一打开的
快照取得元数据和命中。manifest/files 保留为诊断/维护输出，不能再作为需要与
另一份 index 拼接的新鲜度权威。builder 失败/取消/超时不替换上次成功快照。
有效旧快照在新构建期间仍可读；没有成功快照才属于 STARTING。

这是对现有多文件查询契约的明确调整：在新 schema 中，缺辅助 manifest 不必
等同缺索引；其恢复与诊断要独立处理。旧 schema/旧 generation 不就地重写，
producer、loader、validator、状态展示、retention/materializer 和 fixture 的
直接消费者必须一起闭合，不仅修改输出 formatter。

查询覆盖建议采用 scope 内有界源集合/内容复核：规范化路径集合（含新增/删除）、
策略身份和内容哈希与快照对应。查询前后观测到变化则 STALE；权限、解析错误、
文件瞬态变化或验证预算不足时明确 UNKNOWN/不可用。不承诺任意写入并发下整个
文件系统的线性一致快照，也不能只验证已有命中文件或用 watcher quiet/TTL 报 FRESH。
具体算法必须说明其观察一致性与限制，经用户接受后才冻结 FRESH 语义。

reader 必须在读取前限制文件声明大小，并以分段读取/处理预算避免先读完整大
JSONL 再截断。scope 遍历须限制文件数和源字节数。首轮建议预算待实现任务按
代表性输入定值，未定值不进入执行；不能把 Node 同步 I/O 包上 timer 就宣称硬超时，
也不能把该预算作为已通过的 200ms 性能 SLA。

## 4. Provider 处理路线与决策边界

| 路线 | 收益 | 约束/代价 | 建议 |
| --- | --- | --- | --- |
| 保持 pinned Provider，UNKNOWN + INCOMPLETE | 无依赖漂移，行为诚实 | 不满足完整 R4/freshness 发布门 | adapter 开发期间保留；完整 R4 OPEN |
| 基于现有 snapshot/seq 做集成层证明 | 可能避免修改外部二进制 | 需解决额外大 RPC、源覆盖、并发索引绑定；不能仅比较两次 status | 备选设计，未证明可行，不直接实施 |
| 升级/维护 Provider，使搜索原子携带快照与覆盖证明，缺索引异步恢复 | 能从生产者闭合契约 | 新依赖身份、兼容、构建/分发、许可与回归需单独决策 | 独立依赖变更任务，当前不升级 |

暂不选择新 Provider、不 fork、不下载替换二进制。现有 pinned Provider 的
query-time 初始化行为记录为完整 R4 的外部依赖边界；不能只完成 adapter 就
宣称两条 lane 全部完成。若要以范围缩减发布 preview，必须由用户明确接受，
不能由本方案自行降格 roadmap。

## 5. 最小实施与动态验证切片建议

先做 adapter 发布、加载、覆盖与结果语义这个独立闭环；不混入退出挂起、UI
Unconfirmed、R3 调度重构或正式 MCP 项目身份字段。新 generation 仅在实施获准
后通过 canonical successor 流程生成，不预占序号。

验证要求执行真实生产函数与直接消费者，不抽取源码后只做 regex：
1. 自然缺索引 → STARTING；捕获准备在启动之前，不依赖人工抓时机。
2. 同一 owner 构建 → 发布 → 对应 HLSL marker 命中；记录快照与 coverage 判定。
3. 旧快照可查询；修改/新增/删除/rename 被识别，未观察事件不能被当作 FRESH。
4. 读写交错、截断/坏快照、builder 失败不得输出完整成功；旧成功快照保持可读。
5. 初始缺索引请求合并，无并行构建；新的源事件可以产生后续串行构建。
6. 输入预算耗尽明确降级；失败、取消、退出只有测试拥有的进程可被清理。
7. Provider fixture 若被使用，只证明 adapter 集成/协议，不冒充真实 Provider。

完整计划须冻结确切命令、数值预算、fixture 身份/lease 的真实或模拟边界、首个
意外失败停止规则、产物路径和清理归属；目前尚未启动。随后再决定 Provider
独立路线、精确导出、Unity 交付与真实验收，避免靠连续创建 Unity 工程补设计。

## 6. 当前可决策结果

已确认 pinned Provider 不输出当前要求的 freshness 搜索证明；adapter 的本地
producer/reader 契约可以独立规划。推荐先审定第 2/3 节的最小契约及一致性边界，
再授权 adapter 实施与隔离动态验证。Provider 路线作为具名未决依赖保留；完整
R4 继续 OPEN。此文档不是已实现接口或发布承诺。
