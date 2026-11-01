# D1 适配器下一源码片边界

状态：`DESIGN_BOUNDARY_READY / SOURCE_IMPLEMENTATION_NOT_AUTHORIZED_IN_THIS_PREP`

## 允许新增

- 一个独立的 business adapter 模块：只做 exact payload 校验、route dispatch、
  owner receipt 校验和有限失败映射。
- 一个 host-to-business session seam：把已认证 credential 绑定到同一
  `WorkAdmission` session，生成有界 membership handle；不复制 operation history。
- 专用离线 harness：验证 route 映射、旧身份/错 binding/未实现 mutation 的拒绝、
  typed receipt 形状和资源释放。

## 禁止触碰

- 不修改旧 Manager、MCP wrapper、Coordinator 的普通入口或 Ready/状态文本。
- 不创建第二个 authority、SnapshotChannel、Provider、Coordinator 或 reservation API。
- 不把旧文本输出、旧 `codedb_status`、旧 token、PID 或 GUID 当作新身份/业务成功。
- 不在 deadline 未证明前开放跨进程副作用、stop 或 mutation。
- 不启动 Unity/MCP/Provider，不切换 Test7/Test8，不改 Package，不创建真实运行目标。

## 完成判据

准备片完成只表示 owner/seam/阻塞项已可审阅；它不表示真实 query、Unity、MCP、
Provider、journal、R1、退出、性能或发布验收通过。源码实施必须另有稳定快照和独立
只读复核。
