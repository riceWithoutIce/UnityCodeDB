# query.find 首片源码实施操作卡

状态：`OFFLINE_SOURCE_IMPLEMENTATION_AUTHORIZED / SOURCE_IMPLEMENTED_PENDING_REVIEW / REAL_PROVIDER_NOT_RUN`。

本卡把已冻结的 Q1–Q3、G1–G4 转成首片源码实施的可审阅边界。用户随后明确授权白名单内
离线源码和假 Provider 测试；实现结果见 `OFFLINE-IMPLEMENTATION-RESULT.md`。
RunId 为 `query-find-offline-01`，原基线和首轮失败证据保留。

## 目标链

```text
authenticated membership
  -> WorkAdmission (唯一准入、共享、取消、原始 deadline、占用)
  -> business adapter
  -> query.find owner (同 Node 宿主)
  -> project Provider port (项目级唯一持有)
  -> typed owner receipt
  -> WorkAdmission settlement
  -> membership-specific delivery
```

旧 Manager、旧 MCP wrapper、旧 Coordinator 不成为新链的 owner；旧 ProviderRpc 只作参照。

## 允许修改的文件白名单

实施授权只覆盖以下源码和测试；出现白名单外必要改动必须停止并重新对齐：

- `com.rice.ai-codedb/Tools~/codedb-session-query-find-owner.mjs`（新增）；
- `com.rice.ai-codedb/Tools~/codedb-session-provider-port.mjs`（新增）；
- `com.rice.ai-codedb/Tools~/codedb-session-business-adapter.mjs`（仅传递 scope/principal，保留四项修订）；
- `com.rice.ai-codedb/Tools~/codedb-session-work-admission.mjs`（仅补 owner 输入、共享等价和 settle 关联）；
- 对应 `Tests~/test-codedb-session-query-find-owner.mjs`、`test-codedb-session-provider-port.mjs`、
  `test-codedb-session-business-adapter.mjs` 和 `test-codedb-session-work-admission.mjs` 的窄回归；
- 本目录内实施结果、source snapshot、operation card 和新鲜 evidence manifest。

禁止修改旧 Poc payload、Manager/Editor/MCP 普通入口、旧 Coordinator/Provider、Package、
Unity 测试工程和 host transport wire。若必须扩展 host `work.*` wire，先暂停本卡并形成独立
wire 子卡，不顺手修改。

## Exact owner 输入和回执

WorkAdmission 注入 adapter 的 owner 输入必须 exact 包含：

```text
project_identity, binding, operation_id, request, deadline, challenge,
principal, scope, stages
```

adapter 传给 query.find owner 的输入必须 exact 包含：

```text
project_identity, binding, operation_id, challenge, route, payload,
deadline, principal, scope, signal
```

`principal` 和 `scope` 只能来自 WorkAdmission 已认证 session/授权结果；wire caller 不可自带
或覆盖它们。owner 回执必须 exact 包含当前 adapter 已要求的
`project_identity,binding,operation_id,challenge,route,outcome,text,completeness,source_refs`。
旧文本结果的 `completeness` 只能为 `Unknown`；source_refs 没有真实内容/范围验证时只能为空。

## G1 组合入口

组合入口具体落为 `createQueryFindHost`：先在同一个既有 authority 上构造唯一 Provider port
和 query owner/execute，再将 execute 注入唯一 WorkAdmission。这样避免“先要 WorkAdmission、
其构造又先要 execute”的依赖环；没有增加文件或第二 authority。单独 composition factory
供纯内存测试和该入口使用。构造测试必须证明同一 authority 任期
不会生成第二 Provider port、第二 WorkAdmission 或每 session owner。生命周期顺序必须是：
停止接纳 → 等待 owner/Provider settle → 记录 service quiescence → 关闭自己持有的 Provider
子进程并记录 process exit；外部 Unity/MCP 进程不由此函数终止。

## G2 Provider port 状态机

Provider port 只维护自己的请求关联和真实占用，不维护 WorkAdmission operation history 或
第二业务队列。状态固定为：

```text
NotDispatched -> InFlight -> TerminalResponse
                         -> CommunicationLostUnsettled
CommunicationLostUnsettled -> TerminalResponse | ProcessExited
```

本地 timeout、AbortSignal、socket close 只能进入 `CommunicationLostUnsettled`；在该状态下
仍保留 request/flight 占用并拒绝超出容量的新 dispatch。只有有效终态响应，或自己持有进程
的实际 exit 证明，才能释放占用。迟到响应必须记录为 late、不可交付；不得恢复成功结果。

## G3 授权与共享

WorkAdmission 在新 membership 的 submit、join、wait、cancel、结果交付分别调用或检查当前
授权。授权结果需 exact 增加 `sharing_key`；缺失、过期、项目/binding/route/scope 不一致时
拒绝共享。第一版默认只允许 `sharing_key` 完全相等的 membership 共享 flight；不能证明等价
就不共享，但仍可在容量允许时独立执行。关闭、lease 失效或资格撤销后不再交付成功结果。

## G4 query.find 能力矩阵首版

首版只允许真实 owner 明确支持的字段组合；任何未知语义直接返回
`CAPABILITY_UNAVAILABLE`。至少记录：

| 字段 | 首版要求 |
|---|---|
| `query` | 非空 UTF-8，按宿主显式字节限额 |
| `path_glob` | 项目相对 lexical glob；实际 owner 再做 reparse/权限校验 |
| `limit` | 正整数，不能静默截断 |
| `language` | null 或 owner 能力矩阵中的 ASCII 标签 |
| `regex` | 只有 owner 明确支持时允许，否则拒绝 |

结果必须记录 source freshness 和 `completeness`；没有完整证据只能 `Unknown`。N/N+1 字节、
limit、source_refs、result_json 和并发测试必须在离线 harness 完成后才允许真实运行。

## 测试与停止条件

离线测试必须覆盖：唯一组合入口；状态机全部转移及 late response；原 deadline 前后；
timeout/断连后占用保留；多 membership 独立授权；sharing_key 不等时拒绝共享；关闭后不交付；
不支持 language/regex 零调用；路径和结果字节 N/N+1。

以下任一情况立即停止：Provider 实际结算不可观测；旧 RPC 需要第二队列；owner 回执无法绑定
operation/challenge/scope；跨 membership 可读范围无法证明等价；需要修改白名单外文件；真实
Provider 运行需要 Unity/MCP 或外部进程副作用；出现 timeout 后提前释放占用。

## 实施前确认

用户已授权源码实施和假 Provider harness。真实 Provider、IPC、Unity/MCP、Package 仍未
授权或运行。源码和测试现已固定在 `OFFLINE-IMPLEMENTATION-SNAPSHOT.json`，独立复核尚未运行。

## 实现时收敛的 exact 细节

- 对外 owner 回执保持原 exact 结构，不新增 principal/scope 字段；输入中的已授权 scope
  在 adapter 和 query owner 核对，回执仍严格绑定 operation/challenge/project/binding/route。
- authorize 回执 exact 为
  `{project_identity,binding,request,challenge,principal,allowed,sharing_key}`；无旧字段兜底。
  回调输入的 request/principal 是副本，challenge 保留同一 opaque 引用。
- WorkAdmission 在授权成功前可返回 pending membership 句柄；只有 key 相等且独立授权通过
  的 membership 才有执行/交付资格。不相等时拒绝该 membership，不另建查询、改键或自动重试。
- execute 的 `principal` 具体是可信 owner 生成的 `{sharing_key}` 执行域；逐 membership 的真实
  caller principal 留在 WorkAdmission 的授权路径，不传首个 caller 身份作为共享权限。
- cancel 是当前 session 所持句柄的本地放弃权限，核对 session 未关闭及 route scope，只影响
  自己 membership；不提供结果、不停共享执行、不提前释放真实占用。wait/结果交付重新调用
  当前 authorizer；不以缓存 Allowed 直接发结果，交付授权沿用该次 wait 原始截止。
- adapter 的 signal timer 直接由原绝对 deadline 派生，仅通知 deadline/abort，不 race 掉
  execute promise，也不释放 Provider 占用。
- `SessionAuthority.dispose()` 在固定本地预算内等待已入场的原 request/writer/session-gate
  自然 settle；不得因 cleanup 竞争而取消、替换或重启 writer，预算耗尽仍明确失败。
