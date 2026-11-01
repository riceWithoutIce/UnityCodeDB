# D1 exact 契约修订结果

日期：2026-10-30
状态：`REPAIR_REVIEW_PASS / 3_P1_2_P2_CLOSED / STATIC_ONLY`
原始 review：`EXACT-DRAFT-REVIEW.md`（保留为历史快照）

## 复核范围

本次只复核原 3 条 P1、2 条 P2 及其紧邻契约，没有重新审计 A/B/C，也没有运行源码、IPC、Unity、MCP、Provider 或真实业务。

## 证据检查

1. 所有 D1 `*.json` 工件均成功解析。
2. `HOST-CONTROL-VECTORS.json` 的 canonical unsigned object、transcript bytes 和 HMAC-SHA256 proof 均按登记规则复算一致。
3. `HOST-CONTROL-CONTRACT.json` 的方法表、结果字段和 `wire_value_types` 均含 membership、布尔值、ID、revision、wait_ms、snapshot/result 字节约束；连接限制包含 active cap、wait、pending frame 和 pending send 字节预算。
4. `HOST-CONTROL-EXACT-DRAFT.md` 明确 active cap 包含 pending wait，控制/快读在长 wait 期间可继续处理，关闭/退订/detach 唤醒并释放本 session wait。
5. `work.reserve` 不再是机器契约或方法 API；`work.submit` 是进入唯一 `WorkAdmission` owner 的入口。准备文档中的历史说明已改为“不引入 transport reserve API”。
6. qualification retention 明确为每 session `pending=1`、`recent=2`、`bytes=4096`，过期/超出保留窗口为 `REPLAY_REJECTED` 且不续期。
7. 首轮 snapshot 正向 fixture 明确要求非空 strict snapshot、非空 revision、Node/.NET 各一次 `status=Ok` 读取，并保留无 snapshot 的严格错误负向检查。
8. D0 20 源码集合 hash `fb293ac5139233056ea122eca8eb88126e4df6454ffed26d417feaeec7374c25` 与 1028 证据集合 hash `ba9fd054805426d352c97b72e1923e0a41107069ef0297a4e10c1d92e7924c37` 未被本批设计修订改变。

## 结论

原 review 的 3 条 P1 与 2 条 P2 在设计工件层已关闭。该结论只说明 exact draft 达到下一阶段实现前的可审阅状态；它不授予源码实现、IPC harness 运行、Unity/真实 Editor 资格、真实业务接入、R1 关闭或产品限额冻结。
