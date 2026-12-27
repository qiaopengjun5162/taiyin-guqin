/-!
# 减字语法形式化规格

与 Rust core 对齐的命名与规则（单一事实源的规格侧）：
- `ToneType` 对应 `crates/taiyin-core/src/pitch.rs` 的散/按/泛；
- 左手指法、徽位、分位、装饰、右手动作的允许集对应
  `crates/taiyin-core/src/ime/grammar.rs`：
  散音没有左手/徽/分/装饰；装饰（绰注吟猱等）只对按音；
  泛音与按音必须有徽位，按音必须有左手。

本文件只用 Lean 核心，不依赖 Mathlib。
-/

namespace Taiyin

/-- 弦序 1..7（构造子即范围，非法弦序不可表示）。 -/
inductive StringNumber where
  | s1 | s2 | s3 | s4 | s5 | s6 | s7
  deriving DecidableEq, Repr

/-- 音色：散 / 泛 / 按（对应 Rust `ToneType`）。 -/
inductive ToneType where
  | san  -- 散音：空弦
  | fan  -- 泛音：左指轻触徽位
  | an   -- 按音：左指按实
  deriving DecidableEq, Repr

/-- 左手指法：大 / 夕（名）/ 中 / 亻（食）/ 跪。 -/
inductive LeftFinger where
  | da | xi | zhong | yi | gui
  deriving DecidableEq, Repr

/-- 右手动作（常用子集，对应 grammar.rs 的 RIGHT_ACTIONS）。 -/
inductive RightAction where
  | gou    -- 勾
  | tiao   -- 挑
  | mo     -- 抹
  | ti     -- 剔
  | da     -- 打
  | zhai   -- 摘
  | tuo    -- 乇（托）
  | pi     -- 尸（劈）
  | lun    -- 轮
  | suo    -- 锁
  | li     -- 历
  | fu     -- 拂
  deriving DecidableEq, Repr

/-- 装饰/走手音：绰 / 注 / 吟 / 猱（及其组合的代表）。 -/
inductive SlideMark where
  | chuo | zhu | yin | nao | chuoYin | zhuNao
  deriving DecidableEq, Repr

/-- 一个减字：槽位与 Rust `JianziState` 对应。
    徽位用 Nat 表示并在合法性中约束 1..13；
    分位用 Nat 表示 0..9（0 = 整徽，5 = 半）。 -/
structure Jianzi where
  tone : ToneType
  stringNumber : StringNumber
  rightAction : RightAction
  leftFinger : Option LeftFinger
  hui : Option Nat
  fen : Option Nat
  slide : Option SlideMark
  deriving DecidableEq, Repr

/-- 徽位合法范围 1..13。 -/
def huiOk : Option Nat → Bool
  | none => false
  | some h => 1 ≤ h && h ≤ 13

/-- 分位合法：缺省或 0..9。 -/
def fenOk : Option Nat → Bool
  | none => true
  | some f => f ≤ 9

/-- 合法性判定（可计算，与 grammar.rs 的允许集一致）：
    - 散音：无左手、无徽、无分、无装饰；
    - 泛音：必须有合法徽位、无装饰（左手可省）；
    - 按音：必须有左手与合法徽位，装饰可选。 -/
def isValid (j : Jianzi) : Bool :=
  match j.tone with
  | .san =>
      j.leftFinger.isNone && j.hui.isNone && j.fen.isNone && j.slide.isNone
  | .fan =>
      huiOk j.hui && fenOk j.fen && j.slide.isNone
  | .an =>
      j.leftFinger.isSome && huiOk j.hui && fenOk j.fen

/-- 合法性谓词。 -/
def Valid (j : Jianzi) : Prop := isValid j = true

/-- 合法性可决定：判定函数即决策过程。 -/
instance (j : Jianzi) : Decidable (Valid j) :=
  inferInstanceAs (Decidable (isValid j = true))

/-! ## 拼装构造子：键盘拼出来的减字必然合法 -/

/-- 拼装散音：只有弦序与右手。 -/
def mkSan (s : StringNumber) (r : RightAction) : Jianzi :=
  ⟨.san, s, r, none, none, none, none⟩

/-- 拼装泛音：徽位由调用方给出，合法性以徽位范围为条件。 -/
def mkFan (s : StringNumber) (r : RightAction) (h : Nat) : Jianzi :=
  ⟨.fan, s, r, none, some h, none, none⟩

/-- 拼装按音：左手与徽位必填，装饰可选。 -/
def mkAn (s : StringNumber) (r : RightAction) (l : LeftFinger)
    (h : Nat) (slide : Option SlideMark) : Jianzi :=
  ⟨.an, s, r, some l, some h, none, slide⟩

theorem mkSan_valid (s : StringNumber) (r : RightAction) :
    Valid (mkSan s r) := rfl

theorem mkFan_valid (s : StringNumber) (r : RightAction) (h : Nat)
    (hh : 1 ≤ h ∧ h ≤ 13) : Valid (mkFan s r h) := by
  unfold Valid isValid mkFan huiOk fenOk
  simp [hh.1, hh.2]

theorem mkAn_valid (s : StringNumber) (r : RightAction) (l : LeftFinger)
    (h : Nat) (slide : Option SlideMark)
    (hh : 1 ≤ h ∧ h ≤ 13) : Valid (mkAn s r l h slide) := by
  unfold Valid isValid mkAn huiOk fenOk
  simp [hh.1, hh.2]

/-! ## 非法组合不可通过校验 -/

/-- 散音带左手非法。 -/
theorem san_with_left_invalid (s : StringNumber) (r : RightAction)
    (l : LeftFinger) :
    ¬ Valid ⟨.san, s, r, some l, none, none, none⟩ := by
  unfold Valid isValid
  simp

/-- 散音带徽位非法。 -/
theorem san_with_hui_invalid (s : StringNumber) (r : RightAction) (h : Nat) :
    ¬ Valid ⟨.san, s, r, none, some h, none, none⟩ := by
  unfold Valid isValid
  simp

/-- 按音无左手非法。 -/
theorem an_without_left_invalid (s : StringNumber) (r : RightAction)
    (h : Nat) (slide : Option SlideMark) :
    ¬ Valid ⟨.an, s, r, none, some h, none, slide⟩ := by
  unfold Valid isValid huiOk fenOk
  simp

/-- 按音无徽位非法。 -/
theorem an_without_hui_invalid (s : StringNumber) (r : RightAction)
    (l : LeftFinger) (slide : Option SlideMark) :
    ¬ Valid ⟨.an, s, r, some l, none, none, slide⟩ := by
  unfold Valid isValid huiOk fenOk
  simp

/-- 泛音带装饰非法（装饰只对按音）。 -/
theorem fan_with_slide_invalid (s : StringNumber) (r : RightAction)
    (h : Nat) (m : SlideMark) :
    ¬ Valid ⟨.fan, s, r, none, some h, none, some m⟩ := by
  unfold Valid isValid huiOk fenOk
  simp

/-- 徽位越界（>13）非法：泛音与按音皆然。 -/
theorem hui_out_of_range_invalid_fan (s : StringNumber) (r : RightAction)
    (h : Nat) (hh : 13 < h) :
    ¬ Valid ⟨.fan, s, r, none, some h, none, none⟩ := by
  unfold Valid isValid huiOk fenOk
  simp [Nat.not_le.mpr hh]

theorem hui_out_of_range_invalid_an (s : StringNumber) (r : RightAction)
    (l : LeftFinger) (h : Nat) (hh : 13 < h) :
    ¬ Valid ⟨.an, s, r, some l, some h, none, none⟩ := by
  unfold Valid isValid huiOk fenOk
  simp [Nat.not_le.mpr hh]

/-! ## 合法减字的结构后果（规格供 Rust 侧对照） -/

/-- 合法的散音必然无左手、无徽、无分、无装饰。 -/
theorem valid_san_structure (j : Jianzi) (ht : j.tone = .san)
    (hv : Valid j) :
    j.leftFinger = none ∧ j.hui = none ∧ j.fen = none ∧ j.slide = none := by
  unfold Valid isValid at hv
  rw [ht] at hv
  simp only [Bool.and_eq_true, Option.isNone_iff_eq_none] at hv
  exact ⟨hv.1.1.1, hv.1.1.2, hv.1.2, hv.2⟩

/-- 合法的按音必然有左手与 1..13 的徽位。 -/
theorem valid_an_structure (j : Jianzi) (ht : j.tone = .an)
    (hv : Valid j) :
    j.leftFinger.isSome ∧ ∃ h, j.hui = some h ∧ 1 ≤ h ∧ h ≤ 13 := by
  unfold Valid isValid at hv
  rw [ht] at hv
  simp only [Bool.and_eq_true] at hv
  refine ⟨hv.1.1, ?_⟩
  cases hh : j.hui with
  | none => simp [huiOk, hh] at hv
  | some h =>
      refine ⟨h, rfl, ?_, ?_⟩ <;> simp [huiOk, hh] at hv ⊢ <;> omega

/-- 合法的泛音必然无装饰且徽位在 1..13。 -/
theorem valid_fan_structure (j : Jianzi) (ht : j.tone = .fan)
    (hv : Valid j) :
    j.slide = none ∧ ∃ h, j.hui = some h ∧ 1 ≤ h ∧ h ≤ 13 := by
  unfold Valid isValid at hv
  rw [ht] at hv
  simp only [Bool.and_eq_true, Option.isNone_iff_eq_none] at hv
  refine ⟨hv.2, ?_⟩
  cases hh : j.hui with
  | none => simp [huiOk, hh] at hv
  | some h =>
      refine ⟨h, rfl, ?_, ?_⟩ <;> simp [huiOk, hh] at hv ⊢ <;> omega

/-- 示例：「大九勾四」式按音合法（大指九徽勾四弦）。 -/
example : Valid (mkAn .s4 .gou .da 9 none) :=
  mkAn_valid _ _ _ _ _ ⟨by omega, by omega⟩

/-- 示例：散音挑七弦合法。 -/
example : Valid (mkSan .s7 .tiao) := mkSan_valid _ _

end Taiyin
