# D1 IPC 核心收口决定

状态：`REAL_IPC_CORE_ACCEPTED / F1_3_FOLLOW_UP / BUSINESS_OWNER_NEXT`

`d1-ipc-01` 至 `d1-ipc-11` 的目标和失败/成功证据全部保留。当前收口依据为
`d1-ipc-11`：Node/.NET named-pipe handshake、canonical/HMAC、F1-1、F1-2、F1-4、
F1-5 以及 host/ledger close settlement 均通过。

F1-3（三个并发 `snapshot.read` 是否触发发送溢出）在真实 named pipe 固定负载下未复现，
标记为 `FOLLOW_UP / NOT_REPRODUCED`。它不升级为产品吞吐或容量结论，也不作为本轮
失败；如需证明，另行设计慢写/背压 fixture 和全新 RunId。不得重跑或覆盖旧目标。

本次收口不代表真实 Unity、Manager、MCP、Provider、Editor lease、业务 journal、R1、
产品限额、性能、Package 或消费者切换通过。下一片转入业务 owner 对齐，仍须保持
`work.*` 真实 transport 关闭，直到业务 route、权限、typed receipt、deadline 和 closeout
证据各自形成操作卡。
