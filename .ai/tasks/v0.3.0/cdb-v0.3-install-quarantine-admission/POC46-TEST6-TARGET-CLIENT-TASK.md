# Test6 poc.46 新客户端有界验收任务

日期：2026-10-27。状态：COMPLETED / FUNCTIONAL_PASS / RESPONSE_IDENTITY_LIMITED。
用户已转交目标会话回执，见 POC46-TEST6-TARGET-CLIENT-RESULT.md。本任务已停止，
不得重跑本任务单或把下文的原执行授权解释为追加调用授权。
用户已同意新客户端一次 status → 一次固定查询验收。请用户在 Test6 工程上下文
新建 Codex 聊天并转发本任务；开发会话不代调工具，不自动创建或发送聊天。

## 起点与只读预检

实际 cwd 必须为 `G:\RiceProgram\Test\CodedbTest\CodedbTest_6`。
记录宿主明确提供的聊天 ID；未提供就记 not provided，不扫描或猜测。
人工已报告无编译错误、安装成功、Manager Ready；执行前应等待新探针正常导入
完成且仍无编译错误。不要手动刷新、重连或启动组件来改变起点。

只读核对以下具名文件：Packages/manifest.json、Packages/packages-lock.json、
.codex/config.toml、下列 pointer 和 instance.json、查询探针，以及引用 Package 的
package.json、Editor/AICodedbSupervisorBridge.cs。不要扫描其他运行时目录。

基线如下：

- Package 与 lock 引用均为
  `file:../../Packages/e7b65d5-poc46-handoff/com.rice.ai-codedb`。
  相对引用以项目 Packages 目录为基准解析。
- Package 为 0.3.0-preview.5；Bridge SHA-256：
  `5bf31347fd9f1c9017bfaf8fc847214e4f861b9ceaabc71c5fe7658d90dfd1fc`。
- 项目 MCP 注册：`codedb-codedbtest-6`，command=`node`，cwd 为上述工程根；
  args=`["AIWork/codedb/wrapper/codedb-project-wrapper.mjs","--root","."]`，
  startup_timeout_sec=120。
- Pointer：`AIWork/.runtime/codedb/control/current-instance.json`，SHA-256：
  `4c1eb01fab76cc9bae0d1a444a0ddd4174f2b0006295e0d52be6d9e1359ea2ad`。
- project_identity：
  `sha256:3a4ae83558fd056e9c9200b1f93f3701ae41c0d833aa5f283b59820600dab8f6`。
- instance_id：`0beb8fc386634013b3f21cd402a8d8c7`。
- activation_epoch（pointer）：`f306eb36637544498f77d1f471e32a9f`。
- Instance：`AIWork/.runtime/codedb/instances/0beb8fc386634013b3f21cd402a8d8c7/instance.json`，
  SHA-256：`84543c35f6de38585ecbbc8f0350350c15d7783ff0e27f0c136c63cd7d0e372e`。
- Instance state=READY，generation=poc.46，sequence=46，Package=0.3.0-preview.5。
- generation manifest SHA-256：
  `fcf62785e22adf18068c16483e17d5318f50cc09cf291ac79c6d215313e96c58`。
- 探针：`Assets/CodeDBValidation/CodeDBQueryProbeTest6.cs`，165 bytes，SHA-256：
  `09a7567705406fb89c22c96cabc24a726ca356a333bb9e2588bb3ecc0aaca489`。
  第 5 行：`        internal const string Marker = "CODEDB_V03_TEST6_POC46_20261027";`。

当前客户端工具目录必须实际暴露：

```text
mcp__codedb_codedbtest_6__codedb_status
mcp__codedb_codedbtest_6__codedb_text_search
```

任一基线冲突或目标工具缺失就停止，报告调用次数 0。不得替换为其他工程工具，
也不为发现工具执行其他 CodeDB RPC。报告所有可见目标工具名称即可。

## 唯一调用序列

1. 目标 `codedb_status({})` 一次，保留完整原始响应、isError 和开始/结束时间。
   要求成功、READY、Package/generation/generation manifest 匹配上述基线。
   STARTING、STALE、超时、离线、错误、降级或明确身份冲突立即停止，不执行查询。
2. 仅 status 通过后，目标 `codedb_text_search` 一次，参数严格为：

   ```json
   {"query":"CODEDB_V03_TEST6_POC46_20261027","path_glob":"Assets/CodeDBValidation/CodeDBQueryProbeTest6.cs","regex":false,"limit":5}
   ```

   要求成功且唯一命中预期路径、第 5 行及完整 marker。无命中、错误命中或工具
   错误均停止，不重试，不等待，不追加 status。最后只复读 pointer，比较字节稳定性。

## 回执与边界

返回实际 cwd、宿主聊天 ID（如提供）、注册及磁盘基线、工具可见性、每项实际调用
次数、完整参数及原始响应、查询路径/行号/文本、pointer 前后哈希和各项判定。
分别判定 status functionality、query functionality、on-disk candidate binding、
response identity attribution、pointer stability。不得把一个 PASS 扩展成整体验收。

响应没有正式 project_identity / instance_id / activation_epoch 就逐项记录
not provided；磁盘身份、wrapper 名称、响应路径均不能替代正式响应身份。
字段缺失记 attribution LIMITED，不额外制造功能阻断；显式冲突必须停止。

禁止 Install/Uninstall/Repair/Restart、Start/Stop、刷新、重连、进程/lease/日志扫描、
配置或源码写入、探针/meta 修改删除、额外 RPC、工具替代、A→B 新鲜度实验。
两次成功后同样立即停止。本任务不验证全生命周期、历史恢复、长期稳定性、性能、
响应身份字段修复或发布就绪；不自动关闭已有 bug。

## 开发会话准备记录

已只读核对注册、Package 引用、pointer/instance；其来源为磁盘而非实时 MCP。
唯一准备写入：新建上述 Test6 探针，UTF-8 无 BOM、LF，保存于
2026-10-27T02:09:23.200Z；没有改写既有样本。Unity 可自行产生 meta 并正常导入。
开发会话 CodeDB 调用为 0，无组件启动、刷新、配置写入或进程控制。
