# 规格：五线谱入口（MusicXML → 减字谱）与五线对照缺口

> 按 [`docs/sdd/README.md`](../README.md) 模板填写。本规格是**追认 + 缺口登记**：
> 五线谱入口的主干已经实现并在跑（见 §1 核查表），本文把既有行为钉成
> REQ/AC 供追溯，并把真正的剩余缺口（减字 → 五线对照/回写）单独登记为
> 草稿需求。2026-12-29 用户确认先做分期 (a) 只读五线对照视图：
> 纯前端薄壳复用既有 `formatAlignedRows` 派生，不新增乐理规则；
> 分期 (b) MusicXML 导出/回写仍为草稿，进入实现前须先确认 §7
> 待确认项，再补同目录 `design.md` / `tasks.md`（SDD 铁律 1）。

- 状态：REQ-001～REQ-007、REQ-009 已完成（追认）；REQ-008(a)
  只读五线对照视图已实现（见 §8 进度表）；REQ-008(b) MusicXML
  导出/回写草稿（待确认）
- 需求 slug：`staff-notation-entry`
- 关联：[`docs/notation-import.md`](../../notation-import.md)（架构与验证总述）、
  [`docs/competitive-analysis.md`](../../competitive-analysis.md) 二十二章 22.4 /
  二十三章 23.2–23.4（PR #79）、[`docs/absorption-audit.md`](../../absorption-audit.md)
- 同目录文档：design.md / tasks.md 尚未建立（REQ-008(b) 确认后再补；
  008(a) 为既有派生的薄壳展示，口径钉在本文 REQ-008）

## 1. 背景与问题

PR #79 竞品档案（七弦谱桥 AI）写道「五线谱入口是我们的真缺口」「无五线谱
入口」。2026-12-29 写本规格前逐项核查仓库，该判断与代码现状不符：

| 核查项 | 现状（main@078c7a0） | 证据 |
|---|---|---|
| MusicXML 适配器 | ✅ 已实现，28 条单测 | `crates/taiyin-core/src/musicxml.rs`（1640 行） |
| 归位（调号移调 + 落 1=F 网格） | ✅ 已实现 | `crates/taiyin-core/src/notation.rs`：`transposition_for_key` / `choose_octave_offset` / `midi_to_jianpu` / `place` |
| 指法编排 | ✅ 与简谱共用 | `jianpu.rs` 候选生成 + Viterbi 整段编排 |
| 前端入口 | ✅ `/translate` 三页签，页签标「五线谱（MusicXML）（可用）」由 `MUSICXML_AVAILABLE` 派生 | `docs/notation-import.md` W4 四条准入（2026-12-26 全绿） |
| 金标准 | ✅ 31 份夹具（25 构造 + 6 真实琴曲） | `tests/fixtures/musicxml/`、`musicxml_golden.rs` 10 条、`scripts/verify-musicxml.mjs` |
| 减字 → 五线对照/回写 | 🟡 对照已做、回写未做 | 四行对齐 staff 音名行（`aligned_rows.rs::staff_name`，PR #62/#68）+ 2026-12-29 只读对照补齐（选中/播放高亮、频率/音分、休止、边界注）；仍不是五线谱面 engraving，也不能导出 MusicXML |

误判来源：22.4 记的是「转谱单向、没有**回写**五线谱」，23 章转述时把
「无回写」读成了「无入口」。两个问题的影响不同：

- 入口不存在 → 教师/院校的五线谱来稿接不住（实际已能接，见上表）；
- 无对照/回写 → 会读五线谱的人打谱时没有逐音对照面，太音产出也不能
  回到 MuseScore 等五线工具链（这条仍成立，是本规格登记的真缺口）。

本规格因此做两件事：(a) 把已实现入口的行为写成可追溯的 REQ/AC，防止
再次误判或回归；(b) 把对照/回写缺口写成草稿 REQ，待确认形态后再走
design/tasks。架构总述仍以 `docs/notation-import.md` 为单一真相，本文
只钉需求与验收，不复制其论证。

## 2. 目标

- G-001：五线谱来稿（MusicXML）能进既有编排链出减字候选，行为有 REQ/AC
  可查，不再被误记为「无入口」。
- G-002：入口的失败一律可归因：结构性不支持整份拒绝并指名，单音表示
  不了逐条报出，永不静默猜测或吸附。
- G-003：减字 → 五线只读对照可用（逐音对齐、选中/播放高亮、音高
  派生口径明说）；回写/导出缺口有明确规格草稿与待确认清单，确认后
  可直接进入 design，不必重新考古。

## 3. 范围

### 3.1 范内（做）

- 追认并钉死既有 MusicXML 入口：输入形态、音高/时值映射、归位、编排
  复用、与简谱共管线、错误诊断、入口文案口径（REQ-001～007、009）。
- 实现只读五线对照视图分期 (a)（REQ-008(a)）；登记回写/导出草稿
  需求与待确认项（REQ-008(b)、§7）。
- 同步纠正竞品档案 23.2–23.4 与吸收台账中的误记。

### 3.2 范外（明确不做）

- **五线谱编辑器**：不做谱面点选录入、拖拽改音、排版 engraving。入口是
  文件导入，不是第二个打谱面（永久不做，除非另开需求推翻定位）。
- **图片识谱（OMR/OCR）**：感知问题，产出必须落人工逐格校正，另开需求；
  本规格的确定性管线不引入模型（见 notation-import「AI 在哪儿」）。
- **MIDI 入口**：调号信息弱、需反推，排在 MusicXML 之后，另开规格。
- **多声部/多谱表/和弦/连音线/反复跳转展开**：首期一律显式拒绝
  （REQ-007），不做「取第一声部」式静默降级；是否放宽见 §7 待确认。
- **指法音乐判断**：转谱右手清一色「挑」、无滑音/装饰，是既有有意边界；
  勾/抹/剔选择规则另开需求，不在本规格内顺手改。
- **半音进网格**：升五级、和声小调升七级等进 `issues` 报出，不吸附、
  不扩 `JianpuNote` 模型（扩模型是记谱规则变更，须另走 SDD + 形式化对照）。

### 3.3 后续事项

- `.mxl`（压缩 MusicXML）支持与否：核心 `import_json` 只收 XML 文本，
  仓库内未见解压层；MuseScore 默认导出常为 `.mxl`，这是入口可用性的
  真实摩擦点，登记 §7 待确认，不在本规格内实现。
- 真实曲金标准扩量（现 6 首）：扩量时同步更新 notation-import 计数口径，
  不在本文抄第二份数字。

## 4. 功能需求

### REQ-001：输入形态——MusicXML 文本，单 part / 单 voice / 单 staff 子集

- 描述：入口接受 MuseScore / Finale / Sibelius 等导出的 MusicXML
  （`score-partwise`）文本；只承诺单 `<part>`、单 voice、单 staff 的
  最小子集，超出子集的结构按 REQ-007 整份拒绝。
- 输入 / 前置条件：`{"source": "<MusicXML 文本>"}`（WASM 导出
  `notation_import_musicxml` / 核心 `musicxml::import_request_json`）。
- 输出 / 后置条件：成功时产出事件序列（音符/休止、MIDI 音高、时值、
  小节与小节内下标、原谱升降号）+ `fifths` + 拍号 + `warnings`；
  休止也占位，守住与原谱的下标对齐。
- 边界与失败路径：根元素非 `score-partwise`、XML 截断/畸形 →
  `E_MUSICXML_PARSE` 结构化报错，不 panic、不产半截谱。

### REQ-002：音高映射——step/alter/octave → 绝对音高，不猜

- 描述：`<step>`（单个大写 C/D/E/F/G/A/B）+ `<alter>` + `<octave>`
  折算 MIDI 音高；调号读 `<fifths>` 整数。适配器只产绝对音高，
  不做移调、不做落地（那是归位段的事）。
- 输入 / 前置条件：REQ-001 的事件流。
- 输出 / 后置条件：`pitches` 与 `pitchesToSource`（音高 → 原谱事件下标）
  一一对应，供归因表逐音回指原谱位置。
- 边界与失败路径：坏 step（`H`/小写/多字符/空）判 `invalid_step`，
  不截首字母；`<octave>` 非整数判 `invalid_octave`，不按 4 猜；
  折算 MIDI 超出 0–127 判 `pitch_out_of_range`，不截断到边界音；
  `<alter>` 非数字判 `invalid_alter`、小数半音（微分音）判
  `unsupported_alter`（`-1.0` 类整数小数照常收）；`<fifths>` 非整数/
  缺失/非传统调号分别判 `invalid_key_signature` / `missing_fifths` /
  `non_traditional_key`，不按 C 大调 0 猜。

### REQ-003：时值映射——divisions → 1/8 拍单位，表外时值拒绝

- 描述：`<duration>` 按当前 `<divisions>` 折算为 1/8 拍单位
  （`duration_units`）；只接受能落成单一传统时值（全/二分/四分/八分/
  十六分，含附点）的单位数，与简谱侧时值表同表。
- 输入 / 前置条件：每音 `<duration>` + 已声明的 `<divisions>`。
- 输出 / 后置条件：每事件带 `duration_units`；三连音等非整数先舍入到
  最近 1/8 拍并报 `RoundingWarning`（原值/舍入值都给），舍入后落在
  表内才收。
- 边界与失败路径：缺 `<duration>` 判 `missing_duration`、未声明
  divisions 判 `missing_divisions`、表外单位（如 32 分、附点全音符）
  判 `unsupported_duration`，整份显式拒绝，**不静默补成四分**；
  `<duration>` 非非负整数判 `invalid_duration`；`<divisions>` 非正
  整数判 `invalid_divisions`，不沿用上一小节旧值、不按默认 1 猜。
  前端 `unitsToDuration` 同表、表外返回 `null`，遇 `null` 整份不显示。

### REQ-004：归位——绝对音高进 1=F 网格，表示不了的报出不吸附

- 描述：`notation::place(pitches, fifths)` 三步：调号 → 移调量
  （`transposition_for_key`，只由调号决定，调式不参与）；挑八度偏移
  （`choose_octave_offset`，让尽量多的音落进正调音区）；落地
  （`midi_to_jianpu`，音高 → 数字 + 八度）。
- 输入 / 前置条件：REQ-002 的 `pitches` + `fifths`。
- 输出 / 后置条件：`JianpuNote` 序列 + 逐音 `issues`；八度按谱面记号
  收（±2），不按内部存储范围收。
- 边界与失败路径：半音、超八度音进 `issues` 逐条报出并保留原谱下标，
  不吸附到邻音、不阻塞其余音；同调号大小调移调量相同（A 小调不按
  「不移调」处理，防二级全灭，见 notation-import 反直觉结论）。

### REQ-005：指法推导复用编排——不另写第二套指法逻辑

- 描述：归位产出的 `JianpuNote` 序列进既有 `jianpu.rs` 候选生成 +
  Viterbi 整段编排（多候选 + 分句 + 代价表），与简谱入口同一条链；
  五线侧不新增候选构造、不复制代价表。
- 输入 / 前置条件：REQ-004 的 `JianpuNote` 序列与定弦选择。
- 输出 / 后置条件：减字候选/整句路径；排不出的音留白，`unplaced`
  带原因逐条进归因（不编造指法）。
- 边界与失败路径：编排拒绝原因只报实到分支（如
  `TargetOctaveUnreachable`），不吹走不到的分支；右手清一色「挑」、
  无滑音/装饰为已知边界，UI/文案不得暗示已做指法音乐判断。

### REQ-006：与简谱入口共用管线——分叉只在适配器

- 描述：三段管线（适配器 → 归位 → 编排）中，简谱数字适配器
  （`jianpu_parse.rs`）直接产 `JianpuNote`、不过归位；MusicXML 适配器
  产绝对音高、必过归位；归位之后两路完全共用编排、归因与入谱路径。
- 输入 / 前置条件：任一入口的输入。
- 输出 / 后置条件：同一旋律经简谱与经 MusicXML（同调号）导入，编排
  结果一致；差异只允许来自适配器层（时值/调号信息量不同）且可归因。
- 边界与失败路径：任何一路新增乐理规则必须落归位/编排共用层；
  在适配器里私藏移调或指法规则视为超范围，评审打回。

### REQ-007：错误诊断——两类失败分开，永不静默

- 描述：结构性不支持整份拒绝（`fatal`：`code` / `reason` / `message` /
  `location`），不产半截谱；单音表示不了逐条进 `issues`（REQ-004）。
  前端 `IssuesPanel` 逐条归因展示，不吞、不合并成一句「导入失败」。
- 输入 / 前置条件：任一导入尝试。
- 输出 / 后置条件：用户能从报错定位到「哪一小节/哪个音/什么结构」，
  并知道是整份被拒还是单音留白。
- 边界与失败路径（均为整份拒绝、各自判因，明细以 notation-import
  「当前边界」为单一真相，本文只列类别）：多 part/多 voice/多 staff、
  `<backup>`/`<forward>`、和弦、装饰音、连音线、反复与导航
  （含 `<sound>` 属性写法）、移调乐器、移调谱号八度移位
  （`clef_octave_change`）、八度移位线、提示音符、压缩记谱
  （多小节休止/小节重复/拍重复/斜线记谱）、拍号异常与中途变化、
  调号中途变化。非零/畸形的元数据一律判因，不按默认值猜（REQ-002/003）。

### REQ-008：减字 → 五线对照/回写——(a) 只读对照已实现，(b) 导出草稿

- 描述：让会读五线谱的人在打谱时有逐音对照面，且/或让太音产出能回到
  五线工具链。分两期：(a) 只读五线对照视图（2026-12-29 用户确认先做，
  已实现）；(b) MusicXML 导出/回写（草稿，未实现）。现有四行对齐
  staff 音名行是派生展示，不冒充五线谱面 engraving。
- 输入 / 前置条件：工作台当前谱面（减字 + 定弦 + 基准音）。
- 输出 / 后置条件 (a)（已实现）：四行对齐面板五线行逐音与简谱/减字/
  TAB 同列；选中列（`editingIndex`）蓝底、播放列（`playingIndex`）
  琥珀底分色高亮，同列时播放优先（与 ScoreView 口径一致）；五线格
  显示核心派生的音名 + 频率 `frequencyHz`（Hz）+ 距最近平均律音名的
  偏差 `centsDeviation`（带符号音分 ¢），休止显「休止」（不显核心的
  `rest`），推不出显「—」并沿用回溯下一步。纯前端薄壳复用
  `formatAlignedRows`，不在前端重算音高/拼写。
- 派生拼写口径 (a)：音名由弦徽/定弦派生的实音高（泛音亦按实音高）
  取最近平均律音名，升号拼写（如 F#，不写 G♭），偏差以音分标出；
  这是派生拼写，不是原谱拼写，也不按调号改写同音异名。口径注随
  面板上屏。
- 边界注 (a)：面板明说只读对照、非 engraving——不能在五线行改音、
  不回写减字谱、不导出 MusicXML；导入侧 `.mxl`（压缩 MusicXML）
  暂不支持，请导出 `.musicxml`；多声部/多谱表 MusicXML 整份拒绝，
  不静默取第一声部。
- 输出 / 后置条件 (b)（草稿）：MusicXML 导出（单 part/单 voice 子集，
  与 REQ-001 导入子集对称），可被 MuseScore 打开且能被本入口读回。
  音高源复用 pitch 层 / `aligned_rows` 派生，缺徽位推不出音高时明说
  不猜；时值用 REQ-003 同表反向映射，表外时值报错指名第几音，
  不静默改时值。
- 边界与失败路径：(b) 的升降号拼写（同音异名，如 F♯ vs G♭）须按
  调号/定弦给确定规则并写进 design，不许按 MIDI 数值随手选——(a) 的
  升号派生拼写只服务只读对照，不预先决定 (b) 的导出拼写；泛音/散音
  的导出记法（实音高 vs 记谱音高）同样待 (b) design 定。以上未定前
  不写 (b) 代码。

### REQ-009：入口口径——文案与档案不得再称「无五线谱入口」

- 描述：`/translate` 页签「可用/开发中」由 `MUSICXML_AVAILABLE` 派生
  （W4 四条准入），不手改文案；竞品档案、pitch、台账中涉及五线谱的
  判断须区分「入口（已有）/ 对照回写（缺口）」。
- 输入 / 前置条件：任何对外文案或档案修订。
- 输出 / 后置条件：读者能一眼分清已有与缺口，不重演 23 章误记。
- 边界与失败路径：准入任一退回时把 `MUSICXML_AVAILABLE` 改 `false`，
  页签自动标「（开发中）」并显示降级文案，不靠人记得改字。

## 5. 非功能约束

- NFR-001：确定性。核心链路无 AI、无网络、无随机：同输入同输出，
  可离线穷举回归（notation-import「AI 在哪儿」）。
- NFR-002：单一真相。时值表、归位规则、拒绝判因各只有一份实现；
  前端只做薄壳与展示，不抄乐理规则（分层闸门守）。
- NFR-003：验证分层。有限域穷举 + 全域往返 + 独立实现对拍 + 真实曲
  金标准四层（notation-import「测试四层」）；新增防线须变异验证能红。

## 6. 验收标准

> REQ-001～007、009 为追认 AC：验证命令指向既有测试，本文落盘时以
> notation-import 记录的 W4 全绿为准；后续改动触碰对应模块时须重跑。
> REQ-008(a) 为已实现 AC（AC-010）；REQ-008(b) 为草稿 AC（AC-011），
> 实现 PR 须逐条给出验证证据后才算完成。

- AC-001（REQ-001）：Given 单 part/单 voice 的 MusicXML（含休止），
  When 导入，Then 事件序列与原谱逐音对齐、休止占位。
  验证：`cargo nextest run --all-features -E "test(musicxml)"` 中
  `parses_notes_rests_and_pitches_to_source` 通过；变异：让休止不占位
  时该用例变红。
- AC-002（REQ-001/007，负向）：Given 多 part 或多 voice/staff 的谱，
  When 导入，Then 整份拒绝且 `reason` 指名，不产半截谱。
  验证：同上命令中 `rejects_multiple_parts`、
  `rejects_multiple_voices_and_staves`、
  `rejects_backup_forward_tie_chord_grace_repeat_transpose` 通过。
- AC-003（REQ-002，边界）：Given octave 使 MIDI 恰为 0/127 与超出
  0–127 的音，When 导入，Then 前者可用、后者判 `pitch_out_of_range`
  不截断。验证：`malformed_pitch_text_is_rejected_not_truncated_or_guessed`
  与 `every_step_letter_maps_to_its_semitone` 通过。
- AC-004（REQ-002/003，负向）：Given 缺 `<duration>`、未声明
  divisions、表外时值、坏调号元数据，When 导入，Then 分别判因整份
  拒绝，不回落四分/不按默认猜。验证：
  `missing_duration_is_rejected_not_defaulted_to_quarter`、
  `missing_divisions_is_rejected_not_guessed_as_one`、
  `unsupported_duration_units_are_rejected_not_defaulted_to_quarter`、
  `key_signature_requires_explicit_integer_fifths`、
  `malformed_divisions_is_rejected_not_reused` 通过。
- AC-005（REQ-003）：Given 三连音时值，When 导入，Then 舍入到最近
  1/8 拍并报 `RoundingWarning`（原值/舍入值齐全）。
  验证：`rounds_non_integer_durations_with_warning`、
  `every_supported_single_note_duration_is_accepted` 通过。
- AC-006（REQ-004）：Given 全部调号，When 归位，Then 整音阶都落在
  1=F 网格；半音音进 `issues` 不吸附。验证：notation 穷举用例
  `every_key_signature_maps_its_whole_scale_onto_the_grid` 与
  `midi_round_trips_through_the_playback_contract`（0..=127 × 位移）
  通过；`cargo nextest run --all-features --test musicxml_golden`
  10 条真实曲回归通过。
- AC-007（REQ-005/006）：Given 同一旋律的简谱文本与 MusicXML，
  When 分别导入，Then 编排结果一致，排不出音 `unplaced` 带原因。
  验证：`node scripts/verify-musicxml.mjs` 31 份夹具端到端绿；
  前端 `musicxml-mode.test.tsx` / `issues-panel.test.tsx` /
  `translate-page.test.tsx` 定向用例绿。
- AC-008（REQ-007，负向）：Given 压缩记谱、移调谱号八度移位、拍号
  中途变化、导航记号，When 导入，Then 各自判因整份拒绝。
  验证：`compressed_measure_notation_is_rejected_not_read_as_one_measure`、
  `clef_octave_change_is_rejected_not_read_at_written_octave`、
  `time_signature_requires_positive_integers_and_rejects_mid_score_change`、
  `navigation_marks_in_elements_and_sound_attributes_are_rejected` 通过。
- AC-009（REQ-009）：Given W4 四条准入全绿，When 打开 `/translate`，
  Then 页签文案为「五线谱（MusicXML）（可用）」且由
  `MUSICXML_AVAILABLE` 派生。验证：notation-import W4 清单四条命令
  全绿；把常量改 `false` 时页签自动标「（开发中）」（前端定向用例守）。
- AC-010（REQ-008(a)，已实现）：Given 工作台一份含散音与休止的谱，
  When 打开四行对齐面板，Then 五线行逐音同列显示音名 + 频率（Hz）+
  带符号音分偏差，休止显「休止」不显 `rest`，派生拼写口径注与只读
  边界注（非 engraving、不回写、不导出 MusicXML、`.mxl` 不支持、
  多声部整份拒绝）上屏；选中列与播放列分色高亮、同列播放优先。
  验证：前端 `aligned-rows-panel.test.tsx` 定向用例（真实 WASM 派生）
  绿；变异：去掉播放优先或把休止改回 `rest` 时对应用例变红。
- AC-011（REQ-008(b)，草稿）：Given 工作台一份含散/按/泛与休止的谱，
  When 导出 MusicXML，Then 每音音高/时值与 pitch 层派生一致，缺徽位
  音明说不猜；导出文件经 REQ-001 入口读回，音高序列与原谱一致
  （往返）。验证：实现 PR 新增往返用例 + 变异验证（改坏升降号拼写
  规则时用例变红）；形态未确认前本条不生效。

## 7. 假设与待确认

- [x] 已确认（REQ-008 形态，2026-12-29）：先做只读五线对照视图
      分期 (a)（已实现）；MusicXML 导出分期 (b) 仍待确认，确认前
      008(b) 不进 design。
- [ ] 待确认（`.mxl`）：是否支持压缩 MusicXML 解压导入？核心只收
      文本，解压层放前端薄壳还是核心，须在 design 定；不支持则入口
      文案须明说「请导出 .musicxml」。
- [ ] 待确认（多声部放宽）：钢琴式双谱表/多 voice 来稿是否值得做
      「选声部」交互？现整份拒绝；放宽须新规格，不许静默取第一声部。
- [x] 已定（只读对照拼写，2026-12-29）：008(a) 升号派生拼写 +
      音分偏差 + 实音高（泛音同），口径注上屏，见 REQ-008。
- [ ] 待确认（导出拼写与泛音记法）：REQ-008(b) 的同音异名规则、
      泛音实音高/记谱音高导出记法，design 阶段定并回填本文；
      008(a) 口径不预先决定导出拼写。
- 假设：入口用户主要是教师/院校与会读五线谱的琴人，文件来自
  MuseScore 等工具导出；手写 MusicXML 不在承诺内（畸形输入只保证
  结构化报错）。

## 8. 变更记录

| 日期 | 变更 | 原因 | 影响（REQ/AC/任务） |
|---|---|---|---|
| 2026-12-29 | 初稿：追认既有入口 + 登记对照/回写缺口 | PR #79「无五线谱入口」与代码现状不符，核查后纠正 | REQ-001～009、AC-001～010 |
| 2026-12-29 | REQ-008 分期：(a) 只读五线对照已实现，(b) 导出仍草稿 | 用户确认先做只读对照补缺口（高亮/频率音分/休止/边界注） | REQ-008、AC-010/011、§7、进度表 |

## 9. 进度表（REQ-008）

| 分期 | 内容 | 状态 | 证据 |
|---|---|---|---|
| 008(a) 只读对照 | 五线行同列对照 + 选中/播放分色高亮（播放优先） | ✅ 已实现 | `aligned-rows-panel.tsx`、`score-workbench.tsx` 传 `editingIndex` |
| 008(a) 只读对照 | 音名 + `frequencyHz` + `centsDeviation`、休止显「休止」、派生拼写口径注 | ✅ 已实现 | 复用 `formatAlignedRows` 派生，`aligned-rows-panel.test.tsx` |
| 008(a) 只读对照 | 边界注：非 engraving / 不回写 / 不导出 MusicXML / `.mxl` 不支持 / 多声部整份拒绝 | ✅ 已实现 | 面板 `staff-compare-boundary` 上屏 + 定向用例 |
| 008(b) 导出/回写 | MusicXML 导出、往返读回、导出拼写与泛音记法 | ⏳ 草稿待确认 | AC-011、§7 待确认项 |

## 附：追溯矩阵

| REQ | 实现（既有） | 验证（既有） |
|---|---|---|
| REQ-001/002/003/007 | `musicxml.rs`（28 单测） | `test(musicxml)`、`verify-musicxml.mjs` 31 夹具 |
| REQ-004 | `notation.rs::place` | 穷举 + 往返 + `musicxml_golden` 10 条 |
| REQ-005/006 | `jianpu.rs` 编排、`jianpu_parse.rs` | 金标准 + 前端定向用例 |
| REQ-008(a) | `aligned_rows.rs` 派生 + `aligned-rows-panel.tsx` 只读对照薄壳 | AC-010，`aligned-rows-panel.test.tsx` |
| REQ-008(b) | 未实现（MusicXML 导出/回写） | AC-011 草稿 |
| REQ-009 | `musicxml-status.ts::MUSICXML_AVAILABLE` | W4 四条准入清单 |
