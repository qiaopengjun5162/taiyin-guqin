# 太音 (Taiyin) · CLAUDE.md

- **GitHub**: <https://github.com/qiaopengjun5162/taiyin-guqin>
- **用户**: qiaopengjun5162 (活跃于 Rust/Solana/Web3 生态)

## 项目概览

古琴打谱工具：把看不懂的老谱变成能弹的曲子。核心壁垒是手机端减字谱拼装输入法 + 简谱转减字（确定性编排，不是 AI）。

## 技术栈

- **Rust**: 核心库 (`crates/taiyin-core`) + 后端服务 (`crates/taiyin-server`)
- **Next.js 16 + React 19 + TypeScript**: 前端 (`apps/web`)
- **Tailwind CSS 4 + shadcn/ui**: UI 组件库 + 样式
- **pnpm**: JS 包管理
- **just**: 构建任务管理（`just` 命令代替 `make`）
- **cargo-nextest**: Rust 测试运行器
- **Docker Compose**: 本地开发数据库（PostgreSQL + Redis）

## 目录结构

```
taiyin-guqin/
├── crates/
│   ├── taiyin-core/       # 核心数据结构 + 领域逻辑 + WASM 桥接
│   │   ├── src/wasm.rs    #  ← WASM 导出函数（JSON 桥接，26 个导出）
│   │   ├── src/jianzi_text.rs   # 减字文本互转（字体连字顺序的唯一落点）
│   │   ├── src/jianzi_rapid.rs  # 连打文法
│   │   ├── src/jianpu_parse.rs  # 简谱解析 + 时值表
│   │   ├── src/explain.rs       # 减字释义
│   │   ├── src/pitch.rs         # 减字 → 音高
│   │   ├── src/lianmei.rs       # 联袂成组
│   │   └── pkg/           #  ← wasm-pack 构建产物
│   └── taiyin-server/     # Axum 后端 API 服务
├── apps/
│   └── web/               # Next.js 前端（薄壳，只搬运与展示）
│       ├── src/app/                 # 路由装配：page.tsx 只挂 ScoreWorkbench
│       ├── src/features/workbench/  # 工作台（ScoreWorkbench + use-score-document / use-score-editing）
│       ├── src/features/input/      # 输入法层（ImeKeyboard 等，只依赖门面与核心，不依赖工作台）
│       ├── src/features/extension/  # 扩展层（已冻结：只修 bug，见该目录 README）
│       ├── src/lib/client/index.ts  #  ← UI 与绑定层之间唯一门面
│       ├── src/lib/taiyin-wasm.ts   #  ← WASM 加载封装（同步 / 异步两条路径）
│       └── wasm/          #  ← WASM 产物部署目录
├── scripts/               # 字体/字形提取工具脚本 + 闸门
│   ├── layers.json                # 目录归属与依赖白名单（只降不升，现为 0）
│   ├── verify-layers.mjs          # 分层闸门 R-1~R-9（--self-test 16 条）
│   ├── frozen-features.json       # 扩展冻结清单与基线
│   ├── extract-svg-paths.py       # 从 TaiYinJianZiPuKaiTi.ttf 提取 SVG path
│   ├── extract-ancient-paths.py   # 从齊伋體提取古体字形 SVG path
│   └── merge-ancient-paths.py     # 将古体 path 合并到 svg-paths.ts
├── justfile               # 构建命令
├── docker-compose.yml     # 本地基础服务
└── CLAUDE.md              # 本文件
```

## 常用命令

```bash
# Rust 检查 / 测试
just check          # cargo check
just test           # cargo nextest run
just clippy         # clippy lint

# 前端
just dev            # 启动 Next.js 开发服务器
pnpm --filter web dev

# 完整 CI 前检查
just ci
```

## API 设计规范

- POST `/api/v1/score` - 提交曲谱 JSON
- GET `/api/v1/score/{id}` - 获取曲谱
- POST `/api/v1/translate/select` - LLM 候选择优（未配置密钥时回退启发式）

## Rust 代码规范

- 使用 `thiserror` / `anyhow` 处理错误（参考 rust-template 的 `error.rs` 模式）
- release profile: LTO fat, panic abort, strip symbols
- `cargo fmt` + `cargo clippy -- -D warnings` 是硬性要求
- 每处 `unsafe` 块必须有 `// SAFETY:` 注释说明**它在什么条件下成立**（`clippy::undocumented_unsafe_blocks`，
  在 `[workspace.lints.clippy]` 开启；CI 的 `--all-targets --all-features --tests --benches` 覆盖 lib/tests/examples）。
  只写「这里安全」不算——要写清为什么成立，否则下一个人在前提不成立的地方照抄就是未定义行为。

## 前端规范

- 使用 App Router（`app/` 目录）：`page.tsx` 只做装配，主工作台在 `src/features/workbench/score-workbench.tsx`
- 分层归属与依赖方向见 `scripts/layers.json`，由 `just verify-layers` 机核（白名单硬上限 0）
- shadcn/ui 组件放 `src/components/ui/`
- Tailwind CSS 4 使用 `@theme inline` 定义主题变量

---

# 可核验策略（Policy）

每条策略应当让 Agent 能明确回答"这笔操作是否越界"。

## WASM 桥接架构

- **策略**: JSON 字符串输入/输出桥接。所有 `#[wasm_bindgen]` 函数接收和返回 `String`，内部使用 `serde_json` 做 Rust ⇄ JSON 转换。避免将 Rust 复杂枚举直接映射到 JS 类型。
- **加载与调用**: 领域逻辑在 Rust，前端是**薄壳**。`src/lib/taiyin-wasm.ts` 提供三条路径，按场景选用：
  ① **启动预加载 + 同步 getter**（`initWasmSync()` / `getWasmSync()` / `isWasmReady()`）——根布局的
  `wasm-bootstrap.tsx` 挂载即预热，之后渲染热路径直接同步调用，不引入 await；
  ② `...Sync()` 同步 getter，语义同上、供具体模块使用；③ 原有 async API（懒加载，回退用）。
  三条共用同一个 instance / loadPromise，谁先成功谁占用。
  ⚠️ 同步路径下**引擎未就绪时薄壳返回降级值**（如 `jianziToText` 回退成字形拼接「散乚一」而非
  可读名「散挑一」）。依赖领域逻辑的测试必须 `beforeAll(loadRealWasm)`（见
  `src/lib/__tests__/load-wasm.ts`），否则测的是降级分支。
- **UI 不直连绑定层**: 组件只 import `@/lib/client`（唯一门面），底下走 WASM 还是 HTTP 由门面决定。
  新增能力先加门面导出，不要在组件里直接 import `taiyin-wasm` 或 `api`。
- **构建流程**: `just build-wasm` 执行 `wasm-pack build --target web` 并将 `pkg/` 产物复制到 `apps/web/wasm/`。
- **路径别名**: TypeScript + vitest 都配置了 `@/wasm/* → ./wasm/*` 别名，前端代码通过 `@/wasm/taiyin_core` 导入 WASM 模块。
- **条件编译**: `wasm.rs` 使用 `#[cfg(target_arch = "wasm32")]` 条件编译，不影响 native 编译（server binary、cargo test）。
- **版本锁定**: `wasm-bindgen = "=0.2.100"` 精确锁定版本。wasm-pack 需要与 Cargo.toml 中的 wasm-bindgen 版本匹配，否则 `clone_ref` 等 CLI 后处理会失败。

## 减字渲染架构

- **纯字体 GSUB 连字方案**: 忘机减字谱楷体是 OpenType GSUB 连字引擎，26 个 lookup + 227 个 GPOS lookup。输入完整字符串（如"散勾五"），字体自动完成传统半包围嵌套排版。
- **渲染入口**: `JianziBlock` (`src/components/jianzi-block.tsx`) 是唯一渲染入口，接收 `JianziState + fontSize + compact`，通过 `jianziToText()` 序列化为字符串后写入 `<span>`，CSS 开启 `font-variant-ligatures: common-ligatures` 和 `font-feature-settings: "liga" on, "clig" on`。
- **`jianziToText` 翻译层**（实现已迁 Rust：`crates/taiyin-core/src/jianzi_text.rs`；前端 `src/lib/jianzi.ts` 只是薄壳）: 键盘偏旁（勹/木/乚/乇/丁/尸/倽）需映射为字体 GSUB 可识别的全字符（勾/抹/挑/托/打/擘/摘），否则字体 cmap 找不到对应字形。序列化顺序 = 字体连字规则（分数在右手指法前、吟猱族挂字尾），每条都对应一次真渲染实测，改顺序前先读 Rust 侧注释。
- **泛音空格阻断**: 泛音在 "泛" 后加空格（"泛 名十勾三"）断开 GSUB 上下文链，防止字体把音色标记和后续指法吞入同一条连字规则。
- **连续同音省略（compact）**: 所有音色（散/泛/按）都参与 compact。连续两条 `toneType` 相同（且非 null）时隐藏音色标记。验证方法：读取 `ScoreView.map` 中的 `sameTone` 条件。
- **状态保留（方案 B）**: 核心 `ime::session::commit` 成字后只保留 `toneType` 和 `rhythmMode`，清空 `leftFinger/hui/fen/slide/rightAction/stringNumber` 与历史/拒绝态。验证方法：读取 `crates/taiyin-core/src/ime/session.rs` 的 `commit` 中重建 `snapshot.state` 的调用（前端 `ImeKeyboard` 不本地清槽）。
- **SVG 降级条件**: 单一来源是核心 `render_plan`（`crates/taiyin-core/src/ime/render.rs`），前端 `JianziBlock` 只按 `ime.renderPlan(state)` 选分支，不再保留判据副本。触发条件**只有两类**：① 两字徽位「十三」接分位（`hui == Some("十三") && state.fen.is_some()`）；②「抹 / 木」+ 走手音（`state.slide.is_some() && matches!(right_action, "抹" | "木")`）。泛音、打/摘/丁/倽、十一十二徽都已回到字体整字——别按旧版「泛音或打摘丁倽降级」改回去（那是测错映射前字符导致的误判）。此声明由 `verify-agent-docs.mjs` 的「策略锚点」检查机核：与 `render.rs` 的判据分支不符即红；改任一类条件须同步核心、锚点脚本与本段。跨平台实测由 `just verify-ime-render` 守：CI Linux 与 macOS 基线逐条比对判定，一致率须 100%、判红溢宽 0。
- **GlyphSVG 坐标系**: `svg-jianzi-block.tsx` 的 `GlyphSVG` 组件必须做 `scale(1, -1)` y 翻转，因为字体提取的 path 使用 font coordinate space（y 向上），而 SVG viewBox 原点在左上（y 向下）。

## 目录分层与扩展冻结

- **归属单一来源**: `scripts/layers.json` 按 first-match 定义每个文件的层（`core.ime` / `core.domain` / `core.wasm` / `web.route` / `web.input` / `web.workbench` / `web.extension` / `web.ui` / `web.facade` / `web.domain-shim` / `web.generated` / `web.i18n` / 测试与绑定层 / `server` / `scripts`）。新文件不匹配任何层即由 R-0 判红，必须先登记归属再落盘。
- **依赖方向（R-1~R-9）**: ① UI/输入/工作台/扩展不得绕过 `@/lib/client` 直连 `taiyin-wasm` 或 `api`；② `web.ui` 与领域薄壳不得反向 import `features/**` / `app/**`；③ 输入法层不得依赖工作台或扩展；④ 工作台不得依赖扩展；⑤ 领域薄壳不得含 `useState`/`useEffect` 或网络调用；⑥ `core.ime` 不得依赖 `wasm_bindgen`、环境变量或 IO；⑦ `core.domain` 不得反向依赖 `core.ime`；⑧ 生成物须带生成头且 TS 不得出现显式 `any`；⑨ 冻结路径不得新增。
- **扩展冻结**: `apps/web/src/features/extension/` 是扩展层唯一落点，**只修 bug，不新增功能/页面/首层入口**；解冻须另立规格并只降基线（见该目录 README 与 `scripts/frozen-features.json`）。`verify-frozen-features.mjs` 守页面数 / 路由数 / 顶栏首层入口数（只降不升）与冻结路径不腐烂，`verify-layers.mjs` 的 R-9 复用同一份清单。
- **白名单只降不升**: `layers.json` 的 `allowlistLimit` 现为 **0**、`allowlist` 为空；任何新增白名单条目都会被闸门拦下，需评审与规格变更，不得为了过闸门调高上限或改小冻结基线。
- **验证方法**: `just verify-layers`（`--self-test` 16 条变异/合法样本 + 实跑三棵源码树，当前扫描 373 文件、违规 0）；`just verify-frozen`（自测 7 条 + 实跑 页面 12/12、路由 36/36、顶栏 3/3）；`just verify-contracts` 已纳入 `verify-layers`，CI web job 在 Build WASM 前独立跑同组命令。

## 撤销/重做

- **历史栈**: `useScoreHistory` 维护三段式状态（past / present / future），最大深度 50。
- **快照内容**: 每次 `commitScore` / `commitTitle` 同时记录当前 `score` 和 `title`；撤销/重做时两者一并恢复。
- **提交点**: 仅在用户完成有意义操作时写入历史——追加/替换音符、删除音符、加载曲谱、标题输入失焦。直接 `setScore`/`setTitle` 不写入历史。
- **去重**: 若新快照与当前 present 完全相同（含 JSON 序列化比较），不写入历史。
- **快捷键**: 全局监听 `Ctrl+Z` / `Cmd+Z` 撤销，`Ctrl+Shift+Z` / `Cmd+Shift+Z` / `Ctrl+Y` / `Cmd+Y` 重做；在文本输入框内不拦截。
- **验证方法**: `use-score-history.test.ts` 覆盖撤销/重做/深度限制/标题历史；`save-load-toolbar.test.tsx` 覆盖按钮禁用态与点击回调。

## 简谱转减字

- **规则映射**: 基于音高表将简谱数字映射到候选 `GuqinNote`，支持散音、泛音、按音候选。
- **输入模式**: 支持单音输入与序列输入。`JianpuTranslator` 提供「单音/序列」切换；序列模式可解析如 `5 6 1 2 | 3 5 6 -` 的字符串，批量生成候选。
- **多调式**: `Tuning` 枚举支持正调（`zheng`）/蕤宾调（`ruibin`，紧五弦）/慢角调（`manjiao`，慢三弦），散音以 1=F 简谱数字表示。`pitch_table(tuning)` 由散音经级数偏移 `[0,2,3,4,7,9,10,11,12]` 推导泛音行；`test_derived_table_matches_zheng_diao_const` 保证正调推导与 `ZHENG_DIAO_PITCHES` 常量表逐格一致。NoteColumn 不记录调式。
- **按音生成**: 基于弦长比例计算徽位/分位音高，枚举 1–11 徽及 3/5/6/8 分位，按徽位、弦序、指法评分；左手手指按徽位区间自动分配（1–4 大，5–7 食，8–10 名，11+ 跪）。
- **候选排序**: 散音（score=150）优先于泛音（最高 130），泛音优先于按音（基础 100）；泛音按徽位越低分越高（`130 - hui * 2`），按音按低徽位、常用弦加分，跪指减分。序列模式下，还会根据前一个已选候选的弦序与徽位位置对当前候选做上下文加分，优先同弦/相邻弦、近距离位置，使演奏更连贯。
- **WASM 接口**: `translate_jianpu_to_jianzi` 接收 `{"number", "octave", "tuning"?}` JSON 字符串（tuning 默认 `zheng`），返回 `{"candidates": [...]}`；`translate_jianpu_sequence_to_jianzi` 接收 `{"notes": [...], "tuning"?}`，返回 `{"candidates_per_note": [...]}`，符合现有 JSON 桥接策略。
- **前端入口**: `JianpuTranslator` 组件位于键盘卡片内（仅在非编辑模式显示）。序列模式下每音展示候选列表，默认选中 top1，用户可逐音切换后批量确认。切换调式会作废旧候选（`candTuning`/`notesTuning` 派生态比对），隐藏确认按钮并提示重新翻译。
- **时值解析**: 序列输入支持延音线 `-`（+1 拍，可跨小节）、减时线 `_`/`__`（八分/十六分）、附点 `.`（×1.5）；三拍映射为附点二分。解析器以三十二分音符为单位做整数拍数运算，无法精确映射的延音线被忽略。批量确认时回填 `NoteColumn.duration` / `jianpuDot`。`0` 解析为休止符（`ParsedJianpuRest`），确认时插入 `jianpuNumber: "0"` + 空减字的 `NoteColumn`，休止拍参与小节线计数。
- **类型映射**: WASM 序列化契约不对称——`note_type` 为中文枚举值（散/泛/按，直接可用），`left_finger`/`right_action` 为 Rust 枚举名（`Da`/`Tiao` 等，需映射为显示字符 大/乚）。前端测试 mock 必须与此契约一致。验证方法：`just verify-wasm`（`scripts/verify-wasm.mjs`，直接加载真实 WASM 产物校验序列化值与调式效果，不经 mock）。
- **LLM 择优**: `POST /api/v1/translate/select`（`crates/taiyin-server/src/llm.rs`）将调式+简谱+候选减字文本交 Anthropic Messages API 选择；`ANTHROPIC_API_KEY` 未配置或调用失败时回退启发式 top1，响应 `method` 字段标识 `"llm"`/`"heuristic"`。前端序列模式「AI 优选」按钮应用选择（note_index 映射回含休止符位置）。
- **非目标**: 曲谱级调式持久化、按音徽分调式微调。
- **验证方法**: Rust 测试覆盖音高表、单音/序列候选生成与排序、按音音高计算、上下文位置优化；前端测试覆盖单音选择回填、序列输入与批量确认、按音候选渲染。测试总数：Rust 45 + 前端 135 = **180**。

## 示例曲谱

- **数据来源**: `apps/web/src/lib/example-scores.ts` 预置短片段（如《沧海一声笑》《仙翁操》《泛音练习》），用于降低新用户首次使用门槛。
- **加载入口**: `SaveLoadToolbar` 提供「示例」下拉选择；选择后 `score-workbench.tsx` 通过 `commitScore` / `commitScoreTitle` 加载到乐谱流。
- **空状态引导**: 乐谱流为空时显示提示文字，引导用户使用「简谱转减字」或加载示例。
- **验证方法**: `example-scores.test.ts` 验证每个示例非空且所有音符的 `jianzi` 满足 `isComplete`；`save-load-toolbar.test.tsx` 验证示例下拉渲染与回调。

## 节奏可视化

- **拍号状态**: `score-workbench.tsx` 维护全局 `beatsPerBar`（默认 4），通过 select 切换 3/4、4/4、6/8，传给 `ScoreView`。
- **时值转拍数**: `apps/web/src/lib/types.ts` 中 `durationToBeats()` 将 `Duration` 映射为以四分音符为 1 拍的拍数（全=4、二分=2、四分=1、八分=0.5、十六分=0.25），可选 `dotted` 参数应用附点 ×1.5。
- **小节线渲染**: `ScoreView` 累加每个音符的拍数，跨小节边界时插入 `BarLine` 竖直分隔符；最后一小节末尾不画线。
- **非目标**: 散板/宕板特殊视觉、持久化拍号到后端。（注：旋律播放与节拍器均已实现并接入 UI。）
- **验证方法**: `types.test.ts` 测试 `durationToBeats`；`score-view.test.tsx` 测试不同拍号与混合时值下的小节线位置。测试总数：Rust 45 + 前端 135 = **180**。

## 乐谱导出

- **PNG 导出**: `useExportImage` + `SaveLoadToolbar.onExportPng`（按钮「导出」），截图 `#score-area` 区域。
- **文本导出**: `apps/web/src/lib/score-export.ts` 的 `formatScoreAsText()` 生成两行对照谱（上简谱、下减字），小节分隔逻辑与 `ScoreView` 一致；`downloadTextFile()` 经 Blob 触发下载。入口为 `SaveLoadToolbar.onExportText`（按钮「导出文本」），`score-workbench.tsx` 按当前 `beatsPerBar` 导出 `.txt`。
- **验证方法**: `score-export.test.ts` 覆盖标题/小节线/八度标记/下载触发；`save-load-toolbar.test.tsx` 覆盖两个导出按钮。测试总数：Rust 45 + 前端 135 = **180**。
- **题跋**（别名 / 琴操解题 / 后记）: 存在 `scores.meta`（JSONB，迁移 `011_add_score_meta.sql`），服务端只校验形状与长度（`routes.rs::validate_meta`：三个已知键、字符串、60 / 2000 字，不认识的键 400）。排版在 `crates/taiyin-core/src/score_text.rs`：谱头 `# 标题` → `别名：` → `定弦：` → `解题：`，谱尾在「共 N 音」之后写 `后记：`。**三段全空时输出必须与旧格式逐字节相同**（golden 用例守着；改这个文件要重建 WASM）。另两处必同步：脏标记指纹 `scoreFingerprint(..., meta)` 与草稿 `ScoreDraft.meta`，漏一处就会「只写了题跋却被判成没改」而静默丢字。

- **分段**（分段次与小标题）: 标记长在**音符上**（`NoteColumn.section?: { title }`），不另存「第几个音起一段」的下标表——下标会随插入 / 删除整体漂移，而且是静默漂移（谱还打得出来，段分到了别处）。段号（一 / 二 / 三）**不存**，导出时由 `score_text.rs::chinese_ordinal` 顺次算；界面不抄那份汉字序号表，只显示段名。排版是「攒一段、落一段」：段首先把上一段四行 flush 掉再写段头，段内从零计拍（小节线不跨段）；不分段时仍只有一个块，输出逐字节不变。指纹侧只有 `NOTE_FIELDS.section` 需手动加（`satisfies Record<keyof NoteColumn…>` 会在编译期拦漏）。**改 `score_text.rs` 要重建 WASM**。

- **打印稿 / PDF**（纸上的六段式）: `exportPdf` 只调 `window.print()`——嵌入 MB 级中文字库不现实，浏览器打印会自动子集化嵌入字形，减字矢量无损。纸上头尾由 `components/score-print-frame.tsx` 给：`ScorePrintHead`（标题 / 别名 / 定弦 / 解题，`hidden print:flex`）、`ScorePrintPostscript`（后记，`hidden print:block`），**只活在 print 媒体**——`#score-area` 同时是 PNG / SVG 的截图根，排进去会把「谱面」变成「一张带说明的图」。纸上段号由核心算：WASM 导出 `score_section_headings`（`score_text.rs::headings_json`，入 `{"titles":[null,"入慢"]}` 出 `{"headings":["一","二、入慢"]}`），`score-export.ts::sectionHeadingsByNote` 给出 `Map<音序, "一、入慢">`，`ScoreView` 只在打印态印它，屏幕仍只写段名——编号表只有一份。`ExportFooter` 的曲名与定弦在纸上 `print:hidden`（谱头已经写了），截图不走 print 媒体，照旧入画。

- **`@media print` 的六条硬约束**（改这一段先读）: ① `.no-print` 必须有定义（`display:none !important`）——组件里用了二十多处，此前只有 `visibility:hidden` 兜底，元素看不见却仍占版面高度，一首八音的小谱印出三页、后两页全白（`pdfinfo` 报 Pages: 3）；② 只留谱纸靠 `body *:not(#score-area):not(#score-area *):not(:has(#score-area)) { display:none }`，`#score-area` 改 `position: static`——绝对定位的大块内容分页时会被裁掉或重叠；③ `html { color-scheme: light }` 不能省：`layout.tsx` 声明了 `colorScheme: "dark"`，打印时浏览器用它在**整页铺一层 #121212**再画 body 背景（从 PDF 内容流第一条填充 `.0706 .0706 .0706 rg` 读出来的）；④ `body::after`（金 / 朱砂渐变 + blur）打印时 `content:none`，否则每页浮着几团脏影；⑤ 音符序号（`print:hidden`）、焦点环与选中底色（打印态 `box-shadow:none` / 透明底）不上纸；⑥ `exportPdf` 打印期间把 `document.title` 换成 `<曲名> · 太音`、`finally` 还原——PDF 的文件名与属性标题取自 `document.title`。

- **纸面怎么验**（jsdom 测不了分页）：Playwright `emulateMedia({ media: "print" })` 看计算值，`page.pdf({ format: "A4" })` 出真 PDF 后 `pdfinfo` 看页数、`pdftoppm` 出图看像素（底色、`#121212` 页边、序号、焦点环、谱头顺序）。配套 jsdom 层：`score-print-frame.test.tsx`（头尾内容 + 「全空不留空标签」）、`score-view.test.tsx`（有段号时印 span、没编号时不自作主张）、`page-interactions.test.tsx`（打印稿头尾齐、空谱不印谱头、PDF 换名）、`score-export.test.ts`（纸上段号与文本导出同一张表）。

## 旋律播放

- **纯逻辑层**: `apps/web/src/lib/player.ts` —— `jianpuToFrequency`（简谱 1 = C4 (MIDI 60)，与 Rust `midi_note` 一致的相对音高约定）、`buildSchedule`（时值+附点 → 秒级调度）。休止符（`"0"`）与无简谱标注的音 `freq: null` 静默但占位时值。
- **合成**: `useScorePlayer` 用 Karplus-Strong 拨弦模型（噪声脉冲 + 阻尼低通反馈延迟），整首一次性调度到 AudioContext，`stop` 断开全部 source，组件卸载时 `close()`。
- **入口**: `score-workbench.tsx` 拍号旁「播放/停止」按钮，空谱禁用。`playingIndex` 逐音高亮传入 `ScoreView`，播放列绿色高亮优先于编辑高亮；高亮定时器与音频共用起点 t0 的墙上时钟偏移，`stop` 时全部清除。
- **非目标**: 节拍器、逐音高亮、真实采样、无简谱音的减字反推。
- **验证方法**: `player.test.ts` 纯逻辑测试；`use-score-player.test.ts` 用 FakeAudioContext 验证发声数与停止行为。测试总数：Rust 45 + 前端 135 = **180**。

## 乐谱流数据流

数据流拓扑：

```
ScoreView（展示）              ImeKeyboard（编辑）
    │  onEdit(index)                ↑ defaultNote (回填)
    │  onRemove(id)                 │ onAppend (追加/替换)
    └────→  workbench ─────────────┘
            ↑  features/workbench/use-score-editing.ts
        editingIndex: number | null
```

### 编辑模式规则

1. **进入编辑**: 点击音符列 → `editingIndex = index` → 工作台把新 `defaultNote` 传给 `ImeKeyboard`（不再用 `key` 强制 remount）；容器在渲染期比对 `defaultNote.id` 同步排版字段与输入框文本，并用显式 `EditFrom` 命令回填核心会话，退出编辑补 `Reset` 清残留 origin。验证方法：`score-workbench.tsx` 传 `defaultNote`（无 `key={editingIndex}`）+ `ImeKeyboard` 的 `seenEditingId` 同步与 `EditFrom` effect。
2. **确认编辑**: `editingIndex !== null` 时 `handleAppend` 替换 `score[editingIndex]` 而非追加。同时保留原始 NoteColumn 的 `id`（容器 `handleCommit` 用 `defaultNote?.id ?? crypto.randomUUID()`，不取可能残留的 `draft.originNoteId`），避免 `key={note.id}` 变化导致 React 卸载/重挂。验证方法：`use-score-editing.ts` 中的 `if (editingIndex !== null)` 分支 + `ImeKeyboard.handleCommit` 中的 `note?.id`。
3. **取消编辑**: 编辑模式下必须提供"取消编辑"按钮，退出编辑且不清除音符。验证方法：`score-workbench.tsx` 中有 `onClick={() => setEditingIndex(null)}`。
4. **删除冲突**: 删除正在编辑的音符时必须清除 `editingIndex`。验证方法：`handleRemove` 中 `removedIdx === editingIndex` 条件。
5. **重置按钮**: `ImeKeyboard.handleReset` 在编辑模式（有 `defaultNote`）时发 `EditFrom` 恢复原始减字与排版字段，追加模式时清空为默认值；输入框文本同步由 `syncText` 桥接。验证方法：读取 `ImeKeyboard.handleReset` 中的 `defaultNote ? ... : ...` 分支 + `syncInput(...)`。
6. **高亮反馈**: `editingIndex` 必须传入 `ScoreView`，编辑中的音符列显示 `ring-1 ring-amber-500/40 bg-amber-50`。验证方法：`ScoreView` 的 `props` 和 `NoteColumnView` 的 `isEditing` 条件渲染。

### 键盘状态管理

- 减字会话状态只在 Rust 核心快照（`useImeSession` 持有），容器不本地解析/判完整/清槽；组件只持有与谱字无关的排版字段（简谱/八度/附点/时值）与输入框文本桥接。
- 初始 props 用 `useState(() => ...)` 捕获一次；编辑对象切换靠渲染期 `seenEditingId` 比对 + `EditFrom` 命令，不依赖父组件 `key` remount。
- `defaultNote` 为 `undefined` 时键盘表现正常（追加模式），不依赖 `useEffect` 做数据同步。

## 后端数据持久化（v0.2.0）

- **数据库**: PostgreSQL 17，默认连接 `postgres://taiyin:taiyin_dev@localhost:5432/taiyin`
- **ORM**: `sqlx` 0.8（异步、JSONB 支持）
- **迁移**: `sqlx::migrate::Migrator` 在服务器启动时自动运行 `crates/taiyin-server/migrations/`

### 数据模型

```sql
CREATE TABLE scores (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL DEFAULT '未命名曲谱',
    notes JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

`notes` 列以 JSONB 存储前端 `NoteColumn[]` 格式。

### 存储去向与「已发布」的判据（2026-12-04）

- **本机 id 一律带 `local-` 前缀**（`local-score-store::newId`）。它是「这份谱只在这台机器上」的**唯一标记**：
  带前缀的 id 不能发给后端（必 404），界面也不能说「已发布」。判断端只认前缀，**不认 `storageMode`**——
  配了后端但连不上时 `storageMode` 仍是 `"server"`，而谱已经降级存进本机了。
- **保存三条路**（`score-workbench.tsx::handleSave`）：已发布 id → `updateScore`（403 另存新谱）；本机 id → 先试
  `createScore`（网络恢复即入社区，成功后 `localDeleteScore` 撤下本机副本）；连不上 → 有本机副本就
  `localUpdateScore` 原地更新，没有才新建（否则后端一直不通时每保存一次就多一行同名稿）。
- **UI 口径**：`canShare` = 服务器模式 + 有 id + 非本机；工具栏 `localOnly` 把按钮与说明改成
  「保存 / 存本机」。验证：`page-interactions.test.tsx` 三条用例 + `local-score-store.test.ts`
  （前缀）+ `save-load-toolbar.test.tsx`（`localOnly`）；真浏览器复核用**本机没起后端**的开发环境
  点一次保存即可（正好命中降级路径）。

### API 端点

| 方法 | 路由 | 说明 |
| ------ | ------ | ------ |
| POST | `/api/v1/scores` | 创建曲谱（body: `{title?, notes}`） |
| GET | `/api/v1/scores` | 列表（不含 notes） |
| GET | `/api/v1/scores/{id}` | 获取单个（含完整 notes） |
| PUT | `/api/v1/scores/{id}` | 更新（body: `{title?, notes?}`） |
| DELETE | `/api/v1/scores/{id}` | 删除 |

### 服务端安全配置（v0.3）

- **CORS**：由 `ALLOWED_ORIGINS`（逗号分隔）控制允许来源。留空 = 开发态放开（仅本地）。
  生产部署**必须**设置，否则任何站点都能嵌入你的 API。
- **限流**：`tower_governor` 按客户端 IP 计。全局 `GLOBAL_RATE_PER_SECOND` / `GLOBAL_RATE_BURST`
  （默认 2/s、burst 60）；`/translate/select` 额外使用更严格的
  `TRANSLATE_RATE_PER_SECOND` / `TRANSLATE_RATE_BURST`（默认 1/s、burst 5），因该端点直接消耗
  服务端 Anthropic 额度。反向代理部署时读取 `X-Forwarded-For` / `X-Real-IP` 头做 per-IP 限流，
  回退到 TCP peer IP。
- **API-key 闸门（纵深防御）**：设置 `TRANSLATE_API_KEY` 后，`/translate/select` 要求携带
  `Authorization: Bearer <key>` 或 `x-api-key: <key>`。注意：该 key 会出现在前端 JS 包
  （`NEXT_PUBLIC_TRANSLATE_API_KEY`），故仅阻止跨站/自动化滥用，**不是真正的用户鉴权**。
  真正的用户级鉴权需要账号体系，列为后续迭代。
- **设计取舍**：`/scores` 写操作当前 intentionally 开放（社区 UGC，无成本敞口）；
  `/translate/select` 是唯一的成本敞口，因此重点防护它。

### taiyin-server 模块结构

```
src/
├── main.rs           # 入口：初始化 DB pool + 启动 Axum
├── lib.rs            # crate 根：导出 AppState + app()
├── db.rs             # AppState + init_pool（自动迁移）
├── error.rs          # AppError（thiserror）→ IntoResponse
├── models.rs         # Score / CreateScoreRequest / UpdateScoreRequest
├── llm.rs            # LLM 候选择优 + 识别提示词/解析（Anthropic/OpenAI 兼容）
├── template_match.rs # 单字模板匹配（归一化 + 最近邻 + 策略），索引内嵌 data/template_index.json
├── sheet_segment.rs  # 整页切分（间隙容忍投影）+ 逐格模板匹配
└── routes.rs         # API 路由 + handler 函数
```

### 测试策略

- 数据逻辑用纯函数测试，无需 React 渲染环境。
- 组件用 `@testing-library/react` 测试渲染和交互。
- 后端集成测试需要运行中的 PostgreSQL。
- 测试文件位置：`src/components/__tests__/`、`src/lib/__tests__/`、`crates/taiyin-server/tests/`。
- `JianziState` 测试构造统一用 `make(overrides: Partial<JianziState>)` 辅助函数。
- 测试总数**不要看本文的散落数字**：正文里那些「Rust 45 + 前端 135 = 180」是 2026-07 快照，
  已严重滞后。以 `node scripts/measure-codebase.mjs` 的现场输出为准。
  两个口径都对，别把它俩当成矛盾：静态调用点 1391（数 `it(` / `test(`）vs
  实际执行 1393（`it.each` 展开后多 2 条）。Rust 侧同理：属性 403 条。
- **新测试必须变异验证**（改坏实现看它红一次再改回），见 VERIFICATION.md §4。

## 电子谱面识别（模板匹配 + 整页切分）

视觉大模型在 42 条字体真字上 exact 0%（模板坍缩），电子谱面识别走**确定性模板路径**：

- **单字**：`template_match.rs` 归一化（3×3 中值→阈值 128→外接框→补方→半像素双线性 64×64）+ 最近邻；
  `RECOGNIZE_MODE=auto`（默认）模板置信度（top-2 margin 比）≥ `RECOGNIZE_TEMPLATE_MIN_MARGIN` 直接采用，否则落 LLM。
- **整页**：`sheet_segment.rs` 间隙容忍投影切分（白缝 <0.10×S 不切；S=页面墨迹尺度）→ 逐格归一化+匹配。
  `recognize-sheet` 同样 `auto` 策略，全页平均置信度达标出 `method:"template"`；LLM 未配置时模板兜底（含空结果），不再 503。
- **等价写法**：字体里 11 处同形异名（一徽一分≡十一徽、md_N≡sm_N 光板数字）在索引里合并为单条目、truths 并集；
  命中任一写法即对。**新增字形若出现同形异名，进 `template_match.py` 的 `KNOWN_SAME_OUTLINE`**。
- **两端等价纪律**：`sheet_segment.rs` 与 `tools/eval-jianzi/sheet_eval.py` 的 `segment()` 逐行等价
  （含 half-up 取整 `int(x+0.5)`，不能用 Python round() 银行家舍入）；改任一端必须跑
  `sheet_eval.py http-check`（同批图打真实 HTTP 逐格比对）确认一致。
- **准确率边界**：字高 ≥72px 逐格 100%；间隙 ≥0.2×字高切分全对（真实渲染 0.5×字高）。详见
  `VERIFICATION.md` §3.2 与 `tools/eval-jianzi/README.md`。

## 一期 · 渐进式混合渲染引擎（feat/svg-engine）

### 架构

```
输入数据（如"散勾五"）
        │
        ▼
第一层 FontJianziBlock ─── GSUB 字体连字（80% 常用字）
        │
        └── 触发降级条件 ──→ 第二层 SvgJianziBlock
                              (泛音 | 打/摘等生僻组合)
```

### SVG 积木库命名规范

| 层级 | 命名模式 | 示例 |
| ------ | ---------- | ------ |
| 帽子层 | `top_*.svg` | `top_san.svg` (艹), `top_fan.svg` (⺍) |
| 左手指法 | `lh_*.svg` | `lh_da.svg` (大), `lh_ming.svg` (夕/名), `lh_zhong.svg` (中), `lh_shi.svg` (亻/食), `lh_gui.svg` (跪) |
| 徽位 | `hui_*.svg` | `hui_1.svg` ~ `hui_13.svg` |
| 分位 | `fen_*.svg` | `fen_1.svg` ~ `fen_9.svg` |
| 右手外壳 | `rh_*.svg` | `rh_gou.svg` (勹), `rh_mo.svg` (木), `rh_tiao.svg` (乚), `rh_tuo.svg` (乇), `rh_da.svg` (丁), `rh_zhai.svg` (倽), `rh_ti.svg` (剔) |
| 弦序内核 | `str_*.svg` | `str_1.svg` ~ `str_7.svg` |

### 素材提取

`svg-paths.ts` 中的 SVG path 来自两个来源：

1. **TaiYinJianZiPuKaiTi**（当前字体）→ 右手指法外壳（半包围结构）+ 复合连字
   - 脚本：`scripts/extract-svg-paths.py`
   - 内部 glyph 命名映射：`rh_da → lg_da`、`rh_gou → lg_gou` 等

2. **齊伋體**（明代木刻版风格, SIL OFL 1.1）→ 标准 CJK 字符（左手指法/弦序/徽位/分位/散字头）
   - 脚本：`scripts/extract-ancient-paths.py` → 输出 `svg-paths.qiji.ts`
   - `scripts/merge-ancient-paths.py` → 合并到 `svg-paths.ts`
   - 替换条目见 `REPLACE_KEYS`（22 个标准字符）

输出为 `apps/web/src/lib/svg-paths.ts`（`<path d="..." />` 字符串字典）。
右手外壳需是中空的半包围结构，弦序内核通过 CSS `absolute` 嵌入。

### 架构注意事项

- **指法语义时代分流**（管平湖 1957）：相同符号在不同时代谱式中语义可能相反。例如 "女" 在《广陵散》（早期谱）中作"按"（左手），在《自远堂》（晚期谱）中作"如"（右手双弹）。`JianziState` 未来需预留 `era: 'Early' | 'Late'` 模态字段，用于指法解析分流。
- **古体字形已整合**：22 个标准 CJK 字符的 SVG path 已替换为來自齊伋體（明代木刻版风格）的古体字形。右手指法外壳（半包围结构）保持当前字体路径不变，因其结构不适合用标准 CJK 字符替换。

## 减字谱字体（WangJiJianZiPuKaiTi）

- 第三方开源字体**「忘机减字谱楷体」v1.1**，SIL OFL 1.1，**原样分发**：
  `apps/web/public/fonts/WangJiJianZiPuKaiTi.ttf`，md5 `dbb08e86b57bd9121e14ad068677bcc8`，
  与官网原件（<https://www.wjjzp.com/jzpWeb/download/>）逐字节相同
- 许可全文在同目录 `OFL.txt`；来源、用法与踩坑记录在 `fonts/README.md`；页脚有署名
- GSUB: 26 lookups（ContextSubst/ChainContextSubst/LigatureSubst/SingleSubst），GPOS: 227 lookups
- 字体本质是 GSUB 连字引擎，不支持拆开独立渲染
- ⚠️ `placeholder` 字形：134 条轮廓、bbox 3.8em 宽、**映射 75,679 个码位**
  （ASCII 与常见标点全在内）。任何未被收录的字符都会渲染成这块巨幅图形，
  不是空白也不是豆腐块。**所以只能用它排已确认能组字的指法串，不能当通用 font-family。**
- 历史：曾有一份改名副本 `TaiYinJianZiPuKaiTi.ttf`——名称表版权字段被换成
  `Modified for Taiyin Guqin Project`、厂商 URL 被删、`placeholder` 被清空。
  已废弃并换回原件：那份改动违反 OFL 的署名要求，而逐字形比对显示它与原件的
  真字形、advance 完全一致（只差 `placeholder` 一个），收益为零。

## 代理设置

外部访问（如安装 pnpm 依赖时）使用代理：

```bash
export http_proxy=http://127.0.0.1:7890
export https_proxy=http://127.0.0.1:7890
```

## 工程规范

面向团队与 AI 协作者的统一约定，确保代码质量可被持续把控。

### 动手前先读 [`docs/error-ledger.md`](./docs/error-ledger.md)

**这是硬要求，不是建议。** 台账记的是「会复发的坑」：同一个错误形状第二次出现时，
里面已经有对症的防复发手段（脚本 / 测试 / 规则）。

为什么单独提出来：项目已有 `VERIFICATION.md` 的反模式清单（7 条，全是过程性的：
假确认、假闸门、没红过的测试），也已有 13 个自动闸门，但 2026-11-28 仍然踩了
两个它们都覆盖不到的坑——「规格漏了一整片取值空间」和「从没人量过的东西」。
那两类坑记在台账里，不在这里。

| 时机 | 动作 |
| --- | --- |
| 改 `crates/`、`scripts/verify-*`、布局，或新增枚举/映射前 | 扫一遍台账的「同类坑」 |
| 修完一个 bug 准备收工前 | 问「这个形状会复发吗」，会就加一条 |
| 想加规则时 | 先找能自动化的；写不进闸门才写规则 |

`just verify-agent-docs` 会检查台账链接是否失效（它同时守 `AGENTS.md` 转发）。

### 写古琴文化内容前先读 [`docs/culture-sourcing.md`](./docs/culture-sourcing.md)

古琴的文化说法有两种用途，混起来就出错：**校准定位**（能用，进 pitch / ADR）与
**解释机制**（只能用物理与考古，不能用象征）。一份准则把素材分成三层，并写了
唯一一条硬判定：这个说法能解释「为什么这个音是这个音」吗？不能，它就只是背景。

具体例子在文档里：13 徽是弦长等分点（1/8、1/6 … 7/8），**不是把弦 13 等分**；
「13 徽 = 12 个月 + 闰月」是象征解读，照它平均排布会让一徽从 0.125 变成约 0.077，
音错了而图表毫无异样。`qin-board.ts` / `qin-fingering.ts` 的常数注释都指向这份文档。

### pre-commit 机制（唯一）

- 统一使用 **git native hook + `just`**，不使用 python 的 pre-commit 框架（原 `.pre-commit-config.yaml` 因 `core.hooksPath=.githooks` 永不生效，已删除）。
- 启用：`just setup-hooks`。
- 提交时自动执行 `just precommit`：fmt + clippy(`-D warnings`) + 单元(`--lib`) + 前端测试 + `tsc --noEmit` + `eslint`。
  （`check-types-fresh` 只查 `src/lib/generated/` 是否与 Rust 契约同步，不查源码类型——两回事，见 `error-ledger.md` L-045。）
- 需要 `DATABASE_URL` 的后端集成测试交给 CI（build.yml 的 postgres 服务）；本地用 `just ci` 跑全量（需先 `just docker-up`）。

### Definition of Done

- CI 全绿（build.yml `rust` + `web`）。**不是「部署成功」**——`Deploy to GitHub Pages` 与 `build` 并行，
  Pages 能用旧产物成功，曾经连着四轮把 `build` 的红盖住（2026-11-07~08）。
  推完必须按 headSha 逐个核被触发的 workflow，或跑 `node scripts/verify-publish.mjs`（见下）。
- 对外发布 / 群发文章前跑一次发布前自检：
  `VERCEL_PROXY=http://127.0.0.1:7890 node scripts/verify-publish.mjs --browser`。
  它一次核完：本地已推远程、工作区干净、当前提交 CI 全绿、Pages/Vercel 两个试玩链接
  是新门面且文案同源、`--browser` 还会真点一次「先听一首」确认出声。
  `--offline` 只跑本地项，`--self-test` 是闸门自身的变异验证。退出码 1 = 有 FAIL。
- 至少 1 approval；`crates/taiyin-core/` 与后端安全文件（`auth.rs`/`config.rs`/`main.rs`/`routes.rs`）需 `.github/CODEOWNERS` 指定 reviewer 批准。
- 提交信息符合 Conventional Commits；用户可见变更同步文档。

### Code Review 重点

- 测试覆盖（边界 + 错误路径）、公开契约兼容性、安全（密钥不进前端 / 日志）、性能回归。
- 涉及领域不变量（如 `Hui`/`StringNumber` newtype）、CORS / 限流、数据库迁移时，必须在 PR 描述中说明。

### 安全变更约束

- 任何端点改动不得把服务端密钥（`ANTHROPIC_API_KEY` 等）暴露给前端；前端只可持有 `TRANSLATE_API_KEY` 这类非机密的闸门 key（详见「服务端安全配置」）。
- CORS 仅放行 `ALLOWED_ORIGINS` 已知来源，禁止 `CorsLayer::permissive()`。
- 昂贵 LLM 端点必须叠加 per-IP 限流（`SmartIpKeyExtractor`）。
- 协作分工与快速确认协议见 [VERIFICATION.md](./VERIFICATION.md)（人 / Claude 职责双栏 + 验证机制清单 + 反模式）。

### 覆盖率（数字必须自己跑出来）

- Rust：`DATABASE_URL=... cargo llvm-cov nextest --workspace --summary-only`（含集成测试）；
  CI 用 `--lib --fail-under-lines 75` 作闸门（`--lib` 不含 `tests/`，故 `routes.rs` 在该口径下为 0%，别误判）。
- ⚠️ **本机跑 Rust 覆盖率会低于 CI，这是平台差异，不是质量下降**（2026-11-19 实测追查）：
  - CI（Linux x86_64）：行 84.16%，可执行行 9,955；
  - 本机（macOS aarch64）：行 51~56%，可执行行 14,974。
  - **实际执行的代码完全相同**：本机在 CI 的可执行行集合上，命中数与 CI 逐行一致（9,233/9,626 行），
    多出来的 1,667 行**全部命中 0 次**——macOS 的 llvm 把更多行（含 `#[cfg(test)]` 区段）
    归为可执行行。另一类差异是 region→line 归因：`jianpu.rs:257` 在 CI 记 142987 次、
    本机记 0，而它的上一行与下一行两边都是 142987。
  - 结论：**本机 `--fail-under-lines 75` 会假红，别据此判代码退步**；要判覆盖率以 CI 为准。
    本机只适合看「哪些行没被测到」这种相对信息。
- ⚠️ **`--lib` 口径下某个文件 0% 不等于有缺口**（2026-11-19 实测踩到并修正）：
  `--lib` 本来就不跑 `tests/` 下的集成测试。`favorites.rs` 在 `--lib` 下是 0/102，
  但 `--workspace`（含集成测试）下是 **97.06%（99/102）**，由 `tests/favorites.rs` 的
  8 条集成测试完整覆盖。判「是不是真缺口」必须看全量口径，别看到 0% 就补重复测试。
  `just coverage-local` 已内置这层归因（对零命中文件自动跑全量复核）。
- 前端：`env -u NODE_OPTIONS NODE_ENV=test pnpm --filter web exec vitest run --coverage`
  （阈值在 `apps/web/vitest.config.ts:29-34`：**行 94 / 语句 91 / 分支 84 / 函数 92**，
  注释写明「防退步，不是刷高分」）。
  口径只含 `src/{lib,components,app}`，测试自身与生成代码排除。
  **2026-11-19 实测**：行 94.49 / 语句 91.86 / 分支 84.67 / 函数 92.76，全部过线。
- ⚠️ **`NODE_ENV=production` 会让整个测试套件假红**（实测 334 条失败 / 53 文件）。
  症状很误导人：报 `React.act is not a function`（React 被解析成 production 版，
  `react-dom/test-utils` 里没有 act）、`No such built-in module: node:`。
  **不是代码问题**，是你 shell 里残留了 `NODE_ENV`（多来自之前起过 dev server 或
  `pnpm build` 的会话）。跑测试显式 `NODE_ENV=test`。CI 环境干净所以不会遇到。
- **别名顺序坑**：vitest 的 `resolve.alias` 里 `@/wasm` 必须排在 `@` **前面**。
  反了会让 `@/wasm/taiyin_core` 解析成不存在的 `src/wasm/…`，该文件进不了测试，
  覆盖率工具解析失败后会**静默把它踢出分母**（日志只留一行 `Failed to parse …`）→ 分数虚高。
  看覆盖率顺手 grep 一下 `Failed to parse`。
- Lint 闸门：`pnpm --filter web lint` = `eslint --max-warnings 0`，warning 即红。
- **本机 BUG 规避**：本机直接 `pnpm --filter web test` 可能因并发起 vitest worker 超时报
  `Failed to start worker`。用 `pnpm --filter web test:serial`（`--no-file-parallelism --maxWorkers=1`）
  可稳定跑完 92 个文件 / 1393 条。CI 并行没问题，不要为了本机把 CI 改成串行。
- 覆盖率报告生成吃内存：本机需 `NODE_OPTIONS=--max-old-space-size=4096`，否则进程被 SIGTERM（退出码 137）。

### 写作素材记录（强制）

- 每完成一段**有卡点或产生数字**的工作（跑通链路、修掉一个非显然的 bug、量出一组指标），
  必须在本轮结束前追加一条素材到 `docs/articles/material/YYYY-MM-DD-主题.md`，
  模板见 `docs/articles/_template-material.md`，规矩见 `docs/articles/README.md`。
- 硬要求：**原样粘贴真实命令与输出**、保留耗时/体积/百分比、密钥打码（`sk-c07…fb98`）、
  留 commit hash。不许事后凭记忆写「大概」。
- 只记有信息量的东西；纯格式调整、改错别字不用记。
- 时间线数字一律由 `bash scripts/gen-article-timeline.sh` 现算，不要手抄提交数/行数。
