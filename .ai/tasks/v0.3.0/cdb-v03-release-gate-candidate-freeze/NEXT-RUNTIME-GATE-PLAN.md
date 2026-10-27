# 下一门：Manager 主线程工作及 Domain Reload 连续性

日期：2026-10-27。状态：PLAN_READY / REAL_RUN_NOT_AUTHORIZED。
本文件是具体方案；实际执行前冻结对应 TASK 并记录用户授权，不在本轮开跑。

## 目标与候选

在现有 Test6 上完成一次 Manager 使用 → Enter Play/Domain Reload → 返回 Edit
的有界场景，复用现有诊断记录，补当前候选 R1、R2 的真实运行证据。范围不包含
R3 维护期间查询、R4 stale/missing-index 或 R5 shutdown 完整验收。

- Project: `<test-projects>/CodedbTest_6`，既有人工使用的 Unity `2022.3` Editor。
  最近交付记录版本 `2022.3.62f3`；Editor 由用户选择并操作，不自动搜索/启动。
- Candidate: `5218091`，Package tree `4351b0a5ca946bde8ca53a4d336a17fdfb9ebf83`，
  `0.3.0-preview.5 / poc.46`，两处引用保持
  `file:../../Packages/5218091-cleanup-observer/com.rice.ai-codedb`。
- Selected instance: `649381f080514f1d85776391ff528f19`；具名 pointer、Package
  哈希及登记元数据以 CANDIDATE.json、最近交付回执为准，变化先停，不修复基线。
- 当前源码已具备所需计数；不新增 recorder、测试组件或新场景，不改 settings。

## 人工操作与执行预算

用户动作：正常关闭 Test6（若当前仍开着），确认关闭后，由用户通过带有**仅该
进程环境** `CODEDB_EDITOR_DIAGNOSTICS=1` 的启动方式打开同一工程，并使用专用
`-logFile` 保存此场景的 Editor 日志。开发会话可在获批后准备启动说明/本地辅助
脚本，实际 Unity 启动由用户执行；不写全局环境变量、不自动选择 Editor、不走
后台 Unity/BatchMode。用户如需使用启动脚本，应提供/选择本次 Editor 路径。

诊断启动、证据目录、脱敏采集入口应在人工关闭前准备并校验；无需先操作 Unity
再补方案。初始正常关闭不是退出 hang 复现。若自然卡住，停止这次 R1/R2 验收并
保留已有日志，不强杀、不自动重开或继续 Play，返回已延期问题的现场处理。

一次启动，启动后最多 120 秒等待人工确认无编译错误和 Ready；超时停止，不点
Repair/Refresh/Install。达标后：

1. 采集一次基线（技术侧完成），记录 UTC、计数及已有 owner/instance 证据。
2. 人工打开或使用已恢复的 Manager，切换两个已有 tab，保持可见约 10 秒，然后
   关闭 **Manager 窗口**。不关闭 Editor，不点击产品操作按钮。
3. 人工 Enter Play 一次，最多 120 秒；稳定进入后 Exit Play 一次，最多 120 秒
   等待返回 Edit/Ready。保持现有场景，不保存场景/资产，不改变 Enter Play 设置。
4. 采集一次终态（技术侧完成），最终保持 Unity 打开。场景总预算约 8 分钟；
   任一异常/超时停止，不重试、不延长、不制造第二次 reload。

可见结果：无编译错误，正常进入/退出 Play 并返回 Ready。人工无需查看 PID、
lease、JSON 或手工对齐日志；技术侧完成下面的关联分析。不得把 UI Ready 单独
作为 owner 连续性或主线程零工作证据。

## 技术侧采集与判定

获批后只在该人工场景中读取具名 pointer、instance、Supervisor state、所选实例
Coordinator state，以及**专用日志的本次区间**，最多一份基线和一份终态；日志
仅提取 `CODEDB_S12_EVIDENCE`、与当前 project/Package/session 相符的固定事件。
Supervisor 事件仅在同一已确定 control namespace 下按固定区间有界读取。
采集器必须从 Package 合同导出 control namespace，不猜目录、不递归搜索 runtime。
不调用 MCP/IPC，不扫描/探测进程，不输出 token、pipe 名、argv、原始 state 或
无关项目日志。必要的身份比较在内存完成，产物用白名单安全字段。

在两个指定时点保存既有记录不构成原子快照或连续活性观测。若文件轮转/缺失、
事件区间不完整、身份事实缺失，结论保持 INCONCLUSIVE，不能据相同 PID 宣称无
重复后端；不为补证额外调用/轮询/重跑。

| 检查 | 判定要求与边界 |
| --- | --- |
| 场景有效 | 当前候选/项目/session 可归属，Manager enable/open、repaint、tab/cache/close 有实际计数推进。恢复窗口允许 enable 代替新 Open 回调。 |
| R1 本场景计数 | FileSystem/Hash/Process/BlockingLock/SynchronousIpc/PowerShellOrNode/Indexing/FullStatus 的 main_thread_work_counts 均 0，violation_count=0；不能把没有执行的回调计为通过。计数只证明已仪表化路径，不是任意原生 I/O 的全局证明。 |
| Reload 确实发生 | domain_reload_count 与 scripts_reloaded 等当前会话记录证明本次增量，单纯 Enter Play 或历史非零不够。 |
| R2 连续性 | pointer 字节稳定，选中实例/generation 相同；已有 Bridge operational observation、Supervisor owner epoch/start identity、Coordinator 身份及限定事件共同支持重连原 owner，未出现第二后端准入。证据不足则 LIMITED/INCONCLUSIVE，不放宽为 PID 相等即 PASS。 |
| 明确未覆盖 | 维护期间查询、崩溃/接管、stale/missing-index、最终 shutdown、外部客户端停止保护、性能、长期稳定性和独立发布审核。 |

结果分开报告：人工场景、R1、R2 及 evidence completeness；不能因一项缺证将另一
项已满足的判定抹去，也不能把单个场景升格为完整 Runtime Release Gates PASS。
实际采集脚本及具名文件白名单需要在同一任务内实现/校验后再让用户操作。

## 保护与授权边界

不改 Package、poc.46、probe/meta、场景、配置、心跳、超时或 ownership；不执行
Install/Uninstall/Repair/Restart、MCP、主动 stop/kill、清理、Git/远端发布。
产物放本 worktree 的 `.artifacts/tests/cdb-v03-runtime-manager-reload/<run-id>/`，
人工持有的专用 Editor log 路径在启动说明中明确，历史文件不覆盖。诊断环境仅
本次 Unity 进程有效；结束本场景不通过自动关闭 Editor 来“清理”它。

本方案需要单独的 Unity 操作授权，因为它涉及进程启动环境、一次人工打开及
Play/reload，不属于已经消耗完毕的 status/query 授权。依据 workflow
`validation-and-acceptance.md`："The human owns Editor selection and project
open/close"，且 Unity 请求需明确项目、边界、最大等待和清理归属。

授权后按已批准范围连续完成任务冻结、采集准备、人工启动/操作交接和结果分析，
不为每条脚本命令重复请求批准。出现新行为修复或更宽采集需求才另行对齐。
