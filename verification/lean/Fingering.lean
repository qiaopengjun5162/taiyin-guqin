/-
  太音 · 指法编排 Viterbi 最优性形式化规格

  对应 Rust 实现：crates/taiyin-core/src/jianpu.rs「全局指法编排
  （Viterbi 动态规划）」——每个音有若干候选指法状态（弦/徽/指），
  相邻音之间有转移代价（跨弦、换把、同指换把、时值压力等），
  DP 求整句总代价最小的指法序列。

  本文件证明 DP 的核心保证：DP 算出的最优代价 ≤ 任意一条合法
  指法路径的总代价。即 DP 不会漏掉更优的编排——「全局最优」
  不是宣传语，是可证的。

  简化说明（只证结构性质，不建模具体数值）：
  - 状态抽象为任意类型 α（Rust 中是 GuqinNote 候选），候选集
    抽象为有限列表 S（Rust 中每音候选集可不同；此处取并集，
    不可选状态可用大代价编码，不影响最优性结构）。
  - 代价抽象为 Nat（Rust 中是 i64 且可为负奖励，如同弦奖励；
    整体平移为非负不改变最优路径与相对顺序）。
  - 转移代价带步号 n（对应 Rust 中由前音时值决定的
    time_pressure 随位置变化）。
  - 路径用「逆序列表」表示：表头是最后一个音的状态，
    便于归纳证明；与正序一一对应。

  只用核心 Lean，不依赖 Mathlib。
-/

namespace Taiyin.Fingering

/-- 有限列表的最小值（空表取 0，本文件只在非空候选集上使用）。 -/
def minList : List Nat → Nat
  | [] => 0
  | [x] => x
  | x :: y :: ys => min x (minList (y :: ys))

/-- 最小值不超过表中任意元素。 -/
theorem minList_le_of_mem {l : List Nat} {a : Nat} (h : a ∈ l) :
    minList l ≤ a := by
  induction l with
  | nil => cases h
  | cons x xs ih =>
    cases xs with
    | nil =>
      simp only [List.mem_cons, List.not_mem_nil, or_false] at h
      subst h
      exact Nat.le_refl _
    | cons y ys =>
      show min x (minList (y :: ys)) ≤ a
      rcases List.mem_cons.mp h with rfl | h
      · exact Nat.min_le_left _ _
      · exact Nat.le_trans (Nat.min_le_right _ _) (ih h)

/-- 指法编排问题：初始代价与带步号的转移代价。 -/
structure Problem (α : Type) where
  /-- 第一个音取某状态的代价。 -/
  init : α → Nat
  /-- 第 n 步（从第 n 个音到第 n+1 个音）状态转移代价。 -/
  trans : Nat → α → α → Nat

variable {α : Type} (prob : Problem α) (S : List α)

/-- DP 递推：costTo n s = 处理完前 n+1 个音、且第 n+1 个音取
    状态 s 时的最小总代价。每步在全部前驱状态中取最小。 -/
def costTo : Nat → α → Nat
  | 0, s => prob.init s
  | n + 1, s => minList (S.map fun p => costTo n p + prob.trans n p s)

/-- 一条指法路径的总代价。路径逆序：表头为最后一个音的状态。
    单元素路径代价为初始代价；更长路径 = 前缀路径代价 + 最后
    一步转移代价（步号为前缀长度减一）。 -/
def pathCost (prob : Problem α) : List α → Nat
  | [] => 0
  | [s] => prob.init s
  | s :: p :: rest => pathCost prob (p :: rest) + prob.trans rest.length p s

/-- 路径合法：每个状态都在候选集 S 中。 -/
def ValidPath (path : List α) : Prop :=
  ∀ s ∈ path, s ∈ S

/-- **Viterbi 最优性（终点固定版）**：对任意合法路径，DP 在其
    终点状态上的代价不超过该路径总代价。 -/
theorem costTo_le_pathCost :
    ∀ (path : List α) (n : Nat) (s : α),
      path.length = n + 1 →
      path.head? = some s →
      ValidPath S path →
      costTo prob S n s ≤ pathCost prob path := by
  intro path
  induction path with
  | nil =>
    intro n s hlen _ _
    simp at hlen
  | cons s rest ih =>
    intro n t hlen hhead hvalid
    simp only [List.head?_cons, Option.some.injEq] at hhead
    subst hhead
    cases rest with
    | nil =>
      -- 单音路径：n = 0，DP 代价即初始代价
      simp only [List.length_cons, List.length_nil] at hlen
      have hn : n = 0 := by omega
      subst hn
      show costTo prob S 0 s ≤ pathCost prob [s]
      exact Nat.le_refl _
    | cons p rest' =>
      -- 路径 s :: p :: rest'，n = rest'.length + 1
      simp only [List.length_cons] at hlen
      have hn : n = rest'.length + 1 := by omega
      subst hn
      -- DP 一步展开 ≤ 经前驱 p 的那一项
      have hstep :
          costTo prob S (rest'.length + 1) s
            ≤ costTo prob S rest'.length p
              + prob.trans rest'.length p s := by
        show minList (S.map fun q =>
              costTo prob S rest'.length q
                + prob.trans rest'.length q s) ≤ _
        apply minList_le_of_mem
        apply List.mem_map_of_mem
        exact hvalid p (by simp)
      -- 归纳假设：前缀路径 p :: rest' 的 DP 代价 ≤ 其路径代价
      have hprefix :
          costTo prob S rest'.length p ≤ pathCost prob (p :: rest') := by
        apply ih rest'.length p
        · simp
        · rfl
        · intro x hx
          exact hvalid x (List.mem_cons_of_mem s hx)
      show costTo prob S (rest'.length + 1) s
          ≤ pathCost prob (s :: p :: rest')
      simp only [pathCost]
      omega

/-- DP 全局最优代价：在全部终点状态中取最小。 -/
def dpOpt (n : Nat) : Nat :=
  minList (S.map fun s => costTo prob S n s)

/-- **Viterbi 最优性（全局版）**：DP 全局最优代价 ≤ 任意合法
    路径的总代价。整句指法编排不存在比 DP 结果更便宜的走法。 -/
theorem dpOpt_le_pathCost (path : List α) (n : Nat) (s : α)
    (hlen : path.length = n + 1)
    (hhead : path.head? = some s)
    (hvalid : ValidPath S path) :
    dpOpt prob S n ≤ pathCost prob path := by
  have h1 : dpOpt prob S n ≤ costTo prob S n s := by
    show minList (S.map fun t => costTo prob S n t) ≤ costTo prob S n s
    apply minList_le_of_mem
    apply List.mem_map_of_mem
    -- 终点状态 s 在路径中，故合法
    cases path with
    | nil => simp at hhead
    | cons x xs =>
      simp only [List.head?_cons, Option.some.injEq] at hhead
      subst hhead
      exact hvalid x (by simp)
  exact Nat.le_trans h1
    (costTo_le_pathCost prob S path n s hlen hhead hvalid)

end Taiyin.Fingering
