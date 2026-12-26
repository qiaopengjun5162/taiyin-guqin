# 2026-12-26 · 渲染单一来源与跨平台基线（T-M3-01 ~ T-M3-05）

分支 `feat/ime-m3-single-source`（基于 `main` 的 `a949942`，即 PR #24 合并后的 T-M2-09 交付点）。
对应 `.codeartsdoer/specs/core-jianzi-input/tasks.md` 任务 T-M3-01 ~ T-M3-05（M3「渲染单一来源」）。

## 1. 意图

M0/M1 的核心已经能给出 `render_plan`，但前端 `JianziBlock` 里仍留着一份本地
`needsSvg` 判断——同一个「什么时候降级成 SVG」的规则有两份副本，改一处忘另一处
就会让健康闸门与真浏览器各说各话。M3 要做的只有一句话：

> **让「字体还是 SVG」只由核心 `render_plan` 回答，前端删掉副本，并且用跨平台
> 基线比对证明两台机器听起来是同一个答案。**

拆成五个任务：

- **T-M3-01**：`JianziBlock` 删除 `needsSvg`，改读 `ime.renderPlan(state)`，按状态
  key 记忆化；保留 `data-jianzi-block`、`minWidth`、泛音「泛」标记、`StructureMarkBadge`。
- **T-M3-02**：`verify-agent-docs.mjs` 的策略锚点改绑核心 `render.rs` 的判据 token。
- **T-M3-03**：`CLAUDE.md` 的减字渲染策略改为「单一来源是核心 `render_plan`」。
- **T-M3-04**：`verify-ime-render.mjs` 硬化——只认核心判据、缺导出退出码 2；
  采集 macOS 真浏览器基线，CI Linux 逐条比对，一致率须 100%、判红溢宽 0。
- **T-M3-05**：两组测试与五条变异验证（删条件 → 红，新增第三类 → 跨平台红）。

## 2. 输入与判定边界

- 核心单源（`crates/taiyin-core/src/ime/render.rs`，本任务不改其代码，只把它确认为唯一判据）：
  - `hui == Some("十三") && state.fen.is_some()` → `Svg / Hui13WithFen`
  - `state.slide.is_some() && matches!(right_action, "抹" | "木")` → `Svg / MoWithSlide`
  - 其余 → `Font`（`Default`）
- 核心自带单测：`truth_table_matches_two_conditions`（两类条件真值表）、
  `plan_is_stable`（真值表稳定）。
- 前端改读的硬约束：
  - `renderPlanFor(state)` 在 `!ime.isImeReady()` 时直接返回 `ime.renderPlan(state)`，
    **不写缓存**；就绪后才按排序归一后的 `stateKey` 写入上限 512 的 FIFO Map。
  - 状态 key 过滤 `null/undefined`，按字段名排序后 `JSON.stringify`，保证换对象身份
    或属性顺序不造成缓存穿透。
- 闸门边界（`scripts/verify-ime-render.mjs`）：
  - 生产 `main` 只调 `mod.ime_render_plan`；WASM 缺该导出直接退出码 2，不回落前端副本。
  - 旧 `decideSurface` 改名 `fixtureDecide`，仅作 `--self-test` 夹具，payload
    `decisionSource` 恒为 `"core-render-plan"`。
  - `compareGate(a, b)` 除逐条 `surface / overflow / verdict / 豁免` 比对外，还要求：
    两端 `decisionSource === "core-render-plan"`、`fontLoaded === true`、
    `blockingOverflowCount === 0`、`measureFailedCount === 0`、`placeholderCount === 0`、
    无 `failures`、`evaluated === total`，且 `total > 0`（空样本不假绿）。
- macOS 基线事实（`scripts/fixtures/ime-render-macos.json`，35,513 B）：
  `platform: darwin`、`arch: arm64`、`entries: 111`、`evaluated: 111`
  （Font 109 / Svg 2）、`fontLoaded: true`、`blockingOverflowCount: 0`、
  `waivedOverflowCount: 1`、`placeholderCount: 0`、`measureFailedCount: 0`、
  `decisionSource: "core-render-plan"`。

## 3. 操作与真实输出

### 3.1 前端与闸门改动

- `apps/web/src/components/jianzi-block.tsx`：删除本地 `needsSvg` 与长注释；新增
  `renderPlanCache`、`RENDER_PLAN_CACHE_LIMIT = 512`、`stateKey`、`renderPlanFor`；
  分支改为 `if (renderPlanFor(state).surface === "Svg")`。
- `apps/web/src/components/__tests__/jianzi-block-plan.test.tsx`（新增 5 条）：
  核心判 Svg 覆盖字体态；核心判 Font 覆盖十三徽+分位；状态 key 记忆化（换对象身份/
  属性顺序只调核心一次）；未就绪 Font 回退不入缓存、就绪后同状态第二次调用并渲染 SVG；
  静态扫描源码不含 `needsSvg` / `state.fen !== null` / `ra === "抹"`。
- `scripts/verify-ime-render.mjs`：`compareGate`、`--self-test` 21 → 25 项、
  `--compare` 输出平台/判定来源/一致率/判红溢宽；`main` 生产只认核心导出。
- `scripts/verify-agent-docs.mjs`：策略锚点 `CORE_RENDER =
  "crates/taiyin-core/src/ime/render.rs"`，两条 `POLICY_ANCHORS` 的 doc/source token
  均改核心两类 Rust token；自测 10 条（含「核心 render.rs 十三徽条件丢失」「抹/木+
  走手条件丢失」两条源码变异）。
- `CLAUDE.md` / `docs/commitments.md` / `VERIFICATION.md` / `justfile` /
  `.github/workflows/build.yml` / `scripts/verify-gate-coverage.mjs`：
  策略文字、承诺表、闸门登记与 CI 接线同步。
- `scripts/fixtures/ime-render-macos.json`：macOS 真浏览器采集基线。

### 3.2 渲染闸门（自测 25 项 + 111 条黄金集 + 与 macOS 基线比对）

```
$ env -C /Users/qiaopengjun/Code/Rust/taiyin-guqin just verify-ime-render
ok   self-test: 台账每条都有非空 why 与 liftWhen
ok   self-test: 未登记的 Svg 降级 reason 被拒（不静默放行）
ok   self-test: 跨平台闸门：健康双端一致判过
ok   self-test: 跨平台闸门：两端同有判红溢宽仍被拒（溢出须 0）
ok   self-test: 跨平台闸门：空样本不假绿
ok   self-test: 跨平台闸门：非核心判据来源被拒

✓ self-test 25 项全过
模式：核心 render_plan
字体：/Users/qiaopengjun/Code/Rust/taiyin-guqin/apps/web/public/fonts/WangJiJianZiPuKaiTi.ttf
页面：离线真 DOM（与 JianziBlock 同结构同字体）
字体加载：成功
黄金集合法样本：111 条
判定：Font 109 条 / Svg 2 条
健康度：healthy 110 / placeholder_hit 0 / overflow 1（其中豁免 1） / measure_failed 0
字体表面溢宽（>1.05em，含占位 1 条）；判红口径 0 条
Svg 样本字体宽佐证（>2em 视为替身字形）：2/2 条

Svg 降级问责台账（2 条，绿也要看得见）：
  MoWithSlide × 1 — 抹（含「木」）+ 走手音：字体没有对应连字，V-050「大九六绰抹四」实测宽 1.5em、高 2em——「大九」被顶出 em 框约 20px、与「抹四」断成两截，还会压到上一行简谱数字；勾/挑/剔/托接绰均 1.00em
      撤除条件：忘机字体补上抹 + 走手类连字（或 svg 尾饰让位推广到全类）
  Hui13WithFen × 1 — 十三徽 + 分位：字体把分数甩到主字下方（记成别的音位），V-064「大十三六勾四」实测 2em；十一、十二接分数仍是 1em
      撤除条件：忘机字体补上十三徽位的 GSUB 组合
度量失败：0 条

宽样本明细：
  V-050「大九六绰抹四」 1.5em surface=Svg(MoWithSlide) verdict=healthy
  V-051「大九勾四吟」 1.25em surface=Font(Default) verdict=overflow
  V-064「大十三六勾四」 2em surface=Svg(Hui13WithFen) verdict=healthy

已豁免（1 条，理由 tail-slide ≤1.3em，绿也要看得见）：
  V-051「大九勾四吟」 1.25em slide=吟

已写出：/tmp/ime-render-local.json

✓ 跨平台字形度量通过：字体加载成功、全部量到宽度、无判红溢宽、无替身字形（另有 1 条字尾吟猱溢宽已豁免并列出）
比对：scripts/fixtures/ime-render-macos.json ↔ /tmp/ime-render-local.json
平台：darwin/arm64 ↔ darwin/arm64
判定来源：core-render-plan ↔ core-render-plan
两端判定一致率：100.0% (111/111)
判红溢宽：A 0 / B 0

✓ 两端判定一致、判红溢宽为 0
```

（本机是 macOS，所以这次比对的两端同为 `darwin/arm64`；**CI Linux 的跨平台实跑以本轮
PR 的 `web` job 为准**，见 §6 追补与诚实边界。）

### 3.3 全量测试、覆盖率与契约闸门

```
$ env -C /Users/qiaopengjun/Code/Rust/taiyin-guqin just precommit
     Summary [   3.399s] 691 tests run: 691 passed, 0 skipped
 Test Files  142 passed (142)
      Tests  1893 passed (1893)
cd apps/web && npx tsc --noEmit
cd apps/web && npx eslint src/ --ext .ts,.tsx
✓ generated /Users/qiaopengjun/Code/Rust/taiyin-guqin/crates/taiyin-core/../../apps/web/src/lib/generated/taiyin.ts
git diff --exit-code -- apps/web/src/lib/generated
（exit 0）
```

```
$ env -C /Users/qiaopengjun/Code/Rust/taiyin-guqin/apps/web pnpm test:coverage
=============================== Coverage summary ===============================
Statements   : 92.59% ( 5963/6440 )
Branches     : 85.43% ( 4125/4828 )
Functions    : 94.25% ( 1477/1567 )
Lines        : 95.27% ( 5400/5668 )
================================================================================
```

阈值 lines 94 / statements 91 / branches 84 / functions 92，四项全过。

```
$ env -C /Users/qiaopengjun/Code/Rust/taiyin-guqin just verify-contracts
--self-test: PASS 6 / FAIL 0
闸门覆盖：PASS 6 / FAIL 0
--self-test: PASS 10 / FAIL 0
Agent 文档：PASS 12 / FAIL 0
--self-test: PASS 2 / FAIL 0
对外数字：PASS 5 / FAIL 0
ok   文本同一性检查通过（370 个文件；无同形字/零宽字符/非 NFC；14 处行级豁免已逐条核对）
（exit 0）
```

### 3.4 IME 验收回归

```
$ env -C /Users/qiaopengjun/Code/Rust/taiyin-guqin just verify-ime
✓ self-test 7 项全过
模式：严格闸门
合法集三路径一致率：100.0% (111/111)
非法集拒绝率：100.0% (9/9)
✓ 三路径一致 + 误输闸门通过
✓ self-test 14 项全过
预算判定：5/5 达标
✓ 操作成本达标（硬判红）
✓ self-test 13 项全过
横向溢出：初始 0px / 录入后 0px / 展开面板 0px
可点区：120 个，最小 44.0×44.0px，小于 44px 0 个
录入路径：用户主动滚动 1 次，入谱=是，输入框清空=是
✓ 手机可用性达标（AC-5）
```

### 3.5 变异验证（M1–M5，全部改坏→红，还原→绿）

| # | 变异 | 被谁拦下 | 关键输出 |
|---|---|---|---|
| M1 | 前端 SVG 分支短路：`if (false && renderPlanFor(state).surface === "Svg")` | `jianzi-block` 两测试文件 | Test Files 2, Tests **7 failed / 15 passed**；计划覆盖 4 条 + 真 SVG 3 条；还原 22/22 |
| M2 | 去掉 `!ime.isImeReady()` 守卫，让未就绪回退写入缓存 | `jianzi-block-plan.test.tsx` 第 4 条 | **1 failed / 21 passed**：`expected "vi.fn()" to be called 2 times, but got 1 times`；还原 22/22 |
| M3 | 核心删除十三徽+分位条件（`if false`） | Rust 单测 + 策略锚点 | `truth_table_matches_two_conditions` FAILED：`left: (Font, Default)` / `right: (Svg, Hui13WithFen)`（render.rs:85）；`verify-agent-docs` FAIL 1 |
| M4 | 核心删除抹/木+走手条件（`if false`） | Rust 单测 + 策略锚点 | Rust FAILED：`left: (Font, Default)` / `right: (Svg, MoWithSlide)`（render.rs:100）；`verify-agent-docs` FAIL 1 |
| M5 | 核心新增第三类（泛音走 Svg，复用 `MoWithSlide`），重建 WASM | 跨平台基线比对 | Rust 单测仍 PASS，渲染健康闸门自身 PASS（Font 89 / Svg 22、判红 0），但比对红：**82.0% (91/111)**，20 条 `surface 不一致：Font vs Svg`（V-092…） |

还原 `render.rs` 并 `just build-wasm` 后：Rust 单测复绿；四份关键产物
（`apps/web/wasm/taiyin_core_bg.wasm`、`apps/web/public/wasm/taiyin_core_bg.wasm`、
`apps/web/wasm/taiyin_core.js`、`crates/taiyin-core/wasm-manifest.json`）sha256
与变异前完全一致（脚本输出「还原后产物指纹一致：是」）；`just verify-ime-render`
复绿 111/111；`scripts/verify-wasm-fresh.mjs` 绿。组件两文件还原后 22/22 绿。

## 4. 资产指纹（sha256）

| 文件 | 状态 | sha256 |
|---|---|---|
| `scripts/fixtures/ime-render-macos.json` | 新增 | `239b30c9fd3c670714c76658129d7c7de443c852ec597aa09d62d98bdb754ea1` |
| `apps/web/src/components/__tests__/jianzi-block-plan.test.tsx` | 新增 | `b6e7df86febea8ac28082c395576cd10f3d62bd07327761da432cd252743901f` |
| `apps/web/src/components/jianzi-block.tsx` | 修改 | `edb468a4ae7ed8d972517e367edddbdb78ecb01f4724b4cf643cd86b10bf5643` |
| `scripts/verify-ime-render.mjs` | 修改 | `012e0e1c77bd7ae22e760d7084676200eb6ec44f4f3dc3515e772be6dbcbb6cf` |
| `crates/taiyin-core/src/ime/render.rs` | 未改（单源） | `ebd5d0caffcf25c364b9196719406299f46f51d36a52db8b0d910a17ec5979f2` |

## 5. 结论与可引用点

- **单一来源不是口号，是删掉副本**：`jianzi-block.tsx` 里 `needsSvg` 及
  `state.fen !== null` / `ra === "抹"` 分支全部消失，组件只问 `ime.renderPlan(state)`；
  组件测试还静态扫描源码防止副本回流。
- **缓存也有时序**：未就绪时的 Font 回退不入缓存，就绪后同一状态能拿到真实 SVG；
  去掉这行守卫，单测当场从 22 变 21 失败（M2），这条已记入 `docs/error-ledger.md`
  L-062。
- **自测 21 → 25**：新增四条跨平台闸门断言（健康双端一致、判红溢宽不为 0 拒、
  空样本不假绿、非核心判据来源拒）。
- **111 条黄金集的本机结论**：Font 109 / Svg 2（`MoWithSlide` 1 + `Hui13WithFen` 1），
  healthy 110、豁免 1（V-051 1.25em tail-slide）、判红溢宽 0、placeholder 0、
  measureFailed 0；与 macOS 基线逐条一致率 **100.0% (111/111)**。
- **第三类降级的代价看得见**：核心私增「泛音走 Svg」时，Render 健康闸门本身仍绿，
  只有跨平台基线比对把它拦下（82.0%，20 条 surface 不一致）——这正是「唯一判据 +
  逐条对账」比「各自健康」多出来的那一道。

## 6. 追补：CI Linux 实跑与 `just ci` 接线（2026-12-26）

PR #25 的 CI 全绿（`web` 6m21s、`rust` 5m50s、`coverage` 1m40s、`MSRV` 51s）。CI `web` job
的跨平台字形 step 逐字输出（截取关键段）：

```
✓ self-test 25 项全过
模式：核心 render_plan
黄金集合法样本：111 条
判定：Font 109 条 / Svg 2 条
健康度：healthy 110 / placeholder_hit 0 / overflow 1（其中豁免 1） / measure_failed 0
字体表面溢宽（>1.05em，含占位 1 条）；判红口径 0 条
已写出：/tmp/ime-render-linux.json
✓ 跨平台字形度量通过：字体加载成功、全部量到宽度、无判红溢宽、无替身字形（另有 1 条字尾吟猱溢宽已豁免并列出）
比对：scripts/fixtures/ime-render-macos.json ↔ /tmp/ime-render-linux.json
平台：darwin/arm64 ↔ linux/x64
判定来源：core-render-plan ↔ core-render-plan
两端判定一致率：100.0% (111/111)
判红溢宽：A 0 / B 0

✓ 两端判定一致、判红溢宽为 0
```

Linux 上三条宽样本实测：`V-050「大九六绰抹四」1.51em surface=Svg(MoWithSlide) verdict=healthy`、
`V-051「大九勾四吟」1.25em surface=Font(Default) verdict=overflow`、
`V-064「大十三六勾四」1.99em surface=Svg(Hui13WithFen) verdict=healthy`——与 macOS 的
1.5em / 1.25em / 2em 小数位略有差异，但 surface 与 verdict 完全一致，111 条逐条一致。

按 T-M3-04「接入 `just ci` 前先在 CI 跑通」：CI Linux 实测通过后，把 `verify-ime-render`
接入 `just ci`（`ci: fmt-check clippy test test-web ts-check lint-web check-types-fresh audit verify-ime-render`），
并在 justfile 注释写明本地需 `pnpm exec playwright install chromium` 且先 `just build-wasm`。
`VERIFICATION.md` §3.7 已同步「CI Linux 实跑」行与 `just ci` 接线说明。

诚实边界：

- M5 变异里「还原后产物 sha256 一致」是在 macOS 本机同工具链下核对的；CI 工具链
  产物字节不保证相同。
- `just ci` 新增的 `verify-ime-render` 需要本机已装 Playwright Chromium；它不替代
  CI web job，两边各自独立跑同一组三步。
