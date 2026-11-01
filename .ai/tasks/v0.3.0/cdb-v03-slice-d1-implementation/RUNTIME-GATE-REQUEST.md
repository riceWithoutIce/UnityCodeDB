# D1 首轮实际 IPC 运行门槛申请

状态：`READY_FOR_USER_RUNTIME_AUTHORIZATION / HARNESS_NOT_YET_CREATED`

当前源码已通过离线 contract 11/11、fake socket transport 14/14；本附录只把下一批实际运行边界固定下来，不启动进程、不创建目标、不修改 Package。

## 本批目标

在当前 worktree 的唯一新鲜目标下，验证 Node host transport 与 .NET 10 有界客户端的真实 Windows named pipe 收发；使用合成 source/worker 发布一个非空 strict snapshot，验证认证、快照读取、订阅、长 `next`、同连接快读/退订/detach、错误映射、N/N+1 资源上限和安全收尾。

这批不接入 Unity、Manager、MCP、真实 Provider、真实 Editor lease、mutation、远端 stop、R1 或产品容量冻结。

## 精确目标

`G:/RiceProgram/UnityCodeDB/.worktrees/cdb-v03-install-quarantine-admission/.artifacts/codedb/slice-d1/runs/d1-ipc-01/`

只允许创建：

- `project/Assets`, `project/Packages`, `project/ProjectSettings`
- `clients`, `logs`, `evidence`, `dotnet-home`, `nuget-empty`, `nuget-cache`, `package`

目标必须在运行前确认不存在；若已存在、包含旧 control/activation/credential/Provider/index、含 reparse point，或解析后越界，立即停止，不删除重试。

## 允许的进程与输入

- Node：`F:/Program/nodejs/node.exe`，只运行本仓库新增 host/fixture harness。
- .NET：`C:/Program Files/dotnet/dotnet.exe`，只运行目标目录内 net10.0 验证 client；不联网 restore，不修改用户 NuGet 配置。
- 合成 authority/source/worker 只在本批 harness 内存或目标目录内运行，不读取 Test7/Test8，不启动 Unity/MCP/Provider。
- 运行前必须生成输入清单、工具版本/hash、源文件清单、目标解析结果和退出身份记录。

当前尚缺 `test-codedb-session-host-transport.mjs` 真实运行 harness 及专用 .NET client；它们必须在获得本批授权后先落盘并通过父会话清单验真，随后才能运行一次。

## 固定策略与 F1 组合

沿用操作卡候选策略，不晋升为产品值：

- connections 8 / unauthenticated 2
- handshake/receive/send 1000 ms
- frame 524288 / body 65536
- active requests 4；pending snapshot wait 1；pending work wait 1
- pending send queue 1；total in-flight + queued frames 2
- pending send 524288 bytes/connection；project 2097152 bytes

F1 必须显式记录：

1. 单连接 1 个并发 `snapshot.read`：PASS。
2. 单连接 2 个并发 `snapshot.read`：PASS，两个 response 均关联正确 request_id。
3. 单连接 3 个并发 `snapshot.read`：按当前策略触发发送超限并关闭该连接；记录为容量边界结果，不作为失败或吞吐声明。
4. 单连接 `next` pending + `read` + `unsubscribe/detach`：控制请求可继续完成，等待被唤醒，计量归零。
5. 两个独立 session 通过同一 host/C channel：一个连接关闭不影响另一个。

## 停止条件

首个异常立即停止后续组，不重试、不扩时、不创建第二个 run、不切换 owner、不 kill 外部进程。保留原始 stdout/stderr、脱敏 trace、socket/child PID、未 settle 计数和目录清单。

无法证明 Node/.NET client 实际退出时记为 `Unknown/Failed`；服务收尾和 OS 进程退出分开记录。运行结束后不自动清理目标。

## 预期命令形状

运行授权后，先实现并验真：

```powershell
& 'F:/Program/nodejs/node.exe' 'com.rice.ai-codedb/Tests~/test-codedb-session-host-transport.mjs' --run-id=d1-ipc-01
```

命令只允许这一个 `--run-id`；未知参数、任意 projectRoot、credential 路径、重试/延时开关均拒绝。若 harness 实际命令或输入清单发生变化，需停止并重新申请。

## 明确不计入本批结论

真实 Unity Mono 兼容、Unity/Manager Play→Edit、Test8、MCP consumer、真实 authority worker/source、Editor 资格/lease、R1 原 deadline、journal/阶段许可、服务收尾、产品配额/性能、Package/发布均保持 `NOT_RUN`。
