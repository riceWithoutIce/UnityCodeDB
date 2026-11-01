# D1 真实宿主与业务适配链准备结果

状态：`PREPARATION_REVIEWABLE / QUERY_OWNER_MAP_READY / CROSS_PROCESS_DEADLINE_BLOCKED`

本批基于已提交的 `dc48b60` 做只读接入盘点，未修改产品源码、旧入口、Package 或
运行时目标，未启动 Unity、MCP、Provider 或 Coordinator。

## 已确认

- `SessionAuthority`、`SnapshotChannel`、`WorkAdmission` 和 host transport 的职责
  可以保持单一 owner；当前 D1 transport 没有第二套 channel、history 或 ledger。
- 旧 wrapper/Coordinator 的 `codedb_find/search/text_search` 入口真实存在，
  `codedb_read/context` 也有明确 wrapper 入口；它们只能作为后续 adapter 的候选
  owner，不能把文本输出直接提升为新 typed Complete 结果。
- `observation.integration` 的旧 PowerShell 事实和 mutation 入口没有满足新协议所需
  的 producer 任期、原始 deadline、journal/stage/terminal 回执，当前应保持关闭。
- `work.submit/wait/cancel` 虽已出现在 host wire schema，transport 仍有意只开放
  snapshot 方法；进入业务接入前必须定义同一 `WorkAdmission` session 与有界
  `membership_id` 的 seam。

## 阻塞项

1. 跨进程 Coordinator/Provider timeout 与 `WorkAdmission.performance.now()` 尚未形成
   共同单调时钟证明；因此不能宣称原 deadline 已贯通，也不能开放 mutation/stop。
2. 旧查询输出缺少新协议要求的 exact completeness/source_refs typed receipt；adapter
   必须保守映射为 `Unknown`，或由真实 owner 提供完整证明。
3. 服务 quiescence、transport close、子进程实际退出仍是三种不同证据，不能合并为
   一个 Ready/Stopped 状态。

## 下一实施门槛

下一源码片应只实现独立 business adapter 与 host-to-WorkAdmission session seam，
配套离线 harness 验证 route/identity/receipt/资源边界；具体跨进程 deadline 方案、
真实 Unity/MCP/Provider 运行和 mutation owner 需要另行形成操作卡并取得授权。

当前结论不等于真实业务、Unity、MCP、Provider、R1、journal、退出、性能或发布通过。
