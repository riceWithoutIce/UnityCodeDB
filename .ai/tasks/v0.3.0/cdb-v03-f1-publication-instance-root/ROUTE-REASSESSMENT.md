# v0.3 集成控制流程与 F1 验收路线重新梳理

日期：2026-10-28。
状态：只读结构分析完成；下述方案待讨论，未授权为实现要求。
源码快照：`aa427186371348aba2f91f2e8b320006557c4afe`。
用户要求：重新梳理问题与结构，不再逐点打补丁；随后同意继续梳理。
本轮仅新增此文档。产品、Test7、配置、运行时、样本均未修改；无测试、
Install/Uninstall、Unity/MCP 操作、进程控制、委派、提交或外部任务同步。

## 1. 当前事实及证据边界

- Test7 manifest/lock 已交付 poc.51；所有 906 文件的交付校验结果仍见
  DELIVERY-RESULT.md。上一轮只读检查确认交付 Supervisor 与源码哈希一致。
- 上一轮具名磁盘读取确认 current-instance.json 仍选择
  baea00352bd94b55aebc05bd3eaed04a / poc.50，Host current 仍为 poc.50。
  这些是当次读取结果，本轮未再次轮询现场。
- 用户截图显示 Needs attention、可信旧实例、自动交接不可用，以及
  Coordinator NOT_EVALUATED。结合当前分支可确认在运行准入前存在迁移限制；
  不能据截图证明运行进程绝对不存在，也不能声称 poc.51 启动或 F1 验收失败。
- poc.51 F1 修复保留 focused source / isolated integration PASS；真实 F1
  尚未进入。不能回滚成“修复已证明无效”，也不能升级为真实环境 PASS。
- 同一迁移限制早已记录在上一任务的 POC50-TEST7-MIGRATION-CHECK.md。
  本次交付前未纳入该检查，是规划遗漏；不能继续通过重复交付消除它。

## 2. 冻结契约

roadmap:719-731 明确：自动跨版本升级延期；不兼容集成按受控卸载、认证的
逻辑 Uninstalled、再独立 fresh Install 恢复。替换 UPM 引用不是实例激活。

roadmap:813-846 明确：Package 提供版本契约；项目后端负责版本分类、计划、
激活与回收；Bridge 转发意图并消费有界状态；Manager 展示缓存；wrapper
路由并固定连接实例。旧实例可信不等于可在新包下运行。

reinstall contract 的 One Removal Workflow、Separate Admission Decisions 和
Fresh Install And User Experience 进一步要求：运行准入、移除准入分别判断；
移除与安装不共享较弱的旁路；逻辑卸载、物理清理、运行就绪、客户端暴露分开。
合法 UNINSTALLED/PENDING 在满足保留契约时可允许独立 fresh Install。

## 3. 现状调用链

```mermaid
flowchart TD
    P[导入 Package] --> L[Editor Lifecycle 后台 reconcile]
    L --> C[C# 读取控制契约与实例并分类]
    C --> T{可信旧实例且集成已安装?}
    T -->|是| B[关闭运行准入及 Editor lease]
    B --> R[后端移除预检]
    R --> M[缓存 Needs attention / 移除资格]
    T -->|否| S[Supervisor 连接或有限 bootstrap 路线]
    S --> Q[Lifecycle 决定部署、探测或清理]
    Q --> E[PS instance engine 加锁并重新准入]
    E --> A[准备、验证、候选交接、激活、稳定入口检查]
    A --> D[选中实例对应的 Supervisor / Coordinator]
    D --> W[worker / builder 写入 Adapter 快照]
    A --> M
    D --> M
    M --> UI[Manager 展示]
```

这里描述的是现有实现，并非目标架构。首次 Install 另有明确入口：
AICodedbActions.RunInstallCodeDBAsync 直接调用 Package materializer，再由
post-command reconcile 尝试接上实例绑定的 Supervisor。该路径并非统一经过
一个不依赖选中实例的 Supervisor 控制入口。

## 4. 职责与结构问题

| 模块 | 当前职责及证据 | 评估 |
| --- | --- | --- |
| Editor Lifecycle | 读取迁移/集成/实例状态；旧实例移除分流；lease 准入；选择 Deploy/Retire；发起 Upgrade 后再 Probe | 已确认承担控制编排，超出 roadmap 的薄 Bridge 边界；后台执行不等于职责收敛，也不能由此断言主线程 I/O 违规 |
| C# instance reader | 验证 closure 并分类 Current/TrustedPrevious；附带移除重装策略文案 | 验证与产品恢复策略混在一起；是否每处策略均重复或冲突仍需逐条映射，不能一概删掉 |
| Node Supervisor | 读取 Package 契约、选中实例、执行归属/IPC、运行就绪、维护操作与交接 | buildContext 要求 selected instance，控制入口与可用运行实例耦合；首次安装/旧实例阻断因而需要其他路由，不足以单独认定死锁 |
| PS instance engine | 项目锁、entry admission、恢复、generation、候选、事务激活、稳定入口验证、清理 | 事务实现与工作流编排集中在同一大链；锁内必要复核应保留，外部调用者不应再独立选取一套产品路线 |
| Coordinator / worker | 运行服务与快照构建；目录来自参数及继承环境 | 已确认实例上下文仍有隐式环境依赖；Get-ProjectCodedbContext 缺变量会使用旧公共目录，F1 已证明这类缺口可产生跨目录发布 |
| Manager / status | 合并后端与本地诊断，缓存投影、标题、允许动作 | TrustedPrevious 显示 Updating from，但读取器明确 automatic handoff unavailable；Needs attention 又可显示通用 setup failure，无法准确表达确定的迁移要求 |

另有一项紧邻耦合需继续核清，但当前不升级为新 blocker：
AICodedbActions.CanRequestInstallReconcile 要求 INSTALLED 且 cleanup COMPLETE；
后端及契约允许 INSTALLED/PENDING。该显式 reconcile 触发依赖物理清理状态。
可能存在其他调度途径，因此尚不能断言 PENDING 一定不能就绪，也不建议直接
移除判断。后续应对照 Manager action completion 和 lifecycle 全部触发路径分析。

## 5. 不混淆三个已发生的问题

1. 当前迁移阻断：选中 poc.50、目标 poc.51，可信历史身份被限制为诊断/移除。
   已确认契约行为；交付路线遗漏和状态表达需要处理，不是新的 Adapter 根因。
2. F1 错目录发布：实例上下文未传到启动子进程。修复及隔离覆盖已完成，
   真实候选验收仍待正确的前置流程。
3. 历史命令终态/交接 warning：backend 命令完成不等于 Supervisor handoff
   已认证。现有 Bridge 有独立 handoff 等待/恢复逻辑。不能把旧 warning、
   随机退出挂起或 Play 恢复延迟都归因到本次版本迁移，需各自证据。

## 6. 建议的职责收敛方案（待接受）

不增加依赖，不预设重写语言，也不以扩展自动升级范围作为前提。
先定义逻辑边界，再确定现有代码如何迁入；不另起平行事务引擎。

### Package 管理入口

从 project + Package target contract 建立管理上下文。允许“无选中实例”或
“选中但不可运行的历史实例”成为可表达的输入，而不必先启动该实例的业务服务。
此能力是安装/检查/移除的可达性，不是绕过 ownership、锁、确认或认证。
控制命令最终必须进入现有唯一 mutation admission 和事务执行路径。

### 后端统一决策与事务执行

后端输出一个带身份和 revision 的集成观察/计划；Bridge 不再自行挑选
Deploy、Retire 或历史恢复策略。观察/计划不提供持续写权限：动作执行时
仍在锁内重验 ownership、target contract、selection、operation 与 holder。

复用现有候选验证、activation journal、回滚、移除 intent、持有者证明；
明确策略决策与事务步骤的内部边界。先统一现有入口的含义和结果，再退役
被替代的分支。不能新增一条“新流程”同时留下旧流程继续决策。

### 运行实例上下文

运行任务明确携带项目、instance、activation epoch、generation、契约 hash
及输出目录绑定。Coordinator / worker 验证其与启动契约一致；现代实例路由
缺上下文时报告上下文错误，不能静默推导为旧公共实例。
合法旧格式只能从明确的兼容入口进入，并在该入口有界；不能全局删除旧支持。
是否采用显式参数、上下文文件或现有协议字段由后续接口设计决定。

### Bridge 与 Manager

Bridge 仅负责 Unity 生命周期意图、取消/会话边界及认证状态传输。
Manager 消费统一观察及可执行动作，显示迁移要求、执行中、观察过期、
运行故障等明确含义。刷新不授予 mutation；按钮可用不代替执行时重验。

## 7. 状态转换与结果分离（逻辑模型草案）

以下是讨论用含义，不是立即新增 enum、协议 schema 或持久化文件的授权。

| 输入状态 | 允许路径 | 结果边界 |
| --- | --- | --- |
| 目标绑定的从未集成 | 用户确认 First Install | 先做候选，再提交新 activation；不能根据缺 pointer 判空 |
| 已选中且与目标一致 | Observe / 已授权的正常生命周期维护 | 运行 Ready 与当前查询 freshness 分开 |
| 可信旧选中实例 | 解释迁移要求；独立认证移除预检 | 不写 Updating，不自动 Install，不等同 identity corruption |
| 用户确认移除，预检通过 | 唯一移除事务 | 输出认证 logical Uninstalled；cleanup 可 pending |
| Logical Uninstalled，保留 closure 惰性且归属明确 | 用户独立确认 Fresh Install | 新 candidate/new activation；不收养旧 activation |
| Candidate 准备中 / 验证中 / 正常 owner 交接中 | 当前 operation 继续或有界停止 | 不能提前发布选中实例或 Ready |
| Activation committed，运行/入口验证未完成或失败 | 保留已提交事实及真实失败阶段 | 不能伪装未安装或自动重放 Install |
| 所有权、执行效果或事务证据不确定 | Preserve / Review | 不靠缺文件、重试、重装或清目录判定安全 |

一个观察必须分别表达：
- target 与 selected 的关系；
- desired integration state 与已提交 activation；
- 正在执行/历史终态的 operation、阶段及 outcome；
- 当前 runtime readiness 与观察时间/有效性；
- logical removal 与 cleanup disposition/等待原因；
- client binding/freshness 的未验证或已验证范围。

不把这些维度压成一个可修改总状态，也不再由总状态反推每个子层的事实。
最终用户可以仍看到一个清晰标题，但标题和允许操作必须来自可解释的事实。

## 8. 有边界的实现规划建议

1. 冻结管理/运行职责、现有入口迁移表、状态/动作矩阵与观察身份契约。
   对每条当前分支写明保留、合并或退役；此阶段不改产品。
2. 在同一目标内实现统一后端管理入口与计划/结果输出，迁移 Bridge 消费。
   复用既有事务执行器，保留旧证据读取，禁止双写者/双策略并行决定。
3. 收紧 selected-context 从 Supervisor 到 builder 的传递和验证，同时使
   Manager 展示上述明确状态。完成后按入口清单删除被替代的分支和测试写法。
4. 覆盖真实产品入口的连贯集成场景：从未集成；可信旧实例迁移要求；
   确认卸载/PENDING 到独立安装；候选失败；commit 后验证失败；正常实例
   关开后离线 A-to-B 发布。隔离测试保留故障定位价值，不冒充完整流程。
5. 稳定快照后针对原问题及紧邻回归审核，再冻结产物，执行一次单独获授权
   的真实 Test7 路径。产品路径阻断不得靠新建工程绕过来关闭。

通过标准：用户不需要理解 generation/lease/目录猜测下一步；实现中只有一套
路线决策与事务准入，运行身份全链一致；失败阶段可归属；合法 pending 不
伪装错误或诱发无界清理；F1 通过真实离线触发和新快照/查询证据独立关闭。

## 9. 当前停止点

本轮分析完成，不继续现场 Install/Uninstall、不生成 poc.52、不扩大自动升级。
建议先接受或调整第 6-8 节方案；随后才冻结实现任务和必要验证范围。
源码 PASS、Package PASS、真实用户路径及发布门继续分别记录，不自动关闭 bug。

## 直接代码依据

- Documentation~/v0.3.0-roadmap.md:719, 813。
- Documentation~/v0.3.0-p0-project-integration-reinstall-contract.md：Meaning And
  Boundaries、One Removal Workflow、Separate Admission Decisions、Fresh Install。
- Editor/AICodedbEditorLifecycle.cs:981、1020、1424、1471、2210、1566。
- Editor/AICodedbProjectIntegrationState.cs:555、614。
- Editor/AICodedbActions.cs:186、249、258。
- Editor/AICodedbStatusSnapshot.cs:174、780、903。
- Editor/AICodedbSupervisorBridge.cs:2347、2573。
- Tools~/codedb-project-supervisor.mjs:231、334、2035、3470、3711。
- Tools~/codedb-instance-engine.ps1:5544、5607、5642、5704、5785、5799、5843、5939、6399。
- Tools~/materialize-codedb-host-payload.ps1:12636、12753、12815。
- Payload~/Generations/poc.51/scripts/codedb-project-common.ps1:99、130、143。

上述审阅是当前主会话的只读梳理，不是独立 Verifier 验收，也未运行新测试。
