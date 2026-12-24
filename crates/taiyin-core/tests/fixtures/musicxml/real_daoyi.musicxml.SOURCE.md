# real_daoyi.musicxml · 来源与边界

**曲名**：《捣衣》—— 唐代 Puming 相传，古琴曲，公有领域。

**查证到的事实（本夹具的立身之本）**：《捣衣》用**降 E、紧二五七弦**
定弦（[经典琴谱 · 国琴网](https://www.guoqinwang.com/pudan/74874.html)），
即**蕤宾以外的清商调 / 姑洗调**：紧二、五、七弦
（[一百首传统古琴曲](https://zhuanlan.zhihu.com/p/415498807)：
「用紧二、五、七弦的姑洗调（清商调）」）。
本仓库自己算过一遍这张定弦表并留了记录：
`docs/competitive-analysis.md` §17.5 ——「✅ 自证通过（8）：
正调 F · 蕤宾 B♭ · 慢角 C · **清商 E♭** · 慢商 C · 无射 B♭ · 商调 D · 慢宫 G」，
判据是「七弦音高是否全部落在标注宫音的清乐七声内」。

**为什么它必然留白**：本站统一按 **1=F、三弦为宫** 记谱
（见 `example-scores.ts` 与 `docs/notation-import.md`）。
紧二弦 / 紧七弦得到的 E♭ 离宫音 F 差 10 个半音，
而 `crates/taiyin-core/src/jianpu.rs:74` 的
`DEGREE_SEMITONES = [0, 2, 4, 5, 7, 9, 11]`（宫 商 角 清角 徵 羽 变宫）
**没有 10 这一级**。所以归位环只能报 `chromatic`，不能吸附到 6 或 7 ——
吸附就是把错音伪装成对音，正是 REQ-ATTR-2 要禁止的事。

**旋律是示意**：音的具体走向与节奏不是从任何曲谱逐音转写的。
本夹具断言的只有「含紧二五七弦带来的 E♭」这一真实输入形态，
以及系统对它的诚实程度。

**实测数字（2026-12-24，真实 WASM 跑后登记；复跑见
`cargo test -p taiyin-core --test musicxml_golden` 的
`real_daoyi_*` 两条与 `node scripts/verify-musicxml.mjs`）**：

| 记谱框架 | `keyOffset` | `issues` | 留白位置 |
|---|---|---|---|
| `fifths=-1`（本站 1=F） | 0 | 2 条 `chromatic` | index 0（E♭3=51）、index 4（E♭2=39） |
| `fifths=-3`（清商本调 1=E♭） | +2 | 1 条 `chromatic` | index 9（A2=45） |

这条对比是夹具最有价值的部分：**留白的条数与位置由坐标系决定，
不是数据坏了**。换成本调记谱它就消掉一条、位置还挪走 ——
所以界面不能说「这谱有问题」，只能说「在 1=F 的七声网格里表示不了这个音，
该退给谁改」。同时别把它写成「换调就全好了」：`fifths=-3` 仍有 1 条。
