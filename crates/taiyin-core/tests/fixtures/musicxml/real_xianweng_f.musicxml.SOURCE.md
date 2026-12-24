# real_xianweng_f.musicxml · 来源与边界

**曲名**：《仙翁操》（传统入门琴曲，公有领域）。

**旋律依据**：骨架与本仓库 `apps/web/src/lib/example-scores.ts` 的
`xianwengcao`（仙翁操·片段）逐项一致 —— 简谱 `5 3 1 | 2 3 5 — | 5 5`，
本站统一按 1=F、三弦为宫记谱。**这是自转谱**：把已在本仓库人工校对过的
简谱骨架反向铺成五线谱音高，不是对某一部古谱（《风宣玄品》《琴学入门》……）
的逐音译谱。

**定弦依据**：正调一弦至七弦为 C-D-F-G-A-c-d，三弦（F）为宫
（[古琴弦式 · 维基百科](https://zh.wikipedia.org/zh-cn/%E5%8F%A4%E7%90%B4%E5%BC%A6%E5%BC%8F)、
[古琴教学 · 正调的定弦](http://www.chnmusic.cn/yybk/2015/1015/496.html)）。
故 `<key><fifths>-1</fifths></key>`（一个降号 = F 大调），
`1=F` 时度数为 1→F2(41)、2→G2(43)、3→A2(45)、5→C3(48)、6→D3(50)，
与 `crates/taiyin-core/src/jianpu.rs` 的 `PITCH_BASE_MIDI = 41` 对齐。

**节奏**：4/4、`divisions=8`；小节线与附点是夹具编排，不代表原谱板拍。

**版权**：传统曲目，无现代编者权利主张，公有领域。

**本夹具锁住的行为**：真实琴曲的自然音在五线谱 → 简谱三环
（import → place → arrange）全程零 `issues`、零 `unplaced`，
且归位结果与 `pitches` 等长。这是「正常情况不该报错」的那一半。
