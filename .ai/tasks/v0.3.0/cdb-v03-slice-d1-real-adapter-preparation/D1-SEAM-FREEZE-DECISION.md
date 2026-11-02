# D1 三项 seam 冻结决定

状态：`THREE_SEAMS_FROZEN / OFFLINE_ADAPTER_SESSION_NEXT / REAL_BUSINESS_WIRE_CLOSED`

本批把 D1 真实宿主准备中的三个阻塞 seam 固定为下一片离线实现的边界。冻结只约束
职责、输入输出和证据要求；没有修改 host transport、旧入口、Package、Unity 工程或
真实 Provider，也没有关闭 R1。

## 1. deadline seam

`WorkAdmission` 是原始业务 deadline 的唯一 owner。它在自己的 Node 进程单调时钟域
保存绝对 deadline，并把同一个值传给 business adapter/owner。adapter 可以从该值派生
`AbortSignal`，但不能把接收时刻、UTC、剩余毫秒或另一进程的本地计时重新当作新的
deadline。

现有 host `work.submit.request_ms` 只表示入口处的有限请求预算。它不是跨进程 owner
deadline，不得被转发后重新计时，也不得用来证明远端执行已在期限内结束。跨进程业务在
共同单调时钟域、单位、睡眠/重启和漂移边界有版本化证据前保持关闭；同进程离线 seam
可以使用 `WorkAdmission` 提供的绝对 deadline。

本地 timeout、AbortSignal、管道关闭和通信丢失都只表示“等待者停止等待”或
`CommunicationLostUnsettled`，不释放真实工作占用。只有 owner 的有效终态，或由该 owner
自己创建并持有的子进程实际退出证明，才允许结算。超时后的迟到结果不可交付。

## 2. host business wire seam

本片不开放 `work.submit`、`work.wait`、`work.cancel` 的真实 transport 路由。现有 host
envelope、签名、sequence、session、binding 和 `HOST_METHODS` 字段保持不变；不得添加旧
字段别名、隐式 principal、第二个 operation history 或 transport 自己生成的
`operation_id`/`membership_id`。

下一片离线 adapter/session 只在已认证 host session 与同一 `WorkAdmission` 之间建立
内存 seam：

```text
host credential/session
  -> one WorkAdmission session
  -> bounded membership_id
  -> business adapter
```

`operation_id`、challenge、scope、原始 deadline 和共享执行域都由 WorkAdmission 产生或
核准；transport/adapter 不能从 wire caller 自证这些字段。membership 取消只解除当前
等待者，不能取消其他 membership，也不能提前释放未结算的真实执行。

真实 host wire 重新开放前，必须另有一份 method-specific exact contract，明确 submit
成功回执、wait 终态、cancel 结果、错误码和 response bytes 上限，并配套新鲜 RunId。
本冻结不把当前 envelope validator 中的 `CAPABILITY_UNAVAILABLE` 改成业务成功。

## 3. typed receipt 与 closeout seam

业务 owner 给 adapter 的查询回执固定为：

```text
{ project_identity, binding, operation_id, challenge, route,
  outcome, text, completeness, source_refs }
```

`outcome` 只能是 `Completed` 或 `Failed`；身份、binding、operation、challenge、route
必须与当前调用完全一致。`completeness` 只能是 `Complete`、`Incomplete` 或 `Unknown`；
旧文本或缺少 freshness/source 证明时只能使用 `Unknown`，`source_refs` 只能放经过 owner
验证且受限数量/字节的引用，不能由 adapter 猜测。

adapter 再把它转换为 WorkAdmission 的既有 exact receipt：

```text
{ project_identity, binding, operation_id, challenge,
  outcome, result_json, journal_ref }
```

不为 wire 偷塞 `principal`、`scope` 或新的通用 data 字段。mutation 继续拒绝，直到真实
owner 能同时提供 journal、preflight/stage、terminal 和副作用结算证明。

收尾证据永久分成三层：

1. `service_quiescence`：业务 owner 停止接纳新阶段并使已入场工作按原 deadline settle；
2. `transport_close`：连接、session、发送缓冲和 ledger 收零；
3. `process_exit`：仅 owner 自己创建并持有的子进程记录真实 exit code/handle close。

任一层缺失都保留未确定占用并关闭后续副作用。`Stopped`、管道断开、PID 查询为空或
timeout 都不能替代 `process_exit`；外部 Unity、MCP 或用户进程不得由本片终止。

## 下一片允许范围

在这些冻结约束下，离线实现只允许补充 host-to-WorkAdmission 内存 session seam、有限
membership 生命周期和对应纯内存测试；真实 transport、Provider、Coordinator、Unity、
MCP、Package、消费者和 mutation 仍关闭。离线实现完成后必须生成稳定 source snapshot，
再由独立只读复核检查本冻结的 seam 与紧邻回归。

当前工作树中的 `createBusinessSessionBridge` 已落在
`codedb-session-business-adapter.mjs`，并由 business adapter 17/17 测试覆盖；其中
membership 的 attach、submit、wait、cancel、close 和容量边界均沿用唯一
`WorkAdmission`。因此下一步不再重复创建第二个 session owner，重点转为把这份离线
seam 的 exact 结果记录和稳定快照与本冻结决定对齐。
