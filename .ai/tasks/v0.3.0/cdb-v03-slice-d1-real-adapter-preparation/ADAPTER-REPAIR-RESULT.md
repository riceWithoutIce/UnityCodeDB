# D1 adapter 四项窄修订结果

状态：`FOCUSED_REPAIR_OFFLINE_PASS / REAL_OWNER_NOT_CONNECTED`。

本轮由用户整体授权三条 P1 和一条 P2。仅修改 business adapter、专用离线测试和
结果记录；没有改动 WorkAdmission、host transport、源/快照 schema 或真实入口。
原 `bdf2af9cc8aab1c5d2b74bc029a6d3359bdc0e6e` 的自检结论过早，已撤回并标为
历史；原文件内容仍可在该提交复核。

## 四项关闭证据

| 原 finding | 本轮处理 | 离线证据 |
|---|---|---|
| P1 业务先执行，之后才申请 stage permit | 所有 mutation 在 owner 回调前返回 `CAPABILITY_UNAVAILABLE`；删除通用 mutation owner/stage 分支，构造器拒绝旧 mutations 配置；query/observation owner 不接收 stages | 测试 2、16；未实现真实副作用执行许可链 |
| P1 旧 owner 回执被换成新 operation | query/observation exact 回执必须带同一 `operation_id` 和同一 opaque challenge，并保留 project/binding/route 校验；回调前捕获预期身份，binding 独立复制 | 测试 1、3–5，含旧结果复用和修改回调参数的拒绝 |
| P1 并发超额及关闭后泄漏 | open 共享一次 pending attach；submit 在 await 前预留容量，成功/失败结算后释放；关闭后到达的 session detach、operation cancel；待返回 wait 不再投递完成结果 | 测试 6–11，含同步和延迟 submit、pending attach/submit/wait、拒绝释放、跨 session 句柄拒绝 |
| P2 路径与显式策略缺失 | read/glob 先做项目相对词法校验；宿主必须提供完整正安全整数策略和 membership 上限，无旧 200/5/256 默认；按 UTF-8 字节和完整编码 result_json 检查边界 | 测试 12–15，含绝对/UNC/盘符/遍历/NUL、N/N+1、多字节与 JSON 转义 |

词法检查不证明磁盘路径安全或业务权限；真实 owner 仍须在实际 IO 处核对项目范围、
reparse、当前调用者授权、实际能力及 source/ref 的内容和有效期。adapter 的 record_ref
校验只证明形状，未执行文件读取或引用真实性验证。本轮未引入旧身份、字段别名或 fallback。

## 实测结果

- 专用 business adapter：16/16 PASS。
- host contract offline：11/11 PASS。
- host transport fake-socket offline：14/14 PASS；无 listen/connect。
- adapter/test Node syntax、`git diff --check`：PASS。
- 原 D0 22/22 为首片历史结果；本轮未重跑，不作为新增实测结果。

修前复现单独从 `bdf2af9` 提取模块，只替换 import 路径，不修改行为：
`business_effect → permit_denied`；旧查询结果被重标为 op-2；cap=1 接受两次 submit；
关闭中 attach 最终恢复 Attached 且 detach=0；接受三类外部路径和无显式策略的
context limit=200。baseline reproduction 的 exit=0 表示成功复现漏洞，绝不表示修前通过。

证据目录：`.artifacts/codedb/slice-d1/adapter-repair-01/`，保留原始 stdout/stderr、
退出码、修前源码/复现脚本、源码 diff、哈希及 manifest。其 `run.json` 固定本轮源码，
可交付摘要见 `ADAPTER-REPAIR-VALIDATION.json`、`ADAPTER-REPAIR-SNAPSHOT.json`。
该目录被 Git 忽略；摘要与修订记录可单独审阅，不依赖把本地产物加入仓库。

## 窄复审与边界

当前源码在取证后保持不变。修订首轮自行复核仅检查原四项及紧邻回归。用户随后授权
独立只读子 agent 复审，结果为 `INDEPENDENT_FOCUSED_REREVIEW_PASS`，没有新增 finding；
详见 `ADAPTER-REPAIR-INDEPENDENT-REVIEW.md`，未扩展全面审计。
原四项在当前隔离 adapter 范围内关闭；mutation 是通过
关闭未实现能力消除风险，不能记作真实 mutation、journal 或 stage permit 链已完成。

真实 query/observation owner、host business wire、真实凭据签发、跨进程原 deadline/R1、
journal 持久恢复、服务收尾、进程退出、Unity、MCP、Provider、Package、消费者切换、
性能和发布验收均为 `NOT_RUN`。本轮没有启动它们，没有推送，也未开始下一片源码实施。
修订首轮未提交；后续用户已授权独立复核通过后提交本批修订。

下一片仍需先明确真实 owner callback、原 deadline 证明及 host business wire 任务边界。
