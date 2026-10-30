# Slice A 证据与停止矩阵候选

状态：`EVIDENCE_STOP_MATRIX_FROZEN / NOT_IMPLEMENTED / NOT_RUN`。
日期：2026-10-30。本矩阵统一五项批量对齐事项允许声称的证据层级和停止条件，
不把设计样例、静态检查或人工验收互相替代。

## 1. 证据层级

| 层级 | 可证明内容 | 不可证明内容 |
|---|---|---|
| Design | 字段、状态、职责、边界和候选拒绝规则一致 | 生产 parser、真实调用链、运行时性能 |
| Source/isolated | 原始字节解析、身份/fencing、幂等、容量和迟到结果行为 | Unity Editor、MCP consumer 和实际磁盘故障 |
| Unity/runtime | Editor lease、Play/Edit、Manager 重开和 authority 生命周期 | 所有设备、性能和发布安全 |
| MCP/consumer | 多会话共享、query/refresh 路由和用户可见状态 | 未覆盖的 runtime/设备行为 |
| Performance | 在声明控制条件下的延迟、I/O 和资源数据 | 不同工作量或不同环境下的泛化 speedup |
| Release | 包、manifest、回退、安装/卸载和人工发布证据 | 未运行场景的安全结论 |

## 2. 按项目的最小证据与停止条件

| 项目 | 最小允许声称 | 首个异常即停止 |
|---|---|---|
| A1 journal | Design + Source/isolated：exact 字段、五阶段、意图先行、恢复不改原失败 | 重复/未知字段、journal 提交结果不明、清单或 receipt 不匹配、预算未预留 |
| A2 old owner | Design + Source/isolated：分类、受控请求、退出证据和不越权边界 | owner 身份不明、fixed 同锁、旧回调迟到、PID/锁证据不足、超时或结果不明 |
| A3 deadline/clock | Design + Source/isolated：剩余预算扣减、迟到结果丢弃、重启需新准入 | 不同进程比较裸单调时间、UTC 回拨延长期限、阶段重置、grant 配对失败 |
| A4 Slice A | Source/isolated：唯一根、单一 gate、旧任期无写权、提交后回复 | 任一入口 fallback、第二 writer、旧 owner 仍可发布、成功回复早于提交 |
| A5 evidence | Design：证据类与停止规则被每个切片引用 | 用未运行项宣称 PASS、Verifier 在不稳定快照上介入、finding 被开发任务直接吞掉 |

## 3. 统一失败交还

发生异常时，各项目必须保留当前 journal、owner/lock 证据和已完成阶段；失败响应只
说明真实操作终态，不把后台健康状态改成故障，不自动 kill 外部进程，不自动重试或
创建第二 archive。恢复必须由用户明确发起新 operation，并重新通过 identity、预算、
清单和在途 I/O 检查。

Verifier 只读复核稳定 Coder 快照，集中返回一次 findings。发现设计冲突时交还
User/Planner；不在审核过程中直接追加开发或扩大 Slice A。

## 4. 当前缺口

本矩阵已于 2026-10-30 按推荐冻结。具体测试命令、Windows 故障注入、Unity/MCP 操作、
性能控制条件和发布步骤须在各自实施任务卡中补齐；本文件不授权这些操作，也不声称
已有运行 PASS。
