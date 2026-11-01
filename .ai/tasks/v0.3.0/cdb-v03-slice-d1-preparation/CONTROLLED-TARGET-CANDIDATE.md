# P-3 候选：受控目标、分发与操作边界

状态：`C4_USER_CONFIRMED / NO_PROJECT_CREATED / NO_RUNTIME_STARTED`。
用户已整体确认C1–C4；受控根与人工Unity原则已确认。首个有限IPC操作细节
见IPC-VALIDATION-OPERATION-CARD.md，尚未获源码或运行授权。
本文件是后续操作卡输入，不是现在可执行的Unity/IPC/业务命令授权。

## 路径与身份

建议所有D1隔离生成物放在当前worktree内：
`G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission/.artifacts/codedb/slice-d1/`。
后续一次授权run开始前生成并记录一个run_id，固定该run的绝对目标与源清单；
示意相对结构`runs/<run_id>/{project,package,clients,logs,evidence}`，不得把示意当
脚本自行任意换目标。每次具体操作卡必须展开全部绝对路径且验证不越界/无reparse。

project为新鲜独立目标，不复制现有项目的Library/AIWork runtime/control/activation/
credential/索引或旧owner历史；需要的最小代码/数据由明确输入清单复制并验hash。
遇到既有control资料拒绝，不清空后重试；一次失败保留原run，不另建run自动再跑。
不使用Test7/Test8，不切换现有验证工程的Package引用。

当前已确认仓库UnityValidationProject指向历史导出
`.artifacts/0.3.0-preview.5-s28-phase-c-91a295b/package/com.rice.ai-codedb`，
它不是本D0的20文件快照；不能默认打开该工程就验证当前源码。

## 分发候选

本地专用候选package复制并固定必要源码/依赖闭包hash，用于受控工程的相对file引用；
不声称Package正式发布验收。需要的host脚本、Node可执行文件来源/版本/hash、
C# API/profile和宿主协议工件须在操作卡逐个列出，不从PATH随意挑选。
真实Provider的分发/可执行文件和数据大小仍未核对，不在准备中下载或自动安装。

外部正式package、stable wrapper、生成payload及现有消费者保持原状态。
只在新受控工程中显式使用完整新链；禁止同一项目后台并行运行新旧authority。

## 运行阶段与证据分类

1. 新宿主控制契约定稿后，先验证真实Node IPC和独立C#验证client；这只能证明传输/
   adapter边界，控制台client不是Unity Editor。未知平台/分发门槛未通过不运行。
2. 真正Unity阶段由用户手动启动明确绝对目标；操作卡列出Editor初始化、Manager
   开闭、idle、Play→Edit、reload与退出场景及固定次数。没有明确授权不使用MCP/
   BatchMode/CUA替代人工操作，人工确认与后台证据分别记账。
3. 真实业务阶段需明确Provider/Coordinator/journal输入、两MCP会话身份与固定查询，
   采样新链进程数/内存/吞吐/尾延迟、共享次数、各类资源/字节/history。业务副作用
   仅在明确列出的新目标进行，不能从“测量”推导安装/卸载权限。
4. 产品策略建议在真实负载数据完成后提交；D0数值或IPC微测量不晋升为产品值。

## 测量卡必须填齐的项

项目/数据/索引hash，Unity/Node/Provider/Package候选，代表性查询列表，普通/等价/
不同权限输入，共享并发与单client/项目/订阅饱和梯度，warm/cold边界，持续时间/
重复数，内存/进程/队列/发送/retained bytes采样周期及资源停止阈值。
这些数值目前未冻结；在实际命令及输入可审阅前不申请“笼统运行一次”。

## 有限停止与保留

首个异常停止本批新动作，保留原目标、记录和未settle占用。不自动重试/扩时/换owner，
不以管道关闭或service stopped代替进程退出；不kill外部进程。
后续回收先列精确生成路径及存活资源，由其owner安全关闭；失败证据与恢复资料保留。
删除整个工程、控制根、Package候选或历史目录不属于默认回收，需明确清单。

根.gitignore已忽略/.artifacts；新Unity目标还需独立确认Library/Temp/Logs/UserSettings
与索引不进入git/输入工作集，不能假设根Unity通配覆盖所有嵌套目录。
