# D1 首轮只读宿主源码交付

状态：`CODER_SOURCE_OFFLINE_PASS / ALL_WRITES_STOPPED / AWAITING_PARENT_AND_INDEPENDENT_REVIEW`。

本轮完成独立 exact contract/codec 和真正 node:net named-pipe transport 源码；只开放五个 snapshot/session 只读方法。源码无 import-time listen/connect/进程启动，无默认生产策略，不创建第二套 authority、SnapshotChannel、WorkAdmission、Provider 或 publisher。

## 实现与职责

- contract：bootstrap/endpoint/MCP与角色capability、四阶段握手 exact 字段；唯一 `{hello,challenge去proof}` 签名对象；closed method-aware 只读结果、完整冻结错误、局部结束空payload；非空严格 snapshot 与 revision/身份一致；无旧字段或 hash 前缀 fallback。
- transport：显式 listen 方法才会创建 node:net server；正常装配消费 owner 已有 SnapshotChannel 与 requireBudget 认证的同一 authority ledger。连接/request 用 clientInflight，握手用 authentications，credential/receive/send字节用 retainedBytes，原C继续负责 viewer/read/subscription/wait。
- 接收只有单个partial buffer，长度先核对再分配，原首字节截止不随滴入刷新；request_id非串行调度，active/wait独立限制，next不会阻塞同连接快读/退订或另一个session。
- 单writer+有界待写1帧，总2帧，全部字节入连接/项目/共享ledger，enqueue原send截止不重计；写错误停止发送已排队帧，实际close/settle后释放计数。连接关闭不提前释放C仍未settle的认证。
- 未接work/editor资格明确 ROLE_FORBIDDEN/CAPABILITY_UNAVAILABLE；所有读者身份都不等于真实Editor lease，不续命、不授远端副作用。

## 稳定归因与离线验证

Base/Head：`52cf9bc8bfc82fb48f972abbf8987db110035171`，未提交 working-tree snapshot。

- SOURCE-SNAPSHOT：24文件（原D0完整20+本轮新增4），集合 `b76c485fa528b81f2260895f521a70124a71a0eead29bb8cb983d556345773e2`。
- EVIDENCE-MANIFEST：8个原始输出/固定输入，集合 `00cf667e4073d570da802c518611d1d230bc8807a6b02982d06b563a2f4767fb`。
- PREPARATION-SNAPSHOT：24准备输入，集合 `ce6c9ef997a019f024e6310bc923d160478e8ef11a0ed98549a28a9af822ae58`。
- D0 20源码/1028证据逐文件及集合保持原值，见 D0-INTEGRITY.json；旧入口、消费者、冻结schema未修改。

执行命令分别为：

`F:/Program/nodejs/node.exe com.rice.ai-codedb/Tests~/test-codedb-session-host-contract.mjs`

`F:/Program/nodejs/node.exe com.rice.ai-codedb/Tests~/test-codedb-session-host-transport-offline.mjs`

最终 contract **11/11 PASS**、transport **14/14 PASS**，exit均0。原始输出见offline-contract-final.log、offline-transport-final.log。此前10组contract中间输出和最终guard前14组transport输出单独保留，没有当成新增测试数量。

离线transport证据使用fake socket + 实际SnapshotChannel/ResourceBudget类；authority port显式合成，没有真实authority worker、source发布或工程磁盘。覆盖严格非空snapshot与全部10冻结错误、next/read/unsubscribe/detach并发、session隔离、wait/conn/send N/N+1、原partial/send timeout、首写错误、replay/错session/伪role、未接能力拒绝、关闭后C认证未settle占用。

## 表示修订与未运行门槛

三个 wire 歧义已由 Planner 唯一决定，记录于 HOST-CONTROL-IMPLEMENTATION-DECISIONS.md，且同步当前准备正文/registry。原 review 与原非法 hash 前缀向量未覆写；新增 HOST-CONTROL-LEGAL-VECTORS.json，原向量只作密码学算术反例，不是wire成功证据。

**未 listen/connect 实际IPC，未启动Unity/MCP/Provider或真实业务，未创建 `.artifacts/codedb/slice-d1` 目标。** 私有stdin/stdout runtime bootstrap、真实credential文件/Windows ACL、真实authority/source/worker、实际Node/.NET客户端、Unity Mono兼容、Editor资格/lease、R1、服务收尾与进程退出、产品限额/性能、入口统一切换、Package/消费者/发布仍未运行。专用实际IPC harness和.NET客户端也不计为已交付或已验收。

本结论仅为首轮只读host源码与离线证据；完整D1真实适配、业务journal/阶段许可、跨进程原deadline和测量继续开放。未提交推送、切换Package或写看板。
