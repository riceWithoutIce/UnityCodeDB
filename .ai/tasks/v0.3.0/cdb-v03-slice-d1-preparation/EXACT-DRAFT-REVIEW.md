# D1 exact草案集中review

日期：2026-10-30。状态：`REVIEW_COMPLETE / 3_P1_2_P2 / USER_DISPOSITION_PENDING`。
本次为父会话的设计review，不是独立Verifier或源码实现审核。
用户“继续”承接上轮“集中review新增细节”，范围为宿主控制草案/机器字段表、route
输入结果表及首轮IPC操作卡。未修订被审草案、源码或运行配置；仅新增本报告和审核归因。

## 结论

职责方向仍符合C1–C4：角色能力分离、C只读已提交指针、真实业务owner判断结果、
单publisher、R1保持OPEN、独立目标/人工Unity边界明确。
**当前草案尚不能标为IMPLEMENTATION_READY。**以下三条P1影响已经写入契约的正常
路径，需用户决定修订；两条P2是职责收敛与exact工件闭合建议。未使用BLOCKER标签，
这不是已发布产品运行故障或对未授权真实环境缺证的追责。

## P1-01：共享执行id不能唯一标识当前会话的membership

位置：HOST-CONTROL-EXACT-DRAFT.md第92–98、114行；对照
Tools~/codedb-session-work-admission.mjs第266–274行。

正常触发：同一个MCP session以K1/K2两个不同key提交相同query/observation输入，
D0合法地共享一个flight F，并为两个record创建独立member/handle。两个handle的
description.operation_id都是F.id。新host.submit只返回operation_id，wait/cancel也
只接受该id。`session_id + operation_id`仍无法判断要等待/取消K1还是K2。
按id选一个会歧义，按id取消全部又违反单membership隔离；不是跨client罕见竞态。

建议：明确共享operation_id只标执行，增加有界session-owned membership_id
（或等价的明确key句柄）；submit返回两者，wait/cancel按membership_id校验归属。
保留原operation id与key语义，不让传输重建独立工作。终态重放句柄的资源/失效规则
也纳入同一有限登记，不能无限分配新handle。

关闭证据：同session K1/K2→同execution、两个不同membership；取消K1仅终止K1
等待，K2仍完成；另一个session持有id不能访问；原key重放仍不重复执行。

## P1-02：长等待与同连接控制请求的调度/容量没有闭合

位置：HOST-CONTROL-EXACT-DRAFT.md第85–93行；IPC-VALIDATION-OPERATION-CARD.md
第72、91–95行。C本地channel原本支持pending next期间close来唤醒等待。

正常触发：Viewer已消费当前snapshot，发送snapshot.next后等待更新；用户在同一
连接点击关闭订阅/关闭Manager或读当前状态。草案只有maxPendingFramesPerConnection=1，
未区分解析/缓冲帧、已准入调用、长等待与控制发送，也没有规定dispatch是否等上个
response完成才接下个request。按单在途串行实现，unsubscribe/detach/read会被
next挡住；任意并发实现又没有明确的在途调用上限。
这是两种当前文字均未排除的实现，不宣称现有未实现host已经实测卡死。

建议：区分receive frame缓冲、active request、snapshot/work wait及pending send；
显式有限并发与取消/关闭可用容量，使同连接长等待不阻挡快读或收尾。sequence只在
接纳request时按序，完成response可按request_id关联，不强制完成顺序造成head-of-line。
资源满额时也需定义关闭本session的收敛方式，不能再开连接绕过容量。

关闭证据：不发布新snapshot，保持next pending，仍能同连接read和unsubscribe/
detach；next被正确唤醒、其他viewer不受影响；各层N/N+1同时有界。

## P1-03：正常长期heartbeat所需的资格挑战历史无明确上限

位置：HOST-CONTROL-EXACT-DRAFT.md第100–104行；操作卡第74–75行。

正常触发：同一个长期在线Editor不断获取新的qualification_id并成功respond。草案
要求“repeat旧qualification_id只返回原结果”，但未定义原结果保留个数/字节/截止或
挑战计量。若为每个旧随机id保留原结果，单session即可随心跳次数持续增加history，
maxCredentials/maxControlSessions/frame上限都不约束这类累积；若直接删除，又不能
履行旧id返回原结果的约定。不是要求理论永久防重放记录。

建议：资格挑战使用固定大小状态：每session最多一个pending、有限最近已确认结果及
有界高水位/失效判定；旧于保留窗口或已失效挑战明确Rejected，不重新授lease。
该规则只用于身份/资格challenge，不删除D0业务operation key/终态/未settle保护记录。
challenge跨断连/reload/显式recover的归属与计量单独写清。

关闭证据：超过保留窗口的多次正常heartbeat后状态大小保持上界；最近重放返回原结果
且原lease截止不变，更旧重放拒绝；旧challenge不能跨session/owner或恢复窗口续命。

## P2-01：work.reserve引入第二份工作准入生命周期，建议收敛

位置：HOST-CONTROL-EXACT-DRAFT.md第90–115、124–132行；操作卡第34–35、64–65行；
对照当前D0 #submit拥有key、原deadline、retention、共享flight与client membership。

当前草案让transport host先保存key/内容、admission_id、原deadline、history和ticket，
再transfer到D0；D0已经负责同类工作登记。虽然草案写明不得double-count，也承认
没有现成reserve API，但未给出角色session/auth/retention实际交接表或原子失败归属。
这会使transport host逐步接管第二套工作准入/幂等账本，且新增一次roundtrip并不解决R1。

建议：真实work采用一次submit，host提供认证上下文并把首次服务准入的原预算交给
WorkAdmission单一owner原子登记；相同key重放直接取其原deadline/request，不由
transport另建ticket/history。把role/auth→C viewer/WorkAdmission session的资源交接
列成有限状态表，原回调未settle不释放、失败不fallback独立计数。
若确有业务必须两阶段，应保留为WorkAdmission内部状态并给出必要性，不能由Coder
默认实现第二份owner。首个只读IPC验证仍可明确不开放真实work，不能把该项后置
解释为完整D1已完成。

分类：职责/耦合收敛P2，不是现有源码故障；建议本批采用简化，避免之后接真实业务返工。

## P2-02：机器字段登记与首轮正向验收还不足以支持“exact已闭合”

位置：HOST-CONTROL-CONTRACT.json第157、245、272行；HOST草案第94–115、135–139行；
操作卡第88–96行。

目前机器表主要是字段名清单，缺少各method/status的完整response分支、nullable规则、
有些kind/tag/长度/枚举，HMAC的context与transcript如何组成唯一字节串及跨语言向量
仍列为待办。例如snapshot_json允许strict error，而并列snapshot_revision在首次无
snapshot时必须明确null/已知revision及与内层错误的一致性，不能靠实现猜。
这是当前草案已承认的exact工件缺口，本review不把所有格式穷举升级为P1。

首轮第6组写为“完整snapshot或严格错误”，缺少必须成功的非null读取条件；第7组
latest-only的发布序列和可归属正向断言也未给出。应避免所有请求都返回错误仍计入
成功读取/订阅的证据；这不要求真实Unity或业务。

建议：补齐首轮所需bootstrap/握手/snapshot/session的完整有限类型与固定HMAC字节向量，
对未来业务只保留明确禁用边界，不把未完成方法称为exact实现承诺。首轮用真实authority/
worker发布标SYNTHETIC_SOURCE的合成事实，要求Node及.NET客户端至少读取一次非null
完整snapshot，并验证一次已提交revision推进和多次发布只交付latest；异常错误另测。
它仍只证明新transport，不证明真实Editor资格或业务Ready。

## 原因与建议处理批次

本次没有发现需要重选C1–C4或更改四份冻结schema的依据。R1未关闭、.NET10不等于
Unity、旧消费者统一切换后置都是既定边界，不重复报为finding。
建议P1三项当前修订，P2两项随本批收敛/补工件，然后仅复核原五项及其紧邻设计回归。
用户也可选择P2延期，但必须保留未就绪范围；不自动修复，不启动新一轮全面审计。

## 证据与停止

采用静态草案/源码调用映射和正常输入反例，不运行IPC/harness/Unity，不声称反例已
在未实现的新host中动态复现。审核前后D0源码20文件和原始证据1028文件hash与
manifest匹配、HEAD为52cf9bc8bfc82fb48f972abbf8987db110035171，未重开D0审核。
被审六份草案/状态文件hash见EXACT-DRAFT-REVIEW-SNAPSHOT.json；源/草案未改。
报告后停止本轮review，等待用户一次决定修订/延期/接受范围，不向Coder追加任务。
