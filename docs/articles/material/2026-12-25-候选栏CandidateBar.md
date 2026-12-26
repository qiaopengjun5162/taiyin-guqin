# 2026-12-25 · 落成候选栏 CandidateBar（T-M2-05）

分支 `feat/ime-m2-candidate-bar`（基于 `main` 的 `c5531ed`，即 PR #19 合并后的 T-M2-04 交付点）。
对应 `.codeartsdoer/specs/core-jianzi-input/tasks.md` 任务 T-M2-05（M2「界面接入」第五项）。

## 1. 意图

把核心给出的 `Candidate[]` 摆成一条可键盘操作的候选栏：只认 `candidates`、`onPick` 与 `onClose`。

- 顺序即优先级——核心按拼音码表与当前槽位过滤、去重、排序；组件原样渲染，**绝不自行排序或筛选**；
- 每项展示核心的 `label`（如「勾」）与归属槽位（从 `ime.config().labels` 取「右手」），不把字形值 `勹` 当显示名；
- 空列表不渲染任何 DOM，也不安装键盘监听——未就绪或空前缀时门面返回 `[]`，候选栏自然隐藏；
- 上下键移动本地高亮（末端夹紧不循环），回车确认当前项，Esc 关闭；点击任一项直接选中；
- 高亮是界面焦点，不改会话快照；选中动作交给 `onPick(candidate)`，由宿主翻译为 `SetSlot(c.slot, c.value)`。

## 2. 输入

- 设计契约（`design.md` L384 / L766 / D-5 / L743）：
  - `CandidateBar` props：`{ candidates: Candidate[]; onPick: (c: Candidate) => void; onClose: () => void }`；
  - 行为：键盘上下选择 + 回车确认 + Esc 关闭；空列表不渲染；不自行排序；
  - `candidates(snapshot, prefix)` 未就绪或空前缀返回 `[]`；只返回当前音色允许候选；同输入同上下文顺序确定。
- 核心 `crates/taiyin-core/src/ime/candidate.rs`：
  - `Candidate { slot, value, label, source, rank }`；排序键 `rank = out.len()` 在核心生成；
  - `gou` 在右手焦点下给 `{ slot: "rightAction", value: "勹", label: "勾", rank: 0 }`；
  - `xian` 在弦序焦点下按码表顺序给「一、二、三、四、五、六、七」7 个候选。
- 生成类型：`apps/web/src/lib/generated/Candidate.ts`（`source: "Pinyin" | "Rapid"`）。
- i18n（`apps/web/src/lib/i18n/messages.ts`）：已有 `ime.input.*` / `ime.issue.*`，本轮补候选栏 3 条：`ime.candidate.aria`、`ime.candidate.option`、`ime.candidate.hint`（zh/en 同步、en 无汉字、占位符一致）。

## 3. 操作与真实输出

- 新增 `apps/web/src/features/input/candidate-bar.tsx`：
  - `signature = candidates.map(c => `${c.slot}:${c.value}`).join("\u0000")`；`selection = { signature, index }`；`activeIndex = selection.signature === signature ? selection.index : 0`——候选内容变化回到第一项（核心 rank 0 默认高亮），同内容的新数组重渲染不重置高亮。
  - 键盘监听放在 `useEffect` 中，以**捕获阶段**挂 `window.addEventListener("keydown", onKeyDown, true)`（空列表提前 return，不挂监听）；卸载时移除：
    - 先放行带 `ctrlKey` / `metaKey` / `altKey` 或 `isComposing` 的按键；
    - `ArrowDown`：`index: Math.min(activeIndex + 1, candidates.length - 1)`；`ArrowUp`：`index: Math.max(activeIndex - 1, 0)`；
    - `Enter`：`onPick(candidates[activeIndex])`；`Escape`：`onClose()`；
    - 四类键均 `preventDefault()` + `stopPropagation()`，其他字母/数字照常进入输入框。
  - 渲染：`role="listbox"` + `aria-label={t("ime.candidate.aria")}`；每项 `button role="option"`、`aria-selected`、`aria-label={t("ime.candidate.option", { label, slot })}`、`data-slot` / `data-value`；可见内容为 `label` 与 `config.labels[slot]` 两段；下方 `ime.candidate.hint` 提示快捷键。
  - 槽位标签直接取 `ime.config().labels[candidate.slot]`（左手 / 徽位 / 分位 / 装饰 / 右手 / 弦序 / 结构记号），与输入框胶囊同源；英文界面下核心槽位名保持领域中文（与 NoteInput 现有测试口径一致），候选栏自身 aria 与提示走英文词条。
- 新增 `apps/web/src/features/input/__tests__/candidate-bar.test.tsx` 15 条：
  - 静态边界 1 条（源码不得出现 `useImeSession` / `parseRapidInput` / `parseJianziText` / `DEFAULT_KEYBOARD` / `@/lib/ime` / `@/lib/taiyin-wasm` / `@/lib/jianzi` / `.sort(` / `.toSorted(`）；
  - 渲染与空列表 3 条（空列表无 DOM 且不抢 Esc；乱序 rank 仍按传入顺序显示 label + 槽位、aria/data 属性；英文词条）；
  - 键盘与点击 8 条（上下键边界夹紧；回车默认第一项与移动后第二项；Esc 不误选；点击第三项直接选中；修饰键/组合态放行；捕获阶段拦截导航键并阻止默认、普通字母照常冒泡、Esc 默认行为被阻止；候选变化回第一项/同内容保留高亮/清空再出现；卸载移除监听）；
  - 真 WASM 联动 3 条（`gou` 显示「勾 / 右手」、点击经宿主 `SetSlot` 落槽为字形 `勹`；`xian` 保持核心顺序「一…七」、下移两格回车把「三」交给 `SetSlot` 落弦序；Esc 只收栏不改已填槽）。
- 改写 `messages.ts` 的 3 条词条（见 §2）。

```bash
# 定向测试（候选栏 + i18n + 门面分层守卫三文件）
env -C /Users/qiaopengjun/Code/Rust/taiyin-guqin/apps/web \
  node node_modules/vitest/vitest.mjs run \
  src/features/input/__tests__/candidate-bar.test.tsx \
  src/lib/__tests__/i18n.test.ts \
  src/lib/__tests__/client-boundary.test.ts --reporter=dot

# 单文件覆盖率（阈值临时置 0 只为看单文件分项，正式门禁见下方全量）
env -C /Users/qiaopengjun/Code/Rust/taiyin-guqin/apps/web \
  node node_modules/vitest/vitest.mjs run \
  src/features/input/__tests__/candidate-bar.test.tsx \
  --coverage --coverage.reporter=text \
  --coverage.include=src/features/input/candidate-bar.tsx \
  --coverage.thresholds.lines=0 --coverage.thresholds.statements=0 \
  --coverage.thresholds.branches=0 --coverage.thresholds.functions=0

env -C /Users/qiaopengjun/Code/Rust/taiyin-guqin/apps/web \
  node node_modules/typescript/bin/tsc --noEmit

env -C /Users/qiaopengjun/Code/Rust/taiyin-guqin/apps/web \
  node node_modules/eslint/bin/eslint.js src/ --ext .ts,.tsx

# 全量覆盖率（未改阈值）
env -C /Users/qiaopengjun/Code/Rust/taiyin-guqin/apps/web \
  node node_modules/vitest/vitest.mjs run --coverage --coverage.reporter=text-summary

# 本地提交前闸门
env -C /Users/qiaopengjun/Code/Rust/taiyin-guqin just precommit
```

```text
# 定向测试（三文件，--reporter=dot）
Test Files  3 passed (3)
     Tests  28 passed (28)
  Duration  1.11s
VITEST_TRIO_EXIT=0

# 单文件覆盖率（15 tests）
 ✓ src/features/input/__tests__/candidate-bar.test.tsx (15 tests) 242ms
-------------------|---------|----------|---------|---------|-------------------
File               | % Stmts | % Branch | % Funcs | % Lines | Uncovered Line #s
-------------------|---------|----------|---------|---------|-------------------
All files          |     100 |      100 |     100 |     100 |
 candidate-bar.tsx |     100 |      100 |     100 |     100 |
-------------------|---------|----------|---------|---------|-------------------

# tsc / eslint（无输出，退出码为 0）
SINGLE_COVERAGE_TSC_ESLINT_OK

# 全量覆盖率（项目阈值：行 94 / 语句 91 / 分支 84 / 函数 92）
Test Files  140 passed (140)
     Tests  1867 passed (1867)
  Duration  28.02s

=============================== Coverage summary ===============================
Statements   : 92.38% ( 5959/6450 )
Branches     : 85.47% ( 4220/4937 )
Functions    : 93.85% ( 1481/1578 )
Lines        : 95.06% ( 5394/5674 )
================================================================================

# just precommit（退出码 0）
cargo fmt --all -- --check
cargo clippy --all-targets --all-features --tests --benches -- -D warnings
cargo nextest run --all-features --lib      → 691 tests across 2 binaries 全通过
140 passed (140) / 1867 passed (1867)       → web 测试
cd apps/web && npx tsc --noEmit
cd apps/web && npx eslint src/ --ext .ts,.tsx
cargo run -p taiyin-core --bin gen_types
git diff --exit-code -- apps/web/src/lib/generated
```

**变异验证**（脚本 `/tmp/mutate_candidate_bar.py`：对 `candidate-bar.tsx` 原文字节做唯一匹配替换 → 跑 `candidate-bar.test.tsx` → `finally` 写回原文 → 基线复跑；每步 `assert old in s` 且 `count == 1`）：

| 编号 | 变异 | 退出码 | 结果（首个失败用例 / 报错片段） |
| --- | --- | --- | --- |
| M1 | 去掉空列表提前返回（空列表也渲染外壳） | 1 | 红：「空列表不渲染任何 DOM，也不抢 Esc」`expected <div class="w-full space-y-1.5">…(2)</div> to be null` |
| M2 | 渲染时按 `rank` 自行排序 | 1 | 红：静态边界 `源码不应出现 .sort(: expected true to be false`（顺序用例同红） |
| M3 | 渲染时反转顺序（不按传入顺序） | 1 | 红：「渲染 label + 槽位，按传入顺序原样展示」`expected [ [ '大', '左手' ], [ '三', '弦序' ], …(1) ] to deeply equal [ [ '托', '右手' ], ... ]` |
| M4 | `ArrowDown` 不移动高亮 | 1 | 红：「上下键移动高亮，到边界夹紧不循环」`expected +0 to be 1` |
| M5 | `ArrowDown` 去掉末端夹紧（允许越界） | 1 | 红：「上下键移动高亮，到边界夹紧不循环」`expected -1 to be 2` |
| M6 | `Enter` 总是选第一项 | 1 | 红：「回车确认当前高亮候选」`expected last "vi.fn()" call to have been called with [ { slot: 'rightAction', …(4) } ]`（联动 `xian` 选三同红） |
| M7 | `Escape` 不调用 `onClose` | 1 | 红：「Esc 关闭候选栏，不误选当前候选」`expected "vi.fn()" to be called 1 times, but got 0 times` |
| M8 | 点击误传当前高亮项而非被点项 | 1 | 红：「点击候选项直接选中该项，不依赖当前高亮」`expected "vi.fn()" to be called with arguments: [ { slot: 'rightAction', …(4) } ]` |
| M9 | 去掉修饰键 / 组合态放行判断 | 1 | 红：「带修饰键或输入法组合态的按键全部放行」`expected 1 to be +0` |
| M10 | 键盘监听从捕获阶段改为冒泡阶段 | 1 | 红：「回车确认当前高亮候选」`expected "vi.fn()" to be called 2 times, but got 3 times`（捕获阶段拦截用例同红） |
| M11 | 候选变化不回到第一项 | 1 | 红：「候选内容变化时回到第一项；相同内容重渲染保留高亮」`expected 1 to be +0` |
| M12 | 空列表也安装键盘监听 | 1 | 红：「空列表不渲染任何 DOM，也不抢 Esc」`expected "vi.fn()" to not be called at all, but actually been called 1 times` |
| M13 | 候选不显示槽位标签而显示槽键 | 1 | 红：「渲染 label + 槽位」`expected [ [ '托', 'rightAction' ], …(2) ] to deeply equal [ [ '托', '右手' ], ... ]` |
| M14 | 无障碍名用 `value` 冒充 `label` | 1 | 红：「渲染 label + 槽位」`expected [ '乇 · 右手', '三 · 弦序', '大 · 左手' ] to deeply equal [ '托 · 右手', ... ]` |

```text
RESTORED True
baseline exit 0
```

## 4. 卡点与解决

- **现象一：M5 初版变异存活，暴露了两处重复夹紧。**
  - 起初 `ArrowDown` 写入 `Math.min(activeIndex + 1, len - 1)`，渲染派生又写了 `Math.min(selection.index, len - 1)`；把写入端的夹紧去掉后行为不变（派生端仍兜住），测试全绿——典型等价变异，说明同一条边界规则写了两遍。
  - 改为只保留写入端夹紧：`activeIndex = selection.signature === signature ? selection.index : 0`；候选变化时签名不匹配已直接回落 0，同签名时长度不变，写入端保证索引合法。再跑 M5 立刻吃红（`expected -1 to be 2`）。教训与 T-M2-04 M12 相同：**等价变异在提醒你删重复，而不是测试不够多。**
- **现象二：候选栏显示时输入框还握着焦点，监听必须抢在输入框前。**
  - `NoteInput` 在输入框上处理 Enter（`Confirm`）/ Esc（`Cancel`），而候选栏作为兄弟节点没有焦点；若把监听挂在组件根的 `onKeyDown`，键盘事件根本到不了。初版考虑 `document` 冒泡监听，但 React 19 的事件委托在根容器冒泡阶段就会先跑完 `NoteInput` 的 Enter/Esc——结果回车会既确认又会入谱。
  - 最终在 `window` 上用**捕获阶段**监听：`ArrowDown` / `ArrowUp` / `Enter` / `Escape` 四键 `preventDefault` + `stopPropagation`，其余字母数字原样放行；修饰键（Ctrl/Meta/Alt）与 `isComposing` 先放行，不干扰系统快捷键或输入法组合态。单测用「window 冒泡监听器」验证：导航键到不了冒泡端且 `defaultPrevented === true`，普通字母 `a` 仍冒泡到达。M10 把捕获改冒泡后 Enter 被调用次数从 2 变 3、拦截用例同红。
  - 给 T-M2-06 容器的提示：候选栏一经显示就自行接管这四键，容器装配时不需要再往 `NoteInput` 转交键盘事件；但若容器另有全局快捷键，需记得候选栏显示期间 `ArrowUp/ArrowDown/Enter/Escape` 会被它捕获。
- **现象三：「选中发 SetSlot」的边界归谁。**
  - 设计 E 表给 `CandidateBar` 的 props 只有 `onPick(c) => void` 与 `onClose`，没有 `onCommand`；因此组件只把候选对象原样交给 `onPick`，真正的 `SetSlot(c.slot, c.value)` 由宿主（T-M2-06 容器）发出。为把「选中发 SetSlot」钉成可验证行为，联动夹具把 `onPick` 接成 `dispatch({ type: "SetSlot", slot: c.slot, value: c.value })`，真 WASM 验证：点 `gou` 候选后快照 `rightAction === "勹"`（不是可读名「勾」），键盘选 `xian` 第三项后 `stringNumber === "三"`。
- **现象四：高亮重置不能依赖数组引用。**
  - 父组件每次渲染都可能重新算出候选数组（`ime.candidates` 每次返回新数组）。若用 `useEffect(..., [candidates])` 重置高亮，按一次下键触发重渲染后就会被打回第一项。改为对候选内容算签名（`slot:value` 拼接串），只有内容变化才回到 0；同内容新数组保留高亮，清空后再出现新候选也回到 0——单测与 M11 各自守住这条。
- **现象五：英文界面下的核心槽位名。**
  - `ime.config().labels` 来自 Rust，是中文领域词（右手 / 弦序）；候选栏的 `aria-label` 与提示走 `ime.candidate.*` 英文词条，但槽位名与 `NoteInput` 胶囊、缺件提示保持同一口径（英文模式下仍显示 `右手`）。这与既有 `note-input.test.tsx` 期望一致（`Still needed: tap 「右手」、「弦序」 below`），不为了英文界面在 UI 复制一张槽位翻译表。

## 5. 结论与可引用点

- `CandidateBar` 契约：`{ candidates; onPick; onClose }`，无内部候选查询、无排序、无会话依赖；渲染 `label + config.labels[slot]`，空列表返回 `null`。
- 键盘行为：捕获阶段接管 `ArrowUp/ArrowDown/Enter/Escape`，上下夹紧不循环，候选内容变化回第一项；点击与回车统一走 `onPick(candidate)`（原对象，不改 value/label）。
- 数字：新增 15 条测试（受控 12 + 真 WASM 联动 3）；全量 **140 文件 / 1867 测试** 通过；`candidate-bar.tsx` 覆盖率 **100 / 100 / 100 / 100**；全仓覆盖率 92.38 / 85.47 / 93.85 / 95.06 通过阈值；14 条变异全部吃红、还原复绿；`just precommit` 全绿。
- 可直接引用的一句话：「候选栏不该替核心决定顺序，也不该替输入框决定焦点——它只把核心给的候选按原次序摆出来，让上下键和回车做翻译，把第一项留给核心的 rank 0。」

## 6. 资产

- 分支：`feat/ime-m2-candidate-bar`（基于 `main` `c5531ed`）
- 新增：`apps/web/src/features/input/candidate-bar.tsx`（sha256 `1ed3eff23fa1cfda87735abcbae2f1f6967efe567a41a7b55271ab0b3da43d95`）、`apps/web/src/features/input/__tests__/candidate-bar.test.tsx`（sha256 `105b47df6bfd84153e2a8dd20119c46968c2b38662b0302cffe1bb0cc8aa866b`）
- 改动：`apps/web/src/lib/i18n/messages.ts`（zh/en 各加 `ime.candidate.aria` / `option` / `hint` 三条）
- 规格（本地，gitignored）：`.codeartsdoer/specs/core-jianzi-input/tasks.md` 标 T-M2-05 ✅ 并追加执行记录

—— 寻月隐君
