# poc.48 真实 R4 验收计划

日期：2026-10-27。状态：PLAN_READY / REAL_RUN_NOT_AUTHORIZED。

## 目标

在干净 Unity 工程中验证候选 `0.3.0-preview.5 / poc.48` 的缺索引路径：

1. 安装完成后，控制服务先达到可用状态。
2. 首次查询在索引尚未生成时返回有界 `STARTING/INDEX_MISSING`，不能伪装成完整 `NO HIT`。
3. 后台 adapter worker 只启动一次构建。
4. 构建完成后再次查询恢复可用，并带有明确 freshness 语义。

## 工程与候选

- 建议使用新的干净工程 `CodedbTest_7`，避免复用 Test6 的 `poc.46` 实例、索引、lease 和历史状态。
- Unity 工程由用户创建、选择和开关；开发会话不自动启动 Unity。
- 交付 ZIP：`.artifacts/tests/cdb-v03-r4-poc48-export/20261027T101620Z/com.rice.ai-codedb.zip`
- ZIP SHA-256：`76c52ef06363640b1f5f5318a1d218661f75b9a35bf4dc8ba7335b9186354a57`
- generation manifest SHA-256：`d31c2fe829041274bcf89cb6f197bbc0ae0f5c81149ebcc1a9ab3cf80b891c7f`

## 操作边界

- 交付前确认目标 Unity Editor 已关闭。
- 只切换目标工程的 Package 引用和必要 manifest/lock 记录。
- 允许一次 Install；不执行 Uninstall、Repair、Restart、刷新或进程控制。
- 不删除真实索引制造故障；缺索引由新工程自然产生。
- MCP 观察采用一次有界尝试：首次异常立即停止，不重试、不换命名空间。
- 若 Install 在候选交接阶段失败，保留完整原始输出并停止，不自动重放。

## 结果边界

本次只判定真实 R4 缺索引路径。它不关闭：

- Provider 是否能稳定提供 `FRESH` attestation；
- R3 maintenance/query-first 的完整运行证据；
- 退出卡住、长期 Ready 稳定性和性能；
- 完整发布、Git commit、tag、push 或 GitHub Release。

真实运行前需要用户单独授权工程交付、Unity 操作和 Install。
