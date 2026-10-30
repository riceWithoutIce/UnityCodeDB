# 跨进程 deadline 与时钟关联（已冻结）

状态：`DEADLINE_CLOCK_FROZEN / DETAILS_FROZEN / NOT_IMPLEMENTED / NOT_RUN`。
日期：2026-10-30。字段、数值及 R1 以 `MIGRATION-PROTOCOL-DETAILS-DRAFT.md` 为准，
本文件同步移除过时草图中的独立 attempt_id 与成功误差宽限，不作为生产执行授权。

## 1. 唯一 deadline owner

每个 operation 只有其 owner 保存原单调准入点和截止。原期限取本动作冻结预算与
父剩余时间较小值，排队、接收、阶段切换和重发都不续期。UTC 仅用于真实记录，
不能因回拨、校时或时区变化增加预算。ReadSnapshot 不读磁盘或重算这些慢操作期限。

## 2. R1：剩余时长不是远端执行授权

只传 remaining_ms 再从收包起倒数，无法扣掉跨进程在途时间。BudgetGrant 是有界
记录/解析接口，不能单独授予跨进程副作用权限，不能宣称它证明所有远端新阶段
均在父截止前启动。Slice A 只做解析/模拟；真实文件副作用由同一 operation owner
及其本地单调时钟执行，远端 drain 完整 gate 在对应生命周期切片前关闭。

不为补这个缺口增加无限握手、猜测传输误差或 UTC 授权；不默认采用共享时钟 API。
若后续选择经验证的公共单调时钟域，另走平台证据和有限技术评估，不复活旧身份。

## 3. 消息与预算

BudgetGrant/StageResult 使用细节工件第 5 节 exact 字段。operation_id 唯一标识尝试，
不另造 attempt_id。每操作最多 1024 grants、同时最多一个有效 grant；同序号异
内容拒绝。文件五阶段才使用 entry_id，其余 null；声明/结果不得动态塞入成功数据。

每阶段先由 owner 查原 deadline/身份和所在窗口，预算向下取整不足 1ms 不准入。
本地结果报告不能替代父计时。Completed 必须 elapsed_ms 不超过 grant，且父期限/
owner/阶段仍适用；不设“记录误差”成功宽限。超时/Unknown 可以如实报告大于 grant
的耗时，不丢掉 I/O 迟到的事实。

同次总上限 20000ms；discovery/inventory 共计 5000ms，drain 8000ms，退出复核
500ms，归档窗口 6000ms，最终记录 500ms。单 journal 提交最多 200ms，取所在
窗口及原父剩余较小值；不明观测每尝试最多一次/500ms，包含原窗口与父期限。
这些是逻辑预算，不是硬实时或性能承诺；前阶段省时不抬高后阶段上限。

## 4. 失效、重启与恢复

旧结果按 operation_id/stage_id/entry_id/grant_sequence 及当前原身份严格配对。
操作失败、owner 失效、阶段已推进或 deadline 耗尽后，迟到结果仅作诊断，不能
写成功、推进 journal 或启动源移出。结果不明不发第二 stop、不启第二 writer。

owner 重启不能恢复旧单调起点。先证明旧 writer/在途 I/O 结束，再按已冻结 journal
规则关闭未决尝试并经显式恢复形成新 operation/admission；原失败终态不改写，
已完成副作用不重放。接收方丢失上下文不能自行推导期限。UTC 只说明观察记录时间，
不能单独证明超时或仍可执行。

## 5. 证据边界

原则、exact 字段和子预算已冻结；不因此宣称真实时钟、进程控制、Windows I/O、
崩溃恢复或性能已验收。Slice A 仅验证同一 owner 的 deadline 围栏及消息解析/隔离
场景，真实 Unity/MCP 生命周期和远端副作用授权仍留对应切片。
