# D1 下一任务：真实宿主与适配链准备批次

状态：`FIVE_DECISIONS_FROZEN / CONCRETE_TASK_PREPARATION_AUTHORIZED / IMPLEMENTATION_NOT_AUTHORIZED`。
日期：2026-10-30。用户已回答“五项整体采用，继续形成具体任务卡（推荐）”。
五项按下表整体冻结；本次授权形成具体任务卡，不授权POC、实机、消费者切换或源码实现。

## 当前依据

工作目录：`G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission`。
分支`codex/install-quarantine-admission`，HEAD`52cf9bc8bfc82fb48f972abbf8987db110035171`。
D0独立审核PASS、无findings；本轮再次逐文件及集合核验20源码与1028证据均匹配：
`fb293ac5139233056ea122eca8eb88126e4df6454ffed26d417feaeec7374c25`、
`ba9fd054805426d352c97b72e1923e0a41107069ef0297a4e10c1d92e7924c37`。

既有D0卡第8节要求D1补真实认证、journal原子阶段、跨进程R1原deadline、退出证明、
消费者隔离与产品配额测量。A的ENTRY-CUTOVER-DECISION仍规定必要D/E门槛具备后再统一
切换真实消费者；不因D0通过提前修改Manager/MCP普通入口或Package。

现有代码能复用的只是候选能力：旧Bridge提供named pipe请求与token处理，poc.52 worker
用node:net连接Coordinator。旧身份、state、token或普通在线通知不是新owner/角色资格。
WorkAdmission只接可信宿主adapters，尚未提供真实认证/授权/执行/退出链。

## 一次对齐的五项

| 项 | 本批建议 | 必须形成的具体输入/证据 |
|---|---|---|
| D1-1 顺序与完成判据 | 先准备并验证真实宿主/适配链，再受控真实测量，最后冻结产品限额与日常drain预算；中间测试限额仍是显式有限实验策略 | 每阶段具体操作卡、源码/证据快照、通过与停止条件；测量前须有可归属的实际调用链，旧架构数据仅作基线，不冒充新链测量 |
| D1-2 认证与通道 | 优先评估现有Node/.NET本地IPC原语；新链必须认证完整项目/binding/owner、principal和Editor/MCP/viewer角色，凭据有明确签发/保管/轮换/退出归属 | endpoint发现、角色凭据与source登记对应关系、拒绝旧身份/跨项目/旧owner/角色冒充；有限消息/发送背压/取消与断连计量；仅有token或principal对象不算已证明身份 |
| D1-3 执行与收尾归属 | 同一项目重资源只有一套；真实query/observation归现有业务owner，mutation仍由业务journal/preflight逐阶段裁决，调度器只授有限本地许可 | adapter→Coordinator/Provider/业务owner调用表；journal持久化/幂等/失败恢复责任；不为了走通测试新增第二Provider或伪造业务成功；未接通操作明确不开放，不能宣称完整D1通过 |
| D1-4 测量环境与配额 | 用明确、可归属且与现有消费者分离的受控目标，固定数据/负载/并发/持续时间/重复数与停止阈值；两个MCP会话与一个Manager观察边界必须覆盖 | 后续操作卡明确目标绝对路径、Unity/Node/Package候选、是否人工启动、场景与查询、资源采样、额定/超载/断连/未settle及发送背压；26项D0策略+heartbeat/scan/transport/history实际维度逐项闭合，测试数值不直接晋升产品值 |
| D1-5 原deadline与退出证明 | 保留R1远端副作用封闭门槛；先明确进程/时钟域与安全收尾边界，分别证明服务quiescence和自己持有进程的实际退出 | 本地单调原deadline不在收包/排队/重连重计；真实跨进程遵期需平台证据和独立具体方案；超时只记失败/不确定并保留占用，不误停Unity/MCP/其他外部进程；未证退出不开放E或统一切换 |

上述D1任务顺序与准备交付已确认；不是选择某个Windows API、冻结新transport schema、
修改已冻结wire字段或授权实现/POC/实机运行。单个技术点如需修订冻结契约，集中列出
精确差异及影响再决策，不采用旧字段、身份或协议fallback。

## 本批整体确认后的下一交付

形成一份D1具体任务卡和adapter/endpoint/credential/业务owner/时钟域证据映射；
对环境/分发/数据边界/ignore门槛未知的候选先补只读资料，不跳到POC。
其中必须明确第一阶段实际闭合哪些认证/执行/退出门槛、哪些仍后置；若存在不可同时满足
的切片依赖，应先给具体冲突与集中选择，不用合成回执完成真实接入验收。

测试工程、消费者runtime和Unity是否打开尚未重新核对，本轮不依据历史授权切换Test8，
不读其运行目录或启动服务。受控目标的创建/切换/启动与原始数据保存将写入独立操作卡。
旧字段退出与E迁移不在D1准备中实际执行；退出/归档仍按既有严格规则。

本轮只新增D1准备文档，不改源码、D0证据或历史设计，不提交/推送/写看板，
不调用Unity/MCP/Provider、不派发新的开发或审核工作。
