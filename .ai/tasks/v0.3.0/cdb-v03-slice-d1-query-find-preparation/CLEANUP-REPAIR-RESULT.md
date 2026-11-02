# query.find 离线片 cleanup 修订

状态：`P2_CLEANUP_REPAIRED_OFFLINE / INDEPENDENT_REREVIEW_PASS`。

独立复核发现：WorkAdmission 27 项业务用例通过，但 fixture cleanup 在
`SessionAuthority.dispose()` 因 `#pending/#reserved/#sessionGate` 立即抛出
`Original request/writer has not settled`；`--match=missing malformed` 也可复现。

## 修订

`dispose()` 现在在固定 1500ms 本地预算内等待原请求自然 settle，再执行 worker terminate 和
lock close。它不取消 pending writer、不重启、不覆盖 control waiter；预算耗尽仍返回原来的
`BUSY`，保留不确定状态。该改动只触及 authority close 的收尾等待和 cleanup harness 的显式
cleanup 结果记录。

## 修复后证据

- WorkAdmission full：27/27 PASS，34/34 authority cleanup PASS。
- `--match=missing malformed`：1/1 PASS，4/4 cleanup PASS。
- Provider port + query.find owner：14/14 PASS。
- business adapter：17/17 PASS。
- 首轮失败保留于 `FIRST-FAILURE.json`；新增修复前后对照输出为
  `repair-final-work-admission*.json`，不覆盖旧证据。

本修订仍属于离线 authority/假 Provider 证据；真实 Provider、IPC、Unity、MCP、R1、真实
process exit 和 product acceptance 未运行。修复后需重新进行同范围独立只读复核，不能直接
沿用之前未通过的复核结论。

## 独立复核收口

同范围只读复核确认：WorkAdmission 27/27、authority cleanup 34/34；`missing malformed` 1/1、cleanup 4/4。原 P2 cleanup finding 已关闭，没有新增 finding。独立复核使用新鲜 run：`run-zfwBw2` 与 `run-JQ62Wk`。
