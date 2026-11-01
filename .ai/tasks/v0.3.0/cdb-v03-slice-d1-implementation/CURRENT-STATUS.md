# D1 当前状态

状态：`SOURCE_OFFLINE_PASS / REAL_IPC_CORE_PASS / F1_3_NOT_REPRODUCED / UNITY_NOT_RUN`。

## 已通过

- contract 离线验证：11/11 PASS。
- fake-socket transport 离线验证：14/14 PASS。
- Node/.NET canonical 与 response HMAC：已修复并在真实 named pipe 中通过。
- F1-1 单个 `snapshot.read`：PASS。
- F1-2 两个并发 `snapshot.read`：PASS，响应 proof 与 request_id 关联正确。
- F1-4 分阶段 `pending next → read → unsubscribe → next=Closed`：`d1-ipc-11` PASS。
- F1-5 两个 session 隔离：`d1-ipc-11` PASS。
- `d1-ipc-11` 收尾：host connections、control sessions、pending send bytes、共享 ledger usage 均归零。

## 未闭环项

- F1-3 三个并发 `snapshot.read` 的发送溢出：在真实 named pipe 下收到 3 个 response，未触发超限关闭，标记为 `NOT_REPRODUCED`。fake socket 的背压行为不能直接外推为真实传输行为。
- F1-3 不晋升为产品容量或吞吐结论；如需证明，必须另设计慢写/背压 fixture。

## 证据范围

- `d1-ipc-01` 至 `d1-ipc-11` 的目标和失败/成功证据全部保留。
- `d1-ipc-08` 记录三层 close 事件；`d1-ipc-11` 记录 F1-4/F1-5 PASS 和完整收尾归零。
- authority、source、worker 为 synthetic；Unity、Manager、MCP、Provider、真实 Editor lease、R1、业务 journal、产品容量、性能和发布仍为 `NOT_RUN`。
- 诊断 observer 只记录脱敏 close 生命周期，不改变 wire、认证、sender policy 或关闭行为。

原始 `RESULT.md`、`REVIEW-HANDOFF.md` 和历史 manifests 保留为当时阶段的稳定记录；本文件反映后续真实 IPC 运行后的当前状态。当前未提交、未推送、未切换 Package。
