# 更新日志

## [Unreleased]

### MusicXML 移调谱号八度移位不静默忽略（2026-12-27）

- 改造前实测（真实 WASM）：`<clef-octave-change>-1</clef-octave-change>`、`1`、`abc`、空值与
  自闭合写法全部 `ok:true`、`fatal:null`，发声音高一律读成记谱的 MIDI 65——旧适配器没看见
  移调谱号，次中音高音谱号会让整段音高静默差八度。
- 核心：`musicxml.rs` 在 `end()` 新增 `clef-octave-change` 分支——`0` / `+0` / `-0`（不移位）
  放行；非零（如 `-1`）整份拒绝为 `clef_octave_change`，文案点明原始移位值且「不按未移位音高
  静默读入」；非整数/空/自闭合整份拒绝为 `invalid_clef_octave_change`（不按 0 猜）。同时把
  `clef-octave-change` 加入 `Event::Empty` 路由，自闭合写法走同一校验。单测 27 → 28。
- 闸门：`verify-musicxml.mjs` 夹具 30 → 31（新增 `g25_clef_octave_change`）；旧 WASM 跑新闸门
  1 条红，独立 `CARGO_TARGET_DIR` 重建后 31/31 绿。真实源码变异 4 组（停用分支 / 坏值放行 /
  零值误拒 / 删 Empty 路由）全红，真实备份 `cmp` 还原后绿。
- WASM 重建：`just rebuild-probe-wasm`（860,011 → 860,562 B，sha256 `2edbcd7be3c2…`，三份产物
  一致），导出面仍 78、体积预算内、探针 7 个校验器通过；共享 target 会复用旧产物，改用隔离
  target 后新行为生效。
- 全量验证：`just ci` 全绿（Rust **812 passed**、前端 144 文件 / **1935 passed**、
  `verify-ime-render` 111/111 一致）；`just verify-contracts` 全绿；
  `node scripts/verify-musicxml.mjs` 31/31。
- 文档同步：`docs/notation-import.md`、`docs/architecture/borrowings.md`（四之五）、
  `justfile`、CI step 名、`scripts/verify-gate-coverage.mjs`；素材见
  `docs/articles/material/2026-12-27-MusicXML移调谱号八度移位不静默忽略.md`。

### MusicXML 压缩记谱不静默忽略（2026-12-27）

- 改造前实测（真实 WASM）：`<measure-style>` 里的 `<multiple-rest>8</multiple-rest>`、
  `<measure-repeat type="start">1</measure-repeat>`、`<beat-repeat type="start">1</beat-repeat>`、
  自闭合与配对的 `<slash>` 全部 `ok:true`，被静默读成一小节普通休止/音符。
- 核心：`musicxml.rs` 在 `start()` 显式拒绝 `<measure-style>` 的压缩记谱子元素——
  `<multiple-rest>` 判 `multiple_rest`（不把多小节休止压成一小节）、`<measure-repeat>` 判
  `measure_repeat`（不按单小节读入）、`<beat-repeat>` 判 `beat_repeat`（不按单拍读入）、
  `<slash>` 判 `slash_notation`（没有具体音高，不猜测读入）；配对与自闭合写法统一走同一校验，
  整份拒绝并带 `location: measure N`。单测 26 → 27。
- 闸门：`verify-musicxml.mjs` 夹具 26 → 30（新增 `g21_multiple_rest` / `g22_measure_repeat` /
  `g23_beat_repeat` / `g24_slash_notation`）；旧 WASM 跑新闸门 4 条红，重建后 30/30 绿。
  真实源码变异 4 组（逐条删掉四个拒绝分支）全红，源码 `cmp` 还原后 27/27 绿。
- WASM 重建：`just rebuild-probe-wasm`（859,306 → 860,011 B，sha256 `87a6b27f1ba4…`，
  三份产物一致），导出面仍 78、体积预算内、探针 7 个校验器通过。
- 全量验证：`just ci` 全绿（Rust **811 passed**、前端 144 文件 / **1935 passed**、
  `verify-ime-render` 111/111 一致）；`just verify-contracts` 全绿；
  `node scripts/verify-musicxml.mjs` 30/30。
- 文档同步：`docs/notation-import.md`、`docs/architecture/borrowings.md`（四之五）、
  `justfile`、CI step 名、`scripts/verify-gate-coverage.mjs`；素材见
  `docs/articles/material/2026-12-27-MusicXML压缩记谱不静默忽略.md`。

### MusicXML 拍号、导航与结构记号不静默忽略（2026-12-27）

- 改造前实测（真实 WASM）：`<beats>abc</beats>` 产出 `timeSignature:"abc/4"`；
  缺 `<beats>`/`<beat-type>`、空 `<time></time>`、自闭合 `<time/>` 都按 `timeSignature:null`
  照单收；第二小节缺 beats 继承上一小节旧值变成 `3/8`；3/4 → 4/4 取最后一个拍号 `4/4`；
  `<beats>3+2</beats>` 产出 `3+2/8`；元素 `<ending>`/`<segno>`/`<coda>` 与
  `<sound fine/segno/coda>` 全 `ok:true`；声明 `<staves>2</staves>`（音符只写 staff 1）
  `ok:true`；`<octave-shift>` 不改变音高静默读入；`<cue/>` 提示音符被当作正常发声音符。
- 核心：`musicxml.rs` 收严拍号与结构记号：
  - 每个 `<time>` 在 start 重置 beats/beat-type，end 用 `take()` 消费，旧值不串到下一拍号；
  - `<beats>` / `<beat-type>` 必须为正整数，`abc`、`3+2`、`4.0`、`0` 判
    `invalid_time_signature`（不按 4/4 猜、不取最后一个拍号）；缺任一项、空/自闭合
    `<time/>`、自闭合 `<beats/>` 等判 `missing_time_signature`；重复同一拍号放行，
    拍号中途变化判 `time_change`；`<senza-misura/>`、一个 `<time>` 多个 `<beats>`/
    `<beat-type>`、嵌套 `<time>`/`<interchangeable>` 判 `unsupported_time_signature`；
  - 元素 `<ending>`/`<segno>`/`<coda>` 与 `<sound>` 的 `fine`/`segno`/`coda` 属性
    （值非 `"no"`）统一判 `repeat_or_jump`（`fine="no"` 与 `tempo="120"` 仍放行）；
  - `<staves>` 为 1 放行、大于 1 判 `multiple_staves`（即使音符只写 staff 1），
    非正整数/空/自闭合判 `invalid_staves`（不按 1 猜）；
  - `<octave-shift>` 判 `octave_shift`（不按未移位音高静默读入），`<cue/>` 判 `cue_note`
    （不当作正常发声音符）；
  - `Event::Empty` 路由加入 `time` / `beats` / `beat-type` / `staves`，自闭合写法走同一校验。
  单测 22 → 26。
- 闸门：`verify-musicxml.mjs` 夹具 19 → 26（新增 `g14_invalid_time_signature` /
  `g15_missing_time_beats` / `g16_time_change` / `g17_multiple_staves` /
  `g18_jump_mark` / `g19_octave_shift` / `g20_cue_note`）；旧 WASM 跑新闸门 7 条红，
  重建后 26/26 绿。真实源码变异 8 组（拍号值清理 / 中途换拍 / 拍号解析 / 导航元素 /
  sound 导航属性 / staves 分支 / octave-shift+cue / 自闭合路由）均红，还原后 26/26 绿
  （另两次单删 reset、单删 take 因两层互为兜底呈等价绿，已如实记入素材）。
- WASM 重建：`just rebuild-probe-wasm`（856,841 → 859,306 B，sha256 `91c0b5ba0036…`，
  三份产物一致），导出面仍 78、体积预算内、探针 7 个校验器通过。
- 全量验证：`just ci` 全绿（Rust **810 passed**、前端 144 文件 / **1935 passed**、
  `verify-ime-render` 111/111 一致，1 条字尾吟猱溢宽已豁免）；`just verify-contracts`
  全绿；`node scripts/verify-musicxml.mjs` 26/26。
- 文档同步：`docs/notation-import.md`、`docs/architecture/borrowings.md`（四之五）、
  `justfile`、CI step 名、`scripts/verify-gate-coverage.mjs`；素材见
  `docs/articles/material/2026-12-27-MusicXML拍号导航与八度移位不静默忽略.md`。

### MusicXML 音名/八度/时值文本不静默截断与越界（2026-12-27）

- 改造前实测（真实 WASM）：`<step>CD</step>` 被 `chars().next()` 截成 C（`ok:true, pitches:[60]`）；
  `<octave>20</octave>` / `-5` 照单全收成 MIDI 252 / -48；坏 `<octave>` / `<step>` 被误报成
  `missing_pitch`，坏 `<duration>abc</duration>` / `8.0` 被误报成 `missing_duration`。
- 核心：`musicxml.rs` 严格解析音名/八度/时值文本：`<step>` 必须是单个大写
  C/D/E/F/G/A/B（`H`/小写/多字符 `CD`/空/自闭合）否则判 `invalid_step`（不按首字母猜）；
  `<octave>` 非整数判 `invalid_octave`（不按 4 猜）；折算 MIDI 用 checked 运算并限定
  0–127（`octave 20 → 252` / `-5 → -48` / `i32::MAX` 溢出）判 `pitch_out_of_range`
  （不截断到边界音，MIDI 0/127 边界仍可用）；`<duration>` 非非负整数（`abc`、`8.0`、`-4`、
  空）判 `invalid_duration`（不按缺失处理、不按四分默认补）；Empty 事件里的 `<step/>` /
  `<octave/>` / `<duration/>` 也走同一收尾。单测 20 → 22。
- 闸门：`verify-musicxml.mjs` 夹具 15 → 19（新增 `g10_invalid_duration` /
  `g11_invalid_octave` / `g12_pitch_out_of_range` / `g13_invalid_step`，文案断言含原值与
  「不按…猜 / 不截断」）；旧 WASM 跑新闸门 4 条红，重建后 19/19 绿；真实源码变异 5 组
  （step / octave / MIDI 范围 / duration / 自闭合路由）均红，还原后 22/22 绿。
- WASM 重建：`just rebuild-probe-wasm`（855,477 → 856,841 B，sha256 `0ddf4cc72cf6…`），
  导出面仍 78、体积预算内、探针 7 个校验器通过。
- 全量验证：`just ci` 全绿（Rust **806 passed**、前端 144 文件 / **1935 passed**、
  `verify-ime-render` 111/111 一致，healthy 110 / overflow 1 豁免）；`just verify-contracts`
  全绿；`node scripts/verify-musicxml.mjs` 19/19。
- 文档同步：`docs/notation-import.md`、`docs/architecture/borrowings.md`（四之五）、
  `justfile`、CI step 名；素材见
  `docs/articles/material/2026-12-27-MusicXML音名八度越界不静默截断.md`。

### MusicXML 音高/调号元数据不静默回落（2026-12-27）

- 改造前实测（真实 WASM）：`<alter>0.5</alter>` / `<alter>-1.0</alter>` / `<alter>abc</alter>`
  都被读成 `alter=0, midi=60`；坏/缺 `<fifths>` 或非传统 `<key-step>/<key-alter>` 静默按
  `fifths=0` 读入；第二小节 `<divisions>oops</divisions>` 静默沿用旧值 8；非自闭合
  `<sound dacapo="yes"></sound>` 静默放行。
- 核心：`musicxml.rs` 严格解析元数据：`parse_alter` 接受整数小数（`-1.0` → -1），
  非数字/空判 `invalid_alter`、非整数半音（微分音）判 `unsupported_alter`；`<fifths>`
  非整数判 `invalid_key_signature`、`<key>` 缺 `<fifths>` 判 `missing_fifths`、非传统
  调号判 `non_traditional_key`；非法/零 `<divisions>` 判 `invalid_divisions`（不沿用旧值、
  不按默认 1 猜）；`<sound>` 导航属性在 Start 与 Empty 两种写法下都判 `repeat_or_jump`；
  Empty 事件里的 `<key/>` / `<fifths/>` / `<alter/>` / `<divisions/>` 也走同一收尾。单测 17 → 20。
- 闸门：`verify-musicxml.mjs` 夹具 13 → 15（新增 `g8_fractional_alter` / `g9_invalid_key`，
  文案断言含原值与「不按…猜」）；旧 WASM 跑新闸门 2 条红，重建后 15/15 绿；真实源码变异
  5 组（alter / fifths / key 结构 / divisions / 非自闭合 sound）均红，还原后 20/20 绿。
- WASM 重建：`just rebuild-probe-wasm`（853,642 → 855,477 B，sha256 `d237524edbfb…`），
  导出面仍 78、体积预算内、探针 7 个校验器通过。
- 全量验证：`just ci` 全绿（Rust **804 passed**、前端 144 文件 / **1935 passed**、
  `verify-ime-render` 111/111 一致，healthy 110 / overflow 1 豁免）；`just verify-contracts`
  全绿；`node scripts/verify-musicxml.mjs` 15/15。
- 文档同步：`docs/notation-import.md`、`docs/architecture/borrowings.md`（四之五）、
  `justfile`、CI step 名；素材见
  `docs/articles/material/2026-12-27-MusicXML音高调号不静默回落.md`。

### MusicXML 时值不静默回落四分（2026-12-27）

吸收《探元故事｜一张没人看懂的减字谱，AI 怎么让它出声？》里「原谱缺失确定时值时
不能靠机械均分」的判断，修掉转谱入口两类静默兜底：

- 改造前实测（真实 WASM）：缺 `<duration>` 的音 `ok:true, durations:[0], warnings:[]`；
  `<duration>1</duration><type>32nd</type>`（divisions=8）→ `durations:[1]`，前端
  `unitsToDuration` 表外 `default: 四分`，32 分被拉长 8 倍，缺时值被凭空补成四分。
- 核心：`musicxml.rs` 的 `finish_note` 不再 `duration.unwrap_or(0)`；缺 `<duration>` →
  `missing_duration`、未声明 `<divisions>` → `missing_divisions`、折算/舍入后不在
  `jianpu_parse::duration_for_units` 表（全/二分/四分/八分/十六分含附点）→
  `unsupported_duration`，均整份拒绝并给 `measure N` 与改法；`duration_for_units` 提为
  唯一真相（原 `beat_name`）。单测 13 → 17。
- 前端：`unitsToDuration` 补齐 3（附点十六分）与 8（四分）两档，表外返回 `null`；
  `arrangeTranscript` 与 `musicxml-mode.tsx` 去掉 `?? 8` 与四分兜底，遇 `null`
  整份不显示 / 不入谱。
- 闸门：`verify-musicxml.mjs` 夹具 11 → 13（新增 `g6_missing_duration` /
  `g7_unsupported_duration`，并校验拒绝文案片段）；旧 WASM 跑新闸门 2 条红，重建 WASM
  13/13 绿；真实源码变异回退成静默默认 → Rust 3 条红、还原 17/17 绿；TS 变异恢复
  `default: 四分` → 3 文件 3 条红、还原 42/42 绿。
- WASM 重建：`just rebuild-probe-wasm`（852,827 → 853,642 B，sha256 `8d3cf981771a…`），
  导出面仍 78、体积预算内。
- 全量验证：`just ci` 全绿（Rust **801 passed**、前端 144 文件 / **1935 passed**、
  `verify-ime-render` 111/111）；`just verify-contracts` 全绿；
  `node scripts/verify-musicxml.mjs` 13/13。
- 文档同步：`docs/notation-import.md`、`docs/architecture/borrowings.md`（四之五
  「拿的四条」）、`justfile`、CI step 名；素材见
  `docs/articles/material/2026-12-27-MusicXML时值不静默回落四分.md`。

### 结构化中间层读回拒绝未声明字段（2026-12-27）

对应 GreptimeDB 演讲（BV1hzkBzEEK9）里「声明参与执行」与「余量区不能搬进记谱数据」
的反向判据：记谱数据是用户意图的载体，不认识就拒绝，不能像日志那样静默保留。

- 改造前实测：往 `format_score_structured` 的导出文档顶层、note、fingering 各塞一个
  未知字段，`parse_structured_json` 仍读回成功、字段被静默丢弃——与「读回不允许未声明
  字段漂移」的文档口径相反。
- 核心：`StructuredDocument` / `Meta` / `LossyField` / `SectionSummary` / `BarSummary` /
  `StructuredNote` / `SectionOut` / `Pitch` 及共用的 `JianziState` 全部加
  `#[serde(deny_unknown_fields)]`；任一层出现未声明字段即 `Err`（`结构化曲谱解析失败：
  unknown field ...`），不再静默忽略。Rust 表单测 9 层逐层断言字段名。
- 闸门：`scripts/verify-roundtrip.mjs` 自测 18 → 21 项（新增正常拒绝 / 全接受假闸门 /
  报错不点名三条辅助自测），真实 WASM 实跑新增 9 层未声明字段探针（顶层 / meta / lossy /
  sections / bars / note / section / pitch / fingering）。旧 WASM 跑新闸门 9 条全红
  （`仍被接受（静默忽略）`），重建后 9/9 通过；真实变异删掉 `JianziState` 的
  `deny_unknown_fields` 后 Rust 单测报 `note.fingering 带未声明字段 mysteryFinger 应当被
  拒绝，实际读回成功`，还原复绿。
- WASM 重建：`just rebuild-probe-wasm` 同步三份产物（852,009 → 852,827 B，
  sha256 `882252366f38…`），导出面仍 78 个函数、体积预算内、探针 7 个校验器通过。
- 全量验证：`just ci` 全绿（Rust **797 passed**、前端 144 文件 / **1931 passed**、
  `verify-ime-render` 111/111 一致）；`just verify-contracts` 全绿。
- 文档同步：`docs/notation-import.md`、`docs/architecture/borrowings.md`；素材见
  `docs/articles/material/2026-12-27-结构化读回拒绝未声明字段.md`。

### 工程债收口：MSRV 单一来源与校验闸门（2026-12-26）

healthcheck D-1 的后半段收口：`rust-version` 此前写在两个 crate 的 `Cargo.toml`
和 CI `msrv` job 三处，靠注释提醒同步。现在根 `Cargo.toml` 的
`[workspace.package]` 是唯一字面量（`rust-version = "1.88"`），两个 crate 只写
`rust-version.workspace = true`；新增 `scripts/verify-msrv.mjs` 守
「workspace ↔ crate 继承 ↔ CI msrv job 的 toolchain / 名称」四处一致。

- `--self-test` 8 条变异全吃红（workspace 版本漂移 / crate 回写字面量 / 缺继承 /
  关闭继承 / CI toolchain 漂移 / CI job 名称漂移 / 缺 `[workspace.package]` /
  重复键）；真实文件变异：根版本 1.88→1.87 两处红、crate 回写字面量一处红，
  还原均绿。
- 接入 `just verify-contracts` 与 CI rust job（按 L-035 分行跑自测 + 实跑），
  并登记进 `verify-gate-coverage.mjs`（`selftest`，8 条变异）。
- 改了 `crates/taiyin-core/Cargo.toml` 触发 WASM 源码指纹变更：
  `just rebuild-probe-wasm` 重建 web ×2 + 探针产物并写回清单，wasm sha256 未变
  （`c306373c170d…`，852,009 B），`verify-artifacts` 全绿（78 导出、3 份产物
  合计 2,439,900 B 预算内、探针 7 个校验器通过）。
- 全量验证：`just ci` 全绿（Rust 796 passed、前端 144 文件 / 1931 passed）；
  `just verify-contracts` 全绿（`verify-layers` 378 文件 0 违规、
  `verify-text-identity` 379 文件 14 豁免、`verify-msrv` PASS 4 / FAIL 0）。
- 文档同步：`docs/team-healthcheck.md` 顶部记 D-1 已销项；素材见
  `docs/articles/material/2026-12-26-MSRV单一来源与闸门.md`。

### 转谱 W4 收口：五线谱页签「可用」由数据驱动（2026-12-26）

按 `product-positioning` 的 W4 四条准入复核 MusicXML 转谱线：四条全绿，`/translate`
的五线谱页签才标「五线谱（MusicXML）（可用）」；任一未过则退回「（开发中）」并在面板
首行提示可先用简谱体验同一套归位/编排。判定收成单一来源
`apps/web/src/components/jianpu-translator/musicxml-status.ts`（`MUSICXML_AVAILABLE`、
`musicXmlTabLabel`、`MUSICXML_DEV_HINT`），页面与面板都从它派生，不再手写后缀。

**W4 四条准入实测（本机，2026-12-26）：**

| 准入 | 命令 | 结果 |
| --- | --- | --- |
| (a) 适配器 + WASM 导出 | `cargo nextest run --all-features -E "test(musicxml)"` | 13 passed（含拒绝路径） |
| (b) 真实曲金标准 | `cargo nextest run --all-features --test musicxml_golden` | 10 passed |
| (c) 声部/连音/反复/`<backup>` 拒绝 | 同上 `test(musicxml)` 拒绝用例 | 全过 |
| (d) `IssuesPanel` 逐条归因 | 定向 vitest（`issues-panel` + `translate-page` + `musicxml-mode`） | 6 + 8 + 6 = 20 passed |
| 端到端 | `node scripts/verify-musicxml.mjs` | 11 份夹具通过（3 构造 + 6 真实曲 + 双调号对照 + 三环归因） |

**二、页面与测试同源。** `translate/page.tsx` 的页签 label 与 `MusicXmlMode` 的
`available` 都由常量派生；`musicxml-mode.tsx` 在 `available={false}` 时显示首行兜底提示。
`scripts/smoke-browser.mjs` 按新标签名查找页签。变异验证：把 `MUSICXML_AVAILABLE`
从 `true` 改 `false`，`translate-page.test.tsx` 3 条断言转红（标签变成「（开发中）」、
`expected false to be true`），还原后 8 条复绿。

**三、全量验证。** `just ci` 全绿（Rust **796 passed**、前端 **144 文件 / 1931 条**）；
`just verify-contracts` 全绿（`verify-layers` 扫描 378 文件、违规 0；`verify-text-identity`
379 文件；`verify-agent-docs` PASS 12 / FAIL 0；`verify-public-numbers` PASS 6 / FAIL 0）；
`node scripts/verify-publish.mjs --copy-only` PASS 4 / WARN 1 / FAIL 0；
`node scripts/verify-frozen-features.mjs` `pages=12/12 routes=36/36 navTop=3/3`；
`just build-web` 静态导出 16/16；对构建产物起 `serve` 跑真浏览器冒烟 51 条全过。

文档同步：`docs/notation-import.md` 增 W4 准入与页签口径，`docs/articles/README.md`
补索引，素材见 `docs/articles/material/2026-12-26-转谱产品化收尾.md`。

### 简谱减时线与八度点抗糊排版（2026-12-26，PR #17）

把「散光看花」的方向性拖影模型移植成纯 TS 退化实验台（`legibility.ts` /
`score-legibility.ts`），只优化几何、不改记谱语义：减时线组由 1.5px 线 / 0.5px 缝
改为 32px 宽、2px 粗、3px 净距；八度点由字体字符改为显式圆点（4px、净距 2px、双点
间距 3px、横排）。实测旧参数在拖影下减时线辨识率 0.500、八度点 0.600，新参数在
阈值 0.20~0.35、1x/2x 屏与横/竖拖影轴下均为 1.000；21 条变异全部吃红。细节与完整
输出见 `docs/articles/material/2026-12-25-简谱抗糊排版参数.md`。

### 分层收口：目录有归属，边界有闸门，扩展层冻结（2026-12-26）

M4 把 `core-jianzi-input` 的「分层收口」落到机器可查的边界上，不改任何功能口径。

**一、层归属与依赖规则有了唯一来源。** 新增 `scripts/layers.json`：按 first-match
把 `apps/web/src`、`crates/taiyin-core/src`、`crates/taiyin-server/src` 归到
`core.ime` / `core.domain` / `web.input` / `web.workbench` / `web.extension` /
`web.ui` / `web.facade` / … 等层；新文件不匹配任何层由 R-0 判红，必须先登记归属。
`scripts/verify-layers.mjs` 守 R-1~R-9：UI / 输入 / 工作台不绕过 `@/lib/client`
直连绑定层；`web.ui` 与领域薄壳不反向引用 `features/**` / `app/**`；输入法层不依赖
工作台与扩展；工作台不依赖扩展；领域薄壳无 `useState`/`useEffect`/网络调用；
`core.ime` 无 `wasm_bindgen`/环境变量/IO；`core.domain` 不反向依赖 `core.ime`；
生成物带生成头且 TS 无显式 `any`；冻结路径不得新增。`--self-test` 16 条（每条规则
至少一例吃红 + 合法样本不误报 + 白名单上限只降不升），实跑扫描 **373 个文件、违规
0 条**；白名单 `allowlistLimit = 0`、`allowlist = []`，从此新增豁免会被闸门直接拦下。

**二、主工作台从路由页拆出。** `apps/web/src/app/page.tsx` 从约 2600 行收成 8 行装配
（只挂 `<ScoreWorkbench />`）；主体移入 `src/features/workbench/score-workbench.tsx`，
文档/编辑状态抽成 `use-score-document.ts`（`useScoreHistory` + 定弦 store 订阅）与
`use-score-editing.ts`（编辑索引、增删改、联袂、分段、`jumpToKeyboard`）；
`useScorePhrases` 移到 `lib/use-score-phrases.ts`（`score-phrases.ts` 只留纯函数）；
`wasm-bootstrap.tsx` 改从 `@/lib/client` 拿 `initWasmSync`，门面新增该导出，
`client-boundary.test.ts` 白名单清零。行为、DOM 与交互未变：前端 **142 文件 / 1893
条**全绿，静态导出 16/16 页、真浏览器冒烟 51 条、版面密度 / 几何 / 视觉同步全过、
`just ci` 全绿（Rust **796 passed**、25 项渲染自测与 111/111 跨平台一致）。

**三、扩展层冻结落盘。** `apps/web/src/features/extension/README.md` 写明冻结范围与
解冻条件（另立规格、只降基线），`scripts/frozen-features.json` 的 `frozenDirs` 登记
该目录（只许改既有文件）；`verify-frozen-features.mjs` 实跑
`pages=12/12 routes=36/36 navTop=3/3`。

**四、闸门跟着代码搬家。** 拆分后 `verify-publish.mjs` 的文案白名单与
`verify-public-numbers.mjs` 的数字扫描原本只看 `page.tsx`，薄壳化后会让主界面的
超线表述与错误数字失去监控——两处都把 `features/workbench/score-workbench.tsx` 加回
（`REQUIRED_COPY_FILES` 也含它），并做真实文件变异：工作台写入「一键打谱」→ 文案闸门
红并指出文件、改回旧数字 134 → 数字闸门红并指出「实现是 7」，还原即绿。另修掉
`vitest` 覆盖率把 `features/extension/README.md` 当 TS 解析的噪声（`exclude` 补
`src/**/*.md`）。教训记为台账 L-063。

**五、接线与文档。** `just verify-layers` 接入 `just verify-contracts`，CI web job 在
`Build WASM` 前独立跑 `--self-test` + 实跑；`verify-gate-coverage.mjs` 登记覆盖方式
（selftest）；`CLAUDE.md` 增「目录分层与扩展冻结」策略并同步工作台归属，
`docs/commitments.md` 增承诺 9，`VERIFICATION.md` 增 §3.8 实测与变异表。

### 加固：unsafe 例外必须写安全前提 + WASM 指纹纳入依赖锁（2026-12-10）

这轮没有新功能，只把两处「看着绿、其实没守」的地方补上。

**一、每处 `unsafe` 必须有 `// SAFETY:` 前提。** 吸收自数验 assay 的
`check-unsafe`（例外要留姓名和理由），但**没有**照抄它的外部登记表——Rust 已把
这套判定内建进 clippy，自写脚本只会多一份会漂移的副本。改为在
`[workspace.lints.clippy]` 开 `undocumented_unsafe_blocks`，随现有
`cargo clippy --all-targets --all-features --tests --benches -- -D warnings` 生效，
零新增 CI 步骤、零新增维护面。

补齐 4 处缺失前提（`gen_types.rs:24`、`db.rs:78/79/82`）——理由本来就在源码注释里，
只是没人机核它。变异实测：把一处 `// SAFETY:` 改成普通注释 → clippy 当场
`unsafe block missing a safety comment` 并因 `-D warnings` 失败；还原即绿。

**二、修一道真盲区：WASM 新鲜度指纹漏了 `Cargo.lock`。** 上一轮 `cargo audit`
修复把 `serde_json` 升到 1.0.157，`crates/taiyin-core` 下源码一字未改，
`verify-wasm-fresh` 照旧绿——可依赖机器码会进 cdylib。这次重建才露出来：
产物 **660,078 → 665,568 字节（+5.5KB）**，差额全来自依赖，不是注释。

指纹现按 `[workspace:Cargo.lock]` 标记纳入锁文件。**不**纳入根 `Cargo.toml`
（`[workspace.lints]` 不产码，纳进来会让「加一条 lint」逼人重建字节不变的产物）。
变异实测：往 `Cargo.lock` 追加一行注释 → 当场红并打出新旧指纹；还原 → 绿。
教训记为台账 **L-052**（判据该问「哪些输入会改变产物字节」，而不是「哪些文件像源码」）。

**三、顺手改正一处自相矛盾**：`docs/commitments.md` 承诺 2 还写着「敲简谱 1 有
34 个位置」，而 `verify-public-numbers.mjs` 实测与四处对外文档都已是 **7**。
这条恰好违反了同表第 5 条「文档数字与产物同源」，被闸门实测抓出后改正。

**验证**：`just verify-contracts` 全绿；真 WASM 契约 `verify-wasm.mjs` 全过；
小程序探针 `just verify-probe` 7 个校验器全过；三份 `.wasm` 产物 sha 一致。
该批为工程加固，**前端用例数与 Rust 测试数不变**（无新增功能测试）。

### 修：降级存本机之后，界面不再声称已发布（2026-12-04）

配了后端、但那一瞬间连不上时，保存会降级存进本机——这条路本身是对的（宁可存在
这台机器上，也不能什么都不存）。错的是**事后说的话**：工具栏照样写「已发布（公开）」、
按钮照样写「发布到社区」，还给出 `?score=local-…` 的分享链接，换台设备打开就是
404；再点一次保存，要么报「保存失败」，要么在本机库里又添一行同名稿。

**根因是一个从没成立过的约定。** 页面里三处判断（草稿恢复、本机 tab 加载、分享）
都写着「本机 id 带 `local-` 前缀」，可 `local-score-store::newId` 在
`crypto.randomUUID` 可用时返回的是**裸 UUID**，前缀只出现在旧浏览器的兜底分支——
于是那条判断在真实浏览器里永远为假。

**一、生成端守住前缀。** `newId()` 一律返回 `local-…`。判断端不靠猜，生成端就不能
留例外；否则「写下来的约定」只是注释。

**二、保存分三条路**（`page.tsx::handleSave`）：

1. **已发布**（服务器 id）→ `updateScore`，403 时自动另存为新谱（原逻辑）；
2. **本机谱** → 先试 `createScore`：网络恢复了就进社区，不用用户自己找迁移入口；
3. **连不上** → 有本机副本就**原地 `localUpdateScore`**，没有才 `localCreateScore`。
   原先无条件新建，后端一直不通时每按一次保存就多一行同样的稿。

**三、界面口径由这首谱说了算。** `canShare` 改成「服务器模式 + 有 id + 不是本机 id」；
`handleShareScore` 同样挡住本机 id；工具栏新增 `localOnly`，此刻按钮写「保存」、
说明写「存本机 · 换设备或清缓存会丢失」——与谱的实际位置一致，而不是与「本页配了
后端」一致。

**四、发布成功就撤下本机那份副本。** 第三条路走完，本机库里还留着一首同名的
`local-…`：它看上去是「另一份谱」，用户下次从「本机」tab 打开再保存，就会再发一份
新谱——社区里于是有两首一模一样的，而他不知道自己发过两次。现在从本机副本发布
成功后 `localDeleteScore` 把它撤下（与 `clearDraft()` 同一个道理：存进真去处之后，
降级的那份就没道理还在），并在提示里说一声。清不掉不报错——发布已经成功，存储
不可用不该把成功报成失败。

**验证**：前端 1697 → **1702**。新增 3 条页面用例（降级后不再声称已发布 / 再存不
堆重复稿 / 网络恢复能发布并出现分享键）、1 条存储用例（id 前缀）、1 条工具栏用例
（`localOnly` 的口径）。三处变异都能把用例打红：改回裸 UUID、关掉「原地更新」、
不撤本机副本。真浏览器复核（本机开发环境**没起后端**，正好命中这条降级路径）：
第一次保存后本机库 1 行、id 以 `local-` 开头、分享键 0 个、「已发布」字样 0 处、
「存本机」1 处；第二次保存仍是 1 行且 id 未变；用 `page.route` 把
`POST /api/v1/scores` 从「连接被拒」切成「成功」模拟网络回来，再存一次——
**本机行数 1 → 0**，分享键与「已发布（公开）」同时出现。

### 增：纸上的六段式——打印稿补全（2026-12-04）

分段做完，六段式在**数据上**齐了；但用户手里那张纸仍是半张：题跋只进文本导出，
段号只在屏幕上有段名。这条把打印稿 / PDF 补成一张完整的琴谱，顺手拆掉了几处
一直没人看见的打印硬伤。

**一、段号上纸，编号仍然只有一份。** 印出来的谱是给别人照着弹的，「第二段」得能
一眼点到，所以纸上要写「一、入慢」；但段号是顺序算出来的，屏幕再抄一份，改了一边
两边就打架。做法是核心多一个入口：`score_text.rs::headings_json`（入
`{"titles":[null,"入慢"]}` 出 `{"headings":["一","二、入慢"]}`），经 WASM 导出
`score_section_headings` 给前端，`sectionHeadingsByNote` 返回
`Map<音序, "一、入慢">`。`chinese_ordinal` 与文本导出**同一条路**，Rust 侧有一条
测试把两边输出对起来（纸上每一行都必须是文本导出的某一行）；屏幕照旧只写段名。

**二、谱头谱尾长在纸上，不在图上。** `components/score-print-frame.tsx`：
`ScorePrintHead`（标题 / 别名 / 定弦 / 解题，按六段式次序）、`ScorePrintPostscript`
（后记）。两者都是 `hidden print:*`——`#score-area` 同时是 PNG / SVG 的截图根，
排进去就会把「一张谱」变成「一张带说明的图」。页脚里重复的曲名与定弦在打印态
`print:hidden`（截图不走 print 媒体，照旧入画）。空字段不留空标签，全空时整块不出现。

**三、打印稿原本是坏的，只是没人印过。** 真打一张 A4 才看出来：

1. **一首八音的小谱印出三页，后两页全白。** `.no-print` 这个类在组件里被用了
   二十多处，却**从来没有定义过**——它只是一句「这里不要印」的注释。旧样式靠
   `body * { visibility: hidden }` 兜底：元素看不见了，但**还占着版面高度**，
   键盘区、工具栏、页脚把纸撑成三页。现在 `.no-print { display: none !important }`，
   其余非谱纸子树用 `body *:not(#score-area):not(#score-area *)` 整棵摘掉。
2. **谱纸从 `position: absolute` 改回正常文档流。** 绝对定位的大块内容在分页时
   会被裁掉或重叠；让文档流决定断页位置。
3. **整页铺了一层墨色。** `layout.tsx` 声明 `colorScheme: "dark"`（屏幕上确实是
   深墨底），打印时浏览器用它在整页铺 #121212、再画 body 的米色背景——纸上就是
   一块米色矩形浮在墨底上（PDF 内容流第一条填充是 `.0706 .0706 .0706 rg`）。
   打印时 `html { color-scheme: light }`。
4. **每页浮着几团脏影子。** 屏幕背景 `body::after` 是三团金 / 朱砂径向渐变加
   `blur(12px)`；旧打印样式只换了 `content`，`inset: 0`、渐变、滤镜都还在。现在
   打印时 `content: none`，署名交给谱尾页脚（只印一次）。
5. **操作痕迹上了纸。** 音符序号（8px）、正在编辑的琥珀色焦点环与选中底色——
   它们只是在说「刚才点了哪个音」。序号 `print:hidden`，环与底色在打印态清掉。

**四、PDF 的文件名。** 打印时浏览器取 `document.title` 当文件名与属性标题，
不换的话一张《流水》存下来叫「太音 · 古琴（七弦琴）打谱工具」，发到琴友群里没人
知道哪份是哪首。`exportPdf` 打印期间换成 `<曲名> · 太音`，`finally` 还原。

**五、分页规则。** 谱头不与谱分家（`break-after: avoid`）、段头不孤行（段号落在
页尾、段首翻到页首，读谱的人会把段断错）、后记不被劈成两半。

验证：Rust 482、前端 1697（128 文件）；`just verify-contracts` 全绿；真机打印
复核——Playwright `emulateMedia({ media: "print" })` + `page.pdf()` 出 A4，
`pdfinfo` 由 **Pages: 3 变 1**，像素抽样确认页边不再是 #121212、无渐变脏影、
无序号、无焦点环，纸上依次是标题 / 别名 / 定弦 / 解题 / `一、入慢` / 后记 / 署名。

### 增：曲谱分段——分段次与小标题（2026-12-04）

上一条把六段式写到 5/6，留了「分段次与小标题」；这条补完，**明代琴谱六段齐了**。

**一、段标记长在音符上，不另存下标表。** 直觉的写法是 `meta.sections: [{at: 12, title}]`，
但下标是**会漂的锚点**：用户在段前插一个音，所有段头整体错位，而且错得没有声音——
谱还打印得出来，段就是分到了别处。`page.tsx` 里改谱的面有十余处，逐处补偏移迟早漏一处。
现在的形态是 `NoteColumn.section?: { title }`：段标记就挂在那一个音身上，插入、删除、
撤销、草稿、存档都不需要额外同步——它跟着音走。段号（一、二、三）**不存**：它是顺序的
结果，存下来就会与实际位置打架；编号只在导出时由核心顺次算出来。

**二、排版：段是「另起一块」，不是插一行。** 四行（简谱 / 减字 / 歌词 / 码）必须同时在
同一条竖线上断开，所以分段的做法是「攒一段、落一段」：段首到来先把上一段落下来，再写
段头 `一、引子`（无题时只写 `一`）。段内从零计拍，小节线**不跨段**——纸上的「分段」本来
就是另起一行的意思，跨段的小节线会把它又缝回去。不分段时整首只有一个块，输出与旧格式
**逐字节相同**（旧 golden 用例原样保留）。

**三、界面。** 编辑某一个音时多一行「此音起一段」，勾上才出现段名输入框（20 字）。
谱面上段头画在段首那一列的**前一整行**，三种排版都画；小节换行与等宽档画在「含段首那一音
的小节」之前——小节是不可拆的原子，拆开它画一条通栏线，就把一整节劈成了两半。
谱面上只写段名、不写段号：免得同一张「汉字序号表」在 Rust 与 TS 各存一份，改了一边，
屏幕上的「三」就和纸上的「四」打架。

**四、只有指纹需要手动加一项。** 撤销快照、自动草稿、本机 / 服务器存档存的都是整个音符
对象，段标记自动跟着走；指纹是把字段摊平成定长元组的，必须显式加 `section`——好在
`satisfies Record<keyof NoteColumn, …>` 会在编译期拦住漏加。服务端把 `notes` 当 JSON 原样存，
不懂「分段」；正因为不懂，将来谁把 `notes` 换成强类型结构，段就会在保存那一步无声消失，
`test_section_marks_survive_round_trip` 把「存进去什么样、取出来什么样」钉住。

验证：Rust 479、服务端单测 118、服务端集成 9（真 Postgres，含段标记往返）、前端 1682
（127 文件）；`just verify-contracts`、布局预算、版面几何、`smoke-browser` 全绿。

### 增：曲谱题跋——别名 / 琴操解题 / 后记（2026-12-04）

上一条把「明代琴谱六段式」记成了产品约束，并说「这次不顺手改」。这条把它做了一半：
**六段从 2/6 走到 5/6**，缺的只剩「分段次与小标题」。

当时估的代价是整个数据模型（`puzi.rs` 的 untagged 枚举 + 分段索引）。真做下来发现不必：
谱头的三段字只是**题跋**，一个 JSONB 口袋就够，一个谱字的位置都不会动。分段留到下一轮——
它才是要改索引的那一半（插一个音，第六段之后全要重编号）。

**一、数据模型：一个口袋，不是三列。**迁移 `011_add_score_meta.sql` 给 `scores` 加
`meta JSONB NOT NULL DEFAULT '{}'`。不拆三列的理由：三者不参与检索与排序、共用同一条校验
规则，下一步的分段（数组）也要放进同一个口袋——现在拆开，下一轮就得再迁移一次。
服务端只负责**形状与长度**（`routes.rs::validate_meta`）：只认 `alias` / `annotation` /
`postscript` 三个键、值必须是字符串、别名 60 字、长文 2000 字。**不认识的键当场 400**——
静默丢弃等于让用户以为存上了。更新时给了就整体替换、没给就保持原样（不做字段级合并：
合并会在「用户把一段删空」时把它从库里又恢复回来，用户会以为自己删不掉）。

**二、谱面按传统次序落纸。**排版在 `crates/taiyin-core/src/score_text.rs`：谱头
`# 标题` → `别名：` → `定弦：` → `解题：`，谱尾在「共 N 音」之后写 `后记：`。
三段全空时输出与旧格式**逐字节相同**（旧 golden 用例原样保留，另加两条新用例）。

**三、最容易漏的不是输入框，是「它算不算改动」。**四处都得跟着：撤销快照、脏标记指纹、
自动草稿、本机/服务器双路。其中指纹那条最反直觉——若指纹不含题跋，「只写了一段后记、
一个谱字没动」会被判成没改：不弹离页确认、不写草稿，关掉标签页这段字就无声地没了。

界面收在「设置」里（`题跋` 一栏），因为这些字写完多年不动，不该占首屏。与标题一样，
逐字不进撤销栈（每键一帧会把五十帧冲光）；载入 / 恢复草稿走 `commitMeta`，那些是换谱，
本来就该可撤。

验证：Rust 473、服务端单测 118、服务端集成 8（真 Postgres，含建/读/改/整替/400 五条）、
前端 1672；`just verify-contracts`、布局预算、版面几何、`smoke-browser` 全绿。

### 增：从《琴学小史》拿两样东西（2026-12-04）

查阜西《琴学小史》（《人民音乐》1959 年第 4 期）。这是本仓引的他的第三篇：
1953 判减字谱留白是「重大的缺点」，1954 把「每曲必有解题」判成优良传统，
1959 这篇是通史叙述。**三篇不是三个阶段，是三个问题。**

拿了两样，都是可以验收的：

**一、谱法时间线补上了中间那一步。**科普页原先只说「唐代曹柔创立」与「宋以后逐步定型」，
两头都在、中间空着。本文给了完整三段：隋末唐初**赵耶利**先编两帙谱、把「用指法记谱」
的方向定下来；唐代**曹柔**再把文字谱简化成减字谱；到**北宋末期大体定型**。
已改进 `jianzipu/page.tsx`，曹柔仍按第二案例只写「唐代」——不加年号。

**二、明代琴谱的六段式，当成了产品约束。**标题 → 别名 → 所用调（定弦法）→
琴操解题 → 曲谱（**分段次与小标题**）→ 后记。
对照自己：`Score` 只有 `title` / `tuning` / `author` / `notes`——**六段只实现了两段**。
这不是「功能没做」，而是「一张琴谱的形制单位不是一条音列」：用户现在无法表达
「这是《流水》的第六段」。真做属于数据模型变更（`puzi.rs` 的 untagged 枚举 + 后端迁移

+ 导入导出）。**这次不顺手改**，按 `docs/overview.md` 第六节那条硬规矩——
新功能按「用户用不用得上」排期，不按「传统里有几段」排期；缺口本身已在
`docs/culture-sourcing.md` 第十五个案例里写明，等人拿真谱提出来再立项。

另有一条史学支撑顺带落地：「阁谱与野谱」——官方选出阁谱、并与「琴待诏」的从业资格
绑死后，创作停了；创作回来，是因为有人拿到了被压住的野谱。这比「我们尊重多样性」
硬得多——它是有人付过代价的。已记进 ADR-0004 的背景补记（`borrowings.md` 是外部
工程项目的架构借鉴台账，史学材料不往那里塞）。

全量记入 `docs/culture-sourcing.md` 第十五个案例（可核对的事实 / 与现有口径的关系 /
不能顺手拿走的五样 / 可复用的规则）。可复用规则那句是：
**说一个传统「很有讲究」不值钱，把它的讲究枚举成部位才值钱。**

> 过程记录：这一轮有两次我「看到了」被插入空格的文案（科普页的「弹拨 乐器」、
> 「赵耶 利」），量下去发现字节层面是干净的——是终端回显在 40 列处折行造成的假象。
> 差一点就去修两个不存在的缺陷。**先 `repr()` 再看，别先信眼睛。**

### 增：最后一道手动闸门进 CI（2026-12-04）

台账里那条「手机端键盘在 1128px，红了一个多月没人知道」说的就是它：
`smoke-browser.mjs` 一直是**唯一一道全靠人记性**的闸门，而它守的恰恰是
jsdom 结构性看不到的那类坑——假字、sticky 叠压、栅格溢出、触控目标过小。
本地可选执行的检查不是门禁。

进门之前先回答两个问题，答完才动手：

**一、它对静态产物跑得通吗？** 能。`serve` 把 `apps/web/dist` 挂到
`/taiyin-guqin` 下，43 条断言全过、rc=0——与另外两道视觉闸门同一个服务器、
同一个路径前缀，测的是线上真正会下发的产物。

**二、它真的会红吗？** 会，退出码确实是 1。这里顺手记一笔自查：
第一次我写的是 `node ... | tail -50; echo rc=$?`，那个 `$?` 量的是 `tail`，
于是「7 项未通过」后面跟着 `rc=0`——差一点把「闸门不会红」写进结论。
改成重定向到文件后再量，`node_rc=1`。

顺带抓到一个**假红陷阱**：同一份产物改用 `python3 -m http.server` 起，
6 条子页面断言全红，报的是 `Directory listing for /taiyin-guqin/jianzipu/`——
python 不把 `/jianzipu` 映射到 `jianzipu.html`，而是列出 `dist/jianzipu/`
这堆只装 RSC 载荷的目录。换静态服务器就能把全绿变成七条红，所以 CI 里
必须与另两道闸门同用 `serve`。

落地：`build.yml` web job 末尾新增一步（`serve` 起 4175 对着 dist 跑）；
`just smoke-browser` 的注释、脚本头注释、`VERIFICATION.md` §3 闸门表、台账
「还没被守住」清单同步。台账那条从缺口挪进「已经补上的」，并写清它守的是什么。

### 增：同形异码拦在仓库外，WASM 体积有了基线（2026-12-03）

两条视频笔记（GreptimeDB 的 JSON2、vLLM 的 Rust 前端）都逐条重判了一遍。
需要说清一点：那两节的 `## 落地分析` 是写给 **assay** 的（冻结快照 + Lean 内核），
不是本仓；所以不能按它的 A/B/C/D 档位直接搬。按「这个建议在防哪一种错、我们有没有那种错」
重筛之后，只有两条真能拿到我们身上。

**一、文本同一性：看着一样的字，字节身份必须一样。**

减字字典的 `id` 是由字形文本派生的（「大九勾四」），全表搜索、`jianzi_code` 编解码、
按键取字都拿它当等值判据。康熙部首 `U+2F4A` 与普通汉字 `U+6728` 肉眼完全一致、
码点不同，混进来一个就是「同一个字查不到、编不出码」——**不报错**，只是没结果。

+ 新增 `scripts/verify-text-identity.mjs`：扫 313 个文件，拦四类（康熙部首 / CJK 兼容汉字 /
  全角字母数字 / 零宽字符）+ 文件级 NFC + 语料级「同形异码」。
+ 自带 18 条 `--self-test`，其中三条专防它自己写歪：**中文标点不能误报**（，！？本身就在
  U+FF01–FF5E 里，一刀切会把整个仓库判红）、豁免不溢出到别的行、空豁免判红。
+ 豁免只给了 3 行（全角→半角折叠表 + 两侧测试），因为那段代码**必须**写出全角字符。
+ 变异实测：往真源码塞一个 `U+2F4A` → 红，并同时报出与 `U+6728` 同形异码；还原 → 绿。

**二、WASM 体积基线：此前所有闸门都是「通过/失败」，没有一条管性能。**

把 wasm 从 637KB 拖到 3MB，CI 会一路绿灯——`wasm-manifest.json` 只记哈希，
`verify-wasm.mjs` 只验行为。而它是首屏唯一必须等它下完的东西：

| 口径 | 字节 |
| --- | --- |
| raw（闸门量的是它） | 651,892 |
| gzip -9 | 253,578 |
| brotli | 196,544 |

+ 新增 `scripts/verify-wasm-budget.mjs` 与基线 `scripts/wasm-budget.json`（3 份拷贝）。
+ 比 `bytes × 1.1`：挡数量级回归，不管版本微升带来的几百字节浮动。
+ 三种失败分开报：超预算 / 产物缺失 / **新增了未登记的拷贝**。自带 7 条 `--self-test`。
+ 变异实测：撑大 80KB（+12.3%）→ 红并报出前后字节；还原 → 绿。

两条都接进 `just verify-contracts` 与 CI（`--self-test` 与对账分两行，
因为 `bash -e` 对 `A && B` 里的 A 失败不生效）。

**没拿的**（记在 `docs/architecture/borrowings.md` 四之四）：三个独立 tokio runtime、
box 冷字段、流式一等公民（与我们冻结快照的方向相反）、分层 crate（我们已用五个跨语言
契约闸门达到了同一个目的）。

顺带修正：CI 注释里写「/translate、小程序探针、后端集成测试三个消费者共用这份 ABI」——
后端集成测试直调 Rust core，不走 ABI，实际是两个运行时消费者。

### 增：WASM 导出面从「行为验证」补成「声明对账」（2026-12-03）

`verify-wasm.mjs` 一直验的是**行为**：翻译返回什么、`tuning` 是否真的改变候选。它从不看**面**——
新增一个导出、删掉一个导出、改掉一个签名，它全都照旧全绿；`wasm-manifest.json` 只记整包哈希，
review 里看到的是 `696df0ca… → 8a71c3…`，看不出「多了哪个函数」。

而这份 ABI 有两个运行时消费者（Web 应用、小程序探针）。探针那边的发现方式很尴尬：
`workers/wasm-api.js` 是在**调用时**才报「wasm 没有导出 X」，出问题的时刻已经是用户手上那一刻。

+ 新增 `crates/taiyin-core/wasm-exports.json`：68 个对外函数名的声明（wasm-bindgen 的 `__` 管道不在内）。
+ 新增 `scripts/verify-wasm-exports.mjs`：用 `WebAssembly.Module.exports()` 读**真实产物**对账，
  不是读源码猜。新增/删除导出必须显式 `--update`，于是它出现在 diff 里，而不是躲在哈希后面。
+ 自带 5 条 `--self-test`；变异实测：删掉声明里任意一项 → 红，多写一个不存在的 → 红，恢复 → 绿。
+ 接入 `just verify-contracts`、`just verify-wasm-exports` 与 CI 的 rust job（两行分开写，
  因为 `bash -e` 对 `A && B` 里的 A 失败不生效）。

出处与取舍（拿什么、三条为什么不拿、哪一条要反着用）记在
`docs/architecture/borrowings.md` 的「四之三」：GreptimeDB 那套存储布局一条都不适用，
能拿的只有「声明要参与执行」这一条方法论。

### 改：首屏摆成品，不摆空纸（2026-12-03）

上一轮把首屏削干净了，但削完还剩一句「这张谱还是空的」。**纸说它很空，用户就真的觉得它空。**
而同期看的两个对标站，首屏给的都是成品：udywang 是一件作品，guqindashi 是一张能听的谱。

+ 空谱时在纸上直接渲染一首**只读样品**：《沧海一声笑（片段）》八个谱字，走 `ScoreView` 与真谱同一条渲染路径（字体 GSUB + SVG 降级），数据直接取 `EXAMPLE_SCORES`——不另抄一份，否则哪天渲染改了，样品还是旧的，就成了假广告。
+ 「不是你的谱」用结构保证，不用约定：不传任何回调（`onRemove` / `onEdit` 全空）→ 只读；`inert` + `aria-hidden` → 退出焦点序列与读屏；整个样品块长在 `#score-area` **外面** → 导出、撤销、草稿、打印全都碰不到它（`#score-area` 是导出的根，别人的曲子混进去过一次就难查）。
+ 用「等宽小节」而不是默认流式：八个字在自然流式下挤在左边一半，右半张纸空着，远看像没排完稿；等宽档让小节各占一半、音符节内均摊，右边缘才对齐纸边。
+ 拆字标本**没删**，收进「第一次用？看这几行」：首屏该摆成品，解释留给想深入的人自己点开。那句「敲一个 1 就有 7 处能弹出它」原样留在 DOM 里，`verify-public-numbers.mjs` 照旧跑 WASM 复核。
+ 顺带修了一个真缺陷：`ScoreView` 给**每个音列**画一个 8px / 40% 的小序号，那是编辑器语言（「第几个音」方便定位），不是乐谱语言。新增 `showNoteIndex`，样品传 `false`——它也是首屏唯一低于 10px 的可读文字，`audit-readability` 本来会因此判 home 页 FAIL（实测 8 处）。没有豁免尺子，是删掉了不该存在的东西。

**拆字角标搬出框外**（用户选的方案）：原先 20px 近黑圆点内缩 3% 半压在字上，实测正好盖掉「夬」右上那一撇和「罒」下沿——标本上最重要的是笔画，最先被挡住的却是笔画。现在方框留 16px 边距，角标填满那个方格，一个字都不挡，位置信息一点没丢。

### 收：这一轮的实测（1440×900 / 390×844）

| 指标 | 上一轮 | 本轮 |
| --- | --- | --- |
| 整页高（桌面 / 移动） | 1466 / 1630 | **1328 / 1582** |
| 卡纸高（桌面 / 移动） | 502 / 575 | **375 / 544** |
| 桌面键盘顶 / 输入框顶 | 701 / 801 | **573 / 673** |
| 首屏可交互（桌面 / 移动） | 14 / 12 | 14 / **14** |
| 首屏文字块（桌面 / 移动） | 18 / 15 | 18 / **14** |

**这次动了 `layout-budget.json`，和上一轮的结论相反，原因写清楚**：上一轮手机首屏从 11 涨到 14，涨的是「同一批元素从屏下浮到屏上」，所以没 `--update`，而是继续删死按钮落回 12。这一轮反过来——**纸短了 31px**，键盘卡整体上浮，手机首屏多露出「散 / 泛 / 按」三个键。整页可交互仍然 122、首屏文字块从 15 降到 14，内容是在减的。把键盘顶到屏外去“守住” 12/12 才是作弊，所以 `--update`（实测 × 1.08）并在文件 `_comment` 里写清了机制与上一次的先例。

闸门：`verify-layout-budget`（14/16、14/16）/ `verify-layout-geometry`（27 组合 + 移动端展开 details）/ `smoke-browser`（减字键盘首屏可达 top=746）/ `audit-readability`（20 行全 PASS，最低 4.66:1，home 页 8 处 <10px 已归零）全绿；127 个前端测试文件 / 1667 条全过。用例口径同步改了：**「空谱」现在指「你的纸（`#score-area`）里没有音」**，而不是「页面上看不到谱字」——四个测试文件里的 `noteColumns()` 全部限定到 `#score-area`，否则「刚打开是空的」「删除后回到空谱」这类断言会数到样品上，永远为真。

### 改：撕掉「国风科技」那层皮，一页只留一套视觉语言（2026-12-03）

用户原话：「他们实际的功能可能没有我们多，但给用户的感觉就是很专业、很友好。我们可能做了很多工作，但给用户展示的时候就感觉很差。」

先去看两个对标站（udywang.com / guqindashi.cn），量出来的共同点只有两条：

| 站点 | 首屏 | 每个区块 |
| --- | --- | --- |
| udywang | 三组词 + 一张数字作品，**零解释** | 一件东西，不配说明 |
| guqindashi | 一句「静下心，听懂一张琴。」 | **一个标题 + 一句话 + 一个按钮** |

对照自己：首屏同时开了两个解释器（H1 下 56 字长段 + 空态卡片三层引导），而真正的工具（键盘）在 900px 视口之下；底色上还压着**第二套视觉语言**。

三条病因，逐条量、逐条改：

**① 两套视觉语言打架。** `globals.css` 有一层「国风科技」：42px 青碧（`--jade #57e3d4`）网格铺满全屏、三色漂移光晕、面板 `border-image` 三段渐变描边、16px HUD 直角括号、6.5s 呼吸光晕。宣纸 + 墨 + 朱砂的内容，被一个仪表盘框住——**减字成了背景**。

+ 删 `body::before` 网格（七条弦线已经在 `body` 上，主题本来就有）；光晕/选中/滚动条由青碧改琥珀。
+ `.ty-panel` 从「渐变描边 + 双角括号 + 青碧外发光」收成 `1px` 琥珀发丝 + 一道向下投影；`.ty-panel-accent` 从 3px 三色条收成 2px 朱砂渐变。
+ `jianzi-anatomy` 的四个编号徽章本来就在四角，HUD 括号**与它们完全重合**，再加 6.5s 呼吸是纯装饰；只留 `[data-live]` 时加深发丝 + 4px 琥珀环。
+ 青碧保留的唯一岗位：焦点环、`data-live` 这类**功能性**信号。

**② 首屏话太多、太早。** 「记的不是音高，是动作」这句话没错，位置错了——它在 H1 下面，而右下 200px 处的减字标本正用「一个字 + 四行标注」讲同一件事。文字一遍、图一遍，读者付两次注意力。

+ 长段移进空态卡片、贴在 `<JianziAnatomy />` 上方当图注（「7 处能弹出它」这句实测数字原样保留，`verify-public-numbers.mjs` 照旧复核）。
+ 删掉空态里「先听一首找找感觉，或者直接在下面的键盘上敲」——图上已经把该说的说了。
+ 删掉「示例」那三个按钮：**同一张纸上两份示例入口**，而工具栏下拉就在 100px 外、例曲更多。
+ 「整段简谱可以在 简谱转减字 页录完带回」从键盘卡片**顶上**移到**底下**：它讲的是另一条路，不该挡在主路门口。
+ 「存即公开 · 保存即发布到社区共享池」改成 `hasNotes` 才出现——一张空谱上，这是整屏最后一句、也是唯一带「公开」二字的话，第一印象就成了免责声明。

**③ 用 CSS 形状冒充语义。** 导航当前项是「打谱」后面跟一颗 4px 圆点，14px 字号下读成 `打谱•`——像标点漏了出来；页脚 12 个 13px 链接**全部常驻下划线**，排成两三行横线，跟正文里的真链接长得一样。前者换成 `<summary aria-current="true" data-active>` + 标题下一道朱砂；后者下划线只留 hover。

### 改：撤销 / 重做改成「有历史才渲染」（2026-12-03）

原先空谱上这两颗是灰的：一支按钮画在那里却按不动，等于告诉用户「你还没资格用」，而首屏本来就没几步路。

判据必须是 `canUndo || canRedo`，不能是 `hasNotes`：把新加的音全部撤掉之后谱是空的、但**重做可用**，那时按钮必须还在，否则用户回不去了。两条用例把这个反例写死（`save-load-toolbar.test.tsx`）。

### 收：首屏与整页实测（1440×900 / 390×844）

| 指标 | 改前 | 改后 |
| --- | --- | --- |
| 首屏可交互（桌面 / 移动） | 18 / 11 | **14 / 12** |
| 整页可交互 | 125 | **122** |
| 整页高 | 1608px | **1466px** |
| 空态卡片高 | 591px | **502px** |
| 桌面键盘顶 / 输入框顶 | 810 / 834 | **701 / 801**（视口 900） |
| 移动端键盘顶 | 880 | **773**（闸门线 664+） |

**布局预算一行没改**：移动端首屏元素从 11 涨到 14 是被预算拦下的，但没去 `--update`——涨的原因是上面几块瘦了、内容上浮，「同一批元素从屏下移到屏上」正是这道闸门的结构性盲区。所以我删了真控件（两颗死按钮），落回 12/12（预算 12），整页可交互元素同时从 125 掉到 122。

闸门：`verify-layout-budget` / `verify-layout-geometry`（移动端 home 展开 details 8 处，桌面 27 种组合）/ `smoke-browser`（含「减字键盘在首屏内可达 top=773px」）/ `audit-readability`（20 行全 PASS，最低 4.66:1）全绿；45 个前端测试文件全过。加固的用例都**变严了**：键盘空闲提示现在反过来断言旧术语（书写顺序 / 分位 / 裸数字）一个都不许出现；导航用例从「数圆点个数」改成「查哪个 summary 拿到了 `aria-current`」；示例入口用例从「这三个按钮在」改成「不许回来」。

### 改：录入从「三个模式」收成一个框（2026-12-03）

用户原话：「什么叠写、什么拼音、什么连打，到底用哪个？而且它有各种选项，跟自己想象的差得太远了。」

先核实再动手，三条都能量：

| 观察 | 结果 |
| --- | --- |
| `grep -r 叠写` | **0 处命中**——用户以为存在的入口并不存在，界面却让他产生了这个印象 |
| 打一个按音的默认成本 | 点选模式 **6 次点击 + 1 次确认**；最快的缩写路径藏在一个页签后面，0 次 |
| 所有东西放在哪 | 预览、音色、右手指法、徽分、时值、我的减字、消歧说明全在一张卡片里 |
| 闸门能不能拦住 | `layout-budget.json` 只数首屏可交互元素（桌面 18 / 移动 9），卡片在首屏以下长胖它看不见 |

改法：**一个输入框，一条默认路径**。

+ `d7g4`（弦序 + 徽位缩写）与 `大九勾四`（汉字）进**同一个框**。字里出现汉字就走 `parseJianziText`，否则走 `parseRapidInput`。够全就自动成字并清空，不够就直说还差哪个槽位（`还差：弦序`）。
+ 「点选」从**模式**降级成**候选面板**：`<details>` 默认收起，标题是「按部件点选 · 或改这一音的音色 / 徽分 / 时值」。preview 与确认按钮仍在外面，所以只是少了「先选一种输入方式」这道题。
+ 音色（散/按/泛）留在面板外——它是唯一会改变你怎么打的属性，换它就得换输入文法。
+ 汉字写不全时只报「这个谱字还没写全」并给出正确形状，不假装能指出缺哪一项：`parseJianziText` 只在写全时返回状态（半残对象会让识别面板把错误率算成 0），这是有意的契约。
+ 新增 `lastCommitted`：自动成字会把 state 清成空壳准备下一个音，若不单独记一份，「刚打完那个字」永远点不动「存为常用 / 存图」。

页面同步收三处抽屉：

+ 联袂五个按钮 → 「与后一音联袂 · 已组（X）/ 未组」折叠。
+ 演奏控制台 → 一条播放条（播放 / 节拍 / `4/4 · ♩72 · 正调` 读数），拍号与「播放带节拍」进「设置」抽屉；`<h2>` 转 `sr-only` 保住标题大纲。
+ 谱面疏密 / 行宽 → 「排版 · 疏 · 行宽 中」抽屉，aria-label 原样保留。

闸门同步：`smoke-browser.mjs` 新增「录入只有一个框」（断言不存在名为 点选/拼音/连打 的按钮、同一个框里写汉字有实时预览、回车清空）；`verify-layout-geometry.mjs` 与 `verify-layout-budget.mjs` 在 `selectOption` 前**只打开包住该 select 的那个 `<details>`**——「全部展开」会改变量到的几何，那就不是在量用户看到的版面。

台账新增 L-046（三个模式并排 = 让用户在「我还不会」的阶段先做架构选择）与 L-047（常驻输入框 + autoFocus = 载入即滚动），
并补两条诚实的缺口：首屏密度预算量不到首屏以下的卡片内部；只看首屏的计数会被「内容上浮」误导。

### 修：手机上要先滚 1.7 屏才见到键盘（2026-12-03）

改完录入区后跑真浏览器闸门，`减字键盘在首屏内可达` 仍是红的：**top=1128px**，屏幕高 664。
这条断言早就存在，但它是手动闸门，所以已经红了一段时间没人知道。

拆开量（390×664）：开场白 139 + 拆字演示 347 + 两个按钮 96 + 示例 44 + 工具栏 171 = 键盘在 1128。

+ **拆字块改左右排**（原来手机上上下排）：字 94px + 右侧 284px，每行刚好一行字，347 → 240px。
+ **两个按钮在手机上并排**：−54px。
+ **示例入口在手机上让位给工具栏那个下拉**：同一张卡片隔 100px 两份示例入口，−64px。

结果 **1128 → 880px**，闸门转绿。

### 修：输入框 autoFocus 让页面一打开就滚 700px（2026-12-03）

改成单框后输入框是常驻的，`autoFocus` 于是每次载入都生效：1440×900 下页面一打开就滚了 ~700px，
H1 与开场白直接跳到屏幕外；手机上还会弹出系统软键盘遮住半屏。这是这次改动**自己引入**的退步，
重定布局预算时才发现——两种视口量的首屏坐标全对不上。已去掉，改为点一下框（或 Tab）再输入。

### 修：布局预算重定基线，并说清为什么（2026-12-03）

`layout-budget.json` 重定为桌面 15（原 18）/ 手机 11（原 9）。
**手机数字是上升的，但不是变挤了**：首屏引导块从 347px 降到 240px 后，工具栏整体上浮进了首屏——
同一批元素从屏幕下方移到上方。整页可交互元素是下降的（手机 36 → 33，桌面 36 不变）。
这是一道只看「首屏」的闸门的结构性盲区，已记进台账。

### 修：抹 + 吟猱尾饰，弦序粘住右下角记号（2026-12-02 八续）

SVG 尾饰槽从 x 76% 起，而抹的弦序是 60% 的横条（x 20~80%）——两者交叠 4%。
放大看「四」的右端直接接上「吟/猱」的起笔，读成一个错字。

只在 `isTailSlide` 时把弦序收窄到 52%（右沿 72%，与尾饰留 4% 净空）：
木不跟着缩、吟猱大小不变；绰/急是内折记号（在字中间）、注在左沿，都不走让位。
收窄反而更贴字体——字体带尾饰时弦序挪到右侧列，只有 35.7% 宽。

新增契约测试覆盖吟/猱/细吟/飞猱四种尾饰 + 绰/注两种不让位；
变异验证把 52% 改回 60% 当场变红 1 条。

### 修：抹 + 绰/急 的记号压在「大」上（2026-12-02 六续）

这组减字在字体里自己也排不下——「大九六绰抹四」实测 **1.5em**：设计师把大/徽位上移、
记号塞在它们下方、木整体右移半格。谱列固定 1em，只能走 SVG 积木，而积木把绰放在
`part(30, 11.1, …)`，正好压住「大」的右下角，和木的起笔糊成一团。

先按字体在 1em 连字里给的位置（HarfBuzz 逐 glyph 量，不是目测）重排：

| 部件 | 改前 | 改后 |
| --- | --- | --- |
| 大 / 徽位 | y −1.9% / −0.7% | y −10.8% / −13.5%（字体 1em 连字的位置） |
| 绰 / 急 | `part(30, 11.1, 22, 20.8)` | `part(41.7, 23.4, 22.6, 21.5)` / `part(32.3, 22.3, 27.4, 22)` |
| 木 | 76.8%×47% | 51.5%×31.6%（2/3），右移 8% |
| 弦序 | y 73% | y 75%，随木右移 |

木右移 8% 是为了错开竖笔：字体移半格，1em 里只移得动 8%，但已经足够让绰的竖笔
不接上木的竖笔（接上就读成一个字多一横）。「注」是竖排三点水，左沿位置像偏旁，
实测比挪位清楚，**保持原样**；勾/挑那一路走字体 1em 版式，也不套用。

新增契约测试钉住四组槽位（绰/急/注/勾），三次变异验证都当场变红。

### 修：分位被塞进横扁槽，跟徽位糊成了一坨（2026-12-02 五续）

「十三徽 + 分位」是另一条会掉进 SVG 积木的降级分支——字体没有「十三 + N 分」的合体字形，
会把分位甩成第二个字（实测「大十三三勾三」2.00em，勾和弦序被挤到第二列）。
积木版看上去更糟：分位整个盖在徽位上，两个字糊成一团墨。

根因是槽的宽高比和字形**反着来**：

| 部件 | 字形本身 | 改前槽 | 改后槽 |
| --- | --- | --- | --- |
| 分位（三分） | 270×363，竖条 0.74 | 25×19 横扁框 1.32 | 18×24.3（同 0.74） |
| 弦序（六） | 41.6%×39.8% | 36×36（压窄 13%） | 41.6×39.6 |
| 徽位（带分位） | 字体用瘦版合体 26.8% 宽 | 36.2，按满格画 | 27 |

`preserveAspectRatio="meet"` 只按短边缩，长边留白。竖条塞进横扁框，宽只剩 13%、
还压成扁饼，再盖在徽位上自然就糊了。分位字形不是「分数写法」而是**竖长条**——
它本来就是给徽位右下角留的一条窄位。改后落在徽位右侧 78%~96%，
与徽位 50.9%~77.9% 只差 0.1%，相接不相压。

徽位收窄那一栏不是几何问题、是字形问题：字体对「徽位 + 分位」给的是**合体字形**
（`sm_9.6` = 268×379，九被重画成 26.8% 宽的瘦版、六分压扁垫在下面，一起塞进 em 方块）。
积木手里只有独立的九（36.8% 宽），按满格画就比字体大 34%——「大和九一样大、
不像一个字」就是这么来的。

⚠ 这轮踩了个坑，记下来免得再犯：一开始想把所有槽都改成「尺寸由 bbox 推出来」，
结果每个部件都放大了一倍。因为 `svg-paths` 的字形来源是**混合**的——勾/挑与忘机字体
完全同源（652×663 一模一样），但分位、部分徽位来自明代刻本，坐标尺度不是 1000 units/em
（「大」是 753 不是 374）。结论：**这份 path 表不能当字体度量用**，只能给死宽高、
靠槽的宽高比保证不变形。

加了两条契约测试（分位必须是竖条且不与徽位横向重叠、带分位时徽位必须收窄到 27%），
都做了变异验证：把槽改回 25×19、把 27 改回 36.2，两条当场红。

顺带修了同一类残留：一分/二分/四分/五分/七分/九分没有 SVG 字形，走文字兜底，
旧兜底位置 `left: 58%` 正好落在徽位框（50.9%~87.1%）正中间——兜底的字直接压在徽位上，
和分位字形那条是同一个错，只是只有这几个微分才看得到。一并挪到 78%，同样加了测试。

### 修：抹 + 走手音的积木里，弦序只有「一粒芝麻」大（2026-12-02 四续）

「抹 + 走手音」是唯一还会经常出现在按音段落里的 SVG 积木分支（字体对「大九六绰抹四」
渲染出来是坏图：上面「大九」被顶到 em 框外、和底下「抹四」断开成两截，上半截还会压到
上一行简谱）。所以这条降级换不得，只能把积木本身摆对。

量了字体自带的「大九六抹四」（600px 渲染，逐像素取墨迹边界），发现两处差得很远：

| 部件 | 字体实测 | 改前 | 改后 |
| --- | --- | --- | --- |
| 木（抹） | x 11.7%~88.2%（76.5% 宽）、y 24%~72.8% | 84.8% 宽、下沿 76.6% | 76.5% 宽、止于 70.8% |
| 弦序（四） | x 20.2%~80%（59.8% 宽）× 26.8% 高 | **20% 宽** | 59.8% 宽 × 27% 高 |

弦序那一栏是结构性问题：字体把弦序**压成横条**排（宽高比比字形本身扁 2.3 倍），
而积木用的是 `preserveAspectRatio="meet"` 等比缩放——方形字形塞进扁槽，只能缩到 20% 宽，
远看就是木底下的一粒芝麻。现在给 `GlyphSVG` 加了一个 `stretch` 开关，
**只**给「抹」这一处的弦序用；其余分支（打/摘、十三徽带分位）仍是等比，
否则所有字形都会被拉扁。

同时把「木」按字体比例收小：旧槽 `part(0, 24.7, 100, 51.9)` 让它比字体大一圈、
还低 5.6%，正好压在下面那个弦序上。新槽宽高比与字形一致（`rh_mo` 768×470 ≈ 1.63），
不再白占地方。

加了一条契约测试：抹的弦序必须有且只有一处 `preserveAspectRatio="none"`，
十三徽带分位一处也不许有。变异验证过（把 `stretch={isFlatAction}` 改成 `stretch`
当场红一条）。

未做的：「大」「九」的相对大小仍与字体略有出入（字体里「九」更小、更靠右），
这一处没量，留着以后按同一套方法对齐。

### 修：降级条件过度覆盖——打/摘/擘 本来字体就能渲染（2026-12-02 三续）

上一条说「除擘/劈外全部连字成功，而擘字体没有这个连字」，据此把「打/摘/擘」整类划给
SVG 积木。**这个判断是错的，错在测错了对象。**

`right_action_glyph()` 会先把键盘符号换成显示字再交给字体：「丁→打」「倽→摘」
「尸/擘→劈」。我当初量的却是映射**之前**的字符，于是「大七擘六」得到 6em，
「散丁六」得到 5.33em——那些字在字体里本来就不该出现。换成映射后的真实文本重测：

| 组合 | 旧测量（映射前） | 真实文本 |
| --- | --- | --- |
| 大七擘六 | 6.00em | 大七**劈**六 → **1.00em** |
| 散丁六 | 5.33em | 散**打**六 → **1.00em** |
| 大倽六 | 6.00em | 大**摘**六 → **1.00em** |

方法也换了：不再靠试渲染猜，而是用 HarfBuzz（与浏览器同源的 shaping 引擎）把
左手 5 × 徽位 13 × 分位 2 × 走手音 4 × 右手 8 × 弦 7 × 尾饰 5 = **145,600 个组合**
全表跑一遍，按「无尾饰必须收进 1em / 有尾饰只许多 0.62em」判定，再和浏览器实测对账
（`大七勾六` 1em、`大九六吟勾四` 1.5em、`大十三六勾四` 2em，逐项吻合）。

结论：真正只有两类做不到——

+ **「十三」徽 + 分位**：2em，分数被甩到主字下方，记成别的音位。
  十一、十二徽接分位都是 1em，旧条件写 `hui.length > 1` 把三者一锅端了，现在收窄到 `hui === "十三"`。
+ **「抹」+ 走手音**：1.5em，字体没有这条连字（「抹」单独用是好的）。

于是降级条件从 7 个右手 + 两字徽位 + 抹走手音，缩到这两条。打/摘/擘 全部回到字体整字。

顺带统一渲染入口：字典页、频率面板、两个识别器原先**直接调用 `SvgJianziBlock`**，
绕过了分支判断——最该展示字形美的字典页反而全是积木拼装（哪怕「散勾三」字体完全支持）。
四个组件统一走 `JianziBlock`，`jianzi-recognizer.tsx` 里那句「字体 GSUB 优先，SVG 降级兜底」
的注释这才和实现对上。字体分支同时补上 `data-jianzi-block` 锚点：块内文字按方块等比缩放，
缺了它可读性审查会把 0.24em 的「泛」标记当成「正文小于 10px」告警。

测试改成锁契约而不是锁实现：不再断言「有没有 svg」，而是断言「映射后的文本是什么」
（`丁→散打一`、`擘→大七劈六`），并覆盖两种写法（键盘符号与显示字）。变异验证过：
把 `["打","丁"]` 加回降级条件，当场红。

### 修：泛音不再拆积木——主体交回字体，只把「泛」当标记（2026-12-02 再续）

前两条把字距、块高改对了，但泛音仍是「积木拼装」：SVG 分支里「大七」和「勾六」是两块独立
图形，中间一条白带，远看像两个零件叠着。根因不是槽位没调好，而是**这条路走错了**。

实测：字体对泛音本来就有完整连字——「大七勾六」「大九挑四」「中七勾二」都是整整 1em
一个方块，「大」的撇直接延伸成「勾」的左竖，笔画贯通。旧实现整类降级成 SVG，只是因为
**「泛」这个字被字体画在 em 上方（y -17%~-2%），40px 下只剩 6px，糊成一个点还会撞简谱**。

所以改成：主体（「大七勾六」）交给字体连字，「泛」单独用楷体写一个 0.24em 的小字叠在顶部。
容器 1.3em、主体居中（与其他分支同一基线），「泛」贴顶放，底边与主体墨迹上沿轻微相接——
刻本里的「泛」本来就是这样贴着主字的。试过「主体贴底、上方留 0.3em 装 0.28em 的泛」：
字更大，但泛音字比同行的散音低 6px，混排时一眼看出「这一段往下掉了」，回退。

顺带扫出一个**早就存在的溢出**：左手 5 种 × 徽位 4 个 × 右手 6 种 × 弦 7 根 = 840 个组合，
除「擘/劈」以外全部连字成功；而「擘」字体**根本没有这个连字**，实测渲染成 **6em**
（一个字加五个散字），会把整列撑破。它此前既不在降级条件里、也不在字体支持范围内，
一直静默溢出。现在把 擘/劈/尸 并入 SVG 降级。

验证：116 文件 / **1564 例**全绿；覆盖率 lines 94.4 / branches 84.35 / functions 92.57
（阈值未动）；可读性 16 页 PASS、布局预算与几何闸门全过；390px 无横向溢出；
谱面实测所有泛音块宽 40px，无一处被撑开。

### 修：减字方块高度两条路径终于同源（2026-12-02 续）

上一条留了个尾巴：散音走字体分支（行盒 1.2em = 48px）、泛音走 SVG 分支（1.3em = 52px），
同一行里一高一低。这条补上，并顺手收掉两处「看不见但摸得出」的空白。

**一、块高同源。** 新增 `SCORE_JIANZI_BLOCK_EM = 1.3`，两条分支都读它：字体块把
`lineHeight: 1.2` 换成这个常量，SVG 块的 `numPx * 1.3` 也改成读常量。列高中位数实测
**149.5 / 149.5**（改前 145.5 / 155.5，差 10px）。取 1.3 不取 1.2：SVG 分支的槽位是按
1.3em 排的（泛音带 0.3 + 字身 0.85 + 下沿 0.15），压到 1.2 会把整套槽位挤扁；字体分支
放大到 1.3 只是上下各多 2px 留白，字形大小不变。
两条测试钉的是**同源**而不是某个数值：常量改了不会红，只有某一侧又被写死才会红。
做过变异验证——把 `lineHeight` 改回 1.2，两条当场失败。

**二、减字下方多出的 6px。** 减字块是 `inline-flex`，放在 block 容器里按基线排，底部会
留下 descent 空白：实测宿主 58px 装 52px 的块，多出的 6px 全堆在减字与节奏线之间，
一行谱看下来像字下面空了一块。宿主改成 `flex justify-center` 后，宿主高就等于块高。

**三、「泛」重新定尺寸。** 上一版 0.24em（9.6px）在 8 倍放大下才勉强读得出，整行看是一个
小墨点。试到 **0.28em（11.2px）+ 下移 0.01em**：底边贴住左手槽顶（-1.9% ≈ 11.24px）不压
「大」的起笔，顶边与上方简谱数字留 4.4px。中间试过 0.3em + 上提 0.02em——字更大，但顶边
越过块顶 0.8px，与简谱数字挤成「5泛」一坨，第一眼全被这个标记抢走。宁可小一号，也要留呼吸。

验证：116 文件 / **1562 例**全绿；覆盖率 lines 94.4 / branches 84.31 / functions 92.57
（阈值 94/84/92 未动）；可读性 16 页 PASS、布局预算与几何闸门全过；390px 无横向溢出。

还剩的差距不在这一层：泛音 SVG 的「勾」是独立一根粗竖，而字体里它与「大」的撇**共用
同一条线**——这是积木拼装的上限，不动字形数据就追不平。

### 修：减字谱远看是「一排符号」，不是一行谱（2026-12-02）

用户把话挑明了：**减字谱是核心，它不好看，别的功能都推不动**。于是按两条量：
字与字的间距、单个减字像不像一个字。两条都不合格。

**一、字距**。列宽 72px、字号 34px 时，减字只占列宽 **47%**，字与字之间净空
**1.47em**。对着《神奇秘谱》《广陵散》的影印页看，刻本里字几乎是相接的——我们那
不是「疏朗」，是「一个字一个白框」，远看像一排孤立的符号。改成列宽 52px、字号
40px：字占 **77%**，净空 **0.3em**，笔画不碰又连成一行。
两条闸门钉进 `score-bars.test.ts`（占比 ≥70%、左右各留 ≥8px），
以后谁只放大字号不改列宽，会直接红。

**二、方内部件**。泛音走的是 SVG 积木降级分支，那条分支的槽位一直是手调的百分比。
这次把字体**自带的**合成结果量了一遍（600px 渲染 → 逐连通域取包围盒 → 换成 em
百分比），差距大到不是「再调调」的量级：

| | 我们（旧槽位） | 字体实测 |
| --- | --- | --- |
| 「大」与「七」之间 | 空 26% | 空 **1.3%** |
| 右手外壳宽度 | 100%（顶格） | **65%** |
| 「大」的高度 | 28% | **34.5%** |
| 「七」的高度 | 27% | **32%** |

三处迭在一起，就是「一个框里散着几块零件」。现在整张表按实测重写（大 12.3%→49.5%、
七 50.8%→87%、外壳 14.3%→79.5%、弦序 26%→65%），方块总高同时从 **1.4em 收到 1.3em**：
旧值比字体块（1.2em 行盒）高 8px，同一行里泛音列和散音列一高一低。现在泛音与非泛音
总高一致，列高差从 14px 降到 4px。

另修一处早就该修的：「泛」在 40px 方块里只剩 16.8px 宽，三点水糊成一个点，读起来
像「反」；改用正文字体写这个标记（0.24em），并给它留 0.06em 净空，不再压着「大」的横。

未做的：散音（字体分支）列高 48px 与泛音（SVG 分支）52px 还差 4px，要彻底齐平
得改字体块的行盒，会牵动所有散音行的节奏，这轮没动。——**同一轮补齐了，见上一条。**

### 修：八度改成硬约束——顺手挖出「两边的八度根本不是一个坐标系」（2026-12-01）

上一轮把 L-037 记成「八度只罚 8 分」。按用户拍板的「八度改硬约束」动手时才发现，
8 分只是表象：

> 前端 `JianpuNote.octave` 不带点 = 0；`Tuning::open_strings()` 把不带点的 `1`
> 记作 **1**（它是「谱面记号」，不是绝对音高）。两者直接相减，八度差**永远算出 ≥1**——
> `OCTAVE_PENALTY` 从头到尾在给所有候选乱罚分。不是分给少了，是量的不是同一件事。

修法三步：`table_pitch()` 一处换算（+1，有注释）→ `lock_octave()` 目标八度可达时只留
`octave_shift == 0`，不可达才放宽且逐条标出 → `arrange_sequence()` 再过滤一道，
不可达时**宁可留白**。界面上差八度的候选会标「低/高八度」（`candidate-chip.tsx`）。

连带有五处旧断言其实是**把错当成了对**，改的是测试不是实现：一弦散音是 `5,` 不是
无点的 5、蕤宾五弦是不带点的 4、慢角三弦是 `7,`；「7 个连续散音」那段谱的 7 个散音
本来就是靠错八度候选凑的（1·2·3· 在目标八度里没有散音），换成 `5 6 3 6 5 6 3`。

闸门从两条 `#[ignore]` 变成 `crates/taiyin-core/tests/octave_invariant.rs` 四条真闸门
（首名在目标八度 / 整张表不许混别的八度 / 不可达带 shift / 编排不许改音高 / 宁可留白），
三条变异都真红过。对外数字 **34 → 7**（同八度内落点数），四处同步，
`verify-public-numbers` 直接跑 WASM 复核。

⚠️ 副作用记进诚实清单：高音区（正调上无散音可用的音）现在默认落成泛音
（评分 127 vs 按音 103）。音高对，但整句泛音未必合琴理——属评分口径，等琴人看真谱再定。

### 修：pitch 里「近十亿人口」是错的（1950 年代是 6 亿）；一并补上扬州年产量（2026-12-01）

田青 2023 年昆古会换届讲话里给了两个数，正好能校正我们引用里的两处：

+ 他说 1950 年代那次全国琴人普查「中国大约有 **6 亿**人口，琴家不到百人」。
  `docs/pitch.md` 原写「一个**近十亿**人口的国家」——十亿是 1980 年代的事，
  1950 年代（1953 年第一次人口普查）是 6.02 亿。分母写大四亿，等于把「只剩这些琴人」
  这句话说轻了，而且是可核对的错。
+ 他说扬州古琴年产量疫情前 **20 万张**、疫情后仍有 **15 万张**，十年约百万张流入市场。
  我们原来那句「每年销量无法统计」在 2019 年是实话，到 2023 年已经被他自己改了。

改法上守住原有的引用纪律：注明出处与年份、留在 `pitch.md` 不进产品文案、
并且保留他自己的保留——「一张古琴不见得一个人弹」，这是**产量**不是人数。
`2.3` 那句判断（膨胀的是学琴的人，不是会打谱的人）不因此松动半分。

### 文档：原作者自己把「形制象征」剪掉了——这条比我们自定的分法更硬（2026-12-01）

`docs/culture-sourcing.md` 新增第三个案例。上一轮把「13 徽＝12 个月加闰月」判成象征层，
理由是我们自己的判定问句；这一轮找到了外部证据——田青在同一批材料的**短时对外介绍**里
自己把它删了：

> 「我讲古琴几根弦，三尺六寸五分，代表一年 365 天？这些太虚了，她们听这个没意义。」

他换成的是「琴者，禁也」：其他乐器向内向外发散，古琴是由外向内的。这仍是**一句能被
追问的话**，不是象征也不是排比——正好是我们写产品说明该有的那种句子。

同篇补一条边界：**文化判断不能当功能判据**。「向内不向外」查了产品（无排行、无评分、
无成就徽章；分享的是曲谱不是成绩；练习记录只存本机）→ 不构成约束，也没有可改的代码。
反过来说，拿一句引文去删功能，是「把象征写成成因」的镜像错误。

顺带落了「真」在本文档唯一站得住的落点：首屏引导补一句，说明「先听一首」听到的是
**合成音**（核对音高与节奏），不是演奏录音。

### 修：「音高」一直被实现成「音级」——八度只罚 8 分，高音区默认落点低一个八度（2026-12-01）

田青引吴文光给打谱的定义时，后面还有半句：「这种创造性是以**再现**为前提的——
有规律，有师承，有谱面以外规律性的东西。」译成代码就是：**落点的音高必须等于原谱音高**。

顺着这条不变量核了一遍，发现它从来没被守住过：

+ **候选**：目标 `5·` 在正调上有 40 个候选，其中 12 个就在目标八度、最高 127 分；
  首名却是「散六弦」的 5（**低一个八度**），142 分。因为八度差只扣
  `OCTAVE_PENALTY = 8`，而散音满分比按音高 45——8 分压不住 45 分。
+ **编排**：一段 5 6 1 2 3 5 6 的级进，为断开 7 个连续散音，把第 5 音（目标 `3`）
  换成「五弦泛音」，实际响 **`3·`**，高一个八度。谱子放出来就是错音。

闸门也没拦：`test_every_candidate_matches_target_degree` 断言的只有 `number`，
编排那侧只数技法（`longest_open_run` / `non_open`）。两条都绿，两条都在测「音级」。

**这次不改算法**，因为改法牵涉产品口径：把 8 提到 60 只坏 1 条测试，而那条恰好是
「断开散音连缀」——说明现有断法依赖错八度候选，罚分不是解，**硬约束**才是。
硬筛之后「34 个位置」会掉到个位到十几，对外数字要一起改口径。

落地的是三样：复现用例 `crates/taiyin-core/tests/known_octave_gap.rs`（两条，`#[ignore]`，
修好删掉注解即变闸门）；台账 `docs/error-ledger.md` **L-037**（根因、影响面、修法三步）；
`docs/adr/0004` 增「有规律 / 有师承 / 谱面以外」三层映射，并把状态从「已符合」改为
「一处例外」，明确**修好之前对外不说「音高一定准」**。

### 修：减字谱断代不写「唐末」这一家，去掉与「最早实例是南宋」打架的「千年」（2026-12-01）

田青说减字谱「从公元七世纪的唐代产生」，产品页写的是「由唐末琴家曹柔创立」。
两句话差约两百年，按新立的准则（可核对的事实必须准确）不能放着。

查证结果三种说法并存：七世纪无直接文献支持——现存唯一的文字谱《碣石调·幽兰》
抄于武则天时期（7 世纪末），此时减字谱尚未出现；曹柔的年代有唐末（多数说）、
中唐、盛唐（约 730 年生）三种；而**现存最早的减字谱实例是南宋姜夔《古怨》**，
这是硬证据。

改法：产品写「**唐代**琴家曹柔」——「唐代」是各家共识，不替学界选边；考据留在
`docs/culture-sourcing.md`，不写进科普页。

顺带修掉一处自相矛盾：原文「沿用千年而未被取代」，但既然承认现存最早实例是南宋，
从南宋算不足千年。改成「沿用至今」。

另外补了一段对读者真正有用的内容：**为什么非减不可**——《幽兰》把每个音的指法
都用文字写成一大串，一首曲子连篇累牍。这正好接上后面「一个减字怎么读」的章节，
也是「减字谱由文字谱演化而来」这句话的实物依据。

### 文档：文化说法分三层采信，象征进了「解释位」就会算错音（2026-12-01）

田青《古琴的人文精神》「敬天地」一节有一段形制描述：琴长 3 尺 6 寸 5 分＝365 天、
13 徽＝12 个月＋1 个闰月、面圆底平＝天圆地方、龙池凤沼 / 岳山雁足 / 七弦配五行与文武。

先核对了代码，全部对得上：`BOARD_STRINGS = 7`、`BOARD_HUI = 13`、`HUI_TICKS` 13 项
（7 徽 0.5、1 徽 0.125、13 徽 0.875，有测试钉着）。所以这次不动实现。

真正的风险在这一句上：「13 徽代表 12 个月加一个闰月」。它是**象征解读**，回答的是
「这件器物承载了什么」，不是「徽位为什么是 13 个、位置为什么在那儿」。混起来会出事：
真按 13 等分排，一徽从 1/8（0.125）变成约 0.077，**按出来的音是错的，而图上看着
毫无异样**——正是最难发现的那类错误。

新增 `docs/culture-sourcing.md`，把古琴文化素材分三层（可核对的事实 / 有出处的判断 /
后起的象征解读），给出唯一一条可复用的判定问句——**这个说法能解释「为什么这个音是
这个音」吗**——并盘点了产品里已有的五处相关文案，避免以后重复或自相矛盾。
`qin-board.ts` / `qin-fingering.ts` 的常数注释加了指回该文档的防错说明，
`CLAUDE.md` 挂了一节，AI 协作者改文案前会读到。

没有把这段原文搬进产品：`jianzipu` 页已有更准确的说明（弦长分数 + 七弦十三徽的
演变史），把象征说混进去，会让事实给附会让位。

### 文档：把「不做一键成谱」的依据从「做不到」升级成「这谱种故意留白」（2026-12-01）

ADR-0004 原来只说了能力层：打谱的判断依据是版本、指法习惯、气口，工具没有这些。
这个说法有个漏洞——它把结论挂在「AI 还不够强」上，等于给「等模型再强一点就能
一键成谱」留了口子。

田青《古琴的人文精神》（《中国音乐学》2010 年第 4 期）第五节「敬后人」给了更硬的
一层：减字谱能准记绝对音高、**不记时值**，长期被当成「不完备的乐谱」，真正的原因是
为后人留下创作空间。他引吴文光——打谱是「在古琴之上创造性的再现性的重建古人的
音乐」；而五线谱定量定性不可改变，钢琴家弹莫扎特只是阐释者，空间极有限。

于是约束从「我们做不到」变成「**这个谱种特意留了白，填掉它就是把古琴最独特的
地方拆了**」：前者是能力问题，后者是分寸问题。ADR-0004 新增背景小节记录这条依据；
`docs/pitch.md` 新增「附三：为什么不做一键成谱」，给两层分开的对客说法与一句话版本；
2.4「一谱多本」补一句背景——那是打谱会的原生形态，不是我们发明的协作功能。

引用纪律单列了一条：田青反对的是「把创新当成迷信」，不是「古琴不许创新」，
他原话是「在艺术领域复古与创新同样重要」。简化成「古琴不能改」会被一句反问
「那你们不也在改吗」打回来。

同时逐个核对 `pitch.md` 被外部引用的行号全部未漂移——`scripts/glyph-inventory.ts`
引的 163，`docs/teacher-trial-kit.md` 引的 207-226 / 211 / 212 / 213 / 217 / 222 / 223。
新增内容一律追加文末，或接在 2.4 段尾，不插行。

### 修：时值闸门红着、CI 却是绿的——一次红而不响 + 一条永远红的判据（2026-12-01）

给核心补属性测试时顺手跑 `just verify-contracts`，发现时值码闸门本地报 3 条 ✗，
而同一条命令在 CI 里步骤是绿的。两个独立的坑叠在一起。

**坑一：`A && B` 让基线的红在 CI 里消失。** 步骤写成
`node X --self-test && node X`，而 `bash -e` 的规则是「-e 忽略 AND 列表里
除最后一个以外的命令」——A 失败时 `&&` 短路，列表以 1 收尾却**不触发 -e**，
步骤继续判绿。四道步骤都中招（定弦 / 时值+领域 / Agent 文档 / 对外数字）。
现在一律**一行一个脚本**，步骤注释写清原因，防止被「顺手合并回去」。

**坑二：被检查的那张表已经不存在了。** 12-01 文本导出迁进 `score_text.rs` 时，
前端的 `DURATION_CODE`（汉字 → 码数字）一并删除，闸门却还在要求它存在——
它守着一个不存在的契约，于是永远红。

判据重设而不是把表加回去（加回去就是第二份拷贝，正是这闸门当初要消灭的东西）：

1. `DURATION_TOKENS` 汉字集合 == TS `Duration` 联合；
2. `units_of` 时值集合 == TS `Duration` 联合；
3. **`码数字 × 拍数单位 == 32`**（一张全音符 = 32 个 1/8 拍单位）。

第 3 条是这次赚到的：用一条**算术不变量**替掉「两张表逐项相等」，
不需要第三份拷贝当裁判，任意一边漂了乘出来就不是 32。
`--self-test` 8 条变异全部重写（其「`units_of` 把四分算成 4 单位」过去只能靠
前端表兜底，现在被算术直接抓住），实跑 `7/7` 契约项 + `8/8` 变异全绿。

两条通用规则进台账：**判据不是「CI 绿不绿」，是「把它弄红，CI 会不会真的红」**；
**永远红的闸门在有人真看之前，等于永远绿的闸门**。

### 属性测试补到「编码」与「解析」：往返不变量守两块双向转换（2026-12-01）

`docs/error-ledger.md` 的诚实清单里一直挂着一条：属性测试只覆盖音高，
减字序列化与简谱解析都没有。这两块恰好都出过事故形状——
减字状态漏一个字段就被当成「没改过」（`structureMark`，11-30）、
时值表被三端各抄一份（附点算错表现为「像跑调又像排版错」的玄学故障）。

新增 `crates/taiyin-core/tests/props_codec.rs`，11 条性质、每条随机 256 组：

+ **减字码**：完整减字一定编得出码；「解码 → 再编码」回到同一串（码是规范形）；
  大小写与空白不敏感；任意乱写要么报错、要么给出**完整且能再编码**的状态
  （半成品是最坏的输出——界面画半个字、文本谱留空，而调用方以为成功）；
  缺任一必需部件必须拒绝，把「宁可不给码」的承诺变成断言。
+ **简谱解析**：单个合法片段一进一出、`raw` 原样回显；分隔符（空格/制表/竖线/换行）
  不参与语义；**延音线只给末项加拍、绝不新增项**（写坏的样子很隐蔽：
  谱面看不出差别，播放多弹一次，导出再粘回整拍消失）；
  任意乱写（含中文、emoji）不 panic 且每项 `(时值名, 附点)` 能反算回同一单位数；
  同输入两次解析完全一致。

关键设计：**有损的地方必须显式列出**，否则「有损」和「bug」在测试里长得一样。
`canonical()` 只放过两处、都引得到规格原文——散音忽略左手与徽位（空弦不按），
泛音丢掉走手音（虚按取音、滑不动）。除这两条外一个字段都不许丢，
所以以后给减字加字段而忘了同步编码，往返立刻对不上。

变异验证 5 条（删走手音编码 / 最长匹配顺序失效 / 附点四分写成附点八分 /
延音线拆成两个音 / 逗号当分隔符），全部按预期变红，报错直接指到具体字段或时值。

放 `tests/` 而不放 `src/props.rs`：这些性质全走公开 API，验的是对外契约；
且 `crates/taiyin-core/src/**` 一改就要重跑 `just rebuild-probe-wasm` 并提交三份产物，
**纯测试代码不该产生这个成本**。`cargo nextest` 默认跑 `tests/`，CI 无需新增 step。

放进去当天 CI 就红了一格，暴露出闸门口径比注释宽：`scripts/verify-wasm-fresh.mjs`
写着「只覆盖会进入 wasm 的文件」，实现却扫了整个 crate 的 `.rs`——加一个测试文件
就判 WASM 过期（28 → 29 个文件），要人重建一个字节不会变的产物。
已把 crate 根下的 `tests/` / `benches/` / `examples/` 从指纹里排除
（`src/tests/` 这类模块目录仍算 lib 代码）；变异验证过：给 `pitch.rs` 加一行注释仍报红。

验证：`cargo nextest run -p taiyin-core` **428 条全绿**（原 416 + 新增 12），
`cargo fmt --check` / `clippy --all-targets -- -D warnings` 干净；未动 `crates/**` 生产代码。

顺带把 L-028 补完整：变异红了之后还原源码，`cp` 若与上一轮编译同秒，
**mtime 没前进，cargo 会继续跑变异版**——这次就因此得到一条假反例，
`touch` 一下才现原形。规则已写进台账。

### 文档：把「打谱」的两个义说破，自动化边界写成 ADR（2026-12-01）

产品叫「打谱工具」，而琴界的「打谱」是**二度创作**：对着只有指法、没有节奏的古谱，
考订版本、定节奏与句读、反复试弹，最后形成一个可传的定本（「打谱会」就是一群人对着
同一部古谱各打各的再互相比对）。软件界借这个词指「记谱排版」，所以我们不算用错名字，
但两个义不说破，被琴人一问就露。

新增 `docs/adr/0004`：**自动化只给候选与理由，永不静默覆盖用户已做的判断**，四条约束
（默认不应用 / 可逐项改 / 有据可查 / 可撤销）。逐处核对过现有三处自动化
（简谱翻译、智能编排、AI 优选）都是「候选 + 用户点确认」；落回曲谱是**追加**
并报出数量，候选算不出来时保留简谱、减字留空——**宁可留白不编**。
结论是现状已合规，不需要改代码；这条 ADR 的价值是把「碰巧这样做」变成「以后不许破」。

`docs/pitch.md` 新增「附二：术语与时机」：两个义的对照表、被问「你们能做打谱吗」的答法、
三句史实（1950 年代全国琴人不足 100 位 / 2003 年入选 UNESCO 名录 / 今天扬州近千家
斫琴作坊）以及引用纪律——注明出处、不进产品文案、别推论成「市场大所以能做」。
顺带修正档 3 里「拍一张老谱照片识别」这处过期表述（图片识别已判定结构性失效）。

`scripts/verify-publish.mjs` 的 `BANNED_COPY` 由 6 条增到 10 条，加进「AI 打谱」
「自动打谱」「一键打谱」「自动定节奏」——这四类说法都把人的判断写成了产品能力。
`--self-test` 30/30、`--copy-only` PASS。

### 弦序汉字收敛为单一来源（2026-12-01）

「一二三四五六七」在前端有 4 份，写法都是 `indexOf(x) + 1`：送音高查询、送排期 /
MIDI、算空弦音高、调音器认弦与弦标签。写法一模一样所以看不出是重复——直到有一处
把下标改成 0 起、或表里多一个字。后果不是报错：「散挑三」被算成二弦或四弦，
音高差一个四度，页面照常出声。

现在只有 `tuning.ts::STRING_TOKENS`，配 `parseStringNumber` / `formatStringNumber`
两个方向换算。两者遇到空值、不认识的字、越界序号都返回 `null`，不默认成一弦。

### 修复：只改结构记号时「未保存修改」判不出来（2026-12-01）

给某个音加上「少息 / 大息 / 再作」这类结构记号后，页面不认为曲谱改过：
刷新、关标签页都不提示，载入别的谱直接覆盖，那处记号就没了。

根因是判断「有没有未保存修改」用的曲谱指纹里，**漏了 `structureMark` 一项**。
`structureMark` 是后来才加进减字类型的，加的时候没人想起指纹；手写的固定顺序元组
只列了当时记得的 8 个字段，漏掉的字段不会报错，只会让改动被当成「没改过」。

修法不是补一项：把字段清单改成 `satisfies Record<keyof JianziState, …>` 的取值表，
**以后给减字或音符加字段而忘了同步指纹，`tsc --noEmit` 直接报错**。顺序仍由对象字面量
固定，服务器返回的 JSON 键序不同也不会误判。顺带把这一层测试从「抽几个字段试试」
改成逐字段循环 + 列长断言（每列 15 项：4 简谱 + 9 减字 + 歌词 + 联袂）。

验证：删掉 `structureMark` 那一行 → 运行时红 3 条、`tsc` 报 `Property 'structureMark'
is missing`。前端 115 文件 / 1534 例全绿。

### 文本导出归位核心（2026-12-01）

导出的 `.txt` 对照谱（简谱 / 减字 / 歌词 / 减字码四行）以前由前端 130 行自己排版。
这段代码不碰浏览器 API，但**排版规则是有意义的口径**：四行必须在小节线处同时
断开，否则上下错开一格而单看哪行都正常；结构记号（少息、再作）不在四宫格、
也不在减字码体系里，漏挂一次「导出再读回」就把记号吞了；休止符在码那一行要占位，
不占位粘回时整拍消失。这三条各端抄一份，漂移的表现都是「看着都对、粘回去对不上」。

现在排版在 `crates/taiyin-core/src/score_text.rs`，WASM 导出 50 → 51
（`format_score_text`），前端只剩拼 wire 与触发下载。

逐字符等价同样**证明过**：迁移前先用旧 TS 实现产出两份文本（7 个音覆盖散音 /
按音带走手音 / 休止符 / 泛音带结构记号 / 八度后缀 / 只有谱字没有简谱 / 分数与附点），
Rust 与前端各复现一遍。前端那一遍钉桥接——`structureMark` 忘了塞进 payload 时
Rust 单测全绿，导出却少了〔少息〕。

两处只在实测里看出来的东西：`padEnd(4)` 数的是 **UTF-16 码元**而非字符，
歌词里出现一个 emoji 就会少补一格、上下错开（黄金样例抓不到，已单独一条测试）；
TS 那三处 `if (!x)` / `if (title || tuning)` 是 falsy 判断，**空串也算没有**，
照搬到 Rust 会多出三种「多一个空格 / 多一行 `#`」的差异，统一收成「空串 = 没有」。

**一处行为变化**：引擎未就绪时不再降级成「不带码的三行」。那条路里减字行会走
字形降级拼接（`散乚七` 而不是 `散挑七`），也就是**导出一份内容错的文本**、
用户还当它是对的存下来。现在直接提示「文本导出失败」。

### WAV 导出编码归位核心（2026-12-01）

导出的 `.wav` 以前由前端自己拼 44 字节头 + 逐样本转 int16。渲染（`OfflineAudioContext`）
与下载（`Blob`）必须留在浏览器，但**编码**不碰任何浏览器 API，却只有网页能用；
App 与小程序要同一份能力就得再抄一遍容器格式，抄错一位的表现是「浏览器能播、
剪辑软件打不开」。

现在字节由 `crates/taiyin-core/src/wav.rs` 出，WASM 导出 49 → 50（`encode_wav`）。
这是本仓库第一个不走 JSON 的导出：输入是几十万个浮点样本，套 JSON 会让每个数字
变成十进制字符串、体积翻几倍，所以 `&[f32]` 直传（只搬一次内存）。帧数不单传，
由 `样本数 / 声道数` 推出——少一个参数就少一种「头里的帧数和数据对不上」的错法。

「行为没变」同样**证明过**：迁移前先用旧 TS 实现跑出三组字节（越界样本 / 双声道
交错 / `NaN` 与 `-0` 等退化值），Rust 与前端的 WASM 桥各复现一遍。前端那一遍
钉的是桥接——声道拼错、参数传错位时，Rust 单测全绿、网页导出的音频却不对。

两处「看着显然、实测不然」的发现：

+ **`clamp(-1, 1)` 在 Rust 侧是冗余的**。Rust 的 float→int `as` 是饱和转换，
  `|s| > 1` 时正好落到 `i16::MAX`/`MIN`，与「先夹再取整」逐值相等；而 JS 的
  `DataView.setInt16` 是取模回绕（2.0 会写成 -2），所以 TS 那道夹**必须**有。
  删掉冗余的夹并补一条测试钉住「饱和而非回绕」，避免以后被改成 `as i32 as i16`。
+ **正数分支必须按 f64 乘**。乘 `32767` 的乘积需要 39 位有效位，f32 装不下：
  实测随机 300 万样本里 2058 个差 1 个 LSB（`0x3f0d191a` × 32767：f64 → 18059、
  f32 → 18060）。负数分支乘 `32768` 只是移位，不受影响，所以随手抽几个样本看不出来。

**顺带修掉一条「静音轨」出口**：引擎未就绪时排期是空表，原先照常渲染出一条
时长正确、完全静音的轨，用户下载完打开才发现没声。现在渲染与编码都直接报错，
由导出入口统一提示失败（上一轮加的按钮门控已挡住绝大多数情况，这是兜底）。

### MIDI 导出归位核心（2026-11-30）

导出的 `.mid` 以前由前端 221 行 TS 拼字节。这段代码不碰浏览器 API，只是
「时值 → tick、谱字 → 音高号、事件排序、VLQ 编码」，却只有网页能用；
App 与小程序要同一份能力就得再抄一遍，而这种二进制格式抄错一个字节序
不会报错，只是别的软件打不开。

现在字节由 `crates/taiyin-core/src/midi.rs` 出，与播放排程共用 `column_midi`、
与谱面排版共用 `duration_to_beats`——「谱面上几个音、听起来几个音、导出几个音」
不会再各算一套。WASM 导出 48 → 49（`encode_midi`），前端只剩转 wire 与触发下载。

「行为没变」是**证明过**的，不是声称的：迁移前先用旧 TS 实现跑出一份 6 个音的
`.mid` 字节（覆盖简谱兜底 / 歌词 / 谱字优先 / 休止 / 八度记号 / 泛音力度，
选项覆盖中文曲名、bpm 72、3/4 拍、基准音 415），存成黄金样例；Rust 必须逐字节
复现它，前端薄壳还要再复现一次（证明 `Vec<u8>` 过 WASM 桥没被截断）。
原有 20 条 SMF 语义断言一条没改，全部照过。

一处行为**有意变化**：时值名不认识时现在直接报错（「第 3 个音：未知时值名
『三十二分』」），不再静默按一拍导出。一个错拍的谱拿去合奏，听感是「合不上」，
比报错难查得多。

**引擎没就绪时导出项禁用**：wasm 在慢网络下要等几秒，这段时间点导出只会得到
一句「MIDI 导出失败」。现在按钮是灰的、写着「核心引擎还在加载，几秒后再试」，
就绪后自动恢复。顺带查清一件事：谱面在引擎未就绪时会先显示内部字形
（`散乚七`），就绪后**会自动**变成 `散挑七`（实测就绪后 6ms 更新），
不是「降级结果被固化」——那只是 wasm 还没下载完。

### 全站一套顶栏、一种纸、一道真浏览器的门（2026-11-30）

上一版拆页拆出了新问题：每页各画一套顶栏，页面之间观感不连续；功能页内容卡
贴顶，1440×900 下卡片下方留 500px 空白，投屏像没做完的草稿。这一版收口。

**导航只剩一份**（`components/site-nav.tsx`）：品牌 + 打谱 / 练琴 / 查与学三个
分组 + 设置。分组用原生 `details` 默认收起，点开才展开，点外部或换路由自动收起。
桌面与手机共用同一份 DOM，靠 CSS 控密度（两套 DOM 会让读屏和测试都查到两个同名
链接）。实测 1440×900 首屏可交互元素从铺满 12 个链接的 49 个收到 16 个
（闸门预算 18，参照站 udywang.com 是 17）；390px 手机下整条顶栏一行放得下。

**`/zidian`、`/jianzipu`、`/yuelun` 最后接入**：这三页此前只有「回到减字谱
编辑器」几个小链接，从工作台点进去导航整条消失，只能靠浏览器后退键回去。
线上逐页访问才发现——HTTP 200、标题正确、无横向溢出，机械检查全过，但顶栏
压根不存在。现在 12 个路由的顶栏、当前页高亮、页脚全部一致。

**全站只有一种纸**：功能页内容卡从深色 `#1b1a18` 改成主页那张宣纸
（`bg-[var(--paper)]`），跳页不再重新适应一次明暗。

**版面三件事有了门禁**，都跑真浏览器、都接进 CI（`build.yml` web job）：

| 闸门 | 量什么 | 脚本 |
| --- | --- | --- |
| 版面预算 | 首屏可交互元素数 / 块数 / 字数 / 页高 / 导航高 / 行宽三档 | `verify-layout-budget.mjs` |
| 版面几何 | 横向溢出 / 被父容器裁 / 交互目标重叠 / 文字溢出，10 页 × 2 视口 | `verify-layout-geometry.mjs` |
| 可读性 | 对比度 / 字号 / 控件尺寸 / 横向滚动，10 页 × 2 尺寸 | `audit-readability.mjs` |

接进来的理由很直接：这三样 jsdom 一样都量不到。当时 1432 条前端用例全绿、
类型检查通过，而 `/zidian` 的「写法变体对照」整块对比度是 **1.00:1**（文字与
背景同色，完全看不见），首页四个减字说明的 `·` `→` 是 1.30:1。
本地可选执行的检查不是门禁。

顺带修掉的静默问题：

+ **半音表抄了第二份**：核心 `playback.rs` 另写了一份 `[0,2,4,5,7,9,11]`，
  与 `jianpu::DEGREE_SEMITONES` 各自漂。漂了不报错，只表现为「谱面看着对、
  听着差半音」。现在只引用一张表，`verify-domain-contracts.mjs` 双向守。
+ **`ubuntu-latest` 滚到 26.04**，Playwright 1.60 的 `install --with-deps` 直接
  拒绝安装 chromium。三道视觉闸门都要真浏览器，跟着 `latest` 走等于把可用性
  交给上游镜像更新，固定 `ubuntu-24.04`。
+ 视觉闸门量的是**静态产物**，而产物按 `basePath=/taiyin-guqin` 构建，必须放进
  同名子目录再 serve，否则 `/_next/...` 全 404、CSS 变量为空——闸门会在一个没
  样式的页面上给出假绿。

### 前端拆页：一件功能一个页面（2026-11-28）

用户反馈很直接：所有功能塞在一页，演示效果差、太乱。主页原来把 12 件事堆在
一屏——首屏介绍、单字引导、保存工具栏、谱面、录入 tab、减字键盘、演奏控制台、
社区设置、加载对话框、右栏五个折叠面板。实测整页 2157px，右栏 2775px。

**改法**：主页只留「打谱工作台」这一件事——谱面、键盘、录入 tab、播放/节拍器、
导出、保存/加载。它们是一张连通图（score state、player、metronome、慢练、导出靶子
互相咬合），强行拆开会断链，所以不拆。其余功能各自独立成页：

| 路由 | 功能 | 原来在哪 |
| --- | --- | --- |
| `/translate` | 简谱转减字 / 减字码入谱 | 主页录入 tab（保留快速入口 + 独立页链接） |
| `/recognize` | 减字图片识别（单字 / 整页） | 右栏折叠面板 |
| `/qin-board` | 七弦十三徽音位全览 | 右栏折叠面板 |
| `/tuner` | 调音 / 定弦 | 右栏折叠面板 |
| `/practice-audio` | 跟录音练（AB 循环 / 变速） | 右栏折叠面板 |
| `/recorder` | 录音回听 | 右栏折叠面板 |
| `/practice-log` | 练琴日志 / 打卡统计 | 右栏折叠面板 |
| `/settings` | 社区后端与账号 | 主页右栏 |

加上已有的 `/zidian`、`/jianzipu`、`/yuelun`，静态导出共 12 个路由。

新增 `components/feature-shell.tsx`：统一品牌顶栏 + 分组功能导航（当前页高亮）+
单张内容卡 + 页脚。新增 `lib/workbench-bridge.ts`：功能页确认后把谱字 / 句号
通过 sessionStorage 一次性带回工作台（5 分钟过期、取走即删），
避免为了传数据把状态树又合回一页。「只想记一个字」引导卡与已无引用的
`practice-panels.tsx` 一起移除。

验证：98 个测试文件全过；折叠面板测试改写为「单功能页 + 跨页带回」9 例，
桥接纯函数 4 例；`smoke-browser.mjs` 的手风琴断言改成「导航齐全、主页无折叠面板」，
真浏览器全站冒烟与 `verify-demo` 10 项均绿。演示动线不变。

### 线上导出卡死：字体分片按需内联（2026-11-26）

演示彩排换成线上（GitHub Pages）又撞到一个：**导出按钮点下去 60 秒不出图**。
真浏览器抓包看清了原因——文档里有 **613 个 `@font-face`**（`next/font` 把
Noto Serif SC 按 unicode-range 切了 506 片、Ma Shan Zheng 93 片、西文 13 片，
加谱面字体 1 片），`html-to-image` 默认会把**全部**分片的 `src` 拉一遍再 base64
塞进 foreignObject。本机 localhost 只是「慢 700ms」，Pages 上每个分片十几秒、
25 秒后仍挂 507 个请求，等于导出永远出不来。

新增 `apps/web/src/lib/export-font-embed.ts`：先收集截图节点里真正出现的字符，
再按 `@font-face` 的 `unicode-range` 过滤，只内联命中的分片；没有
`unicode-range` 的（谱面字体靠 GSUB 连字，字符集无法从 range 推出来）一律保留。
结果：**613 → 36 个字体请求，导出 805ms**，且导出 PNG 与改动前**逐字节相同**
（md5 `4cf503d4…`，dev 与 prod 一致）——说明少拉的分片本来就没被用到。

三个坑记在模块注释里，别再踩：相对 `src` 要以**样式表自己的 href** 为基准解析；
`format()` 按真实扩展名给（`.ttf` 标成 `woff2` 浏览器直接拒收）；`font-family`
原样保留大小写。取不到规则时返回 `null`，退回库默认行为——宁可慢，不能导不出。

11 条新单测（unicode-range 解析通配／边界、按字符集挑分片、`.ttf` 文案、
失败不抛错）。全部在真实 Chromium 里核对过：dev 3100、生产产物 3101 各跑一遍。

### 演示可用性：修好导出 PNG 的页脚，补一条演示自检（2026-11-26）

为现场演示做彩排时，用真实浏览器走了一遍「先听一首 → 打谱 → 导出」，抓到一个
**只有在真浏览器里才看得见**的缺陷：导出的 PNG 底部被切掉——「太音智能 · 减字谱排版」
只剩半行，**曲名与定弦整个不见**，而且页脚文字左对齐贴边。三个原因叠在一起：

1. `ExportFooter` 只写了 `print:flex`，屏幕上摘掉 `hidden` 后 display 退回 `block`，
   `items-center` 随之失效 → 页脚歪在左边；
2. `html-to-image` 拿到的容器高度是「页脚显示之前」的旧值，少算约 26px；
3. `hidden` 去掉后布局要下一帧才更新，紧接着截图会读到旧尺寸。

修法：导出时显式补 `flex`、等两帧、自己算宽高（`scrollHeight` 与「页脚底边」取大者）
并留 32px 余量。同时把页脚文字从 `stone-300/400` 提到 `stone-500/600`——
原来在米色底上几乎看不见，导出图等于没有曲名。

新增 `scripts/verify-demo.mjs`（`just verify-demo`）：只验演示动线，约 40 秒——
页面能开、**音频时钟真的在走**（不是只看按钮变没变）、简谱转减字出候选、
智能编排出结论、确认后 10 个谱字、导出 PNG 且页脚含曲名与定弦、全程无 JS 错误。
配套 `docs/demo-script.md` 是 8 分钟分镜脚本（含话术、故障兜底、别做的事）。

`just demo` 固定 3100 端口起服务，避开别的项目占着 3000 时测错对象的老坑。

彩排中另有一处**不是 bug 但会吓人**的现象，已写进演示脚本：点「智能编排」后，
一部分散音会被改写成按音（大指反九徽这类），而这类连字字形尚未补齐——
页面上会散成「大 反 九」几个部件，导出的图同样如此（导出忠实于页面，逐像素核对过）。
所以演示动线改成**先导出、再编排**；自检脚本的顺序也照此调整，
并支持 `DEMO_PROXY` 直连线上部署验证。

### 谱字节点树 `Puzi`：核心数据模型落地（2026-11-25）

迁移清单最后一项数据契约改动开工，**只做模型层，不接 UI**：
`crates/taiyin-core/src/puzi.rs` 按减字谱四类语法形式定义 `Puzi`——
简单（叶子是 `GuqinNote`）、撮式（同一拍两个发声点）、旁注（走手落点序列）、
独体（不发声的谱面记号）。`GuqinScore.notes` 随之从 `Vec<GuqinNote>` 升为 `Vec<Puzi>`。

**联袂刻意不做成变体**：它已经是 `lianmei.rs` 里「音符之间的关系」，
而记号是谱字本身；塞进同一枚举就会有两套互相竞争的成组模型。

**旧曲谱不破**是这一轮的重点：`#[serde(untagged)]` + `Simple` 排第一，
让裸 `GuqinNote` JSON 原样收成 `Simple`，序列化回去逐字段不变。
9 条 Rust 单测含「旧 score JSON 往返后作为 JSON 值逐值相等」——
只验「能 parse」不算兼容。复杂形式压回单音一律返回带原因的错误，
不悄悄只留第一个音（丢一半比报错难查）。

同步更新：`Tuning` / `GuqinScore` 补 `TS` derive，新增生成类型
`Puzi.ts` / `GuqinScore.ts` / `Tuning.ts`。因动了 `crates/**`，按红线重建三份 WASM
与探针产物；WASM 二进制 hash 未变（新类型暂未导出），源码指纹已更新。

同日补绑定层：新增 `puzi_to_note` / `score_puzi_summary` 两个 WASM 导出（28 → 30），
只有简单形式能压回单音，复杂形式给带原因的错误；曲谱谱字计数让「旧谱全 simple、
出现复杂形式」变成可观测事实。8 条真实产物黄金样例钉住桥接，变异（把旁注计成撮式）确认会红。

**边界**：目前能存、能数、能安全压回单音，但仍**不能录也不能画**——没有录入入口与渲染路径。
用户侧零变化是刻意的：数据契约与绑定层先稳住，再动 UI。识别改「部件 + 布局」仍独立排期。

验证：Rust core 272 单测、`cargo check --all`、clippy、WASM 五道闸门、
`just verify-probe` 七项、`just check-types-fresh` 全绿；前端 97 文件 / 1428 用例。

### 补薄点：断网判据从 30% 分支覆盖到 100%，门面公开面加守卫（2026-11-25）

覆盖率四条都过线，但有两处「数字过了、该守的没守」：

| 位置 | 之前 | 现在 |
| --- | --- | --- |
| `lib/net-error.ts`（断网判据） | 行 50% / 分支 30% | 行、语句、分支、函数全 100% |
| `lib/client/index.ts`（门面 re-export） | 恒 0%，无人过问 | 移出口径 + 公开面加测试 |

**断网判据错在两个方向都很难看**：判宽了，真实缺陷（读 `undefined` 引发的 `TypeError`）
被当成断网吞掉——2026-11-18 真踩过；判窄了，断网时不敢降级，用户辛苦打的一段谱直接弹错误框。
新测试按浏览器实际文案把四条「连不上」逐条钉住（Chrome/Edge `Failed to fetch`、
Firefox `NetworkError`、Safari `Load failed`、RN 壳 `Network request failed`——**是四个来源不是四种情况**），
并显式列出**不许**判成断网的输入：读 `undefined` 的 `TypeError`、空文案 `TypeError`、
普通 `Error`（只认 `TypeError` 不加宽）、非 Abort 的 `DOMException`、长得像 `AbortError` 的普通对象。
变异（把 `instanceof TypeError` 放宽成 `instanceof Error`）确认测试立刻红。

**门面 `lib/client/index.ts` 是纯 re-export，没有可执行语句**，v8 对它恒报 0%，
那是口径噪声不是质量信号。移出覆盖率口径，改由两条测试守它真正的价值：
`client-boundary.test.ts`（组件不许绕过门面直连绑定层）+ 新增 `client-facade.test.ts`
（承诺过的导出还在、`api` 仍是命名空间、模块真能加载）。断言方向是**子集**：
新增导出自由，删掉承诺过的才红。

覆盖率 91.90 / 84.68 / 92.91 / 94.54（四项均升或持平），96 文件 / 1420 用例全绿。

### 补两条「同源闸门」：isComplete 真值表 + UI 枚举（2026-11-25）

体检留下的两个洞，性质一样：**两份实现各自全绿，没人证明它们一致**。本轮都补成闸门，
且都不靠记性。

| 洞 | 之前的状况 | 落法 |
| --- | --- | --- |
| `isComplete` 双侧重复 | 前端 `jianzi.ts` 与 Rust `jianzi_text.rs` 各一份，两侧测试只验自己 | 真实 WASM 产物跑 80 条全真值表（`is-complete-parity.test.ts`） |
| `types.ts` 枚举可能分家 | ts-rs 产物有 CI 管，手抄的 UI 联合没人管 | 契约脚本 C 组 5 项 + 5 条变异 |

**`isComplete` 为什么没合并进 Rust**：它在渲染路径上每帧被问好几次（键盘 4 处 + 预览 1 处

+ 保存条 1 处），走 WASM 往返不划算；改「同步 getter + JS 兜底」只是把重复换个位置，
还多出 hydration 风险。缺的是**证明**不是合并。

+ 不用替身：替身会跟着一起错。
+ 不新增 WASM 导出：`encode` 第一句就是 `if !is_complete { return Err }`，「编不出码」
  就是「不完整」的可观测后果，验的是用户真正会撞上的链路。
+ 5 个音色 × 16 种字段有无 = 80 条，等价于全真值表（判断只取决于 5 个字段）。
+ **顺带修掉一处真差异**：Rust 用 `match` 兜 `_ => false`，前端原先写 `toneType !== null && …`。
  脏 JSON 带越界音色（「泛音」「花指」）进来时两边会反着答——界面说能入谱、后端编不出码。
  前端已改成显式 `switch`。变异（给 `case` 补一个 `"花"`）确认测试立刻红，并直接报出
  是哪一格不一致。

**UI 枚举**：Rust 枚举 → ts-rs 生成 → 手写 UI 联合共三份皮，前两步 CI 已管
（`gen_types` + `git diff --exit-code`），第三步没人管：`generated/` 变了、`types.ts`
手抄那份不动，`tsc` 只在用到新值的地方报错，用不到就一路全绿。新增 5 项检查
（三个联合 ↔ 生成文件，外加「枚举里有就必须能录」的键盘序列），5 条变异有三条打在
生成文件或键盘配置上——那才是事故的真实发生方式。

顺带订正：该脚本原记「20 项 / 20 条变异」，实测 18 项 / 16 条，现为 **23 项 / 21 条**。

### 前端依赖审计进 CI，生产依赖漏洞清零（2026-11-25）

体检时发现一个盲区：CI 只审计 Rust（`cargo audit`），**前端依赖从来没有门禁**。
实测 `pnpm audit --prod` 有 39 条 advisory（**5 critical**），核心是 `next` 卡在 16.2.6。

三层处理：

| 层 | 动作 | 结果 |
| --- | --- | --- |
| 运行时 | `next` 16.2.6 → 16.4.6（`eslint-config-next` 同步） | 5 个 critical 清零 |
| 构建链 | `pnpm-workspace.yaml` 的 `overrides` 顶 4 个包（browserslist / baseline-browser-mapping / source-map-js / @babel/core） | 生产依赖 **0 漏洞** |
| 门禁 | `build.yml` 加 `pnpm audit --prod --audit-level=high` | 生产依赖出 high 即红 |

**只卡 `--prod`**：vitest / jsdom / undici 等 61 条 advisory 不进运行产物，不该拦住
发布。**不加 `|| true`**：审计闸门的价值全在「不过就放不过去」。

验证：next 升级后 8 个静态页面正常生成、1397 用例全绿；变异确认
`pnpm audit --audit-level=high`（不限 prod）会 exit 1 并报 28 个 high，闸门不是空哨兵。

⚠️ 踩坑：pnpm 12 起 `package.json` 里的 `pnpm.overrides` **不再生效**（只警告、不报错）。
第一次写在那里，`pnpm install` 显示「Already up to date」，但漏洞一个没修。
overrides 必须写进 `pnpm-workspace.yaml`。

### 成品闸门脚本改了不触发的问题（2026-11-24）

`backend-image.yml` 的 smoke job 是**唯一**验「匿名拉成品镜像」路径的地方，
但它的 `paths:` 里没有那两份脚本——`runbook-smoke.yml` 虽覆盖脚本改动，跑的却是
本地 build 分支，验不到 `SMOKE_IMG`。历史实证：`6287884` 给 `smoke-backend.sh`
加了收藏链路（只改脚本+文档），本 workflow 根本没触发。

把 `scripts/smoke-backend.sh` 与 `scripts/smoke-domain-http.mjs` 补进 paths。
低频改动 + buildx gha 缓存，成本可接受；这和当初拒绝把 `crates/taiyin-server/**`
塞进 `deploy-smoke` 的理由不同——那会让每次后端改动第三次重建镜像。

用历史提交的文件列表跑本地匹配器：`6287884` 现在会命中 `smoke-backend.sh`；
假 docker 确认成品路径只 `pull`、不 `build`。

### 首访闸门把「没验到」与「验到坏的」分开（2026-11-24）

上一轮修锚点时留的未完成改进，这一轮收口。原实现拿介绍区 `section[aria-label=…]`
当前置、还把「页面结构漂移」和「按钮点了不出声」混成一个 FAIL，前置一红就把
出声断言整段跳过——**报红≠验到，那次其实是没验到**。

判定抽成纯函数 `firstVisitVerdict()`：按钮不在 → FAIL「没验到出声链路（不是出声
坏了）」；按钮在没出声 → FAIL「验到坏的」；真出声 → PASS。**去掉介绍区前置**
（容器与出声无关，由 `page.test.tsx` 守），只认按钮这一个真前置，所有结论一条出口。

`--self-test` 30/30（+5 条、3 条变异）；线上两端真出声、13 项、FAIL 0；真实浏览器
变异：闸门指向无该按钮的字典子页 → 正确报「没验到」，Vercel 首页同时照常 PASS。

### 发布闸门的首访检查修了一处假红，真链路首次被测到（2026-11-23）

`verify-publish.mjs --browser` 原本对着线上报 2 个 FAIL：「首访链路 — 介绍区或
『先听一首』按钮缺失」。但浏览器烟测同一页面全绿——两边冲突，查下来是闸门过期：

+ **锚点在 11-18 跟着首屏重写改了**。旧版铺「太音是什么」+ 407 字三类入口，
  那天按「一句话原则」重构成 `section[aria-label="开始使用"]` + 两个按钮
  （`page.tsx` 首屏注释 / `page.test.tsx` 都记着）。闸门还认旧锚点，线上恒判 FAIL。
+ **更糟的是前置一失败，后面整段被跳过**：「点『先听一首』是否真起播」这条
  自 11-09 写下以来**从来没在线上执行过**。闸门报了红，反而把真正该验的东西藏了
  起来——又一次「测试绿/红都不等于验到了」。

锚点改成 `aria-label="开始使用"`（与 `page.test.tsx` 同一口径，用语义锚点而非
class/文案）。现在 Pages 与 Vercel 两端都真跑到出声：`AudioContext 1 次 / running /
播放键变停止`。

**变异验证**（证明不是空哨兵）：只摘掉 `handleListenExample` 里的自动播放、保留
介绍区和按钮，闸门立刻报 `AudioContext={"created":0,"running":0} 播放态=false`；
同一时刻未变异的 Vercel 线上产物照常 PASS，两边互为对照。恢复后本地与线上双双 PASS。
`--self-test` 25/25、`--copy-only` / `--offline` 均无回归。

### Deploy Smoke 加周检：闸门不能只验「上次改编排时的代码」（2026-11-23）

排查时顺手核了各闸门的最后一次运行时间：`deploy-smoke.yml` 上一次是 **11-04**，19 天前。
它只在 `deploy/**` 变动时触发，而它验的是「编排文件 + **当时的代码**」——所以这 19 天里
服务端改了好几轮，这道闸门一直在验 19 天前那份代码。编排最容易出的事故恰好是这类时间差：
后端新增一个必需环境变量、改了端口或探针路径，`deploy/**` 一个字没动，闸门就不会醒。

加每周一 04:17 UTC 自查，把漂移压到一周以内。不把 `crates/taiyin-server/**` 塞进 paths，
是因为那会让每次后端改动**第三次**重建镜像（backend-image 与 runbook-smoke 已各建一次），
换来的信息量与周检相同。

当天手动触发过一次，全绿——说明这 19 天里没有真漂移，属预防。

### 成品镜像终于有人拉下来跑了（2026-11-23）

排查 CI 闸门时发现一个真空带：**服务器真正要 `docker pull` 的那个镜像，全仓库没有
任何一处跑过**。

+ `backend-image.yml` 的 build 只做 build + push，推完就结束；
+ `runbook-smoke.yml` 调 `smoke-backend.sh`，而那个脚本是**本地 `docker build`**；
+ `deploy-smoke.yml` 为了避开「latest 还是上一个提交」的竞态，也**故意本地 build**。

三条路都在验「代码能不能打包」，没有一条验「打出来的包能不能用」。于是缺静态库、
CMD 写错、迁移没打进镜像、架构标错——这些都能让 push 成功而一拉下来就死，
CI 全绿，服务器 `docker pull` 之后才发现。

补法：`smoke-backend.sh` 支持 `SMOKE_IMG`，给了就**总是重新拉**这份镜像来跑同一条
全链路（不复用本机同名标签——那会让一次坏推送被本机的旧好镜像盖过去）；
`backend-image.yml` 推送后新增 `smoke` job，用**本次提交的 `sha-` 标签**拉回来跑
（不用 `latest`：并发推送时它可能已经指向别人的提交，验了等于没验），并对注册表
最终一致性做三次重试。

**刻意不登 ghcr。** 服务器是匿名拉的（手册 3A：“镜像已公开、匿名可拉”），而
`GITHUB_TOKEN` 自带包读权限——job 一旦登录，**包被误设成私有也照样拉得下来**。
手册里记着这个坑踩过一次：CI 一直绿，服务器 denied。闸门的凭据必须和真用户一致，
否则它验的不是同一条路。现在 pull 失败时还会顺手打出「去 Package settings 改回 Public」的提示。

验证：

+ 本地用假 `docker` 验了三块分支逻辑：给了 `SMOKE_IMG` 只 pull 不 build；没给且本机
  有镜像就都不做；没给且没镜像才 build。
+ 真跑一次：build 推送的 digest 与 smoke 拉下来的 digest **完全一致**
  （`sha256:ce0fa2c9…`），证明验的就是刚推的那份，不是本地重建。
+ **变异验证**：把 `Dockerfile` 的 `CMD` 改成不存在的路径（模拟「镜像推得上去、
  一拉下来就起不来」）→ 新 job 立刻红，日志是 `❌ 后端容器起不来` 外加 runc 的
  `exec: ... no such file or directory`；回退后恢复全绿。

### 线上真浏览器验收：烟测首次在 Pages 上跑通（2026-11-23）

`scripts/smoke-browser.mjs` 是一道「真浏览器 + 真视口 + 真断言」的发布前闸门，
但一直只在 localhost 跑。这轮对着 Pages 跑，**第一刀就超时**：它找的
「发布到社区」按钮在线上不存在。两处发现问题：

1. **按钮名写死，等于从没验过线上**。`api.ts::isBrowserOnlyMode()` 的判定是
   `host !== "localhost" && host !== "127.0.0.1"`——localhost 恒被判成「有后端」，
   线上一律纯前端。两种模式按钮名不同（「发布到社区」/「保存」），写死前者
   意味着线上用户真正走的存储路径（纯前端存本机）一直没被验证过。现在按状态
   徽章判模式，两种都验；server 模式另加一条「连不上时如实说存到本机，
   不假装发布成功」。
2. **「已保存」是瞬态**：`setSaveStatus("saved")` 后 2 秒自动回落，原来
   `waitForTimeout(2500)` 再读必然是回落后的原名，断言永远差一步。改成边等
   边采样。

同时补上序列编排一节（这是这轮搬进 Rust 的那段文案在线上唯一能验的地方）：

+ 产物层：页面内 fetch `/wasm/taiyin_core.d.ts`，断言声明里有
  `describe_arrangement` / `describe_phrases`——`wasm/` 与 `public/wasm/` 是两份
  拷贝，只更新一份就会出现「声明说导出、运行时没有」。
+ 业务层：简谱转减字 → 序列 → 10 个音 → 翻译 → 智能编排 → 读
  `[data-arrange-summary]`。变异验证：把 `callDescribe` 改成恒返回空串
  （模拟旧产物缺导出），该断言立刻红。

结果：本地 localhost（server 模式）与线上 Pages（browser 模式）**双双全绿**，
线上 40+ 项覆盖桌面布局、打谱、减字码、拼音、序列编排、撤销重做、三个子页、
移动端。`SMOKE_PROXY` 支持对着线上跑（GitHub Pages 直连拿不到响应）。

### 阶段 3：桥接层不再有领域口径（2026-11-23）

迁移清单最后一项，两个提交。都在「让漂移不可能发生」这条线上。

**一、WASM 导出签名不再手抄。** `taiyin-wasm.ts` 里原本手写 `interface WasmModule`
抄了 26 个 `#[wasm_bindgen]` 导出，注释还写着「重新构建 WASM 后需手动同步」——
Rust 改个名，TS 照旧编译通过、单测照旧全绿，要等用户点到那一步才炸。
和「15 个端点只在路由层测过」是同构问题。现在直接派生 wasm-pack 每次构建都
重写的声明：`Omit<typeof import("@/wasm/taiyin_core"), "default" | "initSync">`。
纯类型推导，运行时不产生任何引用，不改打包结果、不碰产物。
变异验证：`.d.ts` 里把 `explain_jianzi` 改名 → `tsc` 在 `jianzi-explain.ts:218`
报 TS2551。

**二、`describePhrases` / `describeArrangement` 归位 Rust。** 新增
`crates/taiyin-core/src/describe.rs`（14 条 `#[test]`），wasm 导出 26 → 28，
TS 侧只剩一条桥接。理由和 `explain.rs` 的释义放核心一样：网页、小程序、App
得说**同一句话**——两处各写一套，用户只会怀疑自己记错了。而这段文字本来就
是「不许撒谎」的约束（没减少的项不能提、指标变多了也要说、本来就最顺时直说），
两处实现等于给漂移留门。

+ **载荷只发文案用到的四个字段**（`stats` / `greedy_stats` /
  `identical_to_greedy` / `phrases`）。候选列表与落点索引在长曲里是几百个对象，
  文案一个都不看；`DescribeInput` 在类型上就把「文案依赖什么」写死。
+ **降级只有一条出口**：引擎未就绪（`getWasmSync` 抛）、浏览器缓存着旧产物
  （glue 没这个导出 → TypeError）、核心返回 `{"error":…}`，全部 `catch` → 空串。
  界面少一句话，比编一句不成立的话强；渲染也不会因此白屏。
+ **HTTP 端点没跟着加**：15 个薄客户端端点里本来就没有编排
  （`/api/v1/jianpu/arrange` 不存在），App 现在也不做编排，凭空加一个等于
  造一个没人调用的公开面。

踩坑：

+ 最初在 `callDescribe` 里同时写了 `if (!isWasmReady()) return "";` 和 try/catch。
  变异验证直接暴露前者是死代码：删掉守卫，两条降级用例照样绿（catch 早兜住了）。
  收敛成单一路径后再删 try/catch，两条用例同时红。
+ 那两个 describe 块原本在 `taiyin-wasm.test.ts` 里，而那个文件 mock 了
  wasm glue——搬进 Rust 后它们只会测到替身。整体迁到新文件
  `src/lib/__tests__/describe-arrangement.test.ts`，改用真实产物（12 例），
  黄金字符串一个字没改：**换实现不换输出**，这就是迁移清单第 5 节约定的逐字节对照。
+ `sequence-mode.test.tsx` 早就用真实产物跑（`initWasmSync`），所以它那四句
  「已编排：少 2 次换弦」的 UI 断言自动升级成端到端跨语言断言——改 Rust 一个字，
  Rust 单测、TS 黄金样例、组件 UI 三处同时红（已实测）。

验证：核心 **261** 用例（+14）、前端全量 **1397 用例 / 93 文件全绿**，覆盖率四项
达标（行 94.50 / 语句 91.85 / 分支 84.51 / 函数 92.91），`just verify-contracts`
三组 + `verify-wasm` / `verify-probe` 全绿。

### S2 批 2：再迁 3 个事件处理器，并记录「保留 async」的边界（2026-11-22 晚）

批 1 之后继续梳理剩下 6 个调用方，按「async 是否只是因为 API 形状」分级：

+ **迁了 3 个**（async 只为等初始化，纯事件处理器）：`use-score-export` 的
  `encodeJianziBatch`、sequence-mode 的序列翻译与编排、single-note-mode 的单音翻译。
  事件里的 try/catch/finally 与「失败降级」语义原样保留。
+ **保留 3 个 async**（有真实理由，迁了是负收益）：`jianzi-dictionary` /
  `jianzi-frequency-panel` 在 useEffect 里加载，靠 `cancelled` 做竞态取消、把
  setState 放进微任务回调以避 `react-hooks/set-state-in-effect`（代码注释明确写明）；
  `score-phrases` 把「WASM 未就绪时内部等待」写进契约，hook 靠它 + 静默降级「不显示
  分句」，且测试面最广。这三处把 async 换成同步会丢掉上面每一条语义，不迁。

踩坑与取舍：

+ 曾给两个 translator mode 自加 `useWasmInit()` ready 门控，结果让独立渲染时的
  两条用例（翻译成功 / 失败降级）点不动按钮——父组件 `jianpu-translator.tsx`
  本就传 `disabled={!wasmReady}`，重复门控是过度设计，已回退并在代码留注释。
+ 测试 mock 一律打在绑定层 `@/lib/taiyin-wasm`（非门面）。迁 sync 后必须把
  fixture 从 async 版换到 sync 版并给 async 版放「误调即抛」哨兵；否则行为一致、
  功能用例分辨不出走哪条路。`page-interactions` / 两个 translator 测试都这么改了。
+ **已知守卫缺口**：`use-score-export` 没有专属 hook 测试；`page-panels` /
  `page-wiring` 虽补了 sync mock，但没有「导出文本」用例，哨兵是空哨兵，
  对 export 改回 async 的变异不红。功能正确性由 `page-interactions` 的真实 wasm
  导出用例间接覆盖。补专属 hook 测试需 mock 多个依赖，性价比不足，记录在案。

变异验证：两个 translator mode 改回 async → 大量用例红（哨兵拦住）；门面删同步
导出（批 1 的闸门）仍有效。未动 `taiyin-core`，三份 WASM 无需重建。

### S2 批 1：同步 getter 第一次跑在真实业务路径上（2026-11-22）

S2 的桥接（`taiyin-wasm.ts` 的 9 个 `...Sync`）与启动预加载（`WasmBootstrap`）早在
11-16 就完成了，但一直是「桥接建好了没人用」：`client` 门面只导出 encode/decode
两个同步版，其余 7 个 UI 够不着（分层守卫禁止直连绑定层），且**零个真实业务调用
方**走同步路径——和 rapid-parse「测试通过但实际不可用」是同一类问题。

+ 门面补齐全部 9 个同步 getter，并加静态断言「9 个都在且是函数」——少导一个就红。
+ `jianzi-code-import` 迁到 `decodeJianziBatchSync`：按钮 `disabled={!ready}` 保证同步
  getter 不会在未初始化时被调用；解码是纯计算，去掉 async 状态机，Rust 抛错仍由
  try/catch 接住。这是第一个真正走同步路径的业务用例。
+ 测试改进：组件 mock 给 async 版 `decodeJianziBatch` 加哨兵（误调即抛错），否则
  async/sync 行为一致、功能用例分辨不出走哪条路；桥接层补 decode 的 sync/async
  逐字节对照（原只覆盖 translate / split / arrange）。
+ 两处变异验证有效：门面删一个同步导出、组件改回 async 调用，对应测试都变红。
+ 不动 `taiyin-core`，`verify-wasm-fresh` 确认产物与源码同步，三份 WASM 无需重建。

验证：前端全量 **1395 用例 / 92 文件全绿**，覆盖率四项达标（行 94.51 / 语句 91.87 /
分支 84.64 / 函数 92.84），tsc + eslint 0，`just verify-contracts` 三组 + `verify-wasm`
全绿。

### 错误报文可读化：429 / 413 统一 JSON（2026-11-21）

上节量到的 ③ 也已修掉。tower-governor 与 axum 各自构造的错误体是 `text/plain`、无
content-type、文案「Too Many Requests! Wait for 0s」，App 按 `res.ok` 分支后读不到
`error` 字段；`retry-after: 0` 更会让客户端立即重试，把限流放大成重试风暴。

+ 新增 `normalize_error_response()`：只处理 429 / 413，改成 `application/json` +
  中文原因（`retryAfterSeconds` / `maxBodyBytes`），把 `retry-after` 抬到至少 1 秒，
  保留 `x-ratelimit-*` 头；状态码、成功路径与其它错误一律不动。
+ 挂两层：`app()` 外层覆盖三组局部限流与 DefaultBodyLimit，`main.rs` 全局限流之外
  再挂一层覆盖全局 429——oneshot 与真服务两边都验得到。
+ 真服务实测：低 burst 实例第 3 次请求拿到 `429 {"error":"请求太频繁，请稍后再试",
  "retryAfterSeconds":1}`，`retry-after: 1`（原来 0）；6 MiB 请求用 curl 读到
  `413 {"error":"请求体过大，请压缩或分批提交","maxBodyBytes":5242880}`。
  Node/undici 仍可能只看到 `ECONNRESET`——那是超限时服务端提前断连，应用层改不了，
  客户端仍需「请求过大」兜底文案。
+ 验证：单测 108 全绿（新增 3 项）；`just smoke-domain` 57 → **59 项全绿**。

### 真服务量测的后续修复：计算移出 worker + 输入预算（2026-11-21）

上一节量到的 ①② 当天已修；③（429 / 413 错误报文）见上方段落，也已修掉。

+ `routes.rs` 新增 `compute()` / `compute_with_body()`：15 个纯计算端点统一走
  `tokio::task::spawn_blocking`，同步 CPU 不再占 tokio worker。单 worker + 40 个并发
  8180 字符简谱请求全部 200，`/health` p95 **5.1 ms**（改动前单发 3.2 MiB 就卡 8248 ms）。
+ 新增输入预算：请求体 256 KiB / 批量 2048 条 / `input` 8192 字符，超限 400 且报文写明
  上限与「请分批提交」。预算只存在于 HTTP 出口，不进 core / WASM——它是服务端资源边界，
  不是领域规则；3.2 MiB → 96.9 MB 的放大路径因此被挡在 core 之外，真实曲谱无感。
+ 验证：单测 105 全绿（新增 3 项），两个变异（放大阈值、把计算改回同步）都能让新测试
  变红；`just smoke-domain` 从 52 项增到 **57 项全绿**。
+ 变异验证踩坑：同秒内改回代码，cargo 会复用旧目标文件，造成「恢复后仍红」的假象——
  重编译前先 `touch` 源文件。

### 真服务验证：15 个薄客户端端点第一次在真启动的服务上跑（2026-11-21）

此前这 15 个端点只在**路由层**（oneshot）验过。oneshot 直接调 `Router`，不经过 `main()`
里那几层真实装配——全局限流 `GovernorLayer`、`DefaultBodyLimit`、CORS、`ConnectInfo`、
优雅停机。网页走 WASM 根本不碰它们，于是「测试全绿」与「部署起来能用」之间没有任何人验过。

**做法**：`scripts/smoke-domain-http.mjs`（零依赖，用 node 的 `fetch` 打真 HTTP），
`just smoke-domain` 起跑，共 52 项：15 端点 200 + `application/json` + **与 `apps/web/wasm`
的输出逐字节一致**（「App 拿到和网页同一份逻辑」这句话从此是验过的，不是口号）；
405 且 `Allow` 写明正确方法；坏 JSON / 空体 400 且错误体仍是 JSON；6 MiB → 413；
限流头存在、前 9 连发无 429（证明这组端点**没有**挂到 translate 限流上）。

**抓到一个真 bug**：`rapid-parse` 对坏请求体返回 **200**（核心返回 `String` 而非 `Result`，
handler 无脑 `json_text`），其余 13 个 POST 端点都是 400。客户端 `if (res.ok)` 会把
「我传错了」当成解析成功，再在缺字段处炸掉。已改成 400，并把「坏请求体必须 400」的
用例从 10 个端点扩到全部 15 个——不按实现签名分派，否则下一个照抄的人还会漏。

**三处「oneshot 永远看不到」的量测**（①②③ 均已于同日修掉，见上方两段）：

1. **同步 CPU 跑在 tokio worker 上**：单 worker（≈ 单核 VPS）时，一个 3.2 MiB 简谱请求
   让 `/health` 卡 **8,248 ms**（384 次采样，p50=1 ms，max=8248 ms）；10 核本机上
   p95 仍是 1 ms——所以本机永远测不出来，真上了 1 核机器就是「健康检查超时 → 重启风暴」。
2. **没有输出上限**：3.2 MiB 入 → **96.9 MB** 出、单核 8.4 s；`decode-batch` 78 KiB 入 →
   3.6 MB 出（47 倍）。配合 burst 60，一台机器就能把 CPU 与带宽打满。
3. **错误报文对客户端不友好**：429 的 body 是 `text/plain` 且**无 content-type**、
   `retry-after: 0` / `Wait for 0s`；超限的 413 常在客户端表现为连接被重置
   （Node/undici 直接 `ECONNRESET`），App / 小程序拿不到可读错误。

顺带钉住的真服务行为：尾斜杠 **404**（严格匹配，客户端不要多写 `/`）；限流层跑在体积
检查**之前**（预算耗尽时 6 MiB 请求得到 429 而不是 413，脚本据此把体积用例降级为 info）。

**接入**：`just smoke-domain`（需先起服务，`SMOKE_BASE` 可指地址）；`scripts/smoke-backend.sh`
末尾在真容器上跑同一份脚本（`command -v node` 才跑），`runbook-smoke.yml` 的 path filter
补了它和 `apps/web/wasm/**`。脚本对 429 做退避重试，所以「服务刚被刷过」不会变成一片假红：
紧接着重跑（预算只剩 7）仍是 49/49，两项预算相关用例转 info，重试 69 次。

**验证**：`cargo test -p taiyin-server --lib` **102 通过**；真服务 52/52；`cargo fmt --check` 干净。

### 领域逻辑归位 Rust：批 1~4 落地 + 客户端门面 + 薄客户端端点（2026-11-17 ~ 11-19）

`docs/rust-migration-phase0.md` 的批次表从「待拍板」走到执行完毕。前端不再各写一份领域规则，
Rust 成为唯一实现；UI 只做搬运与展示。

+ **六个新核心模块**（`crates/taiyin-core/src/`，合计 4,610 行、138 个 Rust 单测）：
  `lianmei.rs`（联袂成组，21 测）、`jianpu_parse.rs`（简谱解析 + 时值表，15 测）、
  `jianzi_rapid.rs`（连打文法，19 测）、`jianzi_text.rs`（减字文本互转，**37 测**，这是字体连字顺序那套实测规则的唯一落点）、
  `pitch.rs`（减字 → 音高，15 测）、`explain.rs`（减字释义，31 测）。
+ **前端变成薄壳**：`jianzi.ts` 454→255 行、`jianzi-rapid.ts` 450→217、`jianzi-explain.ts` 566→250、
  `jianpu-parser.ts` 189→141；`lianmei.ts` 行数没减（它保留了 UI 侧的成组视图），但判定逻辑已在 Rust。
+ **`src/lib/client/` 门面**（153 行）：UI 与绑定层之间唯一接触面。此前 7 个组件直连 WASM、7 个直连 `api`，
  换实现会波及整片 UI；现在组件只认门面导出的函数签名。`api` 以命名空间导出，避免后端加一个函数就要人肉同步清单。
+ **`page.tsx` 关注点拆分**：`usePhrasePractice` / `useScoreExport` / `useScoreDraft` 三个 hook 落地，
  `useState` 25 → 19、页面 2071 → 1963 行。**`useCommunity` 刻意不做**——实测它不是一个独立关注点，
  而是与加载对话框 UI 状态深度纠缠（tab 对象内嵌回调、`loadTabsRef` 镜像防闭包过期），强行拆会引入更大复杂度。
+ **15 个薄客户端端点**（`/api/v1/{jianzi,jianpu,pitch,explain,lianmei}/…`）：给 App / 小程序用，
  纯计算、无状态、不挂 LLM 限流（那条锁是为 LLM 成本设的）。网页走 WASM 调**同一份**核心代码。

**修掉的两个真实缺口**（本轮验证时发现）：

1. **WASM 产物落后于源码** — `verify-wasm-fresh.mjs` 判红（`5f6cc67` vs `788aba2`）。不重建的话，本地跑
   「真实 WASM」的测试测的是旧逻辑，会绿得很可疑。已 `just build-wasm` 重建三份产物与清单。
2. **两个测试漏了迁移约定** — `jianzi-block.test.tsx` / `score-export.test.ts` 调已迁 Rust 的 `jianziToText`，
   却没装真实 WASM，薄壳走降级路径输出字形「散乚一」而非可读名「散挑一」，11 条断言红在意外的地方。
   `load-wasm.ts` 这份助手早已写好、也写明了这个坑，只是这两个文件没用上。

> 迁移后的**新坑**：领域逻辑一旦搬进 Rust，薄壳在引擎未就绪时一律返回空值/降级拼接。
> 任何依赖它的测试都必须在 `beforeAll(loadRealWasm)` 装载真实产物——否则测的不是逻辑，是降级分支。

**补上的覆盖缺口**：`domain_app()` 测试路由原先只注册 4 个端点，其余 11 个从未经过 HTTP 层
（网页走 WASM，碰不到它们）。补全路由 + 8 条用例：坏请求体 400 带原因、简谱 items+units、
音高越界返回 `null` 不猜、文本互转往返、释义 `summary`、联袂 组/解组/归一化/关系/选项。
做**变异验证**两处：解析结果换成空数组、把 400 改成 200，均如实判红且红在目标断言（非编译崩）。

**验证**：Rust `cargo test --workspace --lib` **247 + 97**（服务端 +9）；前端 **92 文件 / 1393 条**；
`tsc --noEmit` / `eslint --max-warnings 0` / `cargo fmt --check` / clippy `-D warnings` 全 0；
`verify-wasm` / `verify-domain-contracts`（18 项）/ `verify-tuning-contract`（11 项）/ `verify-wasm-fresh` 全绿；
`pnpm build` 8 页预渲染；`scripts/smoke-browser.mjs` 全通过（含 390px 移动端）。
真实 Chromium 打开 `/taiyin-guqin/`：零 console 报错、零横向溢出，点「先听一首」渲染 25 个减字、播放键变「停止」。

⚠️ **环境坑**：`pnpm build` 首次失败于 `fonts.gstatic.com` 连接（沙箱网络抖动，最慢一次单 URL 19 秒），
重试即过。报错形式是 204 个 `module-not-found` warning + 退出码 1，容易被误判成代码回归。

#### 推送后暴露的三个 CI 失败（本地全绿也挡不住的那一类）

本地把「全量测试 + tsc + eslint + 四组闸门 + 真浏览器冒烟」全跑绿了，推上去 CI 仍红三处。
这三处都不是代码错，而是**本地绿与 CI 绿不等价**的三个不同成因：

1. **`Verify WASM freshness` 恒假红** —— 我把校验放在 `Build WASM` **之后**。CI 会用它自己的
   wasm-opt 重建产物，Linux 的 binaryen v130 与 macOS 本地产物字节必然不同，重建后再比对
   旧清单，永远不符。本机复现不出来的原因也在这里：同一台机器、同一个 wasm-opt，重建是
   确定的，字节一个都不变。校验「提交产物与提交源码同源」必须在重建**之前**跑。
   **教训**：门禁本身放错位置，会变成永远红或永远绿的门禁。
2. **探针产物漂移** —— 上一批加六个模块时只跑 `just build-wasm`，没跑 `just rebuild-probe-wasm`。
   探针停在 229.8 KB / 9 个导出，web 已是 337.9 KB / 26 个导出。justfile 那行注释
   「只跑 build-wasm 会让探针停在旧二进制，2026-11-08 就这么漂移了四天」就是写给这一刻的。
   **教训**：警告写在注释里不算护栏，只有闸门算；闸门这次确实抓到了。
3. **`cargo audit` 红在「本地绿、CI 红」** —— 豁免写在两处（`.cargo/audit.toml` 与
   `build.yml` 的 `ignore:`），各自独立生效，**没有任何东西检查它们是否同步**。
   本轮 lettre 0.11.23 的 6 个漏洞（STARTTLS 响应注入、EHLO panic 等，修复版 0.11.24 已发布）
   是真的命中本项目用法，升级后漏洞归零；剩下的 chrono unmaintained 是 informational
   warning 且 `patched: []`，按既有规矩豁免。为此新增 `scripts/verify-audit-exemptions.mjs`：
   两边集合必须完全相等，两个方向各做一次变异验证（分别报「本地会绿、CI 仍红」与
   「CI 会绿、本地仍红」）。

> 一条更普适的结论：**「本地全绿」与「CI 绿」是两个互不蕴含的命题**，跟
> 「单测全绿」与「产品能用」是同一类。前者差的是执行环境（wasm-opt 版本、产物形态、
> 依赖库快照），后者差的是像素与交互。

### S2 桥接层改造：启动预加载 + 9 个同步 getter（2026-11-16）

**先销项 S1**：逐文件核查后确认 S1（只迁「本来就在 await 后面」的逻辑）已无落点——9 个 WASM 导出（翻译 / 编排 / 分句 / 字典 / 统计 / 变体 / 批量编解码）本就在 Rust；剩下的三个导出模块里，`score-export` 依赖 `jianziToText`（42 处引用的渲染核心）、`midi-export` 依赖 `columnMidi` + `tuning`、`audio-export` 强绑 `AudioBuffer`，都不是小步；批 1 的六个低扇出模块又全是同步调用路径，S1 下迁过去会把 async 传染进渲染热路径。结论：**S1 事实上已完成，运行时迁移只剩 S2**。

本轮实现 S2 的**桥接与预加载部分**（未切换任何业务调用方，下一批才逐个搬）：

+ `taiyin-wasm.ts`：新增 `initWasmSync()`（fetch → `WebAssembly.compile` → `initSync({ module })`，无 `initSync` 时回退原 `default(url)`）、`isWasmReady()`、`getWasmSync()`（未就绪直接抛错，**不隐式初始化**，避免把 await 偷带进渲染），以及 9 个 `...Sync` 同步 getter。与原有 async API 共用同一个 instance / loadPromise，谁先成功谁占用。
+ **后处理只写一份**：`splitPhrases` / `arrangeJianpuSequence` / 字典 / 编解码 / 字频 / 变体组的 JSON 解析、缺字段补零、`rhythmMode` 补齐抽成 `parse*` 纯函数，async 与 sync 两条路径共用，不再抄第二遍口径。
+ 新增 `components/wasm-bootstrap.tsx` 并在根 `layout.tsx` 挂载（与 `PwaRegister` 同款、不渲染内容），客户端挂载即预热 WASM；初始化失败静默回退 idle，原 async 路径仍可接手，不把界面卡在 error。

**验证**：桥接层用例 37 → **42**（新增 5 条：未就绪抛错、同步返回非 Promise 且与 async 逐字节一致、无 `initSync` 时回退、分句错误/补空共用、编排 stats 补零共用），原有 37 条**零改动全过**；受影响的 12 个页面/组件测试文件 **178/178**；`tsc --noEmit`、eslint、`pnpm build`（8 页预渲染）、`just verify-contracts`、`cargo fmt --check` 全绿。真实 Chromium 打开 dev server 四个页面：WASM glue 与 `taiyin_core_bg.wasm` 均 200、h1 正确、零横向溢出、零 console / page error。

⚠️ **工具坑**：Vitest 的模块 mock 是 Proxy，访问未声明的导出（这里是 `mod.initSync`）会**直接抛错**而不是返回 `undefined`。探测可选导出必须 `try/catch` 包一层，否则测试替身一跑就进失败回退。

**边界**：本轮未碰 `crates/**`、未重建 WASM 三份产物、未改覆盖率阈值；业务调用方仍走原有 async API，同步 getter 只由新增用例覆盖。下一批才把低扇出模块逐个迁进 Rust 并切到同步 getter。

### 老师试用包补齐「发得出、收得回」（2026-11-16）

`docs/teacher-trial-kit.md` 自 11-14 落地后一直只是**准备件**（主册口径：准备件 ≠ 销项），真实用户仍是 **0**。本轮不重做一份，而是把最可能卡住动作的两头补上，**纯文档 / 物料，零产品代码改动**。

+ **更新到当天真实状态**：头部时点改为 11-16，补 11-16 收口验收凭据（两站点 200、Vercel `cleanUrls` 后子页能进、发布预检 PASS 14 / WARN 1 / FAIL 0）；第 1 节依据表补「两个地址当天确实打得开」一行；T1 明确手机 / 电脑都行。所有被引 `docs/overview.md` 行号逐条复核仍准，**不改 overview.md**（唯一定位文，行号会漂移）、不改 `docs/team-healthcheck.md` 第 6 节回执表（留给真人认领）。
+ **降低回复门槛**：新增 1.1 微信极简版（3 行，只留地址 / 10 分钟 / 回一句什么）、3.1 一句话回执（`「我本来会 ____，试了 ____，卡在 ____」`，对方微信回一句即有效，不必填表）、3.2 项目侧一行一条跟踪表 + 三天没回只跟一次的话术。原来要对方填 14 行表格，是准备件躺两天没变成动作的主要摩擦。
+ **一页式邀请卡** `docs/preview/teacher-invite.html`：双击打开即可离线用，4 段文案点按钮一键复制（含 `file://` 下 `execCommand` 兜底），另有线上地址直达与红线速查。文案只写在页面 `<pre>` 一份、按钮读页面文字，避免与 Markdown 漂移；不进构建、不进部署、不进 CI 白名单。

真实 Chromium 验证（`/tmp/taiyin-invite-verify*.cjs`，一次性脚本未入库）：5 个点击目标全 ≥44×44、`file://` 下 4/4 复制按钮生效且**钩住的剪贴板文本与 `<pre>` 全文逐字一致**、4 段文案与 Markdown 原件逐字一致（去引用符号 / 粗体标记后）、桌面与 390px 手机均零横向溢出、零 console / page error。`node scripts/verify-publish.mjs --offline` 的「对外口径无超线表述」仍 ✅（新增两文件不在 `COPY_FILES` 白名单，命中词均为第 4 节原有「别说」反例）。

**仍是准备件**：3.2 跟踪表保持空白，等真人联系后填；拿到 ≥1 条对方原话才动 `docs/overview.md:85,174,193` 的数字。

### Vercel 子页路由修复：开 `cleanUrls`（2026-11-16）

收口验收用真实浏览器逐站复验时发现：Vercel 上 `/zidian`、`/jianzipu`、`/yuelun` 都返回首页内容（HTTP 200 但 h1 是「太音 · 古琴打谱」），只有 `/zidian.html` 是真页；而站内导航用的正是无扩展名链接，等于从首页点不进任何子页。根因是两份 `vercel.json` 的兜底 rewrite `/(.*) → /index.html` 吃掉了无扩展名路径，静态导出产物却是 `zidian.html` 这类文件；GitHub Pages 会自动映射 `.html`，故只有 Vercel 中招。两份配置各加 `"cleanUrls": true`（文件命中优先于 rewrite），其余不动。Vercel 线上 `/zidian.html` 已含本轮新增的 `<details>`，证明代码是新的、无需重建产物。

同轮收口验收：发布预检 **PASS 14 / WARN 1 / FAIL 0**（唯一 WARN 是未给 `--vault` 的常态项，两站点 HTTP 200、都是新门面、首访播放链路通），`cargo fmt --check` / `just verify-contracts`（11+7+20 项）/ CI `build` + Pages 全绿；GitHub Pages `/zidian` 已复验字典分页改动确实上线（20 张卡、「显示更多 · 还有 39 字」、说明默认收起、4005px、零报错）。

### 前端「一长串」收口：字典渐进显示 + 说明折叠 + 子页回到顶部（2026-11-16）

11-15 P0 段留的余量「字典页手机 8388px、首屏看不到一个条目」本轮销项。先用真实 Chromium 把 4 页 × 桌面/手机复量一遍：全站零横向溢出、零 console error、零失败请求，唯一扎眼的是字典全表 59 字一次铺完。本轮不改任何业务口径、不碰 `crates/**` 与 WASM 三份同源产物。

+ **字典渐进显示**（`components/jianzi-dictionary.tsx`）：默认只画 20 张，底部「显示更多 · 还有 N 字」每批追加 20；计数行写清「共 59 字 · 已显示 20」。筛选 / 搜索仍在 Rust 端对全表执行，前端只是少画几张，**不缩小检索范围**。换条件时在 `set` / `reset` 入口把展开量收回第一批——不用 effect 同步 setState（`react-hooks/set-state-in-effect` 会报错，lint 实测拦下）。
+ **说明卡折叠**（`app/zidian/page.tsx`）：「为什么要一份减字字典」改原生 `<details>`，默认收起、右侧「展开阅读 ▾ / 收起 ▴」随 `group-open` 切换；内容仍在 DOM，读屏、静态导出与既有 `getByText("ad9g4")` 断言都不受影响。
+ **三个子页补「回到顶部」**：复用 `components/page-chrome.tsx` 的 `BackToTop`，长页滚到底不用手动划回去（浏览器实测点击后 `scrollY` 归 0）。

**同口径浏览器实测**：字典页手机 8388 → **4005px**（-52%）、桌面 4402 → **2616px**（-41%）；手机首屏可见字典卡 0 → **4 张**（第一张在 586px 处）。折叠态 `display` 实测「展开阅读」block /「收起」none，展开后正文可见，点「显示更多」20 → 40 张。

**验证**：新增 `jianzi-dictionary-paging.test.tsx` 4 例（含「展开后换筛选收回第一批」「结果不足一批时不出现按钮」），并做变异验证——把 `PAGE_SIZE` 临时改成 999 后 3 条核心用例立刻挂、恢复后全绿，证明不是假抓到；相关 vitest 4 文件 **17/17**、`tsc --noEmit` / eslint / `cargo fmt --check` / `pnpm build`（8 页预渲染）/ `just verify-contracts`（11+7+20 项）全绿。`just verify-contracts` 紧接生产构建跑时有过一次瞬时 exit 1，三个脚本单跑与汇总连跑两次均 0，判为构建并发占用，非契约漂移。

### 前端可读性 P0 修复：让「看得清、点得动」达标（2026-11-15）

11-15 审查实测 4 页 × 桌面/手机：最低对比度 1.07:1（字与背景几乎同色）、384 处文字 <12px、中文最小 6px、空谱禁用按钮淡到 1.17:1；而 84 个测试文件 / 1,347 用例里**零条可读性断言**。本轮修 P0，不动业务逻辑、不新增 CI step。

+ **集中在 `globals.css` 加「P0 可读性兜底层」**：早期组件把「宣纸浅底专用」的深琥珀 / 深灰小字连 25~80% 透明度直接写在墨底上，且这些 token 散在 20+ 组件里，逐个替换既易错又会撑破减字方块。改用 CSS 自定义属性按 DOM 继承：`--ty-aux` / `--ty-aux-strong` 在 `:root` 是墨底浅米 / 浅金，浅色卡片（`bg-[var(--paper)]` / `bg-amber-50` 等）内自动翻成深棕；低透明度文字类统一 `color: var(--ty-aux)`。选择器全用属性 token 精确匹配，不误伤 hover 变体。**P2 抽设计 token 时应删本节**，注释里已写明。
+ **半透明宣纸卡片是独立坑**：`bg-[var(--paper)]/40|50|60|70` 叠在墨底变成中间调，深色字、浅色字都不达标（「写法变体对照」1.71:1）。统一改为不透明 `var(--paper)`，深色字才站得住；代价是这几张卡片的 hover 换底效果被盖掉，属可读性优先的取舍。
+ **选中态筛选按钮**（跨 6 组件的 `bg-amber-800/30 + text-amber-100`）改不透明深琥珀配亮字；字典页两个 `<select>` 收起态由亮字改深字、原生下拉项仍用亮字；子页朱砂大标题、品牌印章提亮。
+ **字号**：中文正文最小 12px、字典 59 张卡片网格 11px。**乐谱区 `#score-area` 与减字方块 `[data-jianzi-block]` 内的 6/8/9/8.4px 原样保留**——那是徽位、角标与按方块等比缩放的字形构件，放大就顶破 1.05em 方块宽度闸门。为让审查脚本精确排除，给 `SvgJianziBlock` 根容器加了 `data-jianzi-block` 锚点。
+ **点得动**：禁用态 `opacity` 0.3 → 0.55（仍明显变灰但读得出字）、统一 `cursor: not-allowed`；播放 / 标准音高 / 保存 / 撤销 / 重做 / 确认共 6 个禁用按钮补「为什么不可用」的 `title`；`layout.tsx` 的 `colorScheme` 由 `light` 改 `dark`（与深墨主题、`themeColor` 一致）。

**新增可复跑闸门 `scripts/audit-readability.mjs`**（用根已有的 playwright，零新增依赖、不接 CI）：4 页 × 桌面/手机量对比度、字号、横向溢出，并**单独量表单控件**——原生 select 的显示值不在文本节点里，普通 DOM 审查抓不到（字典页那两个下拉实测 1.02:1 就是这么漏出来的）。硬红线：非禁用文字或控件 <3:1、<10px 正文、横向溢出 → exit 1；禁用态按 WCAG 豁免只打印。用法 `cd apps/web && pnpm dev` 后 `node scripts/audit-readability.mjs`。刻意不接 CI：需要 dev server 与无头浏览器，与 `measure-codebase.mjs` 同为人工复核工具。

**前后同口径实测**（桌面数据）：

| 页面 | <4.5:1 | 最低对比度 | <12px |
| --- | --- | --- | --- |
| 首页 | 60 → 9（其中 8 个是禁用态） | 1.17 → 2.42 | 83 → 4 |
| 减字谱 | 20 → 0 | 1.53 → 4.66 | 27 → 0 |
| 乐论 | 7 → 0 | 1.53 → 6.07 | 6 → 0 |
| 字典 | 274 → 0 | 1.07 → 6.07 | 342 → 284（字典网格刻意用 11px） |

审查脚本 8/8 PASS。已知余量：首页「散」按钮 4.23:1（深色底亮字，差一点到 AA）、8 个禁用态按钮 2.42~3.88:1（WCAG 豁免），以及触控尺寸与页面长度（首页 3422→3656、字典 5979→6560，手机 7782→8388）——后者属 P1 的分区折叠 / 响应式重排，本轮未做。

**验证**：相关 vitest 12 文件 / 243 用例全过、`tsc --noEmit` 0、全量 `eslint --max-warnings 0` 0、`node scripts/measure-jianzi-block.mjs` 0（减字方块未被撑破）、`cargo fmt --check` 0、`verify-publish.mjs --copy-only` PASS 4 / WARN 1 / FAIL 0、浏览器点「先听一首」后 8 个音正常渲染且 0 报错。未碰 `crates/**` 与 WASM 三份同源产物。

### CI 闸门覆盖审计：确认没有第二个 D-7（2026-11-14）

D-7 的教训是「没接闸门的哨兵会漂移」。本轮把全库校验脚本与 CI / just / package 的引用对了一遍，结论：**核心闸门都在 `build.yml` 的 web job 里** —— `verify-wasm.mjs`（真产物契约）、`verify-publish.mjs --copy-only`、`verify-tuning-contract.mjs --self-test` + 正式跑，外加 lint / tsc / `vitest run --coverage` / next build；rust job 含 fmt / clippy / gen_types diff / audit / test，另有 MSRV 真 1.88 与 Rust 覆盖率 `--fail-under-lines 75`。

+ **6 个 workflow 最近一次全部 success**：`build` / `pages`（每次 push 触发）、`miniprogram-probe`（11-14 `40f3515`）、`backend-image`（11-13 `e8ae370`）、`runbook-smoke`（11-10）、`deploy-smoke`（11-04）。后 4 个带 path filter，久未触发是对应目录没改，不是红；5 个带 `workflow_dispatch`，可手动复跑。
+ **三份 WASM 产物与指纹都在探针 filter 内**：`apps/web/wasm/`、`apps/web/public/wasm/`、`apps/miniprogram-wasm-probe/wasm/`（含 `scripts/wasm-provenance.json`）分别被 `apps/web/wasm/**`、`apps/web/public/wasm/**`、`apps/miniprogram-wasm-probe/**` 覆盖，改 `crates/taiyin-core/**` 也触发。旧笔记里的 `public/wasm` 是 `apps/web/public/wasm` 的简写，filter 没漏。
+ **没有第二个孤儿闸门**：`audit-bundle-freshness` / `verify-article-bundle` / `verify-concordance` / `verify-score-concordance` / `measure-jianzi-block` / `derive-tunings` / `measure-codebase` 都需要额外参数（vault / slug / 浏览器 / 字体）或只作诊断打印，是特定场景的人工工具，不接 CI 属合理，不是每次提交必须跑的哨兵。

**顺手修两处可执行性**：`apps/web/scripts/check-parse.ts` 与 `check-concordance.ts` 的用法注释仍写 `npx jiti`（jiti 不是项目依赖，离线报 `command not found`），后者还写着「这台机器上 vitest 起不来 worker、只能在 CI 里跑」——那是 11-14 已定位的 `NODE_OPTIONS` shim 问题，去掉注入即可。两处改为优先给 CI 同款 vitest 命令、CLI 降为本地快捷方式并标注 jiti 需联网。二者各自的 CI 闸门是 `src/lib/__tests__/jianzi.test.ts` 与 `score-concordance.test.ts`，属有覆盖的本地副本，不是孤儿。

**验证**：本地 jiti 直跑两脚本均 `exit 0`（19 例 / 22 通过）；注释里推荐的 vitest 命令实测 `2 files / 82 tests passed`（1.27s）；`tsc --noEmit` 与全量 `eslint --max-warnings 0` 均 0。未碰 `crates/**`，WASM 三份同源产物不变。

### 家底统计口径固化：修 3 处引用错误，不刷新历史快照（2026-11-14）

体检清单 A-1 让同事复核「多少行代码、多少测试」，但 `overview.md` 只给了数字、没给统计命令。按各自习惯数会得出完全不同的结果：只数各 crate 的 `src` 是 12,112 行（文档 16,427 的口径是 `crates` 下全部 `.rs`，含 `tests` / `examples`）；macOS 的 BSD grep 不认 `\s` 与 `\b`，会把 `#[test]` 数成 0；组件按顶层 `.tsx` 是 28、递归含子目录与测试是 56。同事照此填回执必然误判。

+ **新增 `scripts/measure-codebase.mjs`**：零依赖、只读，路径由 `import.meta.url` 定位（换工作目录结果不变），把 11 项口径写死并打印。现场输出：Rust 16,531 行 / 251 个测试属性（168 + 83）、前端 42,273 行 / 28 组件 / 4 页面 / 84 测试文件 / 1,339 条静态用例 / 1 处 `it.each`、后端 21 路由，合计 58,804 行 / 1,590 条。任何一项为 0 或目录消失即 `exit 1`，防止脚本自己失效还打印一份绿结果。
+ **刻意不接 CI、不设硬阈值**：规模快照本就允许随开发滞后，硬闸门会逼着每加一个测试就改十处文档；必须钉死的对外字形数字另由 `apps/web/src/lib/glyph-inventory.test.ts` 守。
+ **历史数字一律保留**：`overview.md:129-131`、`:310` 及体检清单共 10 处仍是 2026-11-12 快照（约 5.8 万行 / 1,567 条）。改为在 `overview.md` 文末新增「附：代码规模口径」并列两组快照，并解释 CI 的 `84 passed` / `1,347 passed` 是参数化展开后的执行数、与静态调用点计数口径不同，不能拿来判文档错。新增内容放在文末、表格「合计」行只加一句指引，保证体检清单里大量 `overview.md:xxx` 行号引用不失效。
+ **修 3 处引用错误（不是数字过期）**：Rust 统计范围原标成各 crate 的 `src`；模板库 257 / 385 原误标 `tools/eval-jianzi/verify-real-score.py`（实际在 `README.md:368` 与 `verify-full-jianzi.py:7`，前者承载的是扰动实测）；字形真相源自 D-7 起已改为 `apps/web/scripts/glyph-inventory.ts`。另把版本依据 `[0.40.1]` 补成「[0.40.3] 版本发布、[0.40.1] 两道闸门」。
+ **体检清单同步**：A-1 补防误判提示与可复跑命令，第 7 节追加第二轮复核说明；历史预检表、订正表、回执表一字未动。

**验证**：`node scripts/measure-codebase.mjs` 在仓库根与 `/tmp` 两处输出一致且 `exit 0`；`node --check` 通过；`scripts/verify-publish.mjs --copy-only` PASS 4 / WARN 1 / FAIL 0。未碰 `crates/**`，WASM 三份同源产物不变。

### 字形统计哨兵接进 CI 闸门：D-7 销项（2026-11-14）

`apps/web/scripts/inventory-glyphs.ts` 原先是个「没接 CI 的哨兵」：SVG 部件表从 45 涨到 77 时它 `exit 1`，却因为没人跑，漂移一直没被发现（体检清单 D-7）。本轮把统计逻辑抽成唯一真相源，让**现有** vitest 闸门直接断言——不新增 CI step、不新增依赖、不动覆盖率阈值。

+ **唯一真相源**：新增 `scripts/glyph-inventory.ts`，`collectGlyphInventory()` 现场读真实 TTF 的 `maxp.numGlyphs` 与源码表，`checkGlyphInventory()` 返回漂移说明；模块无副作用（不打印、不 `process.exit`），CLI 与 CI 共用同一份，杜绝「两边各写一份又漂移」。
+ **闸门接法**：`src/lib/glyph-inventory.test.ts` 落在 `vitest.config.ts` 的 `include` 口径内，CI 的 `pnpm --filter web exec vitest run --coverage` 直接收编；`scripts/` 不在 coverage `include`，阈值 94/91/84/92 不受影响。
+ **钉四项对外数字 + 分组明细**：字体 471、SVG 部件 77、示例谱 4 首、不同减字 27，以及 `svgGroups`（`fen:4 hui:13 lh:4 rh:26 str:7 top:2 mod:21`）。后两项数字写在 `overview.md:318` / `pitch.md:163`，分组明细写在 `competitive-analysis.md:1695,1707`；此前只钉了前两项，都是真实缺口。现场复核：分组和 `4+13+4+26+7+2+21=77`、4 首谱 71 个音、27 个不同减字，与对外口径一致；音数只作诊断打印、不设阈值。**只验总数与分组和挡不住「fen 少一个、hui 多一个」这类结构变化**（两道旧检查仍绿、文档已错），故分组明细做双向比对，新增组 / 组消失 / 组内数量变都报。
+ **防假绿**：6 项非空断言排除字体 / 源码缺失造成的假通过；分组和等于部件总数；四项各错 1 的变异验证断言错误条数与文本；另有一条专门把 fen 的一个部件挪到 hui（总数与分组和都不变），证明只有明细比对会红。
+ **闸门有效性复核**：本地单文件跑过不等于 CI 真收到。查 `9f1ddf8` 的 web job 日志，`src/lib/glyph-inventory.test.ts (4 tests)` 确实在 `vitest run --coverage` 里执行，`Test Files 84 passed` / `Tests 1347 passed` —— 排除「假销项」。
+ **CLI 降为辅助**：`inventory-glyphs.ts` 只负责打印表格与退出码。人工检查优先 `cd apps/web && pnpm exec vitest run src/lib/glyph-inventory.test.ts`（离线可用，测试内打印同样表格）；`npx jiti` 仍可用，但 jiti 不是项目依赖、需联网下载，CI 与离线环境不依赖它。
+ **体检清单校准**：`docs/team-healthcheck.md` 是 `65e714f` 时点快照，其中「D-7 尚未接 CI」为当时事实；本轮已销项，填回执时按「已销项」处理，不要再立项。

**验证**：闸门补强后 `pnpm exec vitest run src/lib/glyph-inventory.test.ts` **5 tests passed**；`tsc --noEmit` 与全量 `eslint --max-warnings 0` 均 0；本地 jiti 直跑 CLI `exit 0`。未改 `crates/taiyin-core/src/**`，WASM 三份同源产物不变。

### 小程序探针补上「会话超时」兜底：堵住切后台后的永久转圈（2026-11-14）

`pages/index` 自检页自带 12 秒超时，但走 `lib/wasm-client.js` 的「查音位」页**没有**。微信切后台回收 Worker 后，`postMessage` 不报错、消息也永远不回来 → Promise 永久 pending、页面 `loading` 不复位，连「失败」都判不出来。`REAL-DEVICE-CHECKLIST.md` 第六节第 4 项原本把两页混写成「12 秒超时」，实际只有自检页成立。

+ **修复**：`wasm-client.js` 给每次 `call()` 挂 12 秒超时（可用 `createSession({ timeoutMs })` 覆盖，测试注入 60ms），超时给出带耗时与排查提示的明确失败；所有出口统一走 `settle()`，负责清 timer、摘 pending、只结算一次，避免迟到的超时把已成功的请求改判；`destroy()` 同步清掉未完成请求的 timer，页面卸载后不再有定时器访问失效状态。
+ **测试**：`verify-guards.cjs` 从三处兜底扩到**四处**（新增 D 项）。校验器仍是 7 个 —— 在既有文件内扩项，不新增校验器，`overview` / 真机清单里写死的「七项校验」口径不动。D 项在隔离桩里加载真 `wasm-client.js`，验四件事：不回应会 reject、错误信息带耗时与排查提示、正常往返 resolve、`destroy` 后无迟到 reject；并做**变异反证**（内存里删掉超时段，旧版必须永远不 settle）。桩里源码解析失败 / 导出缺失会显式报红，不会被误判成「旧版不 settle」的假通过。
+ **清单校准**：第六节第 4 项与第九节坑速查改成准确描述 —— 两页现在都有 12 秒兜底，**不会无限转圈**；第 4 项仍只记录现象、不判红（要不要补 `onShow` 重探测，仍由真机回执决定）。

**验证**：`just verify-probe` 7 校验器全绿（D 项 5 断言含变异反证）；未改 `crates/taiyin-core/src/**`，WASM 三份同源产物不变。

### 谱面结构记号 5 个可录入：新增独立记号槽位，不塞进减字方块（2026-11-13）

上轮结论里「结构记号 5 个属谱面记号、需新槽位」这一条落地。少息 / 大息 / 再作 / 从头再作 / 入拍 不是减字部件（气口、反复、入拍），`SLIDE_MARKS` 是走手音也塞不进去，所以给音符加一个独立的谱面层标记，而不是再拼一个减字。

+ **两道闸门先过，再接线**：① fontTools 核验 5 个记号各有专属 GSUB 字形（`sm_shaoxi` / `sm_daxi` / `sm_zaizuo` / `sm_ctouzaiz` / `sm_rupai`）；② `scripts/measure-jianzi-block.mjs` 真渲染量宽 少息/大息/再作/入拍 = **0.5em**、从头再作 = **1.0em**，全部 ≤1.05em 判据 → **字体直渲**，不进 SVG 四象限降级。顺序不能反：placeholder 占位框约 1.03em **也会通过宽度闸门**，单靠量宽抓不出「字体根本没做」，所以先走 GSUB 判真身、再走渲染判布局。
+ **契约（向后兼容）**：Rust 新增 `StructureMark` 枚举与 `GuqinNote.structure_mark: Option<…>`，带 `#[serde(default)]` —— 旧曲谱 JSON 没这个键就反序列化成 `None`，已存的谱一个都不用改。ts-rs 重生 `GuqinNote.ts` / `StructureMark.ts`。
+ **前端同源五处**：`types.ts`（`JianziState.structureMark` 可选 + `DEFAULT_KEYBOARD.structureMarks`）、`jianzi.ts`（`STRUCTURE_MARKS`）、`jianzi-block.tsx`（`StructureMarkBadge` 字体直渲）、`score-view.tsx`（减字下方徽章）、`jianzipu-keyboard.tsx`（「结构记号」按键组，散/泛/按 通用）。
+ **可查可解释**：`jianzi-explain.ts` 单列「结构记号」组，5 个记号各给人话读法（短气口 / 长气口 / 重复片段 / 从头反复 / 进入严格节拍），漏登记一个测试就红。**记号不参与「减字是否完整」判定** —— 带少息的勾四照样是可弹的整字。
+ **连打与导出**：`jianzi-rapid.ts` 加末尾可选槽（`xx` 少息 / `dx` 大息 / `zz` 再作 / `cz` 从头再作 / `rp` 入拍，首字母互异不会被最长匹配截断）；文本谱导出挂 `〔记号〕` 后缀，避免导出再读回把记号无声吞掉。**结构记号不是减字，不进 `jianzi_code` 的减字码体系**（码有损是既有边界，不为它破「一码一义」）。
+ **一个全量才暴露的坑**：`createEmptyState()` 一度预置 `structureMark: null`，让全量 `to.deep.equal` 的既有测试字面量整体失配。可选字段**缺省即无**，空状态不该预置该键；读取处统一按 `?? null` / truthy 判断，`undefined` 与 `null` 等价。

**验证**：`cargo test -p taiyin-core --lib` 109 项全绿、`cargo fmt --check` 干净、`gen_types` 重生与提交物一致（CI 的 wire 类型闸门）；`node scripts/verify-wasm.mjs` 与 `verify-probe`（7 校验器）全绿；前端 `tsc --noEmit` / `eslint --max-warnings 0` / `next build`（8 静态页）均过；改动相关测试逐文件全绿。

### 字形线收口：渲染闸门判死 Batch 2b，顺带把「出门」状态校准到真实（2026-11-12）

「字形覆盖窄」到此收口：**能一次批量接的干净字形已经用完**。剩下的候选逐个过两道闸门，结论是「没有一个能直接接」，而不是「还没查」。

+ **第一道 · GSUB 核验（fontTools 读 cmap + 单字替换 + 连字 + glyf 轮廓）**：拨→`xl_bo`、撮→`xl_cuo`、跪→`sm_gui`、大撮→`xl_dacuo`、反撮→`sm_fancuo` 均有真身；掐拂历实为 **12 条连字**（拂历 / 滚拂历 / 拨剌 / 掐撮 四个子族 × 三/二/四声）；结构记号 少息 `sm_shaoxi`、再作 `sm_zaizuo`、大息 `sm_daxi`、从头再作 `sm_ctouzaiz`、入拍 `sm_rupai` 也都有真身。
+ **第二道 · 新增 `scripts/measure-jianzi-block.mjs` 真渲染量宽**（字体 base64 内嵌 + Playwright，只量数值不截图）。基线 轮/拂 = **1.0em**；按音块 **拨/撮/大撮/反撮 = 1.533em、跪 = 2.0em** → 会撑破 1em 方块，不接；**散音下 拨/撮 = 0.866em 合格**，说明差异来自音色上下文，要接得按音色分槽。
+ **一次被闸门拦下的误判**：先按 bbox（`xl_bo` 0.812×0.375）推断「拨与 `lgw_lun` 0.804×0.432 同型、可接」，已把拨全链路接进产品；闸门实测按音 1.533em 后**整批回退**（Rust 码表 / 字全表 / 前端 5 处 / SVG 部件一并撤）。**bbox 推不出布局，必须真渲染** —— 这条写进码表注释与脚本头。
+ **闸门的已知盲区写在脚本里**：placeholder 占位框宽度约 1.03em，会通过宽度检查（实测 `大九六剌四` = 1.033em ✅），所以宽度闸门抓不出「字体没做」，必须先跑 GSUB 那道。
+ **剩余三类，方向各自不同，单列不混**：① 偏宽 5 个 → 需按音色分槽（散音可成块）；② 掐拂历 12 变体 → 需五部件序列 + 弦数选择的输入模型；③ 结构记号 5 个 → 需新增谱面记号槽位（不属减字四象限，`SLIDE_MARKS` 是走手音也不合适）。**好消息**：掐拂历三声 0.8em、少息 0.5em 独立渲染合格 → 结构记号不必塞进方块，Batch 3 成本比预想低。
+ **护栏**：`ACTION_TOKENS` 新增「长码必须排在短码前」的排序测试（原先只有 `SLIDE_TOKENS` 有），防止未来加码时被 `match_longest` 静默截断。

### 文档口径校准（同日）

「文档待办 ≠ 没做」反过来也成立：文档写的也可能已经过期。本轮按现场核验修正三处。

+ **文章台账**：`taiyin-what-is-it` 由 `pending` 改 `published` —— 定位文《太音到底是什么》已于 2026-11-12 15:04 群发（`https://mp.weixin.qq.com/s/0bKS4J0tKkCaEjaji97I7g`）。缺口 #1「出门」的第一步销项，只剩「找 3 个琴馆 / 老师试用」。
+ **代码规模**：Rust 11,615 行 / 242 测试 → **16,427 行 / 247 条**（165 `#[test]` + 82 `#[tokio::test]`）；前端 41,191 / 1,306 → **41,870 行 / 1,320 用例**；合计约 **5.8 万行 / 1,567 条**。
+ **小程序缺口被低估**：原文写「壳做好了，1 天手动验证」。实际 `apps/miniprogram-wasm-probe/` 只有 4 个页面（home / check-position / record-char / index），探针自己的 `REAL-DEVICE-CHECKLIST.md` 第八节明写「**探针不是产品，离发布还差完整小程序**」。缺口改写为「真机验证 0.5 天 + 完整小程序开发数天」两件事。

### 成块复合指法可录入：9 个 GSUB 连字真身接进产品（2026-11-11）

「字形覆盖窄」再下一截。上轮只接了能内折成块的**单**指法，本轮把字体里经 GSUB 实锤能成块的**复合**指法接进录入面。关键判断：单指法 拨/跪/撮/扶/掐 单独都不成块（撮 U+64B0 是 `placeholder`、扶/掐 只在复合里成块、拨/跪 落在 `xl_*`/`sm_*` 需修饰件而偏宽），所以本批只接复合指法本身，不接它们的单字。

+ **GSUB 核验（fontTools 读 cmap + 连字目标 + glyf 轮廓）**：半扶/长锁/短锁/背锁/圆锁/半涓/反涓/叠涓/连涓 均由 GSUB 连字映射到 `lgw_*` 整字外壳，9 个部件逐一确认 `numberOfContours > 0` 且有真实 bbox，不是占位框。
+ **明确不接**：偏宽 4 个（拨/跪/大撮/反撮）、字体缺口 5 个（撮 U+64B0，及因 蠲 占位而连锁缺的 半蠲/反蠲/连蠲）、掐拂历（5 部件连字含三/二/四弦数变体，需单独设计输入模型，留 Batch 2b）。
+ **码表**：`jianzi_code.rs` 新增 9 个 2 字母码（半扶 `ek`、长锁 `il`、短锁 `kq`、背锁 `lr`、圆锁 `qx`、半涓 `wi`、反涓 `xe`、叠涓 `ki`、连涓 `eq`），首字母取自空闲池 `e/i/k/l/q/r/w/x`，不占任何单字母槽；`ACTION_TOKENS` 长码排在单字母前（`match_longest` 最长前缀优先已有测试守序），新增 9 复合 roundtrip 与「半涓 `wi` 与 涓 `v` 不互串」断言。
+ **字典目录（上轮漏改点，本批补齐）**：`jianzi_dictionary.rs` 的 `ACTION_GROUPS` 加 9 分组、`build_catalog` 加 9 个按音条目，字全表 50→59；同步 Rust 内 4 处计数断言与 `verify-wasm.mjs` 2 处。`right_action_glyph` 无需显式加——复合指法整字走 `other => other` 兜底原样透传给字体 GSUB。
+ **前端 5 处同源 + SVG 降级**：`types.ts` / `jianzi.ts`（GLYPH + NAMES）/ `jianzi-rapid.ts`（TOKENS + 速查表）/ `jianzi-explain.ts` / `svg-jianzi-block.tsx` 各登记 9 条；fontTools 增量提取 9 个 `lgw_*` 部件到 `svg-paths.ts`（**未跑全量 extract**，护住齊伋體 22 字），SVG 键 68→77，同步 `extract-svg-paths.py` / `preview-jianzi-gallery.py` / `svg-paths.test.ts`。
+ **真产物断言**：`verify-wasm.mjs` 补第 11 节，在真 wasm 上锁 9 复合可编可解、长短码不互串，并补「9 复合都在字全表」。

**验证**：`cargo test -p taiyin-core --lib` 106 项全绿；前端 6 文件逐文件 `--no-isolate` 共 190 项全绿；`tsc --noEmit` 0 错误；`just rebuild-probe-wasm` 三份 wasm + provenance 同源重建（234916 字节、9 导出）；`verify-wasm.mjs`（含新增断言）与 `verify-probe`（7 校验器）全绿。

### 成块单指法可录入：轮/锁/涓/历/拂 五指法接进产品（2026-11-11）

「字形覆盖窄」下一截：字体 GSUB 认得大量右手指法连字，但产品录入面只接了 8 个单指法 + 4 复合。
本轮经 GSUB 权威核验（查 cmap + 单字替换 + 连字规则），只把**字体真有身**的成块单指法接进产品，
杜绝「拍脑袋扩表 → 渲染成占位框」：

+ **GSUB 核验结论**：轮(U+8F6E)/锁(U+9501)/涓(U+6D93)/历(U+5386)/拂(U+62C2) 在 GSUB 单字替换里分别映射到 `lgw_lun`/`lgw_suo`/`lgw_juan`/`lg_li`/`lgw_fu` 真实部件，字体内折成块；**蠲(U+8732) 与 剌(U+5283) 在字体 cmap→`placeholder` 且没有任何 GSUB 规则，渲染为占位框，属「字体本身没做」而非产品接线缺口**，不接入（曾误测为 1em，实为占位框宽度）。
+ **码表（Rust `jianzi_code.rs`）**：`action_letter` / `ACTION_TOKENS` 新增 轮 `u`、锁 `o`、涓 `v`、历 `h`、拂 `p`（空闲单字母，与音色/左手/徽位/分/走手音/现有右手互不撞车）；`test_new_right_actions_roundtrip` 锁 5 指法编解码往返。
+ **前端类型/序列化/连打/释义/键盘**：`types.ts` 的 `DEFAULT_KEYBOARD.rightActions`、`jianzi.ts` 的 `RIGHT_ACTION_GLYPH` 与 `RIGHT_ACTION_NAMES`、`jianzi-rapid.ts` 的 `TOKENS.rightAction` 与速查表、`jianzi-explain.ts` 的 `RIGHT_ACTIONS`、`jianzipu-keyboard.tsx` 五处同源登记；SVG 降级 `RIGHT_ACTION_MAP` 新增 `rh_lun/rh_suo/rh_juan/rh_li/rh_fu`（涓字形 蠲 复用 `rh_juan`）。
+ **SVG 增量提取**：fontTools 从 `lgw_*`/`lg_*` 增量提取 5 个部件到 `svg-paths.ts`（**未跑全量 extract**，护住齊伋體替换的 22 字），`svg-paths.test.ts` 计数断言 63→68；同步 `extract-svg-paths.py` 的 `TARGET_GLYPHS` 来源索引与画廊 `preview-jianzi-gallery.py` 的 `RIGHT_ACTION_MAP`。

**验证**：core 单测 24 项（含修订后 roundtrip）全绿；`jianzi.test.ts`(66)/`jianzi-rapid`(44)/`jianzi-explain`(29)/`jianzipu-keyboard`(28)/`svg-paths`+`svg-jianzi-block`(23) 全部在 `--no-isolate` 下通过；`tsc --noEmit` 0；`just rebuild-probe-wasm` 重建三份 wasm + provenance（232487 字节，9 导出），`verify-wasm.mjs` 与 `verify-probe`（7 校验器）全绿。

### 吟猱族记号可录入：减字装饰记号从 3 扩到 21（2026-11-11）

「录不进去」的缺口做实：字体虽认 330 连字 + 245 单字替换，产品录入面只接了绰/注/急 3 个走手音，
吟猱族 18 个（吟/猱/绰吟/注吟/细吟/游吟/荡吟/飞吟/圆吟/定吟 + 对应猱）一个都打不出来。
本轮把整条链路打通：

+ **码表（Rust `jianzi_code.rs`）**：`slide_letter` / `SLIDE_TOKENS` 扩到 21 记号。新 18 个按「前缀 + 吟/猱」双字母（吟 `y`、猱 `n`、细 `x`、游 `u`、荡 `h`、飞 `v`、圆 `o`、定 `k`），复合如 `cy` 绰吟 / `xy` 细吟 / `zy` 注吟。双字母**必须排在单字母之前**（`match_longest` 取首个前缀命中，`cy` 被 `c` 截断会剩 `yg4` 整条报错）——由 `test_slide_tokens_are_sorted_longest_first` 守序。
+ **序列化分流（前端 `jianzi.ts`）**：字体实测——吟猱族挂槽内会把方块劈成两坨（1.5em 散架），挂字尾（弦序后）才成完整方块、小字悬右（传统样式）；绰/注/急字体专门做了内折，留原槽。**逻辑层 21 记号统一走 slide 槽**，只有字体渲染串分流：旧 3 留分数后右手法前、新 18 挂尾。解析两序都收（分数前后 / 字尾），序列化归位；泛音/散音不收记号（`canHaveSlide` 纪律）；`pitchSlide` 只认绰/注（吟猱不动音高）。
+ **连打文法（`jianzi-rapid.ts`）**：`TOKENS.slide` 扩表，`RAPID_SLOTS_BY_TONE` 按音槽纳入全 21 记号；说明文案同步。
+ **键盘 UI（`jianzipu-keyboard.tsx`）**：按音下分三组摆——走手音（绰/注）、弹法（急）、吟猱（18 个新键），`SectionGroup` 自带 flex-wrap 换行；散音/泛音仍不给记号栏。释义字典（`jianzi-explain.ts`）补 21 记号的读法，旧逻辑把任何未知记号都写成「急（…）」的兜底已修。
+ **SVG 四象限降级**：fontTools 增量提取 18 个吟猱字形到 `svg-paths.ts`（**未跑全量 extract**，护住齊伋體替换的 22 字），`SLIDE_MAP` 新增 18 键、挂尾槽位（右下角小字、约主体 1/3），同步 `svg-paths.test.ts` 计数断言 45→63、画廊 `preview-jianzi-gallery.py` 的 `LAYOUT/PREFIX_SLOT`。

**验证**：

+ 真 wasm 产物 `verify-wasm.mjs` 全绿，并**新增 3 条吟猱断言**（`ad9yg4/ad9xyg4/ad9zyg4/ad9jg4` 可编可解、扩表后 `z` 仍是摘而非注的回溯保留）。
+ 探针 `verify-wasm-sync.mjs` 4/4 PASS（三份字节同源、胶水逐字节复现、provenance 指纹未漂移）；`just rebuild-probe-wasm` 已重建三份 wasm + provenance。
+ core 单测 104 项、`jianzi.test.ts`(66) / `jianzi-rapid`(44) / `jianzi-explain`(29) / `jianzipu-keyboard`(28) / `svg-paths`+`jianzi-block`(21) 全绿，`tsc --noEmit` 0。
+ 变异验证：撤回修复须如实判红（最长优先序、z 歧义回归）的护栏已在。

已知留白（有意不做）：轮/锁/涓/历/拂 已落地（见上条「成块单指法可录入」）；**蠲/剌 经 GSUB 核验为字体 cmap→placeholder 且无 GSUB 规则，是字体本身没做，非产品接线缺口，不靠拍脑袋补**；剩 撮/拨/掐 及复合指法（大撮/反撮/半扶/长锁/短锁/背锁/圆锁/半涓/反涓/叠涓/连涓/半蠲/反蠲/连蠲/掐拂历等，多需修饰符才成块，或字体也缺）、少息/再作/入拍等结构记号、异体与上古谱符；这些要拿《琴曲集成》逐字试打，按缺的补。

### 发版门禁补齐：MSRV 钉死、镜像可复现、优雅停机（2026-11-10）

按发版门禁六类自查（MSRV / edition 自洽 / feature 组合 / unsafe 清单 / 产物形态 / 回滚），修掉四项「上线后真会出事」：

+ **MSRV 声明并真测**：两个 crate 补 `rust-version = "1.88"`（取依赖树上限——`image` 1.88.0 等要求 1.88，不是 edition 下限 1.85）。CI 新增 `msrv` job：硬编码 1.88 工具链跑 `cargo check --workspace --all-features --locked`，声明值本地用真 1.88 编译验证过（EXIT=0）。以前只写 edition 不写 rust-version，用户报「装不上」时无从复现。
+ **workspace `resolver` 2 → 3**（MSRV-aware）：更新依赖时自动避开 `rust-version` 高于 1.88 的版本；显式写 2 等于把这层保护关掉。本次 Cargo.lock 零漂移。
+ **Dockerfile 四处**：`cargo build` 加 `--locked`（锁文件要改写就直接失败，构建可复现）；运行镜像 `cc-debian12:latest` → `:nonroot`（uid 65532 运行，降容器逃逸代价）；`CMD` 改绝对路径 exec 形式（SIGTERM 直达进程——shell 形式下 PID 1 是 sh，优雅停机永不触发）；构建镜像 rust:1.98 → 1.99 与 CI stable 对齐。
+ **优雅停机**：`axum::serve` 加 `with_graceful_shutdown`（SIGTERM + Ctrl-C），滚动发布 / 容器重启不再硬断正在保存曲谱的请求。drain 不设上限，由部署层停止超时兜底（`docker stop` 默认 10 s 后 SIGKILL）。**实测**：起服务 → `kill -TERM` → 日志打出 `shutdown signal received: draining in-flight requests` → 干净退出（带 RUST_LOG=info 验，排除「被信号默认杀死」的假抓到）。
+ **后端二进制保留行号**：`[profile.release.package.taiyin-server] debug = 1` + `strip = "none"`，线上 panic 的 backtrace 能显示文件:行号。全局 `strip = true` 是给 WASM 首载体积的，不动。体积代价约 +10 MB，排障值这个价。

已知留白（有意不做）：迁移无 down 脚本（回滚靠「旧代码不认识新列」，删列类变更仍不可逆）；HTTP 请求级超时未设（识别请求可能合法地长，属产品决策）；镜像真构建由 CI 的 Backend Image workflow 验证。unsafe 清单复核：生产路径 0 处（仅示例 `perf_probe.rs` 的 GlobalAlloc 与 `gen_types.rs` 的 `set_var`，均有 SAFETY 注释）。

### 修「加载更多」竞态静默早退：根治 page-wiring 的 CI 假红（2026-11-10）

docs-only 提交 `a317a54` 的 CI 上 `page-wiring.test.tsx > 社区翻页失败：提示「加载更多失败」并复位按钮` 判红（断言已给 5 秒、提示从不出现）——不是超时太短，是**处理器根本没发出请求**：

+ **根因**：`loadTabsRef`（四个加载/筛选/排序处理器读它拿当前 tab）用 `useEffect` 同步。副作用是延迟跑的，「DOM 已提交、副作用还没跑」的窗口里点按钮，`loadTabsRef.current` 还是旧数组 → `!tab` **静默早退**，连请求都不发，错误提示自然不出现。CI 慢机窗口张开才偶发；本地单跑全绿。真实的双击 / 回车防重也读同一个 ref，窗口内同样失效。
+ **修法**：`setLoadTabs` 包一层 setter，在更新状态的**同一刻**写 ref（17 个调用点零改动）；四个处理器把 `!tab` 从静默 return 改成明确报错「列表状态已失效」（`loadingMore` 的重入保护保持静默，那是对的）。静默早退正是本项目反复咬人的形态，这次又在测试观测层出现。
+ **观测加固**：「社区翻页失败」「收藏翻页失败」两条用例先断言 `offset: 50` 的第二页请求**真的发出**（`waitFor`），再等错误提示——否则「提示没出现」分不清是请求没发还是提示丢了。
+ **变异验证**：把两个 load-more 处理器改回静默早退，两条新断言均如实判红且红在目标用例（非编译崩）。竞态本身无法在 jsdom 里稳定复现（时序窗），故按「先怀疑观测手段」把失败形态变得可诊断。

验证：`tsc --noEmit` 0、页面相关 7 文件 185 用例全绿、eslint 0、变异 2/2 RED_OK。

### 边界收尾：让「没法比 / 非法输入 / 配置写错」不再静默（2026-11-10）

上一轮修完三处「悄悄给错结果」后，把剩下几处输入与配置边界一起收了：

| 边界 | 以前 | 现在 |
| --- | --- | --- |
| 模板索引数据不一致 | `euclid` 用 `zip` **静默按短的算**距离——索引加载得好好的，识别结果全错还不报错 | 加载期校验 `size` 与每条像素长度，不一致直接启动失败并写清是哪一条；`match_pixels` 把长度不符的条目排除到「没法比」为止 |
| 模板索引为空 / query 长度不符 | `match_pixels` 的 `dists[0]` 直接 panic | 返回 `None`，上层当「模板路径不可用」降级到 LLM（`sheet_segment` 跳过该格） |
| 简谱数字不在 1–7 | 静默返回空候选，用户看到「无候选」以为是琴谱或琴的问题 | `/translate/select` 明确 400「简谱数字必须是 1 到 7，收到 N」。前端解析器本就挡住了非法数字，这里堵的是公开 API |
| `RecognizeJianziResponse.method` | 漏了 `template`（后端模板路径会返回，组件也按它分支显示） | 补上，并加 vitest + `tsc` 契约护栏：窄了直接编译不过 |
| 限流配置为 0 | governor 的 `finish()` 返回 `None`，启动时一句含糊的 `expect` panic | 先校验并指明是哪个变量、合法范围，并把「想关发布入口」引到配额 0 上（配额 0 是**刻意保留**的应急关闸） |

**顺带修了一处测试隔离缺陷**：`tests/scores.rs` 用单一常量凭证 + `DELETE FROM scores`
清空全表做隔离，`cargo test --workspace` 并行跑用例时会互相删对方刚造的数据——
症状是拿自己造的谱 GET 到 404、`x-total-count` 少 1（单跑全绿、`--workspace` 偶发红）。
改成每个用例独立 `owner_token`、清理只删自己的行。**测试必须在并行下独立通过**，
否则 CI 一红，人会先去怀疑功能回归，白查半天。

新增 4 条 Rust 测试（模板索引 2、非法数字 1、限流 1）+ 2 条前端 `method` 契约测试；
六处变异验证分别把修复撤回，都如实判红且红在断言 / 类型错误（不是编译崩或断库）。

本轮**未触碰 `crates/taiyin-core/src`**，小程序探针的 WASM 同源清单无需重建。

验证：`cargo fmt --all -- --check` / `cargo clippy --workspace --all-targets -- -D warnings` /
`cargo test --workspace`（core 101 + server lib 83 + 全部集成测试并行跑）/ `tsc --noEmit` /
vitest 2 条全绿。

### 后端三处「悄悄给错结果」的修复（2026-11-10）

功能补齐之后做了一轮 Rust 侧正确性审查，捞出三个**不会报错、只会给错结果**的缺陷：

| 缺陷 | 触发条件 | 后果 | 修复 |
| --- | --- | --- | --- |
| 认领可抢走别人的谱 | 谱由设备凭证 T 发布并认领给账号 A 后，持同一凭证 T 登录账号 B 再调 claim | `UPDATE scores SET owner_user_id` 没有归属约束，A 静默失去改删权、B 凭空多一首谱 | `WHERE` 加 `owner_user_id IS NULL OR owner_user_id = $1`，靠行锁保证并发只有一个账号得手；`fetch_optional` 落空返回 409，本人重复点仍幂等 |
| Anthropic 空内容假绿 | 推理型模型把 token 烧在思考上、安全拦截、网关截断，`content` 为空或全空文本 | 三处入口 `unwrap_or("")` 后 `parse_*` 回退成默认 top1 / `glyph:null` / 空 cells，但 `method` 仍是 `"llm"` —— 前端显示「AI 已优选」，其实什么都没做 | 统一 `ApiResponse::first_text()`：跳过前面的空块取第一个非空文本，全空则 `bail!`，让上层按既有分支降级为 `heuristic` 或 503；与 OpenAI 路径的判空对齐 |
| 搜索关键词被当通配符 | `?q=%25`（`%`）、`?q=_` | `format!("%{s}%")` 交给 ILIKE，`%` 匹配任意串返回全库、`_` 匹配任意单字符，列表与 `x-total-count` 一起错 | 改用 `position(lower($1) in lower(title/author))` 做字面子串匹配，值仍走 bind；`%` / `_` / `\` 都只是普通字符 |

新增 4 条测试（2 条 llm 库单测 + 2 条连真 Postgres 的集成测试），并做**变异验证**：
把三处修复分别临时撤回，三条新测试都如实判红且红在断言（不是编译崩或连不上库）——
搜索那条撤回后直接复现「搜 `%` 返回全库，`PlainSong` 也在结果里」。

**有意没修的两项**（记录，不硬造功能）：

+ `JianpuNote.number` 未校验 1–7：WASM / `/translate/select` 传 0、8 会静默返回空候选。
  要修就得把 WASM 契约、类型生成、前端校验一起改，另排工程。
+ 整页识别缺 `row` / `col` 的格子被 `unwrap_or(0)` 归到 (0,0)，前端按 `row-col` 建表会互相覆盖。
  识别本身已判定结构性失效、不作卖点，这条随识别重建一起处理。

验证：`cargo fmt --all -- --check` / `cargo clippy --workspace --all-targets -- -D warnings` /
`cargo test --workspace`（core 101 + server lib 79 + 全部集成测试）全绿。
本轮**未触碰 `crates/taiyin-core/src`**，小程序探针的 WASM 同源清单无需重建。

### 定弦 6 种：补上漏掉的两处，并加一道契约闸门（2026-11-10）

上一轮把定弦从 3 种扩到 6 种，只改了 `apps/web/src/lib/tuning.ts`，另外三处还停在 3 种：

| 断点 | 后果 |
| --- | --- |
| 后端 `VALID_TUNINGS` 仍是 3 种 | 清商 / 太簇 / 凄凉的谱发布、更新、按定弦筛选一律 400 |
| `tuningFromId` 把新调式静默回退 `zheng` | 编排按正调出候选，候选放回曲谱却按外调发声，弹出来差半音 |

本轮做了三件：

+ 后端白名单扩到 6 种，补 2 条纯函数单测（6 个合法值逐一放行、4 个非法值拒绝、
  报错信息列出全部可用值）。DB 迁移 `002_add_score_tuning.sql` 的 `tuning` 列是普通 TEXT、
  没有 CHECK 约束，不需要改库。
+ 翻译器新增 `isArrangementTuning` 和可见提示条：曲谱用了外调、或手动选的编排调式
  与曲谱定弦不一致时，直接写出「编排按哪个调、放回曲谱按哪个调发声、会差半音」，
  不再无声降级；新增 3 条页面测试钉住文案。
+ 新增 `scripts/verify-tuning-contract.mjs`：静态核对四份名单同源——前端
  `TuningId` / `TUNINGS` / `isTuningId`、后端 `VALID_TUNINGS`、Rust `Tuning` 的 serde wire 值、
  翻译器 `TUNING_OPTIONS` / `TUNING_TO_ID` / 编排支持集。11 项检查，
  `--self-test` 用 7 条变异证明闸门自身不假绿（并检测「解析整体失效」这种假抓到）。
  已进 CI 与 `just verify-tuning`。**以后再加定弦，漏改任何一处 CI 直接红。**

**有意没做的事**：WASM 编排核心 `taiyin-core::jianpu::Tuning` 仍是 3 种。它用
「1=F 清乐七声」的简谱数字建模，输入 `JianpuNote` 只有数字 + 八度，写不出
清商 / 太簇 / 凄凉空弦里的 D♯、F♯；硬加变体只会让 `nearest_pitch` 吸附到
邻近自然音或整片返回 None，是静默错音，比明确不支持更糟。边界已写进源码注释：
真要支持变化音，得同时扩展 `JianpuNote`（升降号）、`Pitch`（半音偏移）与
`nearest_pitch` 的搜索空间，属另一轮工程。

顺手修正 `docs/overview.md` 里过时的测试数：Rust 306 → 234（按 `#[test]` 属性数现场复核）、
前端 1,254 → 1,304（按 CI `vitest run --coverage` 全量实测）；合计改成 1,538。

### CI 两处反馈（2026-11-10）

+ **改 `taiyin-core` 源码（哪怕只加注释）会触发探针同源闸门**：源码指纹写进
  `apps/miniprogram-wasm-probe/scripts/wasm-provenance.json`，`Miniprogram WASM Probe`
  判红「现算 ec5ed… ≠ 清单 07871…」。按提示跑 `just rebuild-probe-wasm` 重编 +
  三份产物同源复制 + 重算清单，本地 `just verify-probe`（七项，预检 PASS 9 / FAIL 0）
  与 `node scripts/verify-wasm.mjs` 双绿后再推（`ee68c63`）。别手改清单绕过闸门。
+ **`page-wiring.test.tsx` 的「切换排序失败时提示」偶发假红**：那条 `findByText`
  用的是默认 1000ms，CI 慢机上 1187ms 超时，而同文件其它异步断言都给 3000~5000ms；
  本地 21/21 全绿、上一提交同代码也全绿，确认是观测手段脆弱而非功能回归。
  已统一给到 5000ms。

### 更正：三篇都已群发 —— 「改草稿」到不了线上（2026-11-09）

这一轮一开始把 `Articles/ready/` 里的三篇当成「待发稿」，改稿、重推、换 `media_id`。
核对公众号后发现**三篇全部已群发**，草稿箱的动作对线上零影响：

| 稿 | 群发时间 | mid | 线上口径 |
| --- | --- | --- | --- |
| 五个月长文 | 2026-11-01 09:26 | `2247501920` | 旧（第七节「让谱子能拍进来」） |
| 0→100 | 2026-11-03 22:27 | `2247501944` | 旧（**标题**含「从 0% 到 100%」，标题不可改） |
| 上线文 | 2026-11-08 17:19 | `2247502172` | 旧（「拍：电子谱面，识别入谱」） |

判定依据只有 `Articles/ready/<slug>.media_id` 存在 —— 但那个文件只证明**「进过草稿箱」**，
不区分「躺着」与「已经群发」。微信群发不写回任何本地文件，`list-drafts` 又因缺
`WECHAT_SECRET` 跑不了。这条盲区已写进 `docs/articles/material/2026-11-09-已群发三篇与草稿箱错位.md`。

**决策**：线上三篇先不动，只记录；草稿箱两篇（`100018567` / `100018575`）留作新口径母版。

### 台账：新增 `published` 语义，扫描范围扩到已发稿

+ `pending` = 尚未群发，`published` = 线上已群发，`internal` = 不再作为对外稿（**不代表未发布**）
+ `verify-publish.mjs` 的 `--copy-only` 从「只扫 pending」改成 **pending + published**：
  已群发的稿子仍可能被重推，不能因为「发过了」就脱离闸门
+ 台账补上三篇的 mid 与群发时间；`internal` 两条注明「线上 11-03 已群发」

### 摘要：从 152 / 163 字压到 106 / 111 字节

旧摘要被 moonpub 按 **120 字节**截断成半句（实测截断点恰好 119 bytes，断在
「…37554 行」／「…今天有了公开地址：」），手机预览与分享卡片上肉眼可见。

上游 bug（**本轮未修，只记录**）：`moonpub` 源码 `src/render.rs:269-275` 注释写
「120 chars」，代码是 `120usize.min(digest.len())` —— 拿字节当字符。中文 3 字节/字，
实际只给 40 个汉字且必然切在句中。本机 `0.4.8` 与源码 `0.4.13` 行为一致。
改法是按字符边界截断；因影响全部 79 篇的推送路径，需要单独一轮带测试改。

### 推送前门禁：相对路径图升为无条件阻塞

`bundle_hygiene` 原来把「相对路径图 / 内联 base64 / 体积」一律按 `--strict` 才拦，
而 `just push` 不带 `--strict`。依据 `push.rs:349-400`：`upload_local_images`
只在 appsecret/token 模式执行（data URI 上传、本地路径上传并重写 CDN），
cookie 模式走 `push_browser.rs` **根本不调用它** —— `src="fig/x.png"` 必然破图。

改动：相对路径图 → **无条件 fail**；base64 与体积仍为 warn（`os-*` 存量大量内联，
一刀切会卡死常规推送）。自检 52 → **55 条**，两条变异实测变红（改回 warnings / 让
`fail` 分支失效，都以 `[16b]` 报错且非崩溃）。

### 可复用的验证手法

只改 frontmatter `digest` 时，`render` 之后的 html 与旧稿**逐字节相同**（把 7 个
`src` 还原后断言通过）。这条可以用来区分「摘要变了」和「正文变了」，也证明
render 对同一份 md 是确定性的。

### 依赖审计：豁免 RUSTSEC-2026-0459（libsqlite3-sys，本项目不编译它）

推完上一条后 CI 的 `build` 红了，**与本轮改动无关**，是外部信号：

+ RustSec 在 2026-10-30 新增 **RUSTSEC-2026-0459 / CVE-2026-119375**：
  `libsqlite3-sys` 0.30.1 打包的 SQLite < 3.54.0 在处理页大小不一致的 `-wal`
  兄弟文件时会返回未初始化页缓存内存。
+ **上游整条链都没跟上**：修复要求 `libsqlite3-sys >= 0.39.0`（rusqlite 0.41），
  而 `sqlx 0.8.6` 锁 `^0.30.1`、`sqlx 0.9.0` 也只到 `^0.37.0`，
  `sqlx-sqlite 0.9` 要求 `>=0.30.1, <0.38.0`。**升到当前最新稳定版也消除不了。**
+ **影响面为零的两条依据**：
  1. 该 crate 只在 `sqlx` 的 `sqlite` feature 下参与编译。本项目只用 `postgres`
     （`cargo tree -p sqlx -f "{p} {f}"` 的 feature 列表里没有 sqlite，
     `cargo tree -i libsqlite3-sys` 返回 `nothing to print`）——它只存在于 `Cargo.lock`。
  2. 漏洞触发需要「本地打开一个攻击者可写的 db 文件 + 同目录 `-wal`」，
     本项目不打开任何 SQLite 文件，只连云上的 Postgres。
+ 按 `.cargo/audit.toml` 的规矩（只豁免「上游暂无修复版本」的），本次豁免**符合**该条件，
  不是把有补丁的漏洞盖起来。`.github/workflows/build.yml` 的 `ignore` 已同步，
  两边注释互相指路。待 sqlx 链放开到 `>= 0.39` 后移除豁免并升级。
+ 顺带记录：`audit-check` 在发现漏洞时会尝试创建 check run 并报
  `Resource not accessible by integration`（缺 `checks: write`）。成功路径不会触发，
  所以这次不扩权限，豁免后自然消失。

### 定弦：从 3 种扩到 6 种（清商调 / 太簇调 / 凄凉调）

直接消掉 overview 缺口表里 #5「定弦只有 3 种，对手 11–16 种」。

+ 新增 `qingshang`（紧二五七弦）、`taicu`（紧三五七弦）、`qiliang`（紧二五弦），
  加上原有的正调 / 慢角 / 蕤宾，共 **6 种**。覆盖古琴最常用的「琴五调」+ 凄凉调。
+ 数据层只在 `apps/web/src/lib/tuning.ts` 的 `TUNINGS` 数组加条目；UI（调音/定弦下拉）
  用 `.map` 动态渲染，自动出现，无写死选项；`TuningId` 联合类型与 `isTuningId` 同步放宽。
+ **每条新定弦都配自证测试**：断言它的空弦 MIDI 严格等于「正调基础上对指定弦 ±1 半音」，
  音名数组同步断言。写错一个音（方向 / 弦序 / 漏一个）测试立刻红 —— 落实 overview
  「8 种能自证」里「数据自证」这一条，也回应了代码注释「定弦错一个音比没有更糟」。
+ 未含更多「外调」（黄钟 / 碧玉 / 玉女 / 姑洗等）：它们的紧慢操作各文献口径不一，
  在没有逐条核实来源前宁可不收，避免引入错音。核实后可按同一模式直接追加。

验证：`apps/web` 下 `tuning.test.ts` + `tuner-panel.test.tsx` + `load-dialog.test.tsx`
共 83 用例全绿；`tsc --noEmit` 0 错误。

### 推送前门禁：修掉一个假绿两轮的 preflight，并拦住「推旧稿」

上一轮是**推完**跑三源断言才发现推错了。这次把同类检查前置到 push 之前，
顺手挖出一个从没生效过的检查项。

+ **假门禁（根因）**：`moonpub preflight` 的**退出码恒为 0** —— 通过 / 失败 /
  文件不存在全是 0，`--strict` 对该子命令也无效。而 `moonpub-cover-gate.py`
  第 4 项判据是 `p.returncode == 0`，所以它**永远是 ✅**。
  实测：`os-async-stop-and-go.md` 有 3 张断图、`aleo-…-zk-transaction.md` 有
  `<div>`，两篇 preflight 都报 `passed:false`，门禁却打印 `✅ preflight: passed`。
  断图最危险：`push` 上传图片时 `path.exists()` 为 false **直接跳过**，推上去就是破图，退出码 0。
+ **为什么坏了两轮没人发现**：自测的两个 runner 硬写
  `MOONPUB_GATE_SKIP_PREFLIGHT=1`，第 4 项**从未被执行过一次**。
  **没被测试的分支等于不存在。**
+ **修法**：改读 `--json` 的 `passed` 字段（JSON 解析失败再回落解析首行文本），
  自测改成「跳过与否是显式参数」，并用假二进制把 passed=true / false /
  只有 `digest_limit` 三种情形都测到。
+ **失败项分级**：`digest_limit`（源稿摘要超 120 字）降级为 warn ——
  `push` 会按字节截断到约 69 字写进 draft.json，微信端显示正常，属内容质量问题；
  `image_links` / `layout_audit` / 文件缺失 / 标题超长仍阻塞。
+ **新增 `bundle_fresh`**：`push` 只读 `<slug>.html`，不读 md，而
  `just push` / `just update-draft` 都不 render。所以 md 比 html 新 → **直接判红**，
  报错里给 `just render` 一行命令。**刻意不自动 render**：会把手工替换过的
  CDN 图链接与二维码冲回相对路径 + 200KB base64（上一轮的坑）。
+ **新增 `bundle_hygiene`**：相对路径图 / 内联 base64 > 200KB / html > 300KB。
  默认只警告，`--strict` 才阻塞 —— 存量稿的页脚二维码普遍是 base64，一上来硬拦会卡死。
+ **参数解析**：原来静默吞掉所有未知 `--flag`，`--strict` 打错字会静默失效；
  改成未知参数直接报错。
+ **附带修正 `cover_matches`**：cookie 模式下 `push` 直接找 `<slug>.cover.png`，
  **根本不读 `thumb_media_id`**，而门禁却在要求全局 thumb 指向本文 —— 结论对、依据错，
  还导致推每篇都要先切全局封面。改成按 `auth_method` 分支：cookie 只验本文封面存在，
  appsecret 保留原判据。
+ **自测 9 组 → 18 组 / 52 条断言**，全绿；**两条变异实测红**：
  判据退回 returncode → 用例 10/12 失败；新鲜度 `>` 改 `>=` → 用例 14 失败。
  （第一次跑变异时副本在 `/tmp`，`import wxlib` 失败导致全部用例崩溃，看起来像「抓到了」——
  那是假抓到；改成检测 `Traceback` 并把副本放进 `scripts/` 同目录后才成立。）
+ **新增 `scripts/audit-bundle-freshness.mjs`**：只读体检，扫三个 stage 的 md/html/media_id，
  区分 `pushed-old`（推的那一刻 html 就旧了）与 `draft-behind`（推完又改了 md）。
  首次全库结果：**94 篇 / 产物不同步 11 篇 / 草稿内容确定落后 7 篇**，
  7 篇全在 `ready/` 的历史稿（9 月那批 os-* 与读秦岭简史），**本轮不修**，只出报告。
+ **仍未做**：存量 7 篇不重推（由用户决定）；不自动 render；不改 moonpub 源码。

### 发布闸门扩到物料层：草稿箱盘清 + 两篇过线稿重推

上一轮把「拍照识别」判成结构性失效后，只改了 5 个「当前口径文件」。这次盘草稿箱才发现
**闸门根本没管待发稿** —— 机制缺口比文案缺口更值得修。

+ **根因**：`checkCopy()` 的文件白名单是写死的 5 个路径（README / overview / pitch / 定位稿 / 首页文案），
  `docs/articles/drafts/` 下的待发稿**从来没被扫过**。所以「口径改完了」只对文档成立，对未来要群发的东西不成立。
+ **盘清结果**：vault `Articles/ready/` 5 篇，4 篇过线 ——
  定位文（`100018549`）上一轮已修好；上线文整节把「拍照识别」当入口；五个月长文 4 处正文
  + 封面印着「能拍照识别 / AI 识别」；0→100 两版**光标题就过线**。
+ **闸门结构**（`scripts/lib/copy-gate.mjs`，判定逻辑独立成纯函数才能做变异验证）：
  + `HARD_RULES` H1–H12：任何位置命中即红（「拍照识别」「AI 识别准确率」等）
  + `CONTEXT_RULES` C1–C4：只在**当前段**生效，历史段放行，且带否定词表（「不能拍照识别」不算违规）
  + `FRONTMATTER_RULES` F1–F3：只扫 title / wechat_title / digest / cover_title，**永不豁免**
  + 历史段用 `historical_headings` 豁免，但标题必须**恰好出现一次**，否则报 `L1`（防止拿豁免当挡箭牌）
  + 行级豁免 `copy-allowlist.json`：`sha256(normalizeLine)` + `expires` + `maxHits`；
    孤儿 `A2` / 超限 `A3` / 过期 `A4` / 总量 8 条 `A1` / 单文件 4 条 `A5` 全判红。**本轮没用任何豁免**（`entries: []`）
  + 必填边界表述 `REQUIRED_PHRASES = ["图片录入", "逐格校正"]`，缺失报 `R1`
  + **fail-closed 台账**：`drafts/` 下每个 `.md` 必须进 `pending-copy.json`，漏一个就红
+ **接线**：`--copy-only` 进 `.github/workflows/build.yml`（CI 只有仓库侧，带 vault 会 WARN，不伪造路径）；
  本地发布前跑 `--copy-only --vault <vault>` 两侧都扫。
+ **自检**：`--self-test` 从 10 条扩到 **25 条，含 17 条变异**（每条都实测红、退出码 1），
  避免「闸门自己坏了但一直绿」。扩过程中真抓到一次：`REQUIRED_PHRASES` 改成两个词后，
  原「应放行」用例只写了一个 → 当场红，于是补了一条「只写一半边界表述须判红」的变异。
+ **反证**：拿改前的旧稿跑 → 14 处命中；改后现稿 → 0 处。证明闸门不是摆设。
+ **两篇重推**（`update-draft` 原地改需 `WECHAT_SECRET`，本机全没有 → 只能用 `push` 换号）：
  + 上线文 `100018516` → **`100018553`**（改写 11 处）
  + 五个月长文 `100018271` → **`100018557`**（改写 13 处 + 封面重做 1800×1000）
  + 两篇旧稿由 moonpub 自动删除，手机预览已发，**待后台手动群发**
+ **新的核对脚本** `scripts/verify-article-bundle.mjs`：md / html / draft.json 三源一致 + `media_id` 未变
  + 正文无内联 base64 + **无相对路径图** + CDN 图数量 + 体积上限。两篇推送后各跑一次，均 **18/18 PASS**。
  加这条的直接原因：launch 渲染后正文 226KB、6 张图变成 `fig/xxx.png` 相对路径（微信正文里就是破图）、
  页脚二维码内联成 200KB base64 —— 而 push 日志照样打印 `✓ done`。**「推成功」不等于「推的是新版」。**
+ **0→100 两版转内部复盘**：仓库 `git mv` 到 `docs/articles/internal/`，vault 两份移入 `Articles/internal/`，
  md 顶部加「内部复盘，未群发，请勿再发」+ 判定说明；drafts 下 8 个旧封面 / moonpub 临时截图一并归档为 `old-*`。
+ **仍未做**：`WECHAT_SECRET` 缺失 → `list-drafts` / `delete-draft` / `update-draft` 全跑不了，
  后台实况核不到，media_id 只能按 `.media_id` 文件推定；两条内部稿（`100017949` / `100018136`）需后台手删。

### 小程序探针：产物漂移修复 + 真机验证准备脚本化

出门第四道门（真机）之前，先修掉一个会让结论失效的问题：**探针里的 WASM 是旧二进制**。

+ **漂移事实**：探针 `wasm/taiyin_core_bg.wasm` 停在 2026-11-06 那份
  （276,675 B，`228aabb7…`），而 web 产出一周前就变成了 231,388 B（`d5db3c17…`）。
  根因是 commit `d6aebff` 改了根 `Cargo.toml` 的 release profile
  （`lto="thin"` / `strip` / `opt-level="z"`），web 产物 -16.4%，探针没跟着重建。
  **没人发现的原因有两层**：两边 9 个公开导出名完全一样（导出集对比当场失效），
  且 workflow 的 `paths` 只盯 `apps/miniprogram-wasm-probe/**`，改 `Cargo.toml` 根本不触发。
+ **重建**：`just build-wasm` 重建后仍是 `d5db3c17…`，证明「当前树 + 本机工具链」
  与 11-08 那次逐字节一致（rustc 1.98.1 / wasm-pack 0.15.0 / wasm-opt 133），
  所以只需让探针跟上。探针 wasm → 231,388 B，`workers/wasm-glue.js` 零 diff
  （web 胶水自 `3e21cc3` 未变，转换确定性）。主包体积 341.0 → 296.8 KB。
+ **防再漂移**：新增 `apps/miniprogram-wasm-probe/scripts/verify-wasm-sync.mjs`，
  判据是「三份 wasm 字节同源 + 源码与构建配置指纹」，导出集只用来抓「换了个少函数的
  二进制」——本次事故里导出集完全相同，拿它当门禁等于没有。
  指纹输入为根 `Cargo.toml` + `crates/taiyin-core/{Cargo.toml,src/**}`，
  **刻意排除 `Cargo.lock`**（近 50 次提交改了 13 次，会把服务端依赖变更算成漂移）。
  来源清单落在 `scripts/wasm-provenance.json`（不含时间戳，无变化重跑零 diff）。
+ **接线**：`verify-all.mjs` 从六项扩到**七项**（新增 `precheck-real-device.mjs` 默认模式，
  `--strict` 留给 `/tmp` 副本，因为仓库永远是 `touristappid`）；
  `miniprogram-probe.yml` 触发路径补 `apps/web/wasm/**`、`apps/web/public/wasm/**`、
  `crates/taiyin-core/**`、`Cargo.toml`；`justfile` 增 `rebuild-probe-wasm` / `verify-probe` / `probe-copy`。
+ **真机准备工作脚本化**：新增 `prepare-realdevice-copy.mjs`
  （`just probe-copy wx…`）：校验 AppID 格式、复制前在仓库里做漂移预检、
  拒绝复用旧副本、注入 appid 并改工程名避免缓存、在副本里自跑 `--strict`。
  真 AppID 只写进 `/tmp`，仓库继续保留游客号。
+ **清单口径修正**：`REAL-DEVICE-CHECKLIST.md` 第 4 项（切后台再回来）原来判「能继续点」，
  但页面只有 `onLoad`/`onUnload`、没有 `onShow` 重探测——按原文判定必然假失败。
  改为**记录现象**（结果还在吗 / 点击立刻出还是 12 秒超时 / 重新探测能否恢复），
  由这三点决定后续要不要补自动重建 Worker。回执同时新增 wasm sha、包体积、基础库版本三行。
+ **变异验证**（两条都实测红、退出码 1）：换回旧二进制 → 报「与 web 产物不同源」+
  「与来源清单不符」；只给根 `Cargo.toml` 追加一行注释 → 报「源码或构建配置变了但探针产物没重建」。
+ 仍未做：真机本身。iOS / Android 实跑、WXML 排版、包体积真机表现、性能、低版本基础库
  都需要开 GUI + 真手机，**本轮只把前面能自动化的部分做完**。

### 识别能力口径更正：从「拍照识别 ✅」降为「图片录入（受限）」

出门第三道门「真谱适用性判定」的结论比「缺照片」严重得多——**不是没验过，
是结构性失效**。全文见
[`docs/articles/material/2026-11-09-真谱适用性判定-识别结构性失效.md`](docs/articles/material/2026-11-09-真谱适用性判定-识别结构性失效.md)。

+ **生产模板索引 0 条标准完整减字**：前端静态 + 后端同源的 `template_index.json`
  257 模板 / 385 文本，全是字体 GSUB 预烘焙的复合指法符号（勾剔 / 抹勾 / 间勾…），
  没有「大九勾四」这种左指 + 徽 + 右指法 + 弦的完整减字。内置曲 27 个真实减字跑
  覆盖率闸门 **0/27** —— 连编辑器自己产出的谱字都认不出，字符串空间不相交。
+ **后端两个识别路由都已注册**（`routes.rs:194-195`），走「模板优先 + LLM 兜底」：
  模板分支用同一份索引，LLM 分支 42 条评测 exact 0% 且线上纯静态站无 key；
  `auto` 模式在 LLM 未配置时还会用模板结果兜底，绕过 `RECOGNIZE_TEMPLATE_MIN_MARGIN`
  门槛。不是 404，是两条分支都堵死。
  > 初版判定曾误写「后端无路由注册」，原因是 bash `grep` 的交替模式在本环境恒空；
  > 已用 Grep 工具复核，并在判定文档第七节显式留痕。
+ **方向 A 已量化**（新增 `tools/eval-jianzi/verify-full-jianzi.py`，`--self-test` 通过、
  可复现）：给对内容最近邻能认（15 个完整减字自检索全中，属同分布闭集自匹配，
  **不是准确率结论**）；但完整减字空间约 30 万个、索引约 1.6GB、线上一次性 fetch
  放大 1169×，全量重建不可行；噪声下置信度比命中率更早归零（noise-2% 时 margin
  仅 0.08），且静态站点匹配器无拒识门槛（白纸 / 噪点也硬返回一个减字）。
+ **本次只改口径，不碰识别逻辑 / 生产索引**：`docs/overview.md`（入口 ✅ → ⚠️ 受限、
  「识别能力（诚实版）」整节重写、缺口与排期同步、删掉「识别进小程序」排期）、
  `README.md`（slogan、功能特性、去 AI 化漂移、能力边界、部署说明）、
  `docs/pitch.md`（红线表从「没验过」升级为「已判定结构性失效」）。
  另把**线上可见文案**一起收口：`layout.tsx` 的 meta description 去掉「拍照识谱」；
  两个识别面板把「可识别完整减字」「AI 按坐标识别」改成如实说明，并重写头部错误注释
  （旧注释称「『大九勾四』这类整字都在索引里」，正是误判源头）；`jianzi-template.ts`
  类型注释把「如『大九勾四』」标为设计意图；对应测试断言同步更新。
  历史文章与评估 harness 里的实测数字一律保留 —— 它们是当时的工程记录，不是宣传口径。
+ 已群发的公众号旧文按此前决定不修改；后续对外文案一律不把识别当卖点。

### 群发前口径复核：待群发定位文与新判定冲突（同日补）

方向 C 改完仓库口径后复核草稿箱物料，发现 **待手动群发**的定位文
（`docs/articles/drafts/03-太音到底是什么-…`）仍在把已证伪的「拍照认谱」写成核心入口，
并写「拿一张真谱验识别准确率是接下来最该补的证据」。全文见
[`docs/articles/material/2026-11-09-群发前口径复核-草稿箱定位文与新判定冲突.md`](docs/articles/material/2026-11-09-群发前口径复核-草稿箱定位文与新判定冲突.md)。

+ **更正一处理解过度**：11-08 用户拍板「线上文不改了」只针对**已群发旧文的两处数字瑕疵**
  （且写明「此事关闭」），上一轮被扩大成「两篇公众号文一律不许动」，导致没去查待群发稿。
+ 本地源稿改到 **v1.2**：门槛句 / 三条入口第 1 条 /「数字与诚实」整段 / 下一步第 2 条
  共 4 处当前能力陈述，改为「键盘打谱 + 简谱翻译为主，图片录入仅作干净电子谱面辅助且须逐格校正」；
  历史过程记录（第二版被否的介绍词）与技术复盘文 `drafts/01`、`drafts/02` 一律不动。
+ **`scripts/verify-publish.mjs` 新增「对外口径无超线表述」**：扫 5 个当前有效口径文件
  × 6 条禁用短语，注释行豁免（保留误判史），不扫红线表 / 历史引用 / 待拍板物料以免恒红；
  `--offline` 也跑，`--self-test` 6/6 → 10/10（含 5 条变异）。另做独立变异：往 README
  注入「拍照识谱」后闸门 EXIT=1 并精确报出文件名，随即还原。
+ **微信草稿箱正文已按 v1.2 重推**（群发仍要你在后台点）。
+ **同日追补**：核到公众号版正文另有本机源稿 vault
  `ObsidianMain/Articles/ready/taiyin-what-is-it.md`（149 行），草稿一直是
  `moonpub render + push` 从它重推的（11-08 重推过两次）——故「无后台写权限、
  只能给清单」是第三处过度判断，已在复核报告第七节显式留痕。
  vault 源稿**已同步到 v1.2**（6 处，改前备份 + 逐处命中断言 + 旧口径零残留）；
  复核报告新增「可直接粘贴替换清单」：6 处按公众号版逐字给「搜 → 换成」，
  替换文本为**纯文本**（后台富文本粘 markdown 会露出星号）、只换最小片段以保留加粗，
  第 3 条改用短定位词（原句中段加粗，跨格式查找不稳）。
  清单经脚本校验：6 个搜索词旧稿各命中 1 次、替换文本与 v1.2 源稿一致、过程记录保留。
+ **重推已执行（用户「继续」按推荐方向）**：最终草稿 `media_id 100018549`，旧稿
  `100018522` 与中间稿 `100018541` / `100018545` 均由 moonpub 自动删除；手机预览已发
  （ret=0，接收人 `qpj4812701762`），原创 / 赞赏 / 留言 / 创作来源全部落库；封面闸门通过、
  cover-audit 已归位。最终 md / html / draft.json **三源口径一致**（旧说法零残留、
  两张 CDN 图片完好、无内嵌 base64）。**仍未群发**。
  执行中实测三个坑并修正，全部写进复核报告**第八节**：
  ① `push` 实际吃 `html` 链路而非 `draft.json`（`just polish` 会从 html 重建 draft.json，
  只打补丁到 draft.json 会被冲回旧口径，第一次推的 100018541 因此仍是旧文）→ 改为以 md
  为唯一权威源重新 render，推送前后各核对一次三源；
  ② `render` 把「入阁二维码」内联成 200KB base64 → 换回旧稿已上传的微信 CDN URL；
  ③ 直连 `moonpub push` 时 cwd 不在 vault 根 → 读不到 `.moonpub/preview_to`，预览静默跳过
  → 在 vault 根运行并显式带 `WECHAT_PREVIEW_TO`。
  教训固化为纪律：「push 输出全绿」不等于「推的是新版」。

## [0.40.3] - 2026-11-08

### 补上 CI 连红四轮的漏网之鱼：识别面板把「试听」整个藏了

查首访修复的部署状态时发现，`build` workflow **从 11-07 傍晚起连续 4 次 run 一直是红的**
（`a1fb6c98` / `7dd9fa6f` / `645d2609` / `b9fd0bc`，全是同一条断言），而 Pages 部署
每次都 success，所以四轮都没人看见。挂的不是新代码，是一条旧断言：

> `jianzi-recognizer.test.tsx` 找不到「暂无法推算音高」。CI 全量 80 个测试文件，
> 79 passed / 1 failed，失败点始终只有一个。

**根因**（0.39.x 散音解析修复留下的尾巴）：`parseJianziText("散勾")` 以前会返回一个
「缺弦序的半残对象」，修好后 `isComplete` 不过、直接返回 `null`——这是对的，半残对象
曾经让识别面板误算成功、播放却静默。但组件里试听按钮和音高说明都挂在 `state &&` 上，
于是现在变成了：**字明明认出来了，按钮凭空消失，页面上连一句解释都没有**。
测试写的还是旧行为（期望有 `state`、只是算不出频率），所以从那天起一直红。

**修法**（按「解释 > 静默」的原则，不是把断言改松）：

+ 抽 `canListen = freq != null && 简谱 != null`，按钮 disabled、音高说明、合成三处共用
  一个判据，消掉「按钮能点、下面却写着算不出音高」的自相矛盾。
+ 用 `currentText`（校正值优先，其次识别值）判断当前有没有字：**有字但拼不成谱字**
  时保留一个灰掉的「试听」，并写明「还拼不成可弹的谱字，请补全弦序、徽位」；
  校正框清空时仍完全不显示（原有用例守住）。
+ 试听频率复用组件里算好的 `previewFreq`，不再重复调一次。

**验证**：该组件 13/13、tsc 0、ESLint 0；做过变异验证——把按钮条件改回 `state &&`
断言立刻变红，证明修复确实被覆盖，不是恒真断言。

**流程教训**：push 后只盯部署成功会漏掉并行的 `build`。以后每次推送都查
「触发了的 workflow 全绿」，不能只看 Pages。

**同日补：把「出门前检查」收成一道闸门**（`scripts/verify-publish.mjs`）。
这些检查以前全是手工做（核 CI、测两个链接、真浏览器点一遍首访），靠人记得做——
四连红就是这么漏出来的。现在一条命令核完：

| 档位 | 查什么 |
| --- | --- |
| 默认 | 本地已推远程 / 工作区干净 / **当前提交触发的所有 CI 全绿** / Pages + Vercel 都是 200 且是新门面 / 两站点 description 同源 |
| `--browser` | 再加真浏览器：介绍区在、点「先听一首」后 AudioContext running、播放键变「停止」 |
| `--offline` / `--self-test` | 只跑本地项 / 闸门自身的变异验证（旧门面、单个 failure 必须判红） |

环境坑已固化进脚本：自动剔除指向沙箱代理端口 50218 的代理变量（否则直连 502），
Vercel 用 `VERCEL_PROXY` 走本机 Clash。用法同步进 `CLAUDE.md` 的 Definition of Done。

顺带核过一件虚惊：Pages 与 Vercel 的 chunk 文件名不同（`0ij~qv7a4d5.a.js` vs
`096mzmmoqscqv.js`），一度怀疑 Vercel 停在旧版。真浏览器实测两边**行为完全一致**
（新版标题 / 介绍区 / 点一下出声 / 按钮变停止 / 零报错），
差异只是两个平台各自构建，turbopack hash 对构建环境敏感，不是版本落后。

## [0.40.2] - 2026-11-08

### 首访断点：「先听一首」原来只给看，不给听

文章马上要群发，会有陌生人点进来。把新访客路径当真人点了一遍（本地 dev + GitHub Pages + Vercel 三环境），
三处部署都是新版、介绍区可见、零 console 错误；但抓到一个 0.40.0 自己埋的断点：

> 按钮写「**先听一首**《沧海一声笑》」，点完只把谱摆出来——播放键还停在「播放」，
> 没有一声响。名字承诺「听」，动作只给「看」。新访客最该被说服的那一秒（点一下就听见琴声）丢了。

**修法**：载入示例后自动出声，且不把练琴偏好带进演示场景。

+ `handleLoadExample` 改为返回「是否真的换了谱」，只有成功才置自动起播标记；
  被「未保存」确认拦下、或下拉选示例，都不会莫名其妙自己响。
+ 自动起播放在**下一次渲染**的 effect 里（`play()` 闭包吃当前 `score`，点按钮时空谱还没换掉），
  `ref` 只传一次话，之后打字、切定弦都不会再自己播。
+ **直接调 `play()` 不走 `handlePlay()`**：后者默认联动节拍器（`linkMetronome=true`），
  一点「先听一首」会谱也响、拍子也响——那是练琴，不是给新访客听一首曲子。
+ `useScorePlayer.play()` 补一层 `AudioContext` 缺失防御：无音频设备、老 WebView、jsdom
  都安静跳过，不再抛 `ReferenceError` 把「看一眼示例」这种最轻的动作带崩。

**验证**（这次刻意三层都走）：

| 层 | 结果 |
| --- | --- |
| 真浏览器（默认 autoplay 策略，不绕过后门） | AudioContext 创建 1 次且 `state=running`、**8 个音源实际排程**、按钮变「停止播放」、节拍器没响、零页面错误 |
| 单测 | page 8/8、panels 4/4、interactions 77/77、player 13/13 = **102 全绿**；ESLint 0、tsc 0 |
| 变异验证 | 摘掉 `void play()` → 「真的起播」立刻红；摘掉 `AudioContext` guard → 「静默跳过」立刻红（两条断言都不是恒真） |

**环境坑两则**：① dev server 的 Turbopack 会因沙箱 broker `EPIPE` 静默服务旧编译，
改完代码浏览器里看着「没生效」时先重启 dev server 再怀疑逻辑；② 本机 `forks` 池四个 worker
全部启动超时（240s），改用 `--pool=vmThreads` **单文件逐个跑**（组合跑会跨文件泄漏 `vi.mock`）。

## [0.40.1] - 2026-11-08

### 出门前两道闸门：真机预检 + 真谱适用性判定

上轮把文章推到草稿箱后，剩两件「待拍板」的事各自缺人 / 缺素材。这轮把**不等人也能做的部分**做完，
并纠正了一个错误估计。

**一、真谱验证不是「拿张照片跑一遍」**

+ 实测 `template_match.py robust`（42 条，seed=42）：none / shift / blur / scale 全部 100%，
  noise-1 / noise-2 为 97.6%。但这批样本全是**同一字体渲染后加扰动**，训练=测试分布——
  证明的是抗轻扰动，**不是跨分布泛化**。
+ 现用识别是闭集最近邻，模板库实测 **257 模板 / 385 规范减字文本**。真实老谱的异体字、
  别本刻工根本不在库内，方法上必然认不出，且 margin 不会提示「没见过」。
  **库外字占比就是准确率天花板**，跑再多照片也改不了。
+ 新增 `tools/eval-jianzi/verify-real-score.py`：把「模板库覆盖率 / 天花板」列为第一指标，
  支持 `--vocab-only`（不用照片，有字表就能算上限）、`--self-test`（变异验证）、`--report`。
+ 新增 `annotations/real_score_template.json`（真谱标注模板：来源 / 拍摄条件 / 退化类型 / 谁核真值）。
+ `tools/eval-jianzi/README.md` 补「真谱怎么验」章节，原「⏳ 手写/扫描件真图」条目改写。
+ 验证：self-test 通过；模板 2 条 100%；42 条同分布全量 100%；`--vocab-only` 正确跳过计分。
+ ⚠️ 环境坑：系统 `python3` 无 numpy，必须用 `~/.workbuddy/binaries/python/envs/default/bin/python`。

**二、小程序真机前的静态预检**

+ 新增 `apps/miniprogram-wasm-probe/scripts/precheck-real-device.mjs`：查 AppID / 主包体积 /
  WASM 合法性 / workers 声明 / 基础库版本 / 页面四件套。默认模式 WARN 不阻塞（仓库态游客号是
  刻意保留的），`--strict` 把游客号判 FAIL 退出 1，供真机出发前跑。
+ 实测：主包 335.8 KB（排除 .workbuddy + scripts）、WASM 270.2 KB（magic `0061736d`）、
  默认 `PASS 5 / WARN 2 / FAIL 0`，`--strict` `FAIL 1`。六个校验器 `verify-all.mjs` 全绿（6/6）。
+ 新增 `REAL-DEVICE-CHECKLIST.md`：可直接转发给动手的人，含 5 项手机验收表、结果回执、常见坑。

**三、口径同步**

+ `overview.md`：识别能力节补闭集边界；缺口 #3 与计划表删掉「拿张真谱跑一遍 / 2 天」的低估；
  三句结论改为「判定真谱适用性」；版本 0.40.1。
+ `pitch.md` 红线新增一条：不许说「拍照就能认老谱 / 拿张真谱跑一遍就验证了」。
+ 已推草稿箱的文章**本轮未改未重推**：原句「真实老谱一次都没验过」仍属实，是认知加深不是事实错误，
  不再打扰第三次手机预览。

## [0.40.0] - 2026-11-08

### 定位定稿「古琴打谱工具」+ 首页自介绍

产品做了近一年却说不清「这是什么」。对照「AI 释谱」想明白：**用行话命名，名字本身就是解释**——
我们的行话是「打谱」（把减字谱变成能弹的音乐，行话「小曲打三月，大曲打三年」）。

**对外口径定稿**：太音 = 古琴打谱工具。像「AI 释谱」帮你读懂谱那样，太音帮你把谱弹出来。
（释谱的终点是看懂，打谱的终点是弹出。）文案迭代与推翻过程记在
`docs/articles/material/2026-11-07-命名记从AI传习到打谱工具.md`，唯一定位文本是 `docs/overview.md`。

+ **门面改名**：页面标题/副标题、metadata、PWA name、README、CLAUDE.md、CONTRIBUTING.md
  全部从「AI 传习 / 智能拼装」改为「古琴打谱」；「AI 驱动」角标撤下（超口径）→「免安装」。
+ **首页新增「太音是什么」介绍区**（只在空谱时出现，开始打谱后收起）：
  一句话定位 + 三类入口（你还不会弹/你会弹想打谱/你已经在学，对齐 competitive-analysis 16.4）
  + 「先听一首」直接载入示例、「直接开始打谱」跳键盘。
+ **识别按钮去 AI 化**：「＋ 用 AI 识别减字图片」→「＋ 识别减字图片」（识别主路径是模板匹配，
  AI 只做候选择优兜底，按钮文案不说 AI）。

验证：page.test.tsx 7/7、page-panels.test.tsx 4/4、page-interactions.test.tsx 77/77
（`--pool=forks --no-file-parallelism`；vmThreads 兼容池会跨文件泄漏 `@/lib/api` mock，别用它跑组合）。

## [0.39.9] - 2026-11-06

### 修 Vercel 部署彻底跑通：提交预编译 WASM + 纯前端导出

Vercel 对 `apps/web` 子项目是**稀疏检出**：只拉 `apps/web`，仓库根的 `scripts/`、`crates/`
（WASM 源码）都不在构建环境。因此 `bash scripts/build-static.sh`（需现编 WASM）在 Vercel 上
必然 127 失败——`scripts/` 与 `crates/` 根本不在。

改为：把预编译好的 taiyin-core WASM 产物提交进仓库（`.gitignore` 加白名单例外，原 `*.wasm`
全局忽略与两个 wasm 目录内层 `*` 忽略均已处理），Vercel 构建命令改为纯 `pnpm build`
（只跑 `next build` 静态导出，WASM 用仓库里现成的）。首构建从「装 Rust 3–5 分钟」降到约 1 分钟。

+ `apps/web/wasm/`（JS glue + d.ts）供 `@/wasm/` 动态导入打包；
+ `apps/web/public/wasm/`（.wasm 二进制）运行时从 `/wasm/` 静态拉取。
+ `apps/web/vercel.json` buildCommand → `pnpm build`。
+ GitHub Pages 同样受益：CI 直接 `pnpm --filter web build`，用提交的 WASM，不再依赖构建机现编。

> 更新 WASM：本地 `bash scripts/build-static.sh` 重生成后 `git add -f apps/web/wasm apps/web/public/wasm` 提交。

## [0.39.7] - 2026-11-06

### 修 Vercel 部署 basePath 双保险

`next.config.ts` 的 `BASE_PATH` 原先只靠 `BASE_PATH` 环境变量决定，未注入时退回 `/taiyin-guqin`
子路径。Vercel 站挂在根域名，若配置文件里的 `BASE_PATH=""` 未被可靠注入，所有静态资源会去请求
`/taiyin-guqin/_next/...` 而 404、整页打不开。

改为：检测到 Vercel 自动注入的 `VERCEL` 变量时强制根路径 `""`，GitHub Pages（无 `VERCEL` 变量）
仍退回 `/taiyin-guqin` 子路径。无论 `vercel.json` 的空串 env 是否生效，Vercel 部署都正确。

## [0.39.6] - 2026-11-06

### 修 Vercel monorepo 导入：单项目只部署前端

用户的 Vercel 导入页把仓库识别成 monorepo（检测到 `apps/web` 前端、`crates/taiyin-server`
Rust 后端、根目录 Container 三应用），根目录提示需 `vercel.json` 走 Services 多服务部署——
但那会试图部署后端/容器，不符合「只部署纯前端静态站」目标。

+ **`scripts/build-static.sh` 开头加「回到仓库根」**：`cd "$(git rev-parse --show-toplevel || pwd)"`，
  无论 Vercel/Netlify 从哪个子目录调用，后续相对路径都成立（原来假设在仓库根跑）。
+ **新增 `apps/web/vercel.json`**：适配 Vercel 单项目导入 `apps/web`（项目根即 `apps/web`），
  `buildCommand=bash scripts/build-static.sh`、`outputDirectory=dist`、env `BASE_PATH=""` /
  `PNPM_VERSION=11` / SPA 兜底。仓库根 `vercel.json` 保留供「根目录项目」用，两份对应各自项目根。
+ **`docs/免费部署.md` Vercel 步骤改写**：明确点 `apps/web` 的「Import single project →」，
  不要选根目录 Services；并说明现在有两份 `vercel.json`。

验证：构建脚本本地端到端跑通（WASM 编译+导出 dist）；GitHub Pages CI 上一轮已证 `dist` 为真实
产物目录（线上站 200 实测）。

## [0.39.5] - 2026-11-06

### 抽出自包含静态构建脚本，Vercel / Netlify 免费托管开箱即用

上一轮 `vercel.json` / `netlify.toml` 的构建命令只跑了 `cargo install wasm-pack`，
没装 Rust 工具链本身——在 Vercel / Netlify 构建机上会直接失败（它们默认不带 Rust）。
本版把构建抽成与 GitHub Pages 完全同款的脚本，三平台共用：

+ **新增 `scripts/build-static.sh`**：自动装 Rust（rustup，若缺失）+ wasm-pack（若缺失）
  → 编译 `taiyin-core` WASM → 拷进 `apps/web` → `next build` 静态导出到 `apps/web/dist`。
  工具链已存在时跳过安装步骤，幂等可重跑。
+ **重写 `vercel.json` / `netlify.toml`** 引用该脚本，`BASE_PATH=""` 走根路径；并加 SPA
  兜底（Vercel `rewrites` / Netlify `[[redirects]]` 指向 `index.html`），未知路径回退首页、
  已有静态资源优先，深链接刷新不 404。
+ 平台接线只需三处：`installCommand=pnpm install --frozen-lockfile --ignore-scripts`、
  `buildCommand=bash scripts/build-static.sh`、`outputDirectory=apps/web/dist`。

## [0.39.4] - 2026-11-05

### 免费托管就绪：默认进纯前端模式，站能真正用起来

上一轮把仓库变量 `TAIYIN_API_URL` 设成了指向那台暂时连不上的死后端，导致线上识别
走不通（503）。本版让「免费 + 真能用」成为默认：

+ **删除死后端变量** `TAIYIN_API_URL`：推送后 GitHub Pages 自动进入 `browser-only`
  模式——减字识别（模板匹配）、播放、WAV/PNG/SVG 导出、本地曲谱**全在浏览器跑，
  零后端、零成本**。等后端就绪，在 Settings → Variables 设回地址、重跑 `pages.yml`
  即可切回连后端。
+ **`BASE_PATH` 改由环境变量驱动**（`next.config.ts`）：GitHub Pages 子路径
  `/taiyin-guqin` 为默认，`pages.yml` 显式传入；Vercel / Netlify 部署时设空串走根路径。
  一处定义、三处引用（路由前缀 / 静态资源前缀 / 运行时 WASM 路径），解决之前「换平台
  就得改代码重提 PR」的问题。
+ **新增 `vercel.json` 与 `netlify.toml`**：两个免费托管平台开箱即用配置，构建期
  自动编译 WASM + 静态导出到 `apps/web/dist`，`BASE_PATH` 置空走根路径。

## [0.39.3] - 2026-11-05

### 整页识别搬进浏览器：纯静态站也能认电子谱面

静态站（无后端 LLM）原整页识别会因后端 503 直接废掉。本版把后端
`sheet_segment` 的「投影切分 + 间隙容忍 + 逐格模板匹配」整条链路移植成浏览器内
纯 TS（`lib/jianzi-sheet-segment.ts`，与 Rust 逐行等价），前端
`JianziSheetRecognizer` 在 `browserOnly` 模式下改走本机切分+匹配：零后端、瞬时、
免费，且单字识别已有的模板索引（213 复合减字 + 55 部件）直接复用。

+ **修正单字识别误导文案**：旧面板称「本机模板只认单个部件、索引里没有整字」——
  不实。索引含本项目字体渲染的完整减字（电子谱面/清晰截图可识别），已改为如实
  说明；拍照、手写、扫描件仍不支持，引导用「连打」录入。
+ **新增 `jianzi-sheet-segment.test.ts`**：切分投影（2×3 网格 / 字内通道桥接 /
  全白页 / 尺寸不符抛错）+ 端到端回环（放大反相合成整页认回原名），5 项全过。
+ 后端整页识别（LLM 路径）保持不变；两条路径边界在组件文档注释里写清。

## [0.39.2] - 2026-11-05

### 上线冲刺包：一条命令部署，验收 24 项全过

「差一台服务器」变成「差三件小事，然后一条命令」。新增
`scripts/deploy-to-server.sh`（在能免密 SSH 到服务器的机器上跑）：

```bash
bash scripts/deploy-to-server.sh ubuntu@服务器 taiyin.qintopia.cn
```

一条命令替手册第 1～5 节：SSH / DNS 预检（公钥没配会直接告诉你怎么加）→ 生成强口令写
`/opt/taiyin/.env`（不回显）→ 起库起后端 → 接入机器上已有的 nginx / caddy 并自动签
HTTPS 证书 → 跑 `verify-deployed.sh` 线上验收 → 设 `TAIYIN_API_URL` 让全站默认连后端。
幂等可重跑，`--dry-run` 先看计划。

+ **国内网络兜底**（实测坐实）：国内服务器连不上 docker.io / ghcr.io（TLS 超时）。
  脚本自动改走「能上网的机器代拉 linux/amd64 镜像 → docker save → scp → 服务器
  docker load」，注册表可达就直拉、不可达也不卡死。
+ **全文档实测演练**：一次性 Linux 虚机（amd64 Ubuntu + Docker）从裸机跑到验收——
  兜底路径如期命中，部署后 `verify-deployed.sh` **24 项全过**（含管理员重置：改密即踢
  旧会话、旧口令登不进、新口令能进）。
+ 文档修正两处失真：①ghcr 镜像**已公开**（匿名探测 manifest 200），手册「镜像是私有的」
  改掉；②「对公众开放还差一台长期服务器」改为「差 SSH 公钥授权 + 一条 DNS 记录」，
  并把三件事的清单写进手册第 0 节。

## [0.39.1] - 2026-11-05

### 识别提示词去坍缩：治得了说谎，治不了不识字

评测实锤旧提示词里的示例减字会被视觉模型当模板背出来（42 条 30+ 条坍缩成
「散挑一」）。这版重写四个 `build_recognize_*` 提示词：删光完整谱字示例、
按真实布局教模型逐象限观察、明令「看不清输出 null 不许猜」，并用单测钉死
（示例塞回提示词必红，变异验证过）。

同渠道同 42 条 A/B：exact 仍 **0.0%**（识别本身救不了，坐实「通用视觉模型
不能当准确率来源」），但失败从「自信地错」变成「承认看不清」（detection_rate
97.6% → 38.1%，其余是诚实 null），残余非空预测仍有约 15 条掉回散+勾/挑+数字
旧模板。**保留新提示词**：错的谱字会真流进用户曲谱，null 只是走人工。
识别入口继续关着；评测台账见 `tools/eval-jianzi/README.md`。

## [0.39.0] - 2026-11-05

### 自助找回口令：邮件一次性令牌，v1.0 第 4 条打勾

0.38.0 的管理员重置把「忘口令 = 废号」堵上了，但人一多管理员就是瓶颈。
这版把正路补上：页面点「忘了口令？」→ 注册邮箱收一次性重置链接 → 设新口令。

+ **两步接口**：`POST /api/v1/auth/forgot-password`（202，永远同一响应——
  注册过 / 没注册过都一样，防账号枚举）→ 邮件里带 `{APP_BASE_URL}/?reset_token=...`；
  `POST /api/v1/auth/reset-password` 凭令牌设新口令。
+ **令牌三条规矩**：30 分钟过期、**一次有效**（用过即废，邮件可能被转发给旁人）、
  库里只存 sha256 散列（拖库拿不到能用的令牌）。重新申请找回时旧令牌一并作废。
  无效 / 过期 / 已用回同一句「链接无效或已过期」——不给「猜对没有」的预言机。
+ **改密与踢会话、废令牌同一事务**（与 0.38.0 同一把尺子）；口令太短被拒时
  **不烧令牌**——用户改个口令重来即可，不该逼他重新收信。
+ **邮件通道可插拔**（`src/mailer.rs`）：配 `SMTP_HOST/SMTP_USERNAME/SMTP_PASSWORD/MAIL_FROM`
  即真发信（lettre + rustls，465 隐式 TLS / 其余 STARTTLS）；不配则降级为日志模式
  并大声警告——生产不配 SMTP 就等于找回没通。发信失败不影响 202 响应
  （报错等于告诉旁人「这邮箱注册过」），只记日志。
+ **测试**（`tests/password_reset_flow.rs` 8 项，连真 Postgres）：防枚举（响应逐字段一致）、
  信里链接真能改口令、两个旧会话都要踢、令牌单次有效、过期拒绝、
  短口令不烧令牌、旧令牌随新申请作废、乱令牌 400。
  变异验证两处：删「标记已用」→ 单次有效用例转红；删「踢会话」→ 会话用例转红。
+ **界面**：登录表单加「忘了口令？」；邮件链接 `?reset_token=` 直达重置表单
  （不逼用户抄令牌）；文案改「口令忘了点『忘了口令？』自助找回；收不到信再找管理员重置」。
+ **验收脚本第 10 节** +3 项（未注册 202 / 注册过 202 / 乱令牌 400，共 21 项）；
  手册补 SMTP_* 与 APP_BASE_URL 环境变量表；v1.0 清单第 4 条 ✅
  （代码备齐，生产启用需配 SMTP）。管理端重置降级为运维兜底，接口不变。

## [0.38.0] - 2026-11-04

### 密码找回（过渡版）：管理员一条请求重置，不再手进数据库

v1.0 验收清单第 4 条从 ❌ 变 ⚠️。自助找回仍缺邮件通道，但「忘口令 = 废号」
这个洞先堵上：管理员调 `POST /api/v1/admin/users/reset-password`
（`x-admin-token` 鉴权），给指定邮箱换新口令——

+ **两种给法**：`new_password` 管理员自己指定（不回显，免得明文又抄进聊天记录）；
  不传则服务端生成 12 位一次性口令（字母表去掉 `0/O/1/l/I`，好念），
  在响应里回显**一次**（只存 Argon2 散列，过了这村没这店）。
+ **改密即吊销该用户全部会话**，与改密同一事务提交：重置的语义就是
  「从现在起只有新口令算数」，不踢会话的话偷到旧登录态的人照样能进。
+ 邮箱写错 404（管理端要能分辨「没这个账号」）、新口令不足 8 位 400 且原口令不动、
  未配 `ADMIN_TOKEN` 整个管理端 503 的默认值不变。

+ **测试钉死三条不会报错、只会悄悄失效的规矩**（`tests/admin_reset.rs` 6 项）：
  改密必须踢全部会话（两个旧会话都要死）、没配口令接口是关着的、
  生成的一次性口令必须真的能登录（生成出来登不进去比没这功能更糟）。
  变异验证：删掉踢会话那一步，2 个用例如期转红。
+ **界面如实改口**：「暂不支持找回口令——口令请自己记牢」→
  「没有自助找回——真忘了请联系管理员重置」，不假装有自助、也不再让人以为只能认栽。
+ **验收脚本加重置口令检查**（`verify-deployed.sh` 第 9 节）：无管理凭证必须被拒；
  另带 `ADMIN_TOKEN=...` 跑完整链路 4 项（旧口令登不进 / 新口令能登 / 旧会话失效）。
+ 手册「管理端」一节补两条 curl 命令，「不做什么」一节删掉「只能改数据库」的旧说法。

## [0.37.2] - 2026-11-04

### AI 识别准确率评测：补上 v1.0 验收要的那个数字

用 `tools/eval-jianzi/` 的 42 条字体真值集对线上识别链路跑了一轮完整评测
（`LLM_API_STYLE=openai` + DeepSeek `deepseek-flash`，`RECOGNIZE_MODE=llm` 强制走视觉模型）：

| 指标 | 纯 AI（llm） | 出厂默认（auto，模板优先） |
| --- | --- | --- |
| exact_match | **0.0%**（0/42） | **100%**（42/42） |
| mean_cer | 1.167 | 0.000 |
| component F1 | 12.9% | 100% |
| 置信度 0.8–1.0 桶 | 12 条，exact 仍 0% | 42 条全对 |

失败模式与 10-30 基线一致（**模板坍缩**：不同图给同一个「散挑一」——在背提示词
示例，不是读字形）。同期排查三条渠道全不可用（chshapi TLS 被掐 / livecool 账号停用 /
token-plan key 失效），可下结论：**不是某家模型差，是手头没有一家视觉模型认得减字谱**。
对外开识别之前，v1.0 验收清单的「准确率有一个明确数字」这条现在有了——数字是 0%，
也照实写进评测 README 的基线表。

+ **`score.py` 对 429 退避重试（8 次）**：模板匹配毫秒级返回，整批评测会以远超产品默认
  限流（每 IP 每秒 2 次）的速率打后端，此前半路整批死掉。
+ **部署编排接线识别渠道**：compose 传 `LLM_API_STYLE` / `OPENAI_*` / `RECOGNIZE_MODE`；
  `.env.example` 写明「模型必须支持看图，`deepseek-v4-pro` 只看文本——选错不报错，
  只会得到空识别」；手册变量表补这三行。

## [0.37.1] - 2026-11-04

### 上线验收从「人肉点」变成两条命令，并修掉一个替用户吹牛的状态

真浏览器里走完一遍「陌生人拿到链接 → 连后端 → 注册 → 发布 → 收藏 → 刷新」，
9 项全过；顺手揪出并修掉三处：

+ **「已发布（公开）」是个谎**：只要连上后端就显示，哪怕这首谱一次都没发出去。
  现在分成两态——没发过说「存即公开」（并说明保存即公开，先确认可公开），
  真进了社区共享池才说「已发布（公开）」。原来那条测试断言的正是这句谎话，一并改掉。
+ **验收脚本的 TLS 检查在没设代理的机器上必然假红**：`openssl s_client` 在非交互脚本里
  会一直等 stdin，且不读 `http_proxy`；改用 curl 的 `%{ssl_verify_result}`，
  顺带能分清「证书不对」「DNS 不通」「443 没开」三种情况的修法。
+ **新增 `scripts/e2e-community.mjs`**：真浏览器版的琴友路径验收（9 项），
  与只发 curl 的 `verify-deployed.sh`（17 项）分工，不合并——按钮点不动、
  混合内容被拦这类问题后者一条都测不出来。

## [0.37.0] - 2026-11-04

### 合句：分句练完，得把句子接回去

三版下来，练琴的循环是「拆句 → 慢练 → 提速」，但拆开练的人有个共同的毛病：
**一句一句都会，连起来就乱**。原因很具体——单句慢练的区间首尾都被切掉了，
「上一句收尾 → 下一句起手」那一下，在单句练习里永远不会出现。分句是为了拆开，
拆完必须合回去；不然气口这道坎永远没练过。

+ **「2+3 连着」**：练过的那一句旁边多一个次要按钮，把这一句和相邻那句连着走两遍。
  两遍而不是三遍：合练不是记肌肉，是确认「收尾之后手还找得到下一句的起手」——
  一遍跨过气口，一遍确认不是碰巧；再往下是重复单句已经练过的东西。
+ **往后接，末句往前接**：有下一句就往后接（跨的是这一句和下一句之间的气口）；
  末句没有下一句，就往前接上一句，跨的仍是它前面那个气口。只有一句时不给——
  那时「合」只是重复，不叫合练。
+ **档位取两句里更慢的那句**：快的那句等一等，慢的那句不追。只要有一句还没到
  这个速度，跨气口时就必然赶或者拖，那时练的已经不是连接，而是补救。
  没练过的那句按手边选的档位算，不会比手选的更快。
+ **两句都点亮**：合练时句子条上区间的两句一起高亮——只亮头一句，
  用户会以为后一句没放出来。
+ **合练不虚报成绩**：靠两件事实，不是一个 if。① 档位取更慢那句，所以它永远
  不高于任一句的已有成绩，`recordTempo` 的「只升不降」在这里天然写不进东西；
  ② 记的是**实际走的那一档**，不是手边拨到的档。

### 顺手修掉一个会撒谎的地方

**练到一半把档位拨高，走完会记成新档位。** 档位在播放中是可以拨的（拨了不打断
这一遍），但通关判定读的是手边那个 `practiceTempo`——于是「0.6× 走完」被写成
「1× 走完」，句子上立刻多出一根朱砂横线。现在记的是这一遍**实际用的**档位
（`practicePlay.tempo`）。这原本就存在于 0.36.0，只是没人拨过。

### 测试

+ `joinRange` 5 例：往后接、末句往前接、只有一句/空谱/越界一律 null、
  合练遍数比单句少。
+ `joinTempo` 2 例：取更慢那句（两个方向都试）、没练过按手选档位。
+ 句子条 6 例：练过才给合练、没走完一遍不给、正在练时不给、
  合练时报两句一共多少位置与实际档位且两句都点亮、末句标签说的是前一句、
  点合练不触发单句开练。
+ 页面级 3 例：合练区间从第一句起点到第二句终点、状态行说两句、
  合练走完不记账（且拨高档位也不改写原成绩）、练到一半拨高档位仍记实际那一档。
+ 变异验证：把 `joinTempo` 的 `Math.min` 改成 `Math.max`，两个用例转红；
  把 `usedTempo` 改回 `practiceTempo`，两个用例转红。

## [0.36.0] - 2026-11-04

### 练到原速：预备拍、等距提速、每句记住你练到哪儿

上一版能点一句慢练三遍了，但三遍走完就断了：想再快一点，得自己去拨倍速、
再点一次句子；第二天打开，昨天练到多快也不知道，又从最慢一档重新试。
练琴的循环本来是「慢到能弹对 → 快一档 → 再快一档 → 到原速」，断在任何一步，
慢练就只是一次性体验。

+ **起手先空两拍**：之前点下去就响，第一遍永远慌慌张张追上去，练的其实是反应。
  两拍而不是一拍——**单独一声听不出速度**，你分不清它是「这一拍」还是无关响动；
  第二拍一落节奏才立起来，重音落在入拍前一拍，正好是落手的那一下。
  整首播放不加预备拍：那是「我要听这首」，不需要起手时间。
+ **档位改成等距 0.1**（0.5 → 1，原来只有 0.6 / 0.75）：老师傅调速度就一句
  「再快十个数」。档位等距，`再快一档` 才永远指同一件事；0.75 那种插值看着合理，
  却让「再快一档」有时 +0.1、有时 +0.15，按两次就不知道自己在哪一档。
+ **三遍走完才记账**：`useScorePlayer` 新增 `onPracticeEnd`，只在**完整走完最后一遍**
  时回调——手动按停、中途换谱、被卸载都不算。「练完了」和「我走了」是两件事，
  差一个字，「这一句已过原速」就成了一句谎话。
+ **每句记住最好成绩，只升不降**：存在本机，键里带社区 id / 曲名 / 音数，
  句的键带起止与音数——谱面一改，旧成绩自动作废，宁可当没练过，
  也不留一个「已过原速」挂在别的句上。今天手冷没走到 0.8× 不会抹掉昨天的 0.8×：
  它回答的是「我最多练到多快」，不是「我今天怎么样」。
+ **界面给一个唯一的下一步**：练完三遍，状态行直接写「第 2 句练到 0.8×，
  再快一档 0.9×」并给出按钮；到了原速就说「已到原速」，换「接着练第 1 句」；
  全曲都过了就直说，不再给一个没处去的按钮。句子按钮下方一条 3px 横线标进度
  （朱砂 = 已过原速，浅金 = 练过没到），右边给总账「已过 2/6」。
+ **新起一句回到 0.6×**：生地方不能拿已经练熟的速度去试。

### 测试

+ 播放器新增 4 例：两声预备在入拍之前且第一个音整整晚两拍、整首播放不留预备拍、
  走完最后一遍才回调、整首播放与手动停止都不回调。
+ `practice-progress` 12 例：档位等距、下一档从「第一个更大的」算起（旧数据 0.75 跳 0.8
  而不是退回 0.7）、1× 才算到原速、吸附、谱身份、读写与坏数据降级、
  只升不降（没变时返回同一个对象）、过关计数、下一句。
+ 句子条 15 例：六个档位都在、点一句带上当前档位、已过原速的标记与总账、
  0.8× 时直说成绩与下一档、`再快一档` 从记录往上加（不跟着手滑拨低的档位倒退）、
  到原速换「接着练第 N 句」且从 0.6× 起、全过时不再给按钮、点开就停不冒成绩。
+ 页面级 2 例：走完三遍真的写进 localStorage 并标「已过原速」；中途按停一个字都不写。

## [0.35.0] - 2026-11-04

### 逐句慢练：把「先慢练这句」从一句好听的话变成能按的按钮

上一版在界面上写了「第 3 句最赶，先慢练这句」，然后没有任何办法慢练某一句——
只有一根整首播放的按钮和一根全局 BPM 滑杆。整首放慢会把已经会的地方也拖一遍，
对练琴的人毫无用处：他要练的永远是**那一句**。

+ **句界只算一次、只存一处**：新导出 `split_phrases_to_json`，规则仍然只在
  `jianpu.rs` 的 `phrase_ranges`。原本 `starts_phrase`、`phrases` 统计、
  `path_stats` 的散音串归零三处各判一次「两拍」，这次一并收敛到 `is_breath_after`；
  前端不再抄阈值——抄了就会各自漂：谱面分 5 句、编排按 4 句算，用户点「第 3 句」
  练到别处，而且没有任何地方会报错。
+ **播放器支持练习区间**：`play(start, { endIndex, repeat, tempo })`，只排程区间内
  的音（区间外的一律不排，否则慢练时会听见下一句漏进来），倍率直接缩放 `beatMs`，
  每遍之间**空一拍**。那一拍不是装饰：慢练时手要落在下一遍的第一个音上，
  中间没有间隔，第二遍永远是抢出来的，练完回原速还是那个毛病。
+ **界面上多一条句子条**：两句以上才出现（整段一句的短曲给一排单按钮是噪声），
  点一句 = 按当前倍率连弹三遍，正在练的那一句再点一下就停；标题里直接写
  「第 3 句 · 6 个位置 · 0.6× 约 6.7 秒」。慢练会**先停节拍器**——它按原速走，
  一边踩刹车一边踩油门只会把人带回原速。
+ **遍数是 3，不是无限**：一遍听清、两遍跟手、三遍才记住；再多该练琴的人自己按停止，
  程序替他决定还要练多久，他会在第四遍开始走神然后以为是自己不行。
+ **不猜边界**：切句失败（WASM 未就绪、旧产物没有该导出）时安静地不显示分句，
  其余功能照旧；谱面一改，旧句界立刻作废——宁可这一瞬不画线，也不画一条错的。

### 测试

+ Rust 新增 3 例：切句基本边界（空输入 / 单音 / 曲首 / 收尾封口）、阈值卡在 16
  （附点四分不分、二分分、气口落在末音后不造空句）、**切句与编排的分句必须完全一致**。
+ WASM 契约（`scripts/verify-wasm.mjs`，跑真产物不打桩）：句界正确、空输入给空句表、
  不给时值不切、阈值行为，以及「`split_phrases_to_json` 与 `arrange_...` 的 `phrases`
  是同一组数字」。
+ 前端新增 18 例：`noteUnits` 五种时值 + 附点、句内拍数统计（含越界）、
  `useScorePhrases` 三态（成功 / 谱面变更后旧句界立即作废 / 失败安静降级）、
  时长口径、播放器练习区间（只排区间、按遍数重复、0.5× 时高亮晚一倍、
  每遍之间空一拍且遍数递增、非法区间一律不播）、句子条（一句时不渲染、
  点击开练 / 再点停、换倍速不打断、标题里的秒数）、桥接层 `splitPhrases` 三个分支。

## [0.34.0] - 2026-11-04

### 分句编排：气口之后重新起手，长曲逐句报账

上一版把整段简谱当**一条**路径求最优。长曲上这个假设是错的：谱上两个音之间
只要有一个音放足两拍，弹的人就一定会抬手换气，前后两句之间**没有手位传承**。
硬接过去的后果不是「排得更好」，而是 DP 为了一个不存在的约束，把整句往不合适
的徽位上拽——代价付了，人却不领情。

+ **气口判据**：前一个音留了**两拍及以上**（二分 / 附点二分 / 全音符）即为气口，
  下一个音起新句。取两拍而不是一拍半：附点四分（12）常是句中的伸展，手不一定离开；
  两拍（16）才是真正的呼吸。两个阈值各管一件事（`SLOW_NOTE_UNITS` 管「手有没有时间」，
  `PHRASE_BREATH_UNITS` 管「手是不是已经离开」），**故意不合并**——合并后调一处，
  另一处会跟着漂。
+ **气口处重新起手**：不接上一句的转移代价，连续散音串长归零。
  整段最优因此退化成**逐句最优**（不是逐音最优——句内的取舍一分没少）。
+ **回溯要能跨气口**：气口那一行的回溯指针是 `None`，照旧 `break` 会让前面几句
  静默变成「没有落点」，谱面上一片空。改为「遇到 `None` 就去上一句的末行另取最小值」。
  这条已做变异验证：改回 `break` 立刻红（前 5 个音全是 `None`）。
+ **逐句报账**：`Arrangement.phrases` 给出每句的 `start` / `end` / 音数 / 活动量，
  界面上在音符列表里画出「第 N 句」分隔线，并标出该句换弦数与快句换手。
  文案只说一件事：`全曲 5 句，第 3 句最赶（快句里换手 2 次），先慢练这句`
  ——按**单个指标**排序（快句换手次数），不引入抽象总分。
+ **向后兼容**：不给时值的调用方（老接口）一律没有气口，结果与 0.33.0 完全一致；
  旧版 wasm 没有 `phrases` 字段时前端补空数组（不画分隔线），不报错。

### 测试

+ Rust 新增 4 例：切句阈值（两拍分、一拍半不分）、气口处散音串重新起算
  （5 个散音中间一口气 → 最长 3 而非 5）、每句都排满（回溯跨气口）、
  分句是真独立（后一句的落点与单独排时逐音相同，总代价等于两段之和）。
+ **变异验证**：① 回溯遇 `None` 直接 `break` → 「每句都排满」红；
  ② 去掉 DP 的 `if !new_phrase` 守卫 → 「分句是真独立」红（总代价 611 vs 551）。
+ 前端：`phrases` 透传与旧产物补空；`describePhrases` 一句闭嘴 / 挑最赶的一句 /
  没有赶的地方就不冤枉人；组件按休止符对齐分隔线（输入里带 `0` 时数行号，
  少算一个休止符就会把「第 2 句」标在上一句尾音上）。

## [0.33.0] - 2026-11-04

### 内容治理：举报记录 + 管理员下架（**不做自动下架**）

配额挡的是「量」，挡不住「内容烂」。这一版补上内容治理的最小闭环：

+ **举报必须登录**，`POST /api/v1/scores/{id}/report`。
  理由不是「要阻碍举报」，而是：本机凭证是**能改删曲谱的凭据**，
  为一条举报记录把它存进另一张表，等于自己扩大泄露面；账号 id 既不是秘密，
  又能天然去重与追责。同一人重复举报用主键 `(user_id, score_id)` 去重，幂等返回
  `reported:false`，刷不动数字。举报自己的谱直接 400（想删请用删除）。
+ **下架必须由管理员执行**，`POST /api/v1/admin/scores/{id}/hide`（`restore` 反向）。
  **刻意不做「够 N 人举报就自动下架」**：注册不验证邮箱，一个人三分钟能开三个号，
  自动下架等于给任何人一个「三小号删掉任意好谱」的开关。误杀一首认真打的谱，
  比晚删一天垃圾谱严重得多。
+ **下架是真的下架**：公开列表与 `x-total-count` 同时排除，外人拿 id 直接访问 404
  （只从列表消失等于没下架，分享链接照样能打开）。但**谱主与管理员仍可读**——
  谱主要知道发生了什么、才有机会改好再申请恢复；管理员要读内容才能判断该不该恢复。
+ 管理端 `GET /api/v1/admin/reported` 按举报人数倒序（最多 100 条），
  带 `reports_count` 与 `hidden_at`，已处理的也在列表里，避免重复处理。
+ 口令比较用**常数时间**实现；`ADMIN_TOKEN` 未配置时管理端整体 503（不是 404），
  并按「空串等于没配」处理——`-e ADMIN_TOKEN=` 是很容易发生的手滑，
  若当成「口令是空串」，任何人带个空头就能进管理端。

### 测试

+ Rust `moderation.rs`（5 例）：未登录举报 401、重复举报去重且库里只一行、举报自己的谱 400、
  下架后列表与总数同时消失且外人 404 / 谱主仍可读 / 恢复后复原、管理端未配置 503 与口令错误 401、
  被举报列表按人数倒序。
+ **变异验证**：把「总数」那条 SQL 的 `hidden_at IS NULL` 去掉后用例立刻红
  （总数 1 而列表 0）——列表与计数是两条独立语句，最容易只改一条。
+ 前端：举报旗标只在「给了回调且不是我的谱」时出现；点击不触发加载（`stopPropagation`，
  否则点举报会顺带覆盖编辑区）；`api.reportScore` 的 URL / 方法与 401 文案透传。
+ `scripts/smoke-backend.sh` 增加治理全链路（举报去重 → 下架 → 列表消失 → 外人 404 →
  谱主可见 → 恢复），手册与脚本一起被 CI 验证。

## [0.32.0] - 2026-11-04

### 发布配额：从「限速」补上「限量」

限流管的是**速率**，管不住**存量**。`WRITE_RATE_PER_SECOND=1` 意味着「每秒最多一首」，
而不是「最多一首」——一秒发一首、连发两天，社区列表照样被灌满。
这一版补上配额这道闸门：

+ **每账号默认 100 首、每台未登录设备默认 30 首**，超出返回 **409**，
  文案直接告诉人怎么解开（「删掉几首旧谱就能继续」）——这是唯一一条用户自己就能解除的限制。
  措辞用「已有」而非「已发布」：这个端点在界面上就是「保存」，保存即入库、也就会出现在社区列表里。
+ **未登录额度更低是刻意的**：本机凭证清了缓存就能换一个，给一样的额度等于对脚本完全无效；
  但也不能太低（刚上手还没决定注册的人，发二三十首都正常）。
+ **账号额度把「这台设备之前匿名发的谱」也算进去**。漏掉这条的症状极其隐蔽：
  匿名发满 → 注册 → 再发，额度凭空翻倍，闸门形同虚设。数行条件是**一条** SQL 里的
  `owner_user_id = $1 OR (owner_user_id IS NULL AND owner_token = $2)`，不是两条分开的路径。
+ **被数到的集合必须是「这个身份删得掉的集合」的子集**。否则额度用满后连自己腾地方都做不到，
  配额就变成了封号。
+ **检查与插入同处一个事务，并按身份加 `pg_advisory_xact_lock`**。
  「先 count 再 insert」在串行下永远正确，并发下 8 个请求会同时数到 `limit - 1` 然后一起插进去。
  锁的粒度是**身份**而非全表：两个用户发谱互不阻塞。
+ 配额设成 `0` 是保留的**应急开关**：出事时把发布入口关掉，不用改代码、不用回滚。

### 测试

+ 未登录额度用满即拦、**删掉一首额度立刻回来**（若删了不回来，等于发满即封号）。
+ 账号额度把匿名老谱算进去（防「登录刷新额度」）。
+ 配额按身份隔离：一个人发满，别人照发不误。
+ **并发用例**：8 个请求抢 3 个额度，成功数必须正好 3、库里行数也必须正好 3。
  已做变异验证——拿掉建议锁后同一用例会红（实测 5 个请求发了进去），
  证明它钉的是锁本身，而不是碰巧通过。

## [0.31.0] - 2026-11-04

### 智能编排不再把长句排成一串空弦

正调七根空弦恰好是 `5 6 1 2 3 5 6`——五声音阶旋律写成简谱后，**每个音都能在空弦上找到**。
只按「单音舒适度」评分，`5 6 1 2 3 5 6` 会被整句排成散音：音高全对，听着却像在干敲七根弦，
没有走手的连贯，也没有吟猱的余地。这是编排器最容易犯、又最难被发现的毛病：
谱面每个字都成立，问题要到弹的时候才暴露。

+ **编排状态多一维「连续散音进度」**（0 / 1 / 2 封顶）。这不是相邻两音的性质，
  只看转移算不出来，必须把「已经连了几个」带在状态里，Viterbi 才能认出长串。
+ **第三个散音起，每多一个加 26 的「没走手」费**。门槛落在连续五个：
  换一个泛音实测多花约 67（单音舒适度差 31 + 两端各一次技法切换 36），
  5 个散音罚 3 × 26 = 78 > 67，断得动；4 个只罚 52，动不了。
  罚值取 24~30 结果完全一样，这个平台区是故意选的——参数稍有调整，
  编排不会在「断」与「不断」之间突然翻面。
+ **只断一次，不把整句泛音化**。7 个全散音的音阶断成 4 + 2：再断一次只省 52 < 67，
  DP 自己会停手。最终只把**一个**音改走泛音，其余六个仍是散音。
+ `PathStats` 新增 `longest_open_run`（最长连续散音个数）。界面文案据此多说一句
  「最长一串散音从 7 个缩到 4 个」——而且只在它真的变短时才算作改善，
  与「少几次换弦」同一套诚实标准。
+ 贪心基线（测试里的对照组）同步计入这笔罚费：两条路径必须用同一把尺子量，
  否则「编排不比贪心差」就成了空话。

### 测试

+ `arrange_breaks_long_open_string_run`：七个全空弦的音阶必须被断开，且恰好只改一个音。
+ `arrange_keeps_short_open_string_run`：四个连续散音保持原样，不为走手硬换泛音。
+ `path_stats_reports_longest_open_run`：串长按音数算，不按转移数算（三个散音只有两次转移）。
+ 前端：断开散音连缀时单独成句并给出前后长度；没变短时一个字都不提。

## [0.30.0] - 2026-11-04

### 社区曲谱列表支持「关键词搜索 + 定弦过滤」

原来社区列表只能按时间 / 热度排，曲一多想找「某首」或「某位打谱人的谱」只能肉眼翻——
而社区的价值恰恰在于「琴友之间能互相发现」。列表接口现在支持服务端过滤：

+ `GET /api/v1/scores` 新增两个查询参数：
  + `q`：同时匹配**曲名与署名**（ILIKE，大小写不敏感）。空 / 纯空白视为「不给」。
  + `tuning`：只留等于该定弦的谱；**非法值直接 400** 而非静默忽略——
    否则「我以为筛了其实没筛」比不提供筛选更让人困惑。
+ 过滤安全性：拼接进 SQL 的只是**占位符 `$1` / `$2`**，关键词与定弦值全部走 `bind`，
  用户传的任意字符串进不了语句（与排序子句同样的纪律——不把输入当 SQL 片段拼）。
+ `x-total-count` 跟随过滤走：搜「张」回来 2 首，总数头也报 2，不会还是全库总数。
+ 前端社区 tab 接入：搜索框旁新增**定弦下拉**（全部 / 正调 / 蕤宾 / 慢角）。输入与切换都走
  300ms 防抖后带 `q` + `tuning` 重新拉第一页，**整列顺序一致**（翻页、切排序都跟着同一组过滤，
  不会翻到第二页过滤悄悄失效）。本机 tab 没有「全库按定弦筛」的概念，不显示该下拉。
+ 纯前端模式（无后端）：本地存储不记署名，关键词只匹配曲名；定弦过滤按本地字段筛，
  与服务端语义尽量一致。

### 测试

+ Rust：`search_scores` 集成测试——关键词同时命中标题与署名；定弦过滤只留匹配项；
  非法定弦返回 400；过滤后总数正确；空关键词等同于不过滤。
+ 前端：`listScoresPage` 的 `q` / `tuning` 正确进 URL（`new URL(...).searchParams` 校验，
  含中文编码）；不传时不污染 URL；社区 tab 显示定弦下拉且含三种定弦；切换定弦 / 输入
  经防抖后回调 `onCommunityFilterChange(query, tuning)`；未接入时不显示下拉。

## [0.29.0] - 2026-11-04

### 社区曲谱列表支持「按热度排序」

社区列表原来只能按更新时间倒序。谱一多，新手想找「大家都在弹什么」得翻半天——
而收藏数恰恰就是社区用脚投票出来的热度信号，之前它只在收藏表里躺着，列表完全没用上。

+ `scores` 新增 `favorites_count BIGINT NOT NULL DEFAULT 0`（迁移 `007`），
  并对已有数据回填历史收藏数。
+ 收藏 / 取消收藏时**在同一条 SQL 里**维护这个计数器：
  用 CTE 把「本次到底插没插 / 删没删」记下来，再按实际增量去改计数。
  `ON CONFLICT DO NOTHING` 命中时不插、计数 +0，幂等性天然成立，重复点击不会把计数撑大；
  取消时 `GREATEST(0, …)` 兜底，并发竞态下也不会变负。
+ 列表接口 `GET /api/v1/scores` 新增 `sort` 参数：`recent`（默认，按更新时间）/
  `popular`（按 `favorites_count DESC, updated_at DESC`）。只认这两个值，其它一律当 `recent`——
  排序子句无法参数化，但值由 Rust 选中写死常量后再拼进 SQL，用户传的任意字符串进不了语句。
+ 列表项带 `favorites_count` 字段，前端在每行显示 `♥N` 热度徽标（旧后端不返回时安全跳过）。
+ 前端社区 tab 加「最新 / 最热」切换：点「最热」不是在前端把已加载的几页重排
  （那排不出藏在后面的热门谱），而是带 `sort=popular` 重新拉第一页，翻页也跟着用同一个 `sort`，
  整列顺序一致。纯前端模式无后端、本地不追踪收藏数，热度排序退化为按更新时间。

### 测试

+ Rust：收藏 / 取消正确维护 `favorites_count`（重复收藏不撑大、取消归零）；
  `sort=popular` 时列表按收藏数降序、并列按更新时间，且列表项带 `favorites_count` 字段。
+ 前端：`listScoresPage` 的 `sort=popular` 进 URL、`recent` 不污染 URL；
  社区 tab 显示排序切换、点「最热」回调 `popular`、非社区 tab 不显示；
  列表项带收藏数时显示 `♥` 徽标。

## [0.28.0] - 2026-11-04

### 指法编排补上「时间」维度

原来的代价表对所有相邻音一视同仁：**二分音符之后的换把**与**十六分连奏里的换把**
记一样的价。这等于假设每个音都一样赶，而古琴上「来不来得及换把」几乎完全由
前一个音的时值决定——八分连八分时手只能就近落指，一个二分音符按住两拍则足够
整只手从三徽走到十徽。

后果是系统性的：编排为了避开一次「其实来得及」的换把，会让前后好几个音都待在
别扭的位置上；反过来，快句里的换把只被记了轻描淡写的分，排出来的指法在手上根本来不及。

+ `JianpuNote` 新增 `duration_units`（1/8 拍为单位，四分 = 8），缺省按四分音符处理。
  没带时值的老调用方结果**完全不变**（有测试钉住：不给时值 ≡ 全四分）。
+ 转移代价按前一个音的时值缩放：八分及更短 ×1.5（时间紧），二分及更长 ×0.6（有气口），
  四分 ×1.0。倍率放在**最后**乘——换弦、挪徽、抬手落指都在这段时间里完成，没有哪一项能免票。
+ `PathStats` 新增 `rushed_moves`（急处换手）：前一个音是八分或更短，手却要换弦或挪位。
  它比「换弦次数」更贴近琴人的抱怨——换三次弦落在长音之间叫从容，落在十六分连奏里叫弹不出来。
+ 界面文案先说这一项：「快句里少 N 次换手」。如果为了这个把总换手数换多了，
  **也要说出来**（「换手总数多 N 次，但都落在来得及的地方」）——取舍是对的，
  但用户数着列表里的换弦次数会发现对不上，不说就成了另一种撒谎。
+ 前端解析器导出 `noteUnits()`，把 `Duration + 附点` 换算成 1/8 拍。时值表只有一份，
  不在前端再抄一遍（抄了就会有两份不一致的定义，而且没人会发现）。
+ `arrangeJianpuSequence` 对返回的 stats 做缺字段补齐（`normalizeStats`）：
  wasm 产物在浏览器里带缓存，用户可能拿到「有编排、没有 `rushed_moves`」的旧文件，
  少一个字段会让差值变成 `NaN`，文案静默退化成一串空话。

### 测试

+ Rust：时值进代价表（八分连奏总代价 ≠ 全音符）、不给时值 ≡ 全四分、
  `rushed_moves` 按「换弦 / 同弦整手挪位 / 原地重弹」三种情形分别计数、
  转移代价随时值单调变化（短 → 贵，长 → 便宜）。
+ 前端：`noteUnits` 的八度换算（全 / 二分 / 四分 / 八分 / 十六分 / 附点 / 延音线）、
  `duration_units` 一路送到 Rust 的 JSON 断言、文案的三种情形
  （只说减了的、急处优先、变多时如实说明）。

## [0.27.0] - 2026-11-03

### 新增：收藏夹——社区里第一件「跟着人走」的事

社区此前只有「列表 + 按曲名搜索」。谱一多，找到一首好谱之后下次还得重新翻：
搜索要记得标题，翻页要记得大概位置。收藏给的是一条稳定的短列表，
也是注册账号之后第一个能立刻感受到的好处——而不只是「换设备还能改删自己的谱」。

+ `PUT / DELETE /api/v1/scores/{id}/favorite`、`GET /api/v1/favorites`、
  `GET /api/v1/favorites/ids`；收藏列表按**收藏时间**倒序（用户心里的顺序是
  「我什么时候收的」，不是「作者什么时候改的」），分页并带 `x-total-count`。
+ **必须有账号**：本机凭证是「这台设备的钥匙」，清个缓存收藏就全丢，与收藏的语义
  正好相反。所以四条接口没登录一律 401，错误信息要说明原因——只写「未授权」，
  用户会以为登录过期，重新登录一遍再试还是失败。
+ 两个外键都 `ON DELETE CASCADE`：谱被删、账号被删，收藏行跟着走。少了级联，
  收藏列表会留下点开就 404 的死行，总数还一直偏大（「已显示 3 / 4 首」却只翻得出 3 首）。
+ 幂等：重复收藏 `ON CONFLICT DO NOTHING`、重复取消直接 `DELETE`，
  都返回成功。双击、网络重试不会看到「已经收藏过了」这种让人困惑的报错。
+ 界面：加载框新增「我的收藏」tab（**只在真收过谱时出现**，一打开就落在空列表上
  比没有这个 tab 更让人困惑）；每行一颗星，未收藏 `☆`、已收藏 `★`。
  点星 `stopPropagation`——没拦住会顺带载入这首谱并覆盖编辑区。
  未登录不画星：收藏接口必然 401，画一个点了就报错的按钮，比不画更让人怀疑功能坏了。
+ 删谱时本地收藏 id 同步剔除（服务端已级联），否则同一次会话里星标还亮着，点开却没有内容。

### 顺带修掉一个真 bug：翻页按钮点了没反应

写收藏翻页的测试时发现：`openLoadDialog` 把 `onLoadMore` 写进 tab 对象时，回调闭包
捕获的是**那一次渲染**的 `loadTabs`——而它当时还是空的。于是点「加载更多」会
`find` 不到 tab、直接 return，按钮看着能点、点了什么都不发生。**社区曲谱的翻页也一样**，
只是谱少时不翻页，一直没暴露。

+ 改成用 `loadTabsRef` 读当前值，回调不再被首次渲染的旧状态钉住。
+ 补了两条回归测试：社区 51 首翻到第二页、收藏两首续取第二页。

### 测试

+ 服务端 6 例：三处接口都要求登录且错误信息能指路；收藏往返幂等（重复收藏不产生
  重复行、重复取消不报错）；A 的收藏不出现在 B 的列表里；收藏不存在的谱 404
  （放行的话界面会显示「已收藏」但列表里永远没有它）；删谱后收藏行级联消失；
  分页按收藏时间倒序、越界页仍给总数。
+ 前端 12 例：收藏接口带 Bearer、`PUT`/`DELETE` 同路径；`ids` 字段缺失退化为空数组；
  星标三态（未登录不画、实心星点出「取消」、空心星点出「收藏」），且点星不触发加载；
  登录且有收藏 → 默认落在收藏 tab、取消后该行立刻消失；收藏为空时不摆空 tab；
  收藏接口挂了不影响打开列表；两条翻页回归。
+ 自测脚本补收藏链路（未登录 401 → 登录收藏 → 列表可见 → 取消幂等），
  CI 的 Runbook Smoke 会一直盯着这条。

## [0.26.0] - 2026-11-03

### 加固：发布必须带身份（不再产生「无主谱」）

以前 `POST /api/v1/scores` 不带任何凭证也放行。这留下两类死数据：**无主谱**——
它谁也不属于，服务端会拒绝任何人改删，只能管理员进数据库手工清理。一次脚本灌库
就能造出几百行这种「看得见、清不掉」的记录，事后清理的成本远高于事前拦一下。

+ 现在发布必须有**至少一条腿**：登录态（`Authorization: Bearer`）或本机凭证
  （`x-owner-token`），两者都没有一律 401，并在错误信息里说清怎么补。
+ 浏览器端无感：`getOwnerToken()` 首次调用就生成并持久化凭证，用户不会看到这个 401。
+ 已经存在的历史无主谱不受影响（仍然谁也改不了），照旧由管理员清理。

### 加固：发布端点独立限流

发布是全站唯一「一个请求换一行数据」的写口。此前它只受全局限流（按 IP 2/s、突发 60），
一台机器循环 POST 就能在十几秒内把社区列表刷成垃圾场——正常用户翻十页看不到一首人写的谱。

+ 新增 `WRITE_RATE_PER_SECOND` / `WRITE_RATE_BURST`（默认 1/s、突发 10），
  只挂在 `POST /api/v1/scores` 上。
+ **挂载顺序是有讲究的**：`post(create).route_layer(...).get(list)`。
  `route_layer` 只覆盖当前已注册的 method，反过来写会把列表读取一起关进限流池，
  表现是「翻页翻到一半 429」，而且日志里看不出是谁的锅。
+ 与认证限流同样**不开** `use_headers()`：两层都写字头会互相覆盖，
  响应里写着「上限 200」可实际第 9 次就被挡，数字自相矛盾比没有数字更让人困惑。

### 测试

+ `create_score` 的 401 与错误信息（要能指路，不能只说「没权限」）。
+ 发布限流三条断言：突发额度内放行 → 用完后 429 → **换 IP 立刻恢复**，
  外加「限流期间列表读取仍 200」。测试复用同一个 router，否则每次新建 `app()`
  都会重置计数桶，测试永远绿却什么都没验到。
+ 线上自测脚本同步改为「无身份发布 → 401」，CI 的 Runbook Smoke 会继续盯着这条。

## [0.25.0] - 2026-11-03

### 加固：认证端点独立限流——挡住「拿登录接口当 CPU 放大器」

上线前最容易漏掉的一类风险：**正常功能被当成攻击面**。口令散列是刻意做慢的
（Argon2id 每次数百毫秒），而注册 / 登录此前只有全局限流兜着。全局限流管的是
「整体别把服务刷垮」，管不住这一条——攻击者在全局突发窗口里连发几十个注册请求，
单核 VPS 的 CPU 就被占满，正常用户全部超时。普通请求几十毫秒，这个接口几百毫秒，
同样一份带宽能造成的伤害差三个数量级。

+ 新增认证专用限流 `AUTH_RATE_PER_SECOND` / `AUTH_RATE_BURST`（默认 2/s、突发 8），
  与全局限流**叠加**，两者都要过。顺带让在线撞库变得不划算。
+ **`/auth/me` 刻意不在这一组里**：它是只读的、没有散列开销，却是前端每次打开
  页面校验登录态要走的接口。一旦被限流，前端会把它当成「会话失效」而清掉登录态——
  用户会莫名其妙被登出，这比被刷几次糟得多。

### 改进：429 现在说人话

限流层返回的是**纯文本**，不是项目的 JSON 错误体，前端解析必然失败、退化成
英文 `statusText`——用户看到 "Too Many Requests"，既不知道原因也不知道要等多久，
只会立刻再点一次。

+ CORS 显式暴露 `retry-after` / `x-ratelimit-*`（不暴露的话浏览器会把它们藏起来）。
+ 前端 429 统一翻成「操作太频繁，请 N 秒后再试」，秒数向上取整
  （提示「等 0 秒」比不提示更让人困惑）。

### 改进：社区列表分页

`GET /api/v1/scores` 此前一次性返回全表。谱少时看不出问题，攒到几百首就是
「打开加载框卡住、滚不动」，而且每次都要重传整个库。

+ 支持 `?limit=&offset=`：默认 50 条，单页硬上限 200（没有上限，
  `?limit=1000000` 就是一条把库拖出来的捷径）；负 offset 夹到 0。
+ 总数走响应头 `x-total-count`。**越界页也照给**——前端靠它区分「翻过头了」
  和「库真的空了」。用 `count(*) OVER ()` 做不到这点（越界时一行都不返回，总数一起丢）。
+ 前端底部显示「已显示 N / 总数」与「加载更多」；搜索时明说
  「只在已加载的 N 首里查」——分页之后本地过滤范围变了，不说明的话
  「搜不到」会被理解成「社区没有这首谱」。
+ **`listScores()` 保持「取全量」语义**（内部按页取完）：迁移去重、判断
  「这首发过没有」都不能只看第一页，少看一条就是一条脏数据。

### 一个自己挖的坑（已填）

最初还加了 `WRITE_RATE_*` 想给发布 / 改 / 删单独限流，后来发现 axum 里
同一路径不能跨 router 分组挂 `route_layer`（`/api/v1/scores` 的 GET 与 POST 同路径，
`/api/v1/scores/{id}` 的 GET 与 PUT/DELETE 同路径），这组配置**挂不上去**。
于是删掉了——留着就是「配置项写了但没接线」，正是本轮要修的那类事故。

写入端点的防滥用下一步应走「发布必须带身份（登录态或本机凭证）」，
而不是靠 per-IP 限流（对分布式灌数据本来就无效）。已在 README 记为待办方向。

### 测试

+ 服务端 +2 集成测试：认证限流**在自己的锁上**被触发（把全局放到 1000/s 仍能看到 429，
  才证明不是被全局顺带挡住）、`/auth/me` 不与登录共用限流。
  前者还断言「第一次请求必须真的走到处理器」——否则「出现 429」可能只是路由写错了。
+ 服务端 +1 分页测试：默认页大小、上下限夹紧、负数 offset 不报错、相邻页不重复、
  **越界页仍带总数**。断言刻意写成「无论库里有多少条都成立」，不绑绝对条数。
+ 前端 +4：429 的三种提示分支 + `ApiError.status` 可区分；+2 分页（带 limit/offset、
  **缺 total 时必须是 null 而不是 0**）；+6 列表对话框分页 UI（含「老服务端不显示分页条」）。
+ 修了一个真实的向后兼容 bug：旧版服务端返回全量且无 `x-total-count` 时，
  前端循环翻页会把同一批数据重复 50 次（offset 被老服务端忽略）。现在「没有总数就停」。
+ `smoke-backend.sh` 增加分页与「限流层是否真的接上」的断言，由 CI 每次改动时复验。

## [0.24.0] - 2026-11-03

### 新增：账号体系（后端部分）——不再「清缓存就失去自己的谱」

此前所有权只有一条腿：**本机随机凭证**（`owner_token`，存在浏览器里）。
代价是清缓存 / 换设备 = 永久失去旧谱的改删权：谱还能看、能另存，但改不了删不掉。
共享池要长期可用，必须有跨设备身份。

+ **邮箱 + 口令**：Argon2id 加盐散列（同口令散列不同，拖库也拿不到彩虹表）；
  只卡长度（≥8 位），**不卡字符种类**——那是把「难记」当「安全」。
+ **会话存库而非自证式 JWT**：随机 32 字节、30 天过期、登出即删行。
  选它是因为「能吊销」比「无需查库」重要——泄露时可立刻止损。
+ **与旧凭证并存，不是替换**：老路径完全不动；登录用户发布时额外记
  `owner_user_id`，之后凭登录态即可跨设备改删。
+ **认领旧谱**（`POST /api/v1/scores/{id}/claim`）：把本机凭证发布的谱挂到账号下，
  **必须出示原凭证**——否则注册一下就能把别人的谱认领走。认领不改 `updated_at`，
  不该把旧谱顶到列表最前。
+ 登录失败不区分「邮箱不存在」与「口令不对」，返回同一句话：区分了等于帮人枚举账号。
+ **如实说明的边界**：不做邮箱验证（没有邮件通道）、不做找回口令。已在 README 与
  上线手册写明，不能让人以为注册过就等于安全托管。

服务端 +10 集成测试（真 Postgres）：注册/登录/登出/me、重复邮箱 409、
口令与邮箱错误同文案、弱口令 400、登录态发布即归属、换设备仍能改、
老凭证路径照旧可用、认领前后权限变化、认领需原凭证+登录、他人账号不能改删、
过期会话等同未登录。

### 新增：账号体系（前端接入）——上面那套能力现在看得见、点得着

后端先落地时用户完全看不见它。这一轮把入口铺到界面上：

+ **登录 / 注册**在「社区后端」设置面板里（`account-panel.tsx`）。会话存
  localStorage，与既有 `ownerToken` 并列；口令不落盘。
+ **打开页面即校验会话**：会话在服务端存库、可能过期或被别处登出。不校验的话
  界面一直显示「已登录」，用户一点保存却收到 403，完全不知道发生了什么。
  发现 401 就清掉本地登录态，界面自动回到未登录。
+ **登出必须「网络失败也照清」**：后端一挂就把用户困在已登录状态里出不来。
+ **社区列表标「我的」**：用返回的 `owner_user_id` 与登录者比对，只读 tab 里
  自己的谱仍保留删除按钮——换设备发的谱也认得出。
+ **「认领」入口**只给「本机发的、还没有账号归属」的谱。服务端要求出示原凭证，
  别人的谱点了只会 403，所以界面不该给那个按钮（本地 `myScoreIds` 可以伪造，
  不能拿它当授权依据）。
+ **载入自己账号下的谱时记为「我的」**：保存走更新而不是另建副本，
  这才是「换设备也能改」真正兑现的地方。

测试 +32：`auth.test.ts` 7（坏数据一律当未登录、隐私模式退回内存、订阅通知）、
`api-auth.test.ts` 11（**认领必须 Bearer 与原凭证同时都在**、登出失败也清本地、
401 清登录态、未登录时老路径只带本机凭证不受影响）、
`account-panel.test.tsx` 9（会话失效打开页面自动纠正）、`load-dialog.test.tsx` +5。
上线手册验收清单补账号三项，`smoke-backend.sh` 增加整条账号链路（CI 会跑）。

## [0.23.2] - 2026-11-03

### 修复与基建（让「上线手册」不是写完就过时）

本机实跑容器链验证手册时暴露两个真问题，并顺手把验证本身自动化：

+ **Dockerfile 构建基础镜像 1.85 → 1.98**。本机镜像源对 `rust:1.85-slim-bookworm`
  返回 403，且 workspace 是 edition 2024，1.85 本就悬在最低线上。改到 1.98 后
  容器内 release 编译通过，镜像 48.7MB。
+ **新增 `scripts/smoke-backend.sh`**：照手册第 2—6 节全链路自测——起 Postgres
  （数据卷 + 只绑本机）→ 起后端（验证迁移内置、启动自动建表）→ `/health` 与
  CORS 白名单 → 所有权链路（带钥匙发布 / 错钥匙 403 / 对钥匙 200 / 无主谱 403 /
  对钥匙删 200），任一步不符即非零退出；`--keep` 可保留容器手测。
+ **新增 `runbook-smoke` workflow**：改 Dockerfile / 脚本 / 手册 / 服务端源码即自动跑，
  手册从此是「一直被验证着对」，而不是「写的时候对」。首跑全绿。
+ 手册改用 `docker network`（`--link` 是 legacy），并写明有一键脚本与 CI 兜底。

## [0.23.1] - 2026-11-03

### 文档（社区后端上线操作手册）

功能已经堆得不少，但「琴友社区」这条线一直卡在同一件事上：**后端从未真正部署**，
Pages 上跑的是纯前端，对真实用户来说社区等于不存在。这次把上线本身变成可执行的事。

+ 新增 [`docs/deploy-backend-runbook.md`](docs/deploy-backend-runbook.md)：写给能登录
  服务器的人，从装 Docker、起 Postgres、构建镜像、配 HTTPS 反向代理，到前端填地址、
  验收清单、备份升级、故障排查表，每一步先讲目的再给可复制命令。
+ 手册以代码实际行为为准逐条核对过：环境变量表来自 `config.rs` / `llm.rs`，
  curl 验收示例覆盖「发布带钥匙 / 错钥匙 403 / 对钥匙 200」这条所有权链路。
+ 明确写出系统边界（无账号、清缓存即失改删权、无主谱不可改删），
  免得照着上线之后期望错位。
+ README「生产上线检查清单」链到手册。

## [0.23.0] - 2026-11-03

### 新增（智能编排：排出一条真能连起来弹的指法）

「序列翻译」此前是逐音贪心的：每个音各自挑最舒服的落点，只跟**前一个音**比远近。
它有两个治不好的毛病——第一音为了自己舒服选了散一弦，后面整句都得跟着跑；
贪心一旦拐错，后面每个音都在为这个错误买单。谱面单看每个字都有分，
连起来手在琴上东奔西跑。

这次补上打谱最难的那一环：**全局最优指法编排**（Rust · Viterbi 动态规划）。
把整句当成一条路径，求「单音舒适度 + 手位移动代价」总和最小的那条。

+ **算法在 Rust**（`taiyin-core::jianpu::arrange_sequence`），复杂度 O(n·k²)，
  一首三百音的曲子几十万次比较，毫秒级，点一下即出。
+ **转移代价按真实手感定**，不是拍脑袋调的系数：
  + 跨弦 14 分/弦，弦上挪一个整弦长 120 分——十三徽跨满约 105 分，
    与横跨七弦（98）同量级，这正是古琴的实情；
  + 同指换把 45 分：一根手指无痛覆盖不过两三个徽，超出就得整手挪位；
  + 散→按 18 分，泛↔按 36 分：轻触与按实是两套完全不同的手型；
  + 同位置原样重弹轻罚 6 分：合法（就是重弹），但多数情况该走手。
+ **散音的横向位移不算**：散音 ratio 记 0（岳山端），若照字面算
  「散一弦 → 按七徽」等于挪了半个琴身，DP 会系统性地避开所有散音起头的乐句——
  而散音恰恰是古琴最常用的音。这是纯算法视角最容易踩、也最隐蔽的坑。
+ **候选与选中项同源**：一次调用同时返回整理过的候选和选中下标，
  前端照单全收，不需要按索引去猜另一份数据（错一位就是静默换成一个别的音）。
+ **前端**：序列模式新增「智能编排」按钮。选中的候选被提到首位，其余保持
  单音评分顺序——不整体按代价重排，否则「150 分」会排在「90 分」后面，
  用户会以为排序坏了。手动改选任一候选后「已按整句连贯重排」标记消失，
  旧代价不再对应现在这组选择。
+ 「AI 优选」（走后端 LLM）保持独立：需要配置 LLM；智能编排是纯本地算法，
  永远可用、确定性、可复现，两条路互不替代。
+ **编排到底省了什么，说给人听**：面板上多一行「已编排：少 3 次换弦、
  少 2 次音色切换」。只统计琴人能直接感觉到的三件事——换弦、散/泛/按切换、
  同指挪手（整只手要动），刻意不报那个抽象总代价：涨了跌了对弹琴的人没意义。
+ **这行字不许撒谎**：只列真的减少了的项；换了落点但移动次数没变时直说
  「落点换了，手的移动次数和逐音挑选一样」；本来就最顺时说
  「这条已经是最顺的走法」。硬夸一次「已优化」，用户下次就不信这个按钮了。

### 测试

+ Rust +9 例。其中三条是真正能挡住回归的：
  + **从不劣于贪心**，并断言至少一例**严格更优**——后半句是关键，
    否则「转移代价恒为 0」「DP 退化成取第一名」这类假接线也能过；
  + **选中项音级必须等于目标音级**——防重排时下标错位，那种错会让谱面
    看起来很顺、音全错；
  + **同音反复不换弦横跳**——防 DP 只算单音代价、不算回到原位的开销。
  另有空输入、长句每音都有落点、选中恒在首位等。
+ `sequence-mode.test.tsx` +3 例：编排后用的是路径选中项而非单音第一名、
  休止符对齐（不对齐会让后面每个音左移、小节全错）、手动改选后标记消失。
+ `taiyin-wasm.test.ts` +7 例：编排透传（notes/tuning 原样送过去）、
  WASM 回 `error` 时抛出而不是把半截数据当结果、字段缺失时退回安全默认值；
  另有 `describeArrangement` 四分支——只说减少了的项、只改善音色时不提换弦、
  移动次数没变时不吹「已优化」、本来就最顺时直说。
+ `verify-wasm.mjs` +8 项真实产物契约（不经过 mock）：候选/选中长度、
  每音都有选中、选中指向首位、总代价存在、活动量三字段、
  「一致」判定的类型与行为、同音反复不换弦且如实报告「一致」。
  最后一条同时能挡住「Rust 改了但 WASM 没重编」——线上跑旧产物的经典事故。

## [0.22.0] - 2026-11-03

### 新增（自动草稿：刷新也不会白录）

上一版的「未保存保护」只能**拦**，用户点了「离开」、或在手机上被系统回收标签页，内容照样全丢。
这次补最后一层：有未保存修改时把谱写进 localStorage，下次打开提示恢复。

+ **新增 `lib/draft-store.ts`**：`readDraft` / `writeDraft` / `clearDraft` +
  `formatDraftAge`（把时间戳说成「3 分钟前」）。存储不可用（隐私模式、配额满）、
  存档 JSON 坏掉、`notes` 不是数组时一律退化成 `null`——草稿是兜底，不能让首页开不起来。
+ **自动写入**：有未保存修改时**防抖 600ms** 写一次（不是每敲一个音就写盘）。
+ **恢复提示**：下次打开若编辑区还空着，顶部出现一张纸色提示条
  「上次有未保存的草稿：《X》· N 个音 · 5 分钟前」，两个动作「恢复 / 丢弃」。
  用户一旦开始录入，提示自动消失（开始录就是选了「不恢复」），不需要额外的判断逻辑。
+ **草稿记住来源谱**：`scoreId` 一并存下，恢复后保存才会**更新原谱**而不是新建一份重名副本；
  server 模式下的本机 id（`local-xxx`）仍置 null，与载入本机谱的既有处理一致。
+ **清理时机**：保存成功、载入别的谱、载入示例、删除当前谱后都清草稿，
  避免「早就存好了还提示恢复」。
+ **分享直达优先**：URL 带 `?score=` 时不弹草稿提示，两份内容不打架。

### 测试

+ 新增 `draft-store.test.ts` 12 例：读写往返、来源谱 id、坏 JSON、`notes` 类型非法、
  未知定弦回退、缺字段的默认值、存储不可用（替换整个 `localStorage` 模拟隐私模式）、
  `formatDraftAge` 的分钟 / 小时 / 天与时间戳异常。
+ `page-interactions` +6 例：提示文案、恢复载入并还原 id、丢弃清存储、`?score=` 不弹提示、
  编辑后真的写进 localStorage、保存后清掉草稿。

## [0.21.0] - 2026-11-03

### 新增（未保存保护：别再录一半就丢）

曲谱此前只活在页面内存里——**没有自动草稿**。录了四十个音，想先看一眼示例长什么样，
从工具栏「示例」下拉点一下，整首就被替换掉了；刷新页面更是连撤销都没了。
本次补上三层保护：

+ **覆盖前确认**：载入社区 / 本机曲谱、切换示例时，若当前内容与「上次保存 / 载入」
  不一致，先 `confirm` 问一句。取消则原谱分毫不动。
+ **离开页面拦一下**：有未保存修改时挂 `beforeunload`，刷新 / 关标签页由浏览器弹标准确认框。
+ **界面可见**：标题旁亮一个朱砂色「● 未保存」，不用等到关闭页面才知道有东西要丢。

实现要点：

+ 新增 `lib/unsaved-guard.ts`：`scoreFingerprint(title, notes, tuning)` 只对**会被保存的
  内容**取指纹——忽略 `id`（React 列 key，删一列再加回内容相同不算改动），也把减字摊成
  固定顺序元组（服务器 JSON 与本地构造的键序不同，直接 `JSON.stringify` 会让刚载入的谱
  立刻被判成「已修改」）。
+ 基线在**保存成功 / 载入完成 / 删除当前谱 / 打开分享链接**时更新；未建立基线期间
  （用户还没存过任何谱）改用「谱上有没有东西」判断，因此空谱不会一开页就被当成 dirty，
  也不会因定弦从 localStorage 水合而误判。
+ 保存成功、载入完成、分享直达都会重置基线，所以这些动作之后不会重复打扰。

### 测试

+ 新增 `unsaved-guard.test.ts` 9 例：id 无关、减字键序无关、标题 / 定弦 / 歌词 / 音符顺序
  变化可检出、歌词 `undefined` 与空串等价。
+ `page-interactions` +6 例：dirty 时切换示例先确认、取消不覆盖、确认后基线更新不再重复问、
  刷新被拦、无改动不拦、保存后不再拦。
+ `save-load-toolbar` +2 例：dirty 时显示「未保存」、空谱不显示。

## [0.20.0] - 2026-11-03

### 修复（安全：知道 id 就能删别人的谱）

`/api/v1/scores` 是无账号共享池，但 `PUT` / `DELETE` 此前**完全没有所有权校验**——
而分享链接 `?score=<id>` 里正好带着 id，等于「看见链接的人都能删你的谱」。

不做账号体系（注册/登录/密码），改用**所有权凭证**：

+ **迁移 `004_add_score_owner_token.sql`**：`scores` 加 `owner_token TEXT`（可空）。
  可空表示「无主谱」（迁移前的老数据），无主谱一律拒绝改删——宁可让管理员手工清理，
  也不留一个「谁都能删」的口子。
+ **接口**：`POST /api/v1/scores` 读取 `x-owner-token` 存入；`PUT` / `DELETE` 比对，
  不符 / 缺失 / 无主一律返回 **403**（新增 `AppError::Forbidden`）。
  读接口（`GET` 列表与单条）仍完全公开。
+ **凭证绝不回传**：`Score` 的 `owner_token` 标了 `#[serde(skip_serializing)]`，
  响应里没有该字段——否则拿到响应的人就能改删。
+ **CORS**：`x-owner-token` 加进 `allow_headers`。漏了这步的表现是
  「发布能成、改删必失败」，且浏览器只报 CORS 错误，看不出真正原因。
+ **前端**：新增 `lib/owner-token.ts`——首次调用 `crypto.randomUUID()` 生成并持久化
  （隐私模式下降级为进程内凭证，并如实说明刷新后会失去改删权）；
  `createScore` / `updateScore` / `deleteScore` 自动带 `x-owner-token`。

### 新增（发布后可撤回）

+ 社区 tab 原先完全只读，导致**发布到社区就再也删不掉自己的谱**。
  现在按本机记录（`taiyin.myScoreIds`）在只读列表里给自己的谱显示删除按钮，走服务器删除；
  别人的谱依旧没有删除入口。
+ 改别人的谱遇 403 时**自动另存为新谱**并提示「这不是你发布的曲谱，已另存为新谱」，
  而不是抛一个看不懂的失败——用户的真实意图通常就是「基于它改一版」。

### 已知边界（如实说明）

这不是身份认证：凭证等于密码，拿到它就能改删；清缓存 / 换设备即失去旧谱改删权
（谱仍可读、可另存）。跨设备认领旧谱需要账号体系，不在本版范围。

### 验证

+ Rust：新增 `test_owner_token_guards_update_and_delete`（本地 Postgres 真跑）：
  公开可读、换凭证改/删 403、无凭证改 403、本人可改可删、无主谱不可被任何凭证删除、
  响应不含 `owner_token`；另加 `ensure_owner` / `read_owner_token` 单测。
  迁移 004 已在真库应用成功。
+ 前端：新增 `owner-token` 8 例；`api` 23 例（含「改 / 删都带同一份凭证」）、
  `load-dialog` 21 例（含只读 tab 里自己的谱可删）、`page-interactions` 45 例
  （含 403→另存、社区/本机删除分流）；`tsc` + `eslint --max-warnings 0` 干净。
+ README「生产上线检查清单」补第 7 条，说明凭证机制与运维边界。

## [0.19.0] - 2026-11-03

### 新增（社区作者署名）

社区里同一首曲谱常有多个打法版本，但此前只有标题，分不清「这是谁打的谱」。
减字谱的指法处理带很强的个人风格，署名既是出处，也是琴友之间认人、找同一位打谱人的唯一线索。

+ **数据层**：`scores` 表新增 `author TEXT NOT NULL DEFAULT ''`（迁移 `003_add_score_author.sql`）。
  用空串而非 NULL 表示匿名，让老数据与「发布时不填」统一成一种状态，前端判空即可。
+ **接口**：`POST/PUT /api/v1/scores` 接受 `author`（可选），单条与列表响应都带该字段；
  入库前 `trim()`，长度按**字符**计上限 40，超长返回 400。
+ **前端**：设置面板新增「我的署名」（与后端地址共用一次「保存」，存 localStorage）；
  发布到社区、批量迁移本机谱时自动带上；社区列表每条显示署名，搜索支持按署名匹配；
  分享链接打开时提示「已载入 张百忍 的《平沙落雁》」。
+ **只在首次发布写入**：`updateScore` 不发送 `author`——否则任何人打开别人的社区谱随手保存一次，
  作者就变成他了。要改署名请重新发布。

### 修复

+ `validate_title` 原本用 `title.len()`（UTF-8 **字节**数）判 200 上限，
  一个汉字占 3 字节，实际只允许 66 个汉字，与「不能超过 200 字」的提示文案不符。
  改为 `chars().count()`，英文标题行为不变。

### 验证

+ Rust：`cargo check` / `clippy -D warnings` / `fmt --check` 全过；
  新增 `validate_title`、`validate_author` 单测；`test_score_author_roundtrip`
  在本地 Postgres 上真跑（建→改署名→读回→列表→超长 400），迁移 003 已验证可应用。
+ 前端：`settings` 12 例、`api` 22 例、`backend-settings` 4 例、`load-dialog` 19 例、
  `page-interactions` 42 例全绿；`tsc --noEmit` 与 `eslint --max-warnings 0` 干净。

## [0.18.0] - 2026-11-03

### 修复（部署硬伤：distroless 镜像启动即失败）

+ `db.rs` 的数据库迁移从 `Migrator::new(Path::new(env!("CARGO_MANIFEST_DIR") + "/migrations"))`
  改为 `sqlx::migrate!("./migrations")`。
  前者是**运行时读文件系统**，而 `CARGO_MANIFEST_DIR` 是构建机绝对路径（如 `/app/crates/taiyin-server`）；
  运行镜像是 distroless，既没有该目录、也没有 shell 救场，容器连库成功后会在迁移这一步直接退出。
  改用宏后 migrations 在**编译期嵌入二进制**，运行时零文件依赖，distroless 也能正常启动。
+ `Cargo.toml` 显式加 `sqlx` 的 `macros` feature（`sqlx::migrate!` 宏依赖它，
  防止将来关闭 default features 后宏静默不可用）。

### 文档（生产上线清单）

+ README 部署章节补齐 `ALLOWED_ORIGINS`（生产必设，否则 CORS 全放开）、限流参数与
  `TRANSLATE_API_KEY` 等环境变量。
+ 新增「生产上线检查清单」：迁移已内置无需挂载 SQL、`/health` 可作存活探针、
  经 Nginx/Cloudflare 需透传 `X-Forwarded-For`（否则限流按代理 IP 计）、
  前端指后端的两种方式（构建期环境变量 / 运行时面板）、分享与社区功能依赖后端可达。

### 验证

+ `cargo check -p taiyin-server` 通过；
  `cargo clippy -p taiyin-server --all-targets -- -D warnings` 零告警。
+ 容器内实际启动由 CI 的 rust job（连 Postgres 跑迁移相关测试）与真机部署验证。

## [0.17.0] - 2026-11-03

### 新增（曲谱分享直达链接）

+ **社区谱可被链接直达**：静态导出（GitHub Pages）没有服务端路由，分享改走 URL query
  `https://<host>/taiyin-guqin/?score=<id>`。页面挂载时读 query、自动拉取该谱并载入编辑器，
  琴友点开链接即看到同一首谱。
+ 新增 `lib/share-link.ts`（纯逻辑，便于单测）：
  + `readSharedScoreId(search)`：从 query string 取 `score`，缺省/空串返回 `null`，去首尾空白。
  + `buildScoreShareUrl(id, href?)`：保留 origin 与 basePath（`/taiyin-guqin`），
    **清掉已有 query / hash** 后只留 `?score=<id>`，id 做 URL 编码。
+ `SaveLoadToolbar` 新增「分享」按钮（`onShare` / `canShare`）：仅当当前谱已发布到社区
  （server 模式且有服务器 id）时出现——本机 id 换设备打不开，不提供无效分享。
+ `page.tsx` 新增 `handleShareScore`：`navigator.clipboard.writeText` 复制链接，
  成功给中性提示「分享链接已复制」；剪贴板不可用（http / 权限被拒）退回 `prompt` 手动复制。
+ 新增中性提示通道 `infoMessage`（绿色框，4s 自动消失），与红色错误框分开，避免成功信息被误读成失败。
+ 分享链接打不开时按模式给不同提示：server 模式「分享的曲谱不存在或已删除」；
  未连后端「打开分享曲谱需要连接社区后端，请先在设置里填写后端地址」。

### 测试

+ `share-link.test.ts` +8：取 id、无参数、空/空白、混合参数去空白、保留 basePath、
  清 query/hash、URL 编码、无 href 退化相对链接。
+ `save-load-toolbar.test.tsx` +2（18 例）：`canShare` 显示并回调、未发布时不显示。
+ `page-interactions.test.tsx` +3（38 例）：`?score=` 自动加载并出现分享按钮、
  点分享写入含 `score=` 的剪贴板并提示、分享谱不存在时提示；`afterEach` 复位 URL 防串味。

## [0.16.0] - 2026-11-03

### 新增（本机 → 社区一键迁移）

+ **「一键发布本机谱到社区」入口**：连上后端时，`LoadDialog` 的「本机」tab 顶部出现迁移按钮，
  把浏览器里保存的全部曲谱批量发布到社区共享池（公开），让老用户的本地谱进入社区、
  激活此前空空如也的共享池。
+ 迁移逻辑落在 `page.tsx` 的 `handleMigrateLocalToCommunity`：先 `localListScores()` 列本机谱，
  再逐个 `localGetScore(id)` 取完整音符、`createScore(title, notes, tuning)` 发布到服务器。
+ **按曲名去重**：发布前拉一次社区列表，同名谱跳过（计入「跳过 N 首」提示），
  使重复点击幂等、不会在共享池堆出同名副本。
+ 迁移前 `confirm` 二次确认（公开发布不可逆）；browser 模式（未配置后端）点击时提示
  先到「社区后端」设置填地址。迁移中按钮禁用并显示「发布中…」，完成后刷新社区 tab
  并在按钮下方给出「已发布 N 首到社区（，跳过 M 首已存在的同名谱）」结果。

### 测试

+ `load-dialog.test.tsx` +5：迁移按钮只属于本机 tab、点击回调 `onMigrate`、`migrating` 时禁用
  并显示「发布中…」、显示 `migrateMsg`、未开启 `showMigrate` 的本机 tab 不显示按钮。
+ `page-interactions.test.tsx` +3：server 模式逐个发布本机谱、社区同名谱跳过、取消确认不发布。
  （测试里用 `vi.hoisted` 的可变 `storageMode` 切换 server/browser，不干扰既有 32 例。）

## [0.15.0] - 2026-11-03

### 新增（出版级 PDF 导出 · 对标 JPW 简谱软件）

+ **「PDF」导出按钮**：`SaveLoadToolbar` 新增 `onExportPdf` 入口，`page.tsx` 的
  `handleExportPdf` 调用 `window.print()`。用户在点完按钮的打印框里选「另存为 PDF」
  即得矢量文件——含曲名、定弦与减字字体（浏览器自动嵌入用到的字形子集）。
+ 选这条路而非 jsPDF：古琴减字字体文件以 MB 计，jsPDF 无法把中文字库塞进 PDF，
  会导成一片空白；浏览器原生打印到 PDF 是唯一能正确显示减字、且矢量无损的方案，
  同时零新依赖、不破坏静态导出体积与 CI 覆盖率闸门。
+ 强化 `globals.css` 的 `@media print`：只打印 `#score-area`（其余品牌/工具栏/导出选项
  连同布局空白一并 `visibility` 隔离）、A4 纵向、保留朱砂色与曲名/定弦页脚、
  单音符列 `break-inside: avoid` 防跨页断裂、隐藏谱面内编辑/删除按钮。

### 测试

+ `save-load-toolbar.test.tsx` +1：PDF 按钮在 `hasNotes` 时显示并回调 `onExportPdf`，空谱时隐藏。
+ `page-interactions.test.tsx` +1：点击「导出 PDF」触发 `window.print`。

### 竞品启示（来自 JP-Word 简谱软件分析）

+ JPW 是**简谱**通用编辑器（Windows 桌面、出版级矢量 PDF / 动态谱），与太音的**减字谱**
  Web 应用并非正面竞品，但「出版级 PDF 导出」正是其最强能力之一，故优先补齐以缩小短板。
  （另两项对标项——可分享文本谱、MIDI 导出——经核查此前已实现，无需重复。）

## [0.14.0] - 2026-11-03

### 新增（接通琴友社区 · Step 2+3）

+ **加载对话框支持「社区 / 本机」双 tab**（接通社区/分享 系列）。连后端时 `LoadDialog`
  同时列出「社区曲谱」（服务器无鉴权共享池、只读、不提供删除）与「本机」（浏览器本地谱）；
  单 tab 时退化为原有「已保存的曲谱」列表。切换 tab 会清空搜索词，避免旧关键词跨分类串味。
+ **保存按钮明示「发布到社区」语义**。`SaveLoadToolbar` 在 server 模式下按钮文案变
  「发布到社区」、并标注「已发布（公开）」朱砂标签（提示：保存即公开进共享池、任何人可看）；
  browser 模式维持「保存 / 存本机」。保存成功/失败两态保持中性的「已保存 / 保存失败」，
  只有 idle 态才随模式切换措辞，避免状态文案随环境漂移。
+ `api.ts` 额外导出 `localListScores / localGetScore / localDeleteScore`：本机 tab 的
  读写直接落浏览器存储，不走「server/browser 分支判断」，否则本地 id 会被误发到服务器 404。
  连后端时若本地存储不可用（隐私模式 / IndexedDB 异常），本机 tab 静默降级为空，不影响社区浏览。

### 修复

+ `page.tsx` 加载/删除/打开逻辑按 tab 分流：community tab 走服务器、local tab 强制走本机；
  本机谱 id（local-xxx）与服务器 id 体系不互通，从其加载后 `currentScoreId` 置空，
  使后续「发布到社区」走新建而非 `updateScore(本地id)` 命中 404。

### 测试

+ `load-dialog.test.tsx` 重写：覆盖双 tab、社区只读（无删除按钮）、加载回传 tabKey、
  切 tab 清搜索；`save-load-toolbar.test.tsx` 增补 server 模式「发布到社区 / 已发布（公开）」
  与 browser 模式「保存 / 存本机」断言；`page-interactions.test.tsx` 补齐 api mock
  （`localListScores` 等）并固定 `scoreStorageMode: "browser"`，使加载/删除状态机在
  纯前端模式下验证（server 双 tab 行为由 `load-dialog` 单测专守）。

## [0.13.0] - 2026-11-02

### 修复

+ **简谱音高整体低了一个八度：基准由 1=F1 改为 1=F2（正调三弦为宫）**。
  之前 `PITCH_BASE_MIDI = 29`（F1），于是琴人眼里的「三弦散音 = 1」在系统里成了
  `1·`，一弦 C2 成了 `5`——简谱行看着没毛病，一听整谱低了一整组。
  现在三处常量（Rust `midi_note`、前端 `jianpuToMidi`、`frequencyToJianpu`）统一到
  41（F2）：三弦散音 = `1`，一弦 = `5,`，六弦 = `5`，与琴谱写法一致。
  播放、WAV、MIDI 导出、简谱反推、查音位候选全部同源，不再各自算一套。
+ **示例曲谱四个片段 71 个音，逐条对齐「标注 = 发声」**。此前实测不一致：
  沧海 5/8、仙翁操 7/7、花非花 41/50、泛音练习 6/6。除基准问题外还暴露出一批
  指法本身就出不了标注那个音（四弦大九徽实为 D4、五弦大九徽实为 E4、
  一弦大七徽实为 C3……）。修法分两类：
  + 音在散音上能取到的，改回散音（`6` → 散七、`5` → 散六、`1` → 散三）；
  + 高八度的音改成七徽/十徽按音（`5·` → 大七挑六、`6·` → 大十二挑二），
    泛音练习整体改为七徽泛音（与散音同度的高八度），描述同步改口。
  《花非花》描述里的「1=C」也改为「1=F」——数据本来就是按 1=F 记的，
  描述写错调号比没有描述更误导。

### 工程

+ 新增 `example-scores.test.ts` 的「简谱标注与减字同源」契约：逐音断言
  减字推导出的唱名与标注一致，且音高偏差 ≤ 30 音分（徽位是纯律，与平均律本就
  差十几音分，超过三分之一半音说明这个指法并不真在这个音上）。
  以后加曲子或调指法，跑一次就知道哪条对不上。
+ `taiyin-wasm.test.ts` 补 8 例覆盖字典 / 编码 / 解码 / 字频 / 变体这五条通道
  （字段映射、缺字段兜底、整体报错），原先这 130 行只有 29% 函数覆盖。
+ 新增静态页冒烟 3 例（字全表 / 乐论 / 科普）；`recorder` 补 6 例出错路径
  （设备缺失 / 格式被拒 / 录音器报错 / 暂停计时 / 底层抛错）。

## [0.12.0] - 2026-11-02

### 新增

+ **时值随码走：导出的文本谱不再把整首曲子拍平成四分音符**。上一版把码粘回去能成谱，
  但节奏丢了——音高对了，曲子还是散的。现在码尾可以带时值：

  ```text
  ad9g4:4     四分（默认，不写也一样）
  ad9g4:8.    八分附点
  sg3:1       全音符
  r:2         二分休止
  ```

  时值数字沿用简谱那一套（全 `1`、二分 `2`、四分 `4`、八分 `8`、十六分 `16`），附点加 `.`。
  「导出文本」默认打开这个标注，粘回「减字码入谱」时值原样回来，休止符也不再凭空消失。
+ **休止符 `r`**：没有减字，但占拍。文本谱里原来只能写 `-`（编不出码的位置），
  导入时无从区分「这里空着」和「这里没码」；写 `r:时值` 才搬得动一个小节。
+ 导入面板的说明与 `/jianzipu` 科普页同步了这套写法，码怎么写、节奏怎么标在同一处看得到。

### 工程

+ Rust `jianzi_code`：切词允许 `:` 与 `.`（`16` 必须排在 `1` 前，否则「十六分」被读成全音符）；
  `decode_batch_json` 的每条结果新增 `duration` / `dotted` / `isRest`，休止符计为成功；
  认不出的时值（如 `:5`）逐条报错，**不退回四分**——猜一个时值等于悄悄改谱。
  单测 +4（标注切词、时值/附点/休止、坏时值两种错法、时值表覆盖）；`taiyin-core` 全量
  **77 通过**，clippy 零告警。
+ `score-export.ts` 增 `annotateRhythm`（默认关，导出时打开）：`DURATION_CODE` 与 Rust
  `DURATION_TOKENS` 是同一张表，两侧各有测试钉住，`verify-wasm` 逐个数字验 Rust 侧。
+ `scripts/verify-wasm.mjs` 增 5 条时值契约，真实 wasm 产物 **35 项全绿**。
+ 前端：导入组件 7 例（新增休止符一例）、score-export 16 例（新增 3 例时值/休止/无码）、
  编辑页交互回归全过；tsc / eslint `--max-warnings 0` 干净。

## [0.11.0] - 2026-11-02

### 新增

+ **减字码可整段粘回入谱：把「导出」接成闭环**。上一版给每个减字编了码，导出文本谱也多印了
  一行编码——但那行码只能看、不能吃：照着敲是一个字一个字进键盘，等于把机械活推回给人。
  现在编辑器「录入区」多了「减字码入谱」一栏：把码粘进去（或整段导出的文本原样粘进去），
  解析成减字直接成谱，可播放、可导出、可继续编辑。
  + **切词在 Rust**（`jianzi_code::tokenize_codes`）：按「字母数字连续段」切，只留字母开头、
    长度合法的片段——导出的码行里混着的简谱数字、`|` 小节线、空位 `-`、标题里的中文
    全部自动滤掉；而漏写音色前缀的 `d9g4` 会留下报错，不被悄悄吞掉（悄悄吞掉 =
    让人少录一个音却毫无察觉）。
  + **解码也不在前端**：新增 wasm `decode_jianzi_batch`（`{"text":"..."}` →
    `{"total","ok","failed","entries":[{code,state,error}]}`），单条坏码只坏一条，
    其余照常入谱——一段谱里错一个字母，不该让整段导入归零。
  + 入谱时按**当前定弦 + 基准音**反推音高（与「AI 识别整页导入」同一条换算路径），
    每个字默认四分音符；慢角调上粘同一串码，简谱行会跟着变，与琴上实际音高一致。
  + 界面：录入区改为「简谱转减字 / 减字码入谱」两栏切换（编辑某音时都不出现，
    避免误往谱尾追加）；解析后回显「已入谱 N 个减字；M 条码读不通」，坏码逐条给原因
    （最多列 3 条），并带「填入示例 / 清空」两个轻量入口。

### 工程

+ `crates/taiyin-core/src/jianzi_code.rs` 增 `tokenize_codes` / `decode_batch_json`，
  单测 +4（噪声滤除与「疑似码」保留、混合好坏、空输入、编→粘→解往返）；`taiyin-core`
  全量 **73 通过**，clippy 零告警。
+ `scripts/verify-wasm.mjs` 增 7 条解码契约（整段导出文本只切出码、`ad9g4` 各部件、
  坏码单条失败、编→粘→解往返），真实 wasm 产物 **30 项全绿**。
+ 前端新增 `components/jianzi-code-import.tsx` 与 6 例组件测试（原样送 Rust、音高与时值、
  好坏混排、全坏不入谱、空输入、整体报错）；`page-interactions` 31 例仍全过；
  tsc / eslint `--max-warnings 0` 干净。

## [0.10.0] - 2026-11-02

### 新增

+ **减字编码（JianziCode）：把「拼好的字」压成一串可读、可键入、可打印的码**。
  包松平《古琴减字谱数字化初探》(2015) 把数字化路径说得很直白：先造字库，再给每个字
  分配一个编码，最后写输入法去调取。太音早就有输入侧的连打文法，却一直缺反向编码——
  于是字典里的字说不清「怎么打」、导出的文本谱离开字体就看不懂、也没法按码检索。
  + 新增 `crates/taiyin-core/src/jianzi_code.rs`：按**减字书写顺序**编码
    `音色(s/f/a) + 左手 + 徽位数字 + [分 f1–f9/fb] + [走手音 c/z/j] + 右手 + 弦序`，
    如 散勾三 = `sg3`、大九勾四 = `ad9g4`、大七徽六分绰勾二 = `ad7f6cg2`。
    左手/右手的省写与异体（夕→名、亻→食、勹→勾、乚→挑…）复用字典的归一规则，两套不漂移。
  + `encode` / `decode` 双向；`z` 既是「注」也是「摘」、`10–13` 与 `1`+`3` 的歧义
    都用回溯解析解决；缺音色前缀直接报错（按音与泛音写法相同，猜错就是整段音色错）。
+ **字典条目带码**：`JianziDictEntry` 新增 `code`，卡片底部显示（等宽小字），
  编码并入搜索文本——拿谱上的 `ad9g4` 直接搜就能查到「大九勾四」。
+ **文本谱多两行**：`formatScoreAsText` 支持可选的**编码行**与**歌词行**，
  顺序与纸谱一致（简谱 / 减字 / 歌词 / 编码）。导出时由 Rust 批量算码；
  wasm 没起来就退回原来那两行，不让导出整个失败。

### 工程

+ `wasm.rs` 增 `encode_jianzi_batch`（输入 `{"notes":[...]}`，输出 `{"codes":[...]}`，
  不完整的字给 `null`）。
+ `scripts/verify-wasm.mjs` 增 8 条编码契约（字典带码、`sg3`/`ad9g4`、批量归一 `am10f6zt6`、
  不完整给 null）。
+ Rust 单测 +14（编码样例 / 两位徽位 / 变体归一 / 复合指法 / 往返表 / 批量 / 异常码 /
  字典全表码往返 + 按码搜索），`taiyin-core` 全量 **69 通过**，clippy 零告警。
+ 前端：字典 8 例、score-export 13 例、编辑页 31 例、工具栏 13 例全过；
  tsc / eslint 干净；`next build` 7 个静态页。

## [0.9.0] - 2026-11-02

### 新增

+ **字全表接回真实数据：统计「我的曲谱」**。此前 `/zidian` 的字频分析只能跑三首内置示例曲，
  用户自己拼的谱子进不来，量化分析停在演示阶段。现在：
  + `local-score-store.ts` 增加 `subscribeScores` / `getScoresSnapshot` /
    `getServerScoresSnapshot`（与「我的减字」同款 `useSyncExternalStore` 订阅），
    编辑器里存 / 改 / 删曲谱后，分析面板的选项自动跟着变；服务端快照恒为空，不产生水合不一致。
  + `/zidian` 曲谱选择分「示例曲谱 / 我的曲谱」两组；选中本地曲谱即把它的
    `notes.map(n => n.jianzi)` 交给 Rust `analyze_jianzi_frequency`——统计仍全部在 Rust。
  + 本地还没有曲谱时给出去编辑器保存的引导；选中的曲谱被删除时安全回退，不卡在空选。
+ **字典卡片可直接「存为常用」，打通「字典 → 编辑器」**。原来字全表是死胡同：看得到、
  听得到，却没法接着用。现在每张卡片底部有「＋ 存为常用」，写入的正是编辑器页
  `SavedJianziBar` 用的那份 `taiyin.custom-jianzi.v1`——在字典里挑到合适的字，回编辑器一键填回；
  已存过的字按钮置灰为「已在常用」，不重复入库。

### 工程

+ 卡片从单一 `<button>` 改为容器 + 试听区 + 存入区（避免 button 嵌套的非法结构）；
  试听按钮加 `data-testid="dict-card-play"` 便于精确断言。
+ 测试：`local-score-store` 增订阅 3 例（服务端快照为空 / 写入通知与退订 / 快照引用稳定）；
  字频面板增 2 例（无本地曲谱引导、统计我的曲谱）；字典增 1 例（存为常用入库且不重复）。
+ 定向回归 84 例全过（含编辑页 31 例、保存加载 19 例）；tsc / eslint `--max-warnings 0` 干净；
  `next build` 7 个静态页。

## [0.8.0] - 2026-11-02

### 新增

+ **减字谱量化分析：字频统计 + 写法变体归并（Rust 实现）**。LiberWord 讲完「结构化字全表」后
  点出它的附加价值：「可以对所有数据进一步量化分析……在不同时期的流行程度」。据此补上两块
  此前完全没有的能力，逻辑同样落在 Rust：
  + **字频统计**：给一首曲谱，按归一化字形统计每个减字出现几次、占比多少，降序输出。
  + **变体归并**：减字谱千年手抄，同一指法常有多写——名/夕、食/亻、勾/勹、挑/乚、抹/木、
    打/丁、擘/劈、托/乇。统计前先按规范字形合并，再计数；原始写法回列（`leftVariants` /
    `actionVariants`），对应「系统自动合并所有标注」与「每个字有多少变体」。
  + 新增 `crates/taiyin-core/src/jianzi_stats.rs`（`analyze_frequency` / `variant_groups`），
    复用 `jianzi_dictionary::glyph_text` 的归一规则作聚合键；wasm 暴露
    `analyze_jianzi_frequency` / `get_jianzi_variant_groups`。
  + `/zidian` 新增「量化分析 · 字频与变体」：选示例曲谱 → 字频表（字形 + 次数 + 占比条 +
    写法变体标注，整行可试听）+ 变体对照卡。

### 工程

+ `scripts/verify-wasm.mjs` 增字频 / 变体契约校验（名/夕 + 勾/勹 合并、变体回列、占比）。
+ Rust 单测 8 例（变体合并 / 省写合并 / 散音忽略左手徽位 / 占比排序 / 空输入 / JSON 往返 / 变体表）；
  `taiyin-core` 全量 55 测试通过、clippy 零告警。
+ 前端：新增 `jianzi-frequency-panel.tsx` 与组件测试 5 例（mock wasm 边界）；tsc / eslint 干净；
  `next build` 7 个静态页（含 /zidian）。

## [0.7.0] - 2026-11-02

### 新增

+ **减字字典（字全表）已用 Rust 实现**。LiberWord 一文主张减字谱数字化的前提是先有一份
  结构化目录——「到底有多少个减字、每个字怎么拆、有哪些变体」。现在字典的**全部逻辑**
  （50 条策展字全表 + 音色/左手指法/右手指法/弦序筛选 + 全文搜索）都在 `taiyin-core` 的
  `jianzi_dictionary` 模块，经 wasm `get_jianzi_dictionary(filter)` 暴露；前端只负责把结果
  渲染成卡片与试听，不再持有任何字典逻辑。前端 `JianziState` 渲染契约完全不动。
  + 筛选分组在 Rust 端完成，名/夕、食/亻、劈/擘 同指合并；搜索文本由 Rust 端生成（字形 + 读法 + 备注）。
  + `scripts/verify-wasm.mjs` 新增字典契约校验（total=50、tone/query 筛选生效）。

### 修复

+ **简谱音高坐标系 1=C → 1=F，与「查音位」(Rust) 统一**。这是上一轮已发现但未修的坑：
  示例曲谱按 1=F 记谱（散三弦写「1」、散一弦写「5」），但 `jianpuToMidi` 一直把「1」算成
  C4（MIDI 60），导致**纯简谱音符（没有减字兜底）差一个四度加若干八度**；更糟的是「查音位」走
  Rust 的 1=F、谱面播放走 TS 的 1=C，两边对不上。现在简谱换算与 Rust 候选引擎用同一套坐标——
  未标记的「1」= F1（MIDI 29），即 Rust `midi_note` 的 `PITCH_BASE_MIDI`，三种调式共用 1=F 记谱
  （调式只决定每根空弦落在第几级）。`frequencyToJianpu` 一并改为 1=F，减字→简谱的反推读数不再错位。

### 工程

+ `player.ts`：`jianpuToMidi` / `jianpuToFrequency` 基准 60→29（1=F）；`jianzi-pitch.ts`：
  `frequencyToJianpu` 同改并保留 ±2 八度搜索窗口。调用链本就把 `tuning` 透传到减字优先分支，
  所以这次只是把简谱兜底那一路径的坐标系对齐，不新增参数。
+ 测试同步：player / jianzi-pitch / tuning / midi-export 共 4 个文件的简谱音高断言全部按 1=F 重算
  （如纯「5」= C2≈65.4Hz、「5」· = C3≈130.8Hz、MIDI「1」= 29），均绿。

## [0.6.0] - 2026-11-02

### 新增

+ **琴面 · 音位全览（七弦十三徽）**。王悠荻《当古琴进入数字世界》讲《虚拟古琴》时，
  第一句就把问题摆准了：「古琴的数字化并不等于把七根弦做成七个按钮」——要先把
  **音位变成可计算的坐标**。此前我们只有「查音位」的文字列表，打开应用看不见琴。
  现在是一张能点的琴面：按音 91 点、泛音 91 点，七根空弦常驻；
  点哪听哪（走同一套拨弦合成）；点一个音，**同一音名在琴上的其他落点一起点亮**
  （如三弦七徽 F3 另有 2 处）。泛音按谐波次数算（一徽 8 次、七徽 2 次，不是 open/p），
  落到十二平均律之外时如实标偏差（五弦三徽 550 Hz = C♯5 −14 音分）。
+ **走手音（按住拖动）**。文章说「按音和走手音，声音会随着手指的移动持续变化」，
  所以徽位之间不能吸附成十三个点：按住一条弦左右拖，音高随位置连续变化，
  下方实时读出「十徽一 · F4」这类徽分与音名。
+ **我的减字**。包松平输入法 2.6 版更新里最实在的一条：
  「把自己分步骤录入组合好的减字导入进去，下次就不再分步录入」。
  我们这边一个谱字要六步（音色 → 左手 → 徽分 → 绰注 → 右手 → 弦序），
  现在拼好就能「存为常用」、一键填回；按签名去重，用得多的排前面；
  支持 JSON **批量导出 / 导入**，换机器、给琴友都能带走。

### 修复

+ 琴面点一下没声音：`setPointerCapture` 在按下时就抢走指针，圆点的 `click` 收不到
  （jsdom 没有这个 API，单测反而发现不了，是浏览器里抓到的）——改为拖动真正开始后才捕获。
+ 拖动位置被误标成「散音」：拖动出来的点没有徽位编号，改为按弦长比例读徽分。

### 工程

+ `huiHarmonic()` 从 `jianzi-pitch` 导出，琴面、播放合成与 Rust 候选引擎共用同一张谐波表。
+ 新增 `qin-board.ts`（纯数据：七弦十三徽 → 频率/音名/音分）与 `custom-jianzi.ts`
  （本地字库 + 导入导出），分别配 16 / 13 条单测，两个界面组件各 7 条。

## [0.5.0] - 2026-11-02

### 新增

+ **「查音位」：一个音在琴上的全部落点**。倪慧刚《古琴减字谱的电脑造字》提到「能自动罗列某个音的所有弦位与徽位」，
  此前我们只有一排文字按钮、每个音常只返回 0–1 个候选。重写 Rust 候选引擎后，正调「5」一次列出 **40 个位置**
  （散一 65.4 Hz / 散六 130.8 Hz / 一弦七徽泛音 130.8 Hz…），并支持按 **一~七弦筛选**、按舒适度排序。
+ **音位候选卡片**：候选由纯文字按钮改为真字形卡片（字体 GSUB 优先、SVG 积木兜底），
  显示「四弦 · 七徽六 / 大指按 · 中指勾」两行短标签，右上角 `▶` 可**单音试听**（复用播放器合成器，不另起音源）。
+ **翻译器默认跟随曲谱定弦**：面板不再写死正调，切换曲谱调式后翻译器自动跟随；
  已生成的候选会提示「调式已变更，请重新查音位」，避免拿旧定弦的落点去弹。
+ **播放 / WAV / MIDI 三处音高同源**：新增 `columnFrequency` / `columnMidi`，
  一律「**谱字优先（弦+徽+按泛散），简谱兜底**」。纯减字谱（无简谱数字）不再整首静音，MIDI 导出也不再与谱面差一个调。
+ 定弦全链路透传：`useScorePlayer` / `renderScoreToBuffer` / `scoreToMidi` 均接受 `tuning`。

### 修复

+ **Rust 音高坐标系错位**（核心 bug）：定弦表以正调三弦为宫（1=F 记谱），但 `midi_note` 按 1=C4=60 计算，
  导致所有散音 / 按音整体偏高 5 个半音再叠八度错位；泛音行按「级数偏移」推算，一徽甚至与散音同音（低 3 个八度）。
  现统一 `PITCH_BASE_MIDI = 29`（1 八度0 = F1）单一坐标帧，泛音改用谐波次数表 `[8,6,5,4,3,5,2,5,3,4,5,6,8]`。
+ **调外谐波误报邻音**：二弦三徽 5 次谐波是 F♯，原来被 `unwrap_or(open)` 报成 D。改用 `Option<Pitch>` 表示
  「此位置无对应简谱音」，宁缺毋滥。
+ **候选过少**：原按八度严格相等匹配，一个音常只剩 0–1 个落点。改为「音级相同即算命中 + 八度差异折成排序罚分」
  （`OCTAVE_PENALTY = 8`/组），配合琴腰（八徽）罚分、微分 −4、五六七弦 +5、跪指 −10 的偏好排序。
+ 按音徽位搜索范围由 1–11 扩到 **1–13 徽**（原缺十二、十三徽）。
+ 候选区文字原用 `text-amber-100` 白字，落在宣纸色面板上几乎不可见 → 统一改 stone / amber-900 浅色系。
+ 序列模式候选原竖排成十几行 → 改单行横滑、卡片固定 72px、文字两行 `truncate`。

### 工程

+ Rust 新增 `test_pitch_midi_frame`（一弦 36 / 三弦 41 / 六弦 48 / 七弦 50 / 蕤宾五弦 46 / 慢角三弦 40 的绝对音高锚点）、
  `test_harmonic_row_uses_harmonics`、`test_pressed_pitch_matches_harmonic`、
  `test_every_candidate_matches_target_degree`（三调式 × 1–7 级 × −1..2 八度全量断言）、
  `test_common_pitch_has_many_positions`。**36 tests pass，clippy `-D warnings` 零告警。**
+ 前端新增「音高来源」6 例回归（减字优先 / 简谱兜底）、`shortCaption` 5 例、MIDI 三条定弦锚点。
+ 验证：`wasm-pack build` + `verify-wasm.mjs` 全绿，`tsc --noEmit` / `eslint --max-warnings 0` 干净，
  `next build` 四条路由全部预渲染，生产包 Playwright 实测「40 个位置、无 console 报错」。

## [0.4.0] - 2026-09-10

### 新增

+ **整页减字谱批量识别（P1）**：新增 `POST /api/v1/jianzi/recognize-sheet`，后端以 Claude 多模态将整页减字谱图片识别为按网格坐标（`{row, col, glyph, confidence}`）排布的减字网格；前端 `JianziSheetRecognizer` 提供上传、网格展示与一键导入。
+ **由减字反推简谱音高**：新增 `apps/web/src/lib/jianzi-pitch.ts`，按正调物理模型（散音取空弦、按音按徽位比例 `freq = open/(1-p)`、泛音取谐波次数）由减字反推音高，使识别 / 导入的曲谱可整段播放。
+ **简谱音域扩至 ±2 八度**：`JianpuOctave` 由 `"" | "·" | ","` 扩展为 `"" | "·" | "··" | "," | ",,"`，全链路（播放、解析、翻译候选、键盘、曲谱视图、导出）同步，古琴低音区 / 高音区不再被移位。
+ **单字识别逐字校正**：`JianziRecognizer` 识别结果改为可编辑校正框，实时重解析 / 重渲染 / 重推音高，试听与简谱跟随校正后减字。
+ **整页识别逐格校正**：`JianziSheetRecognizer` 每格提供可编辑校正框（`edits[row-col]` 覆盖识别结果），按校正后减字回填简谱并导入。

### 修复

+ **整页识别导入诊断**：导入不再静默丢弃无法解析的减字。网格上方显示「可导入 N · 待校正 K · 空格 M」，解析失败格标琥珀边框提示「无法解析」，导入回报「跳过 Y（未识别 A、无法解析 B）」。
+ 后端识别接口复用翻译限流与可选 key 闸门，缺 `ANTHROPIC_API_KEY` 时返回 `503` 而非崩溃。

### 工程

+ 新增回归测试：单字 / 整页识别校正、音高反推、±2 八度播放与导出、简谱解析。
+ `.github/workflows/pages.yml` 已配置 GitHub Pages 自动部署（自定义域名 `paxonqiao.com/taiyin-guqin/`）。

## [0.3.0] - 2026-09-03

### 新增

+ 从 Rust wire 类型自动生成前端 TS 类型（`crates/taiyin-core/src/bin/gen_types.rs` + `ts-rs`），
  输出到 `apps/web/src/lib/generated/`，消除手工维护的 `WasmCandidate`/`WasmCandidateNote` 与契约漂移。
  提供 `just gen-types`（重新生成）与 `just check-types-fresh`（断言与 Rust 契约同步）。
+ 依赖安全审计接入：新增 `.cargo/audit.toml`，`just audit` 目标，`build.yml` Rust job
  增加 `rustsec/audit-check` 步骤，每次 push 自动查依赖漏洞。
+ `build.yml` web job 新增 **Verify WASM contract** 步骤（`node scripts/verify-wasm.mjs`），
  对真实 WASM 产物做契约断言（翻译返回、枚举序列化、tuning 生效），不再只靠 mock。

### 修复

+ **CI 长期失败根因修复**（build 工作流此前自 2026-07-19 起一直红）：
  + web job 此前从不编译 wasm，而前端 `import('@/wasm/taiyin_core')` 解析到被 gitignore 的
    `apps/web/wasm`，导致 Type check / Build 找不到模块。已照搬一直绿的 `pages.yml` 补齐
    Rust + wasm-pack + Build WASM 步骤。
  + `.cargo/config.toml` 的全局 `target-cpu=native` 把 proc-macro 按构建机 CPU 编译，
    与 `Swatinem/rust-cache` 跨异构 runner 复用 `target/` 缓存冲突 → `cargo check` 间歇性
    `SIGILL`。已移除该设置，改用默认 baseline 指令集。
  + 前端 `use-score-player.ts` 的 `react-hooks/set-state-in-effect` 与未用 import 告警。

### 工程

+ `just ci` 增加 `audit`，与 `build.yml` 的审计步骤保持一致（本地全量检查也覆盖依赖安全）。
+ 新增架构决策留档：`docs/adr/0002-ts-rs-frontend-type-generation.md`、
  `docs/adr/0003-cargo-audit-vulnerability-policy.md`。

## [0.2.0] - 2026-07-19

### 新增

+ 后端环境变量配置：`HOST`、`PORT`、`DATABASE_URL`。
+ 前端静态导出配置（`output: "export"`），产物位于 `apps/web/dist`。
+ WASM 加载状态与错误提示，翻译失败时显示内联错误。
+ 全局错误提示条，替代保存/加载/删除时的 `alert()`。
+ 移动端可访问性：按钮触摸目标 ≥44px、aria-label、触摸设备上删除按钮常显。
+ 空状态快捷示例入口与简谱序列输入语法提示。

### 重构

+ 拆分 `jianpu-translator.tsx`：提取 `single-note-mode.tsx`、`sequence-mode.tsx`、`candidate.ts`。

### 修复

+ `use-metronome.ts` 在 render 期更新 ref 的 React 规则违规。
+ 测试文件中的 `any` 与未使用变量导致的 lint 错误。
+ 播放中乐谱变更时自动停止，避免旧音频继续发声。

### 工程

+ CI 新增前端 `lint` 与 `test` 步骤。
+ 新增 `.env.example` 与部署文档。

## [0.1.0] - 2026-05-24

### 新增

+ 项目初始化：Rust 核心库、Axum 后端、Next.js 前端。
+ 减字谱拼装键盘与纯字体 GSUB 渲染。
+ 简谱转减字（单音/序列）、多调式、LLM 候选择优。
+ 撤销/重做、示例曲谱、节奏可视化、乐谱导出、旋律播放、节拍器。
