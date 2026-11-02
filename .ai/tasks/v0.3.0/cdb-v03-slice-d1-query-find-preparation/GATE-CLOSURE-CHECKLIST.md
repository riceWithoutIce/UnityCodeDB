# query.find 实施前四项门槛

状态：`USER_CONFIRMED / G1_G4_FROZEN / IMPLEMENTATION_NOT_AUTHORIZED`。

以下四项是 Q1–Q3 之后、开始源码实施前的最小闭合批次。用户已整体确认；本批只冻结设计和证据
要求；不授权实现、Provider、IPC、Unity 或 MCP 运行。

## G1 宿主组合入口

需要冻结：谁创建 query owner、谁持有项目 Provider port、谁向 WorkAdmission 注入
`execute`，以及宿主收尾时如何分别记录 service quiescence、Provider settle 和自己
持有子进程的 process exit。禁止 Manager、MCP wrapper、旧 Coordinator 各自创建一份 owner。

完成证据：一张调用图、一份允许修改文件白名单、一个唯一组合入口的构造测试；没有第二
WorkAdmission、第二 query queue 或每会话 Provider。

## G2 Provider 结算状态机

需要冻结至少四个状态：`NotDispatched`、`InFlight`、`TerminalResponse`、
`CommunicationLostUnsettled`；若 owner 真实持有子进程，还要有独立的 `ProcessExited`。
本地 RPC timer、socket close、abort 只能改变观察状态，不能直接变成 `TerminalResponse`
或释放实际占用。

完成证据：状态转移表、late response 规则、占用释放条件、原 deadline 前后行为；明确
provider port 是否能观测真实 settle。不能观测时必须保持占用并拒绝超出容量的新工作。

## G3 membership 授权来源

需要冻结 principal、credential、project identity、binding、scope 和 route 的来源与
有效期；WorkAdmission 在 submit、共享 join、wait、cancel 和结果交付时分别核对。
共享 flight 只能使用经过等价证明的 project/scope/query policy；相同 query 文本不构成
等价。关闭或资格变化后，当前 membership 不得继续收到成功结果。

完成证据：授权输入 exact schema、共享等价函数、每 membership 的拒绝矩阵和跨 session
隔离测试。wire caller 不得自带一份可自证的 principal。

## G4 query.find 能力矩阵

需要逐项核对 `query`、`path_glob`、`limit`、`language`、`regex` 的真实 owner 语义，
以及结果 text、completeness、source_refs 的生成方式。旧 wrapper 的 path/path_glob、
query/pattern/symbol/name 别名不进入新链；Provider-only 输出不能冒充 wrapper 的联合
查询结果。首轮不支持的字段必须明确拒绝。

完成证据：支持/拒绝矩阵、每项限额和字节预算、source freshness 规则、N/N+1 离线测试；
没有真实 owner 证据时，`completeness` 只能是 `Unknown`。

## 统一停止条件

任一门槛无法给出唯一 owner、真实结算证据、当前授权来源或字段语义，就停止本片准备，
不添加 fallback、不复用旧 token/state、不启动真实 Provider，不进入源码实现。
