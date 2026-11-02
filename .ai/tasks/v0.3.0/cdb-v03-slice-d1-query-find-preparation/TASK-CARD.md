# D1 query.find 最小真实执行链候选任务卡

> 此卡保留准备阶段范围。用户随后授权离线源码实施；当前结果和稳定快照见
> `OFFLINE-IMPLEMENTATION-RESULT.md`、`OFFLINE-IMPLEMENTATION-SNAPSHOT.json`。

状态：`PREPARATION_ONLY / Q1_Q3_FROZEN / IMPLEMENTATION_NOT_STARTED`。

基线：`4668424e04d16f9a12fef15d81ea5ca64c21000c`。adapter 原四项已通过独立窄复审并提交。
本卡落实用户批准的下一片范围：首先只接 `query.find`，先明确执行进程和时钟关系。
本轮只准备工件；没有开始下一片源码、真实运行、Package 或消费者切换。

## 已冻结范围

- WorkAdmission 是唯一工作准入、共享、排队、取消、deadline、终态和真实占用账本。
- adapter 负责 exact 输入/结果转换及绑定核对；query owner 负责实际查询和当前项目范围。
- 一个项目共享有限后台资源；不能每个 session 各建 Provider/Coordinator。
- 首条真实业务只选 query.find；其余 query、observation、mutation 均不在本片开放。
- 不使用旧 token/state/PID/GUID 或字段别名兜底，不改变四份已冻结源/快照 schema。
- 离线源码、真实宿主、Unity/MCP、Package/消费者/性能/发布证据分开记账。

## 本次集中选择 Q1–Q3

| 项 | 推荐 | 约束和边界 |
|---|---|---|
| Q1 业务 owner 位置 | 新链的 query 执行 owner 与 WorkAdmission 位于同一 Node 宿主进程，Provider 是该项目 owner 统一持有的底层依赖 | 不要求 Provider 可执行文件同进程；不沿用远端旧 Coordinator 队列；不创建每会话 Provider，不以此宣称远端 R1 已关闭 |
| Q2 timeout 与真实 settle | WorkAdmission 沿用原 deadline 决定客户端终态；底层 Provider 尚未结算时，execute promise 与真实资源占用继续保留，超期结果不再交付 | socket 关闭、RPC 本地超时、abort 请求都不等于工作结束；缺有效应答或自己持有进程的真实 exit 证据时，停止接纳超出实际容量的新工作 |
| Q3 共享执行的权限 | WorkAdmission 对每个 membership 的当前 principal 和完整请求独立授权；query owner 按经授权且可共享的项目/scope执行；交付继续逐 membership 授权 | 不把首个 caller principal 作为共享 flight 的通用权限，不因 query 文本相同就合并不同数据范围。不能证明 scope 等价时拒绝该接入 |

用户已确认整体采用 Q1–Q3，冻结记录见 `Q1-Q3-DECISION.md`。这里没有把“同进程 owner”当作 Provider 跨进程执行时钟/退出/结算的证明；
原 R1 保持 OPEN。此前准备文档要求跨进程 query 在证明不足时关闭，该门槛继续生效；
本卡提出 parent-owner 的只读执行与占用证明路径，必须先明确其证据边界，不能自行放宽。

## 调用链与 exact 边界

目标链：当前认证 session → 同一个 WorkAdmission → business execute adapter →
同宿主 query.find owner → 单一项目 Provider port → 原 owner 回执 → WorkAdmission → 当前 membership。

host work wire 只有在认证、Editor 当前资格、原 deadline 和业务结算门槛闭合后才能开放。
不会为这条链新建 authority、SnapshotChannel、第二个 WorkAdmission 或请求历史。

1. payload 保留 exact `{query,path_glob,limit,language,regex}`。必须逐字段确认实际 owner
   支持的语义；不支持时明确拒绝。不能删 language/regex，或把 Provider-only 结果冒充
   wrapper 的 Provider+shader adapter 联合查询。首轮支持子集须在实施前写明。
2. 当前 callback 的实际字段为
   `{project_identity,binding,operation_id,challenge,route,payload,deadline}`。
   下一片需要显式带入已授权 `scope`；若落实 Q3 还需其它凭据，先定义可信来源和生命周期，
   不向共享执行偷塞首个调用者身份，不让 wire caller 自证权限。
3. 成功回执沿用当前 exact
   `{project_identity,binding,operation_id,challenge,route,outcome,text,completeness,source_refs}`。
   owner 回同一个 challenge；旧文本只能给 `Unknown`，没有验真的 source 资料时为 `[]`。
4. 业务失败不伪装成成功文本。owner 的 `outcome:Failed` 仍按 typed receipt 返回；
   WorkAdmission 当前映射为 OWNER_FAILED。其它失败若不能落入既有 host 有限错误集合，
   应停止开放并先审阅明确映射，不静默扩 schema。
5. 原 deadline 在排队、写出、回包、重连各阶段不得重新授时。下游 RPC pending 表只做
   有限关联和真实占用跟踪，不再建立另一套 query queue/share/history。

## 允许修改的候选文件

以下为落实 Q1–Q3 后的源码白名单候选，不是本轮修改授权：

| 文件 | 单一职责 |
|---|---|
| `com.rice.ai-codedb/Tools~/codedb-session-query-find-owner.mjs`（新） | 将已认证项目、scope、原 deadline 与 query.find 实际执行绑定；返回 typed receipt |
| `com.rice.ai-codedb/Tools~/codedb-session-provider-port.mjs`（新） | 一个已持有 Provider 的有限 RPC 关联、字节预算、late response 与真实 settle 观测；不建 query 队列或第二份业务 history |
| `com.rice.ai-codedb/Tools~/codedb-session-business-adapter.mjs` | 按冻结结果传递 scope，保持本批四项修复 |
| 对应 `Tests~/test-codedb-session-query-find-owner.mjs`、`test-codedb-session-provider-port.mjs`（新），以及 business adapter 测试 | exact/授权/原 deadline/真实占用的纯内存和假 IO 验证 |
| 本任务目录 | 实施卡、source snapshot、结果与操作卡 |

旧 poc.52 wrapper/Coordinator/ProviderRpc 只作源码参照，本片不接它们的旧身份或队列。
不修改旧 Manager/Editor/MCP 正常入口、既有 Payload generation、payload manifest 或真实测试工程。
host transport 若需要改动，应在同一任务内先补 exact work wire 子卡与明确文件名单，不能顺手开放。
业务 owner 组合入口和实际 Provider 句柄签发方也必须先确定，不能用新模块名字代替真实落点。

## 实施前尚需闭合的证据

| 门槛 | 需要的具体工件 | 当前状态 |
|---|---|---|
| 进程/依赖归属 | 选定 Q1；明确唯一宿主组合入口、Provider 创建/持有者及旧链统一退出门槛 | 待集中确认和 exact 落点 |
| 只读 deadline/settle | 定义 Provider 有效终态应答和真实执行结束的关系；明确迟到/断连/不回应的占用；原 R1 仍不关闭 | 未证明 |
| 权限与 scope | 选定 Q3；按当前 credential/principal 对完整 request 授权、规范 scope、共享等价和结果交付规则 | 待 exact |
| Provider 真实能力 | 版本/分发/隔离根、query.find 参数语义、结果上限、RPC 终态保证、实际可用依赖 | 源码只显示旧调用；运行未验证 |
| 产品外操作边界 | 新鲜 RunId、唯一目标、显式 fixture 限额、停止条件、允许进程/文件/调用数 | 未创建运行目标 |

因此本卡可用于集中选择和安排工作，尚不宣称“已具备真实运行的可执行标准”。

## 验证与停止条件

源码片优先离线验证：正确 typed 回执；错 project/binding/op/challenge/scope；不支持参数
零调用；N/N+1 字节/并发限制；多 session 共享一个执行且分别授权；原 deadline 前/后结果；
timeout 后 pending/flight 占用仍在，真实 settle 后才释放；一个 session 关闭不取消其他 membership。
运行命令在文件实际落地后固定；本轮没有创建不存在的测试来宣称可运行。

独立稳定快照复核通过后，真实 Provider/宿主验证需另有精确操作卡。Unity 仍由人启动，
MCP、Package、消费者均不随源码测试自动授权。实际数据与日志只放新鲜 task-owned
`.artifacts/codedb/slice-d1/<new-run-id>/`；凭据不进入 Git 或报告正文。

任一门槛缺失、出现身份/权限/语义不等价、回包超期仍成功、timeout 后提前释放占用、
第二队列/第二重资源实例、误停外部进程风险时，停止当前接入，不添加 fallback 或擅自重跑。
