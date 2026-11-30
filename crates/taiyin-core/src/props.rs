//! 属性测试 —— 用随机输入去撞不变量，补手写用例天生补不上的洞。
//!
//! # 为什么需要这一层
//!
//! 2026-11-28 实测到一件事：前端 1432 条用例 + Rust 442 条全绿，但前端有 6 种
//! 定弦、音高引擎只认 3 种——选「清商调」播放时整首静默回落成正调，差半音，
//! 谱面看不出异常。**没有一条手写用例想到要去问「外调也能算吗」**。
//!
//! 手写用例只能覆盖"你想到的情况"。属性测试反过来：先声明一条对所有输入
//! 都该成立的性质，再让工具随机生成输入去证伪它。它问的是你没想到的那些。
//!
//! # 这里断言的四类性质
//!
//! 1. **全域性**：六种定弦 × 七根弦 × 十三徽，凡参数合法就必须算得出音高（不能返回 None）
//! 2. **单调性**：按音越靠龙龈（徽位号越大）音越高；这是古琴的物理常识，算错就是错
//! 3. **往返一致**：音高 → 简谱唱名 → 再取该唱名的参考音高，误差不超过半个半音
//! 4. **徽位-谐波自洽**：`hui_fraction` 的最简分母必须等于泛音次数表
//!
//! 第 4 条是纯数学事实，也正是「如果真要用 Lean 4，唯一值得证的那一块」——
//! 这里用属性测试拿到它 90% 的价值，成本是几十行而不是几周。

use proptest::prelude::*;

use crate::pitch::{
    CONCERT_PITCH_DEFAULT, PitchContext, PitchQuery, PitchTuning, ToneType, frequency_of,
    frequency_to_jianpu, hui_fraction, open_string_frequency,
};

const ALL_TUNINGS: [PitchTuning; 6] = [
    PitchTuning::ZhengDiao,
    PitchTuning::RuiBin,
    PitchTuning::ManJiao,
    PitchTuning::QingShang,
    PitchTuning::TaiCu,
    PitchTuning::QiLiang,
];

fn tuning_strategy() -> impl Strategy<Value = PitchTuning> {
    prop::sample::select(ALL_TUNINGS.to_vec())
}

fn string_strategy() -> impl Strategy<Value = u8> {
    1u8..=7
}

fn ctx_strategy() -> impl Strategy<Value = PitchContext> {
    // 基准音取古琴常见区间：整床偏低的老琴到标准音之间
    (tuning_strategy(), 415.0f64..=445.0).prop_map(|(tuning, concert_pitch)| PitchContext {
        tuning,
        concert_pitch,
    })
}

proptest! {
    /// 性质 1：合法参数必须算得出音高。
    ///
    /// 这是最该被守住的一条——`None` 会让界面显示「推不出音高」，
    /// 而如果原因是"这个定弦没建模"，那是一条永远修不好的假阴性。
    #[test]
    fn every_valid_query_has_a_frequency(ctx in ctx_strategy(), string_number in string_strategy()) {
        // 散音：不需要徽位
        let san = PitchQuery {
            string_number,
            tone_type: ToneType::散,
            hui: None,
            fen_fraction: None,
        };
        prop_assert!(frequency_of(&san, ctx).is_some(), "散音算不出：弦 {string_number} / {:?}", ctx);

        // 按音与泛音：十三徽全覆盖
        for hui in 1u8..=13 {
            for tone in [ToneType::按, ToneType::泛] {
                let q = PitchQuery {
                    string_number,
                    tone_type: tone,
                    hui: Some(hui),
                    fen_fraction: None,
                };
                prop_assert!(
                    frequency_of(&q, ctx).is_some(),
                    "{:?}音算不出：弦 {} / {} 徽 / {:?}",
                    tone, string_number, hui, ctx
                );
            }
        }
    }

    /// 性质 2：按音随徽位号单调升高（越靠近龙龈，有效弦长越短，音越高）。
    #[test]
    fn pressed_tone_rises_toward_the_bridge(
        ctx in ctx_strategy(),
        string_number in string_strategy(),
        a in 1u8..=12,
        step in 1u8..=12,
    ) {
        let b = a + step;
        prop_assume!(b <= 13);
        let at = |hui: u8| {
            frequency_of(
                &PitchQuery { string_number, tone_type: ToneType::按, hui: Some(hui), fen_fraction: None },
                ctx,
            )
        };
        let (fa, fb) = match (at(a), at(b)) {
            (Some(x), Some(y)) => (x, y),
            _ => return Ok(()), // 由性质 1 负责，这里只管单调性
        };
        prop_assert!(
            fb > fa,
            "{} 徽 ({:.2} Hz) 应低于 {} 徽 ({:.2} Hz)", a, fa, b, fb
        );
    }

    /// 性质 3：**可表示音域内**，音高 → 最近唱名 → 参考音高，偏差不超过 100 音分。
    ///
    /// # 两轮反例逼出来的真实边界（都是规格写错，不是代码错）
    ///
    /// **反例一**：清商调七弦散音 146.72 Hz（D♯3）→ 唱名 6（E）→ 差 100 音分。
    /// 根因：唱名表是**七声**，12 个半音里只占 7 个，最大相邻音程是全音 = 200 音分，
    /// 所以任何音到最近唱名的偏差上界就是 100 音分。第一版断言 ≤50（"四分之一音"）
    /// 是把七声音阶当成了十二平均律——**规格本身错了**，与定弦含不含半音无关。
    ///
    /// **反例二**：739.45 Hz（≈F♯5）→ 唱名 7（`··`）→ 差 **300 音分**。
    /// 根因：八度记号只到 `··`（高两个八度）与 `,,`（低两个八度），
    /// 超出这个窗口的音高会被**吸附到边界记号**。这是 `frequency_to_jianpu`
    /// 的明确设计（见该函数注释："超出窗口的音高会吸附到最近的边界记号"），
    /// 因为简谱记号本身就只有这么多——七弦一徽泛音 D6 也表达不了。
    ///
    /// 所以性质按**可表示音域**分两段，而不是加个宽松上限把两件事混在一起：
    ///   - 音高在 ±2 八度窗口内：偏差 ≤ 100 音分（最近唱名，误差为七声音阶的必然）
    ///   - 音高在窗口外：允许吸附到边界，但**必须吸附到 `··` 或 `,,`**（不能随便给个记号）
    #[test]
    fn jianpu_naming_is_bounded_and_saturates_at_the_edge(
        ctx in ctx_strategy(),
        string_number in string_strategy(),
        hui in 1u8..=13,
        tone_choice in 0u8..3,
    ) {
        let tone = [ToneType::散, ToneType::按, ToneType::泛][tone_choice as usize];
        let q = PitchQuery {
            string_number,
            tone_type: tone,
            hui: if tone == ToneType::散 { None } else { Some(hui) },
            fen_fraction: None,
        };
        let Some(freq) = frequency_of(&q, ctx) else { return Ok(()) };
        let Some(name) = frequency_to_jianpu(freq, ctx.concert_pitch) else {
            prop_assert!(false, "合法频率 {freq} 反推不出唱名");
            return Ok(());
        };

        // 可表示窗口：MIDI 41 − 24 … 41 + 11 + 24（未标记 1=F2 起的 ±2 八度）
        let midi = 69.0 + 12.0 * (freq / ctx.concert_pitch).log2();
        let lo = 41.0 - 24.0;
        let hi = 41.0 + 11.0 + 24.0;
        let cents = cents_from_jianpu_name(freq, &name, ctx.concert_pitch);

        if midi >= lo - 1e-9 && midi <= hi + 1e-9 {
            prop_assert!(
                cents.abs() <= 100.0 + 1e-6,
                "音高 {freq:.2} Hz（MIDI {midi:.1}）在可表示窗口内，\
                 却与唱名 {}（{}）差 {cents:.1} 音分（上限 100）",
                name.number, name.octave
            );
        } else {
            prop_assert!(
                name.octave == "··" || name.octave == ",,",
                "音高 {freq:.2} Hz（MIDI {midi:.1}）超出窗口，\
                 应吸附到边界记号 `··`/`,,`，实际给了 {}（{}）",
                name.number, name.octave
            );
        }
        prop_assert!((1..=7).contains(&name.number), "唱名级数 {} 越界", name.number);
    }

    /// 性质 4：**泛音频率** = 空弦 × (该徽比例的最简分母)。
    ///
    /// ## 为什么不能只比较两张表
    ///
    /// 第一版这条写的是「`hui_fraction` 的最简分母 == 手抄的 EXPECTED 表」。
    /// 变异验证当场戳穿它：把实现里的 `HUI_HARMONIC[6]` 从 2 改成 3，
    /// 这条测试**照样全绿**——因为两边都是我自己抄的常数，谁也没碰实现。
    /// 那是"两张清单互相比对"，不是"实现对不对"。
    ///
    /// 现在改成验**可观测行为**：泛音的实际频率必须等于 `空弦 × 最简分母`。
    /// 谐波表改错，频率立刻变，这条就红。
    #[test]
    fn harmonic_frequency_equals_open_times_denominator(
        ctx in ctx_strategy(),
        string_number in string_strategy(),
        hui in 1u8..=13,
    ) {
        let open = open_string_frequency(string_number, ctx).unwrap();
        let p = hui_fraction(hui, None).unwrap();

        // 比例 p 的最简分母 = 该徽的泛音次数（物理事实：p = 1/n 的节点上轻触得 n 次谐波）
        // 求最小 n 使 p·n 为整数 —— 那个 n 就是该徽的谐波次数
        let mut denom = None;
        for n in 1u32..=16 {
            let scaled = p * f64::from(n);
            if (scaled - scaled.round()).abs() < 1e-9 {
                denom = Some(n);
                break;
            }
        }
        let denom = match denom {
            Some(d) => d,
            None => {
                prop_assert!(false, "{} 徽比例 {} 在 16 以内找不到分母", hui, p);
                return Ok(());
            }
        };

        let freq = frequency_of(
            &PitchQuery {
                string_number,
                tone_type: ToneType::泛,
                hui: Some(hui),
                fen_fraction: None,
            },
            ctx,
        )
        .unwrap();

        let expected = open * f64::from(denom);
        prop_assert!(
            (freq - expected).abs() < 1e-9,
            "{} 徽泛音应为空弦 {:.2} × {} = {:.2} Hz，实际 {:.2} Hz（差 {:.2}%）",
            hui, open, denom, expected, freq, (freq / expected - 1.0) * 100.0
        );
    }

    /// 性质 5：分位内插必须落在相邻两徽之间，且随分位单调。
    #[test]
    fn fen_interpolation_stays_between_neighbours(hui in 1u8..=12, fen in 0.0f64..1.0) {
        let base = hui_fraction(hui, None).unwrap();
        let next = hui_fraction(hui + 1, None).unwrap();
        let here = hui_fraction(hui, Some(fen)).unwrap();
        prop_assert!(
            here >= base && here <= next,
            "{} 徽 + {} 分 = {}，不在 [{}, {}] 内", hui, fen, here, base, next
        );

        // 分位越大越靠近龙龈
        if fen > 0.0 {
            let mid = hui_fraction(hui, Some(fen / 2.0)).unwrap();
            prop_assert!(mid <= here, "分位内插不单调：{fen} → {here}，一半 → {mid}");
        }
    }

    /// 性质 6：散音频率就是空弦频率，与「按在 0 徽」无关。
    #[test]
    fn scattered_tone_equals_open_string(ctx in ctx_strategy(), string_number in string_strategy()) {
        let open = open_string_frequency(string_number, ctx).unwrap();
        let san = frequency_of(
            &PitchQuery { string_number, tone_type: ToneType::散, hui: None, fen_fraction: None },
            ctx,
        )
        .unwrap();
        prop_assert!((san - open).abs() < 1e-9, "散音 {san} ≠ 空弦 {open}");
    }
}

/// 性质 3b：外调确实会超出 50 音分——把这条边界**显式钉住**。
///
/// 如果哪天有人给唱名表加上升降号（让外调也能精确表示），这条会红，
/// 提醒他同步更新 `ARRANGEMENT_TUNING_IDS` 与界面提示，
/// 而不是让「只支持三种」变成一句没人敢动的历史注释。
///
/// 用穷举而不是随机：语言里"存在某个音装不下"是存在性命题，
/// 采样可能恰好全落在能表示的音上，穷举才说得准。
#[test]
fn external_tunings_have_unrepresentable_pitches() {
    let mut worst: Option<(f64, String)> = None;
    for tuning in [
        PitchTuning::QingShang,
        PitchTuning::TaiCu,
        PitchTuning::QiLiang,
    ] {
        let ctx = PitchContext {
            tuning,
            concert_pitch: CONCERT_PITCH_DEFAULT,
        };
        for string_number in 1u8..=7 {
            let Some(freq) = open_string_frequency(string_number, ctx) else {
                continue;
            };
            let Some(name) = frequency_to_jianpu(freq, ctx.concert_pitch) else {
                continue;
            };
            const DEGREE: [f64; 7] = [0.0, 2.0, 4.0, 5.0, 7.0, 9.0, 11.0];
            let octave = match name.octave.as_str() {
                "·" => 12.0,
                "··" => 24.0,
                "," => -12.0,
                ",," => -24.0,
                _ => 0.0,
            };
            let ref_midi = 41.0 + DEGREE[(name.number - 1) as usize] + octave;
            let ref_freq = ctx.concert_pitch * 2f64.powf((ref_midi - 69.0) / 12.0);
            let cents = (1200.0 * (freq / ref_freq).log2()).abs();
            if worst.as_ref().is_none_or(|(w, _)| cents > *w) {
                worst = Some((
                    cents,
                    format!(
                        "{tuning:?} {string_number} 弦 {freq:.2} Hz → 唱名 {}",
                        name.number
                    ),
                ));
            }
        }
    }
    let (cents, detail) = worst.expect("外调必然有空弦音");
    assert!(
        cents > 50.0,
        "外调不再超出四分之一音（最大 {cents:.1} 音分，{detail}）：\
         若唱名表已支持半音，请同步 ARRANGEMENT_TUNING_IDS 与界面提示"
    );
}

/// 把一个频率与「反推出来的唱名」之间的偏差算成音分。
///
/// 唱名的参考音高：未标记的 1 = F2 = MIDI 41，与 `jianpu::PITCH_BASE_MIDI` 同源；
/// 八度记号 `·`/`··` 高八/两个八度，`,`/`,,` 低八/两个八度。
fn cents_from_jianpu_name(freq: f64, name: &crate::pitch::JianpuName, concert_pitch: f64) -> f64 {
    const DEGREE: [f64; 7] = [0.0, 2.0, 4.0, 5.0, 7.0, 9.0, 11.0];
    let octave = match name.octave.as_str() {
        "·" => 12.0,
        "··" => 24.0,
        "," => -12.0,
        ",," => -24.0,
        _ => 0.0,
    };
    let ref_midi = 41.0 + DEGREE[(name.number - 1) as usize] + octave;
    let ref_freq = concert_pitch * 2f64.powf((ref_midi - 69.0) / 12.0);
    1200.0 * (freq / ref_freq).log2()
}

/// 定弦表本身的健全性：六种都不同，且七根弦都严格递增（低弦最低）。
///
/// 这一条不属于随机输入——它是对**常数表**的断言，正好补上手写用例覆盖不到的
/// "新增一种定弦后忘了把它接进 open_midi"这一类遗漏。
#[test]
fn every_tuning_is_ascending_and_distinct() {
    let mut seen: Vec<[i64; 7]> = Vec::new();
    for tuning in ALL_TUNINGS {
        let midi: [i64; 7] = std::array::from_fn(|i| tuning.open_midi()[i] as i64);
        for w in midi.windows(2) {
            assert!(w[1] > w[0], "{tuning:?} 的空弦没有严格递增：{midi:?}");
        }
        assert!(
            !seen.contains(&midi),
            "{tuning:?} 的音高表与已有定弦重复：{midi:?}"
        );
        seen.push(midi);
    }
    assert_eq!(seen.len(), 6, "定弦数量应为 6");
}

/// 定弦解析必须是满射：六个枚举值都能从自己的 wire 值解析回来。
#[test]
fn tuning_parse_covers_every_variant() {
    for tuning in ALL_TUNINGS {
        let wire = serde_json::to_string(&tuning).unwrap();
        let back: PitchTuning = serde_json::from_str(&wire).unwrap();
        assert_eq!(back, tuning, "wire {wire} 解析回 {back:?}，不是 {tuning:?}");
    }
    // 基准音只影响整体高低，不该影响「能算得出」这件事
    let low = PitchContext {
        tuning: PitchTuning::ZhengDiao,
        concert_pitch: 415.0,
    };
    let high = PitchContext {
        tuning: PitchTuning::ZhengDiao,
        concert_pitch: 445.0,
    };
    let a = open_string_frequency(1, low).unwrap();
    let b = open_string_frequency(1, high).unwrap();
    assert!((b / a - 445.0 / 415.0).abs() < 1e-9);
    let _ = CONCERT_PITCH_DEFAULT;
}
