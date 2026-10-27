# R4 当前候选只读契约追踪

日期：2026-10-27。候选与保护范围沿用 CANDIDATE.json。
状态：SOURCE_TRACE_COMPLETE / DESIGN_ALIGNMENT_REQUIRED。无产品修复或实测。

## 调用链与直接事实

1. 稳定入口 Payload~/AIWork/codedb/wrapper/codedb-project-wrapper.mjs
   的 resolveSelectedInstance 定位所选 generation worker。poc.46 worker 中
   routeSearchTool → collectUnifiedSearchEntries，Provider lane 经
   invokeProviderTool → Coordinator queryProvider → Provider tools/call。
   adapter lane 则由 worker 本地 findAdapterMatches 读取 text index。
2. Coordinator getProviderToolOutput 只取 MCP text 内容，检查 isError 后返回
   字符串。结构化扩展字段不在这一返回契约中。
3. worker parseProviderSearchOutput 重新解析 Provider 文本；diagnostics 的显式
   保留分支为 [FIXTURE PROVIDER]，没有 [STALE] 或 freshness 的识别分支。
   formatUnifiedSearchResult 依据 entries 输出 [OK] 或 [NO HIT]。
   因此即使 Provider 另外输出独立的 [STALE] 行，该行也不能通过当前解析规则
   自动成为最终 freshness 声明。这是源码数据流事实，不表示当前 Provider
   已经输出过该行，也不把假设输入当作真实复现。
4. findAdapterMatches 仅读取 index JSONL 并匹配内容；该路径未读取 manifest
   的新鲜度、源文件修改或 pending/building 状态。最终输出也没有 adapter
   freshness 结论。后台 watcher 正在工作不等于每次查询已证明新鲜。
5. worker Provider 准入依赖 ready Coordinator 和 operational adapter 状态。
   Coordinator Provider 的 ready 在 initialize / tools-list 后发布，内部索引
   是否已就绪不能仅由此证明；Provider 内部缺失索引语义本轮没有证据。

## 缺失索引启动链

- manage-codedb-project-watch.ps1 在 automatic Ensure（非 MaterializerHandoff）
  或 policy Enable 分支先执行 refresh-codedb-project-if-stale.ps1；该脚本直接
  等待 Provider refresh / adapter build 和 freshness recheck 完成。
- 此工作是在外部子进程中执行，不能误写成 Unity 主线程阻塞。但 watcher
  启动可能排在修复之后，不能据此证明“先提供 CORE_READY，再后台构建”。
- watch manager 启动前要求 adapter manifest 存在；Coordinator 参数校验也要求
  manifest 文件存在。缺失时有明确拒绝或前置修复路径，尚无本轮证据证明它们
  满足 roadmap 中缺失索引的完整状态、等待上限及后台构建承诺。
- Supervisor watch-manager 子进程预算为 120000ms；Coordinator Provider RPC
  为 90000ms。它们是局部上限，不是用户可见缺索引就绪 SLA 或整体门 PASS。

## 处置

R4 应从单纯“缺运行证据”细化为：**当前查询层存在显式 freshness 契约缺口；
missing-index 路径仍需确定符合发布承诺的状态与调度契约**。这不否定既有
READY / marker 功能 PASS，也不宣布已经复现真实 stale miss 或索引损坏。

下一步先对齐一个窄设计：freshness 的唯一权威及跨 Provider / Coordinator /
worker 的保留方式；有效旧索引可返回但必须显式标注；缺索引报告有界状态并
由后台所有者构建；不把重建、重试或完整状态检查塞进每次查询。先冻结这些
职责与判定，再选择直接消费者测试和必要的隔离场景，不立即改 poc.46。

R3 的真实维护窗口验收留在该设计之后，避免针对尚未对齐的索引返回契约补
一轮低价值实测。未启动新测试、Unity / MCP / IPC / Provider、未修改 Test6、
未操作进程、未提交 Git；用户不需要关闭 Unity 或新建工程。
