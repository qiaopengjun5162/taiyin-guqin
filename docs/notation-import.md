# 转谱：五线谱 / 简谱 / 图片 → 减字谱的架构与验证

> 这篇回答三个问题：整体架构是什么、用 AI 还是纯代码、怎么证明它没错。
> 实现见 `crates/taiyin-core/src/notation.rs`（归位）与 `crates/taiyin-core/src/jianpu.rs`（编排）。

## 一句话

转谱不是「一个新算法」，而是一条**三段流水线**：把外来的乐谱翻译成绝对音高，
把绝对音高搬进 1=F 简谱网格，再交给已有的候选生成 + 动态规划去编排指法。
只有第一段是新的；后两段已经在跑，且已被**两千多条用例**守着
（条数只在 `VERIFICATION.md` §4/§5 记一次快照，别在这里抄第二份——抄的那次就是它开始漂移的那天，L-059）。

```
  五线谱 ─┐
  简谱  ─┼─→ ① 适配器 ──→ 绝对音高 [i32] ──→ ② 归位 ──→ JianpuNote ──→ ③ 编排 ──→ 减字
  图片  ─┘    （格式）                        （乐理）                      （已有）
```

三层分开的理由不是好看，是**失败症状不同**：

| 层 | 错了会怎样 | 能不能发现 |
| --- | --- | --- |
| ① 适配器 | 解析失败、报错、什么都不出来 | 吵闹，容易发现 |
| ② 归位 | 每个音都差一点，谱面完整、弹出来不对 | **安静**，只能靠穷举 |
| ③ 编排 | 指法别扭、跨弦突兀；排不出时那个音**留白** | 主观那半只能试弹；留白那半可机核——`unplaced` 带原因逐条进闸门 |

所以工程顺序是「风险高的先做透」，不是「用户看得见的先做」。

## ② 归位才是核心，不是 XML 解析

`jianpu.rs` 的记谱模型只有七级自然音（1=F 清乐：F G A B♭ C D E），
`JianpuNote` 只有「数字 + 八度」，**写不出升降号**。一支 C 调、G 调、降 B 调的
曲子，不整体移调到 F 调，它的音根本落不进这个网格。

归位做三件事，每件单独可测：

1. **调号 → 移调量**：`transposition_for_key(fifths)`。
2. **挑八度**：`choose_octave_offset()`，让尽量多的音落进正调音区。
3. **落地**：`midi_to_jianpu()`，音高 → 数字 + 八度；落不进就**报出**，不吸附。

### 一条反直觉但已验证的结论：调式不参与移调量

移调量只由**调号**决定。同调号的 C 大调与 A 小调升降号是同一套，移调量相同；
差别只在「主音落在第几级」（C 大调→1，A 小调→6）。

这不只是简化——曾按 `major` / `minor` 分开算，A 小调得出「不移调」，
而 A 小调的 B 自然音在 1=F 网格上是 B♭ 的位置，整支曲子的二级全部表示不了。
调式若要用于文案（「原调 A 商」），单独读，**不要**让它影响移调量。

## 三个适配器

| 适配器 | 输入 | 状态 | 说明 |
| --- | --- | --- | --- |
| 简谱数字 | 手敲 / 粘贴 `1 2 3` | ✅ 已在跑（`jianpu_parse.rs`） | 直接产出 `JianpuNote`，**不过**归位 |
| MusicXML | MuseScore、Finale、Sibelius 等导出 | ✅ 已可用（W4 四条准入全绿） | `musicxml.rs`（28 单测）+ 三页签 + 归因表；31 份夹具经真 WASM 跑通三环，`verify-musicxml` 绿 |
| MIDI | DAW 导出 | 排在 MusicXML 之后 | 音高易得，调号信息弱（要按音高类别集合反推） |
| 图片（OMR） | 拍照 / 扫描纸质谱 | 最后 | 感知问题，见「AI 在哪儿」 |

三者共用②归位，各写一份乐理必然在某条入口上分叉。

## AI 在哪儿、不在哪儿

**核心链路里没有 AI。** 移调、落地、编排全是确定性的：同样的输入永远同样的输出，
离线、无网、可穷举、可回归。这不是偏好，是这几层的错误**必须可复现**——
「上次转出来对、这次不对」这种 bug 无法调试。

**AI 有一个合法座位：图片识谱（OMR）。** 那是知觉问题（把像素认成音符），不是规则问题，
本身就是概率的。而且它的产出必须落到人工逐格校正，**绝不能**静默信任：
错一个音在五线谱上不明显，在减字谱上就是错一个指法，弹出来完全不同。

判断题：**这件事有唯一正确答案吗？** 有 → 纯代码 + 穷举测试；没有（且错得起）→ AI + 人工确认。

## 为什么不用 Dafny / 形式化验证

认真考虑过，结论是**不引入**，四条理由：

1. **要证的那条规格写不出来。** 值得形式化的是「这个指法在音乐上是好的」，
   而它**就是**代价函数本身——证明代价函数等于它自己，是空的。
2. **能写出来的那部分太小，用更便宜的手段就能钉死。** 真正可形式的只有
   「八度不变」「不劣于贪心」「移调后仍在本调内」这类不变量，它们在一个
   168 个组合的有限域里可以**穷举**（3 调式 × 7 级数 × ...），
   而穷举是可执行、可进 CI、和实现同语言的。
3. **Dafny→Rust 会造出第二份实现。** 两份实现必然漂移——这正是本项目
   `CLAUDE.md` 单一真相 + `AGENTS.md` 一行转发要防的事。
4. **工具链代价不划算。** CI 里没有 Dafny，也没有生产级的 Rust 提取路径。

若将来确实需要机器检查的证明，诚实的选项是在 Rust 自身上做 `kani` / `creusot`，
且只用在数值不变量上——而不是另起一门语言。

**替代方案（已在用）**：有限域穷举 + 属性测试 + 独立实现对拍 + 金标准曲目。

## 测试四层

| 层 | 手段 | 现在有什么 |
| --- | --- | --- |
| ① 穷举有限域 | 遍历全部调号 × 级数，断言「整音阶都落在网格上」 | `every_key_signature_maps_its_whole_scale_onto_the_grid` 等 |
| ② 全域往返 | 与消费者互为逆运算，扫全区间而不是抽查 | `midi_round_trips_through_the_playback_contract`（0..=127 × 位移） |
| ③ 独立实现对拍 | 同一问题两套实现，窗口内逐音比对 | 与 `pitch::frequency_to_jianpu` 对拍 |
| ④ 金标准曲目 | 真实琴曲、已知正确指法，端到端比对 | **已建**：`tests/fixtures/musicxml/` 31 份夹具（25 构造 + 6 真实琴曲，真实曲每首配 `.SOURCE.md` 记出处）→ `musicxml_golden.rs` 10 条回归 + `verify-musicxml.mjs` 31 条端到端 + 减字黄金集 `ime-golden.json` 111 条 |

另有一条不算测试但更狠的闸门：**变异验证**。新增防线后把实现改坏一次，
确认对应用例真的红——改不红就说明它不是防线，是装饰。

## 当前边界（诚实清单）

- 半音表示不了：升五级、和声小调的升七级、副属和弦，一律进 `issues` 报出，**不吸附**。
- 八度只到 ±2：`JianpuNote.octave` 存得下 `-3..=4`，但谱面记号只认 `,` `,,` `·` `··`。
  归位按**记号**收，不按内部搜索窗口收（见 `error-ledger.md` L-044）。
- 定弦只有三种（正调 / 蕤宾 / 慢角）：记谱模型写不出外调空弦的 D♯、F♯，
  往枚举里加变体只会让 `nearest_pitch` 吸附成邻音。
- 压缩记谱不静默忽略：`<measure-style>` 里的多小节休止（`<multiple-rest>`）、小节重复
  （`<measure-repeat>`）、拍重复（`<beat-repeat>`）与斜线节奏记谱（`<slash>`，配对与自闭合都算）
  整份拒绝，分别判 `multiple_rest` / `measure_repeat` / `beat_repeat` / `slash_notation`——
  不把多小节休止压成一小节、不把重复小节/拍当单小节/单拍读、不猜斜线的音高。
- 移调谱号八度移位不静默忽略：`<clef-octave-change>` 为 `0` / `+0` / `-0`（不移位）放行，
  非零（如次中音高音谱号 `-1`）整份判 `clef_octave_change`——只读 `<pitch>` 而不应用移位会让整段音高
  差八度；非整数/空/自闭合判 `invalid_clef_octave_change`（不按 0 猜）。
- 拍号/多谱表/导航/八度移位/提示音符不静默忽略：每个 `<time>` 重置 beats/beat-type
  （上一小节的值不串到下一拍号），`<beats>` / `<beat-type>` 必须为正整数，`abc`、`3+2`、
  `4.0`、`0` 判 `invalid_time_signature`，缺任一项或空 `<time>` / 自闭合 `<beats/>` 判
  `missing_time_signature`（不按 4/4 猜）；重复同一拍号放行，拍号中途变化判 `time_change`
  （不取最后一个拍号）；`<senza-misura/>`、一个 `<time>` 多个 `<beats>`/`<beat-type>`、
  嵌套 `<time>`/`<interchangeable>` 判 `unsupported_time_signature`。元素写法
  `<ending>`/`<segno>`/`<coda>` 与 `<sound>` 的 `fine`/`segno`/`coda` 属性（值非 `"no"`）
  统一判 `repeat_or_jump`；`<staves>` 大于 1 判 `multiple_staves`（即使音符只写 staff 1），
  非正整数/空/自闭合判 `invalid_staves`；`<octave-shift>` 判 `octave_shift`（不按未移位
  音高静默读入），`<cue/>` 提示音符判 `cue_note`。
- 音高/调号/divisions 元数据不静默回落：`<alter>` 非数字或空判 `invalid_alter`、小数半音
  （微分音，如 `0.5`）判 `unsupported_alter`（`-1.0` 这类整数小数照常收成 `-1`）；
  `<fifths>` 非整数判 `invalid_key_signature`、`<key>` 缺 `<fifths>` 判 `missing_fifths`、
  非传统 `<key-step>/<key-alter>` 判 `non_traditional_key`（都不按 C 大调 0 猜）；
  `<divisions>` 非正整数判 `invalid_divisions`（不沿用上一小节旧值、不按默认 1 猜）；
  非自闭合 `<sound dacapo="yes"></sound>` 与自闭合写法同样判 `repeat_or_jump`。
- 音名/八度/时值文本不静默截断或越界：`<step>` 必须是单个大写 C/D/E/F/G/A/B，
  `H`/小写/多字符 `CD`/空或自闭合一律判 `invalid_step`（不靠 `chars().next()` 截首字母）；
  `<octave>` 非整数（`abc`、`4.0`、空）判 `invalid_octave`（不按 4 猜）；折算 MIDI 超出
  0–127（如 octave 20 → 252、-5 → -48）判 `pitch_out_of_range`（不截断到边界音，MIDI 0/127 仍可用）；
  `<duration>` 非非负整数（`abc`、`8.0`、`-4`、空）判 `invalid_duration`，不再误报成 `missing_duration`。
- 时值只接受能落成单一传统时值（全/二分/四分/八分/十六分，含附点）的 `units`：
  缺 `<duration>`（`missing_duration`）、未声明 `<divisions>`（`missing_divisions`）、
  表外单位（`unsupported_duration`，如 32 分 / 附点全音符 / 舍入后落在 5 单位）**整份
  显式拒绝**，不再静默补成四分；三连音等非整数先舍入到最近 1/8 拍并报 `RoundingWarning`，
  舍入后落在表内才收（如 8/3 → 3 单位 = 附点十六分）。前端 `unitsToDuration` 同表、
  表外返回 `null`，`arrangeTranscript` / 入谱遇 `null` 整份不显示。
- **转谱产出的右手清一色「挑」**：`jianpu.rs:364,381,477` 三处候选构造写死 `RightAction::Tiao`，
  也不产滑音/装饰记号。实测 6 首真实琴曲的 `distinctActions = ["Tiao"]`、`slide` 全为 `null`——
  真实曲给渲染闸门带来 25 个新减字状态，却没有一个勾/抹/剔。这是**有意的位置**：
  编排解决「这个音在琴上能不能弹」，「该用哪个指法」是音乐判断，要做得先定规则（`CLAUDE.md` 非目标）。
- 字尾吟猱的 1.25em 溢出**已豁免未修**：`verify-ime-render.mjs` 把「非绰/注/急的字尾吟猱 ≤1.3em」
  记为 `waived` 并逐条打印（V-051「大九勾四吟」）。降级到 SVG 不算修复——那个组件只对「抹」实现了尾饰。
- 编排拒绝只有两支写实：`TargetOctaveUnreachable` 实到（音域边界，三种定弦给出同一集合）；
  `NoCandidate` 经 `place()` 走不到，类型里留着是为了契约完整，文案不吹它。
- 图片（OMR）与 MIDI 未做：见上表，OMR 是感知问题，必须落人工逐格校正。

## W4 四条准入与页签口径（2026-12-26）

`/translate` 五线谱页签是否标「（可用）」由 `musicxml-status.ts` 的
`MUSICXML_AVAILABLE` 派生，不靠手改文案：

- (a) 适配器单测 + WASM 导出：`cargo nextest run --all-features -E "test(musicxml)"`（28 条）
  与 `notation_import_musicxml` 导出；
- (b) 真实曲金标准：`cargo nextest run --all-features --test musicxml_golden`（10 条）；
- (c) 声部 / 连音 / 反复与跳转 / `<backup>` / 缺 `<duration>` / 表外时值 / 坏音高·音名·八度·
  越界 MIDI·调号·divisions 元数据 / 拍号·多谱表·八度移位·提示音符 / 压缩记谱（`<multiple-rest>`·`<measure-repeat>`·`<beat-repeat>`·`<slash>`） / 移调谱号八度移位显式拒绝：同上 `test(musicxml)` 拒绝用例；
- (d) `IssuesPanel` 逐条归因：`issues-panel.test.tsx`、`translate-page.test.tsx`、
  `musicxml-mode.test.tsx` 20 条定向用例；
- 端到端：`node scripts/verify-musicxml.mjs` 31 份夹具（25 构造 + 6 真实曲，覆盖双调号对照、
  三环归因、时值边界与坏音名·八度·越界元数据·拍号·多谱表·导航·八度移位·提示音符·压缩记谱·移调谱号八度移位拒绝）。

四条全绿 → 页签文案 `五线谱（MusicXML）（可用）`；任一退回把 `MUSICXML_AVAILABLE`
改 `false`，页签自动标「（开发中）」，`MusicXmlMode` 首行显示
「五线谱文件导入开发中，可先用简谱体验同一套归位/编排」。`verify-frozen-features`
仍守 `pages=12/12 routes=36/36 navTop=3/3`。

## 结构化中间层出口（2026-12-25 落地）

- 核心：`structured_export.rs::format_json / parse_json`，WASM 导出 `format_score_structured`、
  `parse_structured_json`（导出面 76 → 78）；前端薄壳 `score-export.ts::formatScoreAsStructured`，
  工具栏「导出」下拉新增「结构化 JSON」（文件后缀 `.score.json`，MIME `application/json`）。
- 每音同时带 `pitch{number, octave, duration, dotted}`、`fingering`（9 字段 JianziState）、
  `section`、`lyric`；顶层有 `schemaVersion`、`meta`、`sections`、`bars`、`lossy`。
- 小节 / 分段口径与文本导出（`score_text.rs`）逐条对齐：段首重置小节号为 1，段内按拍数累加。
- 有损项显式（对齐 L-034，不是无声丢失）：`id`（读回按下标重建为 `structured-N`）、
  `lianmei`（编辑期联袂关系，不进中间层）。`lossy` 数组逐项带理由；读回不允许未声明字段漂移。
- **读回拒绝未声明字段（2026-12-27）**：`StructuredDocument` / `Meta` / `LossyField` /
  `SectionSummary` / `BarSummary` / `StructuredNote` / `SectionOut` / `Pitch` 与共用的
  `JianziState` 全部启用 `deny_unknown_fields`。外部结构化 JSON 在顶层、题跋、有损清单、分段、
  小节、音符、段标、音高节奏、指法任一层多一个未声明字段都 `Err`（`结构化曲谱解析失败：unknown
  field ...`），不再静默忽略——记谱数据是用户意图的载体，静默丢一个不认识的字段等于允许弹错一个音。
- 往返闸门 `scripts/verify-roundtrip.mjs`：真实 WASM 导出→读回，校验音数 / 指法 / 音高节奏 /
  歌词 / meta / 分段 / 小节；另对导出文档逐层插 9 个未声明字段探针，要求读回抛错并点名字段；
  自测 21 项（干净夹具 + 17 条变异 + 3 条未声明字段严格性自测，逐条核对失败原因片段）。
- 边界：可导出时值沿用文本导出口径（全 / 二分 / 四分 / 八分 / 十六分，其余报错并指明第几音）；
  既有 PNG / SVG / PDF / MIDI / 文本码 / 简谱出口一个字节未动（并行出口）；不承诺完整 MEI
  （任务 10.1 仅登记）。

## 下一步

1. ~~MusicXML 适配器~~：`musicxml.rs` 已导出 `notation_import_musicxml`，28 条单测 + 31 份夹具守着；
   `<backup>` / 多声部 / 多谱表 / 连音线 / 反复与跳转 / 拍号异常与中途变化 / 八度移位 / 提示音符 /
   压缩记谱（多小节休止·小节重复·拍重复·斜线记谱）/ 移调谱号八度移位 / 变调记号 / 坏音高·音名·八度·越界·调号元数据
   均**显式拒绝**并带 `location`。
2. ~~转谱一级页面~~：`/translate` 的「简谱数字 / 五线谱（MusicXML） / 减字文本码」三页签改为
   **数组驱动**（id 只写一遍，面板由 id 派生），未新增页面或路由；点击行为按标签倒推断言（见 L-053）。
3. ~~金标准曲目~~：31 份夹具（25 构造 + 6 真实琴曲）+ 减字黄金集 111 条，且黄金集是**派生数据**——
   `gen-ime-golden.mjs --check` 逐字节对账，手改夹具即红。
4. 指法选择规则（勾/抹/剔到底按什么挑）：**未做**，需要先有可评审的音乐规则，不是先写代码。
5. 连续滑音（绰/注/急）在转谱产出里为 0：**未做**，同上——它是指法规则的一部分，不是渲染问题。
6. MIDI 适配器：调号要按音高类别集合反推，比 MusicXML 弱，排在真实曲库扩量之后。
