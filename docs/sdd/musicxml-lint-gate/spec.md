# MusicXML 导出乐理门禁规格（musicxml-lint 吸收）

来源：robertDouglass/musicxml-lint（2026-12-22 创建，动态 2026-12-30），
<https://github.com/robertDouglass/musicxml-lint>。
已核验 README 原文：先按官方 MusicXML 4.0 schema 校验，再查 schema
表达不了的乐理规则——每声部是否装得进小节、声部内音符是否重叠、
连音线/连线/符杠/歌词有始是否有终；并列明合法例外（弱起、末小节、
implicit、反复旁短小节、一小节写成两小节、自由拍 senza-misura、
non-controlling、forward 静默、cue 音符、连音组 divisions 太粗、
音符跨小节线后回退）。MIT，只借门禁形状，不引依赖、不复制代码，
其语料统计说法不引用。

## 人话

格式对不等于乐理对：一小节 4/4 塞进五拍，schema 照样通过，
别的软件打开就错位。太音导出 MusicXML 前加一道门：schema 先过，
再逐小节逐声部算拍数，合法例外先列清，塞超了就拦下不导出。

## 判定（吸收 4/5）

1. 吸收：两层门禁——schema 4.0 先过，乐理规则后查，任一层不过不导出。
2. 吸收：逐小节逐声部拍数自洽，超满/不足逐条点名（part/bar/voice）。
3. 吸收：合法例外显式登记（弱起/末小节/implicit/自由拍/non-controlling
   等），例外只免它该免的方向，弱起不能免超满。
4. 吸收：连音线/连线/符杠/歌词有始无终拦截；声部错位（parts-apart）
   除 non-controlling 外拦截。
5. 不吸收：上游 CLI 本体与 W3C schema 文件分发，太音只做导出侧校验形状，
   真 schema 校验接线另议。

## 验收标准

- schema 版本不是 4.0 或 schema 未通过，拒绝导出。
- 空谱、重复（part, bar, voice）登记拒绝。
- 五拍样本：一小节容量 4 拍、声部实际 5 拍、无例外，必须拦下并点名。
- 超满只许自由拍/non-controlling/跨小节线回退/cue 音符例外免除；
  不足只许弱起/末小节/implicit/反复旁短小节/一小节两写/自由拍/
  non-controlling/forward 静默/连音组粗 divisions 例外免除；
  例外用错方向（如弱起免超满）拒绝。
- 容量为零只许自由拍；实际拍数为零拒绝（forward 静默须登记例外）。
- 有始无终的连音线/连线/符杠/歌词逐条点名拒绝。
- 声部错位未标 non-controlling 拒绝。
- 绕过门禁恒拒绝；宣称可导出只在全过时成立。

## 缺口

真实 MusicXML 导出接线（逐小节拍数从导出产物计算）、真 XSD schema
校验执行、声部重叠与 divisions 连音组精确计算、前端导出拦截提示。
规格与纯校验先行，未接执行路径。
