# Source / Publication 设计工件与语义拒绝矩阵

状态：`DESIGN_ARTIFACT_CHECK_PASS / RUNTIME_GATES_NOT_RUN / MIGRATION_POLICY_BUDGET_FROZEN`。

来源内容、Publication 结构、容量及 preflight 规则均已由用户确认。本文件记录设计
目录的可审阅工件与离线证据，不创建生产 contract 或修改 manifest，不接触真实项目
身份、实例、日志、journal 或进程。当前 checkout HEAD 为
`3beb2c7ff35ce2159273a5f795b6f2e54ff427fb`。

## 1. 工件对应关系

| 文件 | 内容 |
|---|---|
| source-content.schema.draft.json | Coordinator、Observation、Operation 内层 exact 字段、枚举和可表达的跨字段条件 |
| source-wire.schema.draft.json | SourceFact 外层、producer 登记请求和成功响应；错误响应继续使用已冻结 Snapshot error schema |
| publication-state.schema.draft.json | 13 字段根、准入/登记记录、事实及证据、三个内部区块、派生操作引用与完整正常 snapshot |
| source-publication.examples.json | 49 个完全合成的设计样例，包含结构和纯文档约束的独立预期 |
| source-publication.design-check.json | 离线检查结果、覆盖计数、静态容量核算及输入 SHA-256 |
| source-publication.regex-check.json | Node/ECMA 正则编译和绝对结束锚点检查结果及输入 SHA-256 |

每份 schema 独立使用本地 `$defs`，无外部引用或网络解析。公共 Snapshot 类型从已
冻结 `snapshot-wire.schema.draft.json` 复制并重命名引用，只复制可达定义，不修改
原文件。三个 schema 合计检查 47 处 exact object 定义和 245 处本地引用；这是跨文件
出现次数，不是 47 个不同业务对象。

fact_json 保留原内层文本。contentSchema/contentMediaType 是 JSON Schema 注释性
内容描述，不声称标准 validator 会自动解码文本、验证内部对象或计算摘要。运行 gate
必须另行执行严格解析、source_kind/kind 配对和原 UTF-8 字节 hash 校验。

## 2. 离线结果的范围

49/49 样例与预期一致：19 个通过文档约束，30 个拒绝。其中 16 个在字段/schema
层拒绝，另 14 个结构合法但违反摘要、身份、登记关系、引用、时间或投影一致性。

检查器只实现本草稿实际使用的关键字，遇到未支持关键字即停止审查；它不是完整
JSON Schema 2020-12 validator，也不是生产 JSON parser 或标准兼容性认证。
Python 的本地日期/正则检查与 Node 的 ECMA 正则检查分别记录；不将其合称真实客户端
兼容性验收。所有样例中的路径/哈希/身份仅为合成数据，禁止据此查找或连接项目。
RecordRef 的形状正则不等于 Windows 文件名合法性/文件系统 gate；其字符、实际规范
路径、重定向及 ownership 仍需受控路径验证，不能把正则通过当作可访问路径。

## 3. 样例中已核对的纯文档条件

| 条件组 | 接受样例 | 拒绝样例 |
|---|---|---|
| Coordinator 查询分路 | 正常双服务、adapter 显式 Disabled | provider Disabled、disabled adapter 却 Available、未知字段 |
| Observation 结果 | Running、Completed 全通过、真实否定结果、Failed | Running 夹带 evidence、Completed 无实际结论、结论与理由码不符 |
| Operation/preflight | 未检查、Blocked、Running 且本次 Allowed | 无检查就 Running、Blocked/Allowed 理由冲突、窗口超过 10 秒 |
| SourceFact | 原文本摘要正确且来源/内容匹配 | hash 错误、内层数组、来源 kind 错配、非 operation 却有 operation_id |
| 基础提交 | 无来源首份快照、尚无 snapshot、正常 Ready | 未知根字段、空嵌套 binding、超过登记数量、理由码跨区块 |
| 登记关系 | 有效 Consumed/Active、退休终态结果保留 | 重复 admission、Consumed 无登记、Retired 登记仍配 Consumed、来源任期无对应登记 |
| 证据与最新来源分开 | 新刷新失败保留旧有效证据、新否定替换旧 Ready、无关 Coordinator revision 推进保留原依据 | accepted_observation 却是 Running、新否定 evidence 仍投影 Ready |
| 索引及投影 | 退休 operation 终态索引、同次快照编号 | 索引 journal_ref 不同、backend 当前引用摘要不符、snapshot 区块版本不一致 |

“接受样例”仅指所列文档条件通过，不能证明实际检查输入真实、Producer 已认证、
lease 当前有效或历史 evidence 在实际运行中仍可用。历史 Coordinator 引用特意不与
最新 revision 强制相等；接收时的严格配对及必要条件失效仍需实际 gate 证明。

## 4. 运行语义拒绝矩阵（预期，未运行）

| 场景 | 预期行为 | 本轮证据 |
|---|---|---|
| wire BOM、无效 UTF-8、重复/大小写冲突字段、多根 JSON、超 64 KiB | 在宽松解析丢失信息前拒绝；不接受部分事实 | NOT_RUN；只有合成对象与部分内层文本检查 |
| 假冒 project/root、未经认证 producer、仅自报 PID/hash | 身份/准入 gate 拒绝，不签发任期或接受事实 | NOT_RUN；文档只检查字段配对 |
| 旧 owner、退休 producer、旧 revision 或同号异内容晚到 | 按既定围栏/版本规则拒绝，无启动或 mutation 副作用 | NOT_RUN；没有真实晚到消息或时序测试 |
| observation 结果初次接收时引用并非当前已接受 Coordinator | 拒绝本次结果，不能拿历史引用规则绕过首次严格配对 | NOT_RUN；需要真实接受时上下文 |
| 新 Coordinator 版本无关字段变化，其他有效条件不变 | 原 evidence 不仅因裸 revision 不等就失效，不改其原时间 | 纯文档样例通过；连续运行行为 NOT_RUN |
| 真正身份/任期/关键输入变化、后台故障、evidence 过期 | 统一 gate 关闭适用性，不能保留旧 Ready 冒充当前成功 | NOT_RUN；只检查合成否定结果与部分声明状态 |
| 路径重定向、外部 journal、摘要相同但业务阶段不符 | ownership/containment/journal owner 拒绝，不执行脚本或补阶段 | NOT_RUN；只审查合成相对路径和引用相等 |
| capability 声称可用却无适用 owner 结果、期望 revision 不符或查询路由需要不可用组件 | 当前动作 gate 拒绝，不用总体状态或其他动作的结果授权 | NOT_RUN；只检查部分 snapshot 声明与内部版本一致性 |
| preflight 父期限更短、执行前到期、时钟回拨、lease 消失 | 按已冻结期限与执行前 gate 拒绝；不重查、不重复副作用 | NOT_RUN；只核对文档时间窗口，单调时钟与执行 gate 未实现 |
| 满额时新准入、已有操作完成/退休 | 新准入 BUSY，保留已准入操作完成/退休所需空间 | 静态容量算术通过；真实预留执行 NOT_RUN |
| 写准备文件、flush、rename、内存指针更新间崩溃 | 只接受唯一完整提交；不晋升 temp、不从旧投影恢复 Ready | NOT_RUN |
| rename 结果不明、一次核对超时、迟到 I/O | 不回复过期成功、不启动第二 writer、不重做 mutation | NOT_RUN |
| 发布写入/flush 阻塞时并发 ReadSnapshot | 快读不被磁盘事件循环或慢队列阻塞 | NOT_RUN；无延迟或性能测量 |
| 新 owner 恢复旧 publication | 旧登记/snapshot 仅为历史，新任期重新形成当前事实 | NOT_RUN |

矩阵的分类名只用于设计说明，不扩展 wire 十个 error.code。实际错误映射和调用链
由后续实施卡完成；本轮不声称异常可以通过某个未实现 parser 正确返回。

## 5. 容量与剩余门槛

已冻结分项最大预算相加为 3801088 bytes，4 MiB 总量剩余 393216 bytes。离线报告
核对该算术；真实准入必须按已有记录/完整组合的最坏预算预留，而非只看当前短样例
占用。schema 数量上限不等于完成了运行时空间预留机制。迁移专用 archive 的单份/33 MiB
预算已另行冻结；其他磁盘历史配额仍属 Slice D。

生成脚本 `build-source-publication-design-artifacts.py` 只写同目录三份 schema 和样例；
检查脚本 `check-source-publication-design-artifacts.py` 只写本目录 design-check 报告；
`check-source-publication-regex.mjs` 只写本目录 regex-check 报告。未安装新依赖、未修改
生产文件、未提交或导出包，未运行 Unity/MCP。

本组已有可审阅结构与离线约束证据，control-root migration / entry map 也已形成
草稿，同路径旧布局规则及有限执行预算已冻结。Slice A 的剩余具体准备项见
`SLICE-A-IMPLEMENTATION-READINESS.md`，不将整个 Slice A 标记 DESIGN_READY。
实际调用链、运行 gate、并发、崩溃点及人工验收
仍属于实施后证据，不能拿离线样例替代。
