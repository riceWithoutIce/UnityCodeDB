# D1 work wire 语义冻结

状态：`WORK_SUBMIT_WAIT_CANCEL_FROZEN / REAL_WIRE_CLOSED`

本工件冻结 `work.submit`、`work.wait`、`work.cancel` 的业务语义。字段登记以同目录
`HOST-CONTROL-CONTRACT.json` 为机器基准；本工件不改变当前 host validator 的首轮策略，
真实业务 transport 仍返回 `CAPABILITY_UNAVAILABLE`，直到另有具体操作卡和运行授权。

## `work.submit`

请求继续使用现有 exact 字段：

```text
operation_key, kind, route, scope, payload_json,
payload_sha256, expected_snapshot_revision, request_ms
```

`request_ms` 是入口请求预算，不能被当作跨进程绝对 deadline 或在下游重新起算。
`operation_id` 由唯一 `WorkAdmission` owner 产生；transport 不生成第二个 operation。

成功 payload：

```text
{ operation_id, membership_id, disposition }
```

`disposition` 只能是 `Accepted` 或 `Joined`。同一共享执行可以有多个 membership；
每个 host session 都得到自己的 `membership_id`。同 key 同内容返回原执行并建立有界
membership；同 key 的 payload、scope、route、revision 或 deadline 不一致返回
`OPERATION_CONFLICT`，不能静默新建执行。

拒绝只使用机器契约登记的有限错误：`OPERATION_CONFLICT`、`STALE_OPERATION`、`BUSY`、
`CAPABILITY_UNAVAILABLE`、`EDITOR_OFFLINE`。失败不创建 transport ticket，也不改变健康
authority 的其他执行。

## `work.wait`

请求只接受：

```text
{ membership_id, wait_ms }
```

`membership_id` 必须属于当前 session；另一个 session 不能通过猜测 operation_id 或
membership_id 读取结果。`wait_ms` 只控制本次等待，不延长原始 operation deadline，也不
释放仍未结算的底层执行。

业务终态的 payload 分支固定为：

```text
Completed: { operation_id, membership_id, result_json }
Failed:    { operation_id, membership_id, reason }
```

`result_json` 必须是 owner/adapter 已验证的 typed receipt；transport 不重解释文本、不
补 principal/scope、不凭空增加 source_refs 或 completeness。失败的 `reason` 必须来自
有限业务映射，未知失败停止接入，不用空结果伪装成功。

等待者本地结束使用 envelope status `Cancelled`、`DeadlineExceeded` 或 `Closed`，并保持
空 payload；这三种状态只结束当前等待，不表示底层执行已 settle。终态重放仍须经过当前
membership 授权和原始 wait 截止。

## `work.cancel`

请求只接受：

```text
{ membership_id }
```

成功 payload：

```text
{ closed: true, membership_id }
```

取消只放弃当前 membership 的等待和交付资格，不停止共享 execution、不撤销其他
membership、不释放 Provider/owner 的真实占用。连接关闭和 cancel 不能代替
`service_quiescence`、有效终态或 `process_exit`。

## 共同 wire 门槛

- `operation_id` 只标识共享执行；`membership_id` 才标识当前 session 的等待/取消句柄。
- transport 只做认证、字段校验、有限并发、背压和路由；WorkAdmission 负责 admission、
  sharing、deadline、settlement、retention 和 delivery authorization。
- 长 `work.wait` 不阻塞同连接的受限控制请求；active、waiter、pending send 和字节预算
  分开计数，全部达到上限时返回有限 `BUSY` 或关闭当前 session。
- 当前首轮 host 仍只开放 snapshot/read-only 方法；本工件通过后也不自动切换消费者、
  Package、Unity、MCP 或真实 Provider。

完成真实 wire 前必须另有新鲜 RunId，验证两 membership 共享一次执行、单 membership
cancel 隔离、冲突拒绝、wait timeout 不释放占用、断连后真实 settle 证据和跨语言 exact
HMAC/字节规则。没有这些证据，不把契约冻结等同于业务入口可用。
