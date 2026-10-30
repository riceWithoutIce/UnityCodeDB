# Test6 单次 Manager / Reload 验收：人工步骤

状态：工具已准备；Unity 场景尚未执行。使用当前既有 Test6、当前候选和现有
场景，不安装、不修改文件、不点击 Refresh/Repair/Restart/Install/Uninstall。

1. 正常关闭 Test6，回复已关闭并提供你选择的 Unity.exe 完整路径。开发会话不
   自动搜索 Editor。若关闭时自然卡住，报告并暂停；不要为本测试强杀后重试。
2. 根据你提供的 Editor 路径，开发会话给出本轮专用启动命令；由你执行。
   已准备的启动脚本是本 worktree 下：
   `.artifacts/tests/cdb-v03-runtime-manager-reload/human-01/launch-manual.ps1`。
   它要求人工提供 `-UnityEditor` 及 `-EditorClosedConfirmed`，只在本次 Unity
   子进程设置诊断变量，并写专用 Editor-Test6.log；重复启动会被拒绝。
3. 打开后最多等待 120 秒，无编译错误、Manager Ready 时回复“诊断启动后 Ready”。
   **此时先不切 tab、不进入 Play**；开发会话采集一次基线后通知你继续。
4. 基线完成后，使用 Manager 的两个现有 tab 切换，保持窗口可见约 10 秒，然后
   关闭 Manager 窗口（不是 Unity）。已恢复显示的 Manager 可直接使用。
5. Enter Play 一次（最多等待 120 秒），成功进入后 Exit Play 一次（最多等待
   120 秒），返回 Edit/Ready 时回复。期间不保存场景或资产、不改变 Play 设置。
6. 开发会话采集一次终态并分析。保持 Unity 打开，不为收尾测试关闭 Editor。

任一步出现错误、无法进入/退出 Play、状态无法在上限内恢复，保留界面信息并停止，
不重试、不重新启动。整个场景约 8 分钟预算，不等待随机故障或测试退出 hang。

人工只需要完成这些操作。计数、owner/instance 归属与日志由开发会话读取；不会
要求人工检查 PID、哈希、JSON 或抓瞬间。真实 MCP 调用次数保持 0。

技术侧预定命令（不是要求人工运行）：

```text
node .ai/tasks/v0.3.0/cdb-v03-runtime-manager-reload/collect.mjs baseline --run .artifacts/tests/cdb-v03-runtime-manager-reload/human-01 --human-ready
node .ai/tasks/v0.3.0/cdb-v03-runtime-manager-reload/collect.mjs final --run .artifacts/tests/cdb-v03-runtime-manager-reload/human-01 --human-edit-ready
```

每条仅在对应人工报告后运行一次。每个快照读取固定白名单，不轮询、不调用 IPC、
MCP 或进程探测。出现缺失/截断/身份变化时保留首个错误，不通过重复采样补齐。
