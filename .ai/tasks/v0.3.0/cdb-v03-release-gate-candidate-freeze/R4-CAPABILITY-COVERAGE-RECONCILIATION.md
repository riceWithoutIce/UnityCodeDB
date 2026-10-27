# R4 能力、证据与验收方案梳理

日期：2026-10-27。状态：READ_ONLY_TRACE_COMPLETE / R4_OPEN。
本轮仅读取源码、任务和既有 Test7 回执，并新增本报告。没有修改产品、执行测试、
运行 Provider/Coordinator/MCP、改变 Test7 或进行 Git/发布操作。

## 结论

当前不是“实现已完整，只差再测一次”。poc.48 完成了部分查询结果语义和 adapter
缺文件启动分支，但 lane 生产者证明、查询一致性与动态验证仍有缺口。A/B 的
COMPLETE 状态仅可按各自有限证据解释，不能当作原设计全部完成。

需求依据：roadmap 的 Freshness And Language Lanes（1052 起）、Runtime Gate 4
（1106 起）、Discover Read Gate 2（1119 起）。UNKNOWN 是诚实降级，不能替代
“修改后在声明窗口内可查或返回 STALE”的发布承诺。

## 1. lane 覆盖表

| 能力 | Provider | Shader/HLSL adapter |
| --- | --- | --- |
| 查询路由 | worker → Coordinator → 外部 Provider RPC；Coordinator 仅提取 text | `.shader/.hlsl/.compute/.cginc` 或 shader language 选择 adapter；worker 直接读取 JSONL |
| freshness 来源 | worker 解码 `[CODEDB_FRESHNESS]`；保留 legacy `[STALE]`；缺证明 UNKNOWN | 文件缺失 STARTING；Coordinator pending/building 时 STALE；其余 UNKNOWN |
| 已完成 | 解码、lane 合并、INCOMPLETE 输出；Test7 真响应观察到 UNKNOWN | 存在旧 JSONL 时仍有读取路径；缺 manifest/index 分支与初始构建调度存在 |
| 生产者/一致性缺口 | 本仓库未证实所用 Provider 能产生该 attestation；未知格式/缺索引错误未形成统一 lane STARTING 证明 | 查询未绑定同一发布 buildId、未验证 index/manifest 配对、未证明当前源集合覆盖；没有 FRESH 判定路径 |
| 缺索引后台恢复 | B 分片没有实现/证明 Provider 缺索引的后台首次构建 | 启动 watcher 检查缺文件并排入 synthetic marker；沿用已有 worker 调度 |
| 当前真实证据 | status READY；provider query UNKNOWN、零快照命中；未建立旧索引命中或缺索引场景 | Test7 status 显示 manifest present、fileCount=0；未执行 adapter 查询 |

直接源码：poc.48 worker `resolveSearchLanes`（1220）、
`collectUnifiedSearchEntries`（1360）、`readAdapterFreshness`（1432）、
`findAdapterMatches`（2202）；Coordinator `getProviderToolOutput`（2039）。

Provider “index present”来自 `existsSync`（worker 2198），只证明路径存在，不能
解释为索引完整、可读或覆盖当前源码。Provider 外部实现本轮未读取或执行，能力
缺口应先记为依赖契约待确认，不能直接断言外部 Provider 完全不支持。

## 2. Test7 未建立目标场景的确定原因

`Tools~/codedb-instance-engine.ps1:2993–3005` 的真实候选创建顺序为：

1. prepare runtime；
2. 直接执行 `build-codedb-project-text-adapter.ps1`；
3. manager Ensure 启动 exclusive candidate owner；
4. status/query candidate probe；
5. 正常 owner 交接和 activation。

所以 Install 成功后再开目标客户端，并非缺索引启动分支的可靠验收入口；对
adapter 而言，显式预构建已经在 watcher 启动前发生。这比“窗口可能错过”更确定。
不应为了验收取消 Install 的严格候选验证。

另一个方案错误是固定查询 `Assets/Scenes/SampleScene.unity`：该后缀明确选择
Provider-only，不能测试 adapter。Test7 回执确认只有 provider lane，且 adapter
有 0 个索引文件。此结果不证明 `.unity` 文件属于 Provider 承诺的索引范围，也
不能从零命中推断查询故障。

原第一阶段结果保持 NOT_ESTABLISHED，第二阶段 NOT_RUN；原始回执不覆盖。
后续不得继续沿用原 R4-MISSING-INDEX-HANDOFF 的第二阶段，也不重复 Install。

## 3. 后台调度的实际承诺

Coordinator（853–1008、1144–1152）在启动检查中加入一个初始缺索引 marker；
`adapterBuildPromise` 防止并行 build，pending paths 合并到后续批次。
这证明存在单个调度所有者，不能写成任意条件下总计只构建一次：源码变更和
worker transport failure 都可能产生后续 build。

生产 worker 路径有 120000ms build RPC 超时，restart budget 为 3；传输失败可
触发现有 restart/requeue。builder 业务失败记录 failed，shutdown 走已有 cleanup。
备用直接 builder 分支未在该段设置同等 build deadline。以上仅是源码分支，未
实测超时、失败、清理或进程所有权；本轮不扩大为全生命周期审计。

watch manager（776–789）按 adapter manifest/index 是否存在决定是否跳过整个
conditional refresh，而该 refresh 同时处理 Provider 与 adapter。adapter 缺失
不能证明 Provider 已准备好；隔离验证必须固定并显式交代 Provider 起点，不能
将 adapter 成功升格为 Provider 缺索引恢复通过。

## 4. 与已同意设计相比的实现缺口

1. Producer 证据尚未闭合。Provider 只增加了消费者格式；adapter 稳定态仍只能
   UNKNOWN，源码变更发生在 watcher 验证前时没有查询时的完整覆盖证明。
2. adapter 发布是 files → index → manifest 逐文件替换（builder 408–410）；
   worker 不绑定一致 buildId。Coordinator 发布校验（2306–2319）只检查 manifest
   存在、时间和 JSON 对象，没有证明三者对应同一成功快照。不能据此报告 FRESH。
3. 缺文件与失败语义未完全闭合：adapter 读取异常虽输出诊断，但 freshness 会
   再按文件存在/Coordinator 状态判定，不能把“可解析有效旧快照”作为已证明。
4. 有界返回未获运行证据。adapter 查询先同步读取并 split 全部 JSONL，再按
   limit 截断；limit 不等于输入读取预算。此处只记录需明确预算，不新增性能承诺。

这些与原 R4-DESIGN-ALIGNMENT 的源覆盖、快照一致性和 bounded query 要求直接
相关；它们是发布门完成缺口，不是已经证实 Test7 发生数据损坏或外部进程误停。

## 5. 现有测试究竟证明什么

| 证据 | 已覆盖 | 未覆盖 |
| --- | --- | --- |
| A test-query-freshness-contract.mjs | VM 提取并执行解码/合并/格式函数；少量源码匹配 | 真实 Provider、adapter freshness 函数、完整路由、发布交错、源增删改/rename、context 实际执行 |
| B test-missing-index-start.mjs | 仅 regex/source 字符串断言 | Coordinator 启动、控制响应、worker 读取、后台构建次数/串行、超时失败清理、恢复查询 |
| Package closure/admission | 声明文件、哈希及准入闭包 | 运行时行为、新鲜度或索引内容正确性 |
| Test7 Install | 用户原始输出确认安装、交接和 activation 成功 | 缺索引 watcher 路径、STALE 返回、完整 R4 |
| Test7 phase1 | 真实 Provider UNKNOWN/INCOMPLETE，未误报完整 NO HIT | adapter missing-index 或后台恢复 |

本轮只读这些测试定义与既有结果，没有重跑。B 原输出的“queues one background
build / bounded STARTING evidence”只能按源码断言理解，不是已执行的动态结论。

## 6. 建议工作顺序（未授权执行）

先冻结 Provider 依赖契约和 adapter producer → reader 的发布/源覆盖契约，再
确定最小实现切片；不能先用更多 UNKNOWN 验收取代缺失能力。

随后在隔离任务目录设计动态验证，使用真实 successor Coordinator、adapter
worker/builder 和 worker 查询路径；起点自然没有 adapter 输出，准备一个明确
属于 adapter lane 的小型 HLSL marker。若 Provider 用 fixture，只证明 adapter
集成和协议，不称真实 Provider 或完整 R4 通过。若 worker 身份/lease 准入无法在
现有隔离工具内真实满足，先报告阻断，不伪造健康 owner，也不修改 Test7。

观察应由工具在启动前准备，用事件/阶段同步捕获缺索引期；不能要求人工抓时机，
也不能靠增加睡眠或重复 RPC。第一条预期 STARTING 是阶段结果，随后成功发布后
查询是另一个预先固定检查点；意外错误立即停止。不承诺“所有构建总共一次”，
应证明无并行 build、无额外源事件时初始请求合并，以及失败不伪报成功。

精确启动命令、总时限、查询预算、退出/子进程清理归属、真实/模拟组件清单需在
执行任务中冻结并单独授权。本报告不启动该测试或创建新 Unity 工程。

## 7. 候选归属纠正

`POC48-ALIGNMENT.json` 和 EXPORT-RECEIPT 里的 package_tree
`4351b0a5ca946bde8ca53a4d336a17fdfb9ebf83` 来自 HEAD 的历史 poc.46 Package，
不能作为未提交 poc.48 工作树的 Git tree。旧记录保留，当前应标记为历史基线。
poc.48 当前仅有工作树/ZIP 字节归属，尚无对应 source commit/package Git tree。
ZIP 闭包 PASS 不消除此限制；后续正式冻结必须纠正归属后再使用。

本轮结论：R4 仍 OPEN；实现、协议聚焦测试、Package 及真实功能证据分别保留，
不修改原始回执，不关闭已延期 Bug，也不进入修复或下一次运行。
