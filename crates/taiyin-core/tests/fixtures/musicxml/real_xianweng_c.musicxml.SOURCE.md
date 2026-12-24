# real_xianweng_c.musicxml · 来源与边界

**曲名**：《仙翁操》（公有领域），与 `real_xianweng_f.musicxml` **同一旋律骨架**。

**为什么存在**：`tasks.md` REQ-GOLD-1① 要求夹具集覆盖至少一种非 F 调号。
真实世界的 MusicXML（MuseScore 导出、教学用简谱对照谱）什么调号都有，
而 `notation::transposition_for_key` 是按 `<fifths>` 分派的 —— 只测 `-1`
等于只测了移调量为 0 的那一支，其余 23 个调号全靠「显然会对」的信念撑着。

**这里做的是什么**：把同一句旋律整体移低纯四度、按 1=C（`fifths=0`）重记。
**调号与音高是夹具编排**，不是原谱另有一种记谱法——不要拿这个文件去说明
《仙翁操》「本来是 C 调」。旋律骨架本身仍取自本仓库
`example-scores.ts` 的 `xianwengcao`。

**要锁住的不变量（乐理，不是巧合）**：1=F 框架下的度数是「相对宫音」的量，
与谱面用哪个调号记无关。`fifths=0` 的移调量 `transposition_for_key(0) = +5`，
恰好把 C-D-E-G-A 推回 F-G-A-C-D，所以两份夹具的
`(number, octave)` 序列**必须逐音相同**。闸门就是这么断言的。
一旦有人「顺手」把移调量改成按大调主音直接减，这条立刻红。
