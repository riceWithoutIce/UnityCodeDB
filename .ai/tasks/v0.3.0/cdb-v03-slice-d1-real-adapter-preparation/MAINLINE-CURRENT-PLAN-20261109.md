> 当前导航（2026-11-18）：[M1普通入口与正常冷启动收口02](../cdb-product-entry-20261118/M1-CLOSURE-02.md)为 ACCEPTED_BOUNDED，CodedbTest_10 / assembly-02 提案02 A/B通过。原RESULT.json SHA、候选/release身份、冻结观察时长及后续项均见收口。下一切片是用户明确选择的[文件读取闭环](../cdb-product-file-read-20261118/TASK.md)，由统筹冻结和分发。本次单次真实验收已结束；以下全部为历史阶段记录，内部“当前/授权持续有效”只对应当时状态，不构成当前运行或恢复许可。

> 2026-11-11 历史：[Test9 已授权切换并完成现场归档](m2-product-backend-39/activation-01/RESULT.md)。用户“继续”已批准整包；候选25文件已部署，manifest/lock只改CodeDB引用，用户UnityMCP保留。旧supervisor三文件已可回退归档，backend37原29文件快照未变。等待人打开Test9/准备MCP，Start/Stop/MCP调用均0；新真实场景与限定故障恢复授权持续有效，无需重问。B IN_PROGRESS，C普通消费者NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-11 当前：[修复候选与Test9下一轮操作包准备完成](m2-product-backend-39/RESULT.md)。25文件独立显式Package、10份C# Unity62f3离线编译0警告/错误；63份原runtime及31保护文件未变。已形成只改CodeDB引用、可回退归档旧supervisor和一次新真实场景的合并操作卡，尚未切换、归档或运行。Test9保持关闭；下一步只确认这一整包新增外部范围，B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-11 当前：[Editor 启动/关闭阻塞离线修复完成](m2-product-backend-38/RESULT.md)。旧源码六类受控前缀均复现阻塞，修复后35项C# fake、154项Node聚焦回归和Unity 2022.3.62f3程序集编译通过。未启动真实Unity/Provider/MCP；backend37真实失败与恢复证据保持，R1 OPEN。

> 2026-11-11 当前：[Test9 授权强制恢复完成](m2-product-backend-37/RECOVERY-RESULT.md)。已核对原进程身份，仅强制结束 Test9 Unity 26668 和 Node 35508；conhost 36180 随之退出，三者退出已确认。未重启、重跑、重连、清理锁或修改运行包。原真实卡死 FAIL 和正常收尾未确认保持，R1 OPEN；后继先离线定位修复启动/关闭阻塞。以下保留历史现场状态。

> 2026-11-11 当前：[Test9 首次真实显式入口失败，Editor 无响应](m2-product-backend-37/RESULT.md)。唯一 Start 仅到 original_owner_created，未 Attached；一次 Stop 因 MCP 断连执行未知。现场已只读封存，Unity/原Node仍存活，未kill或重试。启动管道与同步关闭是源码阻塞候选，尚无线程栈确认根因。B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。以下是此前准备和历史状态，不能代替本次结果。

> 2026-11-11 当前：[CodedbTest_9 显式新入口准备完成](m2-product-backend-36/RESULT.md)。已纠正首份包含旧InitializeOnLoad的问题；新最小Package只含八份新入口C#与driver/固定选择，无旧Manager或自动启动。10份输入与62f3已通过编译的字节相同，Test8的11项未变。沿用已授权的一次首场景，当前等待人打开Test9；尚未运行Unity/Provider，不是完整产品安装验收。B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-11 当前：[CodedbTest_9 干净真实工程准备完成](m2-product-backend-35/RESULT.md)。CodedbTest_9 使用 Test8 场景/ProjectSettings 和 Unity 2022.3.62f3，排除全部旧运行状态；backend33 候选包、外部 runtime 与 62f3 离线编译通过。前检无目标 Unity 占用。真实 Editor Start/Stop 尚未运行，需按新卡明确执行。B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-11 当前：[后继候选与真实Editor场景准备完成](m2-product-backend-33/RESULT.md)。新候选63文件固定校验通过；隔离工程十份C#引用实际Unity程序集离线编译0警告/0错误。固定本机安装profile只是选择，不是运行资格；未启动产品main/native/helper/Provider/Unity，Test8与消费者未切换。下一步真实Editor显式接管、update与停止场景待明确运行包络，不重复前检POC、不做Play/Edit。B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-11 当前：[Editor产品入口集中离线实现完成](m2-product-backend-32/RESULT.md)。固定main/launch/v1与offer/v2、原issuer能力交付、唯一Editor owner一次持续接管及原IO结算已接线；Node/C# fake及跨语言字节检查通过。真实Unity update/Provider与发行profile尚未运行或签发，普通入口未激活；不能换算为Ready体验/R1验收。B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-11 当前：[E1–E4已采用，Editor exact契约与集中离线实施卡](m2-product-backend-31/TASK.md)。固定launch/v1、offer/v2、原issuer晚绑定交付及单任期Editor持续接管；release/v2保持，静态策略与本机安装选择/本任期资格分离。当前只完成设计资料与纯数据检查，源码未开始，无真实运行/构建或切换。B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-11 当前：[Editor产品入口接合缺口与E1–E4集中提案](m2-product-backend-30/EDITOR-ENTRY-ALIGNMENT.md)。源码确认Node尚无产品main/launch输入交付，四字段offer/v1不携带持续Editor会话能力，C#新launcher仅Tests调用；既有真实前检PASS保留。建议集中补固定main/私有有界输入、新版exact Editor交付、显式owner与持续会话组合，普通入口激活留C。仅只读方案，涉及既有私有wire修订待用户集中决定；未改产品/运行或切换。B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-11 当前：[固定v2产品NativePreflight真实隔离运行通过](m2-product-backend-29/REAL-01-RESULT.md)。用户已授权，real-01实际执行一次，runner内1498.4335ms；资格child正常0/null exit/close和双流关闭、真实TRUSTED回执/observer关闭、owner Settled与原authority/worker收尾分别确认，零诊断kill/遗留。234项准备输入及11份Test8保护文件无漂移；未接Editor/Provider/Unity/MCP、未构建切换或提交。前检opaque evidence未消费，最终产品native启动资格仍NOT_GRANTED；B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-11 当前：[固定v2产品NativePreflight隔离准备完成](m2-product-backend-29/RESULT.md)。可执行操作卡与任务harness完成，最终14/14纯内存PASS；generation/schema和日志故障打断清理两项开发自检问题已关闭。原backend28的219项输入核对，导航原字节归档；未加载addon/执行真实Windows资格调用，real-01未创建。后继集中确认一次新增真实前检范围，不接Editor/Provider、不沿用旧profile；native NOT_GRANTED，B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-11 当前：[release/v2独立本地静态候选完成](m2-product-backend-28/RESULT.md)。输入核对backend27确认6工件、54当前产品源码/schema，qualification的6份原构建源码和Provider的65份输入一致；复用固定产物，无新编译。新候选Node自身只读校验60文件/闭包通过，原exit/close零退出、双流EOF/close；11份Test8保护文件未变。新增约123MiB，无构建缓存；未加载addon、运行helper/Provider/Unity/MCP、切换或提交。后继准备固定候选的产品前检真实范围；native NOT_GRANTED，B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-11 当前：[native产品启动离线接线完成](m2-product-backend-26/implementation/RESULT.md)。用户已授权整包实施；原前检→Editor→binding单次opaque消费、release/v2、产品component与旧字段拒绝已接入。正常release和finalizer在调用runtime.release之前等待前检实际结算，零Provider不能绕过；原请求调度前捕获，迟到/未知child保留占用。最终17文件494/494通过；21份原字节保留，28份源码/测试固定，范围外输入无漂移。仅本地实际authority/worker与fake外部组件；未真实运行、装配发行、构建、切换或提交。native NOT_GRANTED，B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-11 历史（已授权并由implementation结果承接）：[native产品启动连续离线实施卡](m2-product-backend-26/TASK.md)。固定11份既有源码、10份既有测试/夹具和7份新增文件，覆盖原release/installed/binding/native/finalizer及两层Editor旧字段退出；Windows资格host使用独立窄spawn，不放宽Provider参数。准备资料按当时状态保留，源码授权追加于implementation/AUTHORIZATION.json。

> 2026-11-11 当前：[N1–N4已冻结，native启动exact实施契约已形成](m2-product-backend-25/RESULT.md)。职责拆为固定发行字节、native组件、Editor身份与原binding启动合取；顺序为NativePreflight→Editor→原binding→一次Provider launch。前检opaque凭据/原截止/单次消费、独立component与release/v2、资格child未知时保留authority的finalizer门槛已明确。当前仅设计和静态封存，未实施源码或真实运行；旧实验profile无产品兜底，backend24提案快照保留。native NOT_GRANTED，B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-11 历史（N1–N4已由backend25确认）：[产品native gate来源核对与集中提案](m2-product-backend-24/NATIVE-GATE-ALIGNMENT.md)完成。旧卡要求native消费同任期Editor回执，而当前代码先native后Editor；资格helper与实际Provider退出证明的对象/阶段未明确。N1–N4职责、无环次序、分阶段证明与产品独立契约在本片当时仍为提案；未改源码或运行测试/真实API。backend23的158项证据保持原界限。

> 2026-11-11 当前：[生产bootstrap真实authority owner组合离线完成](m2-product-backend-23/RESULT.md)。现有入口组合固定来源/生命周期/观察证据owner，旧bootstrap/controlEvidence注入明确拒绝；Running/Serving后由原source owner签发两固定来源。实际本地链贯通MCP、Editor challenge、refresh与原收尾；修复Coordinator引用误加MCP回执的角色条件。158/158通过，62项输入无漂移，聚焦开发自检无待修复项。真实native qualifier/exact receipt、exit/archive signer、完整运行输入/发行重装配及普通消费者接合仍缺；native NOT_GRANTED，B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-11 当前：[两个固定来源退役认证离线完成](m2-product-backend-22/RESULT.md)。原producer关闸并等待publish结算，原admission owner验证执行记录及一次性实例能力；未知结算拒绝，首次control/promise保留不重试。最终68/68通过，29项输入未漂移，聚焦开发自检无待修复问题。墓碑/执行记录保留、当前fact撤下、来源名额不回收；close不隐式退役，publish quiesced不代表退役或服务停止。生产native资格、exit/archive signer、完整bootstrap/普通入口接合仍缺；native NOT_GRANTED，B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-11 当前：[restart admission 接点直接回归已修复](m2-product-backend-21/RESULT.md)。异步前固定输入、实际关联 migration request/result 与 startup verifier、同实例保留首次 promise 不重跑；retained inventory 保持原512项门槛。最终45/45离线验证通过，含此前未配置的7项authority clock验证。真实exit/archive signer仍缺，backend20不能视作生产签发者已完成；native NOT_GRANTED，B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-11 历史（接线与防重入缺口已由backend21修复）：[restart admission owner 离线组合](m2-product-backend-20/RESULT.md)。当时5/5夹具通过，未覆盖完整migration verifier关联、异步输入与已结算重复派发；旧记录和快照保留。真实迁移、旧 owner drain、归档/删除、Provider、Unity/MCP、消费者切换均未执行。

> 2026-11-11 当前：[生命周期与观察日志控制证据 owner 离线实现通过](m2-product-backend-19/RESULT.md)。两个窄 owner 仅认证原 lifecycle pending event 与 observation refresh journal；最终 52/52 离线回归通过。未放行 native、restart、retirement、真实 Provider 或普通入口。B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-11 当前：[固定来源准入 owner 离线实现通过](m2-product-backend-18/RESULT.md)。新增实际持久执行记录/原opaque transport认证，仅coordinator与observation各一次；实际authority/publication worker/source producer验证17项、相邻17项，最终34/34 PASS，67项测试输入未变。首轮测试对象原型比较失败已保留并修正。未提供lifecycle/internal/retirement/native/restart资格，普通入口尚未调用；后继补其余真实owner证据路径。B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-11 当前：[生产入口真实 owner 输入来源已核对](m2-product-backend-17/OWNER-INPUT-MAP.md)。角色签发/安装组合/私有 Editor handoff 已有实现；authority bootstrap/control evidence、产品 native qualifier、旧资料后的 restart admission 仍缺真实生产来源。不是 CLI 参数漏传，不用回显替身接通入口；后继先补实际 source admission/transport 证据路径。native 与 Editor 验证的现有先后次序需在 exact 契约中避免循环。仅源码核对，未改产品或运行。B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-11 当前：[C#默认启动与可信字节输入通过本地验证](m2-product-backend-16/RESULT.md)。真实默认Process.Start要求固定Node/入口path+size+SHA且保持原文件至Start返回；26/26 fake、3个实际Node-only管道场景和两版Unity程序集编译通过。正常启动568ms、原host707ms零退出（单次fixture，非Unity性能）；无update/外项目均拒绝并收尾。生产Node入口的真实owner输入和普通消费者接合仍缺，不填synthetic资格兜底。B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-10 当前：[Windows stdio生命周期已查明并通过本地验证](m2-product-backend-15/RESULT.md)。同版本libuv明确跳过fd0..2的实际close；此前EBADF判据不适用，旧FAIL保留。新单次fixture证明原启动IO撤销/结算、宿主保留标准句柄、放行宿主后EOF及正常零退出；29/29定向通过，仅补代码注释。继续可信启动输入与普通入口接合，不晋升native/R1或消费者资格。B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-10 当前：[Launcher私有启动交付离线实现完成；Windows描述符关闭资格未证明](m2-product-backend-14/RESULT.md)。C#20/20、Node相邻98/98及随机secret跨语言应答通过，两版Unity程序集编译均零警告错误。真实Node-only fixture首轮握手/零退出通过，后两轮fd0关闭断言失败并保留；不把stream close回调或EOF/exit事件先后提升为OS关闭资格。普通入口/消费者未切换；B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-10 当前：[C# startup/handoff 行为修复完成](m2-product-backend-13/RESULT.md)。实际五份C#源码在fake Unity事件/内存流下31/31 PASS，Node相邻59/59及跨语言HMAC通过；两版Unity程序集重新编译均零警告错误。修复原流清理、取消后继续写入、重复关闭与构造超时重置，首轮失败保留。普通launcher/真实通道、native产品资格与消费者仍未接合；B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-10 当前：[installed backend / Editor startup 产品组合接线完成](m2-product-backend-12/RESULT.md)。首个 verify 绑定实际 authority，secret/channel 各一次；释放等待原 acquisition/write/close，超时不续期。147项相邻回归及installed组新增3项通过（150项独立用例）；16项保护输入未变。尚未接普通 C# launcher、真实 inherited channel/native qualifier，backend04未重装配。B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-10 当前：[Editor startup/handoff 两版离线 C# 编译通过](m2-product-backend-11/RESULT.md)。实际引用 F 盘 Unity 2022.3.47f1、2022.3.62f3 程序集，五份源码以 C#7.3/netstandard2.1 编译，均 0 warning/error；16项保护输入未变。纠正 backend10 的不完整默认路径盘点：无需安装或下载。尚无生产调用者、真实 Unity 或 Windows handoff 证据；B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-10 历史（环境判断由 backend11 纠正）：[C# launcher 编译前置盘点](m2-product-backend-10/RESULT.md)。本机仅有 .NET SDK 10.0.300，缺少 csc/cl/Visual Studio/MSBuild 命令和 Unity Editor assemblies；未安装、下载或运行。backend09 保持 source-only PASS，B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-10 当前：[普通 C# launcher handoff source-only 接合完成](m2-product-backend-09/RESULT.md)。新增一次性 C# handoff owner，3/3 契约回归通过；旧 Supervisor 入口、C# 编译、Unity、真实 Windows handoff、native qualifier 和消费者切换仍未接合。B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-10 当前：[普通 C# launcher 接入边界已收敛](m2-product-backend-09/RESULT.md)。新 handoff 的 authority、inherited streams、secret、Editor grant 与原 channel settlement 已定义；旧 Supervisor 入口保持只读。backend09 仍为 PREPARATION_ONLY，未编译 C#、未运行 Unity/Provider/IPC，B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-10 当前：[普通 launcher 的 Editor 私有通道 source-only 接合完成](m2-product-backend-08/RESULT.md)。68/68 Node 回归通过，关闭/撤销时序已收敛；真实 Windows launcher、C# 编译、Unity 和 native qualifier 仍未接合。B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-10 当前：[普通 launcher 的 Editor 私有通道 source-only 接合完成](m2-product-backend-08/RESULT.md)。64/64 Node 回归通过；真实 Windows launcher、C# 编译、Unity 和 native qualifier 仍未接合。B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-10 当前：[产品 native 资格入口前门已固化](m2-product-backend-07/RESULT.md)。旧 companion profile 与产品资格保持隔离；真实 qualifier 工件、同任期 Editor 回执和受控资格操作卡仍缺。B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-10 当前：[VC 运行库本机事实盘点完成](m2-product-backend-06/RESULT.md)。System32 文件已只读记录，未复制、安装或下载；干净用户环境和正式分发资格仍未证明。B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-10 当前：[Editor 首次启动资格通道离线接线完成](m2-product-backend-05/RESULT.md)。Node seam 与产品 bootstrap 相邻回归56/56 PASS；C#仅静态检查，普通 launcher、真实 Unity Editor 与 native 产品资格仍未接合。前包 RESOURCE_CONTROL_FAILED 保留。B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-10 当前：[固定后台候选静态装配完成](m2-product-backend-04/RESULT.md)。51个文件与模块闭包校验通过，候选内Node仅作一次只读验证；候选及运行记录约123MiB，无新编译或真实后台执行。
> Provider 的VC运行库分发仍未补齐；可信Editor/native实际资格接合仍缺，第1包未完成。前包 RESOURCE_CONTROL_FAILED 保留。B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

# CodeDB 主线：当前事实与后继工作

> 2026-11-10 当前：[新产品后台入口构建与定向fake结果](m2-product-backend-03/RESULT.md)。当前源码exe离线链接成功，Rust host 28/28＋descriptor 5/5通过，65项native输入及11份Test8保护文件复核未变；产物尚未运行。
> 本片工作包 RESOURCE_CONTROL_FAILED：重复测试装配重建累计记录6.94GiB，超过原4GiB，已停止新增构建；末轮链接/测试PASS不等于整包PASS。详见同目录RESOURCE-CLOSEOUT.json，不自行删除旧run。
> 纠正本轮早期判断：原292包目录源仍在，非清理缺失；首轮是误用普通registry。第1包仍需固定发行装配与可信资格接合。B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-10 最新：[产品后台第1包固定发行输入与系统装配](m2-product-backend-02/RESULT.md)，153/153离线PASS，61项源码输入固定，Test8 11份保护文件未变。
> 新增产品release验证、Windows/helper原语、QPC加载/worker wrapper及安装侧默认bootstrap装配；不依赖.ai，不以文件摘要或旧profile签发产品资格。
> 第1包仍缺新Rust入口构建/定向单测、实际固定发行工件与可信Editor/native资格接合。真实helper/addon/Provider均未运行，不能切换消费者。B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-10 最新：[产品后台第1包源码组合](m2-product-backend-01/RESULT.md)，160/160离线PASS。产品bootstrap/launcher/native owner与实际默认runtime接线；新增真实工程目录的Rust产品入口，未构建。
> 第1包仍进行：固定发行工件与产品OS/native能力、真实资格尚缺，不能依赖.ai系统装配或自动晋升实验profile；尚未进入消费者切换。B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。

> 2026-11-10 纠正：[C 前置核对未通过](m2-c-preflight-01/RESULT.md)。用户已授权；缺的是产品组合、维护/迁移真实执行器及普通消费者接线，不是重复批准。
> 上一轮 B 输入归并并非 B 完成或可执行切换资格，通用卡缺精确部署清单/命令，结构检查 PASS 不证明生产接线。
> Test8 实际根与旧 Package 引用已只读确认；部署、旧 owner、active 和消费者均未改动。
> 下一步完成已授权 B 工程与可执行切换输入；五路隔离真实 PASS 保留，R1 OPEN，B IN_PROGRESS，C NOT_SWITCHED，M3 NOT_ACCEPTED。
>
> 2026-11-10 最新：[M2 B 离线输入已归并](m2-b-offline-closeout/RESULT.md)。五路真实正向链已通过；Editor/Manager/MCP、来源、维护和迁移 owner 的离线证据已集中记录，历史快照漂移已显式列出。C 切换卡已形成但未授权；不操作旧 owner、不切换消费者。
>
> 2026-11-10 最新：[M2 五路runtime真实隔离实验首轮通过](m2-runtime-five-route/REAL-01-RESULT.md)。
> 同一实际后台find/read/text_search/search/context各派发1次；两会话共享find，Viewer重连未重启。
> 正常ServiceStopped/service_quiesced、原Provider/companion零退出、native关闭、authority最后dispose分别确证。
> 入口26.876秒，181项postflight、32项封存核对通过；单次授权已用1/1，不自动重跑。
> 下一步集中处理可信Editor/来源、必要维护和旧链退出后的统一消费者接合；真正Unity体验留M3。
> 本次是五路正向隔离证据，Editor synthetic、客户端内存channel；R1 OPEN，C NOT_SWITCHED，M3 NOT_ACCEPTED。
>
> 2026-11-10 最新：[M2 五路runtime离线后继完成](m2-runtime-five-route/RESULT.md)，196/196 PASS。
> 同一默认runtime内共享find后串行read/text_search/search/context，原QPC、单child及原收尾不变；154项输入固定。
> 四路业务失败与原QPC不可用零派发、重复/未知tool和9帧边界有fake证据；real-01及产品源码保持原样。
> [五路真实场景卡](m2-runtime-five-route/OPERATION-CARD.md) 已形成但未授权/执行，新鲜真实根未创建。
> 下一步仅补五路实际正向链；后续集中处理可信前台/来源与旧链退出的统一接合，真正Unity体验留M3。
>
> 2026-11-10 最新：[M2 唯一 runtime 的 real-01 隔离实验通过](m2-runtime-real-entry/REAL-01-RESULT.md)。
> 固定当前 exe/三个 addon，实际默认 runtime/authority/native owner 贯通；两会话共享一次find，Viewer两次重连未重启。
> ServiceStopped、正常release、原Provider/companion退出与token关闭、authority最后dispose分别确证；顶层20.721秒，161项postflight通过。
> 本次1次授权已使用，无重跑；Editor为synthetic、客户端为内存channel，不代表真实Unity/完整五路/普通消费者资格。
> 下一步集中对齐M2剩余资格与实际前台接合；R1 OPEN，C NOT_SWITCHED，M3 NOT_ACCEPTED。
>
> 2026-11-10 最新：[M2 唯一真实入口离线完成](m2-runtime-real-entry/RESULT.md)，179/179 PASS。
> 实际默认 runtime/authority worker/issuer/客户端贯通，外部 child/native/Editor 事实明确为 fake；135 项输入固定。
> 启动与发布失败的原资源诊断收尾已覆盖；新 successor 不改历史 finalizer、不晋升正常证据。
> [具体真实操作卡](m2-runtime-real-entry/OPERATION-CARD.md) 已就绪但未执行，真实根未创建，额度0；下一步仅就新增完整服务场景统一授权。
> R1 OPEN，M2 C NOT_SWITCHED，M3 NOT_ACCEPTED；不恢复模型、不重复 M1、不切换 Test8。
>
> 2026-11-10 最新：[M2 真实实验输入与失败收尾离线完成](m2-runtime-real-preparation/RESULT.md)，105/105 PASS。
> 当前 exe/三个 addon 静态核对，候选真实目录未创建；121 项输入原字节固定。
> finalizer 绑定原启动/释放/采样任务，未知时保留 authority；三项开发自检问题已关闭。
> 下一步依[具体接合合同](m2-runtime-real-preparation/REAL-ENTRY-CONTRACT.md)实现唯一 real-entry/runner；尚无可执行真实卡，不代表已授权服务运行。
>
> 2026-11-10 最新：[M2 原 native owner 到 runtime 离线接线完成](m2-runtime-native-binding/RESULT.md)，61/61 PASS。
> 显式 deterministic launcher、verifyStart/releaseResources 复用原 native owner；实际 Node 组合贯通，OS/native/Editor/child 事实为 fake。
> 47 项输入原字节固定，开发自检发现的原 child 保留和 profile/路径问题已关闭；失败清理不晋升正常释放。
> 下一步固定真实隔离输入、trusted Editor/native/QPC 能力和有界 finalizer，再形成具体运行卡；R1 OPEN，C/Test8 未切换。
>
> 2026-11-10 最新：[M2 默认 runtime 离线组合完成](m2-runtime-composition-harness/RESULT.md)，9/9 PASS。
> 实际三默认 factories、issuer/authority worker/准入/stdio/内存客户端贯通；最终 38 项输入含 4 schema 原字节固定。
> 仅 child/clock/启动资格/native release 为 synthetic，产品模块未改；本片不重复 M1、不代表真实 Provider 运行。
> 下一步接实际原 native owner 的 verifyStart/releaseResources 并准备具体真实卡；C/Test8 尚未切换。
>
> 2026-11-10 当前接续入口：[M2 工件与实际 runtime 准备](m2-current-runtime-preparation/TASK.md)。
> [证据纠偏](m2-current-runtime-preparation/EVIDENCE-CORRECTION.md) 追加说明 11 月 9 日 R1/R2 准备遗漏的已完成 M1 受控证据。
> M1 限定出口保持完成；下一步补当前 deterministic 工件和实际 runtime 绑定，不重做旧 find POC。
> 相关源码以原字节摘要清单绑定，不能仅用 HEAD 差异否定旧证据或把 HEAD 当完整工作树快照。
> 历史 R1/R2 卡原样保留；新的实际执行入口见本准备包，真实服务和 C 切换仍未授权或验收。
> 2026-11-10 已完成[当前工件链接](m2-current-runtime-preparation/RESULT.md)：固定源码、离线依赖和本机工具链，
> 当前 exe SHA `3a074303…9b1e416`；尚未执行。下一步补 M2 实际 runtime/issuer/native-release harness，
> 不重复 M1，不把当前准备卡宣称为已可执行真实运行卡。

日期：2026-11-09
分类：`MAINLINE_CODEDB`
状态：`DETERMINISTIC_OFFLINE_CHECK_AND_TESTS_PASS / CONSUMERS_NOT_SWITCHED`

本记录承接用户“主线冻结，模型代码留作隔离扩展”的决定，是当前导航；历史卡、结果和快照不作为可恢复运行指令。范围与历史证据分别见 [范围冻结](MAINLINE-SCOPE-FREEZE-20261109.md)、[M1 出口](m1-exit-m2-integration/M1-EXIT.md) 和 [M2 原接入计划](m1-exit-m2-integration/M2-INTEGRATION-PLAN.md)。无模型五路的 Node/原生源码、默认 factory 接线、原生离线编译和定向单测现已闭合，见 [最新离线结果](m2-deterministic-search-context/OFFLINE-NATIVE-RESULT-20261109.md)。当前工件已完成隔离runtime真实五路正向查询、共享与正常退役；完整延迟/取消/失效资格矩阵及消费者切换仍未验收。

## 当前事实

| 层次 | 已有结果 | 当前边界 |
| --- | --- | --- |
| M1 限定隔离服务 | `M1_LIMITED_PROFILE_EVIDENCE_COMPLETE`；real-06 正常业务/更新/退役/发布/退出，后继 real-01 共享取消/父侧迟到/失败原资源观察 | 复用已封存证据；没有具体新缺口就不重复真实矩阵。正式生产 R1 仍 OPEN |
| M2 A 唯一 runtime 与会话 | [离线装配交付](m2-runtime-session-assembly/RESULT.md)：authority、WorkAdmission、快照、角色会话、Node/C# 客户端、非 fresh 准入端口；默认 factory 已接 deterministic profile | trusted 退出/archive/native 端口和真实消费者接合没有因此获得资格；普通消费者仍未切换 |
| M2 B 前台适配 | [前台离线交付](m2-frontend-business-migration/RESULT.md)：Editor、Viewer、MCP、角色签发及 fake 接合 | 旧普通入口未切换；观察 producer、必要维护 owner、迁移 executor 仍需接合 |
| 当前来源 producer | [来源发布器离线交付](m2-current-source-producers/RESULT.md)：coordinator/共享 observation 各登记一次，多轮事实复用 epoch；实际 authority/worker 的 14 项定向测试通过 | 下行已接本片检查/refresh owner；尚未接普通 runtime，不以合成来源或离线 PASS 开放普通观察业务路由 |
| 集成检查 / refresh owner | [离线组件交付](m2-integration-observation/RESULT.md)：实际文件双轮摘要检查、原认证会话 snapshot probe、同 authority refresh 发布及持久 observation_ref；checker 13 / owner 11 PASS | 可信 bootstrap 的实际目标清单与 runtime 接线仍待接合；原执行结算见后继交付，正向 fake 接合不开放普通观察路由 |
| 原执行占用结算 | [后继离线交付](m2-observation-execution-settlement/RESULT.md)：同一 WorkAdmission 捕获原认证/写入/快照请求，实际结束才释放占用；迟到不交付，断线保持 Unconfirmed | 未证明的远端执行仍保留原槽，不自动恢复资格；后继 runtime 绑定补齐 authority 释放账本检查及独立 lifecycle 发布上下文 |
| 可信集成清单与 runtime 绑定 | [离线接线交付](m2-integration-bootstrap/RESULT.md)：固定 expected refs/roots/原发行 MCP 身份；目标持久化后将原检查/观察 owner 接入同一 WorkAdmission，未知账本不释放 authority；123 项不同检查 PASS | 产品显式绑定接点完成；实际发行文件 expected 清单、真实连接与 Coordinator 生命周期仍由实际 owner 接入；普通消费者未切换 |
| 无模型查询 | deterministic 五路 Node profile、launcher handoff、原生 Engine 和默认 factory 已接合；Cargo check 和 104 项 Rust 定向测试、43 项 Node 相邻测试通过；实际runtime已验证共享find、四路串行查询和正常退役 | 复用既有 292 包目录源解除 bincode 阻断；本次Editor synthetic、客户端内存channel，普通消费者仍未切换 |
| 五路查询 | [五路真实隔离实验](m2-runtime-five-route/REAL-01-RESULT.md)：同一后台find/read/text_search/search/context各实际派发1次，正向结果与正常结算/停止通过；semantic扩展保留独立入口 | 不代表完整延迟/取消/失效资格矩阵、真实Unity、外部MCP或消费者验收 |
| 模型扩展 | 模型准备、manifest、向量缓存、decoder 等源码和历史证据保留 | 仅完成任务范围隔离，尚未完成源码、构建或运行入口的物理隔离；禁止恢复材料下载来补主线 |
| M2 C / M3 | `NOT_SWITCHED / NOT_ACCEPTED` | 旧链退出、统一消费者切换与 Test8 体验仍待完成 |

[103 项离线回归](MAINLINE-DETERMINISTIC-QUERY-OFFLINE-RESULT-20261109.md) 不合并为五路真实资格，不替换上述分层结论。旧文档中的“下一片模型准备”和较早 M1_OPEN 只代表当时状态。

## 当前确定性执行边界

源码路径以下均相对 `com.rice.ai-codedb/`，是 2026-11-09 当前源码核对，不把 HEAD 当作这些 dirty/untracked 文件的精确快照。

| 接点 | 当前行为 | 后继必须处理 |
| --- | --- | --- |
| `Tools~/codedb-session-provider-find-adapter.mjs`、`codedb-session-query-find-owner.mjs`、`codedb-session-query-find-provider-host.mjs` | 显式 deterministic 构造器使用五路矩阵；semantic 另有 qualification | 不借 semantic 资格放行主线，不推断五路真实终态资格 |
| `Tools~/codedb-session-provider-stdio-transport.mjs` | deterministic bootstrap 不发送语义准备，不等待模型回执 | 保留严格工具 schema、原截止和单 child |
| `Tools~/native/provider/src/controlled_stdio.rs` | deterministic Engine 公布五路并拒绝两种语义准备安装 | 上层 descriptor 仍要固定 profile；不能自动恢复或切到扩展 |
| `Tools~/native/provider/src/controlled_query.rs`、`tools.rs` | 显式 DeterministicSearch/Context 进入纯代码执行分支；原 semantic variants 保持原资源要求 | 继续保持执行时资源校验、原 deadline 和 Node 撤销职责 |
| `Tools~/native/provider/src/search.rs` | deterministic 文本评分/符号路径排序，与 hybrid 分支独立 | 模型/向量懒加载 tripwire 的非空单测通过；现有 Cargo 模型构建依赖仍在，物理构建隔离尚未完成 |

## 已完成离线实施合同：无模型 search/context

本节是集中实施合同。用户已确定不把模型作为主线条件；具体行为差异按本节实施，不逐字段另开审批，也不把本记录自身当作真实实验授权。

1. **保留五个 route 及严格参数边界。** `find/read/text_search` 不扩改；`search` 返回代码文本/符号的排序命中，`context` 聚合相关文件、符号、范围和已有索引依赖。它们不承诺嵌入相似度、自然语言语义理解或与旧 hybrid 排名等价。现有 canonical limit 映射、候选上限、不支持组合拒绝和响应容量继续沿用；不从“去模型”推导产品限额已测量。
2. **后端提供显式确定性执行分支。** 复用原 Manager、当前代码索引和原 worker，文本/符号评分及 context 汇聚可共用现有纯代码逻辑；并列结果必须有稳定路径/行位置次序。不能通过传空资源、模型异常 fallback 或临时关闭下载来冒充无模型路径。旧 semantic 入口行为保留，不用一个隐式开关改变两种语义。
3. **Node 只接能力与原请求责任。** host/adapter/stdio/composition 贯通同一 authority、ProviderPort、WorkAdmission 和 child，不新增服务、队列或资源准备协议。查询终态结算、占用和成功交付围栏继续独立；不伪造模型资格，也不将移除模型等同于终态资格通过。
4. **保留原截止和资源职责。** 非 find 原 QPC/clock 约束不因去模型改变，find 的父侧例外不扩大。后端执行时验证其所需代码资源；Node 对已经观察到的撤销停止新派发和成功交付，未知执行继续占用至实际结算。无需同步猜测后台“此刻”的内部状态，不承诺全项目原子快照。
5. **先完成有边界的离线证据。** 覆盖无模型非空 search/context、空结果、确定排序/limit、错误输入零派发、原 deadline/取消/迟到、资源拒绝、工具表和原退役回归；以模型访问会立即报错的 fake 或不可达探针证明未调用，而非准备模型 fixture。Node fake、Rust 源码检查、原生编译/单测及真实 Provider 证据分别标注。必要验证通过即结束，不重跑完整 M1。

终态条件是：无模型五路有实际代码执行路径和与改动匹配的证据，扩展保持原边界；不是“下载材料齐备”或“多写一个资格端口”。若仍有源码或依赖需要模型，必须明确记为物理隔离缺口，不把概念分类当作已完成。

## 后续主线顺序

默认 runtime 的接线边界已单独落在
[确定性 runtime 接线任务卡](DETERMINISTIC-RUNTIME-ASSEMBLY-TASK-CARD.md)。在该卡的
离线 Rust 依赖缺口已通过既有目录源解除；实际工件 identity、真实服务资格和
消费者接合仍独立，不把离线 factory 接线写成生产切换，也不恢复模型材料准备。

| 顺序 | 工程结果 | 明确退出条件 |
| --- | --- | --- |
| 1 | 上述无模型五路与同一 runtime 装配 | 分清能力声明、实际 owner、默认组合与真实证据；不借扩展 profile 放行 |
| 2 | 将来源 producer / 检查 / refresh owner 接入 runtime，补齐原未知执行结算；完成必要维护与迁移准备 | Manager 纯观察；真实目标清单由 trusted bootstrap 固定；原执行未结算不释放准入槽；维护单 owner/journal/阶段许可；旧 owner、活动操作、原锁及稳定归档对象清单可执行 |
| 3 | M2 C 一次统一接管 | 在具体对象和影响已明确的授权下，先证明旧链退出，再发布唯一新身份并切换 Editor/Manager/MCP；不回退旧身份或双后台 |
| 4 | M3 体验与交付 | 新链首开、挂机、Manager 重开、Play/Edit、退出再开与多会话验收；固定 Package/用户运行依赖另有证据，不要求用户安装编译工具 |

HTTP 讨论继续留为后续候选，不成为当前重选架构的理由。当前离线检查与单测已完成；该结果不授权启动 Unity/真实 Provider/MCP、下载、消费者切换或修改真实工程状态。

## Coordinator runtime source wiring (2026-11-09)

The original Provider host now exposes one event-driven `observeCoordinator` seam. It emits the owner phase and original observation time through the existing Coordinator source producer; the adapter/index fields remain explicitly unqualified until their own owner proves them. A trusted runtime `bindCoordinator` port owns one source registration and coalesces at most one pending transition. Manager-like snapshot reads do not start, register, prepare, or poll another backend. Offline bridge/runtime evidence is in `m2-coordinator-runtime/RESULT.md`; 16 bridge/runtime tests and 2 owner tests pass. Real Provider, Unity/MCP, consumer switch, and R1 remain open.

## Maintenance owner offline seam (2026-11-09)

The project Supervisor remains the only maintenance owner and queue. The new
`codedb-session-maintenance-owner.mjs` is an injected lifecycle adapter only: it
requires the existing admission, journal and side-effect seams, orders preflight →
journal → stage permit → effect → terminal journal/settlement, coalesces an equivalent
`operation_id`, and keeps unknown side effects unsettled. It does not create a second
owner, process, queue, schema, PowerShell path, or deployment behavior. Focused 5/5 and
adjacent 30/30 offline tests pass; evidence is in
`m2-maintenance-owner/RESULT.md` and `VERIFICATION-M2-MAINTENANCE-OWNER.json`.
Real install/repair/upgrade/uninstall, Supervisor wiring, Provider, Unity/MCP and R1
remain open.

## Mainline composition offline seam (2026-11-09)

The explicit composition seam binds the five query owners, observation owner,
maintenance owner, and migration owner to one endpoint identity/binding. It owns no queue,
process, admission, journal, or side effect; unknown routes/actions and binding mismatches
are rejected before any owner call. Focused 4/4 tests pass; evidence is in
`m2-mainline-composition/RESULT.md` and `m2-mainline-composition/VERIFICATION.json`.
This is wiring evidence only. Real Provider/Unity/MCP, legacy-owner exit, deployment, C
cutover, consumer switching, and R1 remain open.

## Unified cutover readiness (2026-11-09)

The current M2 offline inputs are now consolidated in
`m2-unified-cutover-readiness/`. The record keeps C closed until real Provider/service
quiescence, old-owner drain/lock/process/archive evidence, default Editor/Manager/MCP
entry integration, a single reviewed cutover card, and the Test8 experience matrix are
available. It records no new runtime or deployment action and does not alter historical
cards or consumer state.

## Real qualification + old-owner cutover preparation (2026-11-09)

The next boundary is now consolidated in
`REAL-QUALIFICATION-OLD-OWNER-CUTOVER-PREPARATION.md`, with its state recorded in
`REAL-QUALIFICATION-OLD-OWNER-CUTOVER-PREPARATION-VERIFICATION.json`. The card orders
static input freeze → old-owner status and arbitration → owner-led drain → independent
process/lock/inventory proof → real `query.find` qualification → layered close evidence.
It reuses the frozen REAL-02 and old-owner drain budgets, keeps `STOP_UNCONFIRMED` /
`DRAIN_TIMEOUT` when service quiescence is not proved, and prevents PID-based cleanup,
automatic retry, identity fallback, or consumer switching.

This is preparation only. `real_provider=false`, `old_owner_stop=false`, `r1=OPEN`,
service quiescence/transport close/held process exit remain unproven, and C remains
closed. The card does not start Provider/Unity/MCP/IPC, mutate the real deployment,
archive or remove old owners, publish a new active pointer, switch Package/Editor/
Manager/MCP/Test8/consumers, or commit/push. The next actionable step is to establish
a stable protected-workspace window, then authorize a fresh R0 RunId and only after
that review the exact R1 read-only qualification scope; an exact real Provider run
still needs a separate authorization.

The first R0-03 attempt is retained as
`WINDOWS-PRIMITIVES-R0-03-RESULT.md`: all 46 fixture calls reached their expected
outcomes, but postflight found a stale/contended baseline (transport source digest drift
and additions under protected host directories). It is therefore
`FAIL_FIRST_ERROR_STOPPED / INVALID_BASELINE_DRIFT`, not an R0 pass. No rollback or
cleanup was performed. A fresh R0 RunId requires a stable workspace window and a new
preflight baseline; the -03 evidence is not reused as a pass.

The read-only follow-up captured a current candidate baseline in
`WINDOWS-PRIMITIVES-R0-04-BASELINE-READONLY-RESULT.md`. The protected directories
were unchanged across a 3-second double sample, but their current counts are 28/756/6
instead of the historical 4/108/6, and the old source snapshot has 21 drifted entries.
This baseline is usable only for a newly prepared R0-04 card; it does not authorize a
second run or convert R0-03 into PASS.

R0-04 then completed all 46 fixture calls but exposed two harness-only postflight
defects: host-list sort semantics differed between PowerShell and Node, and the new
baseline snapshot was absent from the root allowlist. The result is retained in
`WINDOWS-PRIMITIVES-R0-04-RESULT.md`; a narrow repair requires a fresh RunId and does
not change product or protected evidence.

R0-05 confirmed the same 46/46 fixture success with no baseline drift; its only
failure was the harness comparing PowerShell-ordered and Node-ordered host names.
The result is retained in `WINDOWS-PRIMITIVES-R0-05-RESULT.md`; R0-06 is limited to
sorting both sides inside Node before comparison.

R0-06 completed the repaired run successfully: 46/46 calls and postflight integrity
passed with no Provider/Unity/MCP/IPC activity. The accepted scope is recorded in
`WINDOWS-PRIMITIVES-R0-06-RESULT.md`; reparse positive, real spawn, service
quiescence, real query qualification, old-owner exit and C remain open.

The separately scoped R1 read-only qualification review is now recorded in
`R1-READONLY-QUALIFICATION-REVIEW.md` and its JSON evidence record. It concludes
`NOT_READY`: the ordinary R0 fixture is accepted only within its primitive scope,
while the new owner-to-launcher real chain, layered close evidence, old-owner drain
and exit, and complete Windows coverage remain unproven. No Provider/Unity/MCP/IPC
was started and no qualification field or consumer was changed. A future R2 real
run still requires a fresh exact operation card and separate authorization.
The review also records the historical `REAL-FIND-CHAIN-01` bounded run: it passed
sharing and normal-query observations on the older `3db53f9…` source snapshot but
left `service_quiesced=false`, so it remains historical evidence and does not close
current R1 on `09f9898…`.

The next entry boundary is consolidated in
`R2-REAL-CHAIN-ENTRY-READINESS.md` and its JSON record. This is preparation only:
it requires a fresh RunId, current source/input binding, protected-workspace and
old-owner readonly preflight, then a separately authorized exact operation card.
The allowed result remains a bounded query.find chain with
`STOP_UNCONFIRMED` when service quiescence is not proven; it does not open C,
consumer switching, Unity/Manager/MCP or Test8.

## Migration owner offline seam (2026-11-09)

`codedb-session-migration-owner.mjs` now provides a pure injected ordering seam for the
future migration owner. It requires one arbitration claim, a complete old-owner drain,
two equal inventory captures, intent journal publication, object-bound copy/verify,
source absence proof, and only then terminal journal plus ownership commit. Unknown
absence retains ownership; no real process, lock, file or deployment operation is
performed. Focused 5/5 tests pass; see `m2-migration-owner/RESULT.md` and
`m2-migration-owner/VERIFICATION.json`. Real old-owner exit/archive/remove, C cutover,
Provider, Unity/MCP and R1 remain open.

> 2026-11-10 最新：[当前产品后台入口构建封存](m2-product-backend-03/RESULT.md)。使用当前 Rust 源码的离线构建在缺少锁定 bincode 包时以 exit 101 首错停止；无下载、安装、产物运行或消费者变化。旧 exe 不代表当前入口。B IN_PROGRESS，C NOT_SWITCHED，R1 OPEN，M3 NOT_ACCEPTED。
