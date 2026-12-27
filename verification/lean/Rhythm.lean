/-
  太音 · 简谱节奏映射形式化规格

  背景：PR #36 暴露减时线映射在 TS、Rust、解析器三处重复实现并互相漂移
  （四分音符被画成八分）。本文件把标准简谱时值记谱规则写成 Lean 规格，
  作为单一事实源；Rust/TS 实现应以 property-based testing 对照本规格。

  标准简谱规则：
  - 减时线（数字下方横线）：全音符 0、二分 0、四分 0、八分 1、十六分 2、三十二分 3
  - 增时线（数字右侧短横）：全音符 3、二分 1、其余 0

  只用核心 Lean，不依赖 Mathlib。
-/

/-- 简谱时值，从长到短。 -/
inductive Duration where
  | whole        -- 全音符
  | half         -- 二分音符
  | quarter      -- 四分音符
  | eighth       -- 八分音符
  | sixteenth    -- 十六分音符
  | thirtySecond -- 三十二分音符
deriving DecidableEq, Repr

namespace Taiyin.Rhythm

open Duration

/-- 时值等级：数值越大时值越短。 -/
def rank : Duration → Nat
  | whole        => 0
  | half         => 1
  | quarter      => 2
  | eighth       => 3
  | sixteenth    => 4
  | thirtySecond => 5

/-- 减时线条数（标准简谱：四分 0、八分 1、十六分 2、三十二分 3）。 -/
def beamLines : Duration → Nat
  | whole        => 0
  | half         => 0
  | quarter      => 0
  | eighth       => 1
  | sixteenth    => 2
  | thirtySecond => 3

/-- 增时线条数（全音符 3、二分 1、其余 0）。 -/
def extensionDashes : Duration → Nat
  | whole        => 3
  | half         => 1
  | quarter      => 0
  | eighth       => 0
  | sixteenth    => 0
  | thirtySecond => 0

/-- 由（减时线，增时线）反解时值；非法组合返回 `none`。 -/
def decode : Nat → Nat → Option Duration
  | 0, 3 => some whole
  | 0, 1 => some half
  | 0, 0 => some quarter
  | 1, 0 => some eighth
  | 2, 0 => some sixteenth
  | 3, 0 => some thirtySecond
  | _, _ => none

/-- 减时线映射单调：时值越短，减时线不少于更长时值。 -/
theorem beamLines_mono {a b : Duration} (h : rank a ≤ rank b) :
    beamLines a ≤ beamLines b := by
  cases a <;> cases b <;> simp [rank, beamLines] at h ⊢ <;> omega

/-- 增时线映射反单调：时值越短，增时线不多于更长时值。 -/
theorem extensionDashes_antitone {a b : Duration} (h : rank a ≤ rank b) :
    extensionDashes b ≤ extensionDashes a := by
  cases a <;> cases b <;> simp [rank, extensionDashes] at h ⊢ <;> omega

/-- 减时线与增时线不同时非零：一个音符要么被减时、要么被增时，不会两者兼有。 -/
theorem not_both_nonzero (d : Duration) :
    beamLines d = 0 ∨ extensionDashes d = 0 := by
  cases d <;> simp [beamLines, extensionDashes]

/-- 时值由（减时线，增时线）唯一确定：映射是单射。 -/
theorem encode_injective {a b : Duration}
    (h : (beamLines a, extensionDashes a) = (beamLines b, extensionDashes b)) :
    a = b := by
  cases a <;> cases b <;> simp [beamLines, extensionDashes] at h ⊢

/-- Round-trip：编码后再解码，得到原时值。 -/
theorem decode_encode (d : Duration) :
    decode (beamLines d) (extensionDashes d) = some d := by
  cases d <;> rfl

/-- 解码成功则编码回去一致：`decode` 的像恰好是合法组合。 -/
theorem encode_decode {n m : Nat} {d : Duration}
    (h : decode n m = some d) :
    beamLines d = n ∧ extensionDashes d = m := by
  unfold decode at h
  split at h <;> simp at h <;> subst h <;> simp [beamLines, extensionDashes]

end Taiyin.Rhythm
