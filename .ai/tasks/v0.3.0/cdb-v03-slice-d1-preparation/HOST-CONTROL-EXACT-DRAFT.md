# D1 宿主控制 exact 契约草案

状态：`REVISED_EXACT_DRAFT / P1_P2_REPAIRS_APPLIED / IMPLEMENTATION_NOT_STARTED`。
以下是新宿主专属协议，不修改四份冻结wire schema。机器字段集在HOST-CONTROL-CONTRACT.json。
每个对象字段全部必填，未知字段/重复key/非法UTF-8/BOM/非有限数/不匹配tag拒绝；
null只在明列位置合法。严格canonical JSON沿用现有contract的排序/编码规则。

## 1. framing、身份与独立错误

帧为4字节大端uint32长度+该长度UTF-8 canonical JSON正文。读到长度先检查cap，
合格才申请内存；partial frame有原接收期限。禁止无界buffer或JSON行累计。
协议字符串/schema版本和所有id/hash上限见机器表；project_identity/binding严格
复用现有snapshot-wire定义的类型/校验，不增加字段或旧别名。

握手后request exact：
`{schema_version,kind,request_id,project_identity,binding,endpoint_epoch,session_id,sequence,method,payload,proof}`。
kind=codedb_host_request；schema_version=1；sequence为本session递增的正安全整数；
request_id为有限相关id，不是业务operation key。payload按method的有限discriminated
union验证，不是通用扩展data。proof=HMAC-SHA256(secret, canonical unsigned-frame)，
带独立上下文字符串防止握手/请求/响应互相重放。跨重连不能复用sequence或旧session。

response exact：
`{schema_version,kind,request_id,project_identity,binding,endpoint_epoch,session_id,sequence,status,payload,proof}`。
kind=codedb_host_response；sequence对应被接纳请求，status只为Ok/Rejected/Busy/
Cancelled/DeadlineExceeded/Closed。payload是该method结果或host_error有限对象。
宿主验证失败只拒绝当前请求/连接；不改变健康authority或尝试旧协议。
无法安全关联/认证的握手失败只关闭连接，不用未经认证的错误内容改变客户当前状态。

host_error exact：`{code,retry_after_ms}`。code仅允许机器表列出的有限宿主控制原因，
包括身份/角色/帧/容量/未接能力；retry_after_ms为null或显式有限整数。
这些不扩既有codedb_error的十个code，不把OPERATION_CONFLICT/DRAIN_TIMEOUT写入snapshot。
publisher失败仍按既有完整wire错误交付，不将候选快照包装成成功payload。

签名字节固定为`UTF8(context) || 0x00 || UTF8(canonical(unsigned_object))`；HMAC key是
原始credential secret bytes，输出小写hex SHA-256，unsigned object不含proof。
canonical规则复用现有contract：对象key按字典序、数组保序、UTF-8 JSON、有限数值，
拒绝重复key/BOM/非有限数。合法 wire 和唯一握手组合向量见 HOST-CONTROL-LEGAL-VECTORS.json；原
HOST-CONTROL-VECTORS.json 保留为密码学算术历史，其 hash 前缀不满足冻结 binding，不能作 wire 正向验收。

## 2. endpoint与credential工件

endpoint exact：`{schema_version,kind,project_identity,binding,endpoint_epoch,pipe_name,host_protocol_version}`。
kind=codedb_session_endpoint，两个版本当前候选均1；本机pipe名有限ASCII，必须与当前
owner的endpoint_epoch一致。无secret/Ready/PID成功凭据。读文件仅定位当前endpoint，
仍需owner/binding验证和双向credential认证；读取失败不扫描旧根。

MCP credential交付物 exact：
`{schema_version,kind,project_identity,binding,endpoint_epoch,credential_id,principal_id,role,scopes,secret}`。
kind=codedb_mcp_capability，role恒MCP，scopes仅允许宿主已接通的query路由。
secret为32随机字节的64小写hex，不出现在任何普通request、endpoint、日志或argv。
host内credential记录固定该credential的role/principal/scopes，不信任client自报权限。
文件路径固定owner根credentials/mcp.json，Windows当前用户访问边界实际校验成功才读写；
保留C1同用户受信任工具边界，不宣称这可抵抗当前用户主动盗取能力。

Editor与Viewer各自能力只经配对的私有bootstrap管道交付，不写MCP文件。
bootstrap request exact：`{schema_version,kind,project_identity,binding,bootstrap_nonce,package_content_sha256}`；
kind=codedb_host_bootstrap。response exact：
`{schema_version,kind,project_identity,binding,bootstrap_nonce,endpoint,editor_capability,viewer_capability}`；
kind=codedb_host_bootstrap_result。Editor/Viewer capability 的 kind 均为 codedb_role_capability，
对应位置 role 严格恒 Editor/Viewer；两个 capability 使用独立 id/secret，不与 MCP kind 混用。
bootstrap通道是启动owner与已校验host的专有stdin/stdout，一次且有限；stdout在该通道
只承载bootstrap帧，普通日志写单独脱敏通道。候选package摘要不是锁ownership替代物。
私有管道配对失败立即停止引导，不把公共named pipe当备用bootstrap。

## 3. 握手状态与回执

Connected → HelloReceived → ChallengeIssued → Authenticated；任何失败/原期限到期
只进入Closed。每连接最多一个未settle认证，计入项目auth/握手和字节预算。

- hello exact：`{schema_version,kind,project_identity,binding,endpoint_epoch,credential_id,role,client_nonce}`；
  kind=codedb_host_hello。client_nonce是新32字节hex，不用客户端PID或UUID证明身份。
- challenge exact：`{schema_version,kind,project_identity,binding,endpoint_epoch,credential_id,client_nonce,server_nonce,proof}`；
  kind=codedb_host_challenge。host证明持有对应secret，proof覆盖hello+未签名challenge，
  唯一签名对象为 `{hello:<完整已校验hello>,challenge:<challenge去proof>}`，
  上下文codedb-host-v1/server。client先校验该proof，再发送自己的proof。
- authenticate exact：`{schema_version,kind,credential_id,client_nonce,server_nonce,proof}`；
  kind=codedb_host_authenticate，proof覆盖同一 `{hello,challenge去proof}` 对象，使用client独立上下文；
  authenticate 自身 proof 不进入该签名对象。
- authenticated exact：`{schema_version,kind,project_identity,binding,endpoint_epoch,credential_id,session_id,principal_id,role,scopes,client_nonce,server_nonce,proof}`；
  kind=codedb_host_authenticated，proof覆盖该对象去proof，独立authenticated上下文。

server_nonce一次使用，auth计时从原Connected准入起，client/server校验都不能重授
截止。secret不存在/role不匹配/旧owner直接拒绝，不能泄露其他credential存在性。
challenge已过期不接受，即便proof正确；client重新认证也不能撤销不可逆retirement。
每session拥有独立sequence、最多4个active request（包括pending wait）、最多1个snapshot
wait、最多1个work wait。发送器为单writer在写1帧+最多1帧待写队列，总量最多2帧；
每连接在写和待写合计字节最多524288，项目合计2097152。pending-send帧计数指待写队列，
所有在写/待写字节同入ledger；排队时捕获原send截止，进入writer不重计。
接收端仅一个有原期限的partial frame，不持有无界接收队列。控制/快读请求可在长wait存在时继续接纳，response
按request_id关联，sequence只在request被接纳时递增，不强制完成顺序。pending send
按frame与字节上限拒绝，关闭/取消/退订优先唤醒本session wait并释放其wait槽，不能借开新
连接绕过项目上限。两个MCP session可持同role capability，仍逐调用者业务授权，
不能因同principal免除限额。身份密钥不是preflight执行许可。

## 4. 有限method与角色

| method | payload exact | 角色和作用 |
|---|---|---|
| snapshot.read | `{}` | Viewer/Editor/MCP已认证后读C已提交snapshot；无query或探测 |
| snapshot.subscribe | `{}` | Viewer/Editor/MCP，分配有限订阅id |
| snapshot.next | `{subscription_id,wait_ms}` | 仅本session订阅，单pending wait；latest-only |
| snapshot.unsubscribe | `{subscription_id}` | 只关闭自己的订阅 |
| session.detach | `{}` | 只断开自己的会话/等待，不中断其他执行 |
| editor.challenge | `{recover_drain_id}` | 仅Editor能力；新鲜资格挑战，recover可null |
| editor.respond | `{qualification_id,server_nonce}` | 仅同Editor/session，应用原challenge截止 |
| work.submit | `{operation_key,kind,route,scope,payload_json,payload_sha256,expected_snapshot_revision,request_ms}` | 一次调用进入 WorkAdmission；不建立 transport ticket |
| work.wait | `{membership_id,wait_ms}` | 仅本session该 membership；重新检查资格/权限 |
| work.cancel | `{membership_id}` | 只取消自己的 membership/wait |

snapshot.read/next成功payload exact为`{snapshot_json,snapshot_revision}`；snapshot_json
为现有严格wire snapshot的canonical文本且必须非空，内容仍独立受64KiB限额。
成功 outer status 为 Ok，snapshot_json 必须通过冻结 snapshot-wire 的 codedb_snapshot 分支，
且 snapshot_revision 非空并与正文一致。C 通道错误 payload 直接是完整冻结 codedb_error，
所有十个冻结 code 原样保留；outer status 在 code=BUSY 时为 Busy，其余为 Rejected。
不使用缩略 `{code,current_revision}`，不把错误包装为 Ok。局部等待结束仅允许
Cancelled/DeadlineExceeded/Closed + exact `{}`。首轮真实 IPC 验证仍须先有合成
source/worker提交非空快照并获得一次Ok读取，再测完整错误。
subscribe返回`{subscription_id}`，unsubscribe/detach返回`{closed}`；
后续 work.cancel 成功目标形状为 `{closed,membership_id}`，首轮该业务方法不开放。
订阅id、operation_id和membership_id均由host签发；wait/cancel必须携当前session-owned
membership_id。operation_id只标识共享执行，不能单独选择某个等待者；不能仅知id访问
他人结果。每session的membership登记有界，终态句柄沿用业务key/history上限；所有Ok结果的
布尔值、ID、revision、wait_ms、snapshot_json/result_json均按机器表wire_value_types验证。

Editor challenge返回`{qualification_id,server_nonce}`，host自己保存本次原单调起点/
截止、binding/credential/session和recover_drain_id；不信任远端performance.now或UTC。
回应只有在原挑战仍有效、原恢复窗口未关、当前owner可接纳时生效；lease结束不晚于
这次已捕获qualification截止，不能按回应收包时重新开始同一窗口。成功返回`{accepted}`。
每session最多一个pending qualification、最近两个已确认结果和固定4096字节结果预算；
旧于保留窗口/已失效的qualification_id返回REPLAY_REJECTED，不重新授lease。
最近保留的重放只返回原结果且不续期。新资格不是现有work的新期限或副作用权限。
普通heartbeat无法替代显式recover。真实Editor链和客户端上游lease父期限如存在，须
R1额外证明；此挑战机制不自称满足所有远端时效/进程存活要求。

work.submit由host一次性校验并调用同一WorkAdmission owner，捕获operation原deadline、
key/history、共享flight和session-owned membership；transport不保存第二份ticket、
幂等记录或独立deadline。相同key/content/revision/request_ms由WorkAdmission返回原
operation与新membership；改变则Conflict。response为
`{operation_id,membership_id,disposition}`，disposition=Accepted/Joined。
wait/cancel使用membership_id；后续结果带同一 membership_id，目标为已限定typed result
或 `{operation_id,membership_id,reason}`；首轮不开放业务成功，
不返回任意业务data。transport认证/连接资源在调用未settle前保持占用，不能先释放再
转交D0，也不能以新连接重建绕过D0容量。

R1尚未关闭、真实route未接通或真实Editor资格缺失时，相关work方法返回
CAPABILITY_UNAVAILABLE/EDITOR_OFFLINE，不发远端副作用。首轮传输验证只验证
snapshot/握手/session隔离；合成work必须标SYNTHETIC_ADAPTER，不计真实D1业务PASS。
producer登记/事实、业务admin与stop不开放为这些普通method，仍需专属owner能力接口。

## 5. 原期限、计数和发送

所有operation映射到D0的deadline是同host自己保存的值，外部request不携performance.now。
保留key重放优先于新revision准入，内容不变映射到同一原本地请求。caller wait_ms只是
自己等待上限，不能更改flight或其他membership。reserve不解决远端R1，跨域证明仍OPEN。

frame、body、payload_json/result_json、retained bytes、active request、wait和pending
send分别计量；64KiB业务正文加JSON
转义和身份封装后可能更大，frame上限必须按最坏编码与完整binding闭合，不能假设只
加固定几百字节。新策略无生产默认，transport/ticket/credential容量纳入同一宿主有限总量。
慢peer每个订阅只保留最新值、有限pending send，sender不得阻塞唯一publisher。
socket写回或client取消不证明底层work/auth已结束；未settle计数保留。

## 6. 定稿要求

本稿具体字段已按本批P1/P2修订，仍需源码前最终复核。跨语言canonical/HMAC向量、
角色method矩阵、帧最坏大小计算、权限/秘密交付和N/N+1 fixture表已补入配套工件；
首轮正向读取要求见IPC-VALIDATION-OPERATION-CARD。只在新准备目录存设计工件；
本轮没有生成credential、管道或任何执行适配代码。


本轮表示细节由 Planner 在既有源码授权范围内明确，见
../cdb-v03-slice-d1-implementation/HOST-CONTROL-IMPLEMENTATION-DECISIONS.md。
源码和离线 fake socket 证据不等于实际 Windows named-pipe、Unity 或首轮 Node/.NET IPC 验收。
