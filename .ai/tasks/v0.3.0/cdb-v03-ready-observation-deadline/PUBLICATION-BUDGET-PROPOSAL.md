# Publication 容量与提交预算（已冻结）

状态：`PUBLICATION_LIMITS_FROZEN / NOT_MEASURED / NOT_RUNTIME_CONTRACT / IMPLEMENTATION_NOT_STARTED`。

本文件接续已冻结的唯一提交点、来源围栏、preflight 适用范围和 refresh terminal
事件。2026-10-29 用户已同意本组数值、附加记录大小约束和清理策略，包含 256 条
登记的 owner 任期上限及满额后拒绝新增、不自动重启的取舍。它们是已冻结的设计预算，
尚未成为当前产品常量，不授权生产实现、Unity/MCP 操作或 Test8 切换。
内容 schema 整体仍未冻结；保留原文件名用于已有引用。

## 1. 源码基线与设计预算的区别

核对 checkout HEAD：`3beb2c7ff35ce2159273a5f795b6f2e54ff427fb`。
`com.rice.ai-codedb/Tools~/codedb-project-supervisor.mjs` 当前有：

| 当前源码项 | 值 | 本草案如何使用 |
|---|---|---|
| MAX_MESSAGE_BYTES | 65536 bytes | 已冻结 wire 上限，继续使用 |
| MAX_STATE_BYTES | 262144 bytes | 旧 state 的读取限制，不当作新 publication 容量 |
| IPC_TIMEOUT_MS | 1500 ms | 当前 IPC 子预算，不据此声称磁盘提交已测为 1500 ms |
| OPERATION_RETENTION_LIMIT | 16 | 只作记录数量候选的参考，不证明新结构能容纳全部场景 |
| MAX_PENDING_MAINTENANCE_REQUESTS / MAX_PENDING_QUERY_REQUESTS | 1 / 16 | 旧入口基线，本轮不冻结 Slice D 配额 |
| ATOMIC_RENAME_RETRY_DELAYS_MS | 10/25/50/100/250/500 ms | 总退避 935 ms；不能把现有同步重试放进快读事件循环 |

现有 writeFdJson/writeJson 使用 UTF-8、flush 与同目录临时文件后 rename。这只是源码
机制证据，不是 Windows 原子替换、崩溃恢复、断电持久性或延迟测量证据。

## 2. 集中容量（已冻结）

计量作用域为单项目当前 authority/owner；不按 Manager 或 MCP 会话复制。所有字节
按实际提交编码后的 UTF-8 计算，含字段名、转义、分隔符及换行；编码器使用确定的紧凑
对象编码，不能靠修改 fact_json 的原始内层文本缩小结果。数量和字节限制同时满足。

| 对象 | 已冻结硬上限 | 规则 |
|---|---|---|
| publication-state.json | 4 MiB = 4194304 bytes | 包含全部登记、事实、内部记录和完整 snapshot |
| admissions | 256 条，含已消费/退休 | 同一 owner 的防重放记录；不能按超时清除 |
| registrations | 256 条，含退休 | 每 admission 最多一个任期；普通 reconnect 不新增 |
| 一个 admission 及其 registration 的编码合计 | 8 KiB = 8192 bytes | 为尚未登记的 admission 预留同样完整预算；路径等字段还须满足本身限制 |
| accepted_sources | 最多 18 条 | coordinator 1、共享 observation 1、operation 最多 16；每条最多 65536 bytes |
| accepted_observation | 0 或 1 条，最多 65536 bytes | 保存完整已接受 Completed SourceFact，独立于最新检查进度/失败 |
| operation_observations | 最多 16 条，每条最多 16 KiB | 含当前及需保留的终态引用；与 operation 来源逐一配对 |
| internal_facts | 合计最多 64 KiB | backend/editor/refresh 固定三个区块，无附加历史数组 |
| published_snapshot | null 或完整对象，最多 65536 bytes | 不把内部 4 MiB 限制透传到 wire |
| 根身份、元数据及容器开销 | 合计最多 64 KiB | 按完整编码减去上述条目计算，不另设任意扩展字段 |

按上述分项上限相加为 3801088 bytes（3.625 MiB），比总上限少 393216 bytes。
总量 gate 仍以实际完整编码为准；这只是静态容量核算，不是内存峰值或写入速度估计。
SourceFact 必须分别通过原 wire 上限及内嵌编码计量；不得把多重转义的实际开销漏算。

8 KiB/16 KiB 是记录组合的附加约束。单字段合法不代表任意最大字段组合都可接受，
例如合法的长 RecordRef 路径仍可能超过组合预算。单项请求/事实本身超限使用
`RESPONSE_TOO_LARGE`；项目剩余容量不足使用 `BUSY`。两者均不删除已有有效记录。

operation 的 16 条是当前 publication 投影限制，不是授权删除业务历史。仅当操作已经
终结、来源已退休、snapshot/当前 capability/恢复 gate 均不再引用，且业务 journal
与恢复证据仍安全保留时，才能在后续成功提交中移出当前 operation 投影。该事件不能
移除 admission/registration 围栏，也不能删除 journal、active/rollback 或 lease 保护数据。
不满足移出条件且满额时，拒绝新增 operation。完整历史/日志磁盘配额仍属 Slice D。

### 2.1 长期运行与满额行为

- 周期 observation 检查复用同一个共享 worker 的 producer 任期，每轮只产生新事实
  revision 和 refresh 检查 id，不按每轮检查创建新 producer admission/registration。
  Manager/MCP 重连、开关窗口也不新增这些记录。
- 真实 producer 替换和维护操作会消耗登记容量。256 是本 owner 的有限生命周期预算，
  不是“无限运行永不满”的承诺；第 257 次新增准入返回 BUSY，具体也可能先触及字节上限。
- 满额不影响合法幂等重发、现有来源更新、只读快照或安全退出；新操作不得挤掉有效
  围栏。后续事实更新仍须分别满足字节上限。
- 准入时为该记录、后续登记和 operation 的最大当前事实/引用预留预算，不能允许新
  记录挤占已有 operation 完成、来源退休和生命周期禁用更新所需空间。状态理由采用
  固定有界文本预算，不能到 drain 时才发现没有提交空间。
- 容量满不自动换 owner、不创建第二套后台、不删退休记录、不循环重试。正常结束旧
  authority、确认旧来源退出并建立新 owner 后，可按已冻结新 owner gate 使用新额度；
  满额本身不触发这一流程。第一版不引入跨 owner 的 tombstone 压缩/重放水位协议。

用户已接受这一取舍：持续在线时经历超过 256 次真正的生产者准入，可能需要安排正常
结束/重开服务；不能用自动重启掩盖满额。它与普通挂机刷新次数无关，若后续需要改变，
须显式修订登记压缩设计，不能静默删除防重放记录。

## 3. 准备文件、ownership 与失败证据

采用 authority 根内专用 `publication-staging/`，同卷且不允许重定向；唯一最终
提交文件仍为 `publication-state.json`。staging 文件永远不能晋升为恢复真相。

- 全项目同时最多 **1 个准备文件**，不是每客户端一个。名称为
  `publication-state.<owner_epoch>.<commit_revision>.<nonce>.tmp`，排他创建，最多 4 MiB。
  序列化与待写候选也只允许一个，不建立每请求一份的无界发布队列。
- 成功替换后准备文件自然消失。可以证明替换尚未发生且文件完全属于当前尝试时，
  先记录至多 4 KiB 的失败诊断再清理该准备文件；诊断仅保存 binding/commit/hash/
  阶段/有限错误，不复制整份事实或无界异常栈。
- staging 同时最多 1 份失败诊断。已有需保留诊断、准备文件无法清理，或替换结果不明，
  都阻止新的准备；不覆盖原证据，不因重试生成更多文件。显式证据归档/清理属于后续
  受控维护，不自动扩大本轮历史保留设计。
- ownership 必须联合校验项目锁、已验证 owner 记录、完整 binding、精确目标名及
  路径/文件身份。PID、文件名、mtime 或临时文件自报内容不能单独授权删除。
  上一 owner 遗留准备文件还须有已验证的旧 owner 退出和归属证据；没有则保留并拒绝写入。
- 枚举仅限该专用目录，最多检查 3 个目录项，遇到额外条目、子目录、重定向或无法确认
  归属的对象即停止准备并报告；不递归扫描或按通配符删除 control/runtime 其他内容。

普通 ReadSnapshot 不访问 staging、不做清理、不等待写入。此处封顶的是本机制创建的
文件；未知外部文件会阻止准备，不能宣称可以替用户清理所有外来磁盘占用。

## 4. 单次提交与结果不明的预算

已冻结：从捕获本次提交输入到完成唯一提交判定，**总逻辑预算 1500 ms**，单调时钟计时。
所属 observation/operation 剩余 deadline 更短时取更短者，不能另起一轮延长父尝试。

| 阶段 | 已冻结次数/上限 | 语义 |
|---|---|---|
| 组装/校验/编码、准备写入和 flush | 1 次准备，共用总预算 | 不为赶 deadline 省略身份、容量或 flush 检查 |
| 原子替换 | 首次 1 次；可证明未替换且属于可重试占用错误时最多再试 2 次 | 退避分别 25/75 ms；总次数不超过 3，不沿用旧 935 ms 同步退避 |
| 替换结果不明的核对 | 最多 1 次读取唯一提交文件，子预算最多 500 ms | 同时受原 1500 ms 和父剩余 deadline 约束，无剩余预算则不发起 |
| 核对读取量 | 最多 4194304 bytes + 1 byte 超限探针 | 不读临时文件或投影来“择新”恢复；不重复读取 |

核对必须严格验证全对象、当前 project/binding/owner、预期 commit revision 和本次
候选的完整内容摘要。同 revision 不同内容或未来 revision 不能当成功；匹配上次已知
完整提交仅证明本次没有得到成功凭据，不再重写本次或业务副作用。只能在仍有效的
当前 owner 和 deadline 内确认本次成功，之后才可发布指针/回复成功。

结果不明时立即关闭新事实接受与 mutation 准入。核对仍不明确、文件损坏或超时，
保持不可用，快读返回已冻结的 SNAPSHOT_UNAVAILABLE/BACKEND_UNAVAILABLE；它不授权
停健康 Provider 或重新执行业务操作。若明确保留的是上次提交，也须验证其安全性后
才能继续使用，不能把本次未接受的新事实当成已经提交。

Windows 文件系统调用可能超过预算且不能立即取消。1500/500 ms 是逻辑截止，不是
硬实时保证：实现必须把编码/磁盘工作隔离于快读事件循环；超时后不启动第二 writer，
也不能一边让迟到 rename 继续，一边宣称结果已确定。迟到 I/O 完成仍需由唯一 owner
围栏处理，不能恢复过期请求的成功响应或重新执行 mutation。若不能安全完成唯一提交
判定，就保持不可用，交给受控恢复；不自动换 owner 或杀进程“解决”不明确结果。

## 5. 下一步工件与验证范围

本组设计预算已获确认，尚未实现或运行测量，不能据此标记整组工件 DESIGN_READY。
接下来继续完成内容 exact schema、合法/非法实例、准入保留空间的静态核算和
control-root migration 入口表；这些仍是设计准备工件，不生成生产常量。各动作
preflight 的有效窗口已另在 `PREFLIGHT-VALIDITY-PROPOSAL.md` 冻结为最长 10000 ms，
不与 1500 ms 提交预算混用，也不替代父 operation 的完整执行期限。

实施后隔离验证至少覆盖：256/257 条边界、幂等重发不增记录、周期刷新不增登记、
operation 投影移出仍拒绝旧登记、长路径的组合字节拒绝、满额后终态/退休仍能提交、
准备/诊断数量边界、未知文件不误删、替换各中断点、一次核对超时和迟到 I/O 围栏。
快读不受 flush/重试阻塞需要实际并发场景证据；这里未运行这些验证。

Slice D 的客户端、查询并发、订阅、waiter 和完整历史磁盘配额，以及 Editor drain
时间继续留在各自切片前冻结。设计预算不能替代它们所需的受控测量。
