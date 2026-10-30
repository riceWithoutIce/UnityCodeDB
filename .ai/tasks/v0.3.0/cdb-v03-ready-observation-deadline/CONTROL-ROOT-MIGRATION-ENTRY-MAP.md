# Project control-root 迁移入口与退出草稿

状态：`STATIC_ENTRY_ANCHORS_VERIFIED / MIGRATION_POLICY_BUDGET_FROZEN / NOT_IMPLEMENTED`。

本文件落实主设计第 27 节的迁移准备要求。只读检查 package 与 poc.52 源码，不枚举
真实项目 runtime，不移动/归档目录、不取锁、不发 stop、不启动 Unity/MCP。基线 HEAD：
`3beb2c7ff35ce2159273a5f795b6f2e54ff427fb`。

## 1. 唯一目标及职责分离

所有入口先验证项目根，再返回同一 locator 结果：project_root、project_identity、
control_root、authority_relative_path。固定 authority 为
`AIWork/.runtime/codedb/control/supervisor/`；contract、package、instance 和 generation
参与后续身份 gate，不能决定根目录。锁、owner record、唯一 publication 分别负责
所有权和提交，不能互相替代。

contract 子目录的 activation、业务 journal、历史资料保持各自 owner；只移出其对
authority 根的选择权，不把所有业务资料统一搬到 Supervisor 文件夹。历史解码只在
显式迁移/退出中使用，不进入正常 Attach、ReadSnapshot、查询或 source revision 恢复。

## 2. 当前入口与差距

`control-root.entry-map.json` 记录 20 个具体源码锚点及每个文件 SHA-256，含源码行号、
目标相对根、职责、差距和所属 slice。生成脚本仅验证锚点存在且唯一，不证明新调用链
已经实现。下表路径均相对 `com.rice.ai-codedb/`，可由 JSON 清单定位精确行：

| 入口组 | 当前文件/函数 | 目标与差距 |
|---|---|---|
| C# locator/launcher | Editor/AICodedbControlContract.cs:GetSupervisorRuntimePath；Editor/AICodedbSupervisorLauncher.cs:EnsureStartedAsync | 当前按 contract namespace 选路径；应先定位项目根，再验证绑定与启动准入 |
| Bridge/Manager | Editor/AICodedbSupervisorBridge.cs:ReadSupervisorRuntimeIdentity；Editor/AICodedbManagerWindow.cs:AICodedbManagerStatusBoundary.Capture | 当前依赖旧 runtime/state/display 边界；改为认证当前 authority、读完整 publication snapshot |
| Editor lease | Editor/AICodedbEditorLifecycle.cs:TryGetCurrentEditorLeaseIdentity | Editor 保留 lease 生产职责，Supervisor 汇总资格；窗口和 Play/Edit 不创建新的后台 owner |
| 集成检查 | 同文件 ObserveIntegration 调用；Tools~/codedb-integration-control.ps1:Get-IntegrationObservation | 当前生命周期/PS 调用负责检查，PS 每次新 GUID/revision=1；应绑定共享检查来源及真实 revision，前台不补探测 |
| Node authority | Tools~/codedb-project-supervisor.mjs:getSupervisorRuntimePath、runDaemon、ensureCoordinator | 当前 control/contracts/<id>/v<version>/supervisor；改为项目级根、统一登记/围栏和唯一提交 |
| MCP 稳定入口 | Payload~/AIWork/codedb/wrapper/codedb-project-wrapper.mjs:resolveSelectedInstance | 当前选择实例并创建 generation Worker；接入项目 authority，不新增按会话复制的 Provider/index |
| MCP 查询/存活保护 | poc.52/wrapper/codedb-project-instance-worker.mjs:invokeProviderTool、acquireInstanceLifetimeLease | 当前直接读有效 lifecycle/Coordinator；实例 lease 是文件保留保护，不能授予无 Unity 查询资格；客户端 attach/配额另属 Slice D |
| Coordinator fact | poc.52/coordinator/codedb-watch-coordinator.mjs:sanitizeStatus | 现有状态要显式映射到新 source 内容，接受 Supervisor 签发任期，回调不得重新选根或发布 Ready |
| activation/operation | Tools~/codedb-instance-engine.ps1:Get-InstanceActivationContractPaths、Get-CurrentProjectRemovalAuthority | contract 资料/journal 与项目 authority 路径拆开；操作 owner 保留副作用和恢复职责 |
| 历史迁移/卸载 | Editor/AICodedbControlContract.cs:AICodedbControlContractMigrationStore；Tools~/materialize-codedb-host-payload.ps1:Get-RemoveIntegrationAuthority | 当前识别 v1/v2/fixed legacy；显式退出与归档后不再作为普通运行候选 |
| 安装/终态证据 | Editor/AICodedbInstallAdmission.cs、Editor/AICodedbSupervisorTerminalEvidence.cs | 所有入口复用 locator；旧 state/lock pair 不能作为新 publication 成功凭据 |

新代码的 source fact receive/producer registration/SubscribeSnapshot 不存在于当前基线，
不能虚构当前函数来证明已接入。后续任务卡需声明新增 handler 与调用边界；表中
Slice A/B/C/D 标记是依赖分工，不授权本轮同时改完所有消费者。

## 3. 旧路径分类与迁移顺序

沿用已冻结的 CURRENT_OWNER、PROVABLY_STOPPED、INCOMPATIBLE、AMBIGUOUS 四分类。
对 contract 旧根只在显式迁移中受控扫描，验证 project/binding、instance/generation、
owner/lifecycle、lock/state 关联及路径归属；普通读取不扫描旧根。

1. 先只读定位/验证项目根与新 authority 路径，判定是否存在冲突或同路径旧布局。
2. contract 旧根：项目级锁只作迁移仲裁，取得 ownership 后请求旧 owner 受控收尾；
   退出未证实前不启动新 Coordinator/Provider。fixed 同锁：只读冲突，由旧入口先
   退出，不由新入口在取锁前越权 stop/kill 或搬文件。
3. 旧来源稳定退出后冻结最终 inventory；此前仅作 discovery，两个阶段共享 5 秒/
   512 项额度。PROVABLY_STOPPED 复核原终态证据；不兼容/歧义保留并拒绝。
4. 取得有效项目 ownership、完成 archive 验真凭据并复核最终 inventory 后才移出
   明确列出的旧文件；冻结后源变化仍停止。保护 journal、active/rollback 和有效
   lease 不得顺手删除。
5. 旧资料归档不产生当前 Ready。新 owner 下按新准入/producer 任期形成首份完整提交，
   缺来源时如实发布未确认/禁用；不导入旧登记或旧编号，不改写旧 observed_at。
6. 任一步失败保留已完成阶段的证据，不回放 mutation、不复活已退出旧 authority，
   不自动切回旧 Package/contract。显式回退或重新安装必须另走完整准入/退出流程。

归档应有明确来源清单、身份、摘要与结果记录，目标只读且不被正常 locator 搜索。
归档路径/文件大小、候选数量和总扫描时限已按独立预算工件冻结；本轮
没有扫描实际 runtime，不能以这份源码清单冒充旧项目 inventory 或已测迁移耗时。

## 4. 同路径旧 fixed layout：已冻结的显式前置规则

实际源码的 Get-RemoveIntegrationAuthority 将
`AIWork/.runtime/codedb/control/supervisor` 识别为 LEGACY_FIXED；它与新 authority 的
物理相对路径相同，不能只根据路径名称当成新布局。以下拒绝规则已获确认：

- 按完整文件 schema/ownership 区分旧 fixed layout 与新 owner-record/publication。
  遇到旧锁、混合布局、归属或退出无法证明时，拒绝新启动，不覆盖/删除锁，不因
  新 package 版本更高而宣称拥有该目录。
- 若旧固定根占用同一把锁，保持只读冲突结果；要求旧 authority 先通过其已有受控
  退出流程完成收尾。新迁移入口不在拿到项目锁之前越权 stop/kill 或搬动它。
- 只有退出、归属及新项目锁 ownership 均已验证，才逐文件处理该目录中的旧资料。
  不对整个 control/supervisor 目录执行 rename/delete，不移动新锁、owner record、
  publication 或 staging；任何未知项都保留并拒绝推进。

这是从当前源码发现的同路径问题形成的已冻结规则。它遵守既定
“先取得 ownership 再迁移”及“不兼容兜底”原则，不自动增加旧格式运行支持。

## 5. 隔离场景与实施前后证据

| 场景 | 预期 | 主要入口组 |
|---|---|---|
| 同项目、不同 control contract 同时启动 | 争用同一项目锁；不出现第二 authority | locator、launcher、Node |
| 伪造 contract 目录或客户端提供其他 runtime | 拒绝重新选根；伪造目录无启动/发布权限 | Bridge、stable wrapper、Node |
| 两个并行旧根或不完整身份 | AMBIGUOUS/INCOMPATIBLE，保留原物，不择新或任选一个 | migration、卸载 |
| fixed legacy 与新根同路径 | 识别旧布局；退出/ownership 未证实时拒绝，绝不整体搬目录 | migration、locator、Node |
| junction、大小写/物理根冲突 | locator fail-closed，不跨出项目或删除外来文件 | 全部路径入口 |
| 新 owner 后旧 callbacks 晚到 | 旧根/旧任期无事实接受或发布权 | Coordinator、observation、operation |
| Manager 重开、Play/Edit、MCP 多连接 | 复用 authority、Coordinator/Provider/index；前台读取不重查 | Editor、Manager、MCP |
| 最后有效 Editor lease 消失 | 关闭新服务准入，按对应 slice 的 bounded drain 收尾；MCP 文件 lease 不保在线资格 | lease、Node、MCP |
| 迁移中途失败或重启 | 依据原 journal/ownership 处理已完成阶段；不恢复旧 Ready 或重做副作用 | migration、operation、Node |
| 卸载/清理时存在 active/rollback/lease 保护证据 | 拒绝越权清理；保留恢复与引用资料 | install、removal、terminal evidence |

上述场景均 NOT_RUN。实施前证据是源码锚点清单、冻结目标、差距、步骤和预期场景；
实施后才补实际调用链和隔离场景结果。C# locator、Node locator、PS owner 的实现
可以各用本语言代码，但必须服从同一契约与同组路径/身份样例，不能各自发明根选择。

第 4 节同路径旧布局前置规则及迁移 inventory/归档有限预算已获确认。Slice A 的
范围/依赖复核和具体剩余准备项见 `SLICE-A-IMPLEMENTATION-READINESS.md`；本文件
不自行宣布整体 DESIGN_READY，也不授权生产迁移、提交、打包或真实消费者验收。

上述事项已集中为 `MIGRATION-POLICY-BUDGET-PROPOSAL.md`：8 个旧根、512 个目录项、
128 个待归档文件、32 MiB payload、5 秒 inventory/20 秒同次总逻辑预算，以及一份
archive/journal 的复制验真后移出规则。状态为 `MIGRATION_POLICY_BUDGET_FROZEN`，
数值已获确认但尚未测量，不能称作已测迁移性能。
