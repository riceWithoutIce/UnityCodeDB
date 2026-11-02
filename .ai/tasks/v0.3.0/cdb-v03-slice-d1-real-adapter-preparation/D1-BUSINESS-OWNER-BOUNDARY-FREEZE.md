# D1 业务 owner 边界冻结

状态：`QUERY_FIND_FIRST / MEMBERSHIP_AUTH_FROZEN / CROSS_PROCESS_DEADLINE_BLOCKED`

## 1. 首个真实 route

第一条业务 route 只开放 `query.find`。`query.search`、`query.text_search`、`query.read`
和 `query.context` 保留为后续独立 route；不能用一个宽泛 query owner 或空结果 fallback
覆盖它们。`observation.integration`、`mutation.install`、`mutation.repair`、
`mutation.upgrade`、`mutation.uninstall` 本片继续关闭。

## 2. owner 位置与旧入口关系

业务 owner 必须作为同一项目 authority 任期内的显式依赖注入，由唯一 WorkAdmission
负责 admission、sharing、cancel、deadline、settlement 和 delivery。旧 wrapper/
Coordinator 的 `codedb_find` 等入口只是候选事实来源；旧文本、旧 token、旧 PID/GUID
和旧状态不能直接变成新链的成功凭据。

旧 owner 如果不能返回完整 project/binding/operation/challenge/route 绑定的 typed
receipt，adapter 只能保守映射为 `Unknown`，或者返回有限失败；不能把文本输出标为
`Complete`，不能凭空补 `source_refs` 或 freshness。

## 3. membership 与 scope

每个 host/MCP membership 都按当前完整 request、principal、scope 和 binding 独立授权。
只有 project/scope 可证明等价且 `sharing_key` 完全一致时，才允许共享同一 query flight；
否则拒绝该 membership 或在容量允许时独立执行，不改键、不复用首个 caller principal。

`operation_id` 只标识共享执行；`membership_id` 标识当前 session 的 wait/cancel/结果
交付资格。一个 membership 的 cancel、timeout、detach 不停止其他 membership，也不提前
释放未结算 owner/Provider 占用。

## 4. deadline 与真实 owner 门槛

WorkAdmission 的原始单调 deadline 是唯一业务截止；adapter 不按接收时刻、UTC、剩余
毫秒或另一进程的本地时钟重新授时。跨进程 Coordinator/Provider 与 WorkAdmission 的
共同单调时钟域、单位、重启/睡眠边界尚未证明，因此真实 query.find owner 仍保持关闭。

同进程离线 owner 可以使用 WorkAdmission 传入的绝对 deadline 和派生 signal；这只证明
seam 行为，不证明远端 Provider、真实服务收尾或 OS 进程退出。

## 5. closeout 与后续准入

业务 owner 必须分别记录 `service_quiescence`、`transport_close` 和自身持有子进程的
`process_exit`。管道断开、`Stopped`、PID 查询为空或 timeout 不能替代真实退出证明。
缺少任一层时保留未确定占用并停止后续副作用。

本冻结完成后，允许继续做 query.find 的离线 owner/adapter/session 回归和稳定快照；
真实 Provider、真实 host `work.*` wire、Unity、MCP、mutation、journal、R1、产品限额
和消费者切换仍需各自的具体操作卡与授权。
