# 迁移消息设计工件与冻结复核

状态：`DETAILS_FROZEN / DESIGN_PROTOCOL_CHECK_PASS / IMPLEMENTATION_NOT_AUTHORIZED`。
日期：2026-10-30。用户已确认 R1–R3、消息字段和子预算。旧 A2/A3、迁移步骤和
任务卡已显式同步，不保留两套同时有效的锁次序或退出成功定义。

## 1. 工件及检查结果

| 工件 | 内容/结果 |
|---|---|
| migration-protocol.schema.draft.json | Grant、DrainRequest、DrainStatus、ExitCheck、StageResult 及共享类型；9 个 exact 对象、56 处 local refs |
| migration-protocol.examples.json | 60 个完全合成文档、5 个数字预算模型；无真实身份/通道/进程 |
| migration-protocol.design-check.json | 65/65 符合预期：文档 22 接受/38 拒绝，模型 1 接受/4 拒绝；保存输入 SHA |
| migration-protocol.regex-check.json | 9 个不同 ECMA patterns 编译、4 个结束锚点通过；保存输入 SHA |
| build-migration-protocol-design-artifacts.py | 仅生成本目录 schema/样例，读取现有 Snapshot 通用定义 |
| check-migration-protocol-design-artifacts.py | 有限关键词/文档条件/预算数字检查，输出本目录报告 |
| check-migration-protocol-regex.mjs | ECMA 正则编译与结束锚点检查，输出本目录报告 |

覆盖字段 exact/null/state、grant 序号 1/1024/1025、十种 stage 的上限及 +1ms 拒绝、
grant 不超过 parent、request/grant 身份配对、ServiceStopped 不等同进程退出、退出
结论所需声明、迟到 timeout 可报告而迟到 Completed 被拒绝，以及结果序号/操作配对。

字段草稿中“entry_id 仅五个文件阶段”的数字与 exact enum 不符，已按同一已冻结
枚举改写为明确列举 Copy/TargetVerify/SourceVerify/Remove。没有新增第五种状态，
JournalCommit 仍为 entry_id=null；仅修正文案计数，不改变字段或职责。

## 2. 证据边界

本检查器只实现此草稿使用的有限 schema 关键词，不是完整标准 validator 或生产
strict JSON parser 认证。没有安装依赖。对象样例不是完整原始 wire 编码拒绝测试；
先前 journal 的重复字段/BOM 样例也不能替代各实际生产入口的原始字节验收。

数字模型只验证扣减与不授予 remote 权限的文档规则；“UTC 不续期”模型没有操作
真实墙钟，“remote grant 不授权”模型没有发送 IPC。模型与实现均未证明真正父子
进程的消息延迟、时钟可比性、进程退出或副作用停止。

ExitCheck 通过只表示字段自洽，不证明 evidence 真伪、原 PID 启动身份/锁/保护引用
真实有效；真实证据读取、containment、旧通道认证仍在对应实现前验证。
严格路径正则/局部文字检查不作 Windows 全部文件名/重定向认证。

R1 生效：A 中 grant 只做解析/模拟，真实远端收尾授权与期限 gate 不因 schema 通过
而开放。本批没有启动/停止进程、拿锁、枚举 runtime、执行 archive 复制/源移出或
启动 Unity/MCP。Windows I/O、crash、性能、消费者和发布验收均 NOT_RUN。

## 3. 实施卡剩余门槛

设计范围、R1–R3、exact 字段、子预算及本目录离线工件已完成本批约定，具体实施卡
见 `SLICE-A-IMPLEMENTATION-TASK-DRAFT.md`。下一门槛是明确的 Slice A 实施授权；
届时复核工作区基线与 dirty 状态，再由本会话在范围内执行，不自动派发 subagent。
未获授权前不改生产代码、不提交/打包或切换 Test8。
