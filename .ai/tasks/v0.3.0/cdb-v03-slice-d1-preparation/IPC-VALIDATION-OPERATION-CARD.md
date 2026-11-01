# D1 首个受控传输验证：具体操作卡草案

状态：`REVIEWABLE_OPERATION_CARD / HARNESS_NOT_IMPLEMENTED / NOT_AUTHORIZED_OR_RUN`。
范围为新控制契约与实际Node/.NET10本地IPC，不能代替真实Unity/业务/R1/产品配额验收。
C1–C4设计确认有效；本卡具体fixture与命令待审阅，当前不执行。

## 1. 工具与数据边界（只读核实）

- Checkout：`G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission`。
- Node：`F:/Program/nodejs/node.exe`，FileVersion24.14.1，SHA256
  `58e74bf02fc5bbacc41dcb8bef089961cd5bddd37830b87784e4fc624d145d1f`。
- .NET host：`C:/Program Files/dotnet/dotnet.exe`，SHA256
  `cbb1746f9b08dd9825129d451d99869e84e9024e62c804dede22c9fb61e0291d`。
- SDK目录`C:/Program Files/dotnet/sdk/10.0.300`，runtime目录
  `C:/Program Files/dotnet/shared/Microsoft.NETCore.App/10.0.8`存在。
  这不代表.NET10等于Unity Mono；不使用.NET10-only行为宣称Unity兼容。
- 目标绝对根：
  `G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission/.artifacts/codedb/slice-d1/runs/d1-ipc-01/`。
  本轮Test-Path为false；git check-ignore确认project/Assets、project/Library与logs样例
  均由/.artifacts规则覆盖。本轮没有创建目标。

## 2. 后续允许创建的精确子目录

在上述唯一根下创建`project/Assets`、`project/Packages`、`project/ProjectSettings`，
只供真实A locator识别新的合成项目；不是打开了Unity。创建`clients`、`logs`、
`evidence`、`dotnet-home`、`nuget-empty`、`nuget-cache`、`package`保存工具生成物。
project不得含旧control/activation/credential/Provider/索引，存在即拒绝。
所有目录解析后必须仍位于目标根，遇到reparse/目标已存在或hash变化停止，不删后重试。

先生成精确输入清单：D0当前20源码与hash、拟新增host/contract/transport源文件、
fixture策略、C#验证源、工具路径/版本/hash、输出路径、操作记录和退出身份。
候选package只保存本次受控运行所需闭包，不改根Package或生成payload。

## 3. 待实施的文件与命令

后续源码卡限定新增独立host控制contract/credential/transport及专用harness、专用C#
验证client；仅在需要时扩现有authority/共享budget有限seam。新ticket/reserve与业务
route重构不混入首个传输验证，work方法在真实adapter/R1未接通时明确拒绝。
bootstrap/握手测试里的Editor principal只是TEST_ONLY fixture，不能冒充实际Unity认证。

预期新增harness：`com.rice.ai-codedb/Tests~/test-codedb-session-host-transport.mjs`。
只有该文件在正式源码交付、被冻结验真并获本卡运行授权后，才允许单次命令：

`& 'F:/Program/nodejs/node.exe' 'com.rice.ai-codedb/Tests~/test-codedb-session-host-transport.mjs' --run-id=d1-ipc-01`

上面是未来接口约束，当前文件不存在，不是现在可执行的命令。harness应拒绝未知参数，
不允许任意projectRoot、credential路径或重试开关；所有动作只作用于本卡精确目标。
它在本地创建真实SessionAuthority/WorkAdmission/C channel，新host唯一publisher；
用.NET10 console验证客户端测试实际pipe，不能以纯内存seam代替管道验收。

C#项目为专用net10.0 console，无第三方PackageReference；global.json只在clients内
固定SDK10.0.300。构建前确认对应Reference Pack存在，缺失立即停止，不联网补装SDK。
dotnet CLI home/NuGet包目录指向本run目录，禁遥测和首次外部初始化。
本地空包源离线restore后build/run，不改用户NuGet配置，不访问外部feed。
具体argv与环境表由harness交付记录；任何额外package restore请求均为越界。

host与Node harness使用同一可信本地operation计时；C#只作为有界验证client，不接收
远端副作用grant，不执行mutation、stop或QPC实现。host自身由本地harness按固定
验证流程安全收尾，C#在自己的验证流程后退出；不通过远端stop假装关闭R1。

## 4. 显式实验策略候选（非产品值）

D0的26字段原fixture保持，transport另有如下有限策略，但所有认证/会话/读/订阅
必须转接同一D0项目ledger；不能各自按满额独立计数。认证→session/read的转接
须明确reservation transfer与settle责任，禁止先释放再留未settle回调。

| 宿主/实验字段 | 候选值 |
|---|---:|
| maxConnections / maxUnauthenticatedConnections | 8 / 2 |
| maxHandshakeMs / maxReceiveFrameMs / maxSendMs | 1000 / 1000 / 1000 |
| maxFrameBytes / maxHeaderBytes / maxBodyBytes | 524288 / 131072 / 65536 |
| maxActiveRequestsPerConnection / maxPendingSnapshotWaitsPerConnection / maxPendingWorkWaitsPerConnection | 4 / 1 / 1 |
| maxPendingSendFramesPerConnection / maxPendingFramesPerConnection | 1 / 2 |
| maxPendingSendBytesPerConnection / maxProjectPendingSendBytes | 524288 / 2097152 |
| maxCredentials / maxCredentialBytes | 8 / 16384 |
| maxControlSessions / maxSubscriptionsPerSession / maxQualificationResultsPerSession / maxQualificationResultBytesPerSession | 8 / 2 / 2 / 4096 |
| maxRunMs / maxEvidenceBytes / maxSampledChildRssBytes | 120000 / 67108864 / 536870912 |

frame闭合规则：`maxFrameBytes >= maxHeaderBytes + 6*maxBodyBytes`（JSON字符串最坏
转义保守界），解包后body仍独立<=65536。元数据/嵌套限制必须在codec实际编码测试中
验证，不以表格算术代替实现内存/解析深度边界。secret不计入公共日志。
这些仅为首个有限实验建议，不是D1产品限额，不从成功测试推出代表性吞吐/SLA。

## 5. 固定验证清单

一次完整运行，固定12组，组内必要边界步骤预先列明；首个异常停止后续组，不自动重试。

1. exact parse/canonical跨Node/C#一致：合法帧成功，额外字段/重复key/非法UTF-8拒绝；
   固定HMAC transcript向量与proof字节完全一致。
2. 私有bootstrap配对/双向握手；MCP/Viewer不能凭role字段升级为Editor/Producer。
3. 当前project/binding/owner/endpoint验证；旧owner/credential/proof重放拒绝。
4. 连接/握手/credential与共享auth容量N/N+1；半包/慢auth保留占用直到settle。
5. 两MCP session+Viewer通过一个host/C通道；snapshot.read/subscribe不启动query/观察。
6. 先由合成source/worker提交一个非空、可解析的严格snapshot；Node与.NET各成功
   读取一次`status=Ok`、非null `snapshot_revision`和非空snapshot_json，随后一次
   已提交revision推进也可读取；另测无snapshot时的严格错误，不能把全是错误计作PASS。
7. latest-only订阅、单pending snapshot wait；保持next pending时同连接仍能read、
   unsubscribe和detach；客户端取消/断连不影响其他session。
8. 帧/body最坏转义及N/N+1，超限先拒绝再分配；无无界buffer或任意data。
9. 慢receiver/不读peer产生backpressure，发送总量和每session上限拒绝可归因。
10. 截止覆盖原握手/接收/等待/发送；重连不重授旧challenge或操作期限；重复资格
    challenge在最近保留窗口返回原结果，更旧记录有界拒绝。
11. 未接通work/Producer/admin/远端stop明确不可用，无业务副作用或假成功结果。
12. 自己持有的C# client实际exit、host本地安全收尾与publication worker settle分别记录，
    Node不向Unity/MCP/其他外部进程发送终止；关闭重建不能绕过未settle容量。
    同一session的两个共享membership分别wait/cancel，取消其中一个不影响另一个。

完整C回归和D0受影响回归的具体命令由源码变更确定；过滤必须显式记录SKIPPED。
读静态代码/设计向量不能算12组运行PASS；人工Unity场景仍NOT_RUN。

## 6. 停止/保留/证据

任一身份、路径、工具hash、Reference Pack、构建、运行组或资源阈值异常立即停止
后续动作。保留本run原日志/脱敏trace/源清单/候选/结果/子进程身份与未settle证据。
本地harness先安全停止自己的新请求和发送；无法证明实际exit则记Unknown/Failed，
不以超时当退出、不重跑、不创建第二run、不请求外部kill。
12组结束或原120秒窗口结束后不扩时追加采样；未完成的组记NOT_RUN。

不递归删除任何目录；生成物保留供审核。另行回收时先给精确路径清单与存活证明。
最终报告分开：SOURCE/IPC/.NET10、C/D0回归、未运行Unity/业务/R1/性能/发布。
唯一Coder终态停写、父会话manifest验真后才准入只读Verifier；findings一次返回用户。

本卡当前只是具体可审阅操作草案，源码与harness未实现；不能因此授权执行上面的
未来命令。技术早期门槛与源码实现卡确认后，运行授权另行落实，原则不重问。
