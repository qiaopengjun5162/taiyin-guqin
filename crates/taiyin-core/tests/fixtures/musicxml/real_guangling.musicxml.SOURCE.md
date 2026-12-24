# real_guangling.musicxml · 来源与边界

**曲名**：《广陵散》—— 魏晋即有传谱，现存最早见于明代《神奇秘谱》（1425），公有领域。

**查证到的事实**：《广陵散》用**慢商调**，即**慢二弦**（降低**大二度**）
使二弦与一弦同音；因为二弦象「臣」而与象「君」的一弦同音，
古人认为不宜于君王前弹奏
（[广陵散 · 维基百科](https://zh.wikipedia.org/zh-cn/%E5%B9%BF%E9%99%B5%E6%95%A3)、
[正调的定弦](http://www.chnmusic.cn/yybk/2015/1015/496.html)、
[古琴十一种定弦一览](https://lingxian.app/blog/guqin-dingxian-yilan)）。
本仓库 `docs/competitive-analysis.md` §17.5 独立复核过同一件事，
并纠正了一个很容易犯的错：**「慢二弦（全）」的「全」是全音不是半音** ——
按半音算出 C D♭ F G A C D「无宫可容」，按全音算出 C C F G A C D 才对上
「慢商调标 C 外调」。这条结论有可复跑脚本 `scripts/derive-tunings.mjs`。

> ⚠️ 写这份夹具前我一度按记忆把慢二弦当成降半音，若照此写就会在谱面上放一个
> 根本不存在的 D♭，然后测试全绿、结论全错。上面这条复核救了它。
> **定弦不能猜** —— 与 `docs/overview.md:351` 是同一条纪律。

**旋律是示意**：一弦、二弦同音（C2）这个《广陵散》最著名的声响特征被保留，
音的走向与节奏不是逐音转写。

**实测行为**：C2 = MIDI 36 = 正调一弦散音，是这件乐器的**最低散音**。
在 1=F 框架里它是 `5` 加**两个低音点**记的那个 5，即 `octave = -1`，
`place` 与 `arrange` 都**给得出**落点（0 issues / 0 unplaced）。
这条钉住的是「别把低音误判成超范围」：`PLACEMENT_WINDOW` 下界正是 36，
边界音必须可用，否则所有低音曲目都会被错报。

配套事实（同一次实测扫出，见 `docs/articles/material/`）：编排环够不着的集合是
**`octave=-2` 全部七级**，以及 **`octave=-1` 的 1/2/3/4**（F1 G1 A1 B♭1，
均低于一弦散音，物理上不存在）。`crates/taiyin-core/src/jianpu.rs`
的 `test_unplaced_matches_every_blank_selection` 扫这个集合。
