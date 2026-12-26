# 太音 · 公开承诺清单（承诺 ↔ 闸门 ↔ 反例）

> **这不是定位文档。** 产品是什么、做到哪、下一步，一律以 `docs/overview.md`；
> 邀请话术与口径红线以 `docs/teacher-trial-kit.md`。本文只做一件事：
> 把项目**已经能对外说的话**与「凭什么守得住」逐条绑定，防止承诺变口号。
>
> 思路吸收自数验 assay 的 `COMMITMENTS_ZH.md`：每条承诺后面必须跟一条能执行的检查，
> 没有检查的承诺是口号，而口号在第一次赶工期时就会被改掉。
>
> **承诺与代码冲突时，以代码为准**，回头修本文。
> `scripts/verify-gate-coverage.mjs` 机核本文引用的闸门名真实存在（表 F 项）——
> 但它只查名字对不对，承诺与代码的实质一致靠人守。

## 怎么读

- **凭什么守得住**：写具体闸门名或测试位置，不是「我们会注意」。
- **反例**：故意弄坏时会怎样。写不出反例的承诺，说明它其实没有门禁，只是话。
- 闸门名用反引号包着，会被 `verify-gate-coverage.mjs` 机核是否真实存在。

## 承诺表

| # | 承诺 | 凭什么守得住 | 反例（弄坏会怎样） |
|---|---|---|---|
| 1 | **减字是一个字，不是散开的零件**：GSUB 连字优先，SVG 只在字体缺失处降级 | CI 闸门 `verify-wasm-exports.mjs` + 单测 `jianzi-block.test.tsx` / `glyph-inventory.test.ts`；另由本地工具 measure-jianzi-block.mjs 量块宽 ≤1.05em（先 GSUB 判真身，再量宽度，顺序不可反）；Svg 降级两条（`Hui13WithFen` / `MoWithSlide`）由 `verify-ime-render.mjs` 的 `SVG_ACCOUNT` 逐条问责（未登记 reason 判红，自测 25 项）；判据只认核心 `render_plan`，CI Linux 与 macOS 基线 `scripts/fixtures/ime-render-macos.json` 逐条比对，一致率须 100% 且判红溢宽 0 | 把字块改回固定 `width` → Linux Chromium 裁字，CI 红；把降级范围调大 → 字形库存闸门与块宽闸门不一致；新增一条 Svg 降级不写账 → 问责缺口红；两端判定漂移或空样本 → 跨平台比对红 |
| 2 | **对外引用的可实测数字与实现一致**：如「敲简谱 1 有 7 个位置」 | `verify-public-numbers.mjs`（--self-test 把数字改回旧值 34 / 134 / 错值，必须红） | 把 7 改回 34 或 134 → 闸门红并指出文件行（本文曾抄旧值 34，2026-12-10 被该闸门实测 7 抓出并改正） |
| 3 | **定弦 / 时值 / 领域常量不出错音**：四份定弦名单同源，含半音定弦不许静默回退正调 | `verify-tuning-contract.mjs`、`verify-duration-code-contract.mjs`、`verify-domain-contracts.mjs`（各有 --self-test） | 改前端一处忘改后端 → 定弦闸门红；改码表忘同步 → 时值闸门红 |
| 4 | **AI 释谱做不到就明说，不假装能识别老谱**：识别是结构性失效，只当技术探索 | `docs/demo-script.md` 口径红线 + `docs/teacher-trial-kit.md` 第 4 节；对外话术由 `verify-publish.mjs --copy-only` fail-closed 白名单管住 | 把「AI 智能识别老谱」写进待发稿 → 文案闸门红；试用话术里写它 → 评审按口径红线发现 |
| 3 补 | **AI 不替人算音高**：翻译/候选由 WASM 确定性生成，LLM 只在有 key 时兜底解释 | `verify-wasm.mjs`（真实 WASM 行为断言）+ `verify-derived-data.mjs`（派生数据对账） | 改 WASM 翻译结果 → 导出/派生闸门红 |
| 5 | **文档数字与产物同源**：对外数字要么可实测、要么写明快照日期 | `verify-public-numbers.mjs` + `verify-agent-docs.mjs`（AGENTS.md ≤60 行转发、无死链） | 把数字改回旧值 → 对外数字闸门红；把第二份真相抄进 AGENTS.md → 文档闸门红 |
| 6 | **闸门自身会红**：每道自测闸门先自证再实跑，不靠人记性 | 本闸门 `verify-gate-coverage.mjs` 的 A–F 六项 + `--self-test` 六条变异；CI 里逐行跑，不合并成 `&&`（L-035） | 新挂闸门不登记 → A 红；声称自测但 CI 没跑 → C 红；自测空跑 → E 红 |
| 7 | **CLAUDE.md 里可核验策略声明与实现一致**：声明不是散文，关键条目绑到源码锚点 | `verify-agent-docs.mjs` 的策略锚点检查（SVG 降级的两类条件绑定到 `crates/taiyin-core/src/ime/render.rs` 源码 token），`--self-test` 10 条变异含 2 条策略漂移 | 文档把降级声明改回旧口径「泛音/打摘丁倽」→ 文档锚点红；源码分支被改而文档没跟 → 源码锚点红 |
| 8 | **每处 unsafe 都写明安全前提**：`unsafe` 块不是「先写后补理由」，`// SAFETY:` 必须说清它在什么条件下成立 | Rust 官方 lint `clippy::undocumented_unsafe_blocks`（`[workspace.lints.clippy]`，2026-12-10 吸收自 assay 的 check-unsafe 后改用官方实现）；CI 已 `--all-targets --all-features --tests --benches -- -D warnings`，故 warn 即红，无需额外 step | 把任一处 `// SAFETY:` 改成普通注释 → clippy 报 `unsafe block missing a safety comment` 并因 `-D warnings` 失败（已做变异实测：db.rs 改坏当场红，还原即绿） |
| 9 | **目录分层边界与扩展冻结由机器守**：层归属、依赖方向、白名单只降不升；扩展层只修 bug，不新增页面/首层入口 | `verify-layers.mjs`（`scripts/layers.json` 归属 + R-1~R-9 + 白名单硬上限 0，自测 16 条）与 `verify-frozen-features.mjs`（页面/路由/顶栏基线只降不升 + 冻结目录只许改既有文件，自测 7 条） | 组件绕过门面直连 `taiyin-wasm` → R-1 红并给出 `文件:行号`；往 `features/extension/` 加源文件或新页面 → R-9/冻结闸门红；往白名单加条目 → 超上限红 |

## 明确不承诺的部分

写下来，否则「没承诺」会被读成「默认做到了」：

- **不承诺真人用过**（真实用户 0，见 `docs/overview.md` 缺口 #1）；邀请发出 ≠ 有人用了。
- **不承诺 AI 识别老谱**（结构失效，见承诺 4）。
- **不承诺后端可达**：线上是纯静态站，`?score=<id>` 直达、社区 tab、本机谱迁移现在用不了（`docs/teacher-trial-kit.md`）。
- **不承诺覆盖所有浏览器 / 小程序真机**：小程序探针只证明能加载能调用，未真机、未发布。

## 这份清单自己怎么更新

1. 加一条承诺，必须同时指出**闸门名或测试函数**；指不出来就别加。
2. 闸门改名或删除，`verify-gate-coverage.mjs` 的 B 项会红——Table 要跟着改。
3. 本文引用的闸门名（`反引号.mjs`）由 F 项机核存在性；承诺实质与代码一致靠人守。
