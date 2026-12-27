import Jianzi

/-!
# 音高推导形式化规格

与 Rust `crates/taiyin-core/src/pitch.rs` 对应：
- 六种 `PitchTuning` 与七根空弦 MIDI 号逐项一致；
- `ToneType`（散/泛/按）、十三徽比例 `HUI_RATIO`、泛音谐波次数
  `HUI_HARMONIC` 逐项一致；
- 散音 = 空弦；泛音 = 空弦 × 谐波次数；按音 = 空弦 / (1 - p)。

简化说明：Rust 以 f64 频率（Hz）为结果，并支持分位内插与基准音；
本规格把音高表示为 `(空弦 MIDI 号, 相对空弦的频率比（分子,分母）)`，
不建模 log/十二平均律换算与分位（整徽），因此只证明结构性质：
确定性、散音随弦序单调、泛/按音高于同弦散音、合法查询完备。
-/

namespace Taiyin

/-- 定弦（对应 Rust `PitchTuning` 六种）。 -/
inductive PitchTuning where
  | zhengDiao | ruiBin | manJiao | qingShang | taiCu | qiLiang
  deriving DecidableEq, Repr

/-- 弦序数值 1..7。 -/
def stringIndex : StringNumber → Nat
  | .s1 => 1 | .s2 => 2 | .s3 => 3 | .s4 => 4
  | .s5 => 5 | .s6 => 6 | .s7 => 7

/-- 空弦 MIDI 号（对应 Rust `PitchTuning::open_midi`）。 -/
def openMidi : PitchTuning → StringNumber → Nat
  | .zhengDiao, .s1 => 36 | .zhengDiao, .s2 => 38 | .zhengDiao, .s3 => 41
  | .zhengDiao, .s4 => 43 | .zhengDiao, .s5 => 45 | .zhengDiao, .s6 => 48
  | .zhengDiao, .s7 => 50
  | .ruiBin, .s1 => 36 | .ruiBin, .s2 => 38 | .ruiBin, .s3 => 41
  | .ruiBin, .s4 => 43 | .ruiBin, .s5 => 46 | .ruiBin, .s6 => 48
  | .ruiBin, .s7 => 50
  | .manJiao, .s1 => 36 | .manJiao, .s2 => 38 | .manJiao, .s3 => 40
  | .manJiao, .s4 => 43 | .manJiao, .s5 => 45 | .manJiao, .s6 => 48
  | .manJiao, .s7 => 50
  | .qingShang, .s1 => 36 | .qingShang, .s2 => 39 | .qingShang, .s3 => 41
  | .qingShang, .s4 => 43 | .qingShang, .s5 => 46 | .qingShang, .s6 => 48
  | .qingShang, .s7 => 51
  | .taiCu, .s1 => 36 | .taiCu, .s2 => 38 | .taiCu, .s3 => 42
  | .taiCu, .s4 => 43 | .taiCu, .s5 => 46 | .taiCu, .s6 => 48
  | .taiCu, .s7 => 51
  | .qiLiang, .s1 => 36 | .qiLiang, .s2 => 39 | .qiLiang, .s3 => 41
  | .qiLiang, .s4 => 43 | .qiLiang, .s5 => 46 | .qiLiang, .s6 => 48
  | .qiLiang, .s7 => 50

/-- 徽位比例 p（对应 Rust `HUI_RATIO`，整徽）。 -/
def huiRatio : Nat → Option (Nat × Nat)
  | 1 => some (1,8) | 2 => some (1,6) | 3 => some (1,5) | 4 => some (1,4)
  | 5 => some (1,3) | 6 => some (2,5) | 7 => some (1,2) | 8 => some (3,5)
  | 9 => some (2,3) | 10 => some (3,4) | 11 => some (4,5)
  | 12 => some (5,6) | 13 => some (7,8)
  | _ => none

/-- 泛音谐波次数（对应 Rust `HUI_HARMONIC`）。 -/
def huiHarmonic : Nat → Option Nat
  | 1 => some 8 | 2 => some 6 | 3 => some 5 | 4 => some 4 | 5 => some 3
  | 6 => some 5 | 7 => some 2 | 8 => some 5 | 9 => some 3 | 10 => some 4
  | 11 => some 5 | 12 => some 6 | 13 => some 8
  | _ => none

/-- 音高查询（对应 Rust `PitchQuery`，省分位）。 -/
structure PitchQuery where
  stringNumber : StringNumber
  tone : ToneType
  hui : Option Nat
  deriving DecidableEq, Repr

/-- 音高 = (空弦 MIDI, 相对空弦频率比)。 -/
abbrev Pitch := Nat × (Nat × Nat)

/-- 音高推导（对应 Rust `frequency_of` 的结构）。 -/
def pitchOf (t : PitchTuning) : PitchQuery → Option Pitch
  | ⟨s, .san, _⟩ => some (openMidi t s, (1, 1))
  | ⟨s, .fan, some h⟩ => (huiHarmonic h).map fun n => (openMidi t s, (n, 1))
  | ⟨s, .an, some h⟩ => (huiRatio h).map fun p => (openMidi t s, (p.2, p.2 - p.1))
  | _ => none

/-- 合法查询：散音任意；泛/按音须有 1..13 徽位。 -/
def QueryValid (q : PitchQuery) : Prop :=
  q.tone = .san ∨ ∃ h, q.hui = some h ∧ 1 ≤ h ∧ h ≤ 13

/-! ## 确定性 -/

/-- 推导是函数：同输入必同输出（无歧义）。 -/
theorem pitchOf_deterministic (t : PitchTuning) (q : PitchQuery)
    (a b : Pitch) (ha : pitchOf t q = some a) (hb : pitchOf t q = some b) :
    a = b := by rw [ha] at hb; exact Option.some.inj hb

/-! ## 散音随弦序单调 -/

/-- 任一定弦下，空弦 MIDI 随弦序严格递增。 -/
theorem openMidi_strictMono (t : PitchTuning) (s u : StringNumber)
    (h : stringIndex s < stringIndex u) :
    openMidi t s < openMidi t u := by
  cases t <;> cases s <;> cases u <;> simp_all [stringIndex, openMidi]

/-- 散音音高随弦序单调（以空弦 MIDI 计）。 -/
theorem san_pitch_mono (t : PitchTuning) (s u : StringNumber)
    (h : stringIndex s < stringIndex u) :
    (pitchOf t ⟨s, .san, none⟩).map Prod.fst <
      (pitchOf t ⟨u, .san, none⟩).map Prod.fst := by
  show some (openMidi t s) < some (openMidi t u)
  exact openMidi_strictMono t s u h

/-! ## 泛/按音高于同弦散音（频率比 > 1） -/

theorem harmonic_ge_two (h : Nat) (hh : 1 ≤ h ∧ h ≤ 13) :
    ∃ n, huiHarmonic h = some n ∧ 2 ≤ n := by
  have : h = 1 ∨ h = 2 ∨ h = 3 ∨ h = 4 ∨ h = 5 ∨ h = 6 ∨ h = 7 ∨ h = 8 ∨ h = 9 ∨ h = 10 ∨ h = 11 ∨ h = 12 ∨ h = 13 := by omega
  rcases this with rfl|rfl|rfl|rfl|rfl|rfl|rfl|rfl|rfl|rfl|rfl|rfl|rfl <;> exact ⟨_, rfl, by decide⟩

theorem huiRatio_mem (h : Nat) (hh : 1 ≤ h ∧ h ≤ 13) :
    ∃ a b, huiRatio h = some (a, b) ∧ 0 < a ∧ a < b := by
  have : h = 1 ∨ h = 2 ∨ h = 3 ∨ h = 4 ∨ h = 5 ∨ h = 6 ∨ h = 7 ∨ h = 8 ∨ h = 9 ∨ h = 10 ∨ h = 11 ∨ h = 12 ∨ h = 13 := by omega
  rcases this with rfl|rfl|rfl|rfl|rfl|rfl|rfl|rfl|rfl|rfl|rfl|rfl|rfl <;> exact ⟨_, _, rfl, by decide, by decide⟩

/-- 泛音频率比分子 ≥ 2×分母，故高于同弦散音。 -/
theorem fan_above_san (t : PitchTuning) (s : StringNumber)
    (h : Nat) (hh : 1 ≤ h ∧ h ≤ 13) :
    ∃ r : Nat × Nat, pitchOf t ⟨s, .fan, some h⟩ =
      some (openMidi t s, r) ∧ 2 * r.2 ≤ r.1 := by
  obtain ⟨n, hn, h2⟩ := harmonic_ge_two h hh
  exact ⟨(n, 1), by simp [pitchOf, hn], by simp; omega⟩

/-- 按音频率比分子 > 分母，故高于同弦散音。 -/
theorem an_above_san (t : PitchTuning) (s : StringNumber)
    (h : Nat) (hh : 1 ≤ h ∧ h ≤ 13) :
    ∃ r : Nat × Nat, pitchOf t ⟨s, .an, some h⟩ =
      some (openMidi t s, r) ∧ r.2 < r.1 := by
  obtain ⟨a, b, hp, ha0, hab⟩ := huiRatio_mem h hh
  exact ⟨(b, b - a), by simp [pitchOf, hp], by simp; omega⟩

/-! ## 完备性：合法查询必有定义音高 -/

theorem pitchOf_complete (t : PitchTuning) (q : PitchQuery)
    (hv : QueryValid q) : ∃ p, pitchOf t q = some p := by
  obtain ⟨s, tone, hui⟩ := q
  cases tone with
  | san => exact ⟨(openMidi t s, (1, 1)), rfl⟩
  | fan =>
      rcases hv with h | ⟨h, hhui, h1, h13⟩
      · simp at h
      · obtain ⟨n, hn, -⟩ := harmonic_ge_two h ⟨h1, h13⟩
        simp only [] at hhui
        subst hhui
        exact ⟨(openMidi t s, (n, 1)), by simp [pitchOf, hn]⟩
  | an =>
      rcases hv with h | ⟨h, hhui, h1, h13⟩
      · simp at h
      · obtain ⟨a, b, hp, -, -⟩ := huiRatio_mem h ⟨h1, h13⟩
        subst hhui
        exact ⟨(openMidi t s, (b, b - a)), by simp [pitchOf, hp]⟩

/-- 合法减字（Jianzi.lean 的 Valid）对应的查询必有音高。 -/
theorem valid_jianzi_has_pitch (t : PitchTuning) (j : Jianzi)
    (hv : Valid j) :
    ∃ p, pitchOf t ⟨j.stringNumber, j.tone, j.hui⟩ = some p := by
  apply pitchOf_complete
  cases htone : j.tone with
  | san => exact Or.inl (by simp [htone])
  | fan =>
      obtain ⟨h, hh, h1, h13⟩ := (valid_fan_structure j htone hv).2
      exact Or.inr ⟨h, hh, h1, h13⟩
  | an =>
      obtain ⟨-, h, hh, h1, h13⟩ := valid_an_structure j htone hv
      exact Or.inr ⟨h, hh, h1, h13⟩

end Taiyin
