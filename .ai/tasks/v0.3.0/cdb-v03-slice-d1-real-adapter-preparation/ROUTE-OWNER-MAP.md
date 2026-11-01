# D1 真实 route 与 owner 映射

状态：`READ_ONLY_SOURCE_MAP / QUERY_CANDIDATES_CONFIRMED / MUTATIONS_BLOCKED`

## Source anchors

| 组件 | 当前事实 | 证据锚点 |
|---|---|---|
| WorkAdmission | `execute`、`authorize`、stage permit、原始 deadline 和 settle 全在一个 owner 中 | `com.rice.ai-codedb/Tools~/codedb-session-work-admission.mjs:29-39,386-433` |
| Host transport | 只处理 SnapshotChannel；`firstMethods` 不含 work 方法 | `com.rice.ai-codedb/Tools~/codedb-session-host-transport.mjs:21,40-44,212-236` |
| Host wire | work payload 目前只有 `request_ms`，没有跨进程原始 owner deadline | `com.rice.ai-codedb/Tools~/codedb-session-host-contract.mjs:18-19,184-197` |
| Provider query | wrapper 通过 Coordinator named pipe 请求旧 `codedb_*` 文本工具 | `com.rice.ai-codedb/Payload~/Generations/poc.52/wrapper/codedb-project-instance-worker.mjs:1165-1218,1667-1784` |
| Context | 旧 wrapper 组合 search/read，并有旧的局部 limit | `com.rice.ai-codedb/Payload~/Generations/poc.52/wrapper/codedb-project-instance-worker.mjs:1198-1218` |
| Observation | 旧 PowerShell 每次生成新的 observation 事实，不能直接当新 producer 任期 | `com.rice.ai-codedb/Tools~/codedb-integration-control.ps1:17-75` |
| Mutation | Install/Remove/Uninstall 等入口分散在 instance-engine 与 integration-control | `com.rice.ai-codedb/Tools~/codedb-instance-engine.ps1:1532,5582,5990; com.rice.ai-codedb/Tools~/codedb-integration-control.ps1:166-194` |

## Query adapter contract candidate

下一源码片只允许把真实 owner 当作显式依赖注入：

```text
query({ project_identity, binding, principal, route, payload, deadline, signal })
  -> { project_identity, binding, route, outcome, result_json, source_refs, completeness }
```

`route` 必须是 `query.find/search/text_search/read/context` 之一；payload 必须按
`ROUTE-INPUT-RESULT-DRAFT.md` 的 exact 结构校验；结果不能由 adapter 猜测。旧文本
解析如果没有完整 freshness/source 证明，`completeness` 只能为 `Unknown`。

## Observation adapter contract candidate

`observation({ project_identity, binding, principal, target_ref, input_revision, deadline })`
必须由真实业务 owner 返回当前登记 producer、任期和 source revision 绑定的
`observation_ref`。旧 `Get-IntegrationObservation` 的一次性 GUID 只能作为输入候选，
不直接转成成功回执。

## Mutation boundary

本批不开放 install/repair/upgrade/uninstall。原因是现有入口没有共同的 exact
`journal_ref + terminal_ref + stage completion` 回执；继续实现会把调用入口误当作
新 owner，破坏 D1 的职责边界。
