# D1 首轮只读宿主：独立审核结果

状态：`SOURCE_OFFLINE_REVIEW_PASS / NO_BLOCKING_FINDINGS / ONE_FOLLOW_UP_REPORTED`。
审核者：独立只读 agent `/root/d1_host_verifier`。Coder 停写、父会话清单验真后准入；审核期间未写文件或联系 Coder。本记录由父会话汇总其终态报告。

范围仅本轮新增 host contract/transport 和两份离线测试、相关表示决定；未扩审 A/B/C/D0。身份、完整 binding/session、双 context HMAC、非空 strict snapshot、完整冻结错误、只读方法限制、同一 C channel/ledger、关闭后未 settle 认证占用均符合本轮范围。

## 独立验证

- 无落盘离线 contract 11/11 PASS，transport 14/14 PASS。
- 纯内存额外探针：pending next 与同连接快读/退订并发成功，连接可用且 wait 归零。
- 仅 fake socket + 实际 SnapshotChannel/ResourceBudget + 合成 authority port；不构成真实管道、真实 authority worker/source 或 Node/.NET/Unity 验收。

## FOLLOW-UP F1：联合验证准入与输出容量

位置：`Tools~/codedb-session-host-transport.mjs` 第 197、251 行。

无背压 fake socket 的瞬时两个 snapshot.read 均成功；瞬时三个或四个读取只写出首条响应，随后发送上限触发该连接关闭。active cap 为 4，发送总帧 cap 为 2。此行为符合本轮明确的发送超限关闭连接策略，尚无产品吞吐承诺，故不是本轮 P1/BLOCKER。

建议实际 IPC 操作卡明确允许的并发组合，联合验证请求准入、输出队列及快读/关闭负载；不据此自动扩大队列。该项已一次性报告用户，尚未获得当前修复、延期或风险接受的用户处置；本轮不修改源码或操作卡。

## 稳定性

审核前后逐文件及集合均匹配：24 源码 `b76c485fa528b81f2260895f521a70124a71a0eead29bb8cb983d556345773e2`；8 证据/固定输入 `00cf667e4073d570da802c518611d1d230bc8807a6b02982d06b563a2f4767fb`；24 准备工件 `ce6c9ef997a019f024e6310bc923d160478e8ef11a0ed98549a28a9af822ae58`。D0 原 20 源码与 1028 证据不变。HEAD 保持 `52cf9bc8bfc82fb48f972abbf8987db110035171`，tracked diff 为空。

本轮审核结束。真实 listen/connect、运行目标、私有 bootstrap/credential ACL、Node/.NET、Unity、publisher/source、Editor lease、R1、产品测量、消费者及发布仍未验收；未提交、推送或切换 Package。
