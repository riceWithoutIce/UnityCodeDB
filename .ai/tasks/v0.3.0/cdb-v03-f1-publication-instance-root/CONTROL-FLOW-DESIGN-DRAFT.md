# 集成控制流程收敛设计草案

日期：2026-10-28；源码依据：aa427186371348aba2f91f2e8b320006557c4afe。
状态：DESIGN_DRAFT / 尚未实现。承接 ROUTE-REASSESSMENT.md；本轮只读源码并
新增此设计文件，未修改产品/消费者，未运行测试、现场操作或生成后继包。
用户要求：继续梳理反复出现的问题，解决设计脆弱性，避免逐点补丁。

## 1. 工程判断与范围

已确认的脆弱点是：策略决策散落在 Bridge、Action 和多个后端入口中；
管理操作的可达性与选中运行实例相耦合；执行结果与运行观察要经过多次
转译；运行目录存在隐式环境 fallback。这使正常包切换和实例交接依赖
调用顺序及上游正确补充上下文。

反复失败支持优先修复这些边界，但不证明所有历史故障只有一个根因。
本次旧 generation 限制、F1 错目录和历史 handoff warning 保留独立判定。
增加测试数、增加 timeout 或换新工程都不能代替职责与接口修复。

本设计收敛现有能力：首次安装、观察、受控卸载/重装、正常运行、实例交接。
不扩大自动跨版本升级，不增加依赖或另起一套事务引擎，也不决定代码必须
用哪种语言重写。Unity 退出卡住、Play 恢复速度及 Provider freshness 仍按
原问题追踪，不借此设计声称已修复。

## 2. 目标依赖方向

```mermaid
flowchart TD
    U[Manager 用户意图 / Unity 生命周期意图] --> B[薄 Bridge]
    B --> M[Package 管理入口]
    M --> C[统一分类与动作计划]
    C --> X[现有后端事务执行器]
    X --> A[候选验证 / 激活 / 移除 / 恢复]
    A --> R[实例绑定的运行 Supervisor]
    R --> W[Coordinator / worker]
    X --> O[带身份的操作结果]
    R --> V[带身份和时效的运行观察]
    O --> P[统一状态投影]
    V --> P
    C --> P
    P --> B
```

这是逻辑职责图，不要求新增相同数量的类、文件或进程。
管理入口从 project + Package target contract 建立上下文，selected instance
可以缺失或不可运行；运行服务的上下文才要求可运行的已选中实例。
任何无法认证的现存 owner、事务或执行效果仍要阻止写入，不因为入口独立就
强启另一个 owner。复用现有项目控制命名空间、ownership 和操作序列化机制。

## 3. 现有入口迁移表

| 现有入口/策略 | 目标处理 | 应退役内容 | 必须保留 |
| --- | --- | --- | --- |
| Actions.RunInstallCodeDBAsync -> materializer | 归入 Package 管理入口的明确 Install intent | 调用方推导安装路线、根据 cleanup COMPLETE 决定是否接续运行的独立策略 | 用户确认、First/Fresh entry 分类、原 action/operation 身份 |
| Actions.RunUninstallCodeDBAsync -> Supervisor + fallback | 归入统一 Remove intent；transport 可以不同 | transport 失败后另选一套较弱准入策略 | 不确定 owner 时拒绝、执行前认证与项目锁 |
| RunRemoveIntegrationCodeDBAsync -> local admission + preflight/handoff | 与普通移除共享后端分类、计划、事务；历史状态是输入 | C# 历史代际产品路线决策 | 历史证据按其原契约解析、移除范围确认、锁内重验 |
| Lifecycle.TryRouteHistoricalRemoval | 消费后端 MigrationRequired 观察与可用动作 | C# 自行选择历史恢复路线 | Runtime 不可用与 Removal 可用分别判定 |
| Lifecycle.ResolveCurrentInstanceConvergencePlan | 转为发送生命周期需求并读取计划/结果 | C# Deploy/Retire/RecoverAvailability 决策树 | 并发合并、取消、Domain Reload 会话边界 |
| Lifecycle 的受限 one-shot bootstrap | 统一管理入口内显式的 bootstrap transport | 调用方负责判断空运行时的产品逻辑 | 既有 owner/operation/claim 证据阻止不安全并行启动 |
| Supervisor.buildContext | 拆清管理上下文与 selected-runtime 上下文 | 以“可运行 selected”作为所有管理能力前提 | project/Package 契约、path、IPC 与 owner 认证 |
| PS convergence + activation/removal engine | 作为唯一项目 mutation admission 与事务执行路径继续复用 | 被新统一决策真正替代的重复编排分支 | 项目锁、journal、intent、commit/rollback、candidate/holder 复核 |
| worker Get-ProjectCodedbContext | 现代实例任务要求显式绑定上下文 | 现代入口缺上下文时回落公共目录 | 单独声明的旧契约只读/兼容入口及其边界 |
| Manager status 投影 | 由同一身份观察生成标题、解释与动作 | 用通用总状态反推子层事实、把可信旧实例显示成 Updating | 缓存、过期提示、只读渲染、用户确认 |

退役必须有实际调用引用检查。尚未迁移的产品入口不得提前删除；已经迁移
的旧入口不能作为未声明的 fallback 保留。历史证据读取不等于保留旧写流程。

## 4. 统一逻辑契约

此处冻结候选语义，具体字段名/schema 版本在实现任务前确定。

### 管理观察

绑定 project identity、当前 Package target/contract hash、selected instance
及 activation（可缺失）、观察 revision/时间。分别记录：
- integration：从未集成、已安装、已逻辑卸载或证据不确定；
- compatibility：当前、可信旧代、更新代、冲突或无效；
- operation：原操作身份、阶段、明确终态或待确认；
- runtime：未评估、启动中、Ready、不可用或观察过期；
- cleanup：完成、可执行、等待 holder、仅保留或归属未决；
- allowed action/拒绝原因：只表示当前观察下的候选动作。

观察和按钮状态不是可复用的 mutation 许可。每次执行在后端锁内重新检查
目标契约、selection、确认的范围、operation、ownership 和 holder。
Bridge 不能把上一轮观察拼到新 Package 或新 activation 上继续使用。

### 候选与运行上下文

准备期用 project + target contract + operation/action + candidate instance
绑定任务；不能为尚未激活的候选伪造 activation epoch。
候选只有独占验证权限，不等于 current selection 或正式运行许可。

激活后使用 committed selection + activation epoch + generation + contract
hash + output binding。各层只消费/校验该绑定，不从 cwd、继承的 foreign
环境或目录名称重新选一个实例。子任务失败不能转向其他输出目录求成功。
已连接 MCP wrapper 继续固定原实例，不重绑外部客户端来制造一致性。

### 操作结果与交接

结果必须保留原 operation/action、执行阶段、effects、commit 是否完成、
backend outcome、后端退出证据与后续交接确认。命令 exit 0、逻辑安装或
卸载、Supervisor handoff、当前运行 Ready 是独立事实。

发生 handoff 未确认时显示“命令已完成，交接待确认”，记录对应操作和目标；
按只读有界规则观察，不重发 Install/Uninstall，也不把命令改写为未执行。
commit 后入口验证失败仍保留 committed 事实，不能自动创建下一候选。
恢复继续验证已有证据，不建立第二个可自行裁决写权限的 journal。

## 5. 用户流程矩阵

| 入口条件 | 用户看到 | 可执行动作/自动行为 | 不允许 |
| --- | --- | --- | --- |
| 认证的从未集成 | 未安装 | 确认 First Install | 用 missing pointer 或安装目录缺失单独判空 |
| 可信旧选中实例 | 需要重新安装；目标/当前版本可查 | 独立移除预检通过后提供受控卸载，再独立确认 Fresh Install | 自动跨代升级、等待不存在的 Updating、直接 Install 覆盖 |
| 当前实例、运行证据有效 | Ready | 正常生命周期需求；清理独立安排 | 仅因 cleanup pending 降低运行事实 |
| 当前实例、运行观察过期 | 状态待确认及上次观察 | 合并有界只读观察 | 声称新鲜 Ready、反复生成候选 |
| 卸载逻辑完成、惰性保留已认证 | Uninstalled；保留内容待清理 | 独立 Fresh Install；满足条件才回收旧 closure | 将旧 closure 收养为新实例、等待全部物理删除才允许正常路径 |
| 所有权或操作效果不确定 | 需检查，列明具体边界 | 保留/有界读取/原操作恢复判断 | 杀外部进程、删目录、盲重试 |
| 候选失败 | 安装失败及实际失败阶段 | 保留原操作与实际 effects | 将未提交候选算成 Ready |
| activation 已提交、后续检查失败 | 激活已提交但服务未确认 | 保留事实和后续核查入口 | 宣称从未安装或自动重装 |

cleanup pending 的触发原因必须区分；合法 retained-only 不应成为 heartbeat
不断执行 cleanup 的理由。重查由相关 holder/selection/operation 变化或既有
有界调度触发；不在此草案中发明无限重试或新的轮询频率。

## 6. 修复范围与交付顺序

一个完整工程目标：管理入口、策略权威、运行上下文、状态投影共同收敛。
分成内部可验证步骤，但不以半迁移产物要求用户反复切 Package：

1. 确定现有后端唯一分类/计划接口与观察绑定，逐条核对上述迁移表。
2. 接通管理上下文，复用现有 mutation engine；迁移 C# 路线决策。
3. 全链传递候选/运行上下文；统一操作结果与 handoff 观察。
4. Manager 使用统一事实，移除被替代的旧分支和测试期待。
5. 稳定快照后做针对性独立审查及原问题回归，再导出一次候选交付。

跨步骤可保留内部适配，但每个操作只能有一个有效 owner/准入路径；提交前
清除迁移临时开关。保留现有文件布局/语言的程度由调用闭环决定，不能为了
缩短 diff 留下双策略，也不以巨型重写作为职责收敛的前提。

## 7. 需要的证据

| 场景 | 必须证明 |
| --- | --- |
| 无实例 First Install | 真正公共产品入口可达；不制造历史 removal intent |
| 可信旧实例导入新包 | 明确 MigrationRequired、无运行误准入；移除入口独立可用 |
| 确认卸载 -> PENDING -> 独立安装 | 原 closure 惰性保留，新 activation 独立，注册无误改 |
| 并发/过期计划 | 锁内拒绝变更的 target/selection，不接纳旧观察的写权限 |
| 外来/缺失环境上下文 | 现代运行入口明确拒绝或使用已验证显式绑定，foreign/legacy 无写入 |
| 候选验证或交接失败 | 原 operation、阶段/effects 完整；不选未验证候选、不自动重放 |
| commit 后稳定入口失败 | committed 事实不丢失，无假回滚/新候选掩盖 |
| handoff 待确认 | backend 完成与接管分别可见，可有界观察、不重发 mutation |
| 合法 retained-only cleanup | Ready 与保留事实并存；无反复无效清理 |
| 正常关开 + 离线 A->B | 唯一 selected output 发布 B，query/snapshot 归属完整 |

测试经过真正的后端公开入口及 dispatch，不能仅抽取函数替代整条控制路径。
保留针对函数的隔离回归定位故障，但分开报告证据。真实 Unity/MCP 操作、
提交/导出/交付仍按各自授权边界；测试脚本和演示时序不能成为产品依赖。

## 8. 待讨论的决策与当前结论

建议接受：一个后端权威决定集成路线；管理入口不依赖可运行实例；复用现有
事务与 ownership；显式候选/运行上下文；Manager 根据同源事实解释动作；
旧策略退役是完成标准；自动升级仍延期。

本文件尚不授权编码。下一阶段应把上述建议确定为实现范围并冻结具体接口/
回归清单，随后进入一次连贯实现，稳定后再交付真实验收。

新增只读代码依据：AICodedbActions.cs:306-390 的历史移除与普通卸载路由，
AICodedbEditorLifecycle.cs:2497-2525 的 C# convergence 决策，
codedb-project-supervisor.mjs:1338-1384 的 terminal/handoff 分离。
基础证据与风险限制以 ROUTE-REASSESSMENT.md 为准。
