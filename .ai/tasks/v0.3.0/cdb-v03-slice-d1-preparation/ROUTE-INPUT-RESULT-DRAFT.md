# D1 route exact 输入与结果表

状态：`REVIEWABLE_LOCAL_CONTRACT_DRAFT / REAL_ROUTE_FAMILY_CONFIRMED / NOT_IMPLEMENTED`。
新正常接口只保留一种字段名，未知字段拒绝，不继承旧wrapper.additionalProperties=true。
旧query/pattern/symbol/name、path/path_glob、start_line/startLine等输入别名不进入新契约。
typed payload通过canonical payload_json及其UTF-8 SHA256交给调度，不传任意data。

## 查询

find/search/text_search/context共用exact输入字段：
`{query,path_glob,limit,language,regex}`。
query为非空UTF-8文本；path_glob是null或项目相对有限glob；limit为正安全整数；
language为null或有限ASCII语言标签；regex为boolean。每字段全部必填，无隐式limit/
read窗口默认。glob不接受绝对路径、盘符、UNC、..越界或NUL；只作用于当前已认证项目。

find→codedb_find，search→codedb_search，text_search→codedb_text_search，
context→codedb_context。每个route选择等价真实输入、权限/范围后才能共享；不因采用
相同字段表就合并不同route。regex/language须被对应真实owner支持，未知值明确拒绝，
不能静默删参数改变查询语义。

read exact输入：`{path,start_line,end_line,language}`，项目相对path非空且无越界/
reparse逃逸，start_line>=1、end_line>=start_line、行数<=显式route策略。
仅有路径在项目内不等于允许读取：业务owner仍校验该session权限、索引/adapter覆盖
范围、当前资格与字节/行数。按真实provider/adapter覆盖事实回报结果，不把未索引
文件的直接read当成有完整索引保证。

query结果统一exact：`{route,text,completeness,source_refs}`。
route须等于原请求路由；text为有界UTF-8文本；completeness=Complete/Incomplete/Unknown；
source_refs为有限、已验真的现有record_ref数组，无资料为[]。
只有真实owner的明确typed证据能报Complete；旧文本结果/缺[INCOMPLETE]标记不能
推导Complete。旧实现仅能给文字时标Unknown，不把空文本包装成“完整无命中”。
必要的业务失败进入有限失败结果，不能塞进text后仍报Completed表示查询成功。

context目前真实代码最多5段，read最多200行、搜索MAX_LIMIT200；这些是旧实现静态
上限，不是新产品限额。新route实验策略必须显式且不超过真实实现能力；超限拒绝，
不依赖旧代码静默截断。context组合动作共享一个原deadline与工作预算，底层Provider
使用同一有限调度，不再次提交顶层WorkAdmission占满所有query槽产生自等待。

移除query.references/symbols，不映射成find/search或空成功结果。
源/快照schema不变；新本地route/typed-result变更会在后续明确源码卡纳入D0紧邻回归。

## observation

observation.integration exact输入：`{target_ref,input_revision}`，target_ref为当前
已验证业务目标的record_ref，input_revision严格复用现有revision类型。
结果exact：`{observation_ref}`；引用当前登记producer/任期产生的新source事实。
调度器不解析旧PowerShell输出生成Ready；实际检查owner给出事实，authority/worker
唯一提交和投影。缺真实source或任务失败不返回假的observation_ref。

## mutation

| route | payload exact | 结果exact |
|---|---|---|
| mutation.install | `{candidate_ref,preflight_ref}` | `{route,operation_id,journal_ref,terminal_ref}` |
| mutation.repair | `{target_ref,preflight_ref}` | 同上 |
| mutation.upgrade | `{candidate_ref,preflight_ref}` | 同上 |
| mutation.uninstall | `{target_ref,preflight_ref}` | 同上 |

所有ref严格复用publication-state.record_ref形状
`{relative_path,revision,sha256}`，并由真实owner验证实际类型/内容/当前binding与权限；
“形状正确/文件存在/hash匹配”单独都不授副作用权限。路径只在自己的资料根解析，
不能借引用替换执行文件/命令/项目根。preflight_ref仍须owner逐阶段检查原预算和
当前副作用许可，引用不等于永久preflight令牌。journal_ref是真实持久journal；
terminal_ref为业务终态凭据，不自动证明操作系统进程exit。

上表是目标输入/结果约束，不表示旧PS路径已可直接消费。repair/upgrade的真实执行
差异、持久恢复和跨owner迁移未完成前不开放；不以Uninstall别名Remove避开owner核对。
运行时新增target/candidate/preflight工件必须来自新协议已认证业务owner，不读取旧
state作为正常成功依据。真实journal连接/阶段执行与R1都未关闭前不报完整D1通过。

## 显式route策略字段

`maxQueryBytes,maxGlobBytes,maxPathBytes,maxLanguageBytes,maxQueryResults,maxContextSections,
maxReadLines,maxTextResultBytes,maxSourceRefs`均为可信宿主正安全整数，必须随实验/产品
策略明确提供。字节按UTF-8计算、组合result_json受D0 maxResultBytes<=65536约束。
请求method envelope与业务payload都计字节；context/read截断和completeness必须明确。
数值在固定负载测量前只为fixture，不能把旧200/5或D0数值自动填作产品默认。

transport只做认证、资源和request关联；不建立第二套工作准入或 reservation API，再交给D0。
`work.submit`一次进入同一WorkAdmission owner，并返回
`{operation_id,membership_id,disposition}`；membership_id是session-owned有界句柄，
operation_id只代表共享执行。wait/cancel只接受membership_id，终态重放也必须重新
经当前调用者授权。transport层不保留第二套key/history/deadline。
