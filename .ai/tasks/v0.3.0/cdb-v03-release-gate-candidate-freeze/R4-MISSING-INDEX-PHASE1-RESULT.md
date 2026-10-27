# poc.48 R4 缺索引真实查询：第一阶段结果

日期：2026-10-27。状态：**R4_PHASE1_NOT_ESTABLISHED**。

## 执行

- 目标工程：`G:\RiceProgram\Test\CodedbTest\CodedbTest_7`
- 候选：`0.3.0-preview.5 / poc.48`
- `codedb_status({})`：1 次，返回 `READY`
- 固定 `codedb_text_search`：1 次，查询 `Directional Light`，路径
  `Assets/Scenes/SampleScene.unity`
- 无等待、重试、刷新、重连或第二阶段调用

## 结果

- 查询返回 `INCOMPLETE`
- 快照命中数：0
- freshness：`UNKNOWN / FRESHNESS_UNATTESTED`
- 未返回 `STARTING/INDEX_MISSING`
- 因此不能判定为完整无命中，也不能证明查询已恢复
- 正式响应中的 `project_identity`、`instance_id`、`activation_epoch` 均为
  `not provided`

Status 回执同时报告 `Provider index: present` 与 `Shader adapter manifest: present`。
查询的 `provider_attempts=1`、`provider_route=coordinator`，说明本次目标会话进入
的是 Provider 查询路径；`UNKNOWN/FRESHNESS_UNATTESTED` 来自 Provider 未提供
freshness attestation，不是已观察到 adapter 缺索引。

原始证据由目标会话保存于：
`G:\RiceProgram\Test\CodedbTest\CodedbTest_7\.ai\evidence\R4-MISSING-INDEX-phase1-20261027.json`

## 判定边界

本次仅证明 Coordinator/Wrapper 可返回有界的不完整结果；没有建立“缺失索引
返回 STARTING/INDEX_MISSING → 后台构建 → 恢复查询”的真实链路。第二阶段保持
未执行，R4 继续 OPEN。不得把该结果解释为完整无命中、freshness SLA 失败或
Provider 已具备 freshness attestation。

这也暴露出当前验收边界：Install 的 candidate verification 要求 bounded query
成功，目标会话开始时索引已经存在，因此外部 MCP 会话无法自然捕获更早的
missing-index 窗口。后续若要关闭该证据缺口，需要单独设计“准入前/内部 watcher
观察”的隔离场景，不能通过删除 Test7 真实索引或重复外部查询来制造。
