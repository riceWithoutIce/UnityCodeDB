# D1 首轮只读宿主源码任务卡

授权：用户授权源码实现与离线验证。本卡不授权实际 IPC listen/connect、Unity/MCP/Provider、真实业务或新运行目标。

范围：独立 host-control exact validator/codec、有限 node:net named-pipe transport 源码，消费调用 owner 已有真实 SnapshotChannel 和同一 requireBudget 认证的 authority ledger。首轮只开放 snapshot.read/subscribe/next/unsubscribe/session.detach。其他业务与 Editor 资格明确不可用，不产生副作用。

边界：不修改 D0、四份冻结 schema、旧 Manager/Bridge/Coordinator/wrapper、Test7/Test8；不创建 .artifacts/codedb/slice-d1 运行目标，不提交推送或写看板。原 runtime ACL/私有 bootstrap 操作、Node/.NET IPC、Unity/R1/产品配额均独立未运行门槛。

源码：Tools~/codedb-session-host-contract.mjs、Tools~/codedb-session-host-transport.mjs；专用离线 contract 与 fake-socket 测试。没有 CLI 自动listen入口，无 import-time IO/启动。

此前发现的三个确切 wire 歧义已由父会话 Planner 在原授权内决定：唯一握手组合对象、角色 capability kind、完整冻结错误与 outer status。详见 HOST-CONTROL-IMPLEMENTATION-DECISIONS.md。未把历史不合法向量当 wire 正向证据，另有合法向量。

离线验收：contract 全11组、fake socket/真实C类与共享ledger全14组。后者 authority port 显式合成，没有真实 authority worker 或工程磁盘；不能冒充首轮真实 IPC 的合成 source/worker 发布 + Node/.NET 读取门槛。

交付后停止写入，父会话验真 SOURCE-SNAPSHOT/EVIDENCE-MANIFEST 和 D0 原20源码/1028证据，再按冻结范围进入独立只读审核。审核一次返回用户，不自动扩审或进入 runtime。
