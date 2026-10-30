# 旧 authority 退出、扫描与归档预算（已冻结）

状态：`MIGRATION_POLICY_BUDGET_FROZEN / NOT_MEASURED / NOT_IMPLEMENTED`。

本文件细化主设计第 27 节及迁移入口草稿的剩余事项，已于 2026-10-29 获用户“同意 继续”确认。数值为设计预算，
尚未测量，也不授权扫描真实 runtime、取锁、stop/kill、归档、修改 Package 或 Test8。
当前源码与目标入口以 `control-root.entry-map.json` 的 20 个锚点/文件摘要为基线。

## 1. 同路径 fixed legacy 的前置规则

以下行为已冻结：

- 识别完整文件 schema 与 ownership，不根据 control/supervisor 路径本身判断新旧。
  旧锁占用、混合布局、退出或归属无法证明时，拒绝新启动，保留原物。
- 旧 fixed authority 占用同一把项目锁时，新入口保持只读冲突结果，由旧 authority
  先通过其已有受控退出流程释放。没有新项目锁 ownership 前不越权停进程、改锁或搬文件；
  旧锁不会因为新版本号更高、PID 查不到或文件较旧就被强制删除。
- 获得新 ownership 并验证旧来源退出后，只处理明确列入清单的旧 authority 文件。
  不 rename/delete 整个 control/supervisor 目录，不移动新锁、owner-record、publication
  或 staging。未知项保留并拒绝推进，不能为让目录“干净”扩展删除范围。
- 操作 journal、active/rollback 与有效 lease 保护资料由其原 owner 处理，不因 migration
  可以清理其他文件而自动获准归档/删除。若同路径布局必须先处置这些资料才能安全
  转换，则显式返回未满足的前置条件，等待对应 owner 的受控收尾。

这些规则不增加旧格式的普通运行支持。契约根旧路径仍只在显式迁移中分类；正常
Attach、ReadSnapshot、query 和 source revision 不向旧路径兜底。

## 2. 有限预算（已冻结）

当前源码依据：materialize-codedb-host-payload.ps1 的
Get-RemoveIntegrationNamespaceInventory 对旧 state/lock/error 各限制 256 KiB、
events 限制 4 MiB，拒绝未知项/重定向/未收尾 ownership；C# MigrationStore 的
MaximumEvidenceBytes 为 256 KiB。这些是现有文件格式的边界，不是迁移性能测量。

| 项目 | 已冻结硬上限 | 含义 |
|---|---|---|
| 每项目同次迁移的旧 authority 根 | 8 个 | contract 旧根与 fixed legacy 合计；第 9 个触发拒绝 |
| 枚举的目录项总数 | 512 个，另允许 1 个超限探针 | 包括 contract id/version、候选 namespace、其已审阅子目录项；不按每层重置额度 |
| 待归档普通文件 | 128 个 | 只计已验证归属且获准移出的旧 authority 文件；第 129 个触发拒绝 |
| 单个旧文件 | 最多 4 MiB | 还必须满足已识别旧格式更严格的限制，例如 state/lock 的 256 KiB，不能一律放宽为 4 MiB |
| 同次源文件大小合计 | 32 MiB | 按冻结清单的源文件尺寸求和；源身份/尺寸/摘要变化即停止，不自动重新规划 |
| 只读 inventory 阶段 | 最多 5000 ms | 包含枚举、格式/身份/归属检查与源摘要，受同次总 deadline 限制 |
| 同次扫描、受控收尾与归档 | 总逻辑预算 20000 ms | 从本次迁移准入起算，父 operation deadline 更早则取更早；阶段推进不重新计时 |
| 单个源文件的处理 | inventory、复制、目标校验、源复核各最多一轮 | 每轮受原时间/字节额度限制，失败不自动 retry，复制不跟随 reparse |
| archive 目录 | 每项目最多 1 份，含准备中/失败/已完成 | 不为每次重试创建新目录，不覆盖已保留证据 |
| archive payload | 最多 32 MiB | 与冻结源清单一一对应，不附带整个 runtime 或业务目录 |
| 迁移 journal / 其准备文件 / 失败诊断 | 分别最多 256 KiB / 256 KiB / 4 KiB，各 1 份 | journal 记录有界清单、身份、摘要与阶段；组合自身也须通过大小限制 |
| archive 目录总量 | 最多 33 MiB | payload 加 journal、准备文件和诊断，共同计量，不能另开无界 sidecar/log |

目录遍历仅走固定 control/contracts/<id>/v<version>/supervisor 形状与同路径 fixed 根，
以及显式允许的有限记录子目录。每次发现目录项即累计，不能先全量 Get-ChildItem/
readdir/Sort 再判断 512 上限。不递归遍历 instances、generations、index、代码树或任意
子目录来“找全”记录。已识别但受保护的 journal/lease 不进入待移出文件集，不能以
有归档预算为由解除其保护；未知内容按前置规则拒绝。

4 个源处理轮次的 payload 读取量最大为 4×32=128 MiB；迁移 journal/诊断读写另受
固定文件额度与阶段数量约束，不能借此增添新的无界日志。预算检查须在准备完整清单
及对应目标空间后、首次归档副作用前完成；不边复制边发现清单超过限额。

总逻辑预算不是 Windows I/O 的硬实时返回保证。超时立即停止启动下一项文件操作，
在途结果不明时保留现场并拒绝成功，不能启第二迁移 writer、自动换 owner 或在迟到
回调中删除源文件。旧 owner 的具体 drain/stop 子预算继续在对应 slice 明确，并受
这次剩余总预算约束；20 秒不替代所有 Editor 生命周期的 drain 规则。

## 3. 归档与中断：一份清单、一份 journal

采用 control/authority-archive/<migration_id>/，migration_id 为 32 位小写 hex，
已完成结果保持只读，普通 locator 不搜索该目录。迁移 operation owner 持有业务
journal，Supervisor 只引用并发布实际结果；archive 不成为另一份 Ready/ownership 真相。

1. 先做有界只读 discovery，识别布局、身份、归属和保护引用，不提前冻结活跃源的
   文件 hash。contract 旧根在项目迁移锁仲裁下受控收尾；fixed 同锁保持冲突，由旧
   入口先退出。取得项目 ownership 不代表旧源退出前可启动新 Coordinator/Provider。
2. 项目 ownership 有效且旧来源稳定退出后完成最终 inventory，冻结相对路径、
   schema/归属、尺寸和摘要；discovery+inventory 共同受 5 秒/512 项总额度限制，
   不重置。未知/超限/歧义拒绝；此后源变化仍停止。排他保留唯一 archive 并提交
   首份 migration journal 后才可复制 payload；同目录首提交前中断保留现场、不
   自动接管，目录已存在不覆盖、不换 id 绕限额。
3. 每个清单文件最多复制一次，以排他目标写入、flush，并验证目标尺寸/摘要匹配。
   校验通过后先在 migration journal 持久记录已获得的归档凭据。
4. 只有目标凭据已记录、源文件身份/尺寸/摘要复核未变、旧 owner 已退出且本次锁与
   deadline 仍有效，才允许处理该源文件的移出。源文件移出也须记录实际结果；不能
   仅凭目标文件存在就删源，更不能按同名或 PID 匹配处理未知文件。
5. 失败或结果不明保留同一 archive/journal，不自动再复制、不覆盖证据、不自动清空
   半成品，不恢复旧 authority。后续显式恢复必须重新验证原清单与阶段，只处理尚未
   完成的部分；每次恢复仍有独立有界准入，但不能把原失败请求静默变成新尝试。

archive/journal 目标完整性不等于新 authority 已 Ready。迁移结果、业务阶段和新
source/snapshot 成功分别遵守各自已冻结 gate；新来源仍重新准入/登记，不复用旧编号。

已有一份需保留的 archive 时，新迁移返回 BUSY；仅正常读取/运行无需再迁移时不受
此限制。证据的显式转存/归档管理留给后续受控维护，不让普通重试累积更多 archive，
也不把“满额”变成自动删除旧证据的理由。

## 4. 失败分类与检查边界

| 情况 | 已冻结行为 |
|---|---|
| 根数、条目数、文件数、聚合大小或 archive 容量满 | BUSY，首次移出前即拒绝；不删除资料腾空间 |
| 单个输入文件超过该格式或 4 MiB 上限 | 显式大小拒绝，原因列明有限路径/上限，不尝试宽松解码 |
| 同路径旧锁、重定向、未知内容、身份/归属歧义 | BINDING_CONFLICT 或既定迁移分类，不猜测、不覆盖锁 |
| deadline 到期、复制/flush/核对失败或结果不明 | migration operation 失败并保留 journal/证据；不宣称新后台启动失败或授权 kill |
| 已完成 archive 被重复请求 | 核对原操作身份与 journal，幂等返回原结果；不重新移动同一文件 |

迁移内部分类不扩展 wire 十个 error.code；operation 失败与错误 envelope 的映射
继续由所属入口使用已冻结协议表达。不会添加正常快照的 legacy_ready/fallback 字段。

后续隔离场景至少覆盖：8/9 根、512/513 项、128/129 文件、4 MiB 单项及格式更小
上限、32 MiB 聚合、只读扫描 5 秒与总 20 秒、同路径旧锁、未知/受保护资料、复制后
校验失败、journal 落盘前后中断、源变更、删除结果不明、迟到 I/O、已有 archive 的
幂等重发/新操作拒绝。这里未实际枚举或复制文件，不提供运行 PASS。

## 5. 收敛与实施准备

本组同路径前置规则、有限扫描/归档预算和复制验真后移出源文件已整体冻结。
迁移入口草稿与主设计同步引用本文件；Slice A 范围/依赖/实施前后证据集中见
`SLICE-A-IMPLEMENTATION-READINESS.md`。旧 owner 的详细收尾协议、迁移 journal 的
exact schema 与 deadline 时钟关联仍需补齐；这些是具体准备项，不再重开已确认预算。
本次冻结不授权生产迁移或实施。

迁移 journal 的精确字段与恢复候选现见 `MIGRATION-JOURNAL-CONTRACT-PROPOSAL.md`，
状态 `MIGRATION_JOURNAL_FROZEN`。该设计已确认，不改变本文件已确认的预算。
