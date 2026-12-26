# 2026-12-25 · 落成点选面板 SlotPanel（T-M2-04）

分支 `feat/ime-m2-slot-panel`（基于 `main` 的 `6d0e9e0`，即 PR #18 合并后的 T-M2-03 交付点）。
对应 `.codeartsdoer/specs/core-jianzi-input/tasks.md` 任务 T-M2-04（M2「界面接入」第四项）。

## 1. 意图

把旧键盘里的点选面板拆成受控组件 `SlotPanel`：只认 `snapshot`、`issues`、`toneType` 与一个 `onCommand` 出口。

- 槽位链与取值表来自 Rust 核心下发的 `ime.config()`——当前音色允许哪些槽，面板就只摆哪些分区；
- 高亮是快照投在按钮上的影子，组件自己不留选中态；
- 点选把用户动作翻成核心命令：选中发 `SetSlot`，取消选中 / 分「无」发 `ClearSlot`；清理规则全在核心，面板绝不顺手清别的槽；
- `MissingFields` 不再拿 `state` 自己推缺件，改读核心 `issues` 的 `message_key` 与 `params.missing`，把槽键换成屏幕上真实可见的分区名。

## 2. 输入

- `ime.config()`（T-M2-01 门面）：
  - `slotsByTone`：散 `[rightAction, stringNumber, structureMark]`；泛 `[leftFinger, hui, fen, rightAction, stringNumber, structureMark]`；按 `[leftFinger, hui, fen, slide, rightAction, stringNumber, structureMark]`。
  - `optionsByTone`：右手值是字形（`勹`、`木`、`乚`…），不是读音「勾」；装饰 21 个（绰/注/急 + 吟猱族 18 个）。
- 旧面板 `components/jianzipu-keyboard.tsx` 里的视觉契约：分区标题（左手 / 徽位 / 分 / 走手音 / 弹法 / 吟猱 / 结构记号 / 右手 / 弦序）、`aria-label={`${label} · ${reading}`}`、右手双行「字形在上、读音在下」、分位「无」按钮、缺件提示排在按钮区末尾。
- 设计约束（`tasks.md` T-M2-04 行、`design.md` L383 / L767、spec L148）：
  - 只显示当前音色允许槽；高亮由快照派生；分区标题与 aria-label 保持现有文案；
  - 引擎未就绪时点选仍可降级操作（命令交钩子排队）；
  - 不本地判缺件、不改别的槽、不自行排序。
- 旧组件 `jianzipu-keyboard.tsx` 与页面本任务仍不动（容器装配归 T-M2-06，旧路径清理归 T-M2-07）。

## 3. 操作与真实输出

- 新增 `apps/web/src/features/input/slot-panel.tsx`：
  - 音色 `tone = snapshot?.toneType ?? toneType ?? "散"`：就绪后以快照为准，未就绪（`snapshot === null`）时按 `toneType` prop 回退渲染，仍能把点选交出去排队。
  - `allowed = new Set(config.slotsByTone[tone] ?? [])`，只按旧视觉顺序 `[leftFinger, hui, fen, slide, structureMark, rightAction, stringNumber]` 过滤渲染；选项值来自 `config.optionsByTone[tone]`，不内置旧 `DEFAULT_KEYBOARD`。
  - 装饰记号按旧界面拆三组：`绰/注` 走手音、`急` 弹法、其余 18 个吟猱——全部从 `optionsByTone[tone].slide` 过滤得到，分组互斥。
  - 右手按钮 `showReading`：`rightActionName` 从门面 `@/lib/client` 取得（本任务在门面补 `export { rightActionName } from "@/lib/jianzi"`，并在 `client-boundary.test.ts` 的导出清单里钉住），双行显示字形 + 读音，`aria-label` 仍是 `右手 · 勾`。
  - 高亮 `activeOf(slot) = snapshot?.state[slot] ?? null`，按钮带 `aria-pressed`；快照没填就都不亮。
  - `select(slot, value)`：`value === ""` 或 `activeOf(slot) === value` 发 `ClearSlot`，否则发一条 `SetSlot`；不读也不写别的槽，不持有 `useState`。
  - `MissingFields({ issues })`：只取 `level === "Block"`；`t(issue.messageKey, issue.params)` 翻词条；若 `params.missing` 存在，把槽键经 `SECTION_TITLES` 换成可见分区名（`fen → 分`、`slide → 走手音`、`rightAction → 右手`…，未知键原样兜底）再拼 `ime.input.needSections`；Warn 与空 issues 不显示。
  - 音色 / 节奏选择器不属于面板：本任务只做槽位链，`SetTone` / `SetRhythm` 留给 T-M2-06 容器。
- 新增 `apps/web/src/features/input/__tests__/slot-panel.test.tsx` 21 条：
  - 静态边界 1 条（源码不得出现 `useState` / `isComplete` / `DEFAULT_KEYBOARD` / `parseRapidInput` / `parseJianziText` / `@/lib/jianzi` / `taiyin-wasm` / `@/lib/ime`）；
  - 音色允许槽与配置驱动 6 条（散/泛/按分区顺序与标题、右手双行读音与 title、snapshot null 回退、未知音色、音色优先级）；
  - 快照派生高亮 2 条（外部快照变化、分「无」）；
  - 命令翻译 4 条（SetSlot 单条且值是字形、点已选起 ClearSlot、分「无」、不渲染音色/节奏）；
  - `MissingFields` 6 条（message_key、散音缺件、分/走手音映射与未知槽兜底、无 missing、Warn 隐藏、多 Block、英文词条）；
  - 真 WASM 联动 2 条（点「勾」发 `勹` 被核心接受、缺件随 issues 收敛、切音色时核心清理而面板只按新快照收放；装饰三组互斥迁高亮）。

```bash
# 定向测试与门面分层守卫
env -C /Users/qiaopengjun/Code/Rust/taiyin-guqin/apps/web \
  node node_modules/vitest/vitest.mjs run \
  src/features/input/__tests__/slot-panel.test.tsx \
  src/lib/__tests__/client-boundary.test.ts --reporter=dot

# 单文件覆盖率（阈值临时置 0 只为看单文件分项，正式门禁见下方全量）
env -C /Users/qiaopengjun/Code/Rust/taiyin-guqin/apps/web \
  node node_modules/vitest/vitest.mjs run \
  src/features/input/__tests__/slot-panel.test.tsx \
  --coverage --coverage.reporter=text \
  --coverage.include=src/features/input/slot-panel.tsx \
  --coverage.thresholds.lines=0 --coverage.thresholds.statements=0 \
  --coverage.thresholds.branches=0 --coverage.thresholds.functions=0

env -C /Users/qiaopengjun/Code/Rust/taiyin-guqin/apps/web \
  node node_modules/typescript/bin/tsc --noEmit

env -C /Users/qiaopengjun/Code/Rust/taiyin-guqin/apps/web \
  node node_modules/eslint/bin/eslint.js src/ --ext .ts,.tsx

# 全量覆盖率（未改阈值）
env -C /Users/qiaopengjun/Code/Rust/taiyin-guqin/apps/web \
  node node_modules/vitest/vitest.mjs run --coverage --coverage.reporter=text-summary
```

```text
# 定向测试（两文件，--reporter=dot）
Test Files  2 passed (2)
     Tests  26 passed (26)
  Duration  1.68s
VITEST_PAIR_EXIT=0

# 单文件覆盖率
 ✓ src/features/input/__tests__/slot-panel.test.tsx (21 tests) 1388ms
----------------|---------|----------|---------|---------|-------------------
File            | % Stmts | % Branch | % Funcs | % Lines | Uncovered Line #s
----------------|---------|----------|---------|---------|-------------------
All files       |     100 |      100 |     100 |     100 |
 slot-panel.tsx |     100 |      100 |     100 |     100 |
----------------|---------|----------|---------|---------|-------------------

# tsc / eslint（无输出，退出码为 0）
TSC_EXIT=0
ESLINT_EXIT=0

# 全量覆盖率（项目阈值：行 94 / 语句 91 / 分支 84 / 函数 92）
Test Files  139 passed (139)
     Tests  1852 passed (1852)
  Duration  22.25s

=============================== Coverage summary ===============================
Statements   : 92.34% ( 5919/6410 )
Branches     : 85.4% ( 4196/4913 )
Functions    : 93.82% ( 1473/1570 )
Lines        : 95.03% ( 5358/5638 )
================================================================================
```

**变异验证**（脚本 `/tmp/mutate_slot_panel.py`：对 `slot-panel.tsx` 原文字节做唯一匹配替换 → 跑 `slot-panel.test.tsx` → `finally` 写回原文 → 基线复跑；另一次单独变异门面导出）：

| 编号 | 变异 | 退出码 | 结果（首个失败用例 / 报错片段） |
| --- | --- | --- | --- |
| M1 | 去掉允许槽过滤（只按视觉顺序渲染全部槽） | 1 | 红：「散音只显示结构记号 / 右手 / 弦序」`expected [ '左手', '徽位', '分', ... ] to deeply equal [ '结构记号', '右手', '弦序' ]` |
| M2 | `activeOf` 恒返回 `null`（高亮不读快照） | 1 | 红：「已填槽对应按钮高亮」`expected 'false' to be 'true'` |
| M3 | `SetSlot` 的 `value` 先过 `rightActionName`（发可读名而非字形） | 1 | 红：「点未选值只发一条 SetSlot」调用参数不等于 `{ type: 'SetSlot', slot: 'rightAction', value: '木' }` |
| M4 | `SetSlot` 前顺手多发一条 `ClearSlot` | 1 | 红：`expected "vi.fn()" to be called 1 times, but got 2 times` |
| M5 | `MissingFields` 忽略 `message_key`（硬编码 `ime.issue.completeFanAn`） | 1 | 红：「散音缺件」`Unable to find an element with the text: 散音还缺部件，请补齐右手与弦序。` |
| M6 | `params.missing` 槽键原样输出，不映射可见分区名 | 1 | 红：「Block 的 message_key 走词条」`Unable to find ... 还需要：点下面的「左手」、「徽位」、「右手」、「弦序」` |
| M7 | `aria-label` 丢掉分区名（只留读音） | 1 | 红：`Unable to find an accessible element with the role "button" and name "走手音 · 绰"` |
| M8 | `if (slot === "slide")` 改为 `if (false)`（装饰不再拆三组） | 1 | 红：「按音显示完整槽链」`expected [ Array(7) ] to deeply equal [ '左手', '徽位', '分', '走手音', '弹法', ... ]` |
| M9 | `MissingFields` 不再过滤 `Block` 级别 | 1 | 红：「Warn 级不显示」`expected '十三徽接分位将走 SVG 备选字形渲染（仅为提示，不阻断入谱）。' to be ''` |
| M10 | 未给 `toneType` 时默认音色从「散」改「按」 | 1 | 红：「snapshot 为 null 时按 toneType prop 回退渲染」`expected [ '左手', '徽位', ... ] to deeply equal [ '结构记号', '右手', '弦序' ]` |
| M11 | `toneType` prop 压过快照音色 | 1 | 红：「音色优先级」`expected [ '左手', '徽位', ... ] to deeply equal [ '结构记号', '右手', '弦序' ]` |
| M12 | `select` 去掉 `activeOf(slot) === value` 判断（点已选值不再发 ClearSlot） | 1 | 红：「再点已选值发 ClearSlot」`expected last "vi.fn()" call to have been called with [ { type: 'ClearSlot', …(1) } ]` |
| M13 | 绕过门面，直连 `@/lib/jianzi` 取 `rightActionName` | 1 | 红：静态边界 `源码不应出现 "@/lib/jianzi": expected true to be false` |
| M14 | 从 `@/lib/client` 删掉 `export { rightActionName }`（单独脚本变异，`client-boundary.test.ts` 单跑） | 1 | 红：`AssertionError: 门面缺少导出 rightActionName: expected { …(44), …(1) } to have property "rightActionName"` |

```text
# M1–M13 脚本尾部
RESTORED
baseline code=0

# M14 单独变异尾部
EXIT= 1
FAIL  src/lib/__tests__/client-boundary.test.ts > 分层守卫 · UI 不绕过 @/lib/client > 门面确实导出了 UI 需要的那几类能力
AssertionError: 门面缺少导出 rightActionName: expected { …(44), …(1) } to have property "rightActionName"
RESTORED_SHA_EQ= True
BASELINE_EXIT= 0
```

## 4. 卡点与解决

- **现象一：M12 初版变异存活，暴露了冗余。**
  - 起初 `SectionGroup` 的点击写成 `onSelect(active === item ? "" : item)`，`select()` 里又判了一次 `activeOf(slot) === value`。把三元式改成恒传 `item` 后行为没变（`select` 仍会清），测试因此全绿——等价变异说明同一规则写了两遍。把 `SectionGroup` 简化为 `onSelect(item)`，只保留 `select` 一处判活跃值，再把变异改成移除 `activeOf(slot) === value`，立刻吃红。教训：**等价变异不是坏消息，它在替你指出可删的重复逻辑。**
- **现象二：联动测试夹具少传 `onCommit` 直接崩。**
  - `useImeSession` 的选项类型要求 `onCommit` 必填，夹具第一版 `useImeSession()` 报 `TypeError: Cannot destructure property 'init' of 'undefined'`。补 `useImeSession({ onCommit: () => {} })` 后恢复；T-M2-06/08 写容器夹具时同样得带上 `onCommit`，哪怕暂时空实现。
- **现象三：右手读音不能绕过门面去拿。**
  - 旧键盘在组件内部直接 `import { rightActionName } from "@/lib/jianzi"`；新 `features/input` 处于 L1，设计 3.2 只允许 `web.ui` / `web.facade` / Common。于是把 `rightActionName` 补进 `@/lib/client`，`slot-panel.tsx` 只 import `@/lib/client`；静态边界测试同时钉死源码不出现 `"@/lib/jianzi"`，M13 用变异确认真会红。
- **现象四：`MissingFields` 与 `NoteInput` 提示行的分工。**
  - `NoteInput`（T-M2-03）的提示行也会在 Block 缺件时显示 `ime.input.needSections`（用 `config.labels`，分位/装饰）；本任务的 `MissingFields` 按 T-M2-04 条款把槽键映射到**可见分区名**（分/走手音），并在 message_key 之外附分区指引。T-M2-06 装配容器时需要决定页面上两处提示如何共存或互斥；本任务只按各自条款落地，不越权改 `NoteInput`。
- **现象五：关于「点选只发 SetSlot」的边界。**
  - 选中一个值严格只发一条 `SetSlot`（值来自 `config.optionsByTone`，不是可读名）；点已选值或分「无」才发 `ClearSlot`——这是核心的取消动作，且只清当前槽。音色切换导致的整链清理由核心 `SetTone` 完成，面板自身没有任何清理别人的代码。

## 5. 结论与可引用点

- `SlotPanel` 契约：`{ snapshot, onCommand, toneType?, issues? }`。音色优先级「快照 > `toneType` > 默认散」，未就绪也能按 `toneType` 摆出可点的面板。
- 面板是纯粹的映射层：`config.slotsByTone` → 分区，`config.optionsByTone` → 按钮值，`snapshot.state` → 高亮，`issues` → 缺件提示；四张表之外没有第二份规则。
- 数字：新增 21 条测试（受控 19 + 真 WASM 联动 2）；全量 **139 文件 / 1852 测试** 通过；`slot-panel.tsx` 覆盖率 **100 / 100 / 100 / 100**；全仓覆盖率 92.34 / 85.40 / 93.82 / 95.03 通过阈值；14 条变异全部吃红、还原复绿。
- 可直接引用的一句话：「点选面板最危险的不是按钮排得丑，是它偷偷记住了状态、或者偷偷替核心清了别的槽——这里把高亮交给快照、把清理交给命令，面板只剩一双‘翻译’的手。」

## 6. 资产

- 分支：`feat/ime-m2-slot-panel`（基于 `main` `6d0e9e0`）
- 新增：`apps/web/src/features/input/slot-panel.tsx`（sha256 `80c0019c9d9d7665d8521e29d00e0536a3901c5731655af4dbc74640fb0951f0`）、`apps/web/src/features/input/__tests__/slot-panel.test.tsx`（sha256 `2106d44fb87787eaaa1752bfc24d38bcc35b1cb3ea7a37873057ef3120d955ca`）
- 改动：`apps/web/src/lib/client/index.ts`（门面导出 `rightActionName`）、`apps/web/src/lib/__tests__/client-boundary.test.ts`（导出清单加 `rightActionName`）
- 规格（本地，gitignored）：`.codeartsdoer/specs/core-jianzi-input/tasks.md` 标 T-M2-04 ✅ 并追加执行记录

—— 寻月隐君
