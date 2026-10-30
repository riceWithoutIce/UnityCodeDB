# 旧 authority 受控收尾协议（已冻结）

状态：`OLD_OWNER_DRAIN_FROZEN / DETAILS_FROZEN / NOT_IMPLEMENTED / NOT_RUN`。
日期：2026-10-30。R1–R3、exact 消息与子预算已按用户确认同步；完整字段定义见
`MIGRATION-PROTOCOL-DETAILS-DRAFT.md`。本文件不授予生产控制权限。

## 1. 职责

| 参与者 | 唯一职责 |
|---|---|
| Migration operation owner | 维护迁移记录、提交受控请求、复核证据和决定停止；不任意 kill |
| Old authority owner | 认证自身原身份，执行自有工作 drain/stop，报告服务收尾声明 |
| Project supervisor gate | 仲裁项目 ownership 与准入，不代替旧 owner 停进程 |
| 内部只读 evidence reader | operation owner 内部函数，核对原终态、锁、启动身份与保护引用；不形成常驻服务 |
| 独立 Code Verifier | 仅审稳定 Coder 快照，不参与运行依赖或控制命令 |

## 2. 分类与锁次序

| 分类 | 允许处理 | 限制 |
|---|---|---|
| CURRENT_OWNER | contract 旧根先持项目迁移仲裁锁，再认证旧 owner 受控收尾 | 退出前不得启动新 Coordinator/Provider；不越权 kill |
| PROVABLY_STOPPED | 原终态、锁/owner、启动身份和路径完整配对后复核退出 | 不要求已退出进程再回复；PID 不存在、锁旧或超时均不能单独证明 |
| INCOMPATIBLE | 保留原物并拒绝 | 不猜测/宽松解析旧身份 |
| AMBIGUOUS | 保留原物，等待受控维护 | 不择一启动，不创建并行后台 |

fixed 同路径若仍占锁，只读返回冲突，由旧入口自身受控退出。新入口未取得项目
ownership 前不 stop/kill、改锁或搬文件；不得把新锁当旧锁证据移出。旧来源稳定
退出后才冻结最终 inventory，discovery/inventory 共享 5 秒和目录项总额度。
最终清单冻结后任何源变化仍停止，不能重新规划绕过。

## 3. 声明与退出证明分开

DrainRequest、DrainStatus、ExitCheck 采用细节工件第 3/4 节 exact 字段。旧 owner
最多声明 Accepted/Draining/ServiceStopped/Failed/Unknown；ServiceStopped 表示
其自有工作已收尾，不表示进程已退出，更不是迁移成功。

最终由内部 evidence reader 形成 VerifiedStopped/NotStopped/Unknown。只有原终态
可验证、原进程已退出、原锁已释放、保护引用已处理/排除且身份严格配对时，才可
VerifiedStopped。旧进程自报不能代替外部复核；不新增第二 authority 或常驻 verifier。
仅有文件路径/hash/PID 也不能授权操作。原布局的 identity evidence 使用原字节引用，
不为旧身份补一套伪造新 Binding 或 revision。

## 4. 预算与围栏

全部旧 owner drain 共享 8000ms，项目锁/退出复核共享 500ms，均包含在原 20000ms
总期限和父剩余期限内；不明结果每尝试最多一次 500ms 只读观测，包含所在窗口，
不是额外宽限，不发第二 stop。Windows I/O 可能迟到，不声称硬实时停止保证。

R1 约束：grant 只作解析/记录契约，不能凭其执行跨进程副作用。真实远端 drain 的
期限/授权 gate 尚未实现，必须在对应生命周期切片前关闭；Slice A 只验证解析与
隔离场景，不因消息定义已冻结而发送真实 stop。

旧 owner 的回调只能向 operation owner 提交适用的状态/证据，不直接写 migration
journal 或新 publication。失效 owner、过期操作和迟到结果无写权。

## 5. 归档前门槛与失败

项目 ownership/准入/父剩余期限有效；旧来源退出已被 VerifiedStopped；最终清单
在稳定退出后冻结；业务 journal、active/rollback、有效 lease 保护已核对；新锁、
owner-record、publication/staging 均不在旧资料清单。全部成立才允许后续归档执行。
归档本身仍属对应切片的独立授权和验收，不提前进入 A。

任一条件不明则保留现场、停止下一项副作用；不宣称迁移成功，不删锁、不覆盖证据、
不重做 mutation。真实平台 identity API、通道适配及进程/锁/故障恢复验证未运行。
