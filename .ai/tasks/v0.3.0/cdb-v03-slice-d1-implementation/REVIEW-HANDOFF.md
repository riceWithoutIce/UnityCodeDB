# D1 首轮只读宿主稳定审核交接

Coder 已停止全部写入。此交接用于父会话验真后独立只读审核，仅覆盖本轮4个新增源码/测试及明确的表示细节，不重新审计A/B/C/D0。

Checkout：G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission。
Base/Head：52cf9bc8bfc82fb48f972abbf8987db110035171，未提交working-tree snapshot。

稳定清单：SOURCE-SNAPSHOT.json（24源码）、EVIDENCE-MANIFEST.json（8原始输出/固定输入）、PREPARATION-SNAPSHOT.json（24准备输入）。确切hash与证据类别见RESULT.md、VALIDATION-RESULT.json。原D0 20源码与1028证据未改，见D0-INTEGRITY.json。

审核核心：

1. 主机/角色身份与exact字段、唯一握手HMAC对象、current binding/endpoint/session/replay隔离；Viewer/MCP不能自选Editor权限。
2. 同一真实SnapshotChannel/authority ledger装配，读取不触发业务，完整冻结错误和strict snapshot正向分支保持分离。
3. 非串行next与同连接read/unsubscribe/detach，独立active/wait，有限receive/send帧字节与原期限；取消和socketclose不提前释放未settle工作，发送首错不继续排队帧。
4. 只读方法外能力明确不可用，无旧入口改动、真实lease、副作用或runtime成功冒充。

允许读取并复算固定向量，必要时重跑两份无落盘/无IPC离线测试。它们只读取已清单化固定工件，没有listen/connect、worker或运行目标创建。不得运行未来实际IPC harness、启动Unity/MCP/Provider或新建工程。

源/离线PASS与真实IPC、Node/.NET、Unity/R1/产品测量/发布均分开。审核finding一次性返回用户，不向Coder即时追加修复；本轮不自动扩审或开启runtime。
