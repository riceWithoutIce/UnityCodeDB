# CodedbTest_7 R4 缺索引真实查询转发内容

候选：`0.3.0-preview.5 / poc.48`  
工程 cwd：`G:\RiceProgram\Test\CodedbTest\CodedbTest_7`

Install 已成功，instance 为 `6f4f6d7fe6a2471a8ee19f62b5fed70a`，最终
`PRODUCT_STATE=READY`。请在新的目标 Codex 任务中执行下面的**第一阶段**，不要
重装、刷新、重连或调用其他 CodeDB 工具：

1. `codedb_status({})` 仅 1 次。
2. status 成功且 namespace 为 `mcp__codedb_codedbtest_7__*` 后，执行固定查询仅 1 次：

```json
{"query":"Directional Light","path_glob":"Assets/Scenes/SampleScene.unity","regex":false,"limit":5}
```

3. 保存完整原始响应；若返回 `STARTING/INDEX_MISSING`，这是本阶段的预期观察，
   立即停止，不等待、不重试。

第一阶段结束后，再单独授权第二阶段：等待 Unity 保持打开并由后台自然构建，
随后重新执行一次独立的 `status → 同一固定查询`，确认查询恢复并带有明确
freshness 结果。两阶段不得合并成轮询或连续重试。

正式响应若未提供 `project_identity`、`instance_id`、`activation_epoch`，记录为
`not provided`，不能用路径、wrapper 名称或磁盘文件替代。
