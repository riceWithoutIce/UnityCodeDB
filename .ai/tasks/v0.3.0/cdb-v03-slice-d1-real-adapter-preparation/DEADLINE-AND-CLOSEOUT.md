# D1 deadline 与收尾证明边界

状态：`R1_REMAINS_OPEN / CROSS_PROCESS_DEADLINE_UNPROVEN / CLOSEOUT_SPLIT`

## 当前时钟事实

- `WorkAdmission` 用宿主进程的 `performance.now()` 保存并检查原始 deadline。
- 旧 wrapper 到 Coordinator 的查询有独立的 `COORDINATOR_QUERY_TIMEOUT_MS`，并通过
  named pipe 在另一个进程中计时。
- 两者之间没有已经验证的共同单调时钟域、单位和重启/睡眠边界。

因此 adapter 在本阶段不得把接收时刻、UTC 或剩余毫秒重新当作 owner deadline；未
证明前，跨进程 query 只可作为阻塞项，不能报新的 work 成功或开放 mutation。

## 收尾分层

1. `service_quiescence`：业务 owner 停止接收新阶段，等待已许可阶段按原 deadline
   settle，并写入 journal/close evidence。
2. `process_exit`：只有 adapter 自己创建并持有的子进程，才可由该 owner 记录实际
   exit code/handle close；Unity、MCP、其他外部进程不由此 slice 终止。
3. `transport_close`：host 连接、session、send bytes 和 ledger 归零，只证明传输
   资源收尾，不证明业务 owner 或 OS 进程已退出。

任一层缺证据，都必须保留未确定占用并停止后续副作用；不以 `Stopped`、管道断开、
PID 查询为空或 timeout 代替退出证明。

## 下一实施门槛

- 选择并锁定同进程 owner，或完成共同单调时钟域的官方/版本化证据；
- 为 query 定义跨进程 typed receipt 和失败映射；
- 为 observation 定义 producer 任期与 source revision 的真实来源；
- mutation 逐项给出 journal/preflight/stage/terminal 的实际 owner；
- 形成新 RunId 的窄验证操作卡后，才授权真实运行。
