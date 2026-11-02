# query.find 离线源码片结果

状态：`OFFLINE_SOURCE_TESTS_PASS / CLEANUP_REPAIR_PASS / STABLE_SNAPSHOT / INDEPENDENT_REVIEW_PASS`。

实现基线：`9a25bff`。用户授权仅覆盖白名单内源码与假 Provider 测试；没有执行真实业务、
Provider、Coordinator、IPC、Unity 或 MCP，没有修改普通入口、Package、消费者工程。

## 最终变化

- `codedb-session-provider-port.mjs`：每个既有 authority 任期唯一 port，显式 pending 数量/
  请求/响应/总保留字节限额；无第二查询队列或业务 history。超时、abort、发送异常和断连
  保留请求占用；可信终态或所持进程退出事件才结算。quiesced 和 processExited 是独立证据。
- `codedb-session-query-find-owner.mjs`：唯一 `createQueryFindHost` 组合入口将 Provider port、
  owner、adapter 和 WorkAdmission 接到同一 authority；没有新 authority 或每会话 Provider。
  scope/执行域/route/能力不匹配时零派发，成功只给 typed Unknown 和空 source_refs。
- business adapter：接收经授权的 scope/共享执行域，复制参数，并传原 deadline 派生 signal。
  owner 不返回前 execute 不结算；保留原四项修复，mutation 仍在 owner 调用前关闭。
- WorkAdmission：authorize exact 增加必填 sharing_key；key 不等/缺失拒绝 membership，
  不使用首个 caller principal 作为共享执行身份；终态与同句柄重放交付都重新授权，
  继承当前 wait 截止；cancel 仅放弃自己句柄且不停止共享任务或释放真实工作占用。
- `SessionAuthority.dispose()`：在固定 1500ms 本地预算内等待原有 pending/reserved/session-gate
  自然结算，再关闭 worker；不取消、替换或重启原 writer。这样 cleanup 不会与已入场的
  session-control 竞争关闭。

构造顺序的具体落实和 exact 字段详见操作卡的“实现时收敛的 exact 细节”。

## 实测证据

| 测试 | 当前实测 | 类型 |
|---|---|---|
| business adapter | 17/17 PASS | 纯内存单元/紧邻回归 |
| Provider port + query.find owner | 14/14 PASS | 假 send/event Provider，无子进程、无连接 |
| WorkAdmission | 27/27 PASS | 真实 authority/worker + 临时磁盘夹具 + 假认证/Provider；含原 22 项及 5 项新增 |
| host contract | 11/11 PASS | 离线 codec |
| host transport offline | 14/14 PASS | fake socket，无 listen/connect |

共 83 项业务/协议用例通过。修复后完整 WorkAdmission 还记录 34 个 authority cleanup 全部
PASS；malformed authorization 单项重跑记录 4 个 cleanup 全部 PASS。源码/测试 syntax 与
diff check 另行记录在 validation。
新增的集成测试证明两会话独立授权、只派发一次、一个取消不影响另一个、断连/超时继续占用、
所持进程模拟 exit 后才释放；没有把这些模拟事件当作真实 Provider 或 OS exit 证据。

独立复核首先发现的 cleanup 回归已有单独失败证据；根因是 dispose 与原有 session-control
收尾竞争，修订只增加有界等待。修复前的失败仍保留，不用成功重跑覆盖它。

首轮 port/owner 测试有 1 项夹具失败：字节总额小于配置的最大请求+响应预留量，构造器
正确拒绝。修正夹具 maxRequestBytes 后通过，没有削弱校验。首轮摘录和后续完整输出均保留。

证据目录 `.artifacts/codedb/slice-d1/query-find-offline-01/`；WorkAdmission 夹具仍由既有
harness 在新鲜 `.artifacts/codedb/slice-d0/run-*` 目录生成，最终输出路径见 validation。
源码哈希、所有输出和两个最终 D0 结果/覆盖记录的哈希由 manifest 固定。

## 必须保留的边界

- Provider `send/subscribe` 是显式可信依赖注入。terminalResponseIsSettlement=true 是
  测试/未来真实 adapter 必须兑现的前置契约，不是一个布尔值即可代替真实 Provider 资格证明。
- 本片没有 child-process 创建、监听、JSON-RPC stream decoder 或真实 tools/list。
  有效终态/exit 事件只由假 Provider 注入；真实发送/帧解析/进程持有者仍须另外接入和取证。
- G1–G4 的源码与离线行为已有证据；真实 Provider 能力、目录/reparse/权限执行范围、
  参数语义、分发/运行时支持和真实 terminal/exit 语义仍未证明，真实入口保持关闭。
- capabilities 明确提供 languages/pathGlob/regex/maxLimit；不支持项拒绝。测试中的能力表
  不是产品默认，也不能据此宣称真实 Provider 支持 C#、glob 或 regex。
- source_refs 永远 []，completeness 永远 Unknown；没有凭空发布 source/freshness 完整性。
- 独立 verifier 已发现并报告 cleanup 回归；该回归已获用户授权并修复。修复后的源码仍需
  新一轮独立只读复核；当前不宣称独立复核通过。
- 源码尚未提交或推送。原无关未跟踪目录和所有旧证据保留。

真实 Provider/Coordinator/IPC/Unity/MCP、host work wire、真实凭据签发与 Editor 资格、
跨进程原 deadline/R1、journal、真实 service quiescence/process exit、Package、消费者切换、
性能与发布均为 NOT_RUN，R1 保持 OPEN。
