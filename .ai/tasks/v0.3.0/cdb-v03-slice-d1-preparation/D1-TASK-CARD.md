# D1 具体任务卡：宿主、真实适配与产品策略验收

状态：`CONCRETE_DELIVERY_CARD / FIVE_PRINCIPLES_FROZEN / TECHNICAL_ENTRY_NOT_READY`。
日期：2026-10-30。用户已批准形成本卡；未批准源码实现、传输/时钟POC或实机运行。
实施前须解决第3节精确前置，不能把本卡的后置门槛理解为已通过。

## 1. 固定输入与最终完成判据

Checkout：`G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission`。
分支`codex/install-quarantine-admission`，HEAD`52cf9bc8bfc82fb48f972abbf8987db110035171`。
D0当前SOURCE-SNAPSHOT20文件集合
`fb293ac5139233056ea122eca8eb88126e4df6454ffed26d417feaeec7374c25`，
EVIDENCE-MANIFEST1028文件集合
`ba9fd054805426d352c97b72e1923e0a41107069ef0297a4e10c1d92e7924c37`。
本轮准备再次逐文件/集合匹配；D0审核已结束，不重新全面审计或自动修复。

完整D1交付需在可归属的真实调用链上证明：同项目一个authority/Coordinator/Provider，
真实Editor资格、两个MCP使用会话及Manager观察边界、共享工作/取消隔离、有界过载，
真实journal与阶段许可、Editor离线drain/恢复、远端原deadline和自身进程退出；
由固定工作量测量冻结产品容量/字节/history与日常drain/恢复/heartbeat/scan策略。
部分完成必须分项报告，不能用一个总PASS覆盖未接业务或未验证的退出。

真实普通消费者入口仍由A统一切换门槛约束。D1受控宿主在明确隔离目标上验证；
不把并行新旧owner放入同一测试项目，不靠feature flag或读取失败fallback接管旧入口。

## 2. 阶段顺序与交付物

| 阶段 | 具体工作 | 完成工件/证据 | 尚不能宣称 |
|---|---|---|---|
| 宿主与契约准备（当前下一步） | 定稿本卡第3节，明确endpoint/凭据/角色、全部adapter、进程/时钟与业务映射，验证分发和目标数据隔离 | exact控制契约、credential/endpoint生命周期、adapter调用图、受控目标/停止与回收卡、技术门槛表 | 真实认证/Unity兼容/接入已完成 |
| 有界传输与宿主验证 | 技术门槛闭合并获具体操作授权后，用新身份接入同一实际SessionAuthority/WorkAdmission/C通道；跨Node/C#检验消息、授权、背压和断连 | 真正IPC原始收发、拒绝/计量/超时证据；独立稳定快照审核 | 控制台C#或合成Editor角色等于真实Unity资格，transport通过等于业务通过 |
| 真实业务与生命周期接入 | 在受控目标接真实Editor/Coordinator/Provider及operation owner；逐条接通query/observation/mutation、验证journal/preflight与安全收尾 | 完整调用归因、复用同一重资源、业务结果与journal/阶段回执、lease失效与恢复、原期限/退出证明 | 未接通的mutation已完成；service stopped等于OS退出 |
| 固定工作量测量及产品冻结 | 固定项目/索引/查询集/并发/时间/重复数，采集资源及尾延迟，覆盖过载、断连、未settle和发送积压 | 原始样本、负载与环境清单、各限额建议和余量依据、预算边界拒绝；产品策略单独确认 | fixture或旧链测量自动成为产品值，有限测量等于任意负载SLA |

每个阶段形成具体文件和操作清单才请求执行；阶段一的设计准备可在本次文档授权内
继续收敛。不把所有D1未知项塞入一个实现agent，或让Coder自行选择凭据/时钟安全模型。

## 3. 当前三个精确实施前置

### P-1 新endpoint发现与角色凭据引导

现有四份wire schema没有提供新transport endpoint/角色credential引导契约；旧state的
pipe_name/auth_token不能当新身份成功依据。需要单独命名的exact宿主控制工件，明确：

- 哪个owner在取得新项目ownership后创建endpoint，发布/消费发现记录及撤销它。
- 首个真实Editor、后续MCP、查看者各自如何获得且只获得对应身份/权限；不能允许
  同一通用token的持有者自行声明Editor角色，也不能凭PID/UUID/管道名称认证。
- 项目/完整binding/owner/principal/角色与producer登记的关联；签发、保管、轮换、
  旧owner拒绝、断连及重启失效规则；凭据不写日志、snapshot或命令行诊断。
- 信任范围和攻击者边界要明示，不凭“本机”宣称阻止同用户任意进程冒充Editor。
- 所有连接、认证、帧长度、待发送计数/字节、未settle和关闭资源计入显式有限预算。

完成判据：输入/回执/错误与上限表可解析且跨语言一致；凭据路径与发布目录合乎
单一locator，不扩Frozen snapshot/source/publication/owner-record字段；若无法满足，
提交精确契约修订供用户集中决定。此项未定稿，不向实施卡填虚假的“可信authenticate”。

### P-2 真业务owner映射与远端原deadline

现有wrapper路由codedb_find/search/text_search/read/context与D0的query.find/
references/symbols不是一一同名，不能靠改名宣称适配完成。各route须明确真实执行入口、
canonical payload/result、权限域、source/journal关联、取消后实际settlement与副作用边界。
缺少真实实现的route标NOT_IMPLEMENTED并禁止开放，不伪造空结果或成功。

D0内的performance.now期限不能原样给另一个进程使用。Editor发来的时间、lease文件UTC、
接收时刻和remaining_ms均不能替代原operation owner的单调期限。须先画出每条调用链
由谁计时、哪个进程做副作用/stop、已有工作如何继承原截止；R1依旧封闭。
若采用公共单调时钟域/新平台能力，另给官方资料、域/重启边界、契约差异与有界技术验证；
不能由Coder默认为任何Windows API可用。未闭合前，不开放相关远端mutation/drain权限。

### P-3 受控目标与分发、运行操作卡

已知package声明Unity2022.3，仓库UnityValidationProject为2022.3.47f1；D0 Node运行
证据为v24.14.1。官方文档确认Node Windows IPC/.NET named pipe/API profile存在，
不证明当前Unity Mono的取消、关闭、权限和分发行为。需实际装配清单和受控验证路径。

具体目标须记录绝对路径、项目身份、Unity/Node/Package候选及其hash、是否已有owner/
control material、谁启动/退出。推荐独立task-owned新鲜目标，避免A fresh-only拒绝旧根；
最终路径、创建/复制/索引/启动动作及数据大小必须在后续操作卡列清才执行。
不能默认复用Test7/Test8或依赖历史“Unity已关闭”。目标已有不明状态立即停止。

## 4. 宿主和适配职责

详见ADAPTER-AND-GATE-MAP.md。宿主只负责装配、经过认证的能力和受控资源，不接管
Coordinator事实、集成检查结论、journal业务语义或另造snapshot发布者。
传输仅做解析/认证/路由/有限发送；读取不启动观察或维护，Manager不维持后台。
首个有效Editor仍是第一版服务资格来源；MCP/查看者不能续命或撤销不可逆退休。

## 5. 候选文件与允许边界

当前只写本准备目录。未来源码阶段的候选职责文件（并非现在创建）：

- Tools~/codedb-session-host.mjs：装配现有authority/WorkAdmission；不重实现调度。
- Tools~/codedb-session-transport.mjs：新控制协议的有限IPC边界；不解释业务成功。
- Tools~/codedb-session-host-contract.mjs：独立exact宿主控制契约，P-1通过后定稿。
- 独立host/transport/真实业务adapter模块与专用Tests~，文件清单在P-2后按实际owner拆分，
  不先创建一个处理所有业务与身份的万能adapter。
- C#验证client先在专用验证目录与脚本内；是否需要package内新client及哪些Editor入口
  待P-3明确。此卡不授权修改旧Bridge/Manager/EditorLifecycle普通路径。
- 现有A–D0模块仅在具体新需求需要时改有限seam；修改前列原行为及保留回归，schema/
  projector语义变更另报。禁止直接改旧Supervisor/wrapper/生成payload来绕过统一门槛。

既有未跟踪源码、D0 manifests/历史证据原样保留。真实journal/producer/source适配若需
改既有业务owner，先提供精确文件/函数和调用差异，不把当前候选清单当无限修改授权。
不提交、推送、打包、写看板；E的旧根归档/迁移/退出独立授权。

## 6. 最小验收矩阵与停止条件

| 范围 | 必须验证 |
|---|---|
| 身份/来源 | 新身份成功；旧token/owner、错项目、伪造角色、未登记或退休producer拒绝；只拒绝当前请求 |
| 传输与资源 | 帧/连接/认证/发送字节及队列N/N+1；慢peer/半包/取消/断连仍有限；未settle不释放；快照读取不调用业务 |
| 共享业务 | 两MCP+一真实Editor+Manager观察同项目，一套重资源；等价工作一次；各调用者独立授权、取消/超时不串结果 |
| operation | 同key原工作、冲突拒绝、原revision和payload；真实journal/preflight逐阶段核对，失败/重启不重放已完成副作用 |
| 生命周期 | Editor最后失效闭合新work；原窗口显式恢复和当前新源；不可逆停止/故障/终态优先；旧Ready/preflight不复活 |
| deadline/退出 | 排队/在途/恢复不续期，证明远端遵循原owner截止；service quiescence与自己持有的进程退出分别记录；超时保留不确定占用 |
| 产品测量 | 固定工作集/环境/基线、额定/超载/断连/滞留；进程数/内存/吞吐/尾延迟/字节/队列/history与预算依据 |

每阶段只执行其已接通、授权的行。真实进程不启动前不能宣称相关行PASS；过滤回归
明确SKIPPED，源/隔离、独立审核、Unity/消费者、性能和发布各自记账。

首个异常停止该操作批次，保留日志/原身份/快照/占用；不自动重试、换owner、重建
Provider或fallback。身份/原deadline/退出不明不继续副作用，不kill外部Unity/MCP。
后续恢复用新具体操作卡，不能因测试方便删控制根或覆写旧失败证据。

## 7. 稳定交付与当前结论

获具体源码执行授权后，沿用唯一Coder → 停全部写入/稳定清单 → 父会话验真 →
独立只读Verifier。审核一次返回用户，无自动修复或扩审。现在不派发agent。

**本卡已达到准备工作可执行标准，未达到生产源码/实机操作可直接开工标准。**
下一步只读收敛P-1/P-2/P-3的exact工件与候选方案，再给一次集中技术/操作决策；
五项原则不重问。实际管道/时钟POC和Unity运行需要具体范围与授权，不以本卡绕过。

## 8. 本轮收敛进展

用户已回复“同意”，授权继续收敛三个前置。现已形成endpoint/credential、业务/时钟、
受控目标三份具体候选，并汇总CONCRETE-DECISIONS.md的C1–C4供集中决策。
用户已回答“C1–C4 按建议整体确认（推荐）”，新增信任边界、真实route修订、技术
研究路径与目标原则已冻结，不改写已获批五项。
官方QPC/.NET/Node/Unity SessionState资料已读，仍为文档/上游源码证据，不是运行PASS。
P-1/P-2/P-3尚未整体关闭；不据“候选已写完”宣称源码/实机实施已就绪。

具体后续工件已形成：HOST-CONTROL-EXACT-DRAFT.md及机器字段登记表、
ROUTE-INPUT-RESULT-DRAFT.md、IPC-VALIDATION-OPERATION-CARD.md。
当前为可集中review的细节草案。宿主通过一次work.submit进入唯一WorkAdmission owner；
原deadline/retention桥接仍是后续真实业务seam，尚未存在于D0源码，不在首个传输验证中
偷做真实业务，也不引入transport reserve API。
