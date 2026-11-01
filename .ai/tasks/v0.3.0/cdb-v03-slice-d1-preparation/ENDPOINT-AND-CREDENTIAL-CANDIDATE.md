# P-1 候选：项目宿主发现与按角色能力凭据

状态：`C1_USER_CONFIRMED / EXACT_PROTOCOL_DETAILS_DRAFT / NO_IMPLEMENTATION`。
用户已整体确认C1–C4，本文C1信任/角色/引导原则冻结；后续exact消息细节见
HOST-CONTROL-EXACT-DRAFT.md，尚未以实现或运行证明其成立。

## 信任边界与身份来源

建议V1按同一Windows登录用户的本地开发工具工作：当前用户及其加载的Unity Editor/
项目Editor插件是受信任主体；服务区分不同项目、owner、客户端与能力角色。
不宣称隔离当前用户主动注入/读取其他受信任进程内存或主动窃取凭据。
若需求包含对抗恶意同用户进程/Editor插件，本方案不满足，需另选OS隔离/身份模型，
不能只增加随机token后称其解决。

每个credential由取得项目ownership的新host签发，签发时固定完整project/binding/owner、
principal、role、scopes与credential_id。客户端提交的role只能与该记录相等，不能决定
授予的角色。Editor、MCP、Viewer、各Producer使用不同credential；禁止通用admin token
让client自选角色。普通用户API无签发Editor或Producer凭据的方法。

## 启动与引导链

1. 可信Editor启动owner在后台解析新locator并验证新host装配的源码/候选摘要与绑定。
   对新鲜目标取得真实项目ownership后，host才启动新endpoint；首个Editor请求不能
   通过伪造existing control资料使host跳过A的fresh-only或未来E迁移门槛。
2. 启动进程的私有stdin/stdout引导通道用于配对一次性bootstrap challenge与完整身份，
   并交付Editor和Viewer各自的能力凭据。引导通道不是普通业务endpoint，限一次、
   有界超时/字节/身份验证，不把secret写argv或stdout公共日志。
3. 普通业务消息走新的项目named pipe，使用已签发能力完成挑战认证；发现记录本身
   不授角色。旧pipe_name/auth_token、PID、UUID、路径存在均不赋予能力。
4. Editor能力在本次Unity会话内保留，可用SessionState作为待验证的reload保持机制。
   官方只承诺跨assembly reload保存、Unity退出清空；它不是加密secret store，也不
   证明连接/lease仍有效。恢复后重新验证当前binding/owner、凭据、原drain窗口和
   新Editor资格；不从“SessionState里有token”生成Ready/续期或创建第二host。
5. Manager仅得到Viewer能力/句柄；关闭重开不重新获取Editor资格或触发业务。
   Coordinator/observation/operation producer由各真实业务owner装配时通过私有引导
   获得该admission的专有能力，不从MCP角色升级。
6. MCP使用者通过当前用户可访问的项目局部MCP专用credential交付物加入；该交付物
   只包含MCP允许范围，不含Editor/Producer/操作owner的能力。由可信host首次签发，
   不由普通MCP调用签发自己；本机用户/目录访问权限必须检查成功才写入或读取。
   单个credential可绑定两个不同session；两个session分别计量、授权和取消，不把
   shared principal当共享inflight。能力是V1当前用户边界内的持有证明。

生产凭据仅在未来授权运行中生成；本轮不生成、不读取真实token。
secret为随机高熵值，host在owner寿命内只保留完成双向认证所需的密钥材料；诊断
仅记credential_id/拒绝原因，不回显secret，不把密钥写入公共发现/日志。

## 独立发现工件的候选exact字段

候选文件：新authority根的`endpoint.json`，位于
`AIWork/.runtime/codedb/control/supervisor/endpoint.json`。
候选exact shape：

`{schema_version,kind,project_identity,binding,endpoint_epoch,pipe_name,host_protocol_version}`

schema_version=1，kind=codedb_session_endpoint；binding复用冻结完整binding的严格定义；
endpoint_epoch为本owner一次endpoint身份，pipe_name只允许本机named pipe；
host_protocol_version是独立宿主协议版本，不复用snapshot schema编号。
无secret、UTC资格期限、Ready、PID成功依据或旧state字段；不扩四份冻结schema。

记录在host可接受新绑定后原子写入，并核对当前lock/owner；它不代替publication成功
凭据。客户端先验证新owner/完整binding，再读取本owner发现记录并完成双向配对认证；
记录匹配但认证失败只拒绝当前连接，不寻找旧根/旧credential。
重启/owner变更需要新凭据。正常本owner退出后撤销能力、关闭endpoint并记录收尾；
文件即便残留也不保活或授权。E未来inventory须精确包含这些新工件，不能整体删根。

MCP专用credential交付物在同authority根独立owner-scoped目录下，候选
`credentials/mcp.json`；精确secret字段/权限校验/持久化方式在最终宿主契约定稿，
不沿用旧auth_token字段，不让客户端自行指定另一个凭据路径。Editor/Producer能力
不放入此文件。若本机权限模型无法满足已确认信任边界，停止并报告，不退回公共文件。

## 会话/lease/授权的不同作用

credential证明有权以该角色建立session；session拥有自己的waiter/inflight。
Editor lease仍由真实Editor发出有序新资格，host在自己的单调域记录并裁决；heartbeat
不是operation授权，重复旧资格不续期。首次签发新的lease是一个新资格事件，不把
已失效lease或现有work的原deadline按收包重授；跨进程时效方案仍受P-2的R1约束。
真实业务authorize继续逐调用者、逐route执行，Viewer/MCP能力不越权成为mutation
preflight或journal成功凭据。所有凭据在owner失效、显式退休后无法重开资格。

## 有界性与落地前验收

连接/未认证连接、握手数/字节/超时、凭据登记数/字节、会话、接收帧、待发帧/字节
及未settle回调有显式宿主策略；与D0项目账本同一宿主总量，不另有无限缓冲。
每个发送只保留有界最新snapshot或当前有限响应；socket backpressure不占publisher
提交路径。超过任一上限拒绝/关闭本连接，不能新建authority扩容。

实现准入前须补：exact握手/业务帧/凭据工件、编码长度、有限错误与秘密脱敏、
跨Node/C#样例、引导失败和reload恢复测试卡、目录权限可验证路径与发行装配。
原则已确认，后续exact协议与操作细节仍须集中review，不能凭本文宣称安全/Unity行为已验收。
