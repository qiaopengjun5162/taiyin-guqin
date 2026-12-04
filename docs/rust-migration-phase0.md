# 阶段 0 · 前端逻辑归位 Rust 迁移清单

> 状态：**批 0~4 已执行完毕**（11-19）。阶段 0 的盘点与拍板结论保留原文，实际落地情况见文末
> 「10. 执行结果」。本文是内部工程清单，不是产品定位文档（定位仍以 `docs/overview.md` 为准）。
> 盘点日期：2026-11-15，更新至 11-19。盘点时约定的约束（不改产品行为、不动线上、不改覆盖率阈值）在执行期保持。
> 数据口径：`node scripts/measure-codebase.mjs` + 本次对 `apps/web/src` 的 import 去重扫描；用例数按 `it(` / `test(` 行首统计。

---

## 0. 一句话

项目不是「TypeScript 写的、要换 Rust」，而是**脑子已经是 Rust、脸还是 JS**。真正值得搬的是前端约 5,000 行纯计算，以及由此产生的四组重复口径；连界面一起换 Rust 的代价远大于收益，本轮不做。

---

## 1. 盘点基线

> **本节是 2026-11-15 的快照，刻意不改**——它是「动手前长什么样」的证据，
> 改了就看不出迁移规模了。**现状以第 10 节为准**。已知会过时的两项：
> WASM 导出 9 → **26**（六个模块迁入后），`taiyin-core` 测试属性 109 → **247**。

| 指标 | 数值 | 来源 |
| --- | --- | --- |
| 仓库总行数 | 59,127 | `scripts/measure-codebase.mjs` |
| Rust 行数（含测试） | 16,531 | `crates/` 全部 `.rs` |
| 前端行数 | 42,596 | `apps/web/src` 全部 `.ts/.tsx` |
| 前端非测试 / 测试 | 约 21,500 / 约 20,600 | lib 9,995 + 组件 8,909 + 页面 2,622 / 三类测试合计 |
| `taiyin-core` 源码 / 测试属性 | 6,107 行 / 109 个 | `jianpu.rs` 46、`jianzi_code.rs` 26、`lib.rs` 16、`jianzi_dictionary.rs` 13、`jianzi_stats.rs` 8 |
| WASM 导出函数 | 9 个 | `crates/taiyin-core/src/wasm.rs` |
| 待迁纯计算 | 约 3,700 行（16 个纯文件）+ 约 1,300 行（混合文件里的纯函数） | 见 3.1 |
| 相关前端单测 | 本次盘点的 28 个文件、**576 个用例** | `apps/web/src/lib/__tests__/` |
| 覆盖率闸门 | 行 94 / 语句 91 / 分支 84 / 函数 92 | `apps/web/vitest.config.ts:30-33`，不许调 |

前端 `lib/` 顶层非测试 `.ts` 共 51 个，另有 `generated/` 下 12 个 ts-rs 产物、`__tests__/` 下 52 个测试文件。

---

## 2. 头号待拍板：同步函数怎么过 WASM 这道桥

**事实**：`apps/web/src/lib/taiyin-wasm.ts` 的 9 个导出全部是 `async`（`getWasm()` 返回 Promise，动态 `import()` + 单例状态机）。现有 WASM 调用都发生在事件处理、面板加载、导出这类**本来就能等**的地方。

**冲突**：待迁的纯函数绝大多数是**同步渲染热路径**——`jianziToText`（42 处引用）、`dragDuration`（拖拽时逐帧）、`groupIntoBars` / `equalBarWidth`（谱面排版）、`jianziToFrequency`（点听）。若照现状照搬，异步会传染进 JSX 渲染，需要给整页加 loading 态与空态，等于把刚收口的界面与 85 个测试文件再推一遍。

| 方案 | 做法 | 得到 | 代价 |
| --- | --- | --- | --- |
| **S3 构建期生成（11-16 复核后降级）** | 扩 `crates/taiyin-core/src/bin/gen_types.rs`（或另加一个 bin），把常量表 / 枚举由 Rust 生成 TS 常量文件，运行时不调 WASM。注意：该 bin 目前只用 ts-rs 导**类型**（`export_all()`），生成常量值需要新增输出逻辑 | 四组重复口径一次性收敛，零行为变化，零异步问题 | **复核后收益有限**：ts-rs 已生成的 12 个类型与前端 `types.ts` 只有 `NoteType` 真重复（其余是英文枚举变体 vs 汉字谱式，本来就分两层）；定弦 6 种带中文名与提示文案，搬进 Rust 等于把 UI 文案塞进核心 crate。且改 `src/bin/gen_types.rs` 仍属 `crates/taiyin-core/src/**`，要跑 WASM 重建 |
| **S1 只迁异步链路** | 仅搬本来就在 `await` 后面的逻辑（批量编解码、字典、导出、统计面板） | 小步、可回滚、不动启动流程 | `jianzi.ts` 这类渲染热路径仍留 TS，口径重复只能部分消除 |
| **S2 启动预加载 + 同步 getter** | 应用启动时一次性加载 WASM，之后所有纯函数同步调用；改 `taiyin-wasm.ts` 签名与根组件启动流程 | 真正「业务规则全 Rust」，覆盖面最大 | 一次性改 13 个引用文件、37 个 wasm 相关用例；首屏要等加载或给降级（实测 4~5 ms）；SSR / 静态导出兼容性**已实测通过** |

**S2 实测（2026-11-15）**：拿现有 `apps/web/wasm` 产物在 Node 里验证过——wasm-pack 生成的 glue **确实导出了 `initSync`**；`initSync({ module: await WebAssembly.compile(bytes) })` 可以同步初始化，之后 9 个导出函数全部能同步调用（传裸 `Module` 也行，但会打废弃警告）。所以 **S2 技术可行**，剩下的成本是「一次异步取字节 + 编译」放进启动流程，加上改 `taiyin-wasm.ts` 签名、13 个引用文件、37 个用例、首屏等待 / 降级、SSR 与静态导出重验（静态导出部分已于 11-16 补验通过，见下）。P-1 因此从「能不能做」变成「值不值得现在做」。

**S2 实测（2026-11-16，真实 Chromium + 静态导出产物）**：新增 `scripts/probe-wasm-sync-browser.mjs`（本地入口 `just probe-wasm-sync`）。脚本把 `apps/web/dist/` 按 basePath `/taiyin-guqin` 映射到临时 HTTP 服务，在真实 Chromium 里 `import()` glue → `fetch` wasm → `WebAssembly.compile` → `initSync({ module })`，再逐个同步调用 9 个导出。结果 **PASS**：glue 14,812 B / wasm 235,302 B / 9 个导出全部返回字符串且**非 Promise**（输入换成合法业务 JSON 后无一条 `{"error":...}` 兜底）；首屏同步初始化成本为 **fetch + compile + initSync ≈ 4~5 ms**（脚本内 3 轮取均值，多次运行落在 3.9~4.7 ms），`compileStreaming(fetch)` 全程约 2 ms，9 个业务函数同步调用合计约 3~4 ms，页面无 console error。即「首屏要等加载」这个代价只有几毫秒，**静态导出链路不构成 S2 的阻碍**；剩余成本是启动流程改造、13 个引用文件、37 个用例与降级策略。

**S3 复核（2026-11-16）**：逐文件对照 `apps/web/src/lib/generated/*.ts` 与 `types.ts`，12 个生成类型里只有 `NoteType`（散/泛/按）与前端手写类型完全一致；`RhythmMode` / `Ornament` / `RightAction` 等是英文枚举变体，而前端用的是汉字谱式与字形联合，是两层不同语义，不能互相替代。定弦那组也不是四份拷贝：Rust `jianpu.rs` 只建模 3 种调式，前端 `TUNINGS` 有 6 种并带 `name` / `alias` / `hint` 中文 UI 文案。故「Rust 生成 TS 常量」要先把 UI 文案搬进核心 crate，改动面远大于收益。

**建议组合（11-16 订正）**：~~S3 先做（批 0）~~ → **S1 小步验证（批 1~2）→ S2 单独立项**。S3 不再作为打底项，并入阶段 3 桥接自动化顺带处理；批 0 改由「四组跨语言静态闸门 + 半音表单一来源」销项。**S 方案未拍板前，不启动任何运行时迁移。**

---

## 3. 分诊结果

### 3.1 可迁（纯计算，按产品引用数从低到高）

「产品引用 / 现有用例」来自本次扫描，行数来自 `wc -l`。

| 模块 | 行 | 产品引用 | 用例 | 主要纯逻辑 | 重复口径 |
| --- | --- | --- | --- | --- | --- |
| `metronome.ts` | 32 | 1 | 5 | `isDownbeat` / `nextClick` / `advanceBeat` | 时值 |
| `duration-drag.ts` | 97 | 1 | 13 | `DURATION_LADDER` / `stepDuration` / `dragDuration` | 时值 |
| `score-bars.ts` | 110 | 1 | 15 | `groupIntoBars` / `equalBarWidth` | 时值 |
| `qin-board.ts` | 225 | 1 | 16 | `BOARD_STRINGS` / `boardDots` / `freqToMidi` | 徽位音高 |
| `qin-fingering.ts` | 123 | 1 | 18 | `buildQinFingering` / `HUI_TICKS` | 徽位 |
| `pinyin-dict.ts` | 108 | 1 | 9 | `lookupPinyin` / `pinyinToJianpu` | 无（静态表） |
| `score-concordance.ts` | 150 | 1 | 16 | `jianziSignature` / `findConcordance` | 字形归一化 |
| `unsaved-guard.ts` | 60 | 1 | 11 | `scoreFingerprint` | 无 |
| `audio-export.ts` | 143 | 1 | 13 | `audioBufferToWav`（WAV 字节编码） | 无 |
| `score-export.ts` | 150 | 1 | 18 | `formatScoreAsText` / `DURATION_CODE` | **时值→减字码** |
| `midi-export.ts` | 221 | 1 | 20 | `scoreToMidi`（MIDI 字节编码） | 无 |
| `play-along.ts` | 382 | 1 | 25 | `segmentNotes` / `centsBetween` / `judgeTake` | 音高 |
| `jianpu-parser.ts` | 189 | 2 | 22 | `parseJianpuString` / `noteUnits` | 时值 |
| `jianzi-rapid.ts` | 450 | 2 | 49 | `TONE_TOKENS` / `parseRapidInput` / `normalizeRapidInput` | **减字码表** |
| `lianmei.ts` | 259 | 2 | 21 | `LIANMEI_OPTIONS` / `lianmeiGroups` / `linkLianmei` | 无 |
| `jianzi-sheet-segment.ts` | 171 | 1 | 5 | `segmentSheet` / `recognizeSheetCells` | 图像算法（见 3.3） |
| `score-layout.ts` | 184 | 2 | 11 | 常量表（后半是 localStorage） | 无 |
| `score-phrases.ts` | 180 | 4 | 14 | `phraseKey` / `phraseSeconds` | **已是正面范式：句界问 WASM** |
| `practice-progress.ts` | 189 | 4 | 18 | `TEMPO_LADDER` / `isCleared` / `nextTempo` | 无 |
| `practice-log.ts` | 416 | 3 | 23 | `weekRange` / `summarize` / `streakDays` / `formatDuration` | 无 |
| `pitch-detect.ts` | 141 | 2 | 9 | `detectPitch` / `toneBuffer`（纯算法） | 音高 |
| `player.ts` | 174 | 5 | 24 | `jianpuToMidi` / `buildSchedule` | 音高时值 |
| `jianzi-explain.ts` | 566 | 6 | 33 | 释义查表 / `describeHuiPosition` | 徽位、指法枚举 |
| `jianzi-pitch.ts` | 203 | 9 | 24 | `huiHarmonic` / `jianziToFrequency` | **徽位音高表** |
| `concert-pitch.ts` | 74 | 9 | 11 | `clampConcertPitch` | 基准音 |
| `tuning.ts` | 219 | 19 | 25 | `TUNINGS` / `openStringFrequency` / `centsFrom` | **定弦（4 份）** |
| `jianzi.ts` | 454 | 19 | 66 | `jianziToText` / `parseJianziText` / `fenToGlyph` / `durationToBeats` | **减字记号、时值** |

`taiyin-wasm.ts`（512 行、8 处产品引用、37 用例）是桥接层，不迁，反而是阶段 3 的改造对象。

### 3.2 不迁（强绑浏览器 API）

`api.ts`(653)、`recorder.ts`(272)、`custom-jianzi.ts`(269)、`local-score-store.ts`(174)、`audio-synth.ts`(167)、`settings.ts`(143)、`auth.ts`(137)、`owner-token.ts`(122)、`draft-store.ts`(111)、`jianzi-image.ts`(70)、`share-link.ts`(48)，以及 4 个 React hook（`use-score-player` / `use-score-history` / `use-metronome` / `use-note-preview` / `use-export-image`）。

理由：`fetch`、`MediaRecorder`、`BaseAudioContext`、`IndexedDB`、`localStorage`、`document.fonts`、`html-to-image`、`window.location` 只有 JS 接口，Rust 编到 WASM 也得通过 JS 调，搬过去只多一层桥、不减少代码。

### 3.3 不迁（与既有决策冲突，本轮明确排除）

**图像识别**：`jianzi-template.ts:8-11` 已白纸黑字写明「不进 WASM」的两条理由——1.4 MB 模板索引靠 `fetch` 懒加载，塞进 `.wasm` 会让每个访客先下一遍；算法只有几十行纯算术，TS 版好测好读，省掉 wasm 工具链与产物同步。等价性由 `__tests__/jianzi-template.test.ts` 黄金样例守住。

且识别线本身处于「结构性失效」（模板索引 0 条标准完整减字），不是当前卖点。**上一轮口头把「图像识别三份合一」列进阶段 2 是错的，本清单订正为：不迁，维持原决策，等识别立项再议。**

### 3.4 不迁（类型 / 静态资产）

`types.ts`（84 处引用，纯类型）、`jianzi-dictionary-types.ts`、`example-scores.ts`、`svg-paths.ts` / `svg-paths.qiji.ts`（Python 脚本产出的静态字表）。类型走 ts-rs 生成，字表是资产不是逻辑。

---

## 4. 批次建议（订正上一轮口头排序）

上一轮口头说「先搬音高 / 徽位」，但实测 `jianzi-pitch` 有 9 处产品引用、`concert-pitch` 9 处、且都是同步渲染路径，不适合打头阵。改为按**扇出低 → 高**、**异步链路 → 同步链路**排序：

| 批次 | 范围 | 前置 | 目的 |
| --- | --- | --- | --- |
| **批 0（已销项）** | 四组重复口径**已用跨语言静态闸门钉死**（定弦 11 项 / 时值码 7 项 / 领域常量 23 项，各带变异自测），半音表另收敛为单一来源 `JIANPU_DEGREES`。11-16 复核后取消 S3 常量生成（理由见第 4 节）。11-25 复核发现这里原记「20 项」是虚高，实数 18 项，已补 C 组 5 项并订正（第 12 节） | 已具备 | 零行为变化，先消掉已出过事故的那类错；物理上仍是多份，靠闸门防漂移 |
| **批 1** | 低扇出样板：`metronome`(1/5)、`duration-drag`(1/13)、`score-bars`(1/15)、`qin-board`(1/16)、`qin-fingering`(1/18)、`pinyin-dict`(1/9) | S1 或 S2 确认 | 跑通「Rust 实现 + 逐字节对照 + WASM 三份同步」全流程 |
| **批 2** | 本来就在异步链路里：`midi-export`(1/20)、`audio-export` 的 WAV 编码(1/13)、`score-export`(1/18)、`unsaved-guard`(1/11)、`score-concordance`(1/16) | 批 1 通过 | 收益明确、不动渲染 |
| **批 3** | 中扇出：`jianpu-parser`(2/22)、`jianzi-rapid`(2/49)、`lianmei`(2/21)、`play-along`(1/25)、`practice-log`(3/23)、`practice-progress`(4/18)、`player`(5/24) | 批 2 通过 | 覆盖简谱解析与练琴统计 |
| **批 4** | 高扇出，逐个评估或只迁子集：`jianzi-explain`(6/33)、`jianzi-pitch`(9/24)、`concert-pitch`(9/11)、`tuning`(19/25)、`jianzi`(19/66) | S2 若通过 | 最后动渲染热路径 |
| **阶段 3（已销项，见 18.2）** | 桥接自动化：直接引用 wasm-pack 已有的 `apps/web/wasm/taiyin_core.d.ts`（配合 `ts-rs` 生成的 wire 类型），去掉 `taiyin-wasm.ts:16-26` 手写、注释明说「需手动同步」的 `WasmModule` 接口；`describePhrases` / `describeArrangement` 两个 TS 侧格式化函数一并归位 | 前序批次稳定 | 杜绝「Rust 改了、前端类型没跟」 |

**批 0 前置闸门已全部就位（2026-11-15 ~ 11-16，闸门脚本本身纯只读）**。四组重复口径现在**每组都有跨语言静态闸门**：

> 11-16 另做了一次**零行为变化**的数据重构（见下文「半音表单一来源」）：改了 3 个前端 TS 文件，但产品行为没变、没碰 `crates/**`、没重建 WASM。闸门脚本仍然只读。

| 脚本 | 守什么 | 检查 / 变异 |
| --- | --- | --- |
| `verify-tuning-contract.mjs`（既有） | 定弦名单 4 份同源 | 11 项 / 7 条变异 |
| `verify-duration-code-contract.mjs` | 时值 ↔ 码尾数字 4 处；`"16"` 必须排在 `"1"` 前的顺序陷阱 | 7 项 / 8 条变异 |
| `verify-domain-contracts.mjs` | 徽位音高表 10 项（含 2 条防抄表）+ 减字记号表 8 项 + UI 枚举 ↔ ts-rs 生成 ↔ 默认键盘 5 项 | 23 项 / 21 条变异 |

`scripts/verify-domain-contracts.mjs` 覆盖的两组：

- **徽位音高**：Rust `HUI_RATIOS` / `HUI_HARMONIC` / `DEGREE_SEMITONES` ↔ TS `HUI_FRACTION` / `HUI_HARMONIC`，外加「比例约分后的分母 == 泛音谐波次数」这条物理一致性（一徽 1/8→8 次、六徽 2/5→5 次、九徽 2/3→3 次）。它专门能抓住**两端一起改、集合仍然对齐、但物理上已经错了**的情况。另守 `HUI_TICKS` 必须由 `huiFraction` 派生，不许再抄一份表。`DEGREE_SEMITONES` 现在与前端唯一来源 `JIANPU_DEGREES` 逐项比，并额外静态检查 `player.ts::SEMITONES` 与示例谱测试都是「派生 / 导入」而非硬编码。
- **减字记号**：Rust `TONE/SLIDE/HUI/FEN/STRING_TOKENS` ↔ `jianzi-rapid.ts` 的连打表 ↔ `jianzi.ts` 的 `SLIDE_MARKS` / `STRUCTURE_MARKS` ↔ `types.ts` 联合 ↔ Rust `StructureMark` 枚举，字母、汉字、顺序都逐项比。
- **UI 枚举**（11-25 新增）：`types.ts` 手写的 `NoteType` / `RhythmMode` / `StructureMark` 联合 ↔ `generated/` 的 ts-rs 产物；另查 `DEFAULT_KEYBOARD` 的 `toneTypes` / `rhythmModes` 是否把枚举里每个值都摆上了键盘。`generated/` 与 Rust 是否同步已由 CI 的 `gen_types` + `git diff --exit-code` 管住，这一组补的是它管不到的一环——**生成文件对了，手抄的那份仍可以是错的**。

**边界（别误加）**：`ACTION_TOKENS` / `LEFT_TOKENS` 与连打 `rightAction` / `leftFinger` **不是同源**——Rust 存全字（挑/抹/食/名），连打存省写字形（乚/木/亻/夕），是归一化映射。把它们塞进静态比对只会制造误报。`SlideMark` 联合也不必比，多一个不在联合里的值 `tsc` 会直接红。

现有 vitest 行为测试守的是**单侧性质**（21 个、无重复、抽查 1/7/13 徽位、5 个记号都有释义），这三个脚本守的是**跨语言同源**，层次不同、不重复。三个脚本都带 `--self-test`，变异逐条由 `expect` 指定的那一项检查抓到，防「改哪儿都全红」的假抓到。本地入口 `just verify-contracts`；CI 里由 `build.yml` 的 web job 带 `--self-test` 跑（此句原写「不接 CI」是过时说法，11-25 订正）。

**半音表单一来源（11-16 已销项）**：原先前端有三份各自为政的半音表——`player.ts::SEMITONES`（播放）、`jianzi-pitch.ts::degrees`（频率 → 唱名）、`example-scores.test.ts`（硬编码校验）；闸门最初只钉住「Rust ↔ 测试」这一对，播放那份从没跨语言比过。现在把 `jianzi-pitch.ts::JIANPU_DEGREES` 提成全项目唯一来源：Rust `DEGREE_SEMITONES` 与它逐项比，`player.ts` 由 `Object.fromEntries(JIANPU_DEGREES)` 派生，示例谱测试直接 import 使用；闸门再守两条「不许再抄一份」的静态检查，并各配一条变异验证。

本轮改动 3 个前端 TS 文件（纯数据重构、零行为变化）。验证：相关单测 **57/57**、`tsc --noEmit` / eslint / `cargo fmt --check` 全 0、`just verify-contracts` 三组全绿。未碰 `crates/**`、未重建 WASM。

**迁移范式**照抄 `score-phrases.ts`：句界只在 Rust 有一份（`phrase_ranges`），TS 侧只做排版与展示，不抄阈值。

---

## 5. 每批统一验收协议

1. **留基线**：迁移前跑 `env -u NODE_OPTIONS pnpm exec vitest run src/lib/__tests__/<name>.test.ts --pool=threads --no-file-parallelism`，保存输出与用例数。
2. **Rust 侧**：把现有黄金用例翻成 `#[test]`，`cargo test -p taiyin-core --lib`（离线可跑）；新增 `#[wasm_bindgen]` 导出走 JSON 桥接，沿用 `wasm.rs` 的 `json_error` 约定。
3. **格式**：`cargo fmt --check`。
4. **重建**：`just rebuild-probe-wasm`（只要改了 `crates/taiyin-core/src/**` 任何文件，含注释与 `src/bin/gen_types.rs`，必跑）。它同时重建 `apps/web/wasm`、`apps/web/public/wasm`、`apps/miniprogram-wasm-probe/wasm` 并刷新探针指纹。
5. **双验**：`node scripts/verify-wasm.mjs` + `just verify-probe`。
6. **类型**：动 wire 类型则 `just gen-types` + `just check-types-fresh`。
7. **逐字节对照**：旧 TS 函数保留一个发布周期，新增对照测试，同一组输入断言 TS 与 WASM 输出完全相同（文本用 `JSON.stringify`、字节用 `Uint8Array` 逐项比）。对照测试要做变异验证，确保不是假绿。
8. **前端**：`env -u NODE_OPTIONS pnpm exec vitest run ... --pool=threads --no-file-parallelism`；`--coverage` 时加 `--coverage.reportsDirectory=/tmp/xxx`，确认不低于 94 / 91 / 84 / 92。
9. **构建与静态检查**：`pnpm build`、`npx tsc --noEmit`、`env -u NODE_OPTIONS node node_modules/eslint/bin/eslint.js ...`（绕过本地 shim 的 EPIPE）。
10. **提交**：`git -c core.hooksPath=/dev/null -c commit.gpgsign=false commit -F <msg文件>` **单独跑**并 `echo "EXIT:$?"` 确认真的产生 commit。
11. **CI**：`gh run list --commit <完整 40 位 sha>`（短 sha 恒返回空）；触发的 workflow 必须全绿。Pages 部署成功不等于 build 绿。

---

## 6. 统一回滚点

- 一批一个 commit，不混批；回滚 = `git revert` 单个 commit + 重跑 `just rebuild-probe-wasm` + 双验。
- 旧 TS 函数保留一个发布周期，用开关切换实现；确认无回归后再删，删除单独一个 commit。
- WASM 三份产物与 `apps/miniprogram-wasm-probe/scripts/wasm-provenance.json` 指纹跟 commit 一起走，**不许手改清单绕过预检**。
- 覆盖率阈值、字形闸门 `EXPECTED_GLYPH_INVENTORY`、`docs/overview.md:129-131,310` 静态快照一律不动。

---

## 7. 红线与已知坑

- 本地 `vitest --pool=forks` 偶发 60s worker 超时（`NODE_OPTIONS` shim 导致 IPC 不通）→ 用 `--pool=threads --no-file-parallelism`；同 shim 让 eslint 恒报 `write EPIPE`。
- BSD `grep` 不认 `\s` / `\b`，写 `[[:space:]]` 或改用 Grep 工具；heredoc 会吃 `\d`，统计脚本用 `node -e` 或落盘。
- 改可见文案先 grep `page.test.tsx` / `page-interactions.test.tsx` 的字符串断言。
- `cargo audit` 的 RustSec 库每日更新会让无改动的 CI 变红，先 `--log-failed` 确认，有补丁就 `cargo update -p X --precise V`，不新增 ignore。
- 改字形表 / 示例谱 / 字体先跑 `pnpm exec vitest run src/lib/glyph-inventory.test.ts`，再同步文档里的分组明细，别只换总数。
- 新增 `docs/*.md` 不在 `verify-publish.mjs --copy-only` 的写死白名单里，不会被发布预检扫到；本文是内部工程件，不进对外文案。

---

## 8. 待拍板

| 编号 | 事项 | 建议 |
| --- | --- | --- |
| P-1 | S1 / S2 选哪条（头号，决定批 1 之后能不能开工）。S3 已复核降级；S2 在 Node 与真实静态导出浏览器里都实测可行，不确定性只剩改造成本与时机 | **S1 小步 → S2 单独立项**；S3 并入阶段 3，不再打底 |
| P-2 | 图像识别是否维持「不进 WASM」原决策 | 维持；识别立项前不动 |
| P-3 | 是否接受旧 TS 函数保留一个发布周期（短期代码重复换可回滚） | 接受 |
| P-4 | 工具脚本（8 个 `.py` / 12 个 `.mjs` / 6 个 `.sh`）是否也换 Rust | 不换；属胶水，收益低且会破坏现有闸门 |
| P-5 | 是否把 Next.js 界面也换成 Leptos / Dioxus | 本轮不做；会作废前端改造、1,346 用例、覆盖率闸门、静态部署与字体链路 |

---

## 9. 勾选清单（阶段 0 本身）

- [x] 统计 Rust / 前端代码规模与分区
- [x] 统计 27 个待迁模块的产品引用数、测试文件与用例数
- [x] 定位四组重复口径与现有静态闸门
- [x] 识别同步 / 异步桥接头号风险
- [x] 核实既有「不进 WASM」决策并订正上一轮排序
- [x] 写清每批验收命令与回滚点
- [x] 实测 S2：`initSync` 同步初始化可行，9 个导出可同步调用
- [x] 批 0 前置闸门：时值码四处同源，7 项基线 + 8 条变异自测全绿
- [x] 补齐另两组闸门（徽位音高 10 项 + 减字记号 8 项，当时 18 项 / 16 条变异全绿；「20 项」是当时写错的数字，11-25 复核订正）
- [x] 半音表收敛为单一来源 `JIANPU_DEGREES`，player / 示例谱测试均派生，另加 2 条防抄表检查与变异
- [x] 批 0 以「四组静态闸门 + 半音表单一来源」销项；S3 常量生成经复核取消
- [x] S2 在真实 Chromium 静态导出产物里实测同步初始化通过（`just probe-wasm-sync`）
- [x] P-1 ~ P-5 拍板：走 **S2**（启动预加载 + 同步 getter），S3 取消，P-2/P-4/P-5 维持「不做」
- [x] 批 1~4 开工并完成（见第 10 节）
- [x] 阶段 3 桥接自动化：手写 `WasmModule` 删除、两个格式化函数归位 Rust（见第 11 节）

---

## 10. 执行结果（2026-11-19）

前面的批次表是**计划**，这一节是与计划不一致的地方与实测数字。

### 10.1 落了什么

| 目标 | 产物 | 规模 |
| --- | --- | --- |
| 联袂（批 3） | `crates/taiyin-core/src/lianmei.rs` | 670 行 / 21 测 |
| 简谱解析（批 3） | `jianpu_parse.rs` | 531 行 / 15 测 |
| 连打文法（批 3） | `jianzi_rapid.rs` | 809 行 / 19 测 |
| 减字文本互转（批 4） | `jianzi_text.rs` | 855 行 / **37 测** |
| 音高（批 4） | `pitch.rs` | 555 行 / 15 测 |
| 释义（批 4） | `explain.rs` | 1190 行 / 31 测 |

前端同源文件随之变薄：`jianzi.ts` 454→255、`jianzi-rapid.ts` 450→217、
`jianzi-explain.ts` 566→250、`jianpu-parser.ts` 189→141。
`lianmei.ts`（259→244）行数几乎没减——它保留了 UI 侧的成组视图，判定已移进 Rust。

### 10.2 计划外的三件事

1. **`src/lib/client/` 门面先落地**（计划里挂在「后续」）。理由：迁移让组件同时接触
   `taiyin-wasm` 与 `api` 两个出口，不先收口，每迁一个模块就要改一遍调用点。
2. **15 个薄客户端 HTTP 端点**（计划里没有）。App / 小程序不打包 WASM 也要拿到同一份领域逻辑。
   它们纯计算、无状态，**不挂 `translate` 限流**——那条锁是为 LLM 成本设的，套在 CPU 计算上只会误伤。
3. **`useCommunity` 确认不做**。原表标「中高，暂缓」，执行时核实：它不是独立关注点，
   而是与加载对话框 UI 状态深度纠缠（tab 对象内嵌 `onLoadMore` 回调、`loadTabsRef` 镜像防闭包过期、
   排序/关键词/定弦互相牵连）。拆出去要传的参数比收益多，违反「不过度工程」。

### 10.3 执行期踩到的坑

- **薄壳降级会伪装成逻辑错**。领域逻辑进 Rust 后，前端函数在引擎未就绪时返回空值或降级拼接。
  任何依赖它的测试都必须 `beforeAll(loadRealWasm)`——`jianzi-block.test.tsx` / `score-export.test.ts`
  就漏了这一步，输出字形「散乚一」而非可读名「散挑一」，11 条断言红在意外的地方。
  `src/lib/__tests__/load-wasm.ts` 已把这条写进注释，是**迁移后每个测试文件的必读项**。
- **产物新鲜度是假绿之源**。`verify-wasm-fresh.mjs` 在本轮开头就判红（源码指纹已变、`.wasm` 还是旧的）。
  CI 每次重建所以不会绿得可疑，**本地会**。改 `crates/taiyin-core/src/**` 后必跑 `just build-wasm`。
- **新端点容易只测核心、不测 HTTP 层**。`domain_app()` 原先只注册 4 个端点，其余 11 个从未经过路由表。
  网页走 WASM 根本碰不到它们，等于 11 个公开面零覆盖。已补齐，并做变异验证确认断言不是恒真。

### 10.4 下一步（未做）

第 4 项「谱字节点树（`Puzi`）」于 11-25 完成**核心数据模型层**（见第 13 节），
绑定层与 UI 尚未接线；第 5 项「识别改为部件 + 布局」仍未开工——
它动字形资产与识别流程，按原计划独立一轮。

---

## 11. 阶段 3（2026-11-23）：桥接自动化，两句文案归位

批次表里「阶段 3」只剩两件事，本轮都做完了，且两件都落成**闸门**而不是靠记性：

| 事项 | 落法 | 守它的东西 |
| --- | --- | --- |
| 手写 `WasmModule`（抄了 26 个导出，注释写「重建后需手动同步」） | `Omit<typeof import("@/wasm/taiyin_core"), "default" \| "initSync">` | `tsc`：Rust 改掉一个导出名，调用点直接 TS2551 |
| `taiyin-wasm.ts` 里的 `describePhrases` / `describeArrangement` | 新增 `crates/taiyin-core/src/describe.rs`，wasm 导出 26 → 28 | 14 条 `#[test]` + 12 例真实产物黄金样例，两边用同一批样例 |

要点与边界：

- **文案为什么在核心**：和 `explain.rs` 同一个理由——网页、小程序、App 得说同一句话。
  这段文字本来就是「不许撒谎」的约束（没减少的项不能提、指标变多了也要说、
  本来就最顺时直说），两处各写一套，等于给漂移留门。
- **载荷只发文案真正用到的四个字段**（`stats` / `greedy_stats` /
  `identical_to_greedy` / `phrases`）。候选列表与落点索引在长曲里是几百个对象，
  文案一个都不看；`DescribeInput` 在类型上就把「文案依赖什么」写死。
- **降级只有一条出口**：引擎未就绪（`getWasmSync` 抛）、浏览器缓存着旧产物
  （glue 没这个导出 → TypeError）、核心返回 `{"error":…}`，全部 `catch` → 空串。
  一开始同时写了 `isWasmReady()` 早退和 try/catch，变异验证直接证明前者是死代码。
- **HTTP 端点没跟着加**：15 个薄客户端端点里本来就没有编排
  （`/api/v1/jianpu/arrange` 不存在），App 现在也不做编排，凭空加一个端点
  等于造一个没人调用的公开面。等 App 真要做编排时再一起加。

经过本轮，`taiyin-wasm.ts` 里已经没有任何领域口径，只剩三件事：加载状态机
（async / sync 两条路径）、JSON 桥接、降级。第 10.4 节里识别改「部件 + 布局」
仍未开工；谱字节点树 `Puzi` 已于 11-25 落地核心数据模型（见第 13 节）。

---

## 12. 补两条「同源闸门」（2026-11-25）：isComplete 真值表 + UI 枚举

11-24 的全面体检留了两个洞，都属于「两份实现各自全绿、没人证明它们一致」：

| 洞 | 之前的状况 | 本轮的落法 |
| --- | --- | --- |
| `isComplete` 双侧重复 | 前端 `jianzi.ts::isComplete` 与 Rust `jianzi_text.rs::is_complete` 各一份，两侧测试只验自己 | `__tests__/is-complete-parity.test.ts`：真实 WASM 产物跑 80 条全真值表 |
| `types.ts` 枚举与 `generated/` 可能分家 | ts-rs 产物有 CI 管，手抄的 UI 联合没人管 | `verify-domain-contracts.mjs` C 组 5 项 / 5 条变异 |

### 12.1 `isComplete`：为什么不合并，而是证明两边一样

第 10.4 节把「把 `isComplete` 搬进 Rust」列为候选。本轮**没搬**，理由写在 `jianzi.ts` 头部已久：它在渲染路径上每帧要问好几次（键盘 4 处 + 预览 1 处 + 保存条 1 处），走 WASM 往返不划算；改成「同步 getter + JS 兜底」还会留下**兜底与 Rust 必须永远一致**这个同款问题，而且首屏 SSR 用兜底、客户端用 Rust，一旦不一致就是 hydration 警告。合并没消掉重复，只是换了个位置。

真正缺的是**证明**，所以补的是闸门：

- **不用替身**：替身要和 Rust 一起改，真实产物不会撒谎。
- **也不新增 WASM 导出**：`encode` 第一句就是 `if !is_complete(state) { return Err }`，「编不出码」就是「不完整」的可观测后果。用现成的 `encode_jianzi_batch` 驱动，验的是用户真正会撞上的链路。
- **等价于全真值表**：判断只取决于 5 个字段有没有值，故 5 个音色（3 个合法 + 2 个越界）× 16 种有无 = 80 条，不必跑几万条。
- **越界音色是故意放的**：Rust 用 `match` 兜 `_ => false`，前端原先写 `toneType !== null && …`。脏 JSON 带「泛音」「花指」进来时两边会**反着答**（界面说能入谱、后端编不出码）。前端已改成显式 `switch` 对齐 Rust，这条差异由真值表钉住。
- **变异验证**：给前端 `case` 补一个 `"花"`，测试立刻红并指出「音色「花」有 leftFinger+hui+rightAction+stringNumber」——报错直接说出是哪一格，不是一句「期望相等」。

`toneType === null`（还没选音色）这一格不在真值表里：`encode` 的入参 `tone_type` 是 `String`，Rust 侧没有「没选音色」的表示法。这一格由前端单独负责，测试里另起一条断言（`createEmptyState()` 必须为 false），并写清了不在表里的原因。

### 12.2 UI 枚举：生成文件对了，手抄的仍可以是错的

三个枚举有**三份**皮：Rust 枚举（真相源）→ ts-rs 生成（`generated/`）→ 手写的 UI 联合（`types.ts`）。前两步 CI 已经管住（`cargo run -p taiyin-core --bin gen_types` 后 `git diff --exit-code`），坏在第三步：Rust 加一个音色、跑一遍 ts-rs，`generated/NoteType.ts` 变了，`types.ts` 那份手抄的联合纹丝不动。`tsc` 只在**用到新值**的地方报错，用不到就一路全绿，直到线上有人录不进这个音色。

C 组 5 项：

1. `NoteType` 联合 == `generated/NoteType.ts`
2. `RhythmMode` 联合 == `generated/RhythmMode.ts`
3. `StructureMark` 联合 == `generated/StructureMark.ts`
4. `DEFAULT_KEYBOARD.toneTypes` 序列 == `NoteType` 联合
5. `DEFAULT_KEYBOARD.rhythmModes` 序列 == `RhythmMode` 联合

后两项是「枚举里有、键盘上没有」：录不进去的音色等于不存在，这种漏比写错更安静。变异验证里三条打在**生成文件**或**键盘配置**上（而不是手写联合本身），因为这才是事故的真实发生方式。

### 12.3 顺带订正的历史数字

`verify-domain-contracts.mjs` 原记「20 项 / 20 条变异」，实测是 **18 项 / 16 条**。本轮补 5 项 / 5 条后为 **23 项 / 21 条**，第 4 节表格与第 9 节勾选清单已按实数订正。这类「文档数字比实际虚高」和「文档待办 ≠ 没做」是同一个坑：写的人凭印象加了数，后来没人再跑一次去核。

---

## 13. 谱字节点树 `Puzi`：核心数据模型落地（2026-11-25）

第 10.4 节第 4 项终于开工，但**只做数据模型层**，不接绑定层与 UI。
理由：`Puzi` 的价值在「定义什么是一个谱字」，先把定义与兼容性钉死；
录入、渲染、导出要在定义稳定之后再接，否则定义错了要连 UI 一起返工。

### 13.1 四类形式，以及一个刻意的缺席

`crates/taiyin-core/src/puzi.rs` 按 alephpi/jianzipu 归纳的四类语法形式定义：

| 形式 | Rust | 解决什么 |
| --- | --- | --- |
| 简单 | `Puzi::Simple(GuqinNote)` | 旧曲谱的每一条 note，原样落进这里 |
| 撮式 | `Cuochuo { first, second }` | 同一拍两个发声点；拆成两个音就丢了「一个谱字」的语义 |
| 旁注 | `Annotation { note, moves }` | 「上七徽九分」「二上七六」走手落点，不再塞 `ornaments` 当字形 |
| 独体 | `Standalone { mark }` | 少息/再作等不发声但单独占位的谱面记号 |

**第四类「联袂指法」刻意不做成变体**：`crates/taiyin-core/src/lianmei.rs` 已经把联袂建成
「音符之间的关系」。记号是谱字**本身**，联袂是谱字**之间**的关系；
塞进同一个枚举就会有两套互相竞争的成组模型——这正是本项目反复想避免的重复口径。

### 13.2 旧曲谱不破：靠 `untagged` + `Simple` 打头

`#[serde(untagged)]` 让裸 `GuqinNote` JSON 原样反序列化成 `Puzi::Simple`，
序列化回去逐字段不变。`Simple` 必须排第一，且 `GuqinNote` 没开 `deny_unknown_fields`，
所以将来加字段也不会让旧 note 落到后面的变体上。

9 条 Rust 单测里最关键的两条：

- `old_note_json_is_simple_and_roundtrips_byte_for_byte`：裸音符 JSON 往返后作为
  `serde_json::Value` **逐值相等**（不是「能 parse 就行」）。
- `old_score_json_with_plain_notes_still_deserializes`：整首旧 score（含两条裸 note）
  往返后与输入 JSON 逐值相等。这条若红，意味着每次打开旧谱都要先迁移——那就不是兼容。

另外 `TryFrom<Puzi> for GuqinNote` 对三种复杂形式一律返回**带原因的错误**，
不悄悄只留第一个音：「丢一半」比报错难查得多。

### 13.3 接线范围与验证

- `GuqinScore.notes: Vec<GuqinNote>` → `Vec<Puzi>`（全仓**只有 core 自己用**，
  前端与 server 都不直接构造 `GuqinScore`，影响面已逐个 grep 核过）。
- `Tuning` 与 `GuqinScore` 补 `TS` derive；`gen_types.rs` 追加 `Puzi::export_all()` /
  `GuqinScore::export_all()`，新增 `generated/Puzi.ts` / `GuqinScore.ts` / `Tuning.ts`。
- 因 `crates/taiyin-core/src/**` 有改动，按红线跑了 `just rebuild-probe-wasm`：
  三份 WASM + 探针产物 + 来源清单同步；`verify-wasm.mjs` / `verify-wasm-fresh.mjs` /
  `just verify-probe`（7 个校验器）/`just check-types-fresh` 全绿。
  WASM 二进制 hash 未变（新类型暂未导出到 wasm），但源码指纹已更新——
  **指纹变、字节不变是正常的**，不是「重建没生效」。
- Rust：270 条 core 单测通过，`cargo check --all`、`cargo clippy -D warnings` 通过。

### 13.4 边界（别当成已完成的功能）

这一轮让 `Puzi` **能存、能数、能安全压回单音**，但撮式 / 旁注 / 独体仍没有录入入口与渲染路径。
绑定层已补两个导出（`puzi_to_note` / `score_puzi_summary`，28 → 30），
并以 8 条真实产物黄金样例（`apps/web/src/lib/__tests__/puzi-wasm.test.ts`）钉住；
变异（把旁注计成撮式）确认测试会红，恢复后重跑会绿。
用户仍看不到变化，这是刻意的——数据契约与绑定层先于交互。
下一步才动录入 / 渲染；识别改「部件 + 布局」仍独立排期。

---

## 14. 批 2：MIDI 导出归位核心（2026-11-30）

批次表里 `midi-export`（1 处产品引用 / 20 条用例）一直挂在「批 2 待办」。
它不在渲染热路径、也不在异步链路里，所以前几轮都排在后面。本轮做完，
理由不是「清单该清空」，而是**它是唯一会被网页、App、小程序同时要求的东西，
而它当时是纯前端 TS**。

### 14.1 为什么这个模块值得迁

`midi-export.ts` 那 221 行里没有一行碰浏览器 API（只有 `downloadMidi` 碰）。
它做的是 SMF 字节组装：时值 → tick、谱字 → 音高号、同 tick 事件排序、VLQ 编码。
**抄错一个字节序，浏览器不报错**——文件照样下载下来，只是别的软件打不开。
这种「静默坏产物」在多端各抄一遍的前提下必然会出现一次。

| 位置 | 迁移前 | 迁移后 |
| --- | --- | --- |
| 字节组装 | `apps/web/src/lib/midi-export.ts`（221 行） | `crates/taiyin-core/src/midi.rs`（约 250 行 + 8 测） |
| 前端 | 同上 | 薄壳 40 行（转 wire + 下载） |
| WASM 导出 | — | `encode_midi`（48 → 49） |

音高与节奏都不是新写的：`column_midi` 来自 `playback.rs`（与播放排程同一个函数），
`duration_to_beats` 来自 `jianpu_parse.rs`（与谱面排版同一个函数）。
**迁移顺带消除了「导出算一套、播放算另一套」的可能**，而不是新增一份实现。

### 14.2 怎么证明「行为一点没变」

拿迁移前的实现产出黄金字节，让 Rust 去复现它。**不是**让 Rust 生成一份再去比。

1. 用旧 TS 实现跑一组 6 个音的谱，`console.log` 出完整 hex；
2. 这份 hex 写成 Rust 常量 `GOLDEN_HEX`，注释里标明「这是另一份实现的产物，
   不要用 Rust 重新生成来修绿灯」；
3. 同一份 hex 再放进前端用例，验一遍**过 WASM 桥之后**仍是同一串字节
   （`Vec<u8>` → `Uint8Array` 若被 wasm-bindgen 套了拷贝或截断，Rust 全绿而网页照坏）。

6 个音刻意覆盖全部分支：简谱兜底、带歌词、谱字优先、休止、八度记号、泛音力度；
选项覆盖中文曲名（UTF-8）、bpm 72、3/4 拍、基准音 415（只进注释、不改音高）。

原有 20 条 SMF 语义断言（它们解字节、不调被测代码去读自己的输出）**一条没改**，
迁移后全部照过——这是比黄金样例更强的证据：断言写的是规范，不是实现。

变异实测：把核心力度 `散 96 → 92`，黄金样例 + JSON 桥接两条立刻红；
把前端薄壳的 `lyric` 写死成 `null`，前端黄金样例 + 歌词顺序两条立刻红。

### 14.3 迁移中发现的两件事

**① `gate` 的两道兜底互为冗余。** `opts.gate.clamp(0.01, 1.0)` 与
`held.clamp(1, span)` 任一处单独存在都能保证「至少 1 tick」，所以「gate 下限」
在输出上**不可观测**——第一版测试写 `contains("8040")` 加 `||`，等于恒真，
注入 `clamp(0, …)` 变异也全绿。

改法不是加容差，而是把断言换成**整串字节**（`90295801802940`：开音后紧跟 1 tick
的关音），只差一个 delta 字节就能区分 held=1 与 held=0。两处兜底仍保留，
为了与迁移前逐行对应；注释里写明「当前时值域下冗余，时值表扩到 <50 tick 时
就只剩 `held.clamp(1, ..)` 这一道」。

**② 时值口径已经同源，不必再抄。** 核心有两处 `duration_to_beats`
（`jianzi_text.rs` 宽松默认 1 拍、`jianpu_parse.rs` 严格返回 `Option` + 整数单位）。
MIDI 用的是后者，与 wasm 导出、前端 `duration-beats.ts` 完全同一条链路。
这也决定了「未知时值」的处理：`jianpu_parse` 返回 `None`，于是导出**直接报错**
并指出是第几个音，而不是像旧 TS 那样静默按一拍。

### 14.4 边界

- 只迁了「编码」，没迁「下载」：`downloadMidi` 仍是浏览器 API 薄壳。
- MIDI 里表达不了绰注吟猱，这一条迁移前后都一样，注释里已写明，不是本次引入。
- `PlayableNote` 补了 `lyric` 字段（`#[serde(default)]`），播放排程不用它，
  只给 MIDI 写文本事件。批量导出（多轨、多通道）仍未做。
- 三份 WASM + 探针产物已按红线重建；`verify-wasm` / `verify-wasm-fresh` /
  `just verify-probe`（7 个校验器）/ `just check-types-fresh` 全绿。

### 14.5 接线后暴露的一件真事：引擎未就绪的窗口

前端薄壳化之后，`scoreToMidi` 不再是「纯 JS、随时可算」，它要求引擎已就绪。
线上冷启动 + 代理实测：wasm 要 **4 秒**才到。这 4 秒里点导出，得到的是
catch 里那句「MIDI 导出失败」——用户看不出是「再等等」。

所以 `SaveLoadToolbar` 加了 `enginePending`（下拉里的导出项一并禁用、
title 写明原因），`page.tsx` 订阅 `useWasmInit()` 算这个值。真浏览器实测
（CDP 延迟 wasm 4 秒）：未就绪 `disabled=true` / 就绪后可点并成功下载 410 字节
的合法 `.mid`。

**同一轮里被证伪的一个假设，记下来免得下次再查**：

一开始看到线上谱面显示 `散乚七` 而不是 `散挑七`，以为是「首屏降级结果被固化」
（`isWasmReady()` 是模块级变量、不参与 React 渲染依赖，所以算过的降级值可能
永远留着）。写了 `useWasmInit()` 去「修」它，本地慢网络实验也说「就绪后会变」。

但把 `useWasmInit()` 注释掉重新构建，**谱面照样会自己变**——延迟 4 秒实测，
`new WebAssembly.Instance` 在 4019ms、`#score-area` 文本在 4025ms 更新。
也就是说降级是自愈的，那个 bug 不存在；线上看到 `散乚七` 只是 wasm 还没下载完。

结论：**没有固化的降级**。`useWasmInit()` 保留下来，但理由换成了「门控导出」，
把「修固化」的说法在代码注释里明确纠正。教训是：怀疑「状态不参与渲染依赖」
时，先做一次「去掉修复看会不会复现」的变异实验，别只看「加上修复后现象消失」。

---

## 15. 批 2 续：WAV 编码归位核心（2026-12-01）

批 2 剩四件：`audio-export` 的 WAV 编码、`score-export`、`unsaved-guard`、
`score-concordance`。本轮挑了 `audio-export` 里**编码那一半**——它和刚做完的
MIDI 是同一类东西：不碰浏览器 API、产出二进制、错了不报错。

### 15.1 拆在哪一刀

`audio-export.ts` 里三件事，只有第二件该进核心：

| 函数 | 依赖 | 去处 |
| --- | --- | --- |
| `renderScoreToBuffer` | `OfflineAudioContext` | 留前端 |
| `audioBufferToWav` | 只有 `DataView` | **进核心** `wav.rs` |
| `downloadWav` | `Blob` / `<a download>` / `URL` | 留前端 |

| 位置 | 迁移前 | 迁移后 |
| --- | --- | --- |
| 字节组装 | `audio-export.ts` 里 40 行 | `crates/taiyin-core/src/wav.rs`（261 行，其中 8 测） |
| WASM 导出 | — | `encode_wav`（49 → 50） |
| 前端 | 143 行 | 146 行（**没变短**，见 15.4） |

### 15.2 这是本仓库第一个不走 JSON 的导出

`encode_wav(samples: &[f32], channels: u32, sample_rate: u32) -> Result<Vec<u8>, JsError>`。

WAV 的输入是几十万到几百万个浮点样本。套 JSON 会把每个数字变成十进制字符串
（`0.5511642694473267` 这种），体积翻几倍，还得在 JS 里先拼一个大字符串——
把 slice 直传的好处全抵消掉。所以 `&[f32]` 直接映射成 `Float32Array`，
只搬一次内存。`midi.rs` 走 JSON 是因为它的输入是谱面（几个到几百个对象），
量级完全不同，不是不一致。

**帧数故意不传**：由 `samples.len() / channels` 推出。少一个参数就少一种
「头里写的帧数和实际数据对不上」的错法——那种 WAV 有的播放器播出一段静音、
有的直接拒收。

设备端布局是**声道优先**（第 c 声道占 `[c*frames, (c+1)*frames)`），正是
`getChannelData(c)` 首尾相接的形状，前端一次 `set` 就能拼好，不用逐样本交错。

### 15.3 黄金字节与两条被证伪的「常识」

验法和 MIDI 一样：**迁移前的 TS 实现**产出 hex（`/tmp` 里跑一次就删，不进仓库），
Rust 与前端各钉一遍。前端那一遍钉的不是字节组装，是**桥接**：声道有没有按
「声道优先」拼、`channels` / `sampleRate` 有没有传错位。变异实测把样本顺序搞反，
Rust 单测全绿、前端黄金样例立刻红——单声道源上这个错根本听不出来。

**① `clamp(-1, 1)` 在 Rust 侧是冗余的，删掉以后全绿是对的。**

第一版照着 TS 写：先 `clamp` 再乘。变异验证删掉 `clamp`，6 条全绿。查下来是
Rust 的 float→int `as` 是**饱和转换**（1.45 起），|s| > 1 时正好落到
`i16::MAX` / `i16::MIN`，与「先夹再取整」逐值相等（2.0 → 65534 → 32767、
-2.0 → -65536 → -32768、5.0 → 32767）。

而 TS **必须**写那道夹：`DataView.setInt16` 是取模回绕，2.0 会写成 -2
（实测 `setInt16(65534) → -2`）。两个实现靠不同机制得到同一个结果。

所以处理方式不是「留着反正没错」，而是**删掉 + 把理由写进注释 + 补一条
`out_of_range_samples_saturate` 钉住机制**：真有人把 `as i16` 改成
`as i32 as i16`（回绕），±2 会变成 ∓2，测试立刻红。

**② 「用 f32 乘也一样」是错的，而且差得不小。**

正数分支乘的是 `32767`（非 2 的幂），乘积需要 39 位有效位，f32 只有 24 位，
必然舍入。实测随机 300 万个 f32 样本里 **2058 个**因此差 1 个 LSB：
`0x3f0d191a`（≈0.55116）× 32767，f64 得 18059.99… → 18059，
f32 舍成 18060.0000 → 18060。

负数分支乘 `32768`（2^15）只是移位，f32 也精确，所以**只有正数**受影响——
这也解释了为什么「随手抽几个样本试试」看不出问题。已落成
`positive_branch_multiplies_in_f64`，注释里带上反证断言（f32 会得 18060）。

黄金样例抓不到这条：三组样例的样本是 0.25 / 0.5 / ±1 这些 2 的幂，f32 全精确。
所以这条必须单独一个测试。

### 15.4 顺带修掉一个「静音轨」出口

`renderScoreToBuffer` 调 `buildSchedule`，而 `buildSchedule` 在引擎未就绪时返回
**空表**。播放场景这样是对的（宁可不响也别乱响），但导出场景下等于：
渲染出一条**时长正确、完全静音**的轨，用户下载完打开才发现没声。

现在 `renderScoreToBuffer` 在排期前直接抛错，`audioBufferToWav` 同理（否则会
下载一个 44 字节的空 WAV），由 `useScoreExport` 统一提示「音频导出失败」。
上一轮给导出项加的 `enginePending` 门控已经挡掉了绝大多数情况，这里补的是
「门控漏了或被绕过」时的兜底。新增 `audio-export-not-ready.test.ts`（node 环境、
不装引擎）3 条。

### 15.5 行数没降，这是实话

`audio-export.ts` 143 → 146 行。编码逻辑走了大约 20 行，但补了「哪一半在核心、
为什么在核心」「桥接为什么这样拼」的注释，还多了一条兜底抛错。

**这次迁移的收益不是行数**，是「网页 / App / 小程序用同一份 WAV 字节」。
之前的 MIDI 迁移让文件变短是因为前端那 221 行几乎全是字节组装；这里前端原本
就还担着渲染与下载两件必须留在浏览器的事，所以只有一小半能走。
不为了好看去删注释凑一个「-30 行」的说法。

### 15.6 验证

- Rust：`cargo test -p taiyin-core --lib` 408 条（wav 占 8）；`clippy -D warnings`、`fmt --check` 干净。
- 变异 4 条：夹删掉（**不变红，见 15.3①**）、负数也乘 32767（红 2 条）、
  交错循环内外对调（红 1 条）、改 f32 乘（红 1 条）。
- 前端：`audio-export.test.ts` 16 条（含 3 组黄金字节 + 声道不齐抛错 + 独立 buffer）、
  `audio-export-not-ready.test.ts` 3 条；`tsc --noEmit` / eslint 干净。
- WASM：`just rebuild-probe-wasm` 重建三份产物 + 探针指纹（50 个导出），
  `verify-wasm` / `verify-wasm-fresh` / `just verify-probe`（7 个校验器）全绿。

### 15.7 批 2 还剩什么

`score-export`（纯文本排版，1/18）、`unsaved-guard`（脏标记，1/11）、
`score-concordance`（已部分走核心，1/16）。前两个和 WAV 同一类：
纯字符串 / 纯布尔逻辑、多端都要一致、不碰浏览器 API，下一轮可直接按同一套流程做。

---

## 16. 批 2 续：文本导出归位核心（2026-12-01）

`score-export.ts` 里只有一件纯逻辑：130 行的**排版**。它不碰浏览器 API
（`downloadTextFile` 碰，那 10 行留下），却决定了「四行能不能对齐」。

| 位置 | 迁移前 | 迁移后 |
| --- | --- | --- |
| 排版 | `score-export.ts` 130 行 | `crates/taiyin-core/src/score_text.rs`（8 测） |
| WASM 导出 | — | `format_score_text`（50 → 51） |
| 前端 | 同上 | 40 行薄壳（拼 wire + 下载） |

### 16.1 为什么排版算「口径」而不是「fmt」

三条规则各端抄一份，漂移的表现都是「看着都对、粘回去对不上」：

1. **四行必须在小节线处同时断开**。少断一行，简谱与减字就上下错开一格，
   而单看哪一行都正常。
2. **结构记号（少息 / 再作）不在减字四宫格、也不在减字码体系里**，
   导出时挂在减字串后面。漏挂一次，「导出再读回」就把记号吞了。
3. **休止符在码那一行要占位**（写 `r`），不占位粘回时整拍消失。

这三条都不是「格式好看」，是「导出的文本能不能被原样读回」。

### 16.2 黄金文本与三条变异

同一套流程：迁移前的 TS 实现产出两份文本（`/tmp` 里跑一次就删），
Rust 与前端各钉一遍。7 个音覆盖 散音 / 按音带走手音 / 休止符 / 泛音带结构记号 /
八度后缀 `,` / 只有谱字没有简谱 / 分数与附点；选项覆盖中文曲名、定弦名、
4 拍一小节、全量减字码（含 `null` 空位）、标时值。

前端那一遍钉的是桥接：`structureMark` 忘了塞进 payload 时，Rust 单测全绿，
导出的文本却少了〔少息〕——变异实测，前端两条黄金立刻红。

Rust 侧三条变异全被抓住：小节线判定 `>` 改 `>=`（红 2 条）、
不挂结构记号（红 1 条）、补位按字符数而非 UTF-16 码元（红 1 条）。

**第三条值得单独说**：`padEnd(4)` 数的是 **UTF-16 码元**，不是字符。
减字基本在 BMP 私用区，两种数法一样；但歌词里出现一个 emoji（代理对，
JS 算 2）就少补一格、上下错开。所以 `pad_cell` 按 `encode_utf16().count()`
补位，并且和 WAV 那次的 f64 一样——**黄金样例抓不到**（样例里没有星平面字符），
必须单独一条 `pads_by_utf16_code_units_not_chars`。

### 16.3 写的时候踩到的「JS falsy」坑

`grep` 出来的逻辑很简单，但 TS 里三处 `if (!x)` / `if (title || tuning)`
是 **falsy 判断**，空串也算「没有」：

- `if (!number) return "-"` —— 简谱号是 `""` 时要写 `-`，不是写空；
- `const head = ...; if (!head) return "-"` —— 减字码是 `""` 时同理；
- `if (title || tuning)` —— 标题传空串时不该输出一行 `#`。

Rust 里 `Option<String>` 只区分 `Some("")` 与 `None`，直接照搬会多出三种行为差异。
统一用 `.filter(|s| !s.is_empty())` 收敛成「空串 = 没有」。
这类差异**不会报错**，只会让某一行多一个空格或少一行，肉眼要盯很久。

### 16.4 一处有意行为变化：不再降级

迁移前引擎没起来时，文本导出会降级成「不带码的三行」——看起来是个体贴的设计。
但降级那条路里减字行会走 `jianziToText` 的降级拼接：`散乚七` 而不是 `散挑七`。
也就是说**降级出来的是一份内容错的文本**，用户当它是对的存下来、发给别人。

排版进核心之后没有第二条路可走，所以 `formatScoreAsText` 直接抛错，
`useScoreExport.exportText` 接住并提示「文本导出失败」。
工具栏的导出项在引擎加载期间本来就禁用，这条路几乎走不到。
顺带把 `formatScoreAsText` 里的 `try/catch` 也删了——核心的报错本来就是中文
且指明第几个音（「第 3 个音：时值名『三十二分』不在表里」），改写成
「文本导出失败」只会把定位信息丢掉。

### 16.5 覆盖率余量变薄（要留意）

`score-export.ts` 现在是 100 / 100 / 100 / 100，但它**从 130 行变成 40 行**，
分支总数净减；全局 branches 落在 **84.07%**（3530/4201），离闸门 84 只剩 0.07。
上一批做完是 84.14。

本轮为此补了 `use-score-export.test.ts` 5 条（文本导出的成功 / 核心拒绝、
空谱下 WAV 与 MIDI 不报错、MIDI 成功下载），这层之前一条测试都没有。
**下一批削分支的改动（比如再删一个 catch）要么同时补测试，要么先把闸门单独抬一次，
不要指望余量。**

### 16.6 验证

- Rust：`cargo test -p taiyin-core --lib` 416 条（score_text 占 8）；
  `clippy -D warnings`、`fmt --check` 干净。
- WASM：`just rebuild-probe-wasm` 重建三份产物 + 探针指纹（51 个导出），
  `verify-wasm` / `just verify-probe`（7 个校验器）全绿。
- 前端：**115 文件 / 1530 例全绿**，覆盖率 91.32 / 84.07 / 92.46 / 94.24。
  `tsc --noEmit`、`pnpm build`、eslint 干净。

### 16.7 批 2 只剩两件

`unsaved-guard`（脏标记，1/11）与 `score-concordance`（1/16，已部分走核心）。
前者 60 行纯布尔逻辑，后者要先看清哪一半还在 TS。做完批 2 就能整体销项。

---

## 17. 批 2 收尾：`unsaved-guard` 判定**不迁**，改成让类型系统管字段（2026-12-01）

批 2 只剩这一件。按前三件的路子本该把 `scoreFingerprint` 搬进 `crates/`，
但读完代码后判定**不该迁**，理由三条：

1. **没有第二个调用方需要同源。** MIDI / WAV / 文本导出迁，是因为产物要交给
   外部（播放器、编辑器、另一个人的电脑）读；指纹只在**同一个标签页的两次比较**
   之间有效，`savedFingerprint` 是内存里的 state、不落盘、不过接口。跨端共享
   指纹没有真实消费者，迁过去只是「为了整齐」。
2. **它是热路径的每帧操作。** `currentFingerprint` 挂在 `useMemo` 上，改一个音
   就重算一次。搬进核心意味着每次重新序列化整首谱、过一遍 JSON 边界再回来——
   从微秒级变成毫秒级，换来零收益。
3. **真正的风险不在实现语言里。** 这个模块出事的方式不是「两端算得不一样」，
   是「字段清单漏了一项」。Rust 侧同样要靠人写字段清单，搬过去一样会漏。

### 17.1 先抓到的那只虫

`structureMark` 是后加的（Batch 3 结构记号），加进 `JianziState` 时没人想起
指纹——元组里没有它。后果不是报错，是**静默丢修改**：

```
只把「少息」加到某个音上 → 指纹不变 → isDirty=false
→ 关页面不弹提示、载入别的谱直接覆盖 → 那一处记号没了
```

实测确认（当时指纹里两项逐字相同）：

```
PLAIN:  ["x","zhengdiao",[["5","",0,"四分",null,null,null,null,null,null,null,null,"",""]]]
MARKED: ["x","zhengdiao",[["5","",0,"四分",null,null,null,null,null,null,null,null,"",""]]]
```

`jianzipu-keyboard.tsx:438` 有独立的结构记号选择器，用户点得到，所以这条能真触发。

### 17.2 修法：把清单交给类型，不放宽到「补一项」

```ts
const JIANZI_FIELDS = { toneType: …, …, structureMark: …, stringNumber: … }
  satisfies Record<keyof JianziState, (s: JianziState) => unknown>;
```

`satisfies Record<keyof …>` 要求覆盖**每一个**键：以后给减字加字段而忘了加进指纹，
`tsc --noEmit` 直接报错。`NOTE_FIELDS` 同理，用
`Exclude<keyof NoteColumn, "id" | "jianzi" | "lyric" | "lianmei">` 排掉不走通用路径的四个。

顺序由对象字面量固定（仍然是「固定顺序元组」，不会因来源键序漂移）。

改完做变异验证两条路都堵死：

- 删掉 `structureMark` 那一行 → **运行时红 3 条**（结构记号变化、逐字段循环、列长 15）；
- 同一个变异下 `tsc` 报 `Property 'structureMark' is missing in type … but required in type 'Record<keyof JianziState, …>'`。

第二条才是这次的核心：**行为测试只能证明「当前字段都被覆盖」，类型约束证明「以后漏了会有人拦」。**

### 17.3 顺带补的三条测试

`SAMPLE: Record<keyof JianziState, string>` 把 9 个字段各给一个非空样本，
循环逐个改、逐个断言指纹必须变；再用 `FINGERPRINT_COLUMNS_PER_NOTE = 15`
（4 简谱 + 9 减字 + 歌词 + 联袂）钉住「没人偷偷从表里删项」。`SAMPLE` 本身也是
`Record<keyof …>`，加字段不补样本同样编译不过。

### 17.4 批 2 销项

| 模块 | 结论 | 位置 |
| --- | --- | --- |
| `midi-export` | 已迁 | `midi.rs`（`e73c8c8`） |
| `audio-export` WAV 编码 | 已迁 | `wav.rs`（`bef1476`） |
| `score-export` 排版 | 已迁 | `score_text.rs`（`1fc78ea`） |
| `score-concordance` | 早已迁完（`jianzi_signature` / `find_concordance` 在 `concordance.rs`，前端只剩拼 wire） | 无需动作 |
| `unsaved-guard` | **判定不迁**，改类型强制 + 修 `structureMark` 漏项 | `unsaved-guard.ts`（本节） |

下一批按表是**批 3**：`jianpu-parser`(2/22)、`jianzi-rapid`(2/49)、`lianmei`(2/21)、
`play-along`(1/25)、`practice-log`(3/23)、`practice-progress`(4/18)、`player`(5/24)。
**`unsaved-guard` 这次给批 3 留了一条教训**：迁之前先问「产物有没有跨端消费者」，
没有就别迁——同源的价值来自「有人要读这份产物」，不来自「用 Rust 写更整齐」。

### 17.5 验证

- 前端：**115 文件 / 1534 例全绿**，覆盖率 91.35 / 84.08 / 92.54 / 94.26（闸门 91/84/92/94）。
- `tsc --noEmit`、`pnpm build`、eslint 干净。未碰 `crates/**`，**不需要重建 WASM**。
- 变异：删掉 `structureMark` 那一行 → 运行时红 3 条 + `tsc` 报 `Property 'structureMark' is missing`。

**记一条本机坑**：这台机器上 `--pool=threads` 全量并行跑 114 个 jsdom 文件时，
`page-wiring` / `page.test` / `page-interactions` 里的几个 5 秒用例会随机超时。
判法不是「看它红就以为改坏了」，而是**stash 掉改动跑一遍基线**——本次基线同样红、
且是同一个用例；三个文件单独跑 103 条全过；同一份代码把 `--testTimeout` 放宽到 30s
就 115 文件全绿。结论：资源竞争导致的假红，CI 才是判据。

---

## 18. 批次表实况盘点（2026-12-01）

### 18.1 为什么现在盘一次

第 4 节的批次表是 11 月中旬排的。之后批 1～批 3 陆续做完，中间还插了
S2 同步桥接、字形闸门、可读性兜底，**表里的状态已经不能用来判断「还剩什么」**——
照它排期就会重做已经做完的模块（`jianpu-parser` / `player` / `lianmei` 都属于这种）。

盘点方法（零依赖、可复跑）：

```bash
cd apps/web/src/lib
for f in <模块列表>; do echo "$f $(wc -l < $f) $(grep -c 'getWasmSync()\.' $f)"; done
```

「核心调用数」= 文件里 `getWasmSync().xxx()` 的出现次数。0 不代表没迁干净，
也可能是这个模块**本来就不该迁**（见 18.3）。

### 18.2 实况

| 批 | 模块 | 行数 | 核心调用 | 状态 |
| --- | --- | --- | --- | --- |
| 1 | `metronome` | 32 | 0 | **不迁**：`%` 判强拍、加法推拍点、越界判 null，三处各两三行。跨一次 JSON 边界比算本身慢两个数量级 |
| 1 | `duration-drag` | 97 | 0 | **不迁**：拖拽像素阈值与阶梯吸附是交互手感，只有网页这一端有拖拽 |
| 1 | `score-bars` | 125 | 2 | 已迁 |
| 1 | `qin-board` | 188 | 2 | 已迁 |
| 1 | `qin-fingering` | 123 | 0 | **部分**：`HUI_TICKS` 由 `huiFraction` 派生（不另抄表），模型层留前端——它产出的是给一张 SVG 用的形状，无跨端消费者 |
| 1 | `pinyin-dict` | 65 | 1 | 已迁 |
| 2 | `midi-export` | 105 | 1 | 已迁（第 14 节） |
| 2 | `audio-export` | 146 | 1 | WAV 编码已迁（第 15 节），渲染与下载留前端 |
| 2 | `score-export` | 102 | 1 | 已迁（第 16 节） |
| 2 | `unsaved-guard` | 94 | 0 | **判定不迁**（第 17 节），改类型强制 |
| 2 | `score-concordance` | 146 | 2 | 早已迁完（`concordance.rs`） |
| 3 | `jianpu-parser` | 141 | 1 | 已迁（`jianpu_parse.rs`） |
| 3 | `jianzi-rapid` | 217 | 2 | 已迁（`jianzi_rapid.rs`） |
| 3 | `lianmei` | 271 | 5 | 已迁（`lianmei.rs`） |
| 3 | `play-along` | 244 | 2 | 已迁（`play_along.rs`） |
| 3 | `practice-log` | 416 | 0 | **不迁**（见 18.3） |
| 3 | `practice-progress` | 189 | 0 | **不迁**（见 18.3） |
| 3 | `player` | 212 | 2 | 已迁（`playback.rs`） |
| 4 | `jianzi-explain` | 231 | 6 | 已迁（`explain.rs`） |
| 4 | `jianzi-pitch` | 257 | 1 | 部分：音高查询走核心（`pitch.rs`），徽分换算留前端（图形与频率要在同一处取 p，见该文件头注释） |
| 4 | `concert-pitch` | 74 | 0 | **不迁**：一个夹取范围 + `localStorage` 订阅，纯浏览器状态 |
| 4 | `tuning` | 219 | 0 | **不迁**：数据表 + 订阅。六种定弦的**数据**由 `verify-tuning-contract.mjs` 11 项钉住四份同源，搬进核心只是把「四份靠闸门」换成「两份靠闸门」 |
| 4 | `jianzi` | 259 | 2 | 部分：文本互转走核心（`jianzi_text.rs`），状态构造 / 完整性判定留前端 |

**据此，批次表里「待迁」的项已经清零。** 剩下的都是 18.3 那几类，不是排期问题。

### 18.3 判「不迁」的三条标准（第 17 节立的，这里补齐其余几项）

1. **产物有没有跨端消费者。** MIDI / WAV / 文本导出迁，是因为字节要交给外部的播放器、
   编辑器、另一个人的电脑；`practice-log` / `practice-progress` 存本机 `localStorage`，
   是「这台设备上的私人练功备忘」，没有任何一端会去读另一端写的这份数据。
   跨端共享一种**只有自己读的**指纹 / 进度，收益是零。
2. **它在不在每帧路径上。** `metronome` 的三个函数、`unsaved-guard` 的指纹、
   `qin-fingering` 的模型都是每次交互 / 每次渲染要算的；搬进核心意味着每次
   序列化一趟再过边界，微秒变毫秒。
3. **风险在不在实现语言里。** `tuning` 的真实风险是「六份名单漂了」，而那已经由
   闸门管住；`practice-log` 的真实风险是「本周从周一算还是周日算」这种**口径**，
   各端抄一份才会漂——但当前只有一端，先记下来，等多端同步真做了再说。

`practice-log` 里 `localDateKey` / `weekRange` / `streakDays` 这一组**是口径不是工具**：
周起始、跨月、连续天数断在哪，任何一端读同一份记录都得给同一答案。现在的处理是
**留一条待办而不是硬迁**——迁它需要日历算术，要么引 `chrono`（WASM 体积 +），
要么把「今天是周几」从前端传进去（那等于把一半逻辑留在前端）。等真要做多端同步时
按当时的取舍决定，不为了「批次表清零」先塞一个半吊子实现。

### 18.4 阶段 3 也已经做完，正文那句「待做」过时了

第 4 节阶段 3 写着「去掉 `taiyin-wasm.ts:16-26` 手写 `WasmModule`」。实际早已改成：

```ts
type WasmModule = Omit<typeof import("@/wasm/taiyin_core"), "default" | "initSync">;
```

`describePhrases` / `describeArrangement` 也已经在 `describe.rs`
（`taiyin-wasm.ts` 里只剩拼 wire 的两行）。表里那一行已就地标注销项，
避免下一个人再排一次期。

### 18.5 那么下一步是什么

迁移这条线**不再产出收益**了。真实缺口回到 `docs/overview.md` 第五节那几条：
真实用户 0、小程序未真机未发布、字形覆盖窄（偏宽 5 个 + 掐拂历 12 条连字）、
独立域名。这些都不是「再迁一个模块」能解决的。

代码侧还剩两件小的、值得做的：第 19 节的弦序单一来源（已做）；
以及 §18.3 留的 `practice-log` 口径待办（2026-12-03 已做，见第 20 节）。

---

## 19. 弦序汉字收敛为单一来源（2026-12-01）

`"一二三四五六七"` 在前端有 **4 份**，写法都是 `indexOf(x) + 1` 或 `[i]`：

| 位置 | 用途 |
| --- | --- |
| `jianzi-pitch.ts::toWireQuery` | 送核心的音高查询（`stringNumber: 1..7`） |
| `player.ts::jianziToWire` | 送核心的排期 / MIDI 输入 |
| `tuning.ts::openStringMidi` | 空弦音高 |
| `tuning.ts::nearestString` | 调音器认弦的显示文字 |
| `tuner-panel.tsx` | 调音器七根弦的标签 |

写法一模一样，所以**看不出是重复**——四份都「对」，直到有一处把下标改成 0 起、
或表里多一个字。后果不是报错：「散挑三」被算成二弦或四弦，音高差一个四度，
页面照常出声、导出的谱照常能存。

现在 `tuning.ts` 里只有一份 `STRING_TOKENS`，配两个方向的换算：

```ts
export const STRING_TOKENS = "一二三四五六七";        // 下标 0 = 一弦
export function parseStringNumber(token): number | null   // 「三」→ 3
export function formatStringNumber(ordinal): string | null // 3 → 「三」
```

放在 `tuning.ts` 而不是新开文件：定弦本来就是「七根弦各自的音高」，弦序汉字属于
同一个域；且该文件当前无 import，不会引入循环（`jianzi-pitch` → `tuning` 是既有方向）。

两个函数都返回 `null` 而不是 0 或 1：调用方要么明确处理「没这根弦」，
要么用 `?? 0` 显式选择兜底——`openStringMidi("八")` 返回 `null` 而不是
「默默当成一弦」。

测试（`tuning.test.ts` 新增 4 条）：1..7 双向映射、往返一致、空值 / 空串 /
不认识的字都返回 null、越界序号（0 / 8 / 1.5 / NaN）返回 null。

变异验证：把 `parseStringNumber` 改成返回 0 起下标 → **19 条测试红**
（不只是新加的 4 条，`player` 的音高与排期断言也一起红，说明这几处确实被同一条路串着）。

验证：相关 7 个测试文件 128 条全过；全量 **115 文件 / 1538 例**，
覆盖率 91.35 / 84.07 / 92.55 / 94.27；`tsc --noEmit`、eslint、`pnpm build` 干净。
未碰 `crates/**`，不需要重建 WASM。

---

## 20. 批 3 收尾：`practice-log` 口径归位核心（2026-12-03）

§18.3 把这一组判成「不迁」，给了两条理由：只有前端一端读这份记录；迁它要么引
`chrono`（WASM 体积 +），要么把「今天是周几」从前端传进去（那等于一半逻辑还留在前端）。

**第二条是个假二选一。** 第三个选项是把公历换算本身写下来：Howard Hinnant 的
`days_from_civil` / `civil_from_days` 是四十行纯整数除法，无依赖、无分配、不碰时区。

### 20.1 为什么改判

1. **口径真的漂过一次。** 迁之前面板里算「上次练是几天前」写的是
   `(today - last) / 86400e3`。本机不实行夏令时，所以它「一直是对的」——但在实行夏令时
   的时区，换季那天的差是 23 或 25 小时，`Math.floor` 会少算一天；记录里带时分秒时更直接。
   这种 bug 不抛异常、只是某个数差一，靠人眼发现不了。**口径只能有一处实现。**
2. **它不是工具，是口径。** 周起始、跨月、连续天数断在哪、日条带的窗口——
   任何一端读同一份记录都得给同一答案。这类东西留在前端，等于把「同义」的保证
   交给「各端自觉」。
3. **时区仍然在 JS。** `localDateKey` 不迁：`Date` → 本地年月日是**浏览器的事实**
   （东八区晚上八点，UTC 已经算第二天）。核心只吃 `YYYY-MM-DD` 字符串，永不知道
   时区是什么。这条边界比「全迁」更值钱——迁了它就得把时区数据库带进 WASM。

### 20.2 迁走的东西

新模块 `crates/taiyin-core/src/practice_log.rs`（704 行，其中 17 个单测）：

| 核心函数 | 顶掉的 TS | 口径要点 |
| --- | --- | --- |
| `parse_date_key` | — | 严格校验 `2026-02-30`：`new Date()` 会把它悄悄滚成 3 月 2 日，**那是另一个日期** |
| `week_range` | `weekRange` | 周一起算（琴课/练习周报的中文习惯） |
| `month_range` | `monthRange` | 首末日本身，闰年二月 29 天 |
| `summarize` | `summarize` | 闭区间；空串端点 `""` 与任何日期比较都不匹配 → 零条 |
| `streak_days` | `streakDays` | 今天还没练时从**昨天**往回数（否则早上打开看到「连续 0 天」，把之前全抹掉） |
| `recent_days` | `recentDays` | 逐日条带，没有记录的日子也要占位 `seconds: 0` |
| `last_practice_gap_days` | 面板内联的毫秒差 | `0` = 今天练过，`null` = 还没练过 |

桥接：`wasm.rs` 加 6 个 `practice_*_json` 导出（`practice_week_range` /
`practice_month_range` / `practice_summarize` / `practice_streak_days` /
`practice_recent_days` / `practice_last_gap_days`），`lib.rs` 加 `pub mod practice_log;`。

`apps/web/src/lib/practice-log.ts` 从 416 行变成 458 行（**反而长了一点**：
口径那 90 行换成了一道 `CORE` 类型化门面 + 三个字段的 wire，`tsc` 能拦住名字写错；
剩下的仍是 IndexedDB 存储层，那部分一行没动）。

### 20.3 有意留守的东西

| 留着的 | 为什么 |
| --- | --- |
| `localDateKey` | 时区是浏览器的事实，不是领域规则（见 20.1 第 3 条） |
| `formatDuration` | 中文文案 + 每行渲染都调一次；跨一次 JSON 边界比拼字符串慢两个数量级（§18.3 标准 2） |
| IndexedDB 存储 | 本机私有数据，没有跨端消费者（§18.3 标准 1 依然成立） |
| `callCore` 的降级 | 引擎没起来 / 核心回 `{"error":…}` / 载荷不对，一律 `null` 再回落成空窗口。面板在静态导出的 HTML 里也会渲染，它不该在那一刻炸 |

### 20.4 等价性怎么证明的（先证明，再删旧码）

写了一个**临时**对拍脚本：拿旧 TS 实现当预言机，对 Rust 逐字节比。

- `localDateKey` / `weekRange` / `monthRange`：**1,461 天 × 2 种窗口**（2023-01-01 起的
  四年，含两个闰年、多个跨年周），全等；
- `streakDays` / `recentDays` / `lastPracticeGapDays` / `summarize`：4 组种子记录
  （空表、只有今天、昨天断、跨月连续 9 天）× 每天一个「今天」，全等。

证明完之后**删掉了那个对拍文件**：它的预言机已经不存在了，留着只会变成一份永远
照着自己实现的镜子（参照 §18 的教训：留着的「刻意副本」和「忘记删的重复」长得一样）。

### 20.5 迁移顺手抓到的真 bug（本次最值钱的部分）

浏览器实测：`/practice-log` 水合后**一个格子都没有**，14 根 3px 空条永远停在那里。

根因不在 Rust，在新写的门控。原来的写法是「挂载了就算」：

```tsx
const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);
const summary = useMemo(() => mounted ? summarize(...) : EMPTY_SUMMARY, [entries, tab, today, mounted]);
```

`initWasmSync()` 是异步的，挂载那一刻引擎通常还在编译。于是：首帧算出 `EMPTY_SUMMARY`，
而 `mounted` 之后再没变过 → `useMemo` 的依赖没变 → **不会重算**。UI 忠实地显示了一次
「没算」并把它缓存到了永远。

**测试为什么没拦**：`beforeAll(loadRealWasm)` 是 `await initWasmSync()`，测试里引擎在
**第一次渲染之前**就已经 ready——那个异步窗口在 jsdom 里根本不存在。这条只能靠真浏览器。

修法：门控改成订阅引擎状态，`ready = wasmState === "ready"`。引擎不可能在服务端就绪
（`initWasmSync` 碰到 `window === undefined` 直接返回），所以它顺带就是「已挂载」。
顺带修掉第二个：月份标签原来把 `today.getMonth()` 烘进了静态 HTML——静态导出（`output: "export"`）
在构建时就预渲染了这一页，用户三天后打开看到的是**打包那个月**。现在 `month` 只在
ready 之后渲染，条带则先铺 14 根中性占位条（`PLACEHOLDER_CELLS`）：既不闪，也不把
「还没算」画成「一天都没练」。

护栏：`practice-log-panel-states.test.tsx` 替身 `useWasmInit`，钉住 idle / error 两个
降级外观（14 根占位条、月份留空、「引擎加载失败：…请刷新页面重试」）。

### 20.6 验收

| 项 | 结果 |
| --- | --- |
| Rust 单测 | `cargo test --lib practice_log` **17 passed** |
| WASM | 重建三份产物（`apps/web/wasm`、`apps/web/public/wasm`、`crates/taiyin-core/pkg`）+ `wasm-manifest.json`；探针胶水 **57 个导出** |
| 前端单测 | 全量 **125 文件 / 1645 例** |
| 覆盖率 | **91.6 / 84.26 / 92.82 / 94.41**（阈值 91/84/92/94） |
| 静态导出抽查 | `/practice-log` 的 HTML 里 `data-day` **0 个**、3px 占位条 **14 根**、没有烘进去的 `MM-DD`、没有月份标签 |
| 真浏览器 | 14 个格子，末日 `2026-12-03`；填表点「记一笔」→ 当日格 `data-seconds="600"` 高亮、「今天练过」、汇总 `10 分钟 / 1 天 / 1 天` |
| 其它闸门 | `just verify-contracts`、`verify-visual`（`--url`）、`audit-readability --base`（20/20，最低 4.66）、`verify-layout-budget/geometry --url`、`rebuild-probe-wasm`、`verify-probe`、`check-types-fresh` 全绿 |

**顺带还的债（诚实记账）**：这一批的覆盖率一度从 91.5 掉到 91.24 / 83.66 / 92.33 / 94.09——
不是 `practice-log` 的锅，是前一轮动效层新增的 `layout.tsx`（0%）、`ink-tap-layer.tsx`（0%）、
`runtime-boot.tsx`（0%）、`reveal.tsx`（56%）、`feedback-dialog.tsx`（41%）从没被测过。
按 `CLAUDE.md`「阈值不许降」补了 5 个测试文件（`layout` / `ink-tap-layer` / `runtime-boot` /
`reveal` / `jianzi-anatomy` + 反馈弹窗扩到 18 条），关键护栏逐条用变异验证过会红
（触屏不跟动、未布局不跟动、悬停与键盘焦点、错误提示、月份留空、`callCore` 的错误拦截）。

**还剩什么**：到这一节为止，`docs/rust-migration-phase0.md` 里记录的代码侧待办**清零**。
下一批如果还要往核心搬，得先回答「它有没有跨端消费者 / 在不在每帧路径上 / 风险在不在
实现语言里」（§18.3 三条），而不是按「前端越薄越好」硬推。

## 21. 批 3 续：`practice-progress` 档位口径归位核心（2026-12-03）

§20.6 刚写下「待办清零」，这一节又动了刀，所以先说清楚它**不是新需求**：§20 把练琴记录的
日历口径搬走了，却把**同一个面板的另一半口径**（每句练到第几档）留在了 TS。
结果是这张卡片上一半的数字由 Rust 算、一半由 JS 算——两个来源各自都对，合起来没人能保证同源。

按 §18.3 三条自查，它不该沿用「待办清零」的结论：

| 问题 | 回答 |
| --- | --- |
| 跨端消费者 | 现在只有网页一端。**这一条不成立**，不为它编理由 |
| 在不在每帧路径上 | 不在。全部由点击、一遍走完、判定通过这些**事件**触发；`stickingPoints` 只在 `useMemo` 里按状态变化重算，与已走 WASM 的句界同频 |
| 风险在不在实现语言里 | **在**。旧数据里的 0.75×、「0 档」在 JS 里是 falsy、`recordTempo` 要保住对象引用让 React 跳过重渲染——这三处全是语言细节，抄第二份必然分叉 |

### 21.1 迁走的东西

新模块 `crates/taiyin-core/src/practice_progress.rs`（550 行，其中 18 个单测），
`wasm.rs` 加 10 个小导出（`practice_tempo_ladder` / `_is_cleared` / `_next_tempo` /
`_nearest_tempo` / `_score_progress_key` / `_record_tempo` / `_join_tempo` /
`_cleared_count` / `_next_uncleared_index` / `_sticking_points`）。

| 核心函数 | 顶掉的 TS | 口径要点 |
| --- | --- | --- |
| `TEMPO_LADDER` | 同名常量 | 等距 0.1；判定一律读核心，TS 那份只用来铺按钮 |
| `is_cleared` | `isCleared` | `>= 1 - 1e-6`；`NaN` 不满足 `>=`，与 JS 一致 |
| `next_tempo` | `nextTempo` | **第一个严格更大的档位**，不是下标 +1：旧数据 0.75 → 0.8，不能退回 0.7 |
| `nearest_tempo` | `nearestTempo` | 吸附到最近档；`0.65` 的实际落点见 21.2① |
| `score_progress_key` | `scoreProgressKey` | `id\|曲名\|音数`，曲名两端空格不计；降级时是**空串** |
| `record_tempo` | `recordTempo` | 只升不降；返回 `Option`，`None` 让薄壳保住原对象引用 |
| `join_tempo` | `joinTempo` | 取两句里更慢的；0（没练过）按手选档位算 |
| `cleared_count` / `next_uncleared_index` | 同名 | 未记过的句子按 0 处理 |
| `sticking_points` | `stickingPoints` | 练过、未到原速；档位升序、同档按谱面顺序；`limit <= 0` 不限制 |

`apps/web/src/lib/practice-progress.ts` 从 189 行变成 246 行（**又长了一点**）：
口径换成一道 `CORE` 类型化门面 + `callCore`，剩下的仍是 `localStorage` 那一层，一行没动。

### 21.2 迁移中撞到的三件事

① **「等距」在浮点上不存在。** `nearestTempo(0.65)` 看着该落 0.6，实际落 0.7：
`0.7 - 0.65 = 0.04999999999999993`，`0.65 - 0.6 = 0.050000000000000044`。
Rust 与 JS 在这一点上**行为完全相同**，所以断言写的是「等于核心的行为」，
注释也写明「不是这里新换的规矩」——把注释写成「等距取更慢那档」会是句漂亮但不真的话。

② **`serde_json::json!` 的键序是字典序，不是书写序。** `{"changed":true,"best":0.9}`
实际输出成 `{"best":0.9,"changed":true}`。桥接测试因此改用 `Value` 比较而不是比字符串：
调用方一律 `JSON.parse`，键序本来就不是契约，比字符串等于把一个不存在的承诺钉进测试。

③ **薄壳的降级把失败变得安静，连测试都会被它骗。** 见 L-043：
测试里那行 `const KEY = scoreProgressKey(...)` 写在**模块级**，执行时引擎还没起来，
拿到降级值 `""`；于是「存进去能读回来」「内容坏了当没练过」全部写到同一个空键上，
彼此覆盖、各自绿。修法是把 KEY 挪进 `beforeAll` 并断言非空。

### 21.3 降级方向：一律朝「没练过」退化

`practice-log` 的降级可以「返回空」因为空是真值（SSR 时记录确实读不到）。
这里不行——面板在，用户在看，每个函数都得选一个方向。选法是同一个：

| 函数 | 降级值 | 为什么是这个方向 |
| --- | --- | --- |
| `isCleared` | `false` | 不凭空画出「已到原速」的朱砂线 |
| `nextTempo` | `null` | 按钮变不可点，好过按一个跳错方向的档 |
| `nearestTempo` | 原样返回 | 吸附只是修饰，不自作主张抬档 |
| `scoreProgressKey` | `""` | 空键从来没被写过，读回 `{}`；换成 `local\|\|0` 会让这份谱读到**另一份谱**的成绩 |
| `recordTempo` | 原引用 | 不覆盖已有记录，也不引发重渲染 |
| `joinTempo` | 手选档位 | 那是人刚刚亲手拨上去的 |
| `clearedCount` | `0` | 少报成绩，不多报 |
| `nextUnclearedIndex` | `0`（有句子时） | 让人从开头再走一遍，而不是说「全过了，没什么可练」 |
| `stickingPoints` | `[]` | 编不出理由的「卡点」没有可用价值 |

一句话：**整套 UI 的风险不是「少报」，是「假报」。**

### 21.4 档梯仍是两份，但有一行对照

`TEMPO_LADDER` 留在 TS 是没法避免的：它在 `TEMPO_LADDER.map(...)` 里铺按钮，
静态导出预渲染那一帧也必须拿得到值——从 WASM 读意味着 SSR 直接崩。
所以保留两份，另加一条真值对照：

```ts
expect(coreTempoLadder()).toEqual([...TEMPO_LADDER]);
```

它补的是「等距 0.1」那条断言的漏：只比间距的话，整条表往上挪 0.1 也照样绿。
`coreTempoLadder()` 在引擎未就绪时返回 `null` 而不是 `[]`，就是为了让这条断言**红得起来**。

### 21.5 验收

| 项 | 结果 |
| --- | --- |
| Rust 单测 | `cargo test --lib practice_progress` **18 passed**；全 crate **451 passed** |
| WASM | 重建三份产物 + `wasm-manifest.json`（源码 30 个文件）；探针胶水 **67 个导出** |
| 前端单测 | 全量 **125 文件 / 1652 例**（迁移前 1645） |
| 覆盖率 | **94.49 / 91.6 / 84.23 / 92.86**（阈值 94/91/84/92；分支比 §20.6 的 84.26 低 0.03，来自薄壳新增的降级分支） |
| 其它闸门 | `cargo fmt --check`、`clippy -D warnings`、`tsc --noEmit`、`eslint --max-warnings 0`、`just verify-contracts`（Agent 文档 / 对外数字）、`verify-wasm-fresh`、`verify-wasm` 全绿 |

### 21.6 边界

- `readProgress` / `writeProgress` **不迁**：直接摸 `localStorage`，是浏览器事实不是口径，
  与「时区留在 JS」同一条边界。
- `TEMPO_LADDER` 留在 TS（见 21.4），靠一行对照而不是靠人记得。
- 这一批**没有**降低任何阈值、没有加 `#[allow]`、没有 `catch` 掉新增的异常路径。
- 迁移前先把 18 条 vitest 用例跑成基线；迁移后 Rust 侧 18 条 + 前端 25 条（原 18 条 +
  档梯对照 1 条 + 降级契约 6 条），不是「换了个地方重写一遍」。
