# 2026-12-26 · 落成输入法键盘容器 ImeKeyboard（T-M2-06）

分支 `feat/ime-m2-ime-keyboard`（基于 `main` 的 `5b8948c`，即 PR #20 合并后的 T-M2-05 交付点）。
对应 `.codeartsdoer/specs/core-jianzi-input/tasks.md` 任务 T-M2-06（M2「界面接入」第六项）。

## 1. 意图

把 `useImeSession`、`NoteInput`、`SlotPanel`、`CandidateBar` 与 `SavedJianziBar` 装成一个 `ImeKeyboard` 容器，页面只换 import 与装配，旧键盘暂时保留到 T-M2-07 再删。

- **四入口共用一份核心会话**：点选（`SlotPanel` / 音色 / 节奏）、汉字 / 缩写（`NoteInput`）、候选（`CandidateBar`）全部发命令给 `useImeSession()` 的同一个 `dispatch`；容器不本地解析文本、不判完整、不自行清槽。
- **props 不变**：仍是 `{ onAppend?: (note: NoteColumn) => void; defaultNote?: NoteColumn }`；`onAppend` 仍在核心 `Commit` 后由容器组装 `NoteColumn` 交付，时机不变。
- **编辑不靠 remount**：去掉页面 `key={editingIndex ?? "default"}`；编辑对象切换（含进入 / 退出编辑）用显式 `EditFrom` 命令，输入框 DOM 节点保持同一个；编辑提交保留原 `id` 与 `lyric` / `lianmei` / `section` 等附加字段；新增提交用 `crypto.randomUUID()`，不取 `draft.originNoteId`（`EditFrom` 不清旧 origin，离开编辑后可能咬着上一首音）。
- **容器只管与谱字无关的排版字段**：简谱 / 八度 / 附点 / 时值留在本地 `meta`；编辑切换与重置时从 `defaultNote` 重新派生。
- **候选栏守 D-5**：只在核心 `rejected === "ime.issue.candidatesOpen"` 且输入前缀非空时展示；唯一拼音由核心直接落槽，不弹候选栏；候选栏 Esc 用同音色 `SetTone` 清 `rejected`，不能用 `Cancel`（那会把已填槽一起清掉）。
- **保存栏当前字来源**：`snapshot.phase === "Ready"` 用当前视图字，否则回退最近入谱或当前视图，避免刚提交后「存为常用」又被空态点亮成错误字。
- **未就绪降级**：引擎装填 / 失败由 `NoteInput` 显示提示；命令进 `useImeSession` 队列，就绪后重放并可确认。

## 2. 输入

- 契约（`tasks.md` T-M2-06 / T-M2-03 / T-M2-04 / T-M2-05 与 `design.md` 2.2.2 E）：
  - `ImeKeyboardProps`：`{ onAppend?: (note: NoteColumn) => void; defaultNote?: NoteColumn }`；
  - 页面只改 import 与装配，`onAppend` 时机不变；编辑模式保留原 `id`；移除 `key={editingIndex}` remount 依赖，改为显式 `EditFrom`；
  - `page-interactions.test.tsx` 全绿；旧组件留到 T-M2-07 删除。
- 核心实测（真 WASM）：
  - `Confirm` 仅 `validate::is_ready` 产 `Commit`；之后清 `history` / `origin` / `rejected`；
  - `EditFrom` 写状态但不覆盖已有 origin；离开编辑需 `Reset` 清残留；
  - `散勾五` 汉字解析出 `rightAction: "勾"`（全字）、`stringNumber: "五"`；`g4` 缩写自动成字出 `rightAction: "勹"`、`stringNumber: "四"`；`djg4` 出按音左大 / 徽九 / 右勹 / 弦四；
  - `xian` 在右手已填、焦点落弦序时给 7 个候选（一…七），`xi` 在按音左手焦点下仅「夕」唯一候选直接落槽、不置 `rejected`。
- 门面新增导出：`@/lib/client` 增加 `createEmptyState`、`jianziToText`（容器只走门面，不直连 `@/lib/jianzi`）。
- 既有 `NoteInput` 受控化补口：`onTextChange`（文本变化回传宿主，供候选栏按前缀查询）与 `syncText`（宿主改写输入框文本，`revision` 变化才应用）。

## 3. 操作与真实输出

- 新增 `apps/web/src/features/input/ime-keyboard.tsx`：
  - `wireToDomain` / `domainToWire` 做线状态与前端 `JianziState` 互转（`structureMark` 为空时不写可选键，保持存档形状）；
  - 初始 props 在 `useState(() => ...)` 一次性捕获（React 19 `react-hooks/refs` 不允许渲染期读 ref）；编辑切换的状态同步在渲染期按 `seenEditingId` 比对 props 完成（`react-hooks/set-state-in-effect` 不允许 effect 内直接 setState），effect 只发 `EditFrom` / `Reset` 并设置 `details.open`；
  - `handleCommit`：`{ ...(note ?? {}), id: note?.id ?? crypto.randomUUID(), ...meta, jianzi }` → `onAppend` → `setLastCommitted` → 递增 `commitCount`（输入框清空走 NoteInput 既有 `commitCount` 路径，不动焦点）；
  - 编辑切换 effect：有 `defaultNote` 发 `EditFrom(该音)`；回新增发 `EditFrom(emptySan)` + `Reset`（清掉核心残留 origin）；
  - 候选栏：`candidateList = snapshot?.rejected === "ime.issue.candidatesOpen" && prefix !== "" ? candidates(prefix) : []`；`pickCandidate` 发 `SetSlot` 并清输入文本；`closeCandidates` 发同音色 `SetTone` 并清文本；
  - 重置：编辑态恢复 `defaultNote` 的 `jianzi` / `meta` / 预填文本；新增态清「散」音与默认 meta、空输入；
  - 界面结构：音色选择器 → 主预览（有前缀且有部件时）+ 释义 → `NoteInput` → `CandidateBar` → 写法速查（`RAPID_CHEATSHEET`）→ 部件面板 `details`（编辑时自动展开；含简谱 / 八度 / 附点 / 时值、节奏、`SlotPanel`、重置 / 确认按钮、`SavedJianziBar`）。
- 改动 `apps/web/src/features/input/note-input.tsx`：新增 `onTextChange` / `syncText` props 与对应 effect / 渲染期同步；原有 `commitCount`、`initialText`、胶囊与提示优先级不变；未触碰静态禁词；胶囊分隔点 `·` 颜色由 `text-stone-300` 改为 `text-stone-500`（让全局可读性覆盖层按底色纠正，见 §4）。
- 改动 `apps/web/src/lib/client/index.ts`：补充门面导出 `createEmptyState`、`jianziToText`。
- 改动 `apps/web/src/app/page.tsx`：import 换 `ImeKeyboard`；装配移除 `key={editingIndex ?? "default"}` 与旧注释；数据流注释同步为 `ImeKeyboard（编辑）`。
- 新增 `apps/web/src/features/input/__tests__/ime-keyboard.test.tsx` 15 条：
  - 静态边界 1 条：容器源码不出现 `parseRapidInput` / `parseJianziText` / `isComplete` / `DEFAULT_KEYBOARD` / `RAPID_SLOTS_BY_TONE` / `handleSelect` / `autoFocus` / 直连绑定层或领域模块 / `.sort(`；页面含新 import、不含 `JianzipuKeyboard` 与旧 `key`；
  - 点选与提交 4 条：缺件禁用与提示、补齐后提交精确 `NoteColumn` 并复位、再点已选发 `ClearSlot`、结构记号透传、简谱/八度/附点/时值写入、按→散清左/徽/分/装饰但保留右手/弦序/节奏；
  - 汉字与缩写 2 条：汉字不自动提交、实时顶层预览、回车入谱并保留焦点、残缺 `role=alert` 且回车不提交、Esc 清空；`g4` 自动提交、`djg` 半截不自判、`djg4` 自动提交；
  - 拼音与候选 3 条：`xi` 唯一候选直接落槽不弹栏；`xian` 7 候选点击第三项落三并清空；上下键 + 回车选三，Esc 只收栏并保留右手；
  - 编辑与生命周期 2 条：自动展开、预填「散勾五」、改 meta 后重置恢复、更新保留 `fixed-id` / 元信息 / `lyric`；切换编辑不重挂载输入框、退出编辑清空并收起、新音不复用旧 id；
  - 保存栏与降级 3 条：`g4` 后存为常用→重置→填入「散勾四」→确认；未就绪显示装载提示、点选排队、就绪重放可确认；未就绪且旧音缺音色回退散音展示。
- 扩展 `apps/web/src/lib/__tests__/client-boundary.test.ts`：门面导出断言补 `createEmptyState`、`jianziToText`。

```bash
# 新测试单文件覆盖率（阈值临时置 0 只为看单文件分项）
env -C /Users/qiaopengjun/Code/Rust/taiyin-guqin/apps/web \
  node node_modules/vitest/vitest.mjs run \
  src/features/input/__tests__/ime-keyboard.test.tsx \
  --coverage --coverage.reporter=text \
  --coverage.include=src/features/input/ime-keyboard.tsx \
  --coverage.thresholds.lines=0 --coverage.thresholds.statements=0 \
  --coverage.thresholds.branches=0 --coverage.thresholds.functions=0

env -C /Users/qiaopengjun/Code/Rust/taiyin-guqin/apps/web \
  node node_modules/typescript/bin/tsc --noEmit

env -C /Users/qiaopengjun/Code/Rust/taiyin-guqin/apps/web \
  node node_modules/eslint/bin/eslint.js \
  src/features/input/ime-keyboard.tsx \
  src/features/input/__tests__/ime-keyboard.test.tsx \
  src/features/input/note-input.tsx src/app/page.tsx \
  src/lib/client/index.ts src/lib/__tests__/client-boundary.test.ts \
  --ext .ts,.tsx

# 全量覆盖率（未改阈值）
env -C /Users/qiaopengjun/Code/Rust/taiyin-guqin/apps/web \
  node node_modules/vitest/vitest.mjs run --coverage --coverage.reporter=text-summary

# 本地提交前闸门
env -C /Users/qiaopengjun/Code/Rust/taiyin-guqin just precommit
```

```text
# 单文件覆盖率（15 tests）
Test Files  1 passed (1)
     Tests  15 passed (15)
------------------|---------|----------|---------|---------|-------------------
File              | % Stmts | % Branch | % Funcs | % Lines | Uncovered Line #s
------------------|---------|----------|---------|---------|-------------------
All files         |     100 |      100 |     100 |     100 |
 ime-keyboard.tsx |     100 |      100 |     100 |     100 |
------------------|---------|----------|---------|---------|-------------------

# tsc / eslint（无输出，退出码为 0）
TSC_ESLINT_OK

# 全量覆盖率（项目阈值：行 94 / 语句 91 / 分支 84 / 函数 92）
Test Files  141 passed (141)
     Tests  1882 passed (1882)
  Duration  20.37s

=============================== Coverage summary ===============================
Statements   : 92.52% ( 6086/6578 )
Branches     : 85.69% ( 4301/5019 )
Functions    : 94% ( 1520/1617 )
Lines        : 95.15% ( 5513/5794 )
================================================================================

# just precommit（退出码 0）
cd apps/web && npx tsc --noEmit
cd apps/web && npx eslint src/ --ext .ts,.tsx
cargo run -p taiyin-core --bin gen_types
    Finished `dev` profile [unoptimized + debuginfo] target(s) in 0.12s
     Running `target/debug/gen_types`
✓ generated /Users/qiaopengjun/Code/Rust/taiyin-guqin/crates/taiyin-core/../../apps/web/src/lib/generated/taiyin.ts
git diff --exit-code -- apps/web/src/lib/generated

# 修复分隔点颜色后：本地静态构建 + 可读性审查（首页）
home        desktop    1330   238     0            0       4.85       0  PASS
home        mobile     1584   237     0            0       4.85       0  PASS
```

**变异验证**（脚本 `/tmp/mutate_ime_keyboard.mjs`：对目标文件原文字节做唯一匹配替换（`assert old in s` 且 `count == 1`）→ 跑定向测试 → `finally` 写回原文并核对 sha256；每条变异同时断言失败用例名与报错片段，避免「被别的断言顺带拦住」）：

| 编号 | 变异 | 退出码 | 结果（首个失败用例 / 报错片段） |
| --- | --- | --- | --- |
| M1 | 编辑提交用随机新 id | 1 | 红：「编辑模式自动展开面板、预填文本、保留原 id/附加字段」`expected '<uuid>' to be 'fixed-id'`（切换编辑同红：`to be 'note-b'`） |
| M2 | `wireToDomain` 丢掉 `structureMark` | 1 | 红：「再点已选槽位发 ClearSlot；结构记号透传」`expected undefined to be '少息'` |
| M3 | 候选栏不检查核心 `rejected`，仅按前缀弹出 | 1 | 红：「唯一拼音直接落槽、不弹候选栏」`expected <div role="listbox" …> to be null` |
| M4 | 候选栏 Esc 用 `Cancel` 而非同音色 `SetTone` | 1 | 红：「Esc 只收起候选并保留已填右手」`expected 'false' to be 'true'` |
| M5 | 编辑提交丢掉原音附加字段（`lyric` 等） | 1 | 红：「编辑模式自动展开面板…保留原 id/附加字段」`expected undefined to be '咏'` |
| M6 | 切换编辑对象不把新文本同步给输入框 | 1 | 红：「切换编辑对象不重挂载输入框」`expected '散勾五' to be '大九勾四'` |
| M7 | 提交后不递增 `commitCount`（输入框不清空） | 1 | 红：「汉字不自动提交，回车才入谱…」`expected '散勾五' to be ''`；「缩写打满自动成字」`expected 'g4' to be ''` |
| M8 | 编辑态重置不恢复原音 meta | 1 | 红：「编辑模式自动展开面板…重置恢复原值」`expected 'false' to be 'true'` |
| M9 | 主预览始终不显示 | 1 | 红：「汉字不自动提交…」顶层预览断言 `expected false to be true` |
| M10 | 确认按钮禁用条件反转 | 1 | 红：「点选补齐前确认禁用」`expected false to be true` |
| M11 | `NoteInput` 按编辑对象加 `key` 强制重挂载 | 1 | 红：「切换编辑对象不重挂载输入框」`expected <input aria-label="减字输入" …> to be <input …>` |
| M12 | 退出编辑时 `details` 仍强制展开 | 1 | 红：「切换编辑对象不重挂载输入框」`expected true to be false` |
| M13 | 页面恢复 `key={editingIndex ?? "default"}` | 1 | 红：「静态边界」`expected '"use client";\n…' not to contain 'key={editingIndex ?? "default"}'` |
| M14 | 门面移除 `createEmptyState` 导出 | 1 | 红：`门面缺少导出 createEmptyState` |

```text
baseline container exit=0
baseline boundary exit=0
...
self-check failures=0
final baseline exit=0 sha256=0b4a2e2f46f1bc3351fc1000e0b63b479903876cd086a55d8e930a364512b256
```

## 4. 卡点与解决

- **React 19 两条 lint 规则把初版写法都拦下了。**
  - `react-hooks/refs`：初版用 `useRef` 捕获初始 props 再在渲染期读 `ref.current`，报 10 条；改为 `const [initial] = useState(() => ({ note, text, init }))` 一次性捕获，加 `satisfies ime.ImeInit`。
  - `react-hooks/set-state-in-effect`：初版在编辑切换 effect 里 `setMeta / setLastCommitted / setInputText / setSyncText` 被拒；把 props 切换的状态同步移到渲染期按 `seenEditingId` 条件比对（沿用 `NoteInput` 的 `commitCount` 写法），effect 只留 `dispatch` 与 `details.open`。
- **`EditFrom` 不覆盖旧 origin，提交 id 不能信 `draft.originNoteId`。**
  - 核心实现里 `EditFrom` 仅在 `origin.is_none()` 时建一个空 id origin，不会清掉上一首音的 id；若容器直接拿 `draft.originNoteId` 当新音 id，离开编辑后新增会把上一首音覆盖掉。改为 `note?.id ?? crypto.randomUUID()`，并在离开编辑时补 `Reset` 清残留 origin。
  - 如实说明：`Reset` 这一条是防御性清理核心会话状态，容器当前不消费 `originNoteId`，故它没有独立可观察断言；真正守住的业务承诺（编辑保 id、新增用新 id）由 M1 变异钉住。
- **输入框提交后的清空机制一度写了两份。**
  - 初版 `handleCommit` 同时递增 `commitCount` 又改写 `syncText` 为 `""`：两条路都能清空，删掉任一条测试仍绿，属重复实现。改为只走 `NoteInput` 既有的 `commitCount` 路径，`syncText` 只服务宿主主动改写（切换编辑 / 选候选 / 选常用 / 重置）；再跑 M7 立刻吃红。等价/冗余变异提醒的是删重复，而不是加测试。
- **主预览与面板预览用同一套 `w-28` 类名。**
  - 面板折叠时 DOM 仍在，初版测试只查 `.w-28` 文本，主预览被删掉也照样绿。补断言「存在不属于任何 `details` 的 `.w-28`」，M9 才真正吃红。
- **未就绪且旧音缺音色。**
  - `JianziState.toneType` 类型允许 `null`（旧存档），快照未就绪时 `viewState.toneType` 可能为空；`activeTone` 需保留 `?? "散"` 回退，并补一条未就绪旧音用例覆盖该分支，否则单文件分支覆盖率卡 97.5%。
- **CI 首页可读性审查抓到 1.14:1 的中间点。**
  - 新容器把 `NoteInput` 摆上首页后，`snapshot.state.toneType = "散"` 让 `音色 · 散` 胶囊从首屏就可见；胶囊里分隔点用 `text-stone-300`，而全局 P0 可读性兜底层只纠正 `text-stone-400` / `text-stone-500`，`text-stone-300` 落在浅色卡片上只有 1.14:1，被 `audit-readability` 判 FAIL。
  - 改为 `text-stone-500`（兜底层在浅底翻成深色 `--ty-aux`、深底保持亮色）。本地静态构建后单独复核首页：桌面/手机均 `PASS`，最低对比度 **4.85:1**（见下方输出）；其余页面的可见性差异来自本地临时 `python -m http.server` 不认 Next 的 basePath 回退，不是本次改动，以 CI 全量为准。
- **Enter 后 `rejected` 会被核心清掉。**
  - 核心 `Confirm` 先产 Commit 再清 `history/origin/rejected`，所以残缺汉字按回车后 `inputUnparsed` 提示会消失，不能再断言 alert 仍在；测试改为输入后先断言 alert 与不提交，再按回车断言仍不提交且输入保留，最后 Esc 清空。

## 5. 结论与可引用点

- `ImeKeyboard` 契约：`{ onAppend?, defaultNote? }`；四入口共用 `useImeSession` 一份会话；排版字段（简谱 / 八度 / 附点 / 时值）容器本地持有；编辑切换与重置只发核心命令，不靠 remount。
- 编辑：`EditFrom` + 显式 `details.open` 切换；输入框 DOM 节点跨编辑切换保持同一节点（不重挂载、不失焦）；编辑提交保留原 `id`、`lyric` 等附加字段；新增提交使用随机新 id。
- 候选栏：仅 `rejected === "ime.issue.candidatesOpen"` 且前缀非空时出现；`xi` 唯一候选不弹栏；Esc 用同音色 `SetTone` 收栏且保留已填槽。
- 数字：新增 15 条测试；全量 **141 文件 / 1882 测试** 通过；`ime-keyboard.tsx` 覆盖率 **100 / 100 / 100 / 100**；全仓覆盖率 92.52 / 85.69 / 94 / 95.15 通过阈值；14 条变异全部吃红、还原复绿；`just precommit` 全绿。
- 可直接引用的一句话：「键盘容器不该再自己长出一套解析和清理规则——它只把四个入口的动静都翻译成同一份核心命令，把排版字段留在手里，把『编辑是哪一音』交给显式命令，于是换音时输入框不必重挂载，原 id 也不必断。」

## 6. 资产

- 分支：`feat/ime-m2-ime-keyboard`（基于 `main` `5b8948c`）
- 新增：`apps/web/src/features/input/ime-keyboard.tsx`（sha256 `0b4a2e2f46f1bc3351fc1000e0b63b479903876cd086a55d8e930a364512b256`）、`apps/web/src/features/input/__tests__/ime-keyboard.test.tsx`（sha256 `ab45d4d157ed516c6a9d647497511687f225a451ecf79f8dcd6e5d7c59afecd7`）
- 改动：`apps/web/src/features/input/note-input.tsx`、`apps/web/src/lib/client/index.ts`、`apps/web/src/app/page.tsx`、`apps/web/src/lib/__tests__/client-boundary.test.ts`
  - `note-input.tsx`：`c7a97a258c5355fdf9b2c037e2d0bfc5c474a05dc33d90cae04a9fed35996b19`
  - `client/index.ts`：`041fd0b10923036c42e05491fb477597b9408131a5cbc8da5a43e14419030d9e`
  - `page.tsx`：`78d803a2d5af0f90a09497d4ffa2184330f6de24473ce24838b46a3494845349`
  - `client-boundary.test.ts`：`95e0172607442e7699bd12903fa47cf866706095c676346e4396debc591d6608`
- 规格（本地，gitignored）：`.codeartsdoer/specs/core-jianzi-input/tasks.md` 标 T-M2-06 ✅ 并追加执行记录

—— 寻月隐君
