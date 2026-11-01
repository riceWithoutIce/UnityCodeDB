# D1 真实宿主与业务适配链首个源码片结果

> 历史记录，已由 `ADAPTER-REPAIR-RESULT.md` 取代。下文为 `bdf2af9` 首片原结论，
> 不代表当前状态；其无 finding 的 PASS 结论已撤回。该快照可复现许可晚于副作用、
> 跨 operation 回执串用、会话并发/关闭泄漏及路径/策略缺失。当前 mutation 全部关闭，
> 不再提供下文描述的通用 mutation owner / stage 执行分支。

状态：`ADAPTER_SEAM_PASS / D0_REGRESSION_PASS / REAL_OWNER_NOT_CONNECTED`

## 本片变更

- `codedb-session-work-admission.mjs` 的 route registry 已从旧的
  `query.references/query.symbols` 收敛为 `query.find/search/text_search/read/context`，
  保留 observation 与四类 mutation 名称；D0 WorkAdmission 行为未另起 owner。
- 新增 `codedb-session-business-adapter.mjs`：
  - 对查询、read、observation、mutation payload 做 exact canonical 校验；
  - 只调用显式注入的 query/observation/mutation owner；
  - 校验 project/binding/route/operation/challenge 绑定；
  - 查询结果要求 typed `text/completeness/source_refs`，旧文本可保守标记 `Unknown`；
  - mutation 要求 journal/terminal ref，并通过唯一 `WorkAdmission` stage permit；
  - 提供有界 host-to-WorkAdmission membership bridge，不维护第二份 operation history。
- 新增 `test-codedb-session-business-adapter.mjs`，覆盖 query typed receipt、旧 alias
  拒绝、未接 mutation 拒绝、原 deadline 保留和 membership wait/cancel 生命周期。

## 验证

- business adapter harness：PASS。
- D0 WorkAdmission full harness：22/22 PASS。
- host contract offline：11/11 PASS。
- host transport fake-socket offline：14/14 PASS。
- Node syntax checks：PASS。
- `git diff --check`：PASS。

一次误调用旧的固定 `d1-ipc-03` harness 被其 run-id 守卫拒绝；没有重试旧目标，也没有
创建或覆盖运行证据。该失败不改变既有 `d1-ipc-11` 真实 IPC 结论。

## 未完成与边界

- business adapter 目前仍通过显式 owner callback 接入，尚未连接真实 Coordinator、
  Provider、Unity Editor 或 MCP credential issuer。
- host transport 尚未开放 `work.submit/wait/cancel`；本片只提供可审阅的 session seam，
  避免在原始 deadline 未证明时把跨进程 timeout 接成 work 成功。
- observation、mutation、R1、journal 持久恢复、服务 quiescence、进程 exit、Unity、
  Package、消费者和产品容量仍为 `NOT_RUN`。

下一片实施前必须单独锁定真实 owner callback、跨进程 deadline 方案和 host business
wire response；不以本片 PASS 宣称完整 D1 或允许入口切换。
