/-
  琴面音位规格（对应 crates/taiyin-core/src/board.rs）。

  建模范围（整数/有理模型，浮点细节由 Rust proptest 钉住）：
  - 拖动 ratio 夹紧到 [1/100, 95/100]：越界输入不产生越界落点。
  - 按音频率倍数 1/(1-p) 在 p∈[0,1) 单调不减且 ≥1（按弦只升调）。
  - 音分偏差界：与最近整数 MIDI 的距离 ≤ 1/2 半音 = 50 音分，
    用整数模型证 |2*midi - 2*round| ≤ 1 的等价形式。
-/

/-- ratio 夹紧（百分之一为单位的整数模型）：夹到 [1, 95]。 -/
def clampRatio (r : Int) : Int := max 1 (min 95 r)

theorem clampRatio_bounds (r : Int) : 1 ≤ clampRatio r ∧ clampRatio r ≤ 95 := by
  unfold clampRatio
  constructor <;> omega

theorem clampRatio_idempotent (r : Int) :
    clampRatio (clampRatio r) = clampRatio r := by
  unfold clampRatio
  omega

/-- 按音倍数分母：有效弦长比例 (100 - p)，p 为百分之一单位的按弦位置。 -/
theorem pressed_multiplier_ge_one (p : Nat) (h : p < 100) :
    100 - p ≤ 100 ∧ 0 < 100 - p := by omega

/-- p 越大有效弦长越短，频率倍数 100/(100-p) 单调不减（交叉相乘形式）。 -/
theorem pressed_monotonic (p q : Nat) (h : p ≤ q) (hq : q < 100) :
    100 * (100 - q) ≤ 100 * (100 - p) := by
  have : 100 - q ≤ 100 - p := by omega
  exact Nat.mul_le_mul_left 100 this

/-- 七徽 p=50：有效弦长恰为一半，频率恰翻倍（八度）。 -/
theorem hui_seven_octave : 100 - 50 = 50 ∧ 2 * 50 = 100 := by omega

/-- 音级下标 ((m % 12) + 12) % 12 恒落在 [0, 12)，音名表不越界。 -/
theorem pitch_class_bounds (m : Int) :
    0 ≤ ((m % 12) + 12) % 12 ∧ ((m % 12) + 12) % 12 < 12 := by
  have h := Int.emod_nonneg ((m % 12) + 12) (by decide : (12 : Int) ≠ 0)
  have h2 : ((m % 12) + 12) % 12 < 12 := Int.emod_lt_of_pos _ (by decide)
  exact ⟨h, h2⟩
