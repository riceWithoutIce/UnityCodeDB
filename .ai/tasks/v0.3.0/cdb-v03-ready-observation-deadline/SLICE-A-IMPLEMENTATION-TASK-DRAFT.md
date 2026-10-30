# Slice A 具体实施任务卡

状态：`REVIEWABLE_IMPLEMENTATION_CARD / DESIGN_ARTIFACTS_CHECKED / IMPLEMENTATION_NOT_AUTHORIZED`。
日期：2026-10-30。基线 checkout：
`G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission`，
HEAD `3beb2c7ff35ce2159273a5f795b6f2e54ff427fb`。
本卡将已冻结 A 范围转为交付项；没有派发开发、创建分支、提交、打包或运行消费者。

## 1. 目标与开始条件

目标：严格契约、同一项目根、单一 authority gate、登记/提交围栏与旧入口隔离，
形成可归因源码快照和约定的隔离证据。A 不承诺 Manager 体验或跨进程 drain 已修复。

开始条件：

1. 用户已确认的 A1–A5 和之前冻结 schema/预算作为需求基线，不再次询问这些原则。
2. R1–R3、新字段/子预算已确认冻结，按 `MIGRATION-PROTOCOL-DETAILS-DRAFT.md` 执行；
   grant 不授权跨进程副作用，真实归档/收尾不提前纳入 A。
3. journal/消息机器工件已完成本目录离线检查，证据边界见两份 ARTIFACT-CHECK 文档。
   给出明确的 Slice A 实施授权。新 subagent 另按用户规则处理；没有授权不委派。
4. 保存当时 HEAD、tracked/untracked dirty 清单及预期触及文件内容摘要。现有设计
   文件大量 untracked，不能以 git diff 空输出声称没有本地资料。

## 2. 文件边界与入口清单

| 范围 | 当前源码锚点 | A 允许改变的职责 |
|---|---|---|
| C# 项目根/历史分类 | Editor/AICodedbControlContract.cs | 项目 locator、严格绑定、历史解码只在显式分类；不搬旧目录 |
| C# 启动/Bridge | Editor/AICodedbSupervisorLauncher.cs、Editor/AICodedbSupervisorBridge.cs | 同一根与 identity gate，不以旧 state/lock 当新提交成功 |
| Node authority | Tools~/codedb-project-supervisor.mjs | locator、准入/登记/退休、唯一提交基础；不得扩展 query/maintenance/生命周期用户流 |
| PS activation/removal | Tools~/codedb-instance-engine.ps1、Tools~/materialize-codedb-host-payload.ps1 | 分开 contract 资料路径与项目 authority、绑定 gate、历史分类/拒绝；不新增真实 drain/archive 执行 |
| 安装/操作证据 | Editor/AICodedbInstallAdmission.cs、Editor/AICodedbSupervisorTerminalEvidence.cs | 使用严格 locator 和同一身份/提交凭据，不改业务 mutation 和 journal owner |
| stable wrapper | Payload~/AIWork/codedb/wrapper/codedb-project-wrapper.mjs | 项目 locator/严格身份边界；不改 query、消费者配额或生成新后台 |
| A 专用模块/测试 | 上述同语言受控模块和 Tests~/、Tests/Editor/ 内专用验证 | 生产契约解析与 gate 测试；不得把设计 checker 复制成生产 JSON parser |

表中代码路径相对 com.rice.ai-codedb；精确行号/文件 hash 以 control-root.entry-map.json
及实施时复核为准。新增模块须写明调用者、输入和输出，不能添加“通用健康服务”。
不改历史 poc.52 payload、manifest、runtime generation、Test8 配置或现有证据来
伪装接入完成；生产 artifact 的正式导出/manifest 绑定是后续独立打包门槛。

## 3. 顺序与实际可运行边界

| 步骤 | 交付 | 约束 |
|---|---|---|
| A.1 | 生产级 strict JSON/byte/schema 与 common identity 类型 | 在宽松 parse 丢信息前发现 duplicate/case 冲突；不得仅靠 JSON Schema |
| A.2 | C#/Node/PS 同一 locator、gate 及旧入口拒绝 | 每入口实际调用证据与同组路径/身份样例；未知根不 fallback |
| A.3 | 登记/退休/幂等与唯一提交基础 | 空 snapshot 可 null，但不能伪造来源、Ready、revision 或 lease 来通过 gate |
| A.4 | 聚焦回归、稳定快照与证据包 | 覆盖本文第 4 节，列出未实施后续消费者；无运行证据不宣称上线成功 |

这四步属于一个 A 任务的内部分工，不代表每步都开新一轮用户审批。若实现必须提前
改 B/C/D/E 才能保持现有实际用户路径可用，先交设计依赖冲突；不能改半条生产路径
后靠 fallback 或默认禁用功能收尾。隔离测试入口可明确构造测试上下文，不能让真实
Manager/MCP 被半接入的新协议接管，也不能声称未接消费者已完成全链路迁移。

## 4. 最小验证与停止规则

| 证据组 | 必要用例 | 记录 |
|---|---|---|
| 原始字节/契约 | invalid UTF-8/BOM/duplicate/case/未知字段、超限、null 与 exact 类型、SourceFact 原文摘要 | 测试文件、命令、退出码、实际断言。设计样例结果不能代替生产解析测试 |
| locator/gate | 同项目不同 contract 同根、外部根/错 binding/旧 epoch 拒绝、legacy fixed 混合布局 | 实际入口接入表、source/isolated 结果；拒绝不能误停健康后台 |
| 登记/提交 | 同内容幂等、异内容拒绝、退休不复活、容量满保留终态空间、提交后才回复 | 临时合成项目、fake producer/受控 clock；不能读真实 runtime 或启动 Provider |
| 故障/晚到 | 准备/替换/内存指针各点注入、owner 失效、结果不明、旧回调 | 明确 mock fault 与真实 Windows 故障的区别，不自动重试或第二 writer |
| 紧邻回归 | 对修改的启动/Bridge/wrapper/PS 入口做既有测试的纯隔离部分 | 先审测试副作用，禁止一键执行可能安装、启动 Unity/Provider、触及消费者的全套脚本 |

C# 若不能在现有环境编译，明确 CSHARP_COMPILE_NOT_RUN；不能将 regex/static checks
称编译通过。需要 Unity 才能验证的实际路径留独立人工 gate，不自行起 Editor/BatchMode。
Node/PS 的具体测试命令在实施时针对最终改动填写；不能把尚未存在的新测试写成已运行。

源码或隔离证据出现正常用户路径损坏、配置风险、外部进程误停风险、违反冻结职责，
立即停止扩大实现并交还用户。未知字段/锁冲突等预期拒绝用例属于测试成功条件；
仅用例实际行为与预期不符才算本轮异常，不因测试故意输入无效数据就停止全部验证。

## 5. 稳定交付和审核

最终提供 Baseline/最终内容 SHA、实际文件清单、入口调用图、命令/结果、未运行项与
延期决定；无提交授权时使用内容摘要标识稳定快照，不创建 commit/push。
开发停止写入后再进入只读审核，findings 一次性返回用户；审核不直接向 Coder
追加修复。获准修复后复审只检查原 finding 和紧邻回归，约定条件满足即停止。

本卡完成是“可审阅实施范围”，不是实现/发布成功。Unity/runtime、MCP/consumer、
真实 crash、性能、Package 导出与人工发布全部保持独立 gate。

## 6. 本批设计准备关闭记录

R1–R3、消息字段、子预算已获用户确认；journal 60/60 与协议 65/65 均为离线设计
用例符合预期，ECMA checks 另记。工作范围、顺序、稳定快照和 source/isolated 验收
已可审阅。下一门槛是明确实施授权及开工时基线复核，不要求实现前提交运行 PASS。
真实远端控制、归档/回退、B/C/D/E 功能和 Unity/MCP 人工验收保持各自 gate，
不因为本卡可执行而自动扩大。
