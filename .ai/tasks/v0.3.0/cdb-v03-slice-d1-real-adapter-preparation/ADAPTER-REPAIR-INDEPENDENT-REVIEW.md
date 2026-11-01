# D1 adapter 独立窄复审

状态：`INDEPENDENT_FOCUSED_REREVIEW_PASS`。

用户在四项修订完成、源码稳定后授权独立子 agent 只读复核。
复核执行者：`/root/d1_adapter_repair_verifier`。
快照：`ADAPTER-REPAIR-SNAPSHOT.json`；基线：`bdf2af9`。
范围仅为原三条 P1、一条 P2 及其紧邻回归；没有开展新一轮全面审计。

## 统一 findings

无。本轮原四项范围内未发现需要返回用户决定的新 finding，可以结束窄复审。

| 原项 | 独立关闭判据 |
|---|---|
| P1 许可晚于业务执行 | adapter 第 132 行在 owner 调用前拒绝 mutation；第 139 行拒绝旧 mutations 配置；owner 参数没有 stages。关闭方式是禁用未实现能力，不代表真实 mutation 链完成 |
| P1 旧回执串用 | 第 102–104 行核对 project/binding/operation/challenge/route；第 147–150 行在回调前捕获身份并复制 binding；旧结果和篡改 callback 参数均被拒绝 |
| P1 并发与关闭泄漏 | 第 182 行共享 attach；第 185 行 detach 关闭后到达的 session；第 194–203 行在 await 前预留容量并在结算后释放、取消迟到 operation；第 210 行阻止关闭后投递 wait 成功 |
| P2 路径与显式策略 | 第 45–57 行要求完整有限策略并拒绝绝对/盘符/UNC/遍历/非规范路径；第 152 行检查完整编码 result_json 字节预算。磁盘/reparse/授权归真实 owner |

## 独立检查

- 重新运行 `node --test com.rice.ai-codedb/Tests~/test-codedb-session-business-adapter.mjs`：16/16 PASS。
- 快照中三个源码 SHA-256、manifest 本身及 13 个证据文件匹配。
- 修前源码与 Git `bdf2af9` 字节一致；复现副本只替换 import 路径。
- 既有 host contract 11/11、fake-socket 14/14 的退出码和原始记录与摘要一致；复审未重跑这两组。
- `git diff --check` PASS；WorkAdmission、host transport 相对基线未修改。

子 agent 全程只读，没有写文件、提交、运行 IPC 或启动 Unity/MCP/Provider。
本文由主 agent 根据其返回的完整结论落盘，不冒充新增运行日志。

真实业务 owner、host business wire、跨进程原 deadline/R1、journal、服务收尾、进程退出、
Unity、MCP、Provider、Package、消费者切换、性能、发布仍为 `NOT_RUN`。
