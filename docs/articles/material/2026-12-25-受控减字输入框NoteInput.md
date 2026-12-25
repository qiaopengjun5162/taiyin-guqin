# 2026-12-25 · 落成受控统一减字输入框 NoteInput（T-M2-03）

分支 `feat/ime-m2-note-input`（叠在 `29cf53b96db3b2c6f8c10cba29d47550b38de62f` 上——即 T-M2-02 所在分支 `feat/ime-m2-session-hook`，其 PR #15 尚 OPEN 待审）。
对应 `.codeartsdoer/specs/core-jianzi-input/tasks.md` 任务 T-M2-03（M2「界面接入」第三项）。PR 目标分支设为 `feat/ime-m2-session-hook`，前序合并后由 GitHub 自动改基到 `main`。

## 1. 意图

把「统一输入框」做成纯受控视图：只渲染输入框（含「入谱」按钮）、快照已识别槽位胶囊、提示行与回车 / Esc 语义。解析文本、判断完整性、决定成字时机全留给 Rust `ime` 核心；组件只负责「用户动作 → `ImeCommand`」与「快照 + `issues` → 界面」。

## 2. 输入

- `useImeSession`（T-M2-02）提供 `{ snapshot, issues, dispatch }`；快照含 `state`（8 个 `SlotKey` 加 `rhythmMode`）、`toneType`、`phase`、`rejected`（核心拒绝 / 候选打开的 `messageKey`）。
- 设计约束（`tasks.md` T-M2-03 行、`design.md` 2.2.2 E、L-047）：
  - 只渲染输入框、已识别槽位胶囊、提示行、回车 / Esc；回车发 `Confirm`、Esc 发 `Cancel`；**不自动聚焦**；
  - 不调 `parseRapidInput` / `parseJianziText`、不自判完整（不 import `jianzi-rapid` 等）。
- 动手前用 node 直接驱动真实 WASM 产物（`apps/web/wasm/taiyin_core.js`）探明核心边界，避免按猜测写状态断言：
  - 缺省 `ime.new({})` 的 `state.toneType` 为 `"散"`、`phase: "Idle"`，`issues` 带 `C-COMPLETE-SAN`（`params.missing = "rightAction,stringNumber"`）。
  - `d9g`（`autoCommit: true`）进 `Composing`，填 `leftFinger=大 / hui=九 / rightAction=勹`，缺 `stringNumber`；`d9g4` 与 `g4` 打满即自动 `Commit`（故 `g4` 不是非汉字「未打完」样例）。
  - `大九勾四` 与 `散勾五`（`autoCommit: false`）进 `Ready`、`issues: []`、不产生 `effects`，须 `Confirm` 才提交并清空骨架。
  - 不完整汉字如 `大九勾` 不会进「半成品 Ready」，而是直接 `phase: "Rejected"` 且 `snapshot.rejected = "ime.issue.inputUnparsed"`，同时 `issues` 里仍带缺件 `Block`——因此 UI 必须把 `snapshot.rejected` 提示排在 Block 缺件之前。
  - 空 `InputText("")` 会置 `emptyInput` 且保留旧槽，所以删空输入框应发 `Cancel`。
  - `SetSlot` 校验 `options_for`（`rightAction` 值为 `勹` 等字形符号，`勾` 是汉字解析层的输入写法），点选测试夹具不能拿 `SetSlot` 传 `"勾"`。

## 3. 操作与真实输出

- 新增 `apps/web/src/features/input/note-input.tsx`：
  - 文本缓冲 `text` 仅是界面态；胶囊由 `["toneType", ...(config.slotsByTone[tone] ?? [])]` 与 `snapshot.state[slot]` 派生（`toneType` 为 null 回退 `"散"`）。
  - 打字非空时发 `InputText`，`autoCommit = !HAN.test(raw)`（`HAN = /[\u4e00-\u9fff]/`）：非汉字缩写打满由核心自动成字；含汉字停在 `Ready` 等回车。删空或纯空白发 `Cancel`。
  - 回车 `preventDefault()` 后发 `Confirm`；Esc `preventDefault()` 后发 `Cancel` 并清缓冲；「入谱」按钮常开、点击发 `Confirm`（组件不预筛完整性，能不能成交由核心定）。
  - 提示优先级：`wasmState === "error"`（alert）→ `snapshot === null`（装载中）→ `snapshot.rejected`（alert，词条翻译）→ 首个 `Block` 的 `issues`（有 `params.missing` 时把槽键映射成 `config.labels` 拼进 `ime.input.needSections`，未知键 `?? slot` 兜底；否则直接 `t(issue.messageKey)`）→ `ime.input.hintReady`。
  - 父组件递增 `commitCount` 时渲染期派生重置文本缓冲（不用 effect、不 remount、不动 DOM 焦点）；`initialText` 只在挂载时读一次；不设自动聚焦。
- 新增 20 条 i18n 词条（`ime.input.*` 8 条 + `ime.issue.*` 12 条，覆盖 Rust `validate.rs` 9 个与 `session.rs` 3 个共 12 个 `messageKey`），`en` 表保持零汉字、`{sections}` 占位符与 `zh` 一致。
- 旧组件 `jianzipu-keyboard.tsx` 与页面 `app/page.tsx` 本任务刻意不动（页面装配归 T-M2-06，旧路径清理由 T-M2-07 负责）。

```bash
# 定向测试 + 单文件覆盖率（阈值临时置 0 只为看单文件分项，正式门禁见下方全量）
npx vitest run --coverage --coverage.include='src/features/input/note-input.tsx' \
  --coverage.thresholds.lines=0 --coverage.thresholds.statements=0 \
  --coverage.thresholds.branches=0 --coverage.thresholds.functions=0 \
  src/features/input/__tests__/note-input.test.tsx

npx tsc --noEmit
npx eslint src/features/input/note-input.tsx src/features/input/__tests__/note-input.test.tsx src/lib/i18n/messages.ts --max-warnings 0

# 全量覆盖率（未改阈值；重定向日志后取真实 $?）
npx vitest run --coverage --no-color > /tmp/note-input-full-cov.log 2>&1
echo "VITEST_EXIT=$?"
```

```text
# 单文件覆盖率与静态检查
VITEST_EXIT=0
 ✓ src/features/input/__tests__/note-input.test.tsx (19 tests) 521ms
Statements   : 100% ( 60/60 )
Branches     : 100% ( 38/38 )
Functions    : 100% ( 15/15 )
Lines        : 100% ( 56/56 )
TSC_EXIT=0
ESLINT_EXIT=0

# 全量覆盖率（未改项目阈值：行 94 / 语句 91 / 分支 84 / 函数 92）
VITEST_EXIT=0
 ✓ src/features/input/__tests__/note-input.test.tsx (19 tests) 748ms
 ✓ src/features/input/__tests__/use-ime-session.test.tsx (19 tests) 248ms
 Test Files  138 passed (138)
      Tests  1831 passed (1831)
All files          |   92.27 |    85.25 |   93.73 |   94.99 |
 features/input    |     100 |      100 |     100 |     100 |
  note-input.tsx   |     100 |      100 |     100 |     100 |
```

**变异验证**（脚本 `/tmp/mutate-note-input.mjs`：对原文字节做唯一匹配替换 → 跑 `note-input.test.tsx` + `i18n.test.ts` → 立即写回原字节并核对 sha256 → 最后复跑确认绿）：

| 编号 | 变异 | 退出码 | 结果（首个失败用例） |
| --- | --- | --- | --- |
| M1 | 汉字 `autoCommit` 被改成 `true` | 1 | 红：「非汉字发 InputText(autoCommit:true)，含汉字发 autoCommit:false」 |
| M2 | 非汉字 `autoCommit` 被改成 `false` | 1 | 红：「snapshot 为 null 时…打字仍把命令交出去排队」 |
| M3 | 空白输入只判 `raw === ""`（`"   "` 漏发 Cancel） | 1 | 红：「删空或只剩空白时发 Cancel」 |
| M4 | `clearInput` 不发 `Cancel` | 1 | 红：「Enter 发 Confirm…Esc 发 Cancel…」 |
| M5 | Enter 去掉 `preventDefault()` | 1 | 红：`fireEvent.keyDown` 返回 `true`（期望 `false`） |
| M6 | Escape 去掉 `preventDefault()` | 1 | 红：同上 Escape 分支 |
| M7 | 缺件槽标签去掉 `?? slot` 原样兜底 | 1 | 红：「未知键原样兜底」 |
| M8 | `if (missing)` 改为 `if (false)` | 1 | 红：「Block 带 missing 参数时把槽键翻成配置里的中文标签」 |
| M9 | 阻断提示改找 `Warn` 而非 `Block` | 1 | 红：「Warn 级问题不打断该提示」 |
| M10 | 忽略 `snapshot.rejected` | 1 | 红：「提示优先级」 |
| M11 | 忽略 `wasmState === "error"` | 1 | 红：「提示优先级」 |
| M12 | `commitCount` 变化不清 `text` | 1 | 红：「initialText 只在挂载时读一次；commitCount 变化清空文本」 |
| M13 | 槽列表丢掉 `"toneType"` 首项 | 1 | 红：「槽表分支」 |
| M14 | `slotsByTone[tone] ?? []` 去掉 `?? []` 兜底 | 1 | 红：未知音色展开 `undefined` 抛错（红） |
| M15 | `toneType` 为 null 不回退 `"散"` 而回退 `"未知"` | 1 | 红：「槽表分支」 |
| M16 | `{text && (` 改为 `{true && (`（空文本也显示 Esc 清空按钮） | 1 | 红：「删空或只剩空白时发 Cancel」 |
| M17 | 「入谱」按钮点击发 `Cancel` 而非 `Confirm` | 1 | 红：「「入谱」按钮不自判完整」 |
| M18 | `handleChange` 不调 `setText(raw)` | 1 | 红：输入框受控回显失败 |
| M19 | `en` 的 `needSections` 占位符 `{sections}` 改成 `{section}` | 1 | 红：`i18n.test.ts` 中英占位符一致性检查 |

```text
ORIG_SHA256=ec65129da84ae3b3722a24fa48aa72cb1f2f435e77d12c708f17a922ddc2b11a
SUMMARY: killed=19 survived=0
RESTORED_NOTE_INPUT_SHA256=ec65129da84ae3b3722a24fa48aa72cb1f2f435e77d12c708f17a922ddc2b11a
RESTORED_MESSAGES_SHA256=29428382be018f987abc0a2275743a3284f2603a212e9e18fcc3c6532d478b73
MSG_ORIG_SHA256=29428382be018f987abc0a2275743a3284f2603a212e9e18fcc3c6532d478b73
FINAL_GREEN_EXIT=0
 Test Files  2 passed (2)
```

## 4. 卡点与解决

- **现象一：测试里凭印象选的「部分汉字」「外部点选值」与核心真实行为不符。**
  - 起初设想用 `大九勾` 测「未齐 Block 提示」，探针实测它直接进 `Rejected`（`rejected: ime.issue.inputUnparsed`），而 `issues` 里同时有 `C-COMPLETE-SAN` Block；联动测试据此改验「`alert` 显示 `inputUnparsed` 且优先于缺件提示、回车不提交、Esc 复原」，`missing` 映射分支改由受控 `issues` 单测与 `d9g`（`还需要：点下面的「弦序」`）覆盖。
  - 外部点选夹具先写 `value: "挑"`、再写 `"勾"`，都被核心抛 `ImeCallError: rightAction 不允许取值 …（音色 散）`（`E_IME_VALUE_NOT_ALLOWED`）；读 `grammar.rs` 确认 `SetSlot` 取值表是字形符号 `勹` 等，改 `勹` 后通过。**启示：点选 `SetSlot` 的值域是 `RIGHT_ACTIONS` 字形符号，与汉字输入串里的「勾」字不是同一表示，T-M2-04 SlotPanel 迁移时必须用 `config.optionsByTone` 的值。**
- **现象二：造 `toneType: null` 快照只改了顶层 `snapshot.toneType` 没改 `state.toneType`。**
  - 胶囊值读 `snapshot.state[slot]`，导致 `nullTone` 用例仍渲染出 `音色·散` 胶囊；把两处一起置 null 后断言到 `toneType ?? "散"` 的真实分支。
- **现象三：本机沙箱代理耗尽问题的延续规避。**
  - 所有 vitest / tsc / eslint / git / gh 命令继续在干净环境（清掉 `CODEBUDDY_*` 沙箱注入与 `PYTHONPATH`、`NODE_OPTIONS=""`、干净 `PATH`）下运行，本轮全量覆盖率与 19 次变异循环未再出现 broker 错误，也未触发上一轮偶发的 `page-wiring` 超时或草稿防抖抖动。

## 5. 结论与可引用点

- `NoteInput` 契约：`{ snapshot, issues, onCommand, commitCount?, initialText? }`。只 import `@/lib/client`、`useT`、React；源码测试钉死不含 `parseRapidInput` / `parseJianziText` / `isComplete` / `jianzi-rapid` / `taiyin-wasm` / `autoFocus`。
- 回车 / 入谱按钮无条件发 `Confirm`、Esc 发 `Cancel`：是否完整、能否成字完全由核心裁决；清缓冲由父组件递增 `commitCount` 驱动，保留焦点继续录下一个字（符合 L-047 与不中断录入目标）。
- 汉字 `autoCommit: false`（留 `Ready` 回车交）与非汉字 `autoCommit: true`（打满核心自动交）双轨并存，前端只用一个正则开关分流，不碰解析器。
- 数字：新增 19 条测试（受控契约 15 条 + 真 WASM 联动 4 条）；全量 **138 文件 / 1831 测试** 通过；`note-input.tsx` 覆盖率 **100 / 100 / 100 / 100**，全仓四项阈值保持通过；19 条变异（含 1 条 i18n 占位符漂移）全部吃红、字节级还原、复绿。
- 可直接引用的一句话：「受控输入框最容易偷懒的两处，是本地拿解析器预判完整度、以及回车后重挂载清框把焦点弄丢——前者会让前端规则与 Rust 漂移，后者会让连续盲打断掉；这里分别用命令转发加 `commitCount` 清缓冲避开了。」

## 6. 资产

- commit：基于 `29cf53b96db3b2c6f8c10cba29d47550b38de62f` 的本分支提交（分支 `feat/ime-m2-note-input`，stacked PR 目标 `feat/ime-m2-session-hook`）
- 新增：`apps/web/src/features/input/note-input.tsx`、`apps/web/src/features/input/__tests__/note-input.test.tsx`
- 改动：`apps/web/src/lib/i18n/messages.ts`（`zh` / `en` 各增 20 条 `ime.input.*` / `ime.issue.*` 词条）
- 规格（本地，gitignored）：`.codeartsdoer/specs/core-jianzi-input/tasks.md` 标 T-M2-03 ✅ 并追加执行记录
