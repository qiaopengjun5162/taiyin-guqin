/-
  MIDI 导出规格（对应 crates/taiyin-core/src/midi.rs）。

  建模范围（与 Wav.lean 同一口径：只证结构性质，不假装建模全部）：
  - VLQ（变长数量）编码：delta-time 与 meta 长度都走它，错一位整轨错位。
    按 u32 输入域分五档写死，与 Rust `vlq` 的循环逐档对应
    （Rust 是从低 7 位往上剥、往头部插入；这里直接按档位拼高位在前，
    两者等价由下面的解码往返 + 档位长度 + 具体值共同钉住，
    Rust 侧 proptest 再对任意 u32 做独立解码往返）。
  - gate 发音时长夹紧：`held.clamp(1, span)`，极短音不被抹成 0、
    也不越过本音时值去粘连下一个音。
  - tempo 换算：`60_000_000 / bpm`，bpm 夹到 ≥ 1 后结果有界
    （整数模型：bpm 取整，Rust 的 f64 round 由黄金样例钉住）。
  - 通道 / 音色 / 音高号 / 力度的数据字节界：MIDI 数据字节必须 < 128，
    否则会被解析器当成状态字节，整轨从此错位。
-/

/-- VLQ 编码：每字节低 7 位载荷，除最后一字节外最高位置 1 表示续读。 -/
def vlq (n : Nat) : List Nat :=
  if n < 128 then [n]
  else if n < 16384 then [128 + n / 128, n % 128]
  else if n < 2097152 then [128 + n / 16384, 128 + (n / 128) % 128, n % 128]
  else if n < 268435456 then
    [128 + n / 2097152, 128 + (n / 16384) % 128, 128 + (n / 128) % 128, n % 128]
  else
    [128 + n / 268435456, 128 + (n / 2097152) % 128, 128 + (n / 16384) % 128,
     128 + (n / 128) % 128, n % 128]

/-- VLQ 解码：标准读法，累积器左移 7 位再并入低 7 位。 -/
def vlqDecode (bytes : List Nat) : Nat :=
  bytes.foldl (fun acc b => acc * 128 + b % 128) 0

/-- 核心往返：u32 域内任意 delta-time，编码后解码必须回到原值。
    这条挂了，别的软件读出的节奏就不是谱面节奏。 -/
theorem vlq_roundtrip (n : Nat) (h : n < 4294967296) :
    vlqDecode (vlq n) = n := by
  unfold vlq vlqDecode
  split <;> (try split) <;> (try split) <;> (try split) <;> simp <;> omega

/-- 编码长度 1–5 字节（u32 域），且档位与数值大小严格对应：
    最小编码，不许给小 delta 塞前导续读字节。 -/
theorem vlq_length_le_five (n : Nat) : (vlq n).length ≤ 5 := by
  unfold vlq
  split <;> (try split) <;> (try split) <;> (try split) <;> simp

theorem vlq_length_pos (n : Nat) : 1 ≤ (vlq n).length := by
  unfold vlq
  split <;> (try split) <;> (try split) <;> (try split) <;> simp

theorem vlq_length_one_iff (n : Nat) : (vlq n).length = 1 ↔ n < 128 := by
  unfold vlq
  split <;> (try split) <;> (try split) <;> (try split) <;> simp_all

theorem vlq_length_two_iff (n : Nat) :
    (vlq n).length = 2 ↔ 128 ≤ n ∧ n < 16384 := by
  unfold vlq
  split <;> (try split) <;> (try split) <;> (try split) <;> simp_all <;> omega

/-- 每个编码字节都是合法字节（< 256），u32 域内首字节 ≤ 143。 -/
theorem vlq_bytes_lt_256 (n : Nat) (h : n < 4294967296) :
    ∀ b ∈ vlq n, b < 256 := by
  unfold vlq
  split <;> (try split) <;> (try split) <;> (try split) <;> (intro b hb; simp at hb; (try omega))

/-- 除最后一字节外都带续读位（≥ 128），最后一字节不带（< 128）：
    解析器靠这条知道在哪里停。 -/
theorem vlq_last_lt_128 (n : Nat) :
    ∀ b ∈ (vlq n).getLast? , b < 128 := by
  unfold vlq
  split <;> (try split) <;> (try split) <;> (try split) <;> (intro b hb; simp at hb; (try omega))

theorem vlq_dropLast_ge_128 (n : Nat) :
    ∀ b ∈ (vlq n).dropLast, 128 ≤ b := by
  unfold vlq
  split <;> (try split) <;> (try split) <;> (try split) <;> (intro b hb; simp at hb; (try omega))

/-- 具体值钉住档位边界（与 Rust 黄金样例里的 delta 对照：
    480 tick = 一拍，编码为 [131, 96]）。 -/
theorem vlq_zero : vlq 0 = [0] := by decide
theorem vlq_127 : vlq 127 = [127] := by decide
theorem vlq_128 : vlq 128 = [129, 0] := by decide
theorem vlq_480 : vlq 480 = [131, 96] := by decide
theorem vlq_16383 : vlq 16383 = [255, 127] := by decide
theorem vlq_16384 : vlq 16384 = [129, 128, 0] := by decide

/-- gate 发音时长：span 至少 1 tick 时，held 夹在 [1, span]。
    整数模型：gate 以千分比传入，Rust 侧 f64 round 后再 clamp，
    这里证 clamp 本身的界（round 只影响落点，不影响界）。 -/
def heldTicks (span gatePermille : Nat) : Nat :=
  if span * gatePermille / 1000 < 1 then 1
  else if span * gatePermille / 1000 > span then span
  else span * gatePermille / 1000

theorem held_ge_one (span gatePermille : Nat) (h : 1 ≤ span) :
    1 ≤ heldTicks span gatePermille := by
  unfold heldTicks
  by_cases h1 : span * gatePermille / 1000 < 1
  · simp [h1]
  · by_cases h2 : span * gatePermille / 1000 > span
    · simp [h1, h2]; omega
    · simp [h1, h2]
      exact Nat.le_of_not_lt h1

theorem held_le_span (span gatePermille : Nat) (h : 1 ≤ span) :
    heldTicks span gatePermille ≤ span := by
  unfold heldTicks
  by_cases h1 : span * gatePermille / 1000 < 1
  · simp [h1]; omega
  · by_cases h2 : span * gatePermille / 1000 > span
    · simp [h1, h2]
    · simp [h1, h2]
      exact Nat.le_of_not_gt h2

/-- tempo：bpm ≥ 1 时每四分音符微秒数落在 [1, 60_000_000]，
    写入 3 字节 meta 事件不会溢出（上限 < 2^24 = 16777216 需 bpm ≥ 4，
    极慢 bpm 时 Rust 侧 as u32 后取低 3 字节——这里只证整数界，
    溢出行为由 Rust 黄金样例与 proptest 的 tempo 断言覆盖）。 -/
def usPerQuarter (bpm : Nat) : Nat := 60000000 / max bpm 1

theorem usPerQuarter_le (bpm : Nat) : usPerQuarter bpm ≤ 60000000 := by
  unfold usPerQuarter
  exact Nat.div_le_self _ _

theorem usPerQuarter_pos (bpm : Nat) (h : bpm ≤ 60000000) :
    1 ≤ usPerQuarter bpm := by
  unfold usPerQuarter
  exact (Nat.le_div_iff_mul_le (by omega)).mpr (by omega)

theorem usPerQuarter_60 : usPerQuarter 60 = 1000000 := by decide
theorem usPerQuarter_72 : usPerQuarter 72 = 833333 := by decide

/-- 数据字节界：通道夹到 0–15、音色与音高号夹到 0–127 后，
    状态字节（0x90|ch 等）与数据字节不混淆。 -/
def clampChannel (c : Nat) : Nat := min c 15
def clampData (v : Nat) : Nat := min v 127

theorem clampChannel_le (c : Nat) : clampChannel c ≤ 15 := Nat.min_le_right _ _
theorem clampData_lt_128 (v : Nat) : clampData v < 128 := by
  unfold clampData; omega

theorem noteOn_status_range (c : Nat) :
    144 ≤ 144 + clampChannel c ∧ 144 + clampChannel c ≤ 159 := by
  have h := clampChannel_le c; omega
