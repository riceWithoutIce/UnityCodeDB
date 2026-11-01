# D1 adapter、endpoint与证明归属

状态：`CURRENT_SEAMS_VERIFIED / REAL_ADAPTERS_NOT_IMPLEMENTED / DESIGN_INPUT`。
相对路径均基于com.rice.ai-codedb；仅源码映射，不读取真实runtime或token。

| 实际seam | 谁提供可信事实/能力 | 必须绑定/核对 | 当前缺口与验收 |
|---|---|---|---|
| SessionAuthority.create bootstrap.verifyExecution | 实际业务operation owner，宿主装配 | 当前project/binding、完整admission、业务执行资格 | D0为合成回执；真实journal准入及owner职责须P-2映射 |
| verifyProducer；register/acceptSource | 已认证、当前admission下的Coordinator/observation/operation producer通道 | exact document、项目/owner/登记任期与来源版本 | 新控制endpoint认证不能代替producer登记；旧sanitizeStatus不是新source |
| verifyRetirement | 原producer/业务owner的实际安全收尾证据 | 业务owner内部 admission 记录、当前项目/binding、未settle及退出事实 | 该 admission 记录不是 transport 字段或 reserve API；不能以detach/kill0/目录存在证明已退出；E迁移与D1收尾不能混用 |
| verifyInternalEvent | 经认证的事实owner | exact event与当前身份，原证据时间与版本 | 不从Manager读取行为制造事实，不用旧state补当前Ready |
| verifySessionEvent | 真实宿主的Editor资格/lifecycle控制能力 | exact已捕获event+opaque challenge、当前binding/commit、原lease/drain窗口 | controlEvidence对象只是本地能力seam，真实来源与认证需P-1 |
| WorkAdmission.adapters.authenticate | 新宿主credential issuer/verifier | 完整request/challenge/principal/scopes、Editor/MCP身份与原资格 | principal对象、UUID、PID或持有普通MCP凭据不证明Editor；首Editor引导未定 |
| authenticateViewer | 同一issuer给Manager查看能力 | C的exact request/challenge/current binding | 不给Editor资格，不启动后台；transport与C共用项目预算 |
| authorize | 实际route权限裁决者 | 每个加入/重放调用者的request/principal/challenge | 不能因为共享flight已授权就跳过其他调用者；route.scope需真实业务映射 |
| execute | 真实Coordinator/Provider/operation owner | operation/request/challenge/result；mutation另含真实journal_ref与当前阶段许可 | wrapper codedb_find等不与query.references/symbols同名等价；未实现路由不造成功结果 |
| stop | 只收尾自己业务与自己拥有进程的owner | drain_id/current identity/challenge、service_quiesced及journal_refs | quiescence与进程exit分开；跨进程原deadline未证不开放远端副作用 |

## 发现与凭据

新endpoint不写进冻结snapshot、source、publication、owner-record作为额外字段。
若采用独立发现记录，其schema、签发者、所有权、credential可见性和持久化/撤销规则
须P-1单独形成exact工件。普通read只消费当前新owner已认证发现结果，不扫描旧根。
同一个token不让client任意选role；旧pipe/state/token只作历史，不是正常候选。

## 计时与执行域

| 域 | 当前已证明 | 未证明/限制 |
|---|---|---|
| authority/WorkAdmission/lifecycle本地进程 | performance.now原deadline、队列/取消/回执围栏，经D0隔离验收 | 真实宿主与Editor的lease期限如何产生与校验未接 |
| publication worker thread | 现有owner围栏、单writer与提交超时证据 | 不代表子进程或Unity可用同一performance.now起点 |
| Editor/C# client | 旧实现具后台pipe请求路径，仓库profile/官方API资料可查 | 未验证新client Mono兼容、角色身份及跨域期限，不能发送自报时间当可信凭据 |
| Coordinator/Provider/业务子进程 | 旧代码存在查询pipe调用与存活检查 | 不证明新owner认证、原grant截止、journal安全收尾、实际退出 |

进程exit证据需来自创建并持续持有该进程身份/句柄的owner及实际exit观察，不能以
数字PID未命中、管道断开或ServiceStopped替代。已有外部进程不因D1成为可终止对象。
具体原deadline方案未选定；R1仍保持封闭，不通过收包后重新授时绕过。

## 资源与分发域

26个D0策略字段保留明确实验/产品区别。宿主还须列出连接/握手/帧/发送积压/扫描与
heartbeat/持久history的计数字节和时间预算，明确是否进入同一项目账本或被同一总
策略约束，防止transport另有不计量队列。含身份封装的帧长度不能把64KiB业务正文
连同header硬塞进同一个64KiB上限，须明确两个层级的最大编码长度及产品测量依据。

Node目标、C# API profile、payload构建/安装与受控工程引用分别验真。新依赖或平台
能力未采用；官方资料只证明API存在，不等于Mono运行、权限、分发或退出验收PASS。
