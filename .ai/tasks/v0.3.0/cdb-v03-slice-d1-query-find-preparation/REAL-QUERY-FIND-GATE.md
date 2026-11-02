# query.find 真实接入门槛

状态：`RQ1_RQ4_FROZEN / OFFLINE_CHAIN_ACCEPTED / REAL_OWNER_NOT_READY / R1_OPEN`

用户已整体冻结 RQ1–RQ4。本冻结只确定真实接入的必要门槛，不等同于 Provider、Unity、
MCP 或真实 query.find 已授权运行。

离线 query.find owner、Provider port、business adapter、WorkAdmission 和真实 IPC 核心
均已有独立证据，但这些证据使用假 Provider、合成 authority 或 synthetic source，不足以
开放真实 query.find。进入真实接入前必须同时闭合以下四项。

## RQ1：唯一 owner 与 Provider 分发

- 一个项目 authority 任期只有一个 query.find 组合入口、一个 Provider port 和一个
  WorkAdmission owner。
- 必须登记实际 Provider 版本、构建/分发来源、启动者、持有者、项目隔离根和退出 owner。
- 旧 wrapper/Coordinator 的 query queue、share table、旧 token 和旧 operation history
  只能作为源码参照，不能被 adapter 复制或作为新身份。
- Provider 句柄创建、复用、quiescence 和 process exit 归属必须可审计；不能按 session
  或 caller 创建重资源实例。

## RQ2：query.find 能力矩阵

真实 owner 必须逐项声明并测试：

```text
query       非空 UTF-8，显式 query 字节上限
path_glob   项目相对 lexical glob，实际 IO 再做 reparse/权限校验
limit       正整数，超限拒绝，不静默截断
language    null 或能力矩阵中的 ASCII 标签
regex       只有明确支持时允许，否则 CAPABILITY_UNAVAILABLE
```

不支持的组合必须零 Provider 派发；旧 `pattern/name/symbol` 别名不能进入新链。结果必须
绑定 project/binding/operation/challenge/route；没有完整 freshness/source 证明时只能
`completeness=Unknown` 且 `source_refs=[]`。

## RQ3：deadline 与真实 settle

WorkAdmission 的原始单调 deadline 仍是唯一交付截止。真实 Provider 若在另一进程，必须
提供共同单调时钟域、单位、睡眠/重启边界和迟到回包处理的版本化证据；否则真实 route
保持关闭。不能用 UTC、接收时刻、remaining_ms、socket close 或本地 RPC timeout 重新授时。

超期、abort、断连和 communication loss 只停止当前等待，不能释放真实 Provider 占用；
只有有效 terminal response 或 owner 自持进程的真实 exit 才能 settle。迟到结果必须记录
为不可交付，不能恢复成功。

## RQ4：受控目标与权限

真实验证必须使用全新 task-owned 目标和独立 RunId，记录项目 identity、binding、Provider
输入根、版本/hash、凭据/endpoint 位置和允许进程。不得复用 Test7/Test8、旧 Package、
旧 endpoint 或历史 credential 作为新身份；不得把本地文件可见性当作项目权限证明。

Unity、MCP、真实 Editor lease、Manager、mutation、journal、产品容量和消费者切换不随
query.find 自动开启。首次真实 query.find 只允许 query route 和明确的只读结果，异常时
停止，不换 owner、不重试、不清理旧证据。

四项全部有机器可读输入、稳定快照和独立只读复核后，才可形成新的真实 Provider 操作卡。
当前离线证据继续记为 PASS，真实 query.find 记为 `NOT_RUN`，R1 保持 OPEN。
