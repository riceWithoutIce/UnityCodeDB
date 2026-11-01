# P-2 候选：真实业务映射、时钟证据与退出边界

状态：`C2_C3_USER_CONFIRMED / ROUTE_FAMILY_REVISION_CONFIRMED / R1_OPEN`。
用户已整体确认C1–C4。本文真实route族修订与QPC只读研究方向已确认；
输入/结果exact细节见ROUTE-INPUT-RESULT-DRAFT.md，源码和时钟实现尚未授权。

## 真实路由与候选修订

poc.52 wrapper实际公开codedb_status/search/text_search/find/read/context；D0允许的
query.find/references/symbols是本地调度fixture路由，不构成真实工具映射证据。
建议真实host采用以下有限表，并在后续明确授权的源码片内更新本地ROUTES/测试。
这是本地能力接口的显式修订，不扩snapshot/source/publication/owner-record schema。

| 候选新host route | 真实语义/源码锚点 | owner及适配约束 |
|---|---|---|
| SnapshotRead/Subscribe | C snapshotChannel，不能调用旧getStatusText | 唯一authority/worker的已提交指针，Viewer能力与发送计量；不新建query工作 |
| query.find | instance-worker.mjs:routeSearchTool、invokeProviderTool；codedb_find | 同一Coordinator/Provider；payload只接受对应工具exact输入，不将符号引用查询冒充文件find |
| query.search | 同上；codedb_search | 新增明确本地route；保留实际搜索语义、权限/输入与共享key |
| query.text_search | 同上；codedb_text_search | 新增明确本地route；不能强行共享到不同payload/权限query |
| query.read | instance-worker.mjs:routeReadTool | 当前是本地文件读取；需已验证项目范围、当前资格及文件/结果字节预算，不把它误记为Provider flight |
| query.context | instance-worker.mjs:routeContextTool | 当前可能组合多个动作；顶层工作与底层Provider调度有界且不得嵌套绕过/自占所有inflight；不把二次嵌套等待当一个无成本query |
| observation.integration | codedb-integration-control.ps1:Get-IntegrationObservation | 业务owner检查；新adapter按现有source登记/任期/真实revision发布合格输入，不能直接复制旧producer_epoch随机值/revision=1或旧Ready |
| mutation.install | codedb-instance-engine.ps1:Invoke-InstanceConvergence、Publish-InstanceActivationTransaction | 实际activation/operation journal owner；逐副作用查新身份与preflight，不能只调用旧函数就认为新owner协议已接通 |
| mutation.uninstall | codedb-instance-engine.ps1:Invoke-InstanceUninstall | 保留逻辑卸载与cleanup阶段区别，实际journal/preflight及新owner退出证明须先完成 |
| mutation.repair / mutation.upgrade | supervisor/materializer/instance-engine的明确业务路径 | 目前不是统一同名函数；最终执行卡须按action给出入口/参数/journal/权限/幂等/收尾表；未完成前不开放 |

建议从真实host路由登记移除query.references、query.symbols，不留空实现/别名/fallback。
正常旧链的codedb_status不作为新ReadSnapshot的底层检查；其余MCP工具通过显式新
adapter接入，不在本次准备修改旧wrapper或payload。

源码证据特别注意：Invoke-IntegrationIntent只接受Install/Remove，Remove又按当前
状态进入历史移除或逻辑Uninstall；因此不能把mutation.uninstall直接别名成Remove。
已有Get-IntegrationObservation每次产生新GUID/revision1，不能冒充新共享observation
的稳定producer任期或业务输入revision。需要owner在新链产生真实source，而非前台兜底。

全部真实mutation未完成前，完整D1不是PASS；分阶段关闭能力只用于明确的隔离验收，
不能导出一个宣称完整支持的消费者包。真实副作用接入须新任务精确授权旧owner的
有限改动，D0通过和本路由候选不授权运行安装/卸载。

## deadline路径的候选筛选

官方证据与upstream源码摘录见CLOCK-SCREENING-EVIDENCE.json。

| 候选 | 能证明什么 | 问题与当前决定 |
|---|---|---|
| 业务副作用与计时都在唯一operation owner本地执行 | 不需要把本地performance.now起点传出 | 继续优先用于可以本地完成的动作；真实Coordinator/Provider/PS阶段跨进程时不能假装已集中到一个owner |
| 子进程收到remaining_ms再从头计时，或用UTC到期 | 简单实现传输 | 已冻结反例：在途/排队预算丢失、UTC可调整；拒绝，不研究为fallback |
| Windows共同QPC域的严格适配 | Microsoft文档支持同系统QPC跨进程比较，为有界技术验证提供候选依据 | Node API只公开arbitrary origin；libuv v1.51.0 util.c用QPC但有缩放；不能据此推断本候选Node或Unity Mono封装可直接互换。建议只进入版本锁定/转换规则只读研究，不采用API或关闭R1 |

Microsoft文档还指出跨线程接近±1 tick时顺序有歧义；不能把该歧义变成允许超出原
deadline的成功宽限。保守提前拒绝可以研究，晚于原期限的成功不允许。
GetTimestamp API文档存在不证明Unity Mono原始ticks与Node hrtime缩放后一致。
libuv v1.51.0只是被检查的上游版本，尚未证明最终Node发行物采用该版本；本轮没有
启动进程探测运行时依赖或下载原生组件。

建议下一技术证据任务先锁定精确Node/libuv、Unity Mono版本与支持的分发路径，
形成共同域标识、单位/整数编码、重启/睡眠/域失效、精度与提前拒绝规则的候选差异。
若选新绝对时钟字段，需单独控制契约，不悄悄改已冻结BudgetGrant或source/snapshot。
实际IPC/时钟验证在早期平台/分发/隔离门槛通过及具体授权后进行，本轮不定义已获准POC。

未证明远端原期限之前，P-2仍OPEN；不开放跨进程mutation/stop，不用采样偏移、
反复握手、猜测延迟或接收时间重授作为证明。QPC可比性不提供硬实时结束保证，
底层IO迟到仍保留未settle，不能超时就启动替代执行。

## 服务收尾和进程退出

真实业务owner先停止新阶段并收尾当前已许可阶段，再给可归属的journal/quiescence
回执。持有自己创建进程身份/句柄的owner另行记录实际exit，禁止仅凭PID不存在、
管道断开、Stopped或超时推导已退出。不向Unity/MCP或其他非本owner进程发kill。
旧owner退出/归档仍是E职责，不能通过D1 stop函数包办历史迁移或重启fresh-only根。
