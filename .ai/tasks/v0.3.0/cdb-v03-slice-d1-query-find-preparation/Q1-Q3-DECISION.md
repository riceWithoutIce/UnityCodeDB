# query.find Q1–Q3 冻结决策

状态：`USER_CONFIRMED / DESIGN_ONLY / IMPLEMENTATION_NOT_AUTHORIZED`。

用户已确认以下三项整体采用。确认范围只覆盖设计和下一片任务边界，不启动源码实施、
Provider、Coordinator、IPC、Unity、MCP 或真实 POC。

## Q1：业务 owner 位置

query.find 执行 owner 与 WorkAdmission 位于同一 Node 宿主进程；项目级 Provider 由该
owner 统一持有。每个 session 不创建 Provider/Coordinator，也不复用旧 Coordinator 的
第二队列、旧 token、旧 state 或旧 operation history。Provider 可作为宿主持有的底层子进程，
但其创建、生命周期、有效终态和真实占用必须由新 provider port 明确记录。

这项选择收敛了职责归属，不证明 Node 与 Provider 子进程之间已经共享同一单调时钟，
也不关闭远端 R1。跨进程 deadline、迟到结果和实际退出仍须分别证明。

## Q2：timeout 与真实 settle

WorkAdmission 的原 deadline 决定 membership 可见的最终状态。Provider 工作未返回有效
终态或未产生可验证的真实 settle 前，execute promise、flight 和相关资源占用继续保留；
超期后不再向 caller 交付成功结果。Provider RPC 的 socket 断开、本地 timer、abort 或
管道关闭都只表示通信/观察状态，不能单独表示底层工作已结束。

超过 deadline 后，系统可以停止交付和拒绝新增超出容量的工作，但必须保留不确定占用，
直到有效终态或由 owner 自己持有的进程退出证据完成。不得用 timeout 触发对 Unity、MCP
或其他外部进程的强制终止。

## Q3：共享执行的权限

每个 membership 都按当前 principal、完整 request、project identity、binding 和 scope
独立授权。只有当项目范围、route、path policy、language/regex 语义和结果可见性完全
等价时，才允许多个 membership 共享同一 query flight。共享执行不继承第一个 caller 的
principal；每个 caller 的 wait/cancel/结果交付仍逐 membership 重新检查授权和连接状态。

无法证明 scope 等价、凭据仍有效、结果可见性一致或当前 owner 能力一致时，拒绝共享或
拒绝该请求，不以 query 文本相同作为充分条件。

## 后续门槛

下一片实施前必须形成并审阅：

- 唯一宿主组合入口、Provider 创建/持有者和退出门槛；
- provider port 的有效终态、迟到回包、断连和真实 settle 状态机；
- Q3 的 principal/scope 来源、共享等价函数和逐 membership 交付规则；
- `query.find` 对 `language`、`regex`、`path_glob`、limit 和 source_refs 的实际能力矩阵；
- 新鲜 task-owned RunId、固定限额、允许文件/进程/调用数和首个停止条件。

以上门槛闭合前，host work wire 和真实 query.find 入口保持关闭。
