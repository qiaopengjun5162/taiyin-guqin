/-
  WAV 16-bit PCM 量化规格（对应 crates/taiyin-core/src/wav.rs 的 to_i16）。

  简化说明：浮点样本抽象为整数千分比 x（样本 = x / 1000），
  量化 q(x) = clamp(向零截断(x * 32767 / 1000)，负数支 32768)。
  只证结构性质：饱和边界与满幅值，不建模 f64 舍入细节
  （那部分由 Rust 黄金样例钉住，单调性由 proptest 覆盖）。
-/

/-- 量化：负数乘 32768、非负乘 32767，再饱和到 i16 范围。 -/
def quantize (x : Int) : Int :=
  let scaled := if x < 0 then x * 32768 / 1000 else x * 32767 / 1000
  if scaled < -32768 then -32768 else if scaled > 32767 then 32767 else scaled

theorem quantize_le_max (x : Int) : quantize x ≤ 32767 := by
  unfold quantize
  by_cases h1 : (if x < 0 then x * 32768 / 1000 else x * 32767 / 1000) < -32768
  · simp [h1]
  · by_cases h2 : (if x < 0 then x * 32768 / 1000 else x * 32767 / 1000) > 32767
    · simp [h1, h2]
    · simp [h1, h2]; omega

theorem quantize_ge_min (x : Int) : -32768 ≤ quantize x := by
  unfold quantize
  by_cases h1 : (if x < 0 then x * 32768 / 1000 else x * 32767 / 1000) < -32768
  · simp [h1]
  · by_cases h2 : (if x < 0 then x * 32768 / 1000 else x * 32767 / 1000) > 32767
    · simp [h1, h2]
    · simp [h1, h2]; omega

theorem quantize_zero : quantize 0 = 0 := by decide

theorem quantize_full_positive : quantize 1000 = 32767 := by decide

theorem quantize_full_negative : quantize (-1000) = -32768 := by decide

theorem quantize_over_positive : quantize 2000 = 32767 := by decide

theorem quantize_over_negative : quantize (-2000) = -32768 := by decide

theorem quantize_half_positive : quantize 500 = 16383 := by decide

theorem quantize_half_negative : quantize (-500) = -16384 := by decide
