# Preflight 有效时长与到期行为（已冻结）

状态：`PREFLIGHT_VALIDITY_FROZEN / NOT_MEASURED / IMPLEMENTATION_NOT_STARTED`。

来源字段、单次 operation 作用域、执行前 gate 和 journal 职责已冻结。2026-10-29 用户
已同意本文件的统一有效窗口及到期规则；保留原文件名用于已有引用。这是未测量的
设计预算，不授权生产实现、Unity/MCP 操作或 Test8 切换。

## 1. 四种维护动作统一窗口（已冻结）

| action | 结果最长有效窗口 | 用途 |
|---|---|---|
| install | 10000 ms | 本次操作首次业务副作用的执行准入 |
| repair | 10000 ms | 同上 |
| upgrade | 10000 ms | 同上 |
| uninstall | 10000 ms | 同上 |

这是一个统一的设计预算，没有动作耗时测量支持，不是“操作必须在 10 秒内完成”。
各动作仍执行不同的条件检查，不因时间相同而合并业务权限。窗口与 observation 的
检查周期、freshness、连接预算和 publication 提交预算各自独立，不互相借用。
第一版不增加按客户端传入或自动延长窗口的配置。

## 2. 检查与计时起点

- 操作先经当前 authority 的身份、lease、单 writer 与有限容量等基础准入，再等待
  对应执行机会；operation owner 在即将执行时做本次 preflight。不能为排队前的显示
  提前检查，更不能在 Manager Attach/ReadSnapshot 时检查。排队仍消耗父 operation
  自己的有界预算，不因开始检查而重置父 deadline。
- preflight.observed_at 是 owner 实际形成最终检查结论的原时间，不是 Supervisor
  接收、磁盘提交或前台显示时间。此前收集的必要输入必须仍然可验证；检查期间身份、
  lease 或关键输入已改变时，不能把早先输入包装为新的 Allowed。
- valid_until = min(observed_at + 10000 ms, 所属 operation 的原 deadline)。如果
  父 deadline 已到，直接结束本次尝试，不构造 valid_until<=observed_at 的结果。
  Allowed/Blocked 均保留实际原时间，不因接收、重发或发布续期。
- 生产者和 Supervisor 的运行时截止采用同机单调时钟的剩余预算；UTC 字段用于协议
  与审计，不能靠系统时钟回拨延长窗口。时间异常且无法验证剩余有效期时拒绝开始
  副作用，不以接收时间加 10 秒兜底。具体时钟关联机制须在实施卡和隔离场景落实。

## 3. 执行前：有效时间只是必要条件

首次业务副作用前必须同时满足：本 operation 的 Allowed、尚未到有效截止、当前
owner/binding/producer 任期正确、Editor lease 有效、期望结果 revision 相符、
journal 阶段和该动作必要条件仍成立。到截止时刻即视为过期；10 秒内也不能忽略条件变化。

Supervisor 只执行统一准入 gate，动作 owner 验证业务条件；前台不补做检查，也不把
显示的 Available 当成新操作的执行凭据。已有 operation 的幂等重发沿用原结果和
阶段，不用另一请求 id 重跑同次副作用。

## 4. 执行前到期与操作开始后

| 时点/条件 | 已冻结行为 |
|---|---|
| 首次副作用前到期 | 本次尝试 Failed，真实 journal 记未进入副作用及到期结果；OperationReason 使用既有 DEADLINE_EXCEEDED |
| preflight 原结论 Blocked | 不进入副作用；到期也不会自动变成 Allowed |
| 前台重读、窗口重开、普通幂等重发 | 不刷新 observed_at/valid_until，不自动重查 |
| 用户明确再次发起操作 | 新 operation、新 preflight、独立准入；仍受容量与单 writer 限制 |
| 已进入副作用阶段后 preflight 窗口到期 | 不因这一个时间条件中断、回滚或重做已经准入的原子阶段；按原 journal 与父预算继续受控执行 |
| 执行途中 lease/身份失效或 authority drain | 继续服从既定生命周期规则，只安全完成允许收尾的当前原子阶段，不以“曾经 Allowed”开始下一项副作用 |

第一版不在同次 operation 内自动重跑到期 preflight，不循环等待条件恢复，也不在
失败后自动创建新 operation。这样保留本次结果、deadline 和幂等边界，避免一次点击
衍生无限尝试。重新发起的操作不是简单重放旧失败请求。

10 秒窗口控制首次进入业务执行的时点。正常执行中的后续阶段继续按动作自己的
journal 阶段条件、父 deadline 和当前生命周期 gate 验证；窗口到期本身不要求重新跑
整份 preflight，不给后续阶段新增执行权限，也不延长父操作时限。

过期由 owner/调度事件显式形成失效事实并提交，快读不临时重算或执行检查。仅因
preflight 到期失去适用性的对应 capability 投影为 Stale，当前离线等更严格 gate
仍优先；保留真实结果版本/原时间作为证据，不自动将安装/配置整体 Ready 改掉。
终态结果也不能作为另一个新 operation 的 Allowed。旧业务记录按既定保护/移出规则保留。

## 5. 对齐后的工件与证据

本组规则已获用户确认，并同步 Source 草稿、主设计及工件计划。父 operation 的完整执行 deadline、
Editor drain 时间及详细业务阶段边界不在本轮新增数值，继续在对应操作切片前明确；
这里不能把 preflight 窗口或 1500 ms 提交预算当作它们的替代。

后续隔离场景应覆盖：排队后才检查、检查期间必要输入改变、收到时已经过期、恰好到
截止时刻、发布/重发不续期、父 deadline 更短、时钟回拨、到期未开始副作用、显式新
operation 重新检查，以及运行阶段超过 10 秒仍遵守原 journal/生命周期边界。
这些场景尚未运行；本文件不是性能、生产 parser 或 Unity 验收证据。
