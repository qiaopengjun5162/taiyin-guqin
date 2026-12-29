# 架构借鉴：外部优秀项目给太音的启示

> 目的：不闭门造车。把古琴数字化领域与通用音乐排版领域里**已跑通的做法**读一遍，
> 明确哪些该拿、哪些不该拿、拿了之后具体改什么。
>
> 整理时间：2026-11-17。所有结论都附出处；标「待验证」的是尚未在本地实测的说法。

---

## 一、结论先行：四个真正值得拿的东西

| # | 借鉴点 | 出处 | 我们现在的状态 | 优先级 |
| --- | --- | --- | --- | --- |
| 1 | 减字谱是**上下文无关文法**，不是扁平字段 | alephpi/jianzipu | 只有 `GuqinNote{左手/徽位/右手/弦}`，表达不了撮式、旁注、联袂 | **高** |
| 2 | 谱字 = **布局(layout) + 字形(glyph)** 分层合成 | JianZiPu Font / alephpi | GSUB 连字 + SVG 四象限降级，471 字形封顶 | **高** |
| 3 | 域核心 / 绑定层 / 应用层**三层分离**，UI 不直连生成代码 | Rust shared-core 实践 | 页面与组件直接 import `taiyin-wasm` / `api` | **中高** |
| 4 | 正写(ortho) / 简写(abbr) 双输入模式 | alephpi/jianzipu | 只有一套连打文法，十/十一/十二/十三 有歧义 | 中 |

---

## 二、逐项展开

### 1. 减字谱是文法，不是字段（最重要）

`alephpi/jianzipu` 的开发指南把减字谱读法定义成**上下文无关语言**，归纳为四类语法形式：

1. **简单形式**：`[徽位指法短语 [指法 大指][数字 七徽 六分]][修饰 注][弦位指法短语 [指法 勾][数字 三弦]]`
2. **复杂形式 / 撮式**：`撮` + 两个子式（左手按一弦、右手弹另一弦），如「撮大七七三散四」
3. **旁注形式**：竖排夹注，如「上七徽九分」「二上七六」
4. **独体形式**：记号与联袂指法，可单独成谱字

并且给出语法分析树的完整结构。它还把读法分为**正写**与**简写**两种：

> 「大十二勾四」可以理解为「大指十徽二分勾四弦」或「大指十二徽勾四弦」。
> 鉴于十徽一分、二分、三分并不常用，我们**总是**把十一、十二、十三理解为十一徽、十二徽、十三徽。

**我们缺什么**：当前 `GuqinNote` 是扁平的六字段：

```rust
GuqinNote { note_type, left_finger, hui, right_action, string_number, compound, ornaments, duration }
```

这能表达「单音」，但表达不了：

- **撮式**：同一拍弹两根弦（两个 `(指法, 弦序)` 并列）→ 现在只能拆成两个音，节奏语义丢失；
- **旁注**：`上七徽九分` 这种两步走手位置移动 → 现在只能塞进 `ornaments`，是字形不是结构；
- **联袂四式**（分开/同声/应合/放合）→ 现在靠前端 `lianmei.ts` 在音符数组上**事后成组**，
  没进核心库，所以小程序/App 拿不到这份语义；
- **撮式与联袂的区别** → 前者是同时发声，后者是有先后或同时的复合，二者共用一套「成组」概念，
  但现在只有联袂有实现。

**怎么拿**：

- 在 `taiyin-core` 里把 `GuqinNote` 升级为**谱字节点树**：`Puzi` 枚举四类形式，叶子是现有的 `GuqinNote`。
- 把 `lianmei.ts`（259 行，纯逻辑，零浏览器 API）迁进核心——它与撮式共享「成组」模型。
- 保留 `GuqinNote` 作为**单音叶子**，旧数据仍可反序列化（`serde(default)` + 新 `Puzi::Simple(GuqinNote)` 包装），
  不破坏已存曲谱。
- 这是**数据结构变更**，必须继 `ts-rs` 生成类型一起改，并跑 `just check-types-fresh`。

> 注意：alephpi 的解析器是 Python、字体走 Figma→fonttools 管线，代码不好直接搬。
> **值得拿的是文法定义与术语表**（jianzi/puzi/reading/modifier/marker/layout/glyph），
> 不是它的实现。

出处：[alephpi/jianzipu dev_guide.md](https://github.com/alephpi/jianzipu/blob/master/dev_guide.md)

---

### 2. 谱字 = 布局 + 字形，分层合成（解决识别失效的根因）

两个独立来源都指向同一个模型：

**JianZiPu Font**（Nancy Yi Liang，53★）：

> The JianZiPu font uses a **glyph layering system** where each musical notation character is built by
> combining multiple **component glyphs** that stack and position themselves relative to each other.
> So each character is made of a series of glyphs, similar to how an English word is made of a series of letters.

**alephpi/jianzipu**：`LayoutNode { name, tag, Area{x,y,width,height}, children }`，
布局按语义划分区域，每个区域填入读法成分对应的字形名；变体（如徽分位的小写数字 `yi1.sm`）
不占 Unicode，只在字体内部使用。

**这直接解释了我们 `docs` 里记录的识别结构性失效**：

> 现有 257 个模板**全是字体预烘焙的复合指法符号**，0 条标准完整减字（如「大九勾四」），
> 连编辑器自己产出的减字都认不出（内置曲 27 个真实减字 → 0/27）。

根因不是「模板不够多」，而是**模板的粒度错了**：我们烘焙的是「整个谱字」，
而正确粒度是「部件 + 布局规则」。部件只有几十个（左手指法 5 + 右手 8 + 徽位 13 + 弦 7 + 修饰 21 ≈ 54），
布局只有几类；`54 × 布局` 就覆盖了绝大多数真实谱字，且**能识别没见过的新组合**。

**怎么拿**：

- 字形资产从「整字模板」改为「**部件模板 + 布局区域**」。现有 `apps/web/src/lib/svg-paths.ts`
  （92 行）与 `svg-paths.qiji.ts`（41 行）已经是按部件存的，方向对了，缺的是**布局定位规则**。
- 识别流程改为：切格 → 每个区域**分别**匹配部件 → 按布局规则组装并校验合法性（见第 4 点）。
  这样「认不出」会退化成「某个区域存疑、可逐格校正」，而不是整字失败。
- 渲染同样受益：GSUB 连字只覆盖字体预置的组合，布局合成能渲染任意合法组合，
  SVG 降级从「四象限特例」变成「通用路径」。

出处：[neuralfirings/JianZiPu](https://github.com/neuralfirings/JianZiPu)、[alephpi/jianzipu dev_guide.md](https://github.com/alephpi/jianzipu/blob/master/dev_guide.md)

---

### 3. 三层分离，UI 不直连生成代码

这是通用 Rust 跨端实践，不是古琴特有。核心三条：

**① 分层**：`core`（纯域，只依赖 serde）/ `bindings`（WASM 与 FFI 两个绑定面）/ `app`（各端 UI）。

**② 明确「共享什么」的判据**，不是「代码长得像就共享」，而是：

> The criterion is not whether the code looks similar. **It is whether the result has to be the same.**

四条筛选条件：① 结果只由输入决定；② 不直接依赖时间/locale/存储/网络；③ 不知道 UI 框架或平台 SDK；
④ 能用 Rust 单独测试。

**③ UI 不直连生成代码**：

> If a ViewController, a ViewModel, a Composable, or a React component is tied directly to generated code,
> a change in a function name or a DTO affects the whole UI. So the app has a layer in between.

**我们现在的状态（实测）**：

| 指标 | 原记录 | 2026-12-25 复测 |
| --- | --- | --- |
| `app/page.tsx` 行数 | 2071 | **2616** |
| 其中 React hook 调用 | 67 处 | **36 处** |
| `useState` 声明 | 23 个 | **16 个** |
| `handle*` 事件处理器 | 30 个 | **34 个**（去重标识符） |
| 直接 import `@/lib/taiyin-wasm` 的组件/页面 | 7 个（不含测试） | **2 个**：`wasm-bootstrap.tsx` + `lib/client/index.ts` |
| 直接 import `@/lib/api` 的组件/页面 | 7 个（不含测试） | **1 个**：`lib/client/index.ts` |

原记录下按第 ③ 条正是它警告的状态：**UI 与绑定层耦合**。2026-12-25 复测只剩门面与
bootstrap 两处直连——**这一半已收口**，但 `page.tsx` 这个「同时管草稿、未保存指纹、进度落盘、
后端地址、收藏缓存」的胖文件还在（且长到 2616 行），第 ④ 条没走完。

**怎么拿**：

- ✅ 建 `src/lib/client/` 作为**唯一门面**（对应它的 `SudokuEngineClient`，178 行）：
  UI 只认这一个 surface，内部再分派到 WASM 或 HTTP；测试里可换 fake。
- ⬜ `page.tsx` 按关注点拆：曲谱编辑 / 播放练习 / 社区与账号 / 导出。**先拆状态，后拆渲染**——
  它仍有 16 个 `useState` 混在一起，任何一处改动都要读两千多行。**未完成**。
- ✅ 领域逻辑迁进 `taiyin-core`（纯逻辑、可用 Rust 单测、结果只由输入决定），正是第 ④ 条的合格候选：
  连打文法（`jianzi_rapid.rs`）、联袂指法（`lianmei.rs`）、简谱解析（`jianpu_parse.rs`）、
  小节切分（`bars.rs`）、逐句练习档位（`practice_progress.rs`）都已是 Rust 唯一实现，
  前端四份 TS 只剩「调 WASM + 套回既有形状」的薄壳（见各文件头注）。
  仍在 TS 里的纯逻辑候选只剩 `qin-fingering.ts`（减字 → 琴面指法图模型）与
  `duration-drag.ts`（时值阶梯）——迁不迁先算清「两端各算一遍」的漂移风险，不为了迁而迁。

**不该拿的**：文章建议用 UniFFI 做移动绑定。我们当前没有原生 App 计划，
小程序走 WASM 已验证可行（`apps/miniprogram-wasm-probe`）。先不引入 UniFFI，避免为不存在的一端付维护成本。

出处：[Rust shared core, part 1](https://jaemyeong.com/en/blog/rust-shared-core-01-architecture-boundary/)

---

### 4. 正写 / 简写双模式

alephpi 的做法：`ortho`（正写，无歧义）与 `abbr`（简写，好打）两套解析，且**可互相转换**；

> 鉴于十徽一分、二分、三分这三个徽位并不常用，我们总是将十一、十二、十三理解为十一徽、十二徽、十三徽。

**我们的现状**：连打文法只有一套，且靠最长匹配消歧——
`("13","十三")` 排在 `("1","一")` 前面，`ssss`/`sss`/`ss`/`s` 四级。这能工作，但：

- 没有「展开成完整读法」的能力，所以界面无法向初学者解释「你打的是什么」；
- 没有无歧义模式，导入外部谱本遇到 `大十二勾四` 只能按默认假设走。

**怎么拿**：在核心库里给 `parse_rapid_input` 增加 `expand` 输出——把解析结果展开成正写读法
（「大指十二徽勾四弦」），供界面释义与导出使用。这与既有 `jianzi-explain.ts`（566 行，
描述「每个字怎么读」）目标一致，后者可以改为调用核心，消掉一份重复。

---

## 三、明确**不拿**的东西

| 候选 | 为什么不拿 |
| --- | --- |
| Rime 系统级输入法 | 网页做不到系统 IME；竞品「忘机」已把它做成免费公共品，这维不可竞争。方向应押识别（他们没有）与整段编排 |
| Unicode `IRGN2645` 正式编码 | 尚在提案、审核周期长；我们用私有区/自建码即可 |
| Figma → fonttools 字体管线 | 重，且依赖设计工具；我们已有 wasm-pack + GSUB 管线 |
| UniFFI 移动绑定 | 无原生 App 计划，小程序走 WASM 已验证 |
| Verovio 集成 | 它解决五线谱/MEI 排版，减字谱不在其覆盖范围；引入 C++ 依赖换来的是用不上的能力 |

---

## 四、落地顺序（按「结果必须一致」筛选）

0. **首屏按「一句话原则」重写**（2026-11-18）。
   > 用户原话：「**如果一个项目用一句话讲不清楚，那它就不是一个好项目。
   > 并且你要假设用户是一个毫无耐心的用户，他是一个小白，甚至是一个白痴。**」

   实测旧首屏：**407 个字、34 个文本块**，而真正的操作区（减字键盘）在 978px 处——
   一屏看不到。项目自己的 `docs/entry-point-strategy.md` 早就写了
   「不会用：首屏是『选音色→点指法→点弦徽』，对路人是重交互」，一直没动。

   改动（都用真浏览器量过）：

   | 改前 | 改后 |
   | --- | --- |
   | 「太音是什么」+ 三类入口铺满一屏 | 一句话 + 「先听一首 / 开始打谱」两个按钮 |
   | 三入口（不会弹 / 会弹 / 在学）列表 | 折进「第一次用？看这三行」 |
   | 「只想记一个字」与主路径并排 | 收成 `<details>`，默认收起 |
   | 空谱画 80px 虚线占位框 | 不画（打了第一个字谱面才出现） |
   | 提示「还缺：右手指法、弦序」 | 「还需要：点下面的「右手指法」、「弦序」」 |
   | 预览框复述缺什么（与底部重复） | 只显示「未完成」 |

   **首屏 407 → 297 字，键盘 978 → 612px（移动端 1088 → 420px）。**

   最后一条最关键：旧提示只说「缺什么字段」，而新手不知道「右手指法」
   对应下面那排写着「毛托 / 尸劈 / 木抹」的按钮——**术语和按钮文案对不上**。
   新提示把字段名映射到页面上真实存在的分区标题。

1. ~~**`lianmei.ts` → 核心库**~~ **已完成（2026-11-17）**：259 行纯逻辑迁入
   `crates/taiyin-core/src/lianmei.rs`，21 个 Rust 单测 + 21 个跑真实 WASM 的前端用例。
2. ~~**`src/lib/client/` 门面 + `page.tsx` 状态拆分**~~
   **门面已完成**；状态拆出 `usePhrasePractice` / `useScoreExport` / `useScoreDraft`。
3. ~~**`jianpu-parser.ts` → 核心库**~~ **已完成（2026-11-18）**：189 行 + 时值表迁入
   `crates/taiyin-core/src/jianpu_parse.rs`，15 个 Rust 单测。
   前端只剩映射（`ParsedJianpuItem` 形状保持不变，调用方一行没改）。
4. ~~**谱字节点树（`Puzi`）**~~ **核心数据模型已完成（2026-11-25）**：
   `crates/taiyin-core/src/puzi.rs` 定义四类形式，`GuqinScore.notes` 由
   `Vec<GuqinNote>` 升为 `Vec<Puzi>`，`#[serde(untagged)]` + `Simple` 打头保证旧谱逐字段不变；
   9 条 Rust 单测（含旧 score JSON 往返逐值相等）+ 三份新生成类型
   （`Puzi.ts` / `GuqinScore.ts` / `Tuning.ts`）。同日补了两个 WASM 导出（`puzi_to_note` / `score_puzi_summary`）+ 8 条真实产物黄金样例。
   **边界**：UI 尚未接线，
   撮式/旁注/独体目前能存、能数，但不能录也不能画；联袂刻意不进 `Puzi`（它已是音符间关系，
   `lianmei.rs` 有独立模型），避免两套成组模型打架。详见 `docs/rust-migration-phase0.md` 第 13 节。
5. **识别改为部件 + 布局**：依赖 4 的字形资产整理，最后做。

### 状态拆分剩余清单

| 目标 hook | 内容 | 风险 |
| --- | --- | --- |
| `useScoreDocument` | `score`/`title`/`useScoreHistory`/`editingIndex`/`currentScoreId`/脏标记 | 高（核心，与几乎所有 UI 相连） |
| `useScoreTransport` | `bpm`/`beatsPerBar`/定弦/基准音/播放/节拍器 | 中（`tuning` 有 37 处引用，且是曲谱属性） |
| `useCommunity` | `loadTabs`/分页/收藏/账号/认领/举报/迁移 | **中高，暂缓** |

> **`useCommunity` 为什么暂缓**：实测它不是一个独立关注点，而是与加载对话框的 UI 状态
> 深度纠缠——tab 对象里内嵌回调（`onLoadMore`）、`loadTabsRef` 镜像防闭包过期、
> 排序/关键词/定弦筛选状态互相牵连。强行拆会引入比收益更大的参数传递复杂度。
> 这违反「不过度工程」：**先拆边界清晰的，纠缠的要么连着 UI 一起重构，要么留着**。

每步验收：`tsc --noEmit` + `eslint` + 全量测试；`page-interactions` / `page-wiring`
是回归网，**不得改断言来迁就实现**。

### 六、一次真实事故：SSR 与「测试全绿但构建红」

拆 `useScoreDraft` 时我为了「少传一个参数」，把「是不是分享直达」在**渲染期**算好传进去：

```tsx
useScoreDraft({ ..., skipRestorePrompt: readSharedScoreId(window.location.search) !== null })
```

`tsc` 通过、`eslint` 通过、1388 条单测全绿、clippy 干净——因为单测跑在 jsdom 里，
`window` 恒存在。但 `next build` 当场红：

```
Error occurred prerendering page "/"
ReferenceError: window is not defined
```

静态导出在 Node 里预渲染，渲染期碰 `window` 必炸。

**结论与防线**：

1. **`next build` 必须真的跑**，别拿「测试全绿」当发布依据。CI 本来就有这一步，
   但它只会给出 `ReferenceError` + 压缩后的行号，定位要时间。
2. 新增 `ssr-safety.test.ts` 静态守卫，专抓「hook 实参里读浏览器 API」这一形状
   （事故原形）。判据刻意只留这一条：我最初还想检查「函数体内 `const x = window.yyy`」，
   结果**误报 17 处**（都是事件处理器与工具函数，SSR 时不执行）。会误报的门禁会被绕过，
   所以宁可漏报——间接读取的缺口交给 `next build` 兜底。
3. 修法：把判断挪进 hook 的 `useEffect`，`window` 只在客户端侧的 effect 里碰。

> 这条经验比它修的那个 bug 更值钱：**验证手段必须覆盖部署形态**。
> jsdom 测不到 SSR，就像 mock 测不到真 WASM——两者都会「绿得很可疑」。

### 七、实拍验收：1390 条测试全绿，用户说「根本不能用」

用户原话：「前端不管是风格还是显示都很差，特别差……看着通过了很多测试，我不知道是怎么测的，
反正前端用户真正去用的时候，就感觉根本不能用。」

这句话是对的。当时状态：1390 条单测全绿、`tsc`/`eslint` 干净、`next build` 通过、clippy 零告警。
**但这些全部通过之后，页面仍然是坏的。** 用 Playwright 打开真实浏览器逐处看，找到 6 个真缺陷：

| # | 缺陷 | 为什么单测发现不了 |
| --- | --- | --- |
| 1 | 侧栏「本页导航」半透明底 + sticky，滚动时把下方面板文字**叠压**住 | jsdom 没有层叠与真实布局 |
| 2 | 只点「四弦」一个部件，预览框画出**不存在的减字**「散四」 | 逻辑「有内容就画」，测试也这么断言 |
| 3 | 演奏控制台在 360px 窄栏强行两列，滑杆被**挤出面板边界** | jsdom 不做布局，`getBoundingClientRect` 恒为 0 |
| 4 | 全站正文压在 12px（**56% 的文本元素**都是这个字号） | 字号是视觉问题，测试不读样式 |
| 5 | 移动端首屏 664px 全是介绍文字，减字键盘在 **1088px** 处 | 不测真实视口 |
| 6 | 390px 视口里 **20 个可点元素高度 < 32px**，手指点不准 | jsdom 不模拟触控尺寸 |

**修法**（都经过重新截图验证）：

- 去掉 sticky；假字改为「还缺 X、Y」；控制台改用**容器查询**（视口宽度不代表面板宽度）；
- 字号分两档提到 13/14px（谱面区与字典网格按导出契约锁定）；
- 移动端用 `order-last` 把两块引导卡排到键盘之后（键盘 1088px → **500px**）；
- `@media (pointer: coarse)` 兜底 44×44 触控区（20 个超标 → 0）；
- 右手按钮加读音（「勹」→「勹/勾」），否则新人找不到「勾」；按钮 `aria-label` 带分区，
  因为「音色·散」与「节奏·散」同名不同义，脚本按名字点会点错。

**新增闸门** `scripts/smoke-browser.mjs`（`just smoke-browser`）：真 Chromium、真视口、真交互，
13 项断言覆盖上面每一条。这是唯一能挡住这类退化的层——jsdom 测不到像素。

> **方法论**：单测验证「逻辑对不对」，浏览器冒烟验证「东西能不能用」。
> 只做前者时，「测试全绿」和「产品可用」是两个互不蕴含的命题。
> 这次同时暴露了我的另一个问题：**我一直在数测试数量，却没打开过页面看**。
> 用户看到的才是产品。

> 顺序原则来自第 3 项引用文的建议：**先搬小、确定性的逻辑**，
> 「Moving every candidate at once makes the scope large.」

---

## 四之二、LoopForge（腾讯）：方法论可取，领域无关

2026-11-17 读过腾讯开源的 [LoopForge](https://github.com/Tencent/LoopForge)（AI 研发交付平台，
Go + Docker + agent CLI 编排，MIT）。**它与古琴记谱零领域重叠**，不能搬任何业务代码；
但它的核心方法论戳中了本项目的两处真实缺口，已当天下手修。

### 借鉴点 1：门禁必须「不通过就放不过去」（已修）

LoopForge 反复强调的一句话：

> 过去 Agent 写完代码全凭主观感觉声称「已改好」……现在每个 SOP 节点内置编译、单测、代码规范等
> **客观验证门禁——不通过绝不放行**。

对照本项目：我们其实早有一整套 `scripts/verify-*.mjs` 契约闸门，思路同源，
但**有一部分只挂在 `justfile` 里、CI 不跑**。实测发现：

| 闸门 | 修复前 | 修复后 |
| --- | --- | --- |
| `verify-tuning` | CI 有 | 不变 |
| `verify-wasm` | CI 有 | 不变 |
| `verify-duration-code-contract` | **仅本地** | 已接入 `build.yml` |
| `verify-domain-contracts` | **仅本地** | 已接入 `build.yml` |

「本地可选执行的检查不是门禁」——它只在人记得跑的时候起作用。这两条都是
`--self-test` 自证（8 / 16 条变异）再跑真实比对，接进 CI 的成本只是两行。

### 借鉴点 2：产物漂移是「假绿」之源（已修）

LoopForge 的 RSI 复盘把「返工根因」量化出来（如「第 1 次返工两次、55 分」）。
本项目有一类同性质但更隐蔽的风险：

`apps/web/wasm/**` 是**提交进 git** 的产物（小程序探针与部分 CI 直接复用）。
于是存在这个窗口：

```
改 crates/taiyin-core/src/**  →  忘记 just build-wasm  →
前端「跑真实 WASM」的测试仍加载旧 .wasm → 全绿
```

这不是假设：2026-11-17 迁移连打解析器时就撞到过——Rust 逻辑已改，
产物没重建时测的是旧行为。CI 因为每次都重建所以不会绿得可疑，**本地会**。

修法：新增 `scripts/verify-wasm-fresh.mjs`，按**内容指纹**（不看 mtime，git clone 后 mtime 全变）
比对源码树与产物，清单落在 `crates/taiyin-core/wasm-manifest.json`；
`just build-wasm` 末尾自动 `--write` 更新清单，`just verify-contracts` 与 CI 都会校验。
已实测：改动源码后闸门报红，恢复后转绿。

### 明确不借鉴的

| 候选 | 为什么不 |
| --- | --- |
| SOP 编排引擎 / 多角色 agent 流水线 | 那是「用 AI 交付软件」的平台，本项目是「给琴人用的工具」。引入等于把构建系统换成另一个产品 |
| Docker 沙箱工作区 | 我们已有 `docker-compose.yml` + distroless 生产镜像，够用 |
| 需求 → 交付的全链路追踪 | 单人项目，GitHub Issues 足够；上平台是过度工程 |
| 工程级 RSI（自动改写流程） | 有真实价值但成本远高于收益；我们以 `docs/` + 契约闸门手工维护 |

> 一句话总结：**LoopForge 教的是「怎么让机器可靠地交付」，我们要拿的是它关于
> 「门禁要硬、产物要新」的两条纪律，不是它的平台。**

---

## 四之三、GreptimeDB（罗傅聪）：面向 Agent 的数据契约

> 出处：RustChinaConf 2026 深圳，《当用户不再只是人：用 Rust 构建面向 Agent 的 JSON 数据库》
> （BV1hzkBzEEK9）。
> 注意：下文关于 GreptimeDB **内部实现**的说法来自演讲，本仓没有实测；
> 关于**我们自己的状态**与**落地的那道闸门**，都是本地实跑过的。

它的问题域和我们差得远（在线列式数据库 vs 静态导出 + WASM 纯函数），所以先明确：
**它的存储布局一条都不适用**。能拿的只有一条方法论。

### 拿的：声明要参与执行，而不是声明完就躺着

演讲的核心主张是：查询者从「人」变成「Agent」后，最先坏的不是性能，而是**可发现性与类型可靠性**
——字段问不到、类型说变就变（token 数 128 某天变成 `"100 万"`），Agent 生成的查询当场失败，
重试、烧 token，最后开始幻觉。它的修法不是写文档，而是让 schema **参与**：显式声明的高价值路径
固定死，再由写入/读取两侧共同强制。

映射到我们身上，同一个道理已经证明了两次：

| 我们已经付过的学费 | 症状 | 现在的防线 |
| --- | --- | --- |
| 前端 6 种定弦、引擎只认 3 种 | 选清商调整首差半音；谱面/导出/标签全对，用户只觉得「听着不对」；1432 条用例全绿 | `PitchTuning` 收全 6 种；删掉前端静默回落；`verify-tuning-contract.mjs` 钉住四份名单同源 |
| WASM 桥的导出面没有声明 | 新增/删除导出只改整包哈希，review 看到的是 `696df0ca… → 8a71c3…`，看不出 ABI 变了；两个运行时消费者（Web 应用、小程序探针）共用它，而探针是在**调用时**才发现「wasm 没有导出 X」 | **本轮新增**：`crates/taiyin-core/wasm-exports.json` + `scripts/verify-wasm-exports.mjs` |

第二行是这次真正落地的：声明入库，闸门拿它与**真实产物**对账（`WebAssembly.Module.exports()`，
不是读源码猜）。新增导出必须显式 `--update` 一次，于是它出现在 diff 里——而不是躲在哈希后面。
闸门自带 5 条 `--self-test` 变异，且已实测：删掉声明里任意一项 → 红，多写一个不存在的 → 红，恢复 → 绿。

### 不拿的（三条，都不适用）

| 候选 | 为什么不 |
| --- | --- |
| JSON2 混合列式布局（典型化区 + 有界展开区 + Variant 余量区） | 我们没有在线表、没有列式执行、没有并发查询。这是给「查询放大」买的保险，我们不交这份保费 |
| StringView（≤12 字节短串内联、重排只改引用） | 我们要解决的问题是「一行 8 个谱字怎么排」，不是「一行一千万个字符串怎么搬字节」 |
| SQL 上下文类型推断（`retry + 1` ⇒ int） | 我们没有 SQL 引擎。而且**这一条方向相反**：它的「推断」是为缺声明兜底，我们的底线是缺声明就 `Err`——见下一条 |

### 一条要反着用的：余量区不能搬进记谱数据

它把「低频字段、冲突字段、不认识的字段」留给 Variant 余量区原样保留。这对**观测数据**是对的：
埋点里多一个字段不该报错。但对**记谱数据**是错的——我们的 `serde` 边界遇到不认识的音色/徽位/时值
一律 `Err`（ADR-0001），因为减字谱里静默保留一个自己不认识的部件，等于允许弹错一个音。

> 可复用的判据：**数据是不是用户意图的载体？** 是（谱、处方、合同）→ 不认识就拒绝；
> 不是（日志、埋点、遥测）→ 不认识就留着。余量区是后者的设计。

**2026-12-27 补落地**：这条判据从「serde 遇到不认识的音色/徽位/时值」推进到中间层边界——
`structured_export.rs` 的读回结构（顶层 / meta / lossy / sections / bars / note / section /
pitch / fingering，含共用的 `JianziState`）全部启用 `deny_unknown_fields`。改造前实测：往导出
文档的顶层、note、fingering 各塞一个未知字段，`parse_structured_json` 仍读回成功、字段被静默
丢弃；改造后真实 WASM 的 9 层探针全部报 `unknown field` 并点名。`verify-roundtrip.mjs` 自测从
18 项增到 21 项，旧产物（未严格）跑实跑被 9 条探针全部拦下，重建后 9/9 通过。

### 它顺带佐证了另一件事

演讲里「类型不可靠 → Agent 重试 → 幻觉」的因果链，与我们 2026-11-28 那次「脏输入 + 生成式模型
= 不可信」是同一个东西。答辩里讲「为什么把 AI 关在笼子里」，这是工业界的第二种实证（第一种是
vLLM 的 ZMQ 边界）。

---

## 四之四、vLLM（赵梓淇）：换掉一层，而不是重写一座城

> 出处：RustChinaConf 2026 深圳，《把 Rust 带进 vLLM》（BV1hzkBzEEUX）。
> 注意：下文关于 vLLM **内部实现**与跑分数字的说法来自演讲，本仓没有实测（也测不了，
> 我们没有 GPU）；关于**我们自己的状态**与**落地的两条闸门**，都是本地实跑过的。

它跟我们差得远：vLLM 是在线推理引擎、要扛并发、尾延迟按 p99 算；我们是静态导出 +
纯函数 WASM，用户点开就是一个人。所以能拿的不是它的架构，是它**验证工程结论的方式**。

### 拿的两条

| 拿什么 | 为什么能拿到我们身上 |
| --- | --- |
| 「看着一样，字节身份可能不同」——判等必须带来源信息 | 减字字典的 `id` 是由字形文本派生的（「大九勾四」），全表搜索、`jianzi_code` 编解码、按键取字都拿它当等值判据 |
| 性能要能对比，不能只报「跑完了」 | 我们所有闸门都是通过/失败，一条也不管性能；而 wasm 是首屏唯一必须等它下完的东西 |

**第一条落地：`scripts/verify-text-identity.mjs`。**

它那边的 bug 是：真正想结束思考的是 3 个 special token，而「思考这件事」是 11 个字面量
与它相同的 ordinary token，纯字符串解析分不清，于是内部思考漏进了正式回答。

我们的等价隐患不需要长篇解释，一个字符就够：康熙部首 `U+2F4A` 与普通汉字 `U+6728`
肉眼完全一致、码点不同。混进来一个，就是「同一个字查不到、编不出码、显示空白」——
而且**不报错**，只是没结果。这种错在 review 里抓不到，因为 diff 里两个字符长得一模一样。

闸门扫 313 个文件（Rust / TS / JSON），拦四类：康熙部首、CJK 兼容汉字、全角字母数字、
零宽字符；外加文件级 NFC 与「语料里同时存在同形异码」。自带 18 条 `--self-test`，
其中三条专门防它自己写歪：**中文标点不能误报**（，！？本身就在 U+FF01–FF5E 里，
一刀切会把整个仓库判红）、**豁免不能溢出到别的行**、**写了豁免却没命中要判红**。

实测：往真源码里塞一个 `U+2F4A` → 红，并同时报出「与 `U+6728` 同形异码」；还原 → 绿。

> 一处必须承认的：`normalizeRapidInput` 就是那张全角→半角折叠表，它自己必须写出
> `[Ａ-Ｚａ-ｚ０-９]`。所以闸门给了行级豁免 `text-identity-allow`，目前只用在 3 行上
> （折叠表 1 行 + 两侧测试各 1 行），合计 14 个字符。**空豁免会判红**，否则「不确定就加
> allow」会把这道闸门退化成注释。

**第二条落地：`scripts/verify-wasm-budget.mjs`。**

他做性能的方式是同核数对比 + mock engine 排除 GPU 干扰 + 真实长上下文看尾延迟。
照搬不了：CI 上跑计时必然抖，一个共享 runner 的抖动就能让闸门变噪声。所以换成
**可重现的那一半**——体积。实测（2026-12-03）：

| 口径 | 字节 |
| --- | --- |
| raw（磁盘，闸门量的就是它） | 651,892 |
| gzip -9 | 253,578 |
| brotli | 196,544 |
| 过 wasm-opt 后实际发布 | 614,279 |

手机用户要下 ~192–248KB 才开始用。翻三倍就是雪崩，而此前 CI 会一路绿灯：
`wasm-manifest.json` 只记哈希，`verify-wasm.mjs` 只验行为，**没有一处管大小**。

闸门比的是 `bytes × 1.1`：挡数量级回归，不管几百字节浮动（rustc / wasm-opt /
wasm-bindgen 版本微升都会浮动）。三种失败分开报——超预算、产物缺失、**新增了没登记的拷贝**
（多一份 wasm 没人管）。自带 12 条 `--self-test`（2026-12-25 起含 sha256 内容同源：
三份尺寸相同但字节不同也判红，不再只比尺寸）。
实测：把产物撑大 80KB（+12.3%）→ 红并报出前后字节；还原 → 绿。

### 不拿的（四条，都不适用或已具备）

| 候选 | 为什么不 |
| --- | --- |
| 三个独立 tokio runtime（HTTP / 处理 / IO） | 我们没有在线服务与高并发 async 路径；CLI 批处理 + 静态站用不上 |
| box 冷字段 / per-token memcpy | 我们处理「一首谱几十个音」，不是「一个 token 一次跨 crate move」 |
| 流式一等公民（不流式就 collect） | **方向不同**：我们是冻结快照语义，「一次给全」是设计目标（可复核、可封存），不是没做流式 |
| 分层 crate + 领域旁路 | 这一条我们已经有了另一种形态：五个跨语言契约闸门（定弦 / 时值码 / 拼音 / 领域常量 / 导出面），把「改了一处忘了另外三处」变成了红灯。再拆 crate 只是换一种写法 |

### 一处要说明白的：笔记的「落地分析」不是写给我们项目的

这两条视频的笔记里，`## 落地分析` 两节都明确写着目标是 `assay` 项目
（`/Users/qiaopengjun/Code/Rust/assay`，冻结快照 + Lean 内核 + 500 份证据）。
那两个项目的问题域不同：它要证明「同一份数据算出的结论可复核」，我们要的是
「一个减字在屏幕上长对、弹出的音对」。所以它的 A/B/C/D 档位表**不能直接搬**，
只能按本文的「能不能拿到我们身上」重判一次。

> 可复用的判据：**先问「这个建议在防哪一种错」，再问「我们有没有那种错」**。
> 防的是并发与尾延迟（vLLM）、是查询放大（GreptimeDB）——我们没有；
> 防的是「同名不同物」（两条都在防）——我们有一模一样的一处，那就必须落地。

---

## 四之五、古谱今译（上海音乐出版社 + 上海慧游 + 三所音乐学院）：同一条路，他们先立了规矩

> 出处：公众号「腾讯数字文化」《探元故事｜一张没人看懂的减字谱，AI 怎么让它出声？》
> 2026-11-02，`https://mp.weixin.qq.com/s/9qV2vsNf-SCxqLmUPDC8Ig`（结项自述，一手信源）。
> 竞品事实与数字全在 `docs/competitive-analysis.md` 16.3.1；**本节只谈工程方法**。

这是本项目第一次遇到**问题域几乎重合**的外部团队：同一个减字、同一份"谱只写了一半"的困境、
同一个"部件 + 拼装文法"的编码路线。区别在起点——他们是**先立规范再做工具**（28,000 减字拆解
+ 50 页 MEI 扩展），我们是**先有能用的编辑器再补口径**。所以能拿的是他们踩过的判断，
不是他们的规模。

### 拿的四条

| 拿什么 | 原话（项目组自述） | 落到我们身上的哪一处 |
| --- | --- | --- |
| **归因表要有第四列：下一步做什么** | 「结论从一句话变成一张表：哪一类错、断在哪一环、**该退给谁改**」 | **已落地（2026-12-24）**：`ATTRIBUTION_BY_REASON` 加 `nextAction` 列，面板行尾由「建议退给 X 环」换成「下一步：…」。换掉的理由是那句本身没用——分组标题已写了是哪一环，而「环」是我们的内部词，用户读完只知道该骂谁。动作只写**这个页签此刻做得到的事**：改源谱重导、在编辑器手工补减字。**不写「换定弦」**：MusicXML 页签的定弦写死正调（`<MusicXmlMode>` 没接 tuning 选择器），给了也是空头支票——这条由 `notation-attribution.test.ts` 的反向断言钉住（文案里出现「定弦」即红） |
| **中间层唯一，出口分叉** | 「同一个音高，从第三弦和第五弦出来，不是一种声音，所以给同一份文件做了两个出口：网页播放器留着弦的分别，商用音源只追好不好听」 | 任务 9.2 的**理由**比我们原先写的硬。原先只说"便于复用"；这条说清了**为什么必须分叉**——不同消费者对"音高 vs 音色来源"的需求是冲突的，塞进一个出口必有一方失真。**2026-12-25 已落地**：`structured_export.rs` 中间层 JSON 每音带 `pitch` + `fingering` + `section`，与既有 PNG/SVG/PDF/MIDI/文本码/简谱出口并行，旧出口零改动；有损项 `id` / `lianmei` 显式写进 `lossy`，`verify-roundtrip.mjs` 守住往返 |
| **措辞纪律：提交 ≠ 收录** | 「这些示例通过了 MEI 5.1 格式校验；但**格式校验不等于**古琴语义已获得国际标准采纳」「提交评议并不等于被 MEI 正式收录」 | 和 `verify-publish.mjs` 的超线词表是同一件事。这一句式值得进词表旁注：**凡"通过 / 提交 / 送审"，必须写明它不等于"被采纳 / 已验证"** |
| **缺确定时值不能机械均分，更不能静默补默认** | 「原谱又常常缺少确定的时值，AI 不能只靠机械均分处理节奏，否则一句里的多个音都可能错」 | **已落地（2026-12-27）**：MusicXML 缺 `<duration>` / 未声明 `<divisions>` / 表外单位（32 分、附点全、舍入到 5 等）整份拒绝（`missing_duration` / `missing_divisions` / `unsupported_duration`），不再经 `duration.unwrap_or(0)` 与前端 `default: 四分` 静默补成四分；TS `unitsToDuration` 表外返回 `null` 并补齐 3/8 两档，`arrangeTranscript` / 入谱遇 `null` 整份不显示；夹具 11 → 13，旧 WASM 跑新闸门 2 条红 → 重建 13/13 绿。同批把音高/调号/divisions 元数据收严：`<alter>` 非整数（微分音）或非数字、坏/缺 `<fifths>` 或非传统 `<key-step>/<key-alter>`、非法 `<divisions>`（不沿用旧值）、非自闭合 `<sound dacapo>` 均整份拒绝（`unsupported_alter` / `invalid_alter` / `invalid_key_signature` / `missing_fifths` / `non_traditional_key` / `invalid_divisions` / `repeat_or_jump`）；夹具 13 → 15（旧 WASM 2 条红 → 重建 15/15 绿）。音名/八度/时值文本继续收严：多字符 `<step>CD</step>` 不再被 `chars().next()` 截成 C（`invalid_step`）、坏 `<octave>` 判 `invalid_octave`（不按 4 猜）、折算 MIDI 超出 0–127 判 `pitch_out_of_range`（`octave 20 → 252` / `-5 → -48` 不再收进谱，边界 0/127 可用）、坏 `<duration>` 判 `invalid_duration`（不再误报 `missing_duration`）；夹具 15 → 19（旧 WASM 4 条红 → 重建 19/19 绿）。拍号/导航/多谱表/八度移位/提示音符同样不静默忽略：每个 `<time>` 重置 beats/beat-type，`abc`·`3+2`·`4.0`·`0` 判 `invalid_time_signature`、缺项/空/自闭合判 `missing_time_signature`（不按 4/4 猜）、中途换拍判 `time_change`、重复同一拍号放行，`<senza-misura/>`/多个 `<beats>`/嵌套 `<interchangeable>` 判 `unsupported_time_signature`；元素 `<ending>`/`<segno>`/`<coda>` 与 `<sound fine/segno/coda>` 判 `repeat_or_jump`（`="no"` 放行）；`<staves>` 非 1 判 `multiple_staves`/`invalid_staves`；`<octave-shift>` 判 `octave_shift`、`<cue/>` 判 `cue_note`；夹具 19 → 26（旧 WASM 7 条红 → 26/26 绿）。压缩记谱同样不静默忽略：`<measure-style>` 里的 `<multiple-rest>` / `<measure-repeat>` / `<beat-repeat>` / `<slash>`（配对与自闭合）分别判 `multiple_rest` / `measure_repeat` / `beat_repeat` / `slash_notation`，不把多小节休止压成一小节、不把重复小节/拍当单小节/单拍读、不猜斜线音高；夹具 26 → 30（旧 WASM 4 条红 → 重建 30/30 绿）。移调谱号八度移位同样不静默忽略：`<clef-octave-change>` 为 `0`/`+0`/`-0` 放行，非零（如 `-1`）判 `clef_octave_change`（不按未移位音高读入），非整数/空/自闭合判 `invalid_clef_octave_change`（不按 0 猜）；夹具 30 → 31（旧 WASM 1 条红 → 重建 31/31 绿） |

### 顺带印证的一条（不是新决策）

他们判对错的最后一段是"顺着链往回走，走到哪一环断了就退回去改哪一环"——
这正是本轮把 `import → place → arrange` 三环各自的拒绝原因塞进 JSON 的动机
（`docs/notation-import.md`）。**外部项目独立走到同一个形状**，说明这不是我们项目的口味，
是这类系统的必然结构。记在这里，是为了下次有人说"为什么要给失败也编数据"时，
能指一个同行实例。

### 不拿的六条（写清楚，免得下次手痒）

| 候选 | 为什么不 |
| --- | --- |
| 28,000 减字逐字拆解标注（10 名研究生 × 两个多月） | 人力规模不可比。我们的文法表来自既有文献 + 字典派生，覆盖 671 字形；要走这条路得先有人 |
| 50 页 MEI 扩展 + 50 套结构化文件 | 明确非目标：不做完整 MEI（CLAUDE.md 边界）。**且方向相反**——我们要的是薄 JSON 契约，不是 XML schema |
| 350 首人工录入做大模型识读底本 | OMR / 图像识别是非目标，本轮之后仍然是 |
| 对外报「音高还原准确率 96%」 | 我们的口径是分环节可核验指标（111/111 三路径一致、11/11 夹具、Font/Svg 计数），**不用单一准确率**——他们自己那段"100 个错 4 个，落进同一句那句就废了"就是理由 |
| 古谱影像兼容 IIIF | 没有图像服务，也没有影像分发需求 |
| 「先做行业规范，再做工具」的整体路线 | **这是战略分歧，不是细节**：规范路线要机构背书与共识成本，一个人做不出来；我们的路线是把规则写进能跑的代码里，用闸门当规范。代价也要写明——我们的规范**只对本仓库生效**，出这个仓库没人认 |

### 一条要反过来用的

他们把"字体没有的字"当成**数据缺口**（6000+ 字逐个补映射表）。我们此前的处理是
"补不上的降级 SVG + 记豁免"。**他们的顺序更对**：先穷尽字形来源（字体 / 兼容码位 /
手写路径），再谈降级。我们的 `verify-ime-render.mjs` 已经在数这个（Font 109 / Svg 2），
但**没有把"Svg 那条为什么非降级不可"记成可追的账**——这条记进 `docs/error-ledger.md`
的诚实清单，与 L-055 的字尾吟猱豁免同批处理。
→ **已落地（2026-12-24）**：`verify-ime-render.mjs` 的 `SVG_ACCOUNT` 逐 reason 记
`why` / `liftWhen`（两条：`Hui13WithFen` 2em、`MoWithSlide` 1.5em 宽 × 2em 高），
`renderHealthPass` 拒收未登记 reason，`--self-test` 与 ts-rs 生成的 `RenderReason.ts`
对账（18 → 21 项；变异：加未登记变体 → 自测红，删一条台账 → 自测 2 条红 + 实跑列问责缺口）。
台账正文见 `docs/error-ledger.md` L-055 下方。

## 四之六、Astigmo（Andrew Healey）：把"眼睛的问题"变成一个可打分的函数

> 出处：<https://healeycodes.com/evolving-a-coding-font-for-astigmatism>（2026-12-13），
> 代码 <https://github.com/healeycodes/astigmo>。个人散光编码字体：538 字形、
> 243 个子代、约 10 小时进化，训练 reader 用了 465 份真实字体。

它跟减字谱看着不相关——一个是从零长出字形，我们是把既有字形排好。
但**它解决的问题和我们的渲染闸门是同一类**：屏幕上那个东西，到底算不算"成形了"。
所以能拿的是**判断怎么变成度量**，以及**人的意见该放在循环的哪一层**。

### 拿的两条（其中一条正好解开我们卡住的任务）

**第一条：口味信号要放在外层循环，用批量异步采集，而不是逐次交互。**

他的原话是把人从内层拿出来："每个几小时推一张截图到我手机上，我口述哪些字母喜欢、
不喜欢、为什么"，并总结出一般规律——**要选那一层循环最值得花你的时间，
让模型在它比你懂的 things 上决策，让人的口味在最有影响力的时刻进入评分**。

我们的等价卡点是**任务 9.3「可读性评分分档」**：要定阈值，就必须有人看一眼说"这个能读 /
这个不能读"。这件事从 12-20 起一直"等人",因为**没准备好让人看的东西**。
照他这条，缺的不是耐心，是一个**批量送审的入口**：把待评样本渲染成一张表（减字 × 字号 ×
降级方式），人一次标完，标注结果进 `scripts/fixtures/` 当派生数据，`--check` 对账——
和黄金集同一套纪律。这样阈值就不是我拍的，而是**有出处、可复现、可反驳的**。
→ 登记为 9.3 的实现方案，**本轮不落地**（要真浏览器渲染，且需要人的那一次必须专门做）。

**第二条：一个几何代理不够时，先加确定性的结构自检，别急着上模型。**

他用神经网络当 reader 是因为他在**造**字形，无法用规则描述"像不像字"。
我们不需要造字形，但**我们手写 SVG 路径**（`MoWithSlide` 那类），而手写路径的失败模式
恰好是他那组罚项里最朴素的几条：**碎屑（多余子路径）、怪洞（ winding 反了）、断笔（退化线段）**。
这几条不需要模型，**是可以在构建期确定性地检查的**：path 数量、空 `d`、`NaN`/`Infinity`
坐标、零长度段、viewBox 与实际墨迹范围一致。

我们的渲染闸门现在只量高度和宽度（`PLACEHOLDER_EM` / `OVERFLOW_EM` / `TAIL_SLIDE_MAX_EM`），
量不出"高度对但里面是碎的"。**该拿的是这条，而不是他的神经网络。**
→ **已落地（2026-12-24，`scripts/verify-svg-structure.mjs`）**。先看清了结构再动手：
`svg-paths.ts` 与上游 `svg-paths.qiji.ts` 都是 `extract-*.py` 生成的**静态常量**
（`{ d, bbox }`，不是运行时拼装），所以判据不需要浏览器，纯 Node 就能跑，
也就没塞进 `verify-ime-render.mjs`（那道闸门要真浏览器 + 真字体，量的是渲染结果，
不是源数据）。落地的 12 项判据：可解析（`d:` 键数 == 解析条数，防格式漂移漏检）/
词法（只认绝对 M/H/V/Q/L/Z 与有限数；`NaN`、`Infinity`、`1e3` 都会以「不支持的命令」露头）/
断笔（每条子路径以 Z 闭合）/ 碎屑（最大边 ≥1、鞋带面积 ≥1）/
bbox 有序且与控制点外包框差 ≤2 / 量纲（|坐标| ≤2×UPEM 且 UPEM=1000）。
阈值全部来自实测而不是拍的：最短边 4.00、最小面积 2.00、bbox 差最大 1.71（mod_ji 的
真曲线极值比控制点外包内缩；rh_gou 等三个是取整外扩 1.00）。自测 10 条变异
（断笔 / bbox +50 / NaN / 零长度 / 零面积 / bbox 置 null / 键重复 / UPEM 2048 /
坐标 9000 / 格式漂移），逐条立案。

### 不拿的四条

| 候选 | 为什么不 |
| --- | --- |
| 神经网络 reader 给字形打分 | 要训练集（他用了 465 份字体）、要推理依赖，而我们整个 WASM 只有 813KB，**加一个模型 reader 等于把首屏翻倍**。我们已经有确定性代理（em 宽 / 高 / 占位判定），够回答"有没有成形" |
| 笔参数化 + 梯度下降长字形 | 减字的字形权威来自字体与谱学文献，不是我们自己审美最优。自造字形是设计工程，闸门守不住它 |
| 混淆对显式清单（`il1I` / `0Oo` 那种） | **一半已具备**：`verify-text-identity.mjs` 管的就是同形异码（康熙部首 `U+2F4A` vs 汉字 `U+6728`），14 处行级豁免逐条核对。剩下的"两个减字像素级形近"要图像比对，超出预算，且**目前没有真实用户报过这类混淆**——没有症状就先不建机制 |
| 把人的口味塞进内层循环（逐代选好坏） | 他自己试了又放弃（"很难说我帮了多少忙"）。我们的 `audit-readability.mjs` 同理：刻意**不接 CI**，因为逐页人眼审是噪声源，只做按需审查 |

### 一处他公开承认、我们也该抄的诚实

> "if you're looking for a more production ready font ... I would recommend Atkinson
> Hyperlegible Mono. ... Second to that, Fira Code is also good."

他的字体在自己的评分上**赢了所有真实字体**，他转头推荐别人家的产品，理由是
"it's still my blur so it's designed to"——**评分函数是我定的，赢是应当的**。
这句是 `verify-ime-render.mjs` 里"阈值与样本同源"这件事最好的表述。我们的黄金集
既用来定阈值又用来报成绩（AC-1 111/111），**存在同一个自我印证风险**；
拆 111 条做 train/test 不划算，所以拿它的**措辞**：报告成绩时同时说明"量的尺子
来自同一批样本"，别把内部指标讲成客观结论。

---

## 四之七、GuqinTabs 四行对齐 × 探元回溯 × Astigmo 评分：合成一个出口

> 出处：公众号《12个古琴网站，一千年前的曲子现在还能弹》推荐的 GuqinTabs
> （五线谱 / 简谱 / 减字谱 / TAB 四行对齐、点小节试听）；探元与 Astigmo
> 见四之五、四之六。

太音原有文本对照谱是「简谱 / 减字 / 歌词 / 减字码」四行，缺 GuqinTabs 的
**五线音名行**与 **TAB 弦徽行**——会读五线谱的人、只认弦徽位置的人都得
自己换算。本轮把三条线索合成一个核心出口 `aligned_rows.rs`
（WASM `format_aligned_rows`，前端薄壳 `formatAlignedRows`）：

| 线索 | 落地形状 |
| --- | --- |
| GuqinTabs 四行对齐 | 每音一列派生 staff / jianpu / jianzi / tab 四格，四行数组与列等长、缺失 `null` 占位不错位；小节/分段口径与结构化导出一致 |
| 探元以字编字 + 错误回溯 | 每列带 7 槽部件清单（必需标记随音色变）；五环回溯「部件 → 指法 → 弦序/徽位 → 定弦 → 音高」，断环带 `nextAction`；推不出音高给 `null` 不猜，未知定弦整份报错不回落正调。完整 MEI 仍是非目标 |
| Astigmo 可读性评分 | 确定性罚项代理分（缺行、部件不全、音分偏差、字宽），分 clear/review/hard 排审查顺序；`summary.caveat` 随数据声明阈值与样本同源，不当客观结论。人的口味仍放外层批量送审（任务 9.3） |

简谱行没标注时由音高反推并标 `jianpuSource: derived`，不冒充谱面标注；
休止符 staff 行写 `rest`、其余行占位。验证：核心 4 测试（四行对齐与部件
拆解、缺徽位回溯断环、未知定弦/坏时值拒绝、JSON 桥）+ 前端薄壳 3 测试。

## 四之八、徽分论文：特殊徽分不自动校正

> 出处：杨威锐《古琴徽分记谱法所记录按音的准确性研究》
> （《音乐文化研究》2026 年第 2 期，公众号「音乐文化研究」2026-11-02）。

七徽七分、八徽三分这类特殊徽分，论文结论是记录总体准确、更可能是
琴律自由取音，不应校正为某种律制音位。落地为核心模块 `huifen.rs`：

| 论文要点 | 落地形状 |
| --- | --- |
| 特殊徽分不校正 | 报告原样回显徽分，`suggested_correction` 恒为 `None`；偏差超 ±10 音分只标 `is_special` 并给解读顺序 |
| 钢 / 丝弦张力差异 | `StringMaterial` 三态（钢/丝/未知），报告带张力提示；未知明说未知不猜 |
| 定弦混淆 | 特殊徽分时逐一定弦反解等音高分位，落到常用分（0/3/6/8）才列候选，只提示不改谱 |
| 约分误差 | 报告半个分位取整的音分不确定度，与取音偏差分开看 |

验证：核心 7 测试（八徽三分保留不校正、整徽不特殊、钢丝提示分开、
定弦混淆检出、九徽六分不误报、约分不确定度向龙龈增大、非法输入拒绝）。

## 四之九、浙派《碣石调·幽兰》三行对照谱

> 出处：公众号分享 https://mp.weixin.qq.com/s/FGHhZbADj8Zy-GCw-Ojhqg
> （2026-12-29 吸收；原文抓取遇微信验证页，未能逐字核读，吸收口径以
> 分享主题为准并在此明示）。台账查无碣石调 / 幽兰 / 三行记录，非重复。

| 要点 | 判定 | 落地 |
| --- | --- | --- |
| 五线 / 简谱 / 减字三行同列 | 已有+适配 | 四行对齐已含三行，新增 `threeRows` 子集视图同源派生，不另算 |
| 拍号变化 | 采纳 | `meterChanges` 输入，变化处起新小节、列带 `meterChange`/`beatsPerBar`；越界/重复/非法拍数整份报错不忽略 |
| 泛 / 按 / 散标记 | 采纳 | 每列 `toneMarker` + 标记行；休止标「休止」，未知不猜成按音 |
| 出处标注 | 采纳 | `provenance` 结构化三要素+流派，未给字段不编造（兑现古籍资源文档的后续项） |
| 谱图 / 该谱音符 | 拒绝 | 不复制谱图、不录入音符，只借版式与标注口径 |

吸收率 4/5（拒绝 1 项为版权边界）。验证：核心新增 3 测试
（拍号变化小节号、非法变化拒绝、标记/三行/出处），aligned_rows 共 19 绿。
前端面板显示标记行与拍号、出处输入为后续（核心 JSON 已通）。

## 五、参考

- [alephpi/jianzipu · dev_guide.md](https://github.com/alephpi/jianzipu/blob/master/dev_guide.md) — 减字谱文法、术语表、布局/字形分层
- [alephpi/jianzipu · README](https://github.com/alephpi/jianzipu) — 解析 → 中间表示 → OpenType 的总体流程
- [neuralfirings/JianZiPu](https://github.com/neuralfirings/JianZiPu) — 字形分层合成（component glyph layering）
- [Rust shared core, part 1: what to share and where to draw the line](https://jaemyeong.com/en/blog/rust-shared-core-01-architecture-boundary/) — 三层分离与共享判据
- [Verovio](https://www.verovio.org/index.xhtml) — 通用记谱引擎（评估后不采用，见上）
- [Tencent/LoopForge](https://github.com/Tencent/LoopForge) — AI 研发交付平台；借其「硬门禁 + 产物新鲜」两条纪律
- [当用户不再只是人 · 罗傅聪（B站 BV1hzkBzEEK9）](https://www.bilibili.com/video/BV1hzkBzEEK9) — 面向 Agent 的数据契约；借其「声明参与执行」，不借其存储布局
- [把 Rust 带进 vLLM · 赵梓淇（B站 BV1hzkBzEEUX）](https://www.bilibili.com/video/BV1hzkBzEEUX) — 同形异码的判等教训 + 性能要能对比；借其「判等带身份」与体积基线，不借其 runtime 分层
- [登上 GitHub Trending｜腾讯开源 LoopForge](https://mp.weixin.qq.com/s/-gagDmalGrKyTtA-1dc8BQ) — 五步工程演进原文
