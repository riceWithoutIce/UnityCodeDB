# C 方案实现结果

## 范围

本次只实现独立的只读 operational observation，保留现有 Editor heartbeat 5 秒和 Ready freshness 30 秒边界。未修改 MCP schema、lease heartbeat、reconcile、cleanup、安装/修复/卸载路径或 Manager 文案；未导出 Package，也未切换消费者工程。

## 实现

- `com.rice.ai-codedb/Editor/AICodedbSupervisorBridge.cs`
  - 增加 `ObserveOperationalStatusAsync`。
  - 只读取已发布 Supervisor state、认证现有 identity 并发送 status IPC。
  - 缺失 state、reconnect 冲突、IPC/解析失败只返回失败快照，不调用 `EnsureStartedAsync`、materialize、install、repair、cleanup、shutdown 或 owner takeover。
  - observation 有独立单飞任务和生命周期取消边界，不写 Bridge accepted cache。
- `com.rice.ai-codedb/Editor/AICodedbEditorLifecycle.cs`
  - 增加 10 秒 operational observation cadence。
  - 保证最多一个 in-flight 和一个 coalesced pending 请求，并在编译、更新、Play/生命周期边界跳过。
  - 只有包含 operational observation、instance/generation、activation epoch、Supervisor owner 证据的完整连接快照才调用 `RememberSupervisorSnapshot`。
  - 失败只记录 `OPERATIONAL_OBSERVATION_FAILED_*` source stage；不刷新 `ObservedAtUtc`，不清空最后 accepted snapshot。
- `com.rice.ai-codedb/Tests/Editor/AICodedbEditorLifecycleTests.cs`
  - 覆盖 10 秒 cadence、单飞/pending 合并、Starting/Maintenance 完整快照接受、断开快照拒绝，以及只读入口不含启动/命令副作用。

## 离线验证

- Roslyn syntax parse：3 个变更 C# 文件均 `syntax_errors=0`。
- 变更文件 `git diff --check`：无新增 whitespace 错误；工作树中已有的 Unity `ProjectSettings.asset` 变更仍保留，未纳入本次范围。
- Unity 编译、EditMode、消费者 Package 交付、真实 Manager/MCP 观测：本阶段未运行，需后续单独授权。

## 当前边界

本结果证明实现和静态约束已形成，不证明 Unity 运行时状态波动已消除。下一步应在确认工作树快照后，单独授权 UnityValidationProject 的 focused EditMode；通过后再决定是否生成新 Package 并在 `CodedbTest_2` 做真实静置观测。

## 2026-10-24 focused EditMode handoff

用户已授权 focused EditMode，并明确选择人工打开验证工程、运行指定测试。
任务边界与源文件哈希见 [C-SCHEME-EDITMODE-TASK.md](C-SCHEME-EDITMODE-TASK.md)。
预检修正了只读源码测试的截取终点，避免把相邻 reconnect 方法中的启动调用误判
为只读观察入口的调用。保留全部禁止调用断言，未修改生产代码。修正后静态
源码范围检查与该测试文件 diff whitespace 检查通过。

交接时 Unity 编译和九个 focused EditMode case 为 WAITING_FOR_HUMAN_RUN；
agent 未启动 Unity，也未导出 Package、切换消费者引用或发起真实 MCP 调用。

## 2026-10-24 focused EditMode result

用户反馈“testrun 都通过了”。按上面的指定测试范围记录九个案例
PASS / HUMAN_REPORTED；未重复运行。实际 Editor 版本、独立编译回执与原始
XML 未提供，未推断或补写。该结果关闭本次选定开发测试门，不证明真实静置
时 Ready 波动已经消除，也不完成消费者、MCP 或发布验收。

下一步为准备精确提交与 Package 交付方案，再按明确授权执行；切换消费者
Package 前需确认目标 Unity 工程关闭。真实静置观测仍为后续独立门。

## 2026-10-24 approved commit and exact export

Human explicitly approved the six-file commit and exact export defined in
`C-SCHEME-DELIVERY-PLAN.md`. Both operations completed successfully.

- Commit: `fe08d6e0961189cedd467487675062564c470644`
- Subject: `Refresh operational observations without runtime convergence`
- Branch: `codex/retained-cleanup-scheduling`
- Committed file count: exactly six, matching the approved allowlist.
- Frozen source hashes: all four match the focused EditMode handoff.
- Staged whitespace and exact staged-file-set checks: PASS.
- Export root: `.artifacts/exports/c-scheme-observation-fe08d6e/package-export`
- ZIP: `com.rice.ai-codedb.zip` under that root.
- ZIP SHA-256: `d981b95f8bb0764d207fabdca7d6076e05e60522f2dc9e553e6be96f4a3e12b2`
- Commit-staged Package and exact ZIP: byte closure and production payload
  admission PASS. Canonical payload metadata was not regenerated.
- Extracted Package: 669 files, 14,209,972 bytes. Stage/review inventories,
  lengths and SHA-256 values match for every file.
- Both production C scheme files, lifecycle tests and unchanged Manager tests
  match their exact committed Git blobs in the extracted Package.
- Package remains `0.3.0-preview.5`, generation `poc.44`.
- Generation manifest SHA-256:
  `f7ff1d0777b6d7e4daa846139b22bdf86686e7778234a2a7e8264f6d61694fbb`
- Runtime contract SHA-256:
  `ebf044f122f8fe878682caf5dee8ba8adb71068ea8bd8d24b5d720cee591acd5`

Raw exporter output and the complete inventory/verification receipt are
retained at `.artifacts/exports/c-scheme-observation-fe08d6e/export.log` and
`.artifacts/exports/c-scheme-observation-fe08d6e/receipt.json`.

All pre-existing observer, payload, validation-project and unrelated untracked
changes remain excluded. Index and committed C scheme source files are clean
after export. This post-commit result update is not an additional commit.

Consumer Package copy/reference switching, Unity opening, new EditMode runs,
real idle observation, CodeDB MCP calls, merge and push were NOT RUN. Next gate
is the separately authorized closed-project consumer delivery described in
the plan; no real-state stability or release claim follows from this export.

## 2026-10-24 authorized closed-project consumer delivery

The user confirmed the consumer Unity project was closed and instructed delivery
to continue. The target Unity process was absent before mutation and at the final
read-only check. No Editor was launched or stopped by the agent.

- Exact exported Package copied to
  `<consumer-root>/../Packages/fe08d6e-c-scheme-observation/com.rice.ai-codedb`.
- All 669 files / 14,209,972 bytes match the retained export inventory by path,
  length and SHA-256. The source inventory and ZIP hash also matched the export
  receipt before copying.
- Manifest and lock now both reference
  `file:../../Packages/fe08d6e-c-scheme-observation/com.rice.ai-codedb`.
- Each file contains exactly one new reference. Reversing that single literal
  replacement reproduces its original bytes exactly, including formatting and
  the existing `testables` declaration.
- Original manifest/lock bytes are retained at
  `.backups/c-scheme-delivery-fe08d6e/`. The previous Package remains untouched.
- Project MCP registration, selected pointer, selected instance manifest, both
  validation probes and their meta files are byte-stable. Pointer SHA-256 remains
  `1637870d57dcf07c3817505ebd8516236d5af16521d4d12475463fa8bed50f1a`.

Execution exception: the delivery script stopped in POSTCHECK with a `bytes`
argument error after copying and switching the two references. This is retained
as FAILED_STOPPED in
`.artifacts/exports/c-scheme-observation-fe08d6e/consumer-delivery-receipt.json`;
it has not been overwritten or rerun. A separate read-only check compared the
actual consumer bytes to backups and all copied files to the original inventory.
That check passed and is retained as
`.artifacts/exports/c-scheme-observation-fe08d6e/consumer-delivery-readonly-postcheck.json`.
Thus consumer byte delivery is verified; the original scripted operation is
still recorded as a failed postcheck, not relabeled a clean scripted PASS.

Unity compilation and Manager state are WAITING_FOR_HUMAN_OPEN. No Install,
Repair, Restart, Uninstall, MCP call, fresh EditMode run or idle observer was
executed. Real Ready stability remains unverified. These delivery records are
post-commit working changes, not an additional commit or push.

## 2026-10-24 consumer Unity open result

The user opened `CodedbTest_2` after the closed-project delivery and reported
no compilation errors with Manager `Ready`. This is recorded as
`CONSUMER_UNITY_OPEN_PASS / HUMAN_REPORTED`. It confirms the delivered Package
can be loaded by the consumer at the initial Ready gate. It does not establish
long-idle freshness, identity handoff, heartbeat, or recovery stability.

The next gate is a separately bounded idle observation in this consumer project;
no observer or MCP call was started from this report.

## 2026-10-24 diagnostic slice closure

The corrected observer completed one authorized 120-second real idle window on
the delivered Package. It remained `OPERATIONAL_READY_ON_DISK` from baseline to
final, with a current disk heartbeat, stable selected identity and pointer, no
operational departure, no identity change, and no attributed lifecycle trigger.
The result is recorded in
`POST-REPAIR-IDLE-OBSERVATION-01-ATTEMPT-02-RESULT.md` and its raw artifact.

Stage conclusion: `BOUNDED_RUNTIME_OBSERVATION_PASS / SYMPTOM_NOT_REPRODUCED /
LONG_TERM_AND_UI_STABILITY_UNCONFIRMED`. The current slice is closed without
further product changes or refactoring. Future recurrence during ordinary use
should reopen a separate regression task with the new UI/backend evidence;
until then, direct Manager display state and long-term stability remain deferred.
