# D1 当前准备结果

状态：`C1_C4_FROZEN / EXACT_DETAILS_REVISED_REVIEWABLE / IMPLEMENTATION_NOT_STARTED`。

用户已授权把上一轮 exact draft review 的 3 条 P1、2 条 P2 集中修订。本批已完成文档层修订并做紧邻只读复核；该段为设计修订时点；后续首轮只读源码已获授权，详见下方当前进展。实际 IPC、Unity、真实业务和产品配额仍未运行。

## 本批修订

- `work.submit` 直接进入唯一 `WorkAdmission` owner；transport 不再定义或保存 `work.reserve`、`admission_id`、第二套 ticket、key/history 或 deadline。返回 `operation_id + membership_id + disposition`，`work.wait`/`work.cancel` 只接受当前 session-owned `membership_id`。
- 每连接明确 active request、snapshot/work wait、pending frame 及 pending send 字节上限；active cap 包含 pending wait，控制/快读可在长 wait 存在时继续处理，关闭/退订/detach 会唤醒本 session 自有 wait 并释放槽位。
- qualification challenge 每 session 最多一个 pending，保留最近两个结果和 4096 字节预算；过期或超出保留窗口统一返回 `REPLAY_REJECTED`，重放不续期。
- `HOST-CONTROL-CONTRACT.json` 增加 `wire_value_types`、连接字节预算、结果布尔/ID/revision/wait/result 类型和正向 snapshot 约束；固定 HMAC transcript 向量已可复算。
- 首轮 snapshot 正向验收要求合成 source/worker 先发布非空 strict snapshot，Node 与 .NET 各成功读取一次 `status=Ok`、非空 `snapshot_json` 和非空 `snapshot_revision`，再单独验证无 snapshot 的严格错误。

## 紧邻只读复核结果

| 原 finding | 复核结论 |
|---|---|
| P1-01 共享 `operation_id` 无法隔离等待者 | 已关闭：membership 在 submit、wait、cancel、完成/失败结果中贯通，且必须属于当前 session。 |
| P1-02 长 wait 阻塞同连接控制请求 | 已关闭：并发槽位、pending wait、发送帧/字节上限和唤醒/释放语义已写入 exact draft、机器契约和操作卡。 |
| P1-03 qualification 历史无界 | 已关闭：pending=1、recent=2、bytes=4096，旧记录 bounded reject 且不续期。 |
| P2-01 `work.reserve` 第二套准入生命周期 | 已关闭：机器契约和方法表没有 reserve API，唯一 owner 是 WorkAdmission。 |
| P2-02 exact 类型/HMAC/非空 snapshot 不完整 | 已关闭：补齐字段类型表、canonical/HMAC transcript、固定向量以及非空 snapshot 正向/负向验收。 |

## 当前边界

- 以上是设计契约和静态证据的修订关闭，不是实现或运行 PASS。
- R1 仍为 `OPEN`；真实 Editor 资格、真实 Coordinator/Provider、journal/阶段许可、跨进程原 deadline、服务收尾与进程退出尚未证明。
- 未启动 Unity/MCP/Provider，未创建 `.artifacts/codedb/slice-d1` 目标，未运行 IPC harness，未修改 D0 源码、冻结 schema、Manager/Bridge/Coordinator/wrapper、Test7/Test8。
- 未提交、未推送、未切换 Package、未写看板；D0 的 20 源码/1028 证据集合 hash 保持原值。

后续如要进入实现或 IPC 运行，需要新的具体源码/操作授权；本批在此停止，不自动扩展为全面审计或下一片。


## 后续源码授权进展

用户已授权首轮只读宿主源码与离线验证，三个 wire 表示细节由 Planner 唯一明确。
当前 net transport 源码消费已有真实 C channel 与同一 authority ledger；只开放五个 snapshot/session 只读方法。
contract 及 fake socket 离线结果、稳定清单和未运行门槛见 ../cdb-v03-slice-d1-implementation/RESULT.md。
这不是实际 Windows named-pipe、Node/.NET、真实 publisher/source、Unity 或完整 D1 验收。原 review 和非法绑定历史向量均保留。
