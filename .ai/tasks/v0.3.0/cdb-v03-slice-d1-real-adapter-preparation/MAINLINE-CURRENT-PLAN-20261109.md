# CodeDB 主线：当前事实与后继工作

日期：2026-11-09
分类：`MAINLINE_CODEDB`
状态：`SCOPE_ADOPTED / DETERMINISTIC_PROFILE_IN_PROGRESS / CONSUMERS_NOT_SWITCHED`

本记录承接用户“主线冻结，模型代码留作隔离扩展”的决定，是当前导航；历史卡、结果和快照不作为可恢复运行指令。范围与历史证据分别见 [范围冻结](MAINLINE-SCOPE-FREEZE-20261109.md)、[M1 出口](m1-exit-m2-integration/M1-EXIT.md) 和 [M2 原接入计划](m1-exit-m2-integration/M2-INTEGRATION-PLAN.md)。当前无模型 `search/context` 离线实现已开始，阶段证据见 [阶段结果](m2-deterministic-search-context/RESULT.md)；原生侧、编译和消费者切换仍未完成。

## 当前事实

| 层次 | 已有结果 | 当前边界 |
| --- | --- | --- |
| M1 限定隔离服务 | `M1_LIMITED_PROFILE_EVIDENCE_COMPLETE`；real-06 正常业务/更新/退役/发布/退出，后继 real-01 共享取消/父侧迟到/失败原资源观察 | 复用已封存证据；没有具体新缺口就不重复真实矩阵。正式生产 R1 仍 OPEN |
| M2 A 唯一 runtime 与会话 | [离线装配交付](m2-runtime-session-assembly/RESULT.md)：authority、WorkAdmission、快照、角色会话、Node/C# 客户端、非 fresh 准入端口；默认 factory 已接 deterministic profile | trusted 退出/archive/native 端口和真实消费者接合没有因此获得资格；普通消费者仍未切换 |
| M2 B 前台适配 | [前台离线交付](m2-frontend-business-migration/RESULT.md)：Editor、Viewer、MCP、角色签发及 fake 接合 | 旧普通入口未切换；观察 producer、必要维护 owner、迁移 executor 仍需接合 |
| 无模型查询 | deterministic 五路 Node profile、launcher profile handoff 和原生 deterministic Engine 已加入；Node 五片定向回归通过 | Rust 编译被离线 `bincode` 缺口阻断；默认消费者仍未切换，真实运行未验收 |
| 五路查询 | 上层 business/MCP 可转换五路参数；现有受控 `search/context` 实现在 semantic profile 中 | 现行五路要求模型资源/资格；不能称为已完成的无模型五路 |
| 模型扩展 | 模型准备、manifest、向量缓存、decoder 等源码和历史证据保留 | 仅完成任务范围隔离，尚未完成源码、构建或运行入口的物理隔离；禁止恢复材料下载来补主线 |
| M2 C / M3 | `NOT_SWITCHED / NOT_ACCEPTED` | 旧链退出、统一消费者切换与 Test8 体验仍待完成 |

[103 项离线回归](MAINLINE-DETERMINISTIC-QUERY-OFFLINE-RESULT-20261109.md) 不合并为五路真实资格，不替换上述分层结论。旧文档中的“下一片模型准备”和较早 M1_OPEN 只代表当时状态。

## 两路查询为何仍有模型依赖

源码路径以下均相对 `com.rice.ai-codedb/`，是 2026-11-09 当前源码核对，不把 HEAD 当作这些 dirty/untracked 文件的精确快照。

| 接点 | 当前行为 | 后继必须处理 |
| --- | --- | --- |
| `Tools~/codedb-session-provider-find-adapter.mjs`、`codedb-session-query-find-owner.mjs`、`codedb-session-query-find-provider-host.mjs` | indexed 只开放三路；semantic 开五路并要求语义资格，host 工具数也分为 3/5 | 独立明确无模型五路能力；不能借 semantic 构造器并伪造 qualification |
| `Tools~/codedb-session-provider-stdio-transport.mjs` | bootstrap 按现有 profile 校验工具与资源准备 | 无模型链不得发送 semantic prepare，也不得等待模型回执来开放业务 |
| `Tools~/native/provider/src/controlled_stdio.rs` | `search/context` 仅在持有 semantic resources 时公布和接受，随后绑定原资源 | 给主线明确的无模型执行 profile；不能只去掉 Node 检查而保留原生拒绝 |
| `Tools~/native/provider/src/controlled_query.rs`、`tools.rs` | worker 的 `Search/Context` 要求原 `ReadySemanticResources`；`controlled_hybrid(None)` 则进入旧 `hybrid_search` | 主线必须有显式文本/符号执行分支；`None` 不能用作无模型证明，不能触发旧懒加载 |
| `Tools~/native/provider/src/search.rs` | 文本评分、符号/路径加权和模型向量查询共存在 hybrid 搜索流程中 | 可复用确定性文本/符号算法；模型 loader、encode、vector store 必须在主线执行图中不可达 |

## 下一工作包：无模型 search/context

本节是集中实施合同。用户已确定不把模型作为主线条件；具体行为差异按本节实施，不逐字段另开审批，也不把本记录自身当作真实实验授权。

1. **保留五个 route 及严格参数边界。** `find/read/text_search` 不扩改；`search` 返回代码文本/符号的排序命中，`context` 聚合相关文件、符号、范围和已有索引依赖。它们不承诺嵌入相似度、自然语言语义理解或与旧 hybrid 排名等价。现有 canonical limit 映射、候选上限、不支持组合拒绝和响应容量继续沿用；不从“去模型”推导产品限额已测量。
2. **后端提供显式确定性执行分支。** 复用原 Manager、当前代码索引和原 worker，文本/符号评分及 context 汇聚可共用现有纯代码逻辑；并列结果必须有稳定路径/行位置次序。不能通过传空资源、模型异常 fallback 或临时关闭下载来冒充无模型路径。旧 semantic 入口行为保留，不用一个隐式开关改变两种语义。
3. **Node 只接能力与原请求责任。** host/adapter/stdio/composition 贯通同一 authority、ProviderPort、WorkAdmission 和 child，不新增服务、队列或资源准备协议。查询终态结算、占用和成功交付围栏继续独立；不伪造模型资格，也不将移除模型等同于终态资格通过。
4. **保留原截止和资源职责。** 非 find 原 QPC/clock 约束不因去模型改变，find 的父侧例外不扩大。后端执行时验证其所需代码资源；Node 对已经观察到的撤销停止新派发和成功交付，未知执行继续占用至实际结算。无需同步猜测后台“此刻”的内部状态，不承诺全项目原子快照。
5. **先完成有边界的离线证据。** 覆盖无模型非空 search/context、空结果、确定排序/limit、错误输入零派发、原 deadline/取消/迟到、资源拒绝、工具表和原退役回归；以模型访问会立即报错的 fake 或不可达探针证明未调用，而非准备模型 fixture。Node fake、Rust 源码检查、原生编译/单测及真实 Provider 证据分别标注。必要验证通过即结束，不重跑完整 M1。

终态条件是：无模型五路有实际代码执行路径和与改动匹配的证据，扩展保持原边界；不是“下载材料齐备”或“多写一个资格端口”。若仍有源码或依赖需要模型，必须明确记为物理隔离缺口，不把概念分类当作已完成。

## 后续主线顺序

默认 runtime 的接线边界已单独落在
[确定性 runtime 接线任务卡](DETERMINISTIC-RUNTIME-ASSEMBLY-TASK-CARD.md)。在该卡的
controlled identity 和离线 Rust 依赖缺口未闭合前，不把离线 factory 接线写成
生产切换，也不恢复任何模型材料准备。

| 顺序 | 工程结果 | 明确退出条件 |
| --- | --- | --- |
| 1 | 上述无模型五路与同一 runtime 装配 | 分清能力声明、实际 owner、默认组合与真实证据；不借扩展 profile 放行 |
| 2 | 当前观察 producer、必要维护 owner 与迁移准备 | Manager 纯观察；维护单 owner/journal/阶段许可；旧 owner、活动操作、原锁及稳定归档对象清单可执行 |
| 3 | M2 C 一次统一接管 | 在具体对象和影响已明确的授权下，先证明旧链退出，再发布唯一新身份并切换 Editor/Manager/MCP；不回退旧身份或双后台 |
| 4 | M3 体验与交付 | 新链首开、挂机、Manager 重开、Play/Edit、退出再开与多会话验收；固定 Package/用户运行依赖另有证据，不要求用户安装编译工具 |

HTTP 讨论继续留为后续候选，不成为当前重选架构的理由。当前不启动 Unity/真实 Provider/MCP，不构建、下载、提交或修改真实工程状态。
