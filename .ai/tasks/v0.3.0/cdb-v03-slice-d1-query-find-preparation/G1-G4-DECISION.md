# query.find G1–G4 门槛冻结决策

状态：`USER_CONFIRMED / DESIGN_GATE_FROZEN / SOURCE_IMPLEMENTATION_NOT_AUTHORIZED`。

用户已整体确认 G1–G4。本决策把 query.find 进入源码实施前必须具备的证据冻结下来，
不授权源码、Provider、IPC、Unity 或 MCP 运行。

| 门槛 | 冻结结论 | 进入实施的必要证据 |
|---|---|---|
| G1 宿主组合入口 | 一个唯一 Node 宿主组合入口创建 query owner、持有项目 Provider port 并注入 WorkAdmission；不允许 Manager、MCP wrapper、旧 Coordinator 各自建 owner | 调用图、构造白名单、唯一入口测试、分层收尾证明 |
| G2 Provider 结算 | 区分 NotDispatched、InFlight、TerminalResponse、CommunicationLostUnsettled；若持有子进程另证 ProcessExited；本地 timeout/断连/abort 不释放真实占用 | 状态转移、late response、占用释放、原 deadline 前后行为和可观测 settle 证据 |
| G3 membership 授权 | submit、join、wait、cancel、结果交付均按当前 principal/credential/project/binding/scope/route 独立核对；只有 scope 等价才共享 flight | exact 授权来源、有效期、共享等价函数、拒绝矩阵和跨 session 测试 |
| G4 query.find 能力 | 逐项确认 query/path_glob/limit/language/regex 和 typed result 的真实语义；不支持项拒绝；无完整 freshness/source 证明只能 Unknown | 能力矩阵、限额/字节预算、freshness 规则、N/N+1 离线测试 |

统一停止条件：任一项缺少唯一 owner、真实 settle、当前授权来源或字段语义时，不添加
fallback，不复用旧 token/state，不启动真实 Provider，不进入源码实现。

当前仍未运行 Unity、MCP、Provider、Coordinator、IPC、真实业务 owner、Package、消费者、
性能或发布验收；R1 保持 OPEN。
