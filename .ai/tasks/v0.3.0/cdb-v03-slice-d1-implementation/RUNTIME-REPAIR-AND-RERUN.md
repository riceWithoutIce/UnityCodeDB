# D1 IPC 运行修复与重开记录

`d1-ipc-01` 已保留为启动前失败现场：harness 未创建 `clients/Probe`，因此 Node named pipe 与 .NET client 均未启动。

用户已重新授权修复该目录创建缺口并使用全新目标 `d1-ipc-02` 执行一次相同边界的受控 IPC 运行；`d1-ipc-02` 随后在 listen 前因 synthetic `generation_id` 不符合冻结 schema 而停止。用户再次授权修复 fixture 校验并使用全新目标 `d1-ipc-03`，不得删除或覆盖 `d1-ipc-01`/`d1-ipc-02`，不得重试旧目标。

修复范围只有：

- harness 固定 run id 改为 `d1-ipc-02`；
- fresh target allowlist 增加 `clients/Probe`；
- synthetic binding 使用合法 `generation_id=poc.2`；
- binding、endpoint、Viewer capability 和模板文件在目标创建前复核；
- 当前运行命令只接受 `--run-id=d1-ipc-03`。

其余策略、停止条件、Unity/MCP/Provider/R1 边界保持原运行门槛不变。
