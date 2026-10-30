# 迁移 journal 设计工件与证据

状态：`DESIGN_DOCUMENT_CHECK_PASS / RUNTIME_NOT_RUN`。日期：2026-10-30。
字段依据 `MIGRATION-JOURNAL-CONTRACT-PROPOSAL.md` 的已冻结版本；新收尾/grant
细节在独立草案中，未混入本 schema，也未改动已冻结 journal 字段。

## 1. 工件

| 文件 | 职责 |
|---|---|
| migration-journal.schema.draft.json | journal、Attempt、Inventory、文件身份、两种 receipt 与进度的设计 schema |
| migration-journal.examples.json | 52 个合成文档/原始编码样例、8 对合成转换；没有真实路径访问 |
| migration-journal.design-check.json | 逐样例结果、10 个 exact 对象、44 处本地引用及输入 SHA-256 |
| migration-journal.regex-check.json | Node 编译 10 个不同 ECMA 正则、4 个结束锚点样例及输入摘要 |
| build-migration-journal-design-artifacts.py | 仅生成本目录 schema/样例，读取现有 Snapshot 共用定义 |
| check-migration-journal-design-artifacts.py | 仅使用草稿关键词检查和纯文档约束，输出本目录报告 |
| check-migration-journal-regex.mjs | 仅做 ECMA 正则检查，输出本目录报告 |

52 个文档中 13 个接受、39 个拒绝；8 对转换中 3 对接受、5 对拒绝。60/60 与预期一致。
接受是文档条件成立，不代表某份身份/准入/收尾证据真实可用。

## 2. 已检查与未检查

| 组 | 已检查的纯文档条件 | 仍未验证 |
|---|---|---|
| 编码/字段 | BOM、无效 UTF-8、重复/大小写冲突、多根、未知字段、bool revision、未配对 surrogate | 生产 parser 是否执行相同规则 |
| 数量/容量 | 8/9 根、128/129 文件、4 MiB 单项、旧格式 256 KiB、32 MiB 合计、journal 262144/262145 原字节、最长组合超限 | 实际磁盘空间预留、I/O 吞吐和 20 秒是否足够 |
| 身份/引用 | project/migration 配对、root id 配对、排序/唯一性、声明物理文件身份不重复 | 身份来自真实打开句柄、路径无 reparse、目录链未替换、old owner 已退出 |
| 路径 | 点段、ADS、常见 Windows 保留名、格式/布局配对、部分非法字符 | Windows 全部名称等价、大小写/物理别名、实际 containment。正则/局部检查不作完整文件系统认证 |
| 阶段 | 五阶段条件 receipt、尺寸/hash 配对、缺源确认含义、原失败与恢复成功并存 | 真实 copy/flush/remove、旧在途 I/O 已结束 |
| 转换 | 意图先行、阶段不倒退/跳级、journal 版本前进、原终态不可改、inventory 不重算 | 真实 writer 唯一、提交原子性、崩溃点恢复；并未穷举全部转换/恢复场景 |

contentSchema 仅为 JSON Schema 注释；脚本另行解析 inventory_json 原文本并检查其
摘要和结构。外层字节上限按实际样例原字节计（含空白）；ReasonText 检查 scalar 数
与 UTF-8 字节。Draft checker 只实现此 schema 使用的有限关键词，遇未知关键词拒绝。
当前运行环境未提供 jsonschema 库，未安装依赖；这不是完整标准 validator 认证。

128 个短路径样例仅证明对象形状/组合可容纳，不证明任意 record-N.json 已获旧格式
解码器的归档许可。格式 allowlist、保护引用和 ownership 必须在真实迁移 gate 检查。
转换对只表示提交记录之间允许的文档关系，不执行文件系统恢复，也不凭文档配对
允许跳过新 operation 准入或旧 I/O 关闭证明。

## 3. 复核边界

旧 Snapshot/Source/Publication schema、样例与其已有报告未修改；不重跑它们的检查。
新增脚本不读 runtime、不取锁、不起旧 owner、不启动 Unity/MCP，不提交或导出。
本目录既有绝对路径、SHA 与行号只是源码基线，不转换为真实消费者或发布证据。

协议修订 R1–R3 和子预算已单独确认冻结；本报告不证明实际执行，也不据此标记
整体运行验收通过或授权 Slice A 实施。
