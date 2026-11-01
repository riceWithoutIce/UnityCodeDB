# D1 真实 IPC 收尾记录

本记录对应工作树 `cdb-v03-install-quarantine-admission`，不改写历史运行目标。

## 结果矩阵

| 验收项 | 结果 | 证据 |
|---|---|---|
| Contract codec | PASS | 离线 11/11 |
| Fake-socket transport | PASS | 离线 14/14 |
| Node/.NET handshake、canonical、HMAC | PASS | `d1-ipc-03` 修复后，`d1-ipc-08`/`d1-ipc-11` |
| F1-1 single read | PASS | `d1-ipc-08` |
| F1-2 two concurrent reads | PASS | `d1-ipc-08` |
| F1-3 three-read overflow | NOT_REPRODUCED | `d1-ipc-08/evidence/run-failure.json` |
| F1-4 pending next/read/unsubscribe | PASS | `d1-ipc-11/evidence/run-result.json` |
| F1-5 two-session isolation | PASS | `d1-ipc-11/evidence/run-result.json` |
| host/ledger close settlement | PASS | `d1-ipc-11/evidence/run-result.json` |

## 关键修订

`.NET` canonical 使用 `JavaScriptEncoder.UnsafeRelaxedJsonEscaping` 与 Node `JSON.stringify` 对齐，解决嵌套 `snapshot_json` 的 `\\u0022` 与 `\\"` 差异。真实 IPC 首个 snapshot response 的 proof 随后通过。

F1-4 fixture 保持 sender 总 2 帧上限，改为先读取 `read`，再读取 `unsubscribe` 与被唤醒的 `next=Closed`，避免把三个 response 同时压入有限 sender 队列。该分阶段语义在 `d1-ipc-11` 通过。

## 边界

F1-3 的 fake-socket 溢出未在真实 named pipe 固定负载下复现；这只是未复现证据，不是产品容量或吞吐结论。真实 Unity、MCP、Provider、authority/source/worker、Editor lease、R1、业务 journal、性能、发布和 Package 切换均未运行。

所有运行目标均保留；未提交、未推送。
