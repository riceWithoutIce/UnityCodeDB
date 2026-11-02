# query.find owner 位置筛选

决定：`APPROVE_FOR_INTEGRATION_PLANNING_ONLY`；Q1–Q3 已按用户确认冻结。
这只批准形成实施边界，不批准 API 采用、源码实现或真实 POC。

问题：把已隔离验收的 adapter 接到一条真实 query.find，保持单一工作 owner、原 deadline、
共享后台和真实占用。基线是当前 adapter+离线测试；它没有真实业务价值证明。

检索范围：仓库当前 adapter/WorkAdmission/host transport；poc.52 wrapper 的
routeSearchTool、collectUnifiedSearchEntries、requestCoordinatorQuery；Coordinator 的
providerQueryFlights/providerQueryTail、ProviderRpc.request；既有 D1 deadline/clock 工件、
payload manifest、根 .gitignore。没有下载、查外部项目、安装、启动或探测真实工程。

## 候选

| 候选 | 目的与成熟度 | 环境/分发 | 数据/隔离 | 边界、维护与基线收益 | 决定 |
|---|---|---|---|---|---|
| A 保持当前关闭，只继续离线 seam | 无新技术，源码已验收 | 沿用当前 Node 工具，分发不变 | 无运行数据 | 风险低，但不能证明真实查询 | 保留为当前基线，不冒充下一片完成 |
| B query owner 与 WorkAdmission 同 Node 宿主，项目 Provider 统一持有 | 沿用既有 Node/Provider，需提取可复用执行核心 | 没有新增依赖；真实 Provider 版本/构建与新宿主装配仍待证 | 仅 task-owned 隔离运行；不增加每会话重资源 | 同一单调 owner deadline；替换旧 query queue/share。Provider 真实 settle 与组合入口仍须证明 | 推荐进入规划，不批准运行 |
| C 保留旧 Coordinator 为远端业务 owner，先补新认证/共同单调域和 exact 新协议 | IPC 原语存在；新业务协议/时钟证明不成熟 | R1 和确切平台封装证据未闭合 | 需新 endpoint/凭据/独立目标 | 可少移动执行代码，但双重队列/timeout 与跨域证明面大，不能复用旧 token/state | 延期，相关新业务仍关闭 |

可信候选只有这三类。已检查的根因是现有进程布局、旧队列和超时语义，没有引入第三方
RPC/daemon 的收益证据，因此没有为凑候选增加新框架。

## B 的硬门槛

| 门槛 | 状态 | 证据与边界 |
|---|---|---|
| 目标环境支持 | PASS（规划）/ UNKNOWN（真实执行） | 现有 Node 模块和 Provider 源码调用存在；实际隔离 Provider 未启动 |
| 正式分发/支持构建 | UNKNOWN | payload-manifest 指向 poc.52；新宿主组合与Provider依赖的支持分发尚未锁定 |
| 生成数据可收敛 | PASS（准备）/ DEFER（运行） | 本轮只写 .ai/tasks；运行前固定全新 .artifacts/codedb/slice-d1 RunId，不改 Test7/Test8 |
| ignore/排除 | PASS（规划路径） | 根 .gitignore 明确 /.artifacts/；新运行目标若含Unity工程仍需验证其嵌套生成目录 |
| 凭据、文件、进程副作用 | DEFER | 采用现有已认证项目边界；Provider 创建/签发和授权 scope 尚未 exact；无机器级 daemon |
| 可重复准备/验证/移除 | DEFER | 实施与操作卡落地后固定命令；不删除旧证据、不用 kill 外部进程当清理 |
| 单一集成边界 | PASS（设计方向）/ DEFER（落点） | WorkAdmission 唯一准入/共享；Provider port 无业务队列；实际组合入口待锁定 |
| 相对基线收益 | PASS（假设）/ UNKNOWN（实测） | 可能贯通真实只读查询并消除第二队列；无性能、资源或UX改善实测 |

C 的目标版本/共同时钟、支持构建、业务身份、副作用/生成目标仍 UNKNOWN；不得进入 POC。
A 可继续维持已验离线状态，但没有真实集成收益。

硬门槛未全部通过，因此本轮只进入 B 的集成规划。下一步明确具体 owner/Provider 能力
与真实 settle 证明，再形成可授权的源码/操作边界。

## 不能直接复用旧 RPC 的原因

旧 Coordinator 在 query owner 外另有 providerQueryFlights/providerQueryTail，ProviderRpc
的本地 timer 会删除 pending 并 reject。旧 RPC 的 promise settle 不能直接代表 Provider
实际工作结束。stdout/stdin 错误也不能自动等同于进程已退出。

新 port 必须对“未派发”“有效终态应答”“通信失联但可能仍执行”“自己持有子进程的 exit”
分别留证；客户端 timeout 交给原 WorkAdmission deadline，真实占用不随本地 timeout 消失。
这只是候选设计要求，尚无运行证据，也不证明远端 R1、硬实时停止或所有 Provider 终态语义。
