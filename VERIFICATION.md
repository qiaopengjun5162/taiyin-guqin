# 验证与协作契约（Verification & Collaboration Contract）

> 本文件定义本项目在「Agent 加速实现」背景下的工程方法：人负责什么、Claude 负责什么、用哪些验证机制做快速确认，以及不可省略的工程基本功。
> 架构级的「可核验策略」见 `CLAUDE.md`，贡献流程与 Definition of Done 见 `CONTRIBUTING.md`；本文件是它们的协作层补充。

## 0. 一句话原则

**人定方向与标准（规划 / 设计 / eval 设计 / QC 规则），Claude 做实现，验证机制把「实现质量」的审查自动化；人用这些信号做快速确认，但确认本身仍是判断，不是盖章。省下来的是写码的时间，不是思考的时间。**

## 1. 四条工程信条（Why）

1. **研究式方法**：定目标 → 尽可能转化为可量化 eval 指标 → 系统未达标时按三类归因——① 评估方法本身有问题 / ② 环境有问题 / ③ 才是模型或代码问题。
2. **委托实现 + 快速确认**：实现交给 Claude；用信号（编译 / CI / 运行探针）快速确认，不必逐行审阅每行代码。
3. **快速确认建立在大量验证机制上**：格式门、安全门、测试门、部署门、流程门——它们合起来就是一份「分布式 code review」。
4. **必要制衡**：上述绝不等于工程师可以松懈。软件从规划 → 开发 → 交付的基础原则不因 Agent 加速某环节而失效；AI 只让「实现」更快，不能省略规划、设计、判断、质量控制。验证闸门是决策辅助，不是把判断外包给机器。

> 实现越便宜，人的判断反而越值钱：当「把代码写出来」不再是瓶颈，真正的稀缺资源变成了「决定什么是对的」。

## 2. 职责双栏（Division of Responsibility）

### 工程师必须保留（投入思考，不可委托）

- **目标与到达条件**：把「完成」写成可验证的 bar（例如「前后端在跑 + CRUD 实测通 + CI 双绿」），eval 全过即收口。
- **系统架构与扩展点决策**：如 `ANTHROPIC_BASE_URL` 扩展点、减字谱双层渲染架构、由减字反推音高的物理模型。Claude 不会主动提出「我们该留一个代理入口」，需人先想到。
- **eval 设计与阈值设定**：识别准确率 harness 的指标（precision / recall / 分字符错误率）怎么定、多少算过。
- **失败归因判断**：红线究竟是 eval 问题 / 环境问题 / 代码问题哪一类，决定下一步动哪里。
- **质量门豁免裁定**：cargo audit advisory 能否 `ignore`，须符合 `.cargo/audit.toml` 政策（仅豁免「上游无同版本修复」者，如 `RUSTSEC-2026-0381`）。点「ignore all」让 CI 绿但掩风险，是错误做法。
- **确认信号的真伪判断**：避免假确认——「push 了 ≠ CI 绿」「dev server 起了 ≠ 功能通」。

### 可委托 Claude + 快速确认

- 具体实现（函数 / 组件 / 路由 / handler）。
- 机械性修复（rustfmt 格式、依赖补丁级升级）。
- 在既定架构内补单元测试 / 集成测试。
- 运行探针 / 冒烟脚本编写。
- 文档草稿（结构需人审）。

## 3. 验证机制清单（Verification Gates）

本项目的自动化闸门（细节见 `CLAUDE.md`「可核验策略」与 `CONTRIBUTING.md`）：

| 闸门 | 形式 | 拦过什么（实例） |
| ------ | ------ | ------------------ |
| 格式门 | `cargo fmt` 检查（CI + pre-commit） | `LlmConfig` base_url 单行格式不符 rustfmt |
| 安全门 | `cargo audit` + `.cargo/audit.toml` 豁免政策（ADR-0003） | 2026-10-28 新披露的 11 个 advisory（quinn-proto / rustls / tokio 链） |
| 构建 / 测试门 | `cargo nextest`（`--lib` 349 条 + 集成测试）+ 前端 `vitest`（1393 条 / 92 文件） | `waitFor` 不重试、`getByText` 多命中这类交互 bug |
| 覆盖率门 | Rust `cargo llvm-cov nextest --lib --fail-under-lines 75`；前端 `vitest --coverage` 阈值（行 94 / 语句 91 / 分支 84 / 函数 92） | 2026-10-29 之前这两个数字**只上传 artifact、全程 `continue-on-error`**，等于没设防。⚠️ Rust 这条**只能以 CI 判定**：本机（macOS aarch64）会把更多行算进分母，同代码显示 ~56% 而 CI 84%，本地跑必假红（见 CLAUDE.md「覆盖率」节与 `scripts/coverage-local.mjs`） |
| Lint 门 | 前端 `eslint --max-warnings 0`（2026-10-30 起） | 之前 warning 不算失败，`handlePlay` 未 `useCallback` 导致空格键监听每渲染重装的告警就这么溜过去 |
| unsafe 安全前提门 | `clippy::undocumented_unsafe_blocks`（`[workspace.lints.clippy]`，随现有 `cargo clippy --all-targets --all-features --tests --benches -- -D warnings` 生效） | 2026-12-10 吸收自 assay 的 `check-unsafe`（例外必须留理由），但改用 Rust 官方 lint 而非自写登记表——理由写在 `// SAFETY:` 旁，删代码即删理由，不会长出「陈年垃圾场」。补了 4 处缺失前提（`gen_types.rs` 1、`db.rs` 3），变异实测「去掉 SAFETY 前缀 → 当场红，还原即绿」 |
| 真浏览器冒烟门 | Playwright `scripts/smoke-browser.mjs`（CI web job，对着静态产物跑真浏览器断言；条数由脚本自己打印，2026-12-24 实测 51 条） | 假字「散四」、右侧导航 sticky 叠压、360px 滑杆溢出、手机键盘被推到 1128px（红了一个多月没人知道）——jsdom 结构性看不到 |
| 部署门 | 前端静态导出 → GitHub Pages 构建 | 保证线上产物可构建 |
| 流程门 | `build` + `Deploy` 两个 workflow **都绿** | 防止「只推了就说 CI 兜底」的假确认 |
| 闸门覆盖门 | `verify-gate-coverage.mjs`（CI + `just verify-contracts`） | 2026-12-10 吸收自 assay 的 `gate-negative --coverage`：CI 每道闸门必须登记「靠什么证明会红」，新增没登记 / 登记了已摘 / 声称自测但 CI 没跑 / 自测空跑（脚本不认参数）/ 承诺引用不存在的闸门，六项机核；自身 6 条变异自证。这是 L-035「假绿闸门」的结构性防线 |
| 策略锚点门 | `verify-agent-docs.mjs`（CI + `just verify-contracts`） | 2026-12-10 吸收自 assay 的 `check-invariants`：把 CLAUDE.md 关键「可核验策略」绑到源码 token，声明或实现任一漂移即红。当前锚定 SVG 降级两类条件 ↔ `jianzi-block.tsx::needsSvg`（修掉了文档里「泛音/打摘丁倽降级」的旧口径）；9 条变异含 2 条策略漂移自证 |
| 识别 eval（手动） | `tools/eval-jianzi/` 42 条字体真字基线 + 扰动实验 | 视觉模型 exact 0% 的「模板坍缩」负结果；模板匹配 100% 的正结果 |
| 运行探针（手动） | `/health`、`/translate/select` 启发式兜底、曲谱 CRUD 冒烟 | 确认连库、持久化、端到端真通 |

### 3.1 覆盖率基线（2026-10-30 实测，可复现）

| 范围 | 行 | 分支 | 函数 | 语句 | 复现命令 |
| ------ | ---- | ------ | ------ | ------ | ---------- |
| Rust `--lib`（CI 闸门口径） | 74.74% | – | 78.51% | – | `cargo llvm-cov nextest --lib --summary-only` |
| Rust `--workspace`（含 tests/ 集成测试） | 78.76% | – | 84.40% | – | `cargo llvm-cov nextest --workspace --summary-only` |
| 前端 `src/{lib,components,app}` | 94.44% | 85.29% | 90.99% | 92.05% | `pnpm --filter web exec vitest run --coverage` |

单文件要点（同为 2026-10-29 实测，`--workspace` 口径）：
`taiyin-core/jianpu.rs` 98.23%、`taiyin-core/lib.rs` 94.68%、`auth.rs` 100%、
`llm.rs` 78.05%（补测前 59.80%）、`routes.rs` 63.18%、`config.rs` 58.24%。

**这两个数字必须能自己跑出来，不能靠人转述。** 阈值设在基线略下方，用途是「防退步」而非「刷高分」：加了业务代码却没加测试，CI 会红，逼迫补测或在 PR 里显式说明为何调整阈值。

**已知盲区（按优先级，不是「以后再说」而是「知道自己在裸奔」）**：

前端 2026-10-30 三轮补测共加 91 条用例（298 条 / 26 文件），把原先最大的空洞填上了：
`components/jianzipu-keyboard.tsx` **24.1% → 91.96% 行**（16 条：选音色/切换散按清左右手、按键二次点击取消、八度与附点开关、编辑模式保留 id、拼音候选词/空格/方向键/回车提交、纯拼音不追加空谱字）、
`lib/audio-export.ts` **0% → 100%**（12 条：离线渲染排期与预备拍偏移、节拍器拍点数量与重音位置、44 字节 WAV 头逐字段、int16 截断、多声道交错、下载后清理 DOM）、
`app/page.tsx` **27.1% → 91.78% 行**（28 条：播放/停止与节拍器联动、空格快捷键与输入框豁免、BPM 与拍号、导出 WAV 的参数与失败回退、PNG/SVG 导出接线、歌词点击跳转（含节拍器重启对齐）、简谱转减字翻译与追加、保存/更新/失败提示、加载列表/载入/失败、编辑模式、删除音符、曲谱删除（二次确认/删当前打开的/失败）、撤销/重做、AI 面板切换）、
`lib/audio-synth.ts` **51.1% → 100%**（15 条：缓冲长度随时值/尾长/采样率、0.2s 保底、周期下限 2、起音淡入与尾部淡出、[-1,1] 不削波、散音比泛音衰减慢、节拍点击声的 40ms 长度/强弱拍峰值/尾部衰减/固定种子确定性）、
两个 recognizer **→ 100% / 97.95% 行**（8 + 8 条：识别中状态、请求失败原文透出、空结果提示、点格试听按减字算频率与音色、校正框清空回到「未识别」、503 与普通错误分开处理）、
`lib/taiyin-wasm.ts` **→ 97.91% 行**（10 条：初始化幂等/并发去重/失败重试、非 Error 包装、翻译透传与惰性初始化、hook 状态流转与 error 暴露）。

`lib/api.ts` 更早已是 **100% 行 / 88.88% 分支**（14 条：各端点 URL/方法/载荷、`ApiError` 状态与消息映射、错误体非 JSON 的 `statusText` 兜底、503 语义保留、`x-api-key` 有无两态、10s 超时中止）。这些用例都用变异验证确认过「改坏会红」。

**一个数字差点骗过自己的教训（2026-10-30）**：`lib/taiyin-wasm.ts` 一直不在覆盖率分母里——vitest 配置里 `alias` 把 `"@"` 排在 `"@/wasm"` 前面，`@/wasm/taiyin_core` 被解析成不存在的 `src/wasm/…`，于是该文件在测试里加载不了，覆盖率工具解析 TS 失败后**静默剔除**（只在日志留一行 `Failed to parse … Excluding it from coverage`）。修掉别名顺序、补 10 条测试后它才算进分母（97.91%）。**看覆盖率要顺手 grep 一句 `Failed to parse`**，被剔除的文件会让分数虚高。

仍未覆盖的短板（数字皆为同一口径实测）：

- **分支覆盖落后于行覆盖**（85.29% vs 94.44%）：剩下的大多是防御性 `?.`/`??` 与「不可达兜底分支」（如 `glyph && state` 双空时的「未识别」占位、`handleImport` 在 `!grid` 时的早退）。这些分支不该为覆盖率去构造不现实的输入。
- `lib/pinyin-dict.ts` **81.81% 行** —— 大量生僻拼音键没有用例，属数据表而非逻辑。
- `app/layout.tsx` **0%** —— 只有 metadata 与字体挂载，无逻辑；计入口径仅为提醒。
- Rust `routes.rs` 在 `--lib` 口径下是 0%（集成测试不在 lib target），别拿 CI 那个数字误判它没测；`--workspace` 口径下是 63.18%。

**识别准确率 eval（已跑出基线，2026-10-30）**：harness 在 `tools/eval-jianzi/`（标注格式 + `score.py` 计分 + HTML 报告 + 离线自测），指标含 `exact_match` / `detection_rate` / `mean_cer` / `component P·R·F1` / 置信度分桶准确率。42 条 GSUB 自动真值基线上：**通用视觉模型 exact 0%（模板坍缩、置信度不可信），模板匹配 exact 100%**；后者已接入后端识别端点（`RECOGNIZE_MODE=auto` 模板优先、LLM 兜底），端到端 HTTP 复测 42/42。适用边界（噪声/缩放/模糊扰动实验）与两条路径的取舍见该目录 `README.md`。

### 3.2 整页识别基线（2026-10-30 实测，可复现）

复现：`tools/eval-jianzi/sheet_eval.py synth / eval / curve / http-check`（合成谱图来自真字体渲染，非随手画方块）。

| 指标 | 数字 | 复现命令 |
| ------ | ------ | ---------- |
| 切分结构正确（间隙 ≥0.2×字高） | 36/36 页 | `sheet_eval.py eval` |
| 逐格 exact（间隙 ≥0.1，字高 56–96px 混合） | 99.0–99.5% | 同上 |
| 逐格 exact（单字，字高 ≥72px） | **42/42 = 100%** | `sheet_eval.py curve --pool 42` |
| 逐格 exact（字高 48px / 24px） | 97.6% / 59.5% | 同上 |
| Python↔Rust 逐格一致（同批 72 页打真实 HTTP） | **72/72 页、851/851 格** | `sheet_eval.py http-check` |
| 单字 42 条基线（改动后回归） | exact 100%、CER 0 | `score.py --backend …` |

**边界（诚实记录，不是 bug）**：

- **字格间隙 <0.1×字高会粘连**（切分把两字并成一格）；0.1 为临界线（11/12 页）；0.2 起全稳。本项目真实渲染间隙 ≈0.5×字高（24px 字 + 12px 间距），有 5 倍余量。
- **字高 <72px 时密集复合减字（掐拨剌N声等）开始兄弟混淆**（48px 97.6%、24px 59.5%，LANCZOS 重采样口径）。识别整页请用 ≥3× 导出（72px+）。
- **字体固有歧义 11 处已合并为等价写法**（一徽一分≡十一徽等 3 对轮廓完全相同 + md_N≡sm_N 光板数字 7 对）：任何算法都区分不开，命中任一等价写法计对，API 返回等价 truths。
- 切分阈值（列/行 0.10×S 间隙容忍）按 213 真字实测内部白缝分布（列向 p99=2px、行向 max 0.36×字高）标定；改动 `sheet_segment.rs` 必须同步 `sheet_eval.py`（`http-check` 会逐格抓不一致）。

### 3.3 IME 核心层（L2）验证基线（2026-12-20 实测，可复现）

| 指标 | 结果 | 复现命令 |
| --- | --- | --- |
| 核心单测（含 2 条 proptest） | **63 passed**（apply 幂等 / 快照 JSON 回放） | `cargo test -p taiyin-core --lib ime::` |
| 核心 crate 全量 | **548 passed** | `cargo test -p taiyin-core` |
| AC-1 三路径往返 | **100.0% (111/111)**（2026-12-24 黄金集扩真实曲后复测，见 §3.5） | `node scripts/verify-ime.mjs`（严格闸门） |
| AC-2 误输拒绝 | **100.0% (9/9)** | 同上（非法集全部命中 `expectedBlock`） |
| HTTP 契约夹具 | **4 passed** | `cargo test -p taiyin-core --test ime_http_contract_fixture` |
| 跨平台字形（核心计划模式 + 基线比对） | Font 109 / Svg 2；判红溢宽 0（V-051「大九勾四吟」1.25em 按字尾吟猱 ≤1.3em 豁免并逐条打印，见 §3.5/§3.7）；macOS 基线 ↔ 本机 **100% (111/111)** | `just verify-ime-render` |
| WASM 导出面 | **75**（新增 6 个 `ime_*`） | `node scripts/verify-wasm-exports.mjs` |
| WASM 体积 | **768,861 B**；旧基线 651,892 B → **+17.95%** | `node scripts/verify-wasm-budget.mjs` |

**变异验证（改坏→红，均已恢复）**：

| 变异 | 触发的测试 |
| --- | --- |
| 去掉「半扶 / 半涓」保护（回到被「半」截成 fen） | `compound_half_fu/juan_is_right_action_not_fen` 红 |
| 右手校验不再认全字写法（只认键盘偏旁） | `valid_entries_commit_through_hanzi_input` 红 |
| 渲染降级漏掉「木」（只留「抹」） | `truth_table_matches_two_conditions` 红 |
| 历史深度 32 → 16 | `depth_limit_is_32` 红 |

**体积超标原因（诚实记录，不掩盖）**：+17.95% 超出 NFR-1 的 5%。新增 `ime/` 10 个模块、
6 个 JSON 出口与 serde / ts-rs 派生表是真实代码增量；复核 `wasm-opt -Oz` 只能再省约 7KB，
确认不是漏优化。已 `--update` 新基线（`scripts/wasm-budget.json`），M4/T-M4-07 再复核是否需裁数据。

### 3.4 转谱产品化与 MusicXML 适配器（2026-12-21 实测）

| 指标 | 结果 | 复现命令 |
| --- | --- | --- |
| 核心全量 | **556 passed**（新增 musicxml 8 + golden 3） | `cargo test -p taiyin-core` |
| 适配器：主路径 / 休止对齐 / 时值舍入 | 绿 | `cargo test -p taiyin-core musicxml` |
| 拒绝清单（多声部 / 连音 / 反复 / backup / 和弦 / 装饰 / 移调 / 调号变化） | 逐类一绿 | 同上 |
| 3 首金标准 import→place→arrange | **3 passed** | `cargo test -p taiyin-core --test musicxml_golden` |
| 前端相关 5 个测试文件 | **38 passed**（全量 130 文件 / 1708 条） | 见 `material/2026-12-21-转谱产品化.md` |
| WASM 端到端（3 首金标准 import→place→arrange） | **3/3 绿** | `node scripts/verify-musicxml.mjs` |
| WASM 导出 | **76**（新增 `notation_import_musicxml`） | `node scripts/verify-wasm-exports.mjs` |
| WASM 体积 | 2,203,290 B 合计，预算内 | `node scripts/verify-wasm-budget.mjs` |
| 冻结基线 | pages=12 / routes=36 / navTop=3 | `node scripts/verify-frozen-features.mjs` |

**变异验证（改坏→红，均已恢复）**：

| 变异 | 触发的测试 |
| --- | --- |
| `pitchesToSource` 把休止也收进去 | `g2_rest_and_dotted_keep_alignment` 红 |
| 连音线不再拒绝 | `rejects_backup_forward_tie_chord_grace_repeat_transpose` 红 |
| UI 吞掉 issues | `issues-panel.test.tsx` 红 |

### 3.5 真实金标准 · 三环归因 · 渲染健康闸门（2026-12-24 实测，可复现）

| 指标 | 结果 | 复现命令 |
| --- | --- | --- |
| 核心全量 | **600 passed / 0 failed**（`--lib` 564，含 musicxml 13；8 个测试二进制） | `cargo test -p taiyin-core` |
| MusicXML 金标准 | **10 passed**（构造 g1–g3 + 6 份真实琴曲夹具：《仙翁操》C/F 双调号对照、《捣衣》2 条、《花非花》《阳关三叠》《广陵散》各 1 条） | `cargo test -p taiyin-core --test musicxml_golden` |
| 三环归因端到端 | **6 passed**（三跳映射 / 两族留白 / 下标不同源） | `cargo test -p taiyin-core --test attribution` |
| WASM 端到端 | **11/11 绿**（含 `g4_three_rings` 踩两环、`g5_tie_reject` 适配器拒绝） | `node scripts/verify-musicxml.mjs` |
| 减字黄金集（派生数据） | **111 合法 / 9 非法**；来源 = 示例曲谱 27 + 真实琴曲 34 + 字典 59 + 构造 4 | `node scripts/gen-ime-golden.mjs` |
| 黄金集对账 | 逐字节一致 → **EXIT 0**；手改一条 → 结构化 diff + EXIT 1 | `node scripts/gen-ime-golden.mjs --check` |
| 黄金集覆盖断言 | 需求集 156 个状态（去重 52 条）**全部 ∈ golden.valid**，缺一条即红 | 同 `gen-ime-golden.mjs`（生成时自证） |
| 渲染健康自测 | **25 项全过**（含 Svg 降级问责：与 `RenderReason.ts` 同源、未登记 reason 拒收、why/liftWhen 非空；跨平台闸门 4 项：健康双端一致、两端同坏仍拒、空样本不假绿、非核心判据来源被拒） | `node scripts/verify-ime-render.mjs --self-test` |
| 渲染健康闸门 | Font 109 / Svg 2；healthy 110 / placeholder_hit 0 / overflow 1（豁免 V-051）/ measure_failed 0 → **EXIT 0**；判定只读核心 `ime_render_plan`，无前端 `needsSvg` 副本 | `node scripts/verify-ime-render.mjs` |
| 跨平台基线比对 | 同读黄金集逐条比 surface/verdict/豁免（两端都须核心计划、字体加载成功、评全、零占位/零度量失败/零判红溢宽）；macOS 基线实跑 **100% (111/111)**、判红溢宽 0 → **EXIT 0** | `node scripts/verify-ime-render.mjs --json out.json && --compare scripts/fixtures/ime-render-macos.json out.json` |
| SVG 路径结构（源数据） | 两份共 **106 条**（svg-paths 77 / qiji 29）· **466 子路径**全闭合（286+180）· 最短边 4.00 · 最小面积 2.00 · bbox 最大差 1.71（mod_ji，容差 2）；12 项判据全过，自测 **10/10** | `node scripts/verify-svg-structure.mjs --self-test && node scripts/verify-svg-structure.mjs` |
| 前端全量 | **1754 passed / 133 文件**；覆盖率 92.04 / 84.94 / 93.54 / 94.84（阈值 91 / 84 / 92 / 94） | `pnpm test:coverage` |
| 核心行覆盖率 | TOTAL **94.98%**（`musicxml.rs` 95.20%），阈值 75% | `cargo llvm-cov nextest -p taiyin-core --lib --fail-under-lines 75` |
| WASM 导出面 | **76**（本轮只在已有出口的 JSON 里加 `unplaced` 字段，未新增函数） | `just verify-wasm-exports` |
| WASM 体积（三份同源） | raw **813,300 B** / gzip -9 309,172 B / brotli 236,854 B；三份基线相等、sha256 三份一致，预算内；自测 **12/12** | `node scripts/verify-wasm-budget.mjs`（`--self-test`） |
| 探针产物对账 | 7 个校验器全过；`precheck` PASS 9 / WARN 2 / FAIL 0 | `just rebuild-probe-wasm`（建完自动跑 `just verify-artifacts`） |
| 闸门覆盖登记 | **PASS 6 / FAIL 0**，自测 6/6 | `just verify-gate-coverage` |

**体积基线为什么现在比「三份是否同尺寸」**（2026-12-24 二次踩坑补的）：
`just build-wasm` 只刷 `apps/web` 两份，探针那份归 `rebuild-probe-wasm` 管。
`44bcb1c` 之后 web 是 768,861 → 813,300，探针一直躺在 665,568（blob `f700056`），
**每个产物只和自己的旧上限比，于是全都绿**；直到今天重建探针，它才撞出自己的旧上限
（+22.2%）被 CI 拦下。修法不是「记得跑闸门」，而是让漂移自己露头：
`evaluate()` 多一类 `desync`，三份尺寸不齐即红，且 `rebuild-probe-wasm` 建完就地跑
`verify-artifacts`（fresh / exports / budget / probe 四条）。变异验证：裁掉探针 1 字节
→ 红；把 665,568 的旧 blob 放回去（**这套产物在 12-20 的 CI 上是绿的**）→ 红；
还原 `cmp` 一致 → 绿。见台账 L-058。

**2026-12-25 内容同源**：只比尺寸拦不住「尺寸不变的替换」，所以 `evaluate()` 增加
可选的 `hashes`（各产物 sha256），按内容分组：尺寸不同仍报「尺寸不齐」，尺寸相同
但 sha256 不同报「内容不一致」。`measure()` 一次读文件算出尺寸与哈希；`--self-test`
10 → 12 项（同尺寸不同内容被识别、sha256 一致不误报）。变异验证：翻转探针 wasm
第 100 字节（813,300 B 不变）→ 红「同源拷贝内容不一致」；去掉 hash 分组 → 自测红；
还原 → 绿（12/12 全过，实跑 EXIT 0）。

**渲染健康闸门的判据（改这里必须同步本表）**：四种互斥结论
`healthy | placeholder_hit | overflow | measure_failed`，阈值
`OVERFLOW_EM = 1.05` / `PLACEHOLDER_EM = 2.0` / `TAIL_SLIDE_MAX_EM = 1.3`。
默认**硬判红**（退出码 1）；字体未加载或环境不可用是退出码 **2**，不是绿。
唯一豁免：**字尾吟猱族**（非绰/注/急）1.05~1.3em 的接尾宽度 —— 实测
48 个有效右手 × 18 个记号 = 864/864 条恒为 1.25em 且**方块高度不变**，
与「字体无此字」（`攴` 实测 4em）和「整字断成两截」（`大九六绰抹四` 实测 2em 高，
已由 `MoWithSlide` 走 SVG）是三种不同的病。豁免行**照样逐条打印并进 JSON**，
`--compare` 时两端豁免状态不一致也算不一致；占位字形与量不到宽度永不豁免。
不降级到 SVG 的原因：`svg-jianzi-block.tsx` 的让位条件
`hasTail = isFlatAction && isTailSlide` 只对「抹」实现，全类切过去会撞上
「弦序粘住右下角记号」那个已知缺陷。真正修复（补连字或推广尾饰让位）留给渲染专项。

**Svg 降级问责台账**：两条降级（`Hui13WithFen` V-064 实测 2em；`MoWithSlide` V-050 实测
1.5em 宽、2em 高断成两截）各自在 `SVG_ACCOUNT` 里记了 `why` 与撤除条件，报告**绿也逐条打印**；
`renderHealthPass` 拒收未登记的 Svg reason，自测与 ts-rs 生成的 `RenderReason.ts` 对账
（新增变体没写账即红）。台账正文见 `docs/error-ledger.md` L-055 下方。

**变异验证（改坏→红→还原→绿，均已恢复）**：

| 变异 | 触发的测试 / 闸门 |
| --- | --- |
| `transposition_for_key` 位移恒为 0 | `real_xianweng_c_transposes_to_the_same_degrees`、`real_daoyi_blank_count_moves_with_the_key_frame` 红 |
| `midi_to_jianpu` 半音静默吸附 | `g3_chromatic_*`、两条 `real_daoyi_*` 红 |
| `pitches_to_source` 退化成顺序下标 | `g2_rest_and_dotted_keep_alignment`、`real_huafeihua_keeps_rest_alignment_at_full_length` 红 |
| arrange 输出删掉 `unplaced` 字段 | `verify-musicxml.mjs` **11 条里 10 条红**（`g5_tie_reject` 在适配器环就被拒，不走 arrange）；还原后 11/11 绿 |
| 夹具去掉一处 `<alter>-1</alter>` | 闸门 + 2 个 `real_daoyi_*` 红 |
| `TAIL_SLIDE_MAX_EM` 1.3 → 1.0 | 闸门「判红口径 1 条」列出 V-051；自测红 |
| `main` 尾部恢复「默认不判红」 | 同一批数据 **EXIT=0** —— 证明这个开关本身在被测 |
| `verdictOf` ≥2em 返回 healthy | 自测 2 条红（占位判档、豁免不放行占位） |
| `isTailSlideMark` 恒真 | 自测红（内折记号同宽度不该豁免） |
| `RenderReason.ts` 加未登记变体 `NewSvgReason` | 自测「Svg 降级台账与 RenderReason.ts 同源」红 |
| 删掉 `SVG_ACCOUNT.MoWithSlide` 一条台账 | 自测 2 条红 + 实跑「Svg 降级问责缺口 1 条」列 V-050，EXIT 1 |
| 手改 `ime-golden.json` 一条 | `--check` 打印结构化 diff（按文本键定位）+ EXIT 1 |
| 黄金集生成时剔除真实曲减字入集 | 覆盖断言红：`✗ 减字状态覆盖不全：30/156`，打印的前 10 条缺失**全是 `real#`** |
| 需求集不过 `normalizeState` | **仍绿 —— 这是一条无效变异**：`normalizeState` 对当前输入是恒等变换，挡不住它。如实记为「未证明」，不充数 |
| 三页签 `id: "musicxml"` 写回 `"code"` | `translate-page.test.tsx` **3 条红**（唯一样本：点 A 出现 B） |
| `importMusicXml` 去掉数组字段守卫 | `notation-import.test.ts` 2 条红（缺 `pitchesToSource` 仍返回对象） |

⚠️ 表里的 `V-NNN` 是黄金集里的**序号**，不是稳定标识：夹具扩样会让它漂移
（本轮 V-041 → V-051，同一条「大九勾四吟」）。引用样本时**带上减字文本**，别只引编号。

**违反直觉处（别照旧直觉写文案）**：① 6 首真实琴曲只有《捣衣》产生归位留白，
`unplaced` 全为 0 —— 编排环够不着的是**音域边界**（三种定弦给出同一集合），
所以 `target_octave_unreachable` 是主形态、`no_candidate` 在真实曲目里几乎走不到；
② 蕤宾调紧五弦的 ♯3 落在清角，**不是**半音越界；③ 同一批音高换调号后留白条数与位置都变
（fifths=-1 得 2 条 @ {0,4}，fifths=-3 得 1 条 @ {9}），归因表因此不能说「这份谱有问题」。

### 3.6 结构化中间层导出与往返闸门（2026-12-25 实测，可复现）

| 指标 | 结果 | 复现命令 |
| --- | --- | --- |
| 核心全量 | **609 passed / 0 skipped**（新增 `structured_export` 9 条单测） | `cargo nextest run -p taiyin-core` |
| 往返闸门 | 夹具 5 音 / 2 段 / 4 小节 / 2 项有损声明，**EXIT 0**；自测 **18/18**（干净夹具 + 17 条变异，逐条核对失败原因片段） | `node scripts/verify-roundtrip.mjs --self-test && node scripts/verify-roundtrip.mjs` |
| 前端全量 | **1762 passed / 133 文件**（新增结构化导出 7 条：薄壳、引擎未就绪、hook 下载与失败、工具栏入口） | `pnpm --filter web test` |
| WASM 导出面 | **78**（新增 `format_score_structured`、`parse_structured_json`） | `node scripts/verify-wasm-exports.mjs` |
| WASM 体积（三份同源） | raw **852,009 B**（813,300 → +4.76%，上限 894,630 内，**未改基线**）；三份 sha256 一致；自测 12/12 | `node scripts/verify-wasm-budget.mjs` |
| 旧出口未动 | PNG / SVG / PDF / MIDI / 文本码 / 简谱出口代码与金标准全绿 | `just precommit` |
| 闸门覆盖登记 | **PASS 6 / FAIL 0**（新闸门已登记为 selftest，CI 两行已接） | `just verify-gate-coverage` |

**结构化往返闸门守什么**：`format_score_structured` → `parse_structured_json` 后，音数、指法（9 字段）、
音高节奏（数字/八度/时值/附点）、歌词、题跋 meta、分段（段号/标题/段头/音范围）、小节（段内从 1
重计、连续覆盖）必须与源一致；有损项 `id` / `lianmei` 必须在 `lossy` 里逐项带非空理由，且读回
确实丢失（id 重建为 `structured-N`、lianmei 不出现），未声明字段不允许漂移。变异验证：删除 lossy
理由检查 → 自测红「lossy 理由为空白」；删除 lianmei 实际丢失检查 → 自测红（原因为被超集键检查
顺带拦住，已把自测改为逐条核对失败原因片段，防止「被别的断言拦住也算过」的假绿）；还原 → 18/18 全过、实跑 EXIT 0。

### 3.7 渲染单一来源与跨平台基线（2026-12-26 实测，可复现）

| 指标 | 结果 | 复现命令 |
| --- | --- | --- |
| 全量 precommit | Rust **691 passed / 0 skipped**（2 个二进制）；前端 **1893 passed / 142 文件**；tsc / eslint / gen_types 全过 | `just precommit` |
| 前端覆盖率 | 语句 **92.59%**（5963/6440）/ 分支 **85.43%**（4125/4828）/ 函数 **94.25%**（1477/1567）/ 行 **95.27%**（5400/5668），全部高于阈值（91/84/92/94） | `pnpm --filter web test:coverage` |
| 契约闸门 | `verify-contracts` 全绿（13 道；`verify-agent-docs` 自测 **10/10**，两条策略锚点绑 `render.rs`；`verify-text-identity` 370 文件无违规） | `just verify-contracts` |
| 组件读计划测试 | 新增 `jianzi-block-plan.test.tsx` **5/5**；与既有 `jianzi-block.test.tsx` 17 条合计 **22/22**（真 WASM） | `pnpm --filter web exec vitest run src/components/__tests__/jianzi-block.test.tsx src/components/__tests__/jianzi-block-plan.test.tsx` |
| 跨平台字形度量 | **25 项自测全过**；黄金集 111 条：Font 109 / Svg 2；healthy 110 / placeholder_hit 0 / overflow 1（豁免 V-051）/ measure_failed 0；判红溢宽 0 | `just verify-ime-render` |
| 跨平台基线比对 | macOS 基线 `scripts/fixtures/ime-render-macos.json`（darwin/arm64，35,513 B）↔ 本机重跑：**100% (111/111)**、判红溢宽 A 0 / B 0 → EXIT 0 | `node scripts/verify-ime-render.mjs --compare scripts/fixtures/ime-render-macos.json /tmp/ime-render-local.json` |
| 真浏览器回归 | 手机可用性 AC-5 **10/10**（390×844 横溢 0 / 最小可点 44×44 / 录入成功）；IME 三路径 **111/111**、误输 **9/9**、成本预算 5/5 | `just verify-ime` |
| CI 接线 | web job：`--self-test` → `--json /tmp/ime-render-linux.json` → `--compare scripts/fixtures/ime-render-macos.json …`；Linux 一致率须 100%、判红溢宽 0，否则红 | 见 `.github/workflows/build.yml` |
| CI Linux 实跑 | PR #25 `web` job（6m21s）：平台 `darwin/arm64 ↔ linux/x64`，两端判据来源均 `core-render-plan`，一致率 **100.0% (111/111)**，判红溢宽 A 0 / B 0；随后按 T-M3-04 要求接入 `just ci` | CI 日志 `Verify cross-platform glyph rendering (IME golden set)` |

**M3 改了什么**：`JianziBlock` 删除本地 `needsSvg`，只按 `ime.renderPlan(state)` 选字体 / SVG 分支；
状态按稳定 key（过滤 null/undefined、字段名排序）记忆化，上限 512；**WASM 未就绪时的字体回退不入缓存**
（否则就绪后同一状态永远命中旧回退，见台账 L-062）。`verify-ime-render.mjs` 去掉 `needsSvg` 回退副本，
缺 `ime_render_plan` 导出直接退出码 2；`--compare` 改用 `compareGate`：除逐条一致外，两端还须
`decisionSource === "core-render-plan"`、字体加载成功、评全、零占位/零度量失败/零判红溢宽，空样本不假绿。
CLAUDE.md 的两类判据声明与 `verify-agent-docs.mjs` 锚点同改指 `crates/taiyin-core/src/ime/render.rs`。
`just ci` 已接入 `verify-ime-render`（按 T-M3-04 要求，先在本轮 PR 的 CI Linux 实跑 100% 通过后接入；
本地需 `pnpm exec playwright install chromium` 且先 `just build-wasm`）；CI web job 亦独立运行同一组三步。

**变异验证（改坏→红→还原→绿，均已恢复）**：

| 变异 | 触发的测试 / 闸门 |
| --- | --- |
| `JianziBlock` 的 SVG 分支短路（`if (false && renderPlanFor(state)…)`） | 两文件 **7 failed / 15 passed**：计划覆盖 4 条 + 真 SVG 3 条红；还原 22/22 绿 |
| `renderPlanFor` 去掉未就绪守卫（回退 Font 写入缓存） | `未就绪时的字体回退不入缓存` 红：`expected vi.fn() to be called 2 times, but got 1 times`；还原 22/22 绿 |
| 核心删除「十三徽 + 分位」条件 | `truth_table_matches_two_conditions` 红（`left: (Font, Default) right: (Svg, Hui13WithFen)`）；`verify-agent-docs` 红 1 条（策略锚点在源码中缺失） |
| 核心删除「抹 / 木 + 走手音」条件 | `truth_table_matches_two_conditions` 红（`left: (Font, Default) right: (Svg, MoWithSlide)`）；`verify-agent-docs` 红 1 条 |
| 核心新增第三类（泛音走 Svg，复用 `MoWithSlide` 原因） | Rust 单测仍绿；重建 WASM 后渲染健康闸门本身绿（Font 89 / Svg 22），但跨平台基线比对红：**82.0% (91/111)**，20 条 `surface 不一致：Font vs Svg`（V-092…）；还原重建后产物 sha256 与变异前一致、闸门复绿 111/111 |

### 3.8 分层收口与工作台拆分（2026-12-26 实测，可复现）

| 指标 | 结果 | 复现命令 |
| --- | --- | --- |
| 分层闸门自测 | **16/16**：R-1~R-9 每条规则至少一例吃红 + 合法样本不误报 + 白名单上限只降不升 | `node scripts/verify-layers.mjs --self-test` |
| 分层闸门实跑 | **扫描 373 个文件、违规 0 条；剩余白名单 0/0**（`allowlistLimit: 0`、`allowlist: []`） | `just verify-layers` |
| 扩展冻结闸门 | 自测 **7 项全过**；实跑 **pages=12/12 routes=36/36 navTop=3/3**；`frozenDirs` 登记 `features/extension`（仅 `README.md` 允许存在） | `just verify-frozen` |
| 闸门覆盖登记 | `verify-layers.mjs` 登记为 `selftest`；`verify-gate-coverage` 自测 **6/6**、实跑 **PASS 6 / FAIL 0** | `node scripts/verify-gate-coverage.mjs --self-test && node scripts/verify-gate-coverage.mjs` |
| 全量 `just ci` | Rust **796 passed / 0 skipped**；前端 **142 文件 / 1893 passed**；tsc / eslint / git diff 生成类型 / cargo audit（1 allowed warning）全过；`verify-ime-render` 25 项自测 + 111/111 | `just ci` |
| 前端覆盖率 | 语句 **92.6%**（5972/6449）/ 分支 **85.43%**（4125/4828）/ 函数 **94.26%**（1480/1570）/ 行 **95.27%**（5408/5676），高于阈值（91/84/92/94）；无 `Failed to parse` 噪声 | `pnpm --filter web exec vitest run --coverage` |
| 静态导出 | 16/16 页生成成功（含 `/`、`/translate`、`/zidian` 等全部路由） | `just build-web` |
| 版面与可读性前置 | 布局预算（mobile aboveFoldInteractive 14/16、docHeight 1584/1731、navHeight 56/61）、几何（桌面+移动全页无断裂）、视觉闸门同步 3/3 全过 | 对 `apps/web/dist` 起 `serve` 后跑 `verify-layout-budget` / `verify-layout-geometry` / `verify-visual-gates-sync` |
| 真浏览器冒烟 | **51 条全过**（含撤销/重做/节拍器、子页面内容与无横向溢出、移动端打完一个字） | `SMOKE_URL=http://localhost:<port>/taiyin-guqin node scripts/smoke-browser.mjs` |
| 契约闸门 | `verify-contracts` 全绿（含 `verify-layers`、冻结路径校验、`verify-public-numbers` 6 项、`verify-agent-docs` 12 项） | `just verify-contracts` |

**M4 改了什么**：`scripts/layers.json` 定义层归属（14 类必填层 + `web.test` / `core.bin` /
`web.binding` / `web.hooks` 补充层），`verify-layers.mjs` 套 R-1~R-9；`app/page.tsx` 收成 8 行
装配，工作台主体迁 `features/workbench/score-workbench.tsx`，状态与编辑流拆到
`use-score-document.ts` / `use-score-editing.ts`；`useScorePhrases` 迁 `lib/use-score-phrases.ts`；
`wasm-bootstrap.tsx` 改走 `@/lib/client`，门面新增 `initWasmSync` 且 client-boundary 白名单清零；
`features/extension/README.md` + `frozen-features.json` 冻结登记；`verify-publish` /
`verify-public-numbers` 把工作台补进扫描列表；`vitest` 覆盖率排除 `src/**/*.md`；`just verify-layers`
进 `verify-contracts` 与 CI web job（Build WASM 前）。

**变异验证（改坏→红→还原→绿，全部已恢复）**：

| 变异 | 触发的测试 / 闸门 | 关键输出 |
| --- | --- | --- |
| 真实文件：`wasm-bootstrap.tsx:4` 从 `@/lib/client` 改回 `@/lib/taiyin-wasm` | `verify-layers` R-1 | `✗ 分层闸门 FAIL：违规 1 条；剩余白名单 0/0`；`wasm-bootstrap.tsx:4 — R-1 — web.ui 不得直接 import 绑定层（@/lib/taiyin-wasm），应经 @/lib/client`；`MUTATED_EXIT=1`；还原 `✓ 分层闸门通过：扫描 373 个文件，违规 0 条；剩余白名单 0/0`、`RESTORED_EXIT=0` |
| 真实文件：`score-workbench.tsx` 注入超线文案 `一键打谱` | `verify-publish --copy-only` | `❌ 对外口径无超线表述 — apps/web/src/features/workbench/score-workbench.tsx: 一键打谱`、`PASS 3 / WARN 1 / FAIL 1`；还原后 `✅ 对外口径无超线表述 — 11 个当前口径文件 / 10 条禁用短语`、`PASS 4 / WARN 1 / FAIL 0` |
| 真实文件：`score-workbench.tsx` 把「7 处能弹出它」改回旧值 `134` | `verify-public-numbers` | `✗ apps/web/src/features/workbench/score-workbench.tsx：引用的数字与实现一致 — 仍写旧的 134（实现是 7）`、`PASS 5 / FAIL 1`；还原后 `PASS 6 / FAIL 0` |
| 夹具：每条规则各有样本（组件直连绑定层 / 反向引用 features / 输入依赖工作台 / 工作台依赖扩展 / 领域薄壳 `useState` 与网络 / `core.ime` 依赖 `wasm_bindgen` 与读环境变量 / `core.domain` 反向依赖 / TS 显式 `any` / generated 缺生成头 / 新增页面 / 冻结目录新增源文件 / 扩展层非法依赖 app / 白名单新增超限） | `verify-layers --self-test` | 16 条全部 `ok`，`--self-test: PASS 16 / FAIL 0` |
| 夹具：新增页面 / 新增生产路由 / 顶栏首层入口新增 / 冻结路径缺失 / 冻结目录新增源文件 / 扩展层非法依赖 | `verify-frozen-features --self-test` | 7 条全部 `ok`，`--self-test: PASS`（实跑基线 12/12、36/36、3/3） |

**新增分层与冻结约束（改坏先看这里）**：

- 新增文件必须能在 `scripts/layers.json` 匹配到层，否则 R-0 直接判红；新增豁免不会通过——
  `allowlistLimit` 为 0，任何白名单条目都会被自测/实跑拦下，要加必须改规格并评审。
- 扩展层 `apps/web/src/features/extension/` 不是新功能落点：只修 bug；冻结目录新增源文件或
  新增页面/路由/首层入口都会让冻结闸门与 R-9 同时红。
- 遇到「把一个文件拆走」的重构，先查哪些闸门按**文件路径**扫描（文案、数字、覆盖率……），
  路径变了闸门不会自己叫——本轮 `verify-publish` / `verify-public-numbers` 就是这样补上的
  （台账 L-063）。

## 4. 快速确认协议（Quick-Confirm Protocol）

1. **提交前必扫 diff**：`git status` / `git diff --stat`（diff hygiene）。防 `tsconfig.json` 被 `pnpm dev` 误改这类无关改动混入提交。
2. **推送带回显**：`git push --verbose --progress`（沙箱无回显需重定向日志）；推送后**核对两个 workflow 的结论**，不假确认。
3. **「过了」的定义**：相关信号全绿 **且** diff 仅含预期改动。
4. **红灯归因三分类**：eval / env / model（代码），再决定动哪、是否需人裁定豁免。
5. **eval 全过即收口**：不无限小步迭代（「一直在路上」）。
6. **新测试必须亲手看它红一次**（变异验证）：写完断言后，故意把被测逻辑改坏（`if (!res.ok)` → `if (false)`、去掉 `content.trim().is_empty()` 守卫），确认测试**确实变红**，再改回来。理由很朴素——**一条从没红过的测试，等于没测**；绿得心安理得，往往是因为断言根本没碰到代码。这步 30 秒，比事后写复盘便宜得多。
7. **收尾清单从 CI 反查，不从记忆列**：`grep -nE "run: |node scripts/" .github/workflows/build.yml` 得到闸门全集，逐条打勾。改过 Rust 源码或 release profile 时**必跑 `just rebuild-probe-wasm`**——`build-wasm` 只管 web 两份产物，探针那一份会安静地留在旧版本（见 `error-ledger.md` L-057，2026-11-08 曾漂移四天，2026-12-24 本地全绿仍被 CI 抓一次）。同一天第二次踩坑补上后半句：**光跑命令还不够，命令得自己验收**——`rebuild-probe-wasm` 现在建完即跑 `just verify-artifacts`（fresh / exports / budget / probe），不再靠人记得回头补跑（L-058）。

## 5. 反模式（Anti-patterns）

- **假确认**：以为 push 了就 CI 绿（必须看 run 结论）。
- **假闸门**：步骤挂着 `continue-on-error: true`，看着有 job、实际永不失败（本项目 coverage job 曾如此）。
- **从没红过的测试**：断言写得很漂亮，改坏实现它照样绿——说明没测到真东西。
- **橡皮章豁免**：`ignore all` 让 CI 绿但掩风险（须按 ADR-0003 逐项裁定）。
- **跳过规划 / 设计思考**：因 Agent 能写代码就不在架构与边界上认真判断。
- **把「快速确认」当成「不确认」**：信号没看就推进。
- **按记忆列收尾清单**：本地十几道闸门全绿、push 后 CI 红在一条没跑过的探针闸门——那张清单测的是"我以为 CI 有哪些闸门"（L-057）。
- **只让产物和自己的旧基线比**：每份拷贝各自"预算内"，三份却根本不同尺寸。同源的东西要横向比，不是纵向比（L-058）。
- **把 env 红当成 eval 红排查**：零行 Rust 改动，`web` job 却死在 `Build WASM`——因为 CI 的 rust `stable` 在两次运行之间自己换代了（1.100.1 → 1.101.0）。CI 红而 diff 与失败层无关时，第一步是 `grep` 两次 job 日志里的工具链版本（`rustc` / `wasm-pack` / `wasm-opt` / runner image），不是重读自己的 commit（L-060）。
- **变异自测只断言「有报错」**：一条变异同时踩中两条断言时，删掉要测的那条依然绿——自测拿「被别的检查顺带拦住」当通过。`verify-roundtrip.mjs` 初版就如此：去掉 lianmei 实际丢失检查，读回多出的 `lianmei` 被「未声明字段」检查接住，18/18 照绿。修法：每条变异声明**必须出现的失败原因片段**，对不上就判红（2026-12-25 实测）。
- **把「真的看不见」当成「闸门坏了」**：一条老闸门在 main 上是绿的、在你的分支上红了，那是分支写坏了，不是量尺失准——先做基线比对再怀疑工具（L-061）。反例是 L-059：那条**从未执行过**的新闸门红得没有道理，红的是锚点不唯一。
- **无限加功能 / 小步空转**：不到达条件不停手。

## 6. 与其他文档的关系

- `CLAUDE.md`：架构级「可核验策略」——每条策略能让 Agent 明确回答「这笔操作是否越界」+ 工程规范。
- `CONTRIBUTING.md`：贡献流程、Definition of Done、Code Review 要求。
- 本文件：把「人 / Claude 如何分工、用哪些信号快速确认、哪些基本功不可省」显式成契约，使上述两份文档的「精神」在 Agent 协作下可被执行。
