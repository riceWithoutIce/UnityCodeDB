# Task: cdb-v03-selected-instance-client-acceptance

## Metadata

- Product: UnityCodeDB v0.3, Package `0.3.0-preview.5`, generation `poc.46`.
- Workflow: codedb-workflow-v2, revision 2.7.
- Status: READY_FOR_TARGET_SESSION; task date 2026-10-27 (Asia/Shanghai).
- Planner: 当前开发会话；执行者：人工转发到 Test6 工程的目标 Codex 会话。
- Review mode: NORMAL（有界真实客户端功能证据，不是 RELEASE 验收）。
- Execution mode: DURABLE_SESSION; session policy: REUSE_ONLY / HUMAN_HANDOFF.
- Execution profile: 目标会话当前设置，不覆盖模型；不委派子 agent。
- Delegation authorization: NOT_AUTHORIZED.
- Requirement source: roadmap 的项目 MCP 可用性/Runtime Release Gates，以及
  `../cdb-v03-release-gate-candidate-freeze/RESULT.md` 的新实例证据缺口。
- User grant: 用户在“一次 status → 一次固定查询、无需重复安装”的提议后回复“同意”。
  此授权仅用于本任务一次执行，不重放已完成的旧客户端任务。

## Objective and boundary

验证 Fresh Install 后所选新实例在当前候选下的 status 与固定 C# 查询，分别记录
磁盘绑定、真实功能、正式响应身份及 pointer 稳定性。前一次查询属于旧实例
`0beb8fc386634013b3f21cd402a8d8c7`，不得复用为本实例的真实客户端结果。

`<test-projects>` 指人工指定的现有测试工程父目录；实际 cwd 必须为其
`CodedbTest_6` Unity 根，包含 Assets、Packages、ProjectSettings。记录实际绝对
cwd；不要创建、替换工程或从开发仓库代调。聊天 ID 仅记录宿主明确提供的值，
未提供写 `not provided`，不扫描或推测。

人工操作：保持 Test6 已打开、无编译错误、Manager Ready，转发本任务。
可见结果：目标会话返回下面规定的原始回执。当前起点依据只能是人工报告，不能
通过额外 RPC、进程扫描或读取 Editor.log 来补证。若转发时没有当前人工 Ready
信息，先报告该前提待确认，不启动 Unity、不调用工具制造起点。

## Read-only preflight — technical evidence

只读以下具名文件，不递归枚举工程、Package、日志、lease 或其他 runtime 目录。
基础结构仅检查三个具名目录是否存在。以下值来自最近精确交付/冻结记录；现场
不一致须停止，不写回、不修复、不为了通过而更新预期值。

| 具名对象 | 预期 |
| --- | --- |
| Packages/manifest.json、Packages/packages-lock.json | 均引用 `file:../../Packages/5218091-cleanup-observer/com.rice.ai-codedb`；相对路径以项目 Packages 为基准解析到共享 Packages 下的对应目录 |
| 引用 Package 的 package.json | `com.rice.ai-codedb` / `0.3.0-preview.5` |
| Package Editor/AICodedbSupervisorBridge.cs SHA-256 | `8d1d7202a7d4a16a8836aaec7a2ee10d42757cd4d3b56f4f302db8fc781d3d1c` |
| Package Editor/AICodedbEditorLifecycle.cs SHA-256 | `c9eb24f6ed5dfb21243e59405936a2a0db96db579378cd5698ea13589997c068` |
| Package Tools~/codedb-instance-engine.ps1 SHA-256 | `4ebd0ae6014aa8a7f95870cc24a26a87ffba43f27d32382d4b428bc9756d58b8` |
| .codex/config.toml | 注册 `codedb-codedbtest-6`，command=`node`，cwd 与人工指定 Test6 工程根相同，args=`["AIWork/codedb/wrapper/codedb-project-wrapper.mjs","--root","."]`，startup_timeout_sec=`120` |
| AIWork/.runtime/codedb/control/current-instance.json | SHA-256 `ca9602cea2fc2cb7ff3827d16efc4eb5ee29fdba2753018615459d472f991695`；保留原始字节用于最终比较 |
| pointer project_identity | `sha256:3a4ae83558fd056e9c9200b1f93f3701ae41c0d833aa5f283b59820600dab8f6` |
| pointer instance_id | `649381f080514f1d85776391ff528f19` |
| pointer activation_epoch | `29c8a0500e0244febe3fccf23fc0e2c4` |
| AIWork/.runtime/codedb/instances/649381f080514f1d85776391ff528f19/instance.json | SHA-256 `e6ce48e725725323f3a3bfef6ba7538327f5c1bc27c0c60ceb119efee47feeba`；READY、Package `0.3.0-preview.5`、generation/payload `poc.46`、sequence `46`；具名身份与 pointer 不冲突 |
| Assets/CodeDBValidation/CodeDBQueryProbeTest6.cs | 165 bytes；SHA-256 `09a7567705406fb89c22c96cabc24a726ca356a333bb9e2588bb3ecc0aaca489`；第 5 行完整 marker `CODEDB_V03_TEST6_POC46_20261027` |

预期 generation manifest SHA-256 为
`fcf62785e22adf18068c16483e17d5318f50cc09cf291ac79c6d215313e96c58`；
从具名 instance 字段和正式 status 响应核对，不另读/扫描 generation 目录。
注册检查只输出该 CodeDB block 的相关字段，不 dump 整份配置或其他服务器/秘密。

实际工具目录必须可见以下精确工具；可记录现有目录中所有同前缀名称，但不能通过
调用其他 CodeDB RPC 做工具发现：

```text
mcp__codedb_codedbtest_6__codedb_status
mcp__codedb_codedbtest_6__codedb_text_search
```

基线冲突、目标工具缺失、预检工具/命令错误时立即停止，CodeDB 调用次数记录为 0。
不切换命名空间、端点、CLI 或直接 Provider 调用。

## 唯一调用序列

1. `mcp__codedb_codedbtest_6__codedb_status({})` **1 次**。
   保留完整原始响应、isError 和开始/结束 UTC（说明时间精度）。要求成功、READY、
   Watch coordinator ready，Package/generation/manifest 与上方一致。
   STARTING、STALE、离线、错误、超时、降级或显式身份冲突立即停止，不执行查询。
2. 仅 status 通过后，调用 `mcp__codedb_codedbtest_6__codedb_text_search` **1 次**，
   参数严格为：

   ```json
   {"query":"CODEDB_V03_TEST6_POC46_20261027","path_glob":"Assets/CodeDBValidation/CodeDBQueryProbeTest6.cs","regex":false,"limit":5}
   ```

   要求成功、唯一命中预期文件第 5 行及完整 marker。无命中、错误命中、工具错误
   均停止，不重试、不等待、不追加 status。成功后也不追加 RPC。
3. 仅两次调用成功后复读同一 pointer **1 次**，比较原始字节和 SHA-256。
   变化记录 FAIL，不重读追踪或诊断。异常提前停止时，最终 pointer 项记 NOT_RUN。

风险依据：这是为特定候选和实例补缺的单次只读采样；重试/重连/修复会改变起点，
掩盖首个异常，因此每条真实 RPC 仅一次。预检也在首次错误后停止，避免顺手修复
环境导致归属改变。本任务不授权后续诊断或新的执行轮次。

## 回执格式及证据限制

返回实际 cwd、人工起点来源、宿主聊天 ID（如提供）、具名磁盘基线、工具名称、
每项实际调用计数、完整参数及原始响应/isError/UTC、命中路径/行号/内容、pointer
前后哈希及字节比较。保留首个异常原文；若提前停止，未执行项明确 NOT_RUN。

分别判定：status functionality、query functionality、on-disk candidate binding、
response identity attribution、pointer stability。

正式响应的 `project_identity` / `instance_id` / `activation_epoch` 各自记录。
缺失写 `not provided`，归属为 LIMITED，不额外制造功能失败或追加调用；如正式
提供则核对，显式冲突立即停止。磁盘身份、wrapper 名称、配置/响应路径不能替代
正式身份。缺少宿主聊天 ID 同理不推断。

禁止源码/配置/探针/meta 写入删除，禁止 Install/Uninstall/Repair/Restart、刷新、
重连、Unity 开关、进程/lease/日志扫描或控制、额外 RPC、A→B、等待后重试。
不承诺读取类 RPC 的内部实现绝无运行时文件写入；本任务禁止的是调用之外的
主动状态变更，并且不把返回 Ready 视为未来持续可用性保证。

L0/L1/EditMode NOT_RUN：无实现变更，仅补真实客户端证据。不运行全回归、导出、
清理、Git commit/push/tag/Release 或看板同步。目标会话直接回传结果即可，不必
在测试工程新建结果文件。开发会话随后将用户转交的回执记录于本任务 RESULT.md。

此任务不证明新建连接/宿主注入、已加载 Editor 程序集、完整候选逐文件绑定、
退出 hang 修复、长期稳定性、freshness SLA、性能或发布就绪，不自动关闭 Bug。
磁盘绑定 PASS 仅覆盖上述具名文件，完整候选库存仍引用先前精确交付证据。

## Handoff

Current task: cdb-v03-selected-instance-client-acceptance.
Current status: READY_FOR_TARGET_SESSION / RPC_NOT_RUN.
Next notification: user, then user-forwarded Test6 target session.
Next action: human confirms current Ready start and forwards this task; target executes once.
Human decision or authorization required: no repeated RPC approval within this envelope;
human environment confirmation and forwarding remain required, not permission for extra actions.
