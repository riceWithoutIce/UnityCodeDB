# 五项前置事项统一决策草案

状态：`BATCH_DECISION_FROZEN / RECOMMENDED_FREEZE_CONFIRMED / IMPLEMENTATION_NOT_AUTHORIZED`。
日期：2026-10-30。本文把 A1–A5 的候选收敛为一次确认的决策单；“推荐冻结”只表示
设计决定现已获用户确认，仍不授权生产实现。

## 1. 推荐一次冻结的共同原则

1. 项目级 authority、migration operation、old owner、journal 和 deadline 各有唯一
   职责；共享 binding/ownership 上下文不等于共享写权。
2. 任何旧身份、旧字段或旧 authority 都不作为普通运行 fallback；无法证明时退出、
   归档或停止。
3. 快照发布、迁移文件归档、业务 journal 和状态展示保持分离；任一结果不能替代
   另一结果的成功判据。
4. 失败或结果不明保留现场，不自动 retry、换 owner、删除证据或重做 mutation。
5. 证据按 Design、Source/isolated、Unity/runtime、MCP/consumer、Performance、
   Release 分层，未运行项不得升级为 PASS。

## 2. A1–A5 推荐决策

| 项目 | 推荐冻结决定 | 冻结后的直接结果 | 仍需实施时补齐 |
|---|---|---|---|
| A1 Journal | 单项目单 archive、单 journal；冻结 inventory；五阶段进度；复制/移出先写意图；显式恢复不改原失败 | 可判断中断后是否能继续，避免目标存在即误判成功、源消失即误删 | machine schema、生产 parser、真实崩溃恢复 |
| A2 Old owner | 旧 owner 自己执行 drain/stop；migration owner 只发起和验证；fixed 同锁时无新 ownership 不停、不搬、不改锁 | PID 消失、锁过期或心跳超时不能单独证明退出；未知即阻塞 | 收尾消息 exact schema、process identity API、子预算 |
| A3 Deadline/clock | operation owner 唯一持有单调 deadline；跨进程只传剩余预算；UTC 只记录；重启/恢复新 operation | 排队、阶段切换、UTC 回拨、重发不能延长期限；迟到结果无写权 | grant exact schema、误差边界、I/O 结果不明观测 |
| A4 Slice A | 只做严格解析、唯一 locator、authority gate、登记/提交围栏、历史入口隔离 | 可验证身份/fencing/提交边界，不改变 Manager/Unity/MCP 用户流程 | Coder 实现、稳定快照、source/isolated 验证 |
| A5 Evidence | 每项独立列证据层级；首个异常停止；Verifier 只审稳定快照；finding 一次返回 | 不用静态或人工结果替代其他门槛，不在审核中直接修复 | 具体测试命令、运行环境和发布检查 |

## 3. 依赖和停止边界

```text
A1 Journal
  ├─ A2 Old-owner drain
  └─ A3 Deadline/clock
          ↓
     A4 Slice A implementation
          ↓
     A5 evidence / stop verification
```

A2/A3 可以并行补协议，但两者引用 A1 的 operation、阶段和结果不明语义。A4 不得
复制 A2/A3 的未决细节，也不得为了打通调用链提前实现 B/C/D/E。A5 只统一证据和停止
判据，不把未运行场景变成通过。

如果 A2 无法证明旧 owner 已退出，A4 必须保持新 authority 未启动；如果 A3 无法
证明剩余预算或在途 I/O 已结束，A1/A4 必须停止下一项副作用。任何一个条件都不能
由 Manager、ReadSnapshot 或 UI 侧补探测绕过。

## 4. 推荐冻结后的工件状态

| 工件 | 推荐状态 |
|---|---|
| `MIGRATION-JOURNAL-CONTRACT-PROPOSAL.md` | `MIGRATION_JOURNAL_FROZEN / NOT_IMPLEMENTED` |
| `OLD-OWNER-DRAIN-PROTOCOL-PROPOSAL.md` | `OLD_OWNER_DRAIN_FROZEN / NOT_IMPLEMENTED` |
| `CROSS-PROCESS-DEADLINE-CLOCK-PROPOSAL.md` | `DEADLINE_CLOCK_FROZEN / NOT_IMPLEMENTED` |
| `SLICE-A-IMPLEMENTATION-READINESS.md` | `SCOPE_ALIGNED / IMPLEMENTATION_NOT_AUTHORIZED` |
| `SLICE-A-EVIDENCE-STOP-MATRIX.md` | `EVIDENCE_STOP_MATRIX_FROZEN / NOT_RUN` |

冻结后仍要补 machine schema/样例和实现任务卡；这些是工件完成，不是生产实现授权。

## 5. 反向检查：没有扩大兜底职责

- 没有新增通用 health source、第二 publication writer 或 legacy fallback。
- migration owner 没有获得任意进程终止权。
- deadline 协议没有把 UTC、子进程局部时钟或 UI 刷新时间变成全局裁决者。
- Slice A 没有吸收 Manager 展示、Fast Lane、多客户端配额、真实 archive/rollback。
- A5 没有把 Verifier 变成开发者，也没有把人工验收当作源码或隔离证据。

用户已于 2026-10-30 确认“按推荐整体冻结”。A1–A5 已冻结；机器工件、具体实施任务卡
和运行证据仍未完成，生产实现仍未授权。
