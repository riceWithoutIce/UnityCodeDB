# 三个前置的集中决策：四项候选

状态：`C1_C4_USER_CONFIRMED / EXACT_ARTIFACT_PREPARATION_AUTHORIZED / NO_POC_AUTHORIZATION`。
用户已对本页四项回答“C1–C4 按建议整体确认（推荐）”；四项按下表冻结。
授权继续形成exact宿主契约、route输入/结果表和具体操作卡，不授权源码、POC或实机。

| 编号 | 建议整体采用的具体决策 | 影响/未完成项 |
|---|---|---|
| C1 | V1以同一Windows用户的受信任开发工具为边界，host按角色签发不同能力；Editor/Viewer经私有bootstrap交付，Editor会话状态reload保持后重新认证；MCP只拿MCP能力 | 不声称抵抗当前用户主动窃取能力或恶意Editor插件；SessionState是会话保持候选，不是secret保险库；握手/权限/交付工件定稿与真实验证仍待完成 |
| C2 | 新真实host按现有工具建立query.find/search/text_search/read/context，移除无真实实现的query.references/symbols；SnapshotRead直接用C；mutation逐项映射真实journal/preflight owner | 后续明确修改D0本地route表及回归，原D0快照保留；不改变四份冻结wire schema，不把Uninstall别名为Remove，不自动开放未实现业务 |
| C3 | R1保留OPEN；能在同一operation owner完成的副作用继续本地计时；共同QPC域作为跨进程方案优先只读研究，先锁定版本/转换/域失效/严格边界 | 不采用Windows API、不运行POC、不添加成功宽限；官方QPC依据不足以证明Node与Unity封装可互换。实际平台方案/字段变化再集中审阅，跨进程副作用仍封闭 |
| C4 | D1使用当前worktree的.artifacts/codedb/slice-d1下新鲜独立run目标；固定输入和候选package，真实Unity由人启动 | 不改Test7/Test8或仓库旧验证工程引用；具体run绝对路径、版本/负载/次数/阈值在实际操作卡填齐后才执行，本轮不创建项目或启动运行 |

C1确定产品信任边界，C2改变后续真实host本地能力契约，故需集中明确确认；
C3不重问已冻结原deadline原则，而是确定下一只读研究路径；C4落实隔离位置与人工边界。
四项确认后直接形成exact宿主控制工件、route输入/结果表和下一受控验证操作卡，
不再重问五项原则，不把设计确认当源码/POC/实机操作授权。

参考ENDPOINT-AND-CREDENTIAL-CANDIDATE、BUSINESS-AND-CLOCK-CANDIDATE、
CONTROLLED-TARGET-CANDIDATE；原始官方证据见三个EVIDENCE JSON。
