# D1 技术与依赖筛选：只读准备

状态：`INTEGRATION_PLANNING_PROPOSAL / POC_NOT_APPROVED / TECHNICAL_GATES_INCOMPLETE`。
采用technology-selection skill，只读检查本地已存在代码，没有新增依赖或采用平台能力。

问题：D0已实现本地可信能力接口，但新authority还缺真实跨进程认证、业务owner调用及
原deadline/退出证明；旧入口统一切换又必须等必要D/E具备。需先补真实适配证据，
不能拿旧Provider或旧Supervisor的运行结果直接宣称新链已接通。

检索依据：D0 MODULE-BOUNDARIES/API；D preparation卡；A ENTRY-CUTOVER-DECISION；
主设计Slice D/E；CONTROL-ROOT-MIGRATION-ENTRY-MAP；MIGRATION-PROTOCOL-DETAILS
第1/7节；实际Bridge/EditorLifecycle、supervisor、poc.52 instance-worker；根.gitignore。
关键词：node:net、pipe、auth_token、verifySessionEvent、adapters、journal、deadline。
未检索外部项目或宣称外部API兼容；待选择平台方案时补官方资料。

| 候选路径 | 收益 | 隔离/维护与限制 | 当前决定 |
|---|---|---|---|
| 无新技术：先补本地宿主adapter契约与owner映射 | 沿用Node/.NET，能界定同进程deadline和真实owner职责 | 本地映射不证明跨进程认证、退出或Unity行为；生成物仅task目录 | 推荐作为准备工作，不能替代完整D1 |
| 复用已有named pipe原语、建立新身份/角色边界 | 仓库有Node/.NET IPC源码路径，分发面可能可控 | 新endpoint发现/凭据/权限/背压/断连与跨语言门槛仍未知；不得复用旧state为成功依据 | 优先继续只读评估，未批准POC或采用旧协议 |
| 新RPC/daemon/第三方进程框架 | 或有通用传输能力 | 新分发/凭据/生命周期与维护面无证据；机器级daemon与已冻结范围冲突 | 机器级daemon拒绝；其余新框架暂缓，无必要证据不引入 |

可信候选有限：仓库已具Node/.NET IPC；尚无证据表明需要第三方框架。
不为凑足工具名称而引入新依赖，也未在现有两类实现间擅自选定安全模型。

| 门槛 | 本地宿主契约 | 新协议named pipe适配 | 证据/剩余项 |
|---|---|---|---|
| 目标环境支持 | PASS（仅本地源码规划） | UNKNOWN | Windows源码存在；具体Node/.NET/Unity组合、pipe权限/安全模型未验 |
| 正式分发/构建 | PASS（文档无依赖） | UNKNOWN | 实际发布装配与payload更新尚未定义，不以本机node可用代替 |
| 生成数据范围 | PASS | DEFER | 本轮仅.ai/tasks；将来task-owned隔离项目、runtime/log必须在操作卡精确列出 |
| ignore/排除行为 | PASS | DEFER | 根/.artifacts已忽略；未来目标工程忽略策略须逐项验证，不假设自动继承 |
| 凭据/权限/网络/文件副作用 | PASS（无操作） | UNKNOWN | 需确定凭据签发与保管、角色绑定、owner轮换、发现记录和发送上限 |
| 可重复安装/验证/移除 | PASS（文档） | UNKNOWN | 操作卡未形成，不使用删除整个控制根作为清理方案 |
| 单一集成边界 | PASS（准备） | DEFER | D0 adapters是明确边界，实际transport/业务owner/journal映射待补 |
| 相对基线优势 | PASS（可明确缺口） | UNKNOWN（运行证据） | 目标是重开窗口不重查、共享重资源、有界停止；隔离PASS不证明真实UX |

R1仍沿用冻结比较：唯一owner本地执行可用原单调deadline；收包后从remaining重计被拒绝；
共同单调时钟域+绝对截止尚未选型。未选择Windows API，不用UTC或反复握手兜底。
具体远端方案须另有官方平台资料、字段影响与有界POC卡，门槛通过且在用户授权后才实施。

本轮决定：推荐继续集成规划；具备真实运行/安全意义的门槛仍UNKNOWN或DEFER。
尚不能开始IPC/时钟POC、真实工程接入或产品配额测量。五项集中建议见BATCH-ALIGNMENT。

## 本次任务卡准备补充：官方证据已读取

五项已获用户整体确认，继续形成具体任务卡；技术采用或POC未获批准。
通过普通HTTP只读请求获取三份官方资料（HTTP200），摘录/响应hash保存于
OFFICIAL-PLATFORM-EVIDENCE.json，没有打开浏览器、运行IPC或安装软件：

- Node v24 net文档：<https://nodejs.org/docs/latest-v24.x/api/net.html>，确认Windows
  named pipe IPC存在，pipe句柄关闭/owner退出行为有文档；不是peer身份或安全退出证明。
- .NET NamedPipeClientStream：<https://learn.microsoft.com/en-us/dotnet/api/system.io.pipes.namedpipeclientstream?view=netstandard-2.1>，
  确认客户端API与同步/异步读写存在；没有验证Unity Mono的实际取消与关闭。
- Unity2022.3 API profiles：<https://docs.unity3d.com/2022.3/Documentation/Manual/dotnetProfileSupport.html>，
  确认.NET Standard2.1/.NET Framework API profiles；不承诺所有API在目标运行时可用。

本地package声明Unity2022.3；UnityValidationProject/ProjectSettings/ProjectVersion.txt
声明2022.3.47f1，ProjectSettings.asset apiCompatibilityLevel为6（本轮未运行Unity，
不擅自把数值解释成具体profile验证）。这些只补平台文档与源码证据，不将原表UNKNOWN
改成运行PASS。分发/数据边界/ignore、真实credential引导、原deadline与进程证明需
按D1-TASK-CARD第3节关闭后才能进入对应POC或实机操作。
