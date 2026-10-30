# Manager / Reload 工具准备结果

日期：2026-10-27（Asia/Shanghai）。
状态：**TOOL_PREPARATION_PASS / HUMAN_RUN_PENDING / RUNTIME_NOT_RUN**。

用户批准“先准备采集工具，我再手动操作 Unity”。本阶段已完成工具准备及静态
预检，尚未执行人工 Unity 场景。既有退出 hang 延期决定保持，不将此任务当作
主动复现或修复退出问题。

## 实现与直接边界

- `collect.mjs`：prepare、baseline、final 三个入口；默认不会运行采集。prepare
  仅读具名静态文件，生成新 run 目录及 config；baseline/final 需各自人工 Ready
  标记，读取两次固定白名单快照及本次专用日志，不调用生产入口、MCP、IPC 或
  进程查询。失败生成固定错误码并拒绝同轮继续；重复基线/终态不覆写。
- control namespace 从冻结 Package payload contract 导出，执行该 Package 中
  `getSupervisorRuntimePath` 的纯路径函数片段；不 import Supervisor CLI。
  Supervisor 源文件先与冻结 Git 文件清单绑定，既有代码段不是新路径权威。
- 读取有界、拒绝重解析路径、输出白名单计数/身份字段；原始 auth/pipe/argv、
  自由文本错误/事件 detail 均不进入快照产物。专用 Editor log 是本轮人工启动
  生成的本地原始证据，不作为脱敏产物或上传文件。
- `launch-manual.ps1`：仅供人工执行，用户选择 Editor 并确认已关闭工程；诊断
  环境仅子进程有效，指定独立 logFile；记录一次 launch intent 防止重放。不等待、
  隐藏启动、关闭或控制 Unity，不修改用户/机器环境。
- [HUMAN-STEPS.md](HUMAN-STEPS.md)：逐阶段人工操作；先基线后 Manager/Play，
  终态后保持 Editor 打开。

R1 结果仅覆盖实际执行的仪表化路径，要求工作分类齐全、全部主线程计数全零、
有新鲜 UI 活动，非零为 FAIL，缺失/重置为 INCONCLUSIVE。R2 将“reload 发生”、
“已记录 owner 连续性”和“正式完整发布门”分开；即使相同 owner/start identity
与完整事件区间支持连续性，也明确 AUTHENTICATION_LIMITED。此次不执行活进程
认证，不能据磁盘/PID 相等宣称完整 R2 或无任何未记录的瞬时进程。

## 工具验证

- Node v24.14.1，两份 `.mjs` syntax PASS。
- Windows PowerShell 5.1 对 launcher 的 parser 检查 PASS（未执行 launcher）。
- 最终 synthetic fixture：**31 项断言 PASS**。
  `.artifacts/tests/cdb-v03-runtime-manager-reload/synthetic-31f7c086-56b0-4eb2-856f-17b430f9a91d/result.json`。
- 场景覆盖：真实 Package path projection、production-shaped 记录经真实文件
  reader 的 baseline/final、主线程非零、计数缺失/重置、已恢复窗口、无新活动、
  reload 未发生、同 PID 不同 start identity、缺 owner、事件轮转/缺口/半行、
  新 owner 事件、Editor.log 改写、秘密字段排除、输入文件集合/字节保持以及停止
  /重复采集的拒绝。未启动模拟 Provider 或任何 Unity/MCP/IPC/外部进程。

Fixture 在 prepare 阶段复制具名冻结源文件到 test-owned Package，运行实际候选
reader。baseline/final 使用测试目录中的合成 pointer/instance/state/log/event
并在测试自己的 config 中绑定合成文件哈希，不改生产常量、真实交付回执或真实
Test6 文件。成功读文件不代表真实认证/进程存活证据。

保留初次 synthetic 失败：`synthetic-1da53dca-a911-4174-ae10-21594e4e9091`。
Fixture 把共享 Packages 建错一层，实际 production reader 拒绝不存在的路径；
只修正 fixture 相对布局，未改变 production 路径函数。更正后 28 项 PASS；随后
为 restored-window、计数新鲜度及 stopped-run 增加三个直接场景，并修正其工具
判定边界，最终 31 项 PASS。Windows 5.1 parser 亦重新通过；没有重复真实操作。

## 当前工程准备状态

已成功执行一次纯静态 prepare：

```text
.artifacts/tests/cdb-v03-runtime-manager-reload/human-01/
  config.json
  launch-manual.ps1
```

记录状态 PREPARED；当前 Test6 manifest/lock、具名候选源哈希、现有 marker、
Enter Play 设置匹配。`m_EnterPlayModeOptionsEnabled: 0`，未改设置。
完整 config 仅在本地 ignored 目录保存实际路径；此任务文档使用符号路径。
prepare 未读取实时 pointer、instance、Supervisor/Coordinator state、event、
lease、Editor.log，也未扫描任何进程。

尚未产生：launch intent、launched.json、专用 Editor log、baseline.json、result.json。
Unity 场景、R1/R2 runtime 验收、L1/EditMode 均 NOT_RUN，不把 tooling PASS 计入
Runtime Release Gate PASS。

## 下一步与权限

用户正常关闭 Test6，并提供/选择本次 Unity.exe 完整路径后，给出精确启动命令
由用户执行；不再次请求已批准的场景权限。用户报告诊断启动后 Ready，技术侧才
执行一次 baseline；基线通过后通知人工操作；最后根据人工 Edit/Ready 报告执行
一次 final。异常停止，无自动补证、等待扩展、环境修复或再启动。

本阶段无产品源码、Package、ProjectSettings、probe/meta 或 runtime 写入；没有
Install/Uninstall、MCP、IPC、进程控制、导出/清理、Git stage/commit/push/tag、
看板更新、Release 或子 agent。当前 Git 变更仅相关任务记录/采集脚本。

Current task: cdb-v03-runtime-manager-reload.
Current status: TOOL_PREPARATION_PASS / WAITING_FOR_HUMAN_EDITOR_ROUTE_AND_CLOSED_CONFIRMATION.
Next notification: user in this chat.
Next action: user selects Editor and confirms Test6 closed, then manually starts the prepared diagnostic session.
Human decision or authorization required: existing grant sufficient; human environment state and chosen Editor route still required.

## 人工关闭确认与 Editor 选择

用户随后明确确认 Test6 已关闭，并提供 Unity `2022.3.62f3` 的 Editor 路径。
仅检查该人工指定 Unity.exe 文件存在，没有搜索或扫描其他 Editor/进程。
本轮目录仍只有 config.json 与 launcher，脚本 SHA-256 为
`927cc0f303be63916a2b1d0d4709c72e63518d49e99667bdaf00cae890eca838`；
未发现 launch intent、launched receipt、Editor log 或快照，不重复准备新 run。

本次将给出使用该 Editor 的精确手动命令，由用户执行。命令使用新 Windows
PowerShell 进程的 ExecutionPolicy Bypass，不修改持久策略；诊断变量仍只设置在
Unity 子进程中。开发会话没有执行 launcher、启动/关闭 Unity 或读取实时后端。

Current status: WAITING_FOR_HUMAN_DIAGNOSTIC_LAUNCH_AND_READY.
Next action: user executes supplied launch command once and reports no compiler errors / Ready;
then development session captures the one authorized baseline before Manager/Play interaction.

## 用户授权代理执行启动命令

用户随后明确要求“请你执行 powershell”，将本次既定启动命令的执行交由开发会话。
此最新指令仅覆盖已指定 Editor/工程/本轮目录的一次可见诊断启动，优先于此前
由人工执行命令的安排；不扩展为自动操作 Manager/Play、重试或自动关闭 Unity。

已执行该精确 launcher 一次，Windows PowerShell exit 0，stdout：

```text
HUMAN_LAUNCH_RECORDED. Wait at most 120 seconds for no compiler errors and Manager Ready; then report Ready before using Manager or Play.
```

启动脚本成功返回；人工界面、编译和 Ready 尚待用户确认，未据进程启动成功推断
验收通过。baseline/final 尚未执行；未执行 MCP、IPC、进程探测或其他 Unity 操作。

Current status: DIAGNOSTIC_LAUNCH_COMMAND_PASS / WAITING_FOR_HUMAN_READY.
Next action: human reports compilation/Manager state, then one baseline capture before interaction.

## 人工 Ready 与一次基线采集

用户报告“ready了”，所附截图显示 Test6 Manager Ready，Package preview.5，
Overview 为 cached Ready。截图不代替实时状态认证或完整编译日志检查。

基线入口已执行一次，exit 0、BASELINE_CAPTURED，checkpoint=reconcile_completed。
capture UTC `2026-10-27T08:10:27.025Z`。之后仅读生成的脱敏 baseline/launch 回执，
没有复读活状态、追加 RPC 或轮询。

- 当前 pointer SHA-256 仍为
  `ca9602cea2fc2cb7ff3827d16efc4eb5ee29fdba2753018615459d472f991695`。
- Supervisor operational `core_ready`，Provider `ready`，adapter `watching`，
  adapter worker `ready`；事件尾部完整。
- 八项 `main_thread_work_counts` 全零，`main_thread_violation_count=0`。
- 基线 domain_reload_count=1、play_transition_count=0；后续必须证明新的 reload
  增量，不能把初始导入/reload 的 1 当作 Enter Play 验收通过。
- Manager enable=1、repaint=40、tab change=0、close=0；后续人工场景必须推进
  UI 活动计数。当前计数不能代替尚未执行的 Manager/Play 场景。

launch receipt UTC 为 `08:07:47.2818212Z`。采集时刻距启动约 159.74 秒，包含
人工看界面、发送截图与会话交接时间；没有 Ready 首达时间戳，不能将此间隔当作
启动延迟或声称 120 秒启动等待上限已得到验证。未报告等待超时或其他异常，故
继续原批准的人工场景；启动耗时证据保持 LIMITED，不补造时间线或重复启动。

下一步由人工切换已有 Manager tab、保持可见约 10 秒并关闭 Manager 窗口，
Enter Play/Exit Play 各一次，返回 Edit 后可重新打开 Manager 确认 Ready。
每个 Play 转换/恢复阶段最多 120 秒，异常即停，不重试；最后保持 Editor 打开。

Current status: BASELINE_CAPTURED / WAITING_FOR_HUMAN_MANAGER_AND_PLAY_SCENARIO.
Next action: human performs the approved UI/Play sequence and reports returned Edit/Ready;
then one final capture. Runtime gate verdicts remain pending.

## 单次人工场景与终态结果

用户随后报告退出 Play 时 Manager 为 Starting，大约一分钟内恢复 Ready，并提供
两张截图：`codex-clipboard-704ca470-850a-4a55-a96d-e2ae201ddf97.png` 与
`codex-clipboard-9ab90fb4-be89-45ee-a6eb-748b466ce5ff.png`。
前者明确显示 `No project status observation is currently in flight`，相关层
为 Not evaluated；后者显示 cached Ready / Last verified。这个分钟量级为人工
估计，不是精确测量，也不是产品超时/SLA 违反的证据。恢复在声明的 120 秒窗口内
（人工报告依据），未报告重试、修复或安装操作；未重新启动 Unity。

用户报告返回 Ready 后执行唯一一次 final，exit 0、FINAL_CAPTURED。
随后仅分析已生成 baseline.json/result.json，不复读 live runtime 或日志。

| 项目 | 基线 → 终态 / 判定 |
| --- | --- |
| 采集 UTC | `08:10:27.025Z` → `08:13:08.753Z`（北京时间 16:10:27 → 16:13:08） |
| R1 本场景仪表化主线程工作 | **PASS_FOR_INSTRUMENTED_SCENARIO**；八项始终为零，violation 0 → 0 |
| Domain Reload | **PASS**；count 1 → 2，记录 scripts_reloaded |
| Play transition count | 0 → 3；记录 ExitingEditMode、ExitingPlayMode、EnteredEditMode，不把计数 3 当成三次 Play |
| Manager 活动 | open 0 → 1，enable 1 → 2，repaint 40 → 959，tab change 0 → 16，close 0 → 1 |
| Manager cache read | 2,996,526 → 3,275,365；只是累计计数，不作性能结论 |
| Manager refresh in flight | 1 → 0 |
| pointer | 前后 SHA-256 同为 `ca9602cea2fc2cb7ff3827d16efc4eb5ee29fdba2753018615459d472f991695` |
| Supervisor owner/start identity | 两点均相同，operational core_ready，revision 347 → 539 |
| Coordinator / Provider / adapter worker | 两点 PID 相同，Coordinator started_at/lifecycle 相同；Provider ready、worker ready、adapter watching |
| Supervisor 事件区间 | 完整 sequence 4 → 6；新增 operation_started、operation_completed，未记录新的 supervisor_started/retiring |
| R2 已记录连续性 | **OBSERVED_CONTINUITY_PASS_AUTHENTICATION_LIMITED** |
| 完整 R2 发布门 | **NOT_CLOSED_BY_READ_ONLY_SNAPSHOTS** |

有限事件区间中 operation_started UTC `08:12:28.009Z`，operation_completed
`08:12:36.340Z`，约 8.331 秒；脱敏采集未保留 operation detail，不推测操作名称，
也不能据此解释人工观察的全部约一分钟 Starting 时长。

原始诊断记录（7 条新增安全 checkpoint）的顺序为 manager_closed、
play_ExitingEditMode、before_assembly_reload、scripts_reloaded、
play_ExitingPlayMode、play_EnteredEditMode、reconcile_completed。
没有提供每条 UI 状态变化的精确时间戳，因此不能从截图重建 Starting 起止时间。

### 新观察项：Play 返回后的状态观测恢复

记录为 **FOLLOW-UP / PLAY_EXIT_STARTING_RECOVERS / CAUSE_NOT_ESTABLISHED**。
本次触发明确发生在 Play 退出，不与历史静止挂机的 Unconfirmed/Needs attention
自动合并为同因。截图能说明显示层缺少当前项目状态观测；两点状态及有限事件
支持既有 owner 的已记录连续性，但不证明整个窗口实时可用或认证一致。

本轮无 MCP 查询，不能据“随后 Ready”认定 Starting 期间查询可用、不可用或只是
显示问题。没有新 owner 身份变化的记录，不据 Starting 文案认定进程重启。
当前没有正常路径持续不可用、配置损坏或误停外部进程的证据，不新增发布 BLOCKER。
后续若要解释恢复延迟，可复用已保存的本次专用日志和既有记录做限定分析；
不自动复现、不调整心跳/超时/缓存或修改产品源码。

### 终态证据与收尾

保留本轮目录 `.artifacts/tests/cdb-v03-runtime-manager-reload/human-01/` 中的
config、launch-intent、launched、Editor-Test6.log、baseline.json、result.json。
result.json SHA-256：
`b462818e6064ed17ffec574cb7b46918a1bbb5ef3985179058f2c024feaf4fba`。
未对该目录运行清理或覆盖既有回执。

本轮耗用：诊断启动 1 次（按用户后续要求由代理执行）、baseline 1 次、final 1 次；
人工 Manager/Play 场景 1 轮；重试 0；MCP/IPC/进程探测或控制均 0。
Unity 保持打开，后续正常关闭归用户所有；不为“清理环境”追加退出测试。

结论：本场景 **LIMITED_PASS**，R1 仪表化场景及实际 reload 通过，已记录后端
连续性通过但认证有限。未关闭完整 R1/R2 的所有发布承诺、维护/崩溃路径、退出
hang、性能、长期稳定性或完整发布验收。工具准备阶段的 NOT_RUN 及前文 pending
为历史检查点，以本节终态为准。

Current task: cdb-v03-runtime-manager-reload.
Current status: COMPLETE / LIMITED_PASS / PLAY_EXIT_STARTING_FOLLOWUP_RECORDED.
Next notification: user in this chat.
Next action: reconcile this bounded evidence with remaining runtime release gates;
no further live run, repair or incident reproduction is active.
Human decision or authorization required: only for a new live scenario, product repair,
source publication or changed release scope; this bounded run is complete.

## 用户处置：记录，后续评估

用户明确决定：“我们记录这个问题即可，后续再评估是否需要调整”。
PLAY_EXIT_STARTING_RECOVERS 因此处置为 **DEFERRED / RECORD_ONLY**，保留本轮
截图引用、人工时长估计及现有诊断回执；目前不主动复现、不增加日志、不调整
心跳/超时/缓存或状态显示，不将此项列为下一开发任务。

该决定不表示原因已查明、问题已修复或完整发布风险已获接受；本轮 LIMITED_PASS
及各项证据边界保持。后续仅在用户重新安排评估或自然事件提供新证据时再讨论。

Current status: COMPLETE / LIMITED_PASS / PLAY_EXIT_STARTING_DEFERRED_RECORD_ONLY.
Next action: return to remaining v0.3 release work; no investigation of this observation is active.
