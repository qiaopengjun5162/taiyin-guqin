# Kani proof harness 闸门规格（解析核心找反例）

## 背景与来源

- 来源：关注清单高价值项 model-checking/kani
  （`workspace/your_files/followed-github-borrow-list-2026-12-30.md`）：
  `#[kani::proof]` + 非确定输入查 panic / 溢出 / UB，
  CI action 运行；与 Lean 分工——Kani 找反例、Lean 证定理。
- 吸收判定：只借形状，不引依赖、不复制上游代码；
  上游未逐行核验，其效果说法不引用为太音指标。
  本次不真引入 kani 工具链（本地无 rustc，靠 CI），
  先把分工与闸门规则落成可失败的纯校验模块，
  真 harness 接线是明示缺口（见「边界」）。
- 与既有模块分工：仓库现有模块中无 verification / lean /
  kani 相关校验（`lib.rs` 模块表核查）；`converge_check`
  管 spec 验收对账，`atomic_batch` 管批量改谱原子性，
  本模块只管 proof harness 声明是否合格，三者不重叠。

## 目标

解析核心（减字文本 / 简谱 / 编码等入口）将来接 Kani 时，
每个 harness 声明先过本闸门：输入非确定但有界、
检查项齐全、宣称不越界、CI 版本钉死、反例有处置。
闸门结论二态：`Accept`（带 harness 计数）或
`Reject`（逐条点名原因），不许口头宣称「已验证」。

## 需求

### REQ-1 harness 声明：id / 目标 / 计数

- REQ-1.1 每个 harness 必须声明唯一非空 `id` 与可定位
  目标（代码路径含 `/` 或函数名含 `::`）；id 重复、
  为空或目标不可定位，拒绝并点名。
- REQ-1.2 计划必须声明 harness 总数，与实际条数
  不一致时拒绝；空计划拒绝，不许空集真空通过。

### REQ-2 非确定输入必须有界

- REQ-2.1 每个 harness 必须声明至少一个非确定输入，
  输入名非空且不重复——没有非确定输入的 harness
  只是普通单测，不算 proof harness。
- REQ-2.2 输入必须有界：`max_input_len` 与
  `unwind_bound` 均须声明且大于零。无界输入会让
  求解器爆炸或静默截断，拒绝并点名。

### REQ-3 检查项齐全

- REQ-3.1 解析核心 harness 必须同时查 panic 与
  整数溢出，缺一拒绝。
- REQ-3.2 目标含 unsafe 时必须另查未定义行为（UB），
  否则拒绝；检查项不得重复声明。

### REQ-4 Kani 与 Lean 分工不越界

- REQ-4.1 Kani harness 的宣称只能是「找反例」
  （有界范围内未发现反例），宣称「证明定理」拒绝——
  定理证明是 Lean 的职责，二者不许混报。
- REQ-4.2 若声明了对应的 Lean 定理引用，必须可定位
  （含 `/` 或 `::`）；不可定位的定理引用拒绝，
  不许拿「Lean 已证」当口头背书。

### REQ-5 CI 钉版本

- REQ-5.1 每个 harness 必须声明 CI job 名（非空）与
  工具版本；版本必须钉死（含数字的具体版本），
  `latest` / `main` / `nightly` / `*` 等浮动版本拒绝。

### REQ-6 反例处置

- REQ-6.1 发现反例的处置只能是补回归测试；
  直接忽略拒绝。
- REQ-6.2 豁免必须带非空理由留痕，无理由豁免拒绝。

### REQ-7 loop_invariant 括号规则（预防性，2027-01-01 增补）

- 来源：model-checking/kani issue #5463（规格草案
  `workspace/integration/taiyin-kani-loop-invariant/spec-draft.md`
  已核原文）：`for` 循环 `#[kani::loop_invariant(A || B)]`
  因上游宏拼接 `index <= len && <expr>` 未给 expr 加括号，
  实际按 `(index <= len && A) || B` 解析，B 在无 index
  上界时求值，正确循环也误报越界；整体多加一层括号
  `loop_invariant((A || B))` 即通过。太音当前无真
  harness、无 `loop_invariant`（全仓核查为零），本条是
  真 harness 落地前的预防闸门，不宣称上游已修复。
- REQ-7.1 harness 登记的每条 loop_invariant 表达式
  （`ProofHarness.loop_invariants`，最外层括号内原文）
  含顶层 `||`（含 `&&`/`||` 混合）时必须整体外加一层
  括号登记为 `(A || B)`；未加括号拒绝登记并点名
  harness 与表达式。无顶层逻辑运算的简单不变式、
  `||` 只出现在括号内的表达式不强制。
- REQ-7.2 空表达式、括号不配平、字符串字面量未闭合拒绝登记。校验为文本级
  扫描（跳过字符串/字符字面量与行注释，只认括号深度
  为零处的 `||`），不做完整 Rust 解析；闭包等复杂
  表达式登记前人工复核。
- 未落地项（真 harness 接线时逐项验收，不在本增补
  宣称完成）：带括号最小样本真验证通过、升级 Kani 时
  复跑样本（放宽规则须有无括号版也通过的双版证据）、
  误报归因顺序（不变式含 `||` 先查括号再查代码，
  不把上游误报记成太音代码缺陷）。

## 边界

- 缺口（不在本规格）：真 `#[kani::proof]` harness
  代码、kani 工具链与 CI action 接线、解析入口的
  非确定输入构造（`kani::any` 等）、反例回放与
  回归测试自动生成。这些待本地有 rustc / CI
  环境时接线，本模块先保证声明层规则可失败。
- 本模块只校验声明自洽性，不运行求解器、不验证
  目标函数真实存在；真伪由 CI 与人工审查把关。
- 不新增 WASM 导出，不改前端，不引新依赖。

## 验收

- `crates/taiyin-core/src/kani_harness.rs` 纯校验模块
  单测覆盖：合格计划 `Accept` 并回带计数；空计划与
  计数不自洽拒绝；id 重复 / 目标不可定位点名拒绝；
  无非确定输入、无界输入拒绝；缺 panic / 溢出检查、
  unsafe 未查 UB 拒绝；宣称证明定理拒绝、Lean 定理
  引用不可定位拒绝；CI 版本浮动拒绝；反例忽略与
  无理由豁免拒绝、有理由豁免放行；REQ-7 植入负例：
  无括号顶层 `||`（含上游形状
  `index == 0 || last == a[index - 1]`）拒绝并点名，
  整体加括号/简单不变式/`||` 只在括号内放行，空、
  括号不配平与字符串未闭合拒绝，字面量内 `||`/括号不误判。
