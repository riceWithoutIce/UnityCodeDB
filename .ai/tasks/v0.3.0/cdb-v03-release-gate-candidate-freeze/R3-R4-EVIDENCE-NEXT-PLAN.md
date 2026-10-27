# R3 / R4 证据盘点及下一步

日期：2026-10-27。状态：INVENTORY_COMPLETE / CONTRACT_TRACE_NEXT。
本文件是发布门盘点的补充，不是新实测或产品修复授权。

## 候选与保护边界

沿用 CANDIDATE.json：源码 5218091、Package tree
4351b0a5ca946bde8ca53a4d336a17fdfb9ebf83、preview.5 / poc.46。
不重导出、不安装、不改变 Test6 当前引用、实例、索引、lease 或诊断进程。
退出卡住及 Play 退出 Starting 仍按用户决定延期，仅记录。

## 本次只读结论

| 门 | 可复用的历史或源码证据 | 尚未证明的内容 |
| --- | --- | --- |
| R3 query-first / 维护串行与生命周期延期 | S15 原任务 Evidence Checkpoint 01 的 request-queue PASS；后续 maintenance-ownership-transition-fix 的 RESULT、VERIFICATION、DECISION 最终 ACCEPT。后者明确仅接受结构修复及聚焦证据。 | 当前候选真实索引服务在维护窗口内仍可查询；compile / Asset Update / Play 边界的完整运行证据。 |
| R4 stale 可查询且显式 freshness | materializer harness 存在 fresh no-op、provider STALE、adapter STALE、UNKNOWN 和分 lane 刷新断言。这里只核对源码，不把测试定义记成当前执行 PASS。 | 真实查询在有效旧索引上返回结果并显式报告 freshness。单独 freshness-check 或刷新成功不等同于此契约。 |
| R4 missing-index | roadmap Runtime Release Gates 明确要求有界 STARTING / CORE_READY 和后台构建。 | 本次所查记录与测试段落未建立精确候选的该路径证据；不据此宣称实现缺失或产品失败。 |

R3 现有 harness 的 TARGET 从当前 payload-manifest 派生，但 createFixture 使用
模拟 Coordinator、Provider 路径及维护脚本；query 响应为固定 query-served。
它确实测试真实 Supervisor 的队列行为，不能作为真实 Provider / 索引语义证明。
request-queue 场景覆盖 Probe → query → Verify 顺序、排队期间查询、合并、容量、
owner epoch、五项维护映射及不支持动作拒绝。不能从这些断言推导任意重建期间
查询都可用，也不把 fixture 的 1500ms 断言作为真实客户端 SLA。

本次具名源码哈希：

- Tools~/codedb-project-supervisor.mjs：
  4b3e1eb697922f29a65f56fcbcdcab5a6f0c07b4a259196fe4c437dc7f0659cc
- Tests~/test-codedb-project-supervisor.mjs：
  6bd528c2d58eec40f334c6e0c5411406783dd633f75ab871d87eaedc8e1a5c56

这只是当前文件绑定，未完成历史全部依赖闭包的字节等同性确认，故历史 PASS
继续标为历史组件证据，不升级为当前候选实测 PASS。不重跑无变化的历史测试。

## 下一项：R4 查询与索引契约的只读追踪

先完成下列准备工作，再决定实测或实现，不直接删除真实索引制造故障：

1. 从稳定入口到 poc.46 instance worker、Coordinator、Provider / adapter，
   追踪一次查询的直接调用链与新鲜度权威；区分状态展示、独立 freshness-check
   和查询返回值，不以目录存在或进程 ready 代替索引可用。
2. 对有效旧索引及缺失索引分别列出：准入条件、返回契约、后台工作触发位置、
   等待上限与失败结果；核对是否存在真实执行断言及其候选归属。
3. 若契约实现完整而缺证，给出一个最小、可归属的隔离验证方案；若发现明确
   实现缺口，先返回事实与影响给用户对齐，不当场打补丁或弱化发布要求。

读取闭包限于当前稳定 wrapper、poc.46 worker / Coordinator / 直接调用脚本、
Supervisor 对应入口、已有直接测试及其具名结果。Provider 内部能力若无法从
仓库证明，则记为外部依赖未知，不通过重复搜索或猜测补齐。

这一准备阶段不运行 Unity、MCP / IPC、Provider 或维护命令，不扫描进程，不改
Package、版本、generation、Test6 配置、索引和 lease，不创建新 Unity 工程。
如后续需要隔离 fixture，必须先固定真实/模拟组件边界、运行预算、一次尝试及
失败停止规则；人工操作和真实客户端验收作为独立证据类另行对齐。

本次没有执行测试、实测或产品修复，只有文档变更。R3 保持 PARTIAL，R4 保持
EVIDENCE_GAP，完整 v0.3 发布门未关闭。没有 stage、commit、push 或看板变更。
