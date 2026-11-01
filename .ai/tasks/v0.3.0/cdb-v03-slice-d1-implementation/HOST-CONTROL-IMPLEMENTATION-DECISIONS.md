# D1 宿主控制实现表示决定

状态：`PLANNER_DETAIL_DECISIONS / FIRST_READONLY_SOURCE_ONLY`。

父会话 Planner 在既有源码授权内明确以下表示细节；四份冻结 wire schema、信任模型、R1 和实际运行门槛均不变。

1. server/client HMAC 的 unsigned_object 唯一为 `{hello:<完整已校验hello>,challenge:<challenge去proof>}`。分别使用 server/client context；challenge.proof 和 authenticate.proof 不进入嵌套签名对象。authenticated/request/response 各自按自身去 proof 签名。
2. Editor/Viewer capability 的 kind 统一 `codedb_role_capability`；bootstrap_result 的 editor_capability.role 恒 Editor，viewer_capability.role 恒 Viewer，id/secret 彼此独立。MCP 仍为 `codedb_mcp_capability` + MCP。
3. read/next 成功：outer `Ok`，payload exact `{snapshot_json,snapshot_revision}`；正文必须通过冻结 `snapshot-wire` 的 `codedb_snapshot` 正向分支，非空 revision 与正文一致。C 错误直接返回完整冻结 `codedb_error`，十个冻结错误全部保留，outer 为 Busy iff code BUSY，否则 Rejected。局部等待结束状态 Cancelled/DeadlineExceeded/Closed 的 payload exact `{}`。已认证可关联宿主错误为有限 `{code,retry_after_ms}`；不可安全关联/认证的失败只关闭连接。
4. 非串行 read/next/unsubscribe 会产生同时就绪响应：发送器严格单 writer，在写一帧；待写队列最多 maxPendingSendFramesPerConnection=1，总在写+待写最多 maxPendingFramesPerConnection=2。两帧全部字节计入连接、项目与同一 D0 retainedBytes；send 原截止从 enqueue 起，在出队/重连不重计。超过队列/字节上限仅关闭该连接，无无界等待队列。
5. 接收端单 partial frame，原 receive 截止从首个字节起，后续字节不续期；完整解析后按 request_id 非串行调度，active/wait 上限仍独立。请求计数和接收/发送副本字节占用持续至真正 settle；C 的 auth 在断连后自行保留至其 owner adapter settle。

共享账本与装配：SessionHostTransport 只消费调用 owner 已有的真实 SnapshotChannel 和 requireBudget 认证的同一 authority ledger；不创建第二个 channel、WorkAdmission、Provider 或 publisher。连接/active请求用同一 ledger 的 clientInflight，握手用 authentications，credential/接收副本/发送帧用 retainedBytes；C 的 viewer/read/subscription/wait 使用原 C 账本。transport 自己的有限连接、发送和帧子上限不能替代或重置项目账本。

已有密码学向量不覆写；新增 HOST-CONTROL-LEGAL-VECTORS.json 用裸 64hex binding hash，且有合法请求/双 context 握手 transcript。历史向量仅算术可复算，非法 binding 在源码中拒绝。

首轮只接 snapshot.read/subscribe/next/unsubscribe/session.detach。Viewer 无业务/Editor权限，MCP 无 Editor 权限；其他未接业务或资格方法明确 ROLE_FORBIDDEN/CAPABILITY_UNAVAILABLE，不续 lease、不发副作用、不返回假成功。

本轮不签发真实凭据、不写 endpoint/credential 文件、不运行 bootstrap 子进程。运行时私有 stdin/stdout 引导、Windows 当前用户 ACL、实际 Node/.NET pipe、真实 publisher/source、真实 Unity、R1、产品测量和发布门槛仍未运行。
