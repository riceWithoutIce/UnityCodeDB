# C 方案实现结果

## 范围

本次只实现独立的只读 operational observation，保留现有 Editor heartbeat 5 秒和 Ready freshness 30 秒边界。未修改 MCP schema、lease heartbeat、reconcile、cleanup、安装/修复/卸载路径或 Manager 文案；未导出 Package，也未切换消费者工程。

## 实现

- `com.rice.ai-codedb/Editor/AICodedbSupervisorBridge.cs`
  - 增加 `ObserveOperationalStatusAsync`。
  - 只读取已发布 Supervisor state、认证现有 identity 并发送 status IPC。
  - 缺失 state、reconnect 冲突、IPC/解析失败只返回失败快照，不调用 `EnsureStartedAsync`、materialize、install、repair、cleanup、shutdown 或 owner takeover。
  - observation 有独立单飞任务和生命周期取消边界，不写 Bridge accepted cache。
- `com.rice.ai-codedb/Editor/AICodedbEditorLifecycle.cs`
  - 增加 10 秒 operational observation cadence。
  - 保证最多一个 in-flight 和一个 coalesced pending 请求，并在编译、更新、Play/生命周期边界跳过。
  - 只有包含 operational observation、instance/generation、activation epoch、Supervisor owner 证据的完整连接快照才调用 `RememberSupervisorSnapshot`。
  - 失败只记录 `OPERATIONAL_OBSERVATION_FAILED_*` source stage；不刷新 `ObservedAtUtc`，不清空最后 accepted snapshot。
- `com.rice.ai-codedb/Tests/Editor/AICodedbEditorLifecycleTests.cs`
  - 覆盖 10 秒 cadence、单飞/pending 合并、Starting/Maintenance 完整快照接受、断开快照拒绝，以及只读入口不含启动/命令副作用。

## 离线验证

- Roslyn syntax parse：3 个变更 C# 文件均 `syntax_errors=0`。
- 变更文件 `git diff --check`：无新增 whitespace 错误；工作树中已有的 Unity `ProjectSettings.asset` 变更仍保留，未纳入本次范围。
- Unity 编译、EditMode、消费者 Package 交付、真实 Manager/MCP 观测：本阶段未运行，需后续单独授权。

## 当前边界

本结果证明实现和静态约束已形成，不证明 Unity 运行时状态波动已消除。下一步应在确认工作树快照后，单独授权 UnityValidationProject 的 focused EditMode；通过后再决定是否生成新 Package 并在 `CodedbTest_2` 做真实静置观测。

## 2026-10-24 focused EditMode handoff

用户已授权 focused EditMode，并明确选择人工打开验证工程、运行指定测试。
任务边界与源文件哈希见 [C-SCHEME-EDITMODE-TASK.md](C-SCHEME-EDITMODE-TASK.md)。
预检修正了只读源码测试的截取终点，避免把相邻 reconnect 方法中的启动调用误判
为只读观察入口的调用。保留全部禁止调用断言，未修改生产代码。修正后静态
源码范围检查与该测试文件 diff whitespace 检查通过。

交接时 Unity 编译和九个 focused EditMode case 为 WAITING_FOR_HUMAN_RUN；
agent 未启动 Unity，也未导出 Package、切换消费者引用或发起真实 MCP 调用。

## 2026-10-24 focused EditMode result

用户反馈“testrun 都通过了”。按上面的指定测试范围记录九个案例
PASS / HUMAN_REPORTED；未重复运行。实际 Editor 版本、独立编译回执与原始
XML 未提供，未推断或补写。该结果关闭本次选定开发测试门，不证明真实静置
时 Ready 波动已经消除，也不完成消费者、MCP 或发布验收。

下一步为准备精确提交与 Package 交付方案，再按明确授权执行；切换消费者
Package 前需确认目标 Unity 工程关闭。真实静置观测仍为后续独立门。
