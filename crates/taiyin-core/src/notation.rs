//! 转谱归位：把「别的记谱法」搬进 1=F 简谱网格 —— 五线谱 / 简谱 → 减字谱的第一段。
//!
//! # 为什么这个模块先于 XML 解析存在
//!
//! 五线谱转减字，难的不是读 XML（那是格式问题，读错了会**解析失败**），
//! 而是把任意绝对音高搬进我们表示得出的坐标系——这一步错了**不会报错**，
//! 只是弹出来不是那个音。
//!
//! `jianpu.rs` 的记谱模型只有七级自然音（1=F 清乐七声：F G A B♭ C D E），
//! `JianpuNote` 只有「数字 + 八度」，写不出升降号。所以一支 C 调、G 调、
//! 降 B 调的曲子，必须先**整体移调**到 F 调上，它的音才落得进这个网格。
//! 这一步是纯乐理：可穷举（24 个调 × 七个级数 × 全部半音），不需要 XML、
//! 不需要模型、不需要网络。它是整条链路里唯一「可以证明」的一段，
//! 所以先把它做实，再往两端长。
//!
//! 后续适配器（`musicxml` / `midi` / 图片识别）只负责产出绝对音高数组，
//! 归位一律走这里——三条入口共用一份乐理，不各写一遍。
//!
//! # 一条反直觉的结论：调式不参与移调量
//!
//! 移调量只由**调号**决定，与调式无关。同调号的 C 大调与 A 小调，升降号
//! 是同一套（都没有），所以移调量相同；差别只在「主音落在第几级」——
//! C 大调移过来宫音（1）落在 1，A 小调移过来主音落在 6。
//!
//! 这不是省事，是踩过的坑：曾按 `major` / `minor` 分开算，A 小调算出
//! 「不移调」，可 A 小调里的 B 自然音在 1=F 网格上是 B♭ 的位置，
//! 整支曲子的二级全部表示不了。调式若将来要用于文案（「原调 A 羽」），
//! 单独读即可，**不要**让它再影响移调量。
//!
//! # 反例必须报出来，不能被吸附
//!
//! 半音（升五级、和声小调的升七级、副属和弦、装饰性的经过半音）在
//! 1=F 七声网格上没有位置。`jianpu.rs` 头部已写明「静默错音比不支持更糟」，
//! 这里照办：表示不了的音进 `issues`，带着它在原曲里的下标与音高，
//! 由界面告诉用户「第 12 个音是升五级」，**绝不**就近吸附成邻音。
//!
//! `notes` 与输入等长、表示不了的为 `None`：时值、连线、歌词都要靠下标
//! 与原曲对齐，压缩掉一个音会让后面所有音错位一格——那种错比拒绝更贵。

use serde::{Deserialize, Serialize};

use crate::jianpu::{DEGREE_SEMITONES, JianpuNote, PITCH_BASE_MIDI};

/// 宫音（简谱 1）在 1=F 记谱里的音高类别：F = 5。
const GONG_PITCH_CLASS: i32 = 5;

/// `JianpuNote.octave` 的可表示范围：**记谱记号的上限**，不是编排的搜索窗口。
///
/// 编排侧 `jianpu::nearest_pitch` 扫到 `-3..=4`，但那是内部搜索，不代表写得出：
/// `playback::octave_to_semitones` 只认得 `,` `,,` `·` `··` 四种记号。
/// 一个八度 `-3` 的音在 `JianpuNote` 里存得下，却**没法记在谱上、也没法播**。
/// 归位这一层产出的是要给人看、要给播放的谱，所以按记号上限收，
/// 超出就报 `OutOfOctaves`，而不是产出一个渲染成空白的音。
const OCTAVE_RANGE: (i8, i8) = (-2, 2);

/// 选八度时的参照窗：正调空弦 C2..D3，到一弦八徽泛音 C5 为止。
///
/// **只用来挑一个听起来合理的位置**，不是可达性判据——窗外的音照样输出，
/// 由编排侧按弦/徽可达性如实报告。「这里不管能不能弹」是刻意的：
/// 若在这一层把窗外的音丢掉，用户会看到一支少了几个音的曲子，而不知道少了什么。
const PLACEMENT_WINDOW: (i32, i32) = (36, 72);

/// 表示不了的音，为什么表示不了。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Reject {
    /// 半音：移调后这个音高不在 1=F 清乐七声（F G A B♭ C D E）里。
    Chromatic,
    /// 移调后八度超出 `JianpuNote` 的可表示范围。
    OutOfOctaves,
}

/// 一个表示不了的音，带着它在原曲里的位置。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Issue {
    /// 在原曲音高序列里的下标。界面据此说「第 N 个音」。
    pub index: usize,
    /// 原曲的绝对音高（MIDI），未经移调——报给用户看的是**他谱子上的那个音**。
    pub midi: i32,
    /// 为什么表示不了。
    pub reason: Reject,
}

/// 调号 → 移调量（半音，收敛到 `-6..=6`），使原调的七个自然音全部落进 1=F 网格。
///
/// `fifths` 是五线谱调号的升降号个数（正为升号、负为降号），与 MusicXML
/// `<key><fifths>` 同一套编号。每多一个升号，主音上行一个纯五度（7 个半音），
/// 所以 C(0) → G(1) → D(2) → A(3) → E(4) → B(5) → F♯(6) → C♯(7)，
/// 降号方向倒着走：F(-1) → B♭(-2) → E♭(-3) …
///
/// 超过 ±7 个升降号按等音处理（`fifths = 8` 与 `-4` 同解），
/// 因为调号环本来就以 12 为周期。
pub fn transposition_for_key(fifths: i8) -> i32 {
    // 大调主音的音高类别；同调号的小调共用这一套升降号，故不影响移调量。
    let major_tonic = (7 * i32::from(fifths)).rem_euclid(12);
    let raw = (GONG_PITCH_CLASS - major_tonic).rem_euclid(12);
    // 收进 -6..=6：上四度与下五度等价，取位移小的那个，界面上好说。
    if raw > 6 { raw - 12 } else { raw }
}

/// 绝对音高（MIDI）→ 简谱音符。`offset` 是 `transposition_for_key` 的结果
/// 加上挑八度得到的 12 的倍数。
///
/// 这是 `playback::jianpu_to_midi` 的逆运算：`midi_to_jianpu(m + off, off)`
/// 往返回来必须还是 `m`（`tests` 里对 0..=127 全扫）。
pub fn midi_to_jianpu(midi: i32, offset: i32) -> Result<JianpuNote, Reject> {
    let relative = midi + offset - PITCH_BASE_MIDI;
    let pitch_class = relative.rem_euclid(12);
    let degree = DEGREE_SEMITONES
        .iter()
        .position(|&s| s == pitch_class)
        .ok_or(Reject::Chromatic)? as u8
        + 1;
    let octave = i8::try_from(relative.div_euclid(12)).map_err(|_| Reject::OutOfOctaves)?;
    if octave < OCTAVE_RANGE.0 || octave > OCTAVE_RANGE.1 {
        return Err(Reject::OutOfOctaves);
    }
    Ok(JianpuNote::new(degree, octave))
}

/// 选一个八度位移（12 的倍数），让尽量多的音落进 `PLACEMENT_WINDOW`。
///
/// 同分取**位移最小**的那个，也就是「能不动就不动」。
///
/// 这里刻意**不**把旋律往低音区挤：古琴低音区确实厚实，但把这支曲子
/// 整体压下去两个八度，用户拿原谱对照时看到的是一支「移了调的另一个东西」。
/// 音区该落在哪儿是编排的事（它会如实报告弦徽可达性与 `octave_shift`），
/// 归位这一层只负责「别乱动」与「别搬到窗外面去」。
/// 空输入返回 0（不移），不是「随便挑一个」。
pub fn choose_octave_offset(pitches: &[i32], key_offset: i32) -> i32 {
    let mut best_shift = 0;
    let mut best_count = 0;
    // 按 |shift| 升序：同分时先到的赢，于是「不动」优先于「上下搬一个八度」。
    for shift in [0, -12, 12, -24, 24] {
        let count = pitches
            .iter()
            .filter(|&&p| {
                let placed = p + key_offset + shift;
                placed >= PLACEMENT_WINDOW.0 && placed <= PLACEMENT_WINDOW.1
            })
            .count();
        // 严格大于才换：同分保留先到的（位移更小的）那个。
        if count > best_count {
            best_count = count;
            best_shift = shift;
        }
    }
    best_shift
}

/// 一次归位的结果。
///
/// `notes` 与输入**等长**，表示不了的音是 `None`——见文件头「反例必须报出来」。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Placement {
    /// 总移调量（含八度位移）。
    pub offset: i32,
    /// 调号决定的移调量（`-6..=6`）。
    pub key_offset: i32,
    /// 为挑八度加上的位移（12 的倍数）。
    pub octave_offset: i32,
    /// 与输入等长；表示不了的位置为 `None`。
    pub notes: Vec<Option<JianpuNote>>,
    /// 表示不了的音，按原曲下标升序。与 `notes` 里的 `None` 一一对应。
    pub issues: Vec<Issue>,
}

impl Placement {
    /// 是否整支曲子都搬进来了（没有任何表示不了的音）。
    pub fn is_complete(&self) -> bool {
        self.issues.is_empty()
    }
}

/// 一整支曲子归位：调号定移调量，再挑八度，再逐个音落地。
///
/// 三步是分开的、可单独测的：调号（乐理）→ 八度（听感）→ 落地（坐标系）。
/// 混在一起写的话，「某个调移错了」与「某个八度挑歪了」会表现成同一个症状：
/// 音符看着都在，弹出来不对。
pub fn place(pitches: &[i32], fifths: i8) -> Placement {
    let key_offset = transposition_for_key(fifths);
    let octave_offset = choose_octave_offset(pitches, key_offset);
    let offset = key_offset + octave_offset;

    let mut notes = Vec::with_capacity(pitches.len());
    let mut issues = Vec::new();
    for (index, &midi) in pitches.iter().enumerate() {
        match midi_to_jianpu(midi, offset) {
            Ok(note) => notes.push(Some(note)),
            Err(reason) => {
                notes.push(None);
                issues.push(Issue {
                    index,
                    midi,
                    reason,
                });
            }
        }
    }

    Placement {
        offset,
        key_offset,
        octave_offset,
        notes,
        issues,
    }
}

// ──────────────────────────────────────────────
// JSON 桥接：与 `wasm.rs` 的 `json_error` 约定一致，出错返回 `Err(String)`
// ──────────────────────────────────────────────

fn parse_request<T: serde::de::DeserializeOwned>(input_json: &str) -> Result<T, String> {
    serde_json::from_str(input_json).map_err(|e| format!("请求体解析失败：{e}"))
}

/// 输入 `{"pitches":[60,62,64],"fifths":0}`
/// 输出 `{"offset":5,"keyOffset":5,"octaveOffset":0,"notes":[…],"issues":[]}`
pub fn place_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Request {
        #[serde(default)]
        pitches: Vec<i32>,
        #[serde(default)]
        fifths: i8,
    }
    let req: Request = parse_request(input_json)?;
    serde_json::to_string(&place(&req.pitches, req.fifths)).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 1=F 清乐七声的音高类别（F G A B♭ C D E）。
    const GONG_SCALE: [i32; 7] = [5, 7, 9, 10, 0, 2, 4];

    #[test]
    fn f_major_needs_no_transposition() {
        // fifths = -1 就是一个降号：F 大调，本来就在 1=F 上
        assert_eq!(transposition_for_key(-1), 0);
    }

    #[test]
    fn c_major_moves_up_a_fourth() {
        // C(0) 要落到 F(5)：+5 = 上纯四度
        assert_eq!(transposition_for_key(0), 5);
    }

    #[test]
    fn every_major_key_lands_its_tonic_on_degree_one() {
        for fifths in -7..=7i8 {
            let offset = transposition_for_key(fifths);
            let tonic = (7 * i32::from(fifths)).rem_euclid(12);
            let placed = (tonic + offset).rem_euclid(12);
            assert_eq!(
                placed, GONG_PITCH_CLASS,
                "fifths = {fifths} 的主音没落在宫音上"
            );
        }
    }

    #[test]
    fn a_minor_needs_the_same_transposition_as_c_major() {
        // 同调号同移调量；差别只在「主音落在第几级」，不影响搬不搬得进来。
        // A 小调主音 A(9) 加上 C 调的移调量 5 → D(2) = 1=F 的第 6 级（羽）。
        let offset = transposition_for_key(0);
        let a_minor_tonic: i32 = 9;
        let placed = (a_minor_tonic + offset).rem_euclid(12);
        // 第几级要看「相对宫音几个半音」，不是音高类别本身——
        // DEGREE_SEMITONES 是从宫音量起，直接拿音高类别去查会差整整一个调。
        let semitones_above_gong = (placed - GONG_PITCH_CLASS).rem_euclid(12);
        let degree = DEGREE_SEMITONES
            .iter()
            .position(|&s| s == semitones_above_gong)
            .unwrap()
            + 1;
        assert_eq!(degree, 6);
    }

    #[test]
    fn every_key_signature_maps_its_whole_scale_onto_the_grid() {
        // 24 个调（每调 7 个音）全部要搬得进来；有一个搬不进就说明移调量算错了。
        for fifths in -7..=7i8 {
            let offset = transposition_for_key(fifths);
            let tonic = (7 * i32::from(fifths)).rem_euclid(12);
            for (i, semitone) in DEGREE_SEMITONES.iter().enumerate() {
                let pitch = (tonic + semitone).rem_euclid(12);
                let placed = (pitch + offset).rem_euclid(12);
                assert!(
                    GONG_SCALE.contains(&placed),
                    "fifths = {fifths} 第 {} 级落到了 {placed}",
                    i + 1
                );
            }
        }
    }

    #[test]
    fn key_signatures_beyond_seven_are_enharmonic() {
        // 调号环以 12 为周期：8 个升号 ≡ 4 个降号
        for fifths in -12..=12i8 {
            assert_eq!(
                transposition_for_key(fifths),
                transposition_for_key(fifths - 12),
                "fifths = {fifths} 与 {} 不等价",
                fifths - 12
            );
        }
    }

    #[test]
    fn transposition_stays_within_a_tritone() {
        // 收进 -6..=6 的意义：界面上永远说得清「移高了大二度」，
        // 不会出现「移低了十一个半音」这种等于绕一圈的说法。
        for fifths in -7..=7i8 {
            let offset = transposition_for_key(fifths);
            assert!(
                (-6..=6).contains(&offset),
                "fifths = {fifths} 位移 {offset}"
            );
        }
    }

    #[test]
    fn midi_round_trips_through_the_playback_contract() {
        // 与 `playback::jianpu_to_midi` 互为逆运算——玩家听到的音高与谱面一致。
        for midi in 0..=127 {
            for offset in -12..=12 {
                let Ok(note) = midi_to_jianpu(midi, offset) else {
                    continue;
                };
                let back = crate::playback::jianpu_to_midi(
                    Some(&note.number.to_string()),
                    &octave_label(note.octave),
                );
                assert_eq!(back, Some(midi + offset), "midi={midi} offset={offset}");
            }
        }
    }

    fn octave_label(octave: i8) -> String {
        match octave.cmp(&0) {
            std::cmp::Ordering::Greater => "·".repeat(octave as usize),
            std::cmp::Ordering::Less => ",".repeat((-octave) as usize),
            std::cmp::Ordering::Equal => String::new(),
        }
    }

    #[test]
    fn chromatic_pitches_are_rejected_not_snapped() {
        // F♯(6) 不在 F G A B♭ C D E 里；给了就是在撒谎
        assert_eq!(midi_to_jianpu(42, 0), Err(Reject::Chromatic));
        // G♯(8)
        assert_eq!(midi_to_jianpu(44, 0), Err(Reject::Chromatic));
        // 但降 B(10) 是七声里的四级
        assert_eq!(
            midi_to_jianpu(46, 0).map(|n| (n.number, n.octave)),
            Ok((4, 0))
        );
    }

    #[test]
    fn the_scale_from_f_two_up_is_all_natural_degrees() {
        let expected = [(1, 0), (2, 0), (3, 0), (4, 0), (5, 0), (6, 0), (7, 0)];
        for (i, (number, octave)) in expected.iter().enumerate() {
            let midi = PITCH_BASE_MIDI + DEGREE_SEMITONES[i];
            assert_eq!(
                midi_to_jianpu(midi, 0).map(|n| (n.number, n.octave)),
                Ok((*number, *octave)),
                "第 {} 级",
                i + 1
            );
        }
    }

    #[test]
    fn octaves_below_and_above_are_numbered_relative_to_the_third_string() {
        // 三弦 F2 = 41 恰是 1 的 0 组；一弦 C2 = 36 是低八度的 5
        assert_eq!(
            midi_to_jianpu(36, 0).map(|n| (n.number, n.octave)),
            Ok((5, -1))
        );
        assert_eq!(
            midi_to_jianpu(41, 0).map(|n| (n.number, n.octave)),
            Ok((1, 0))
        );
        assert_eq!(
            midi_to_jianpu(53, 0).map(|n| (n.number, n.octave)),
            Ok((1, 1))
        );
    }

    #[test]
    fn octaves_outside_the_notation_range_are_rejected() {
        // 记号只到 ±2 个八度（`,` `,,` `·` `··`）；再往外写不出、也播不了
        assert_eq!(midi_to_jianpu(16, 0), Err(Reject::OutOfOctaves));
        assert_eq!(midi_to_jianpu(77, 0), Err(Reject::OutOfOctaves));
        // 边界之内仍然可用：最低 `1,,` = 17（F1），最高 `7··` = 76（E4）
        assert_eq!(
            midi_to_jianpu(17, 0).map(|n| (n.number, n.octave)),
            Ok((1, -2))
        );
        assert_eq!(
            midi_to_jianpu(76, 0).map(|n| (n.number, n.octave)),
            Ok((7, 2))
        );
    }

    #[test]
    fn agreement_with_the_display_path_inside_its_window() {
        // `pitch::frequency_to_jianpu` 是界面上查音位用的那条路径（独立实现）。
        // 在它 ±2 八度的窗口内，两条路径必须给出同一个唱名——否则
        // 「MusicXML 说这是 3，琴面查询说这是 2」。
        for midi in 17..=77 {
            let Ok(note) = midi_to_jianpu(midi, 0) else {
                continue;
            };
            if !(-2..=2).contains(&note.octave) {
                continue;
            }
            let freq = crate::playback::midi_to_frequency(f64::from(midi), 440.0);
            let shown =
                crate::pitch::frequency_to_jianpu(freq, 440.0).expect("窗口内的音都该有唱名");
            assert_eq!(shown.number, note.number, "midi = {midi}");
            assert_eq!(shown.octave, octave_label(note.octave), "midi = {midi}");
        }
    }

    #[test]
    fn octave_placement_changes_nothing_unless_it_has_to() {
        // 全空：没有音要安置，就不移
        assert_eq!(choose_octave_offset(&[], 0), 0);
        // 一个落在窗外的高音：能被拉回来就拉回来
        assert_eq!(choose_octave_offset(&[96], 0), -24);
        // 已经在窗内：不动
        assert_eq!(choose_octave_offset(&[60], 0), 0);
    }

    #[test]
    fn octave_placement_maximises_notes_inside_the_window() {
        // 一个大跨度旋律：挑窗内音最多的那个位移，而不是只盯第一个音
        let melody = [45, 48, 50, 53, 55, 57, 60];
        let shift = choose_octave_offset(&melody, 0);
        let inside = melody
            .iter()
            .filter(|&&m| {
                let p = m + shift;
                p >= PLACEMENT_WINDOW.0 && p <= PLACEMENT_WINDOW.1
            })
            .count();
        assert_eq!(inside, melody.len(), "整条旋律都该落在窗内");
    }

    #[test]
    fn place_keeps_input_length_and_indexes_issues() {
        // 一个半音夹在中间：不能被压缩掉，否则后面所有音错位一格
        let pitches = [60, 61, 62];
        let placed = place(&pitches, 0);
        assert_eq!(placed.notes.len(), 3);
        assert!(placed.notes[0].is_some());
        assert!(placed.notes[1].is_none(), "C♯ 表示不了");
        assert!(placed.notes[2].is_some());
        assert_eq!(placed.issues.len(), 1);
        assert_eq!(placed.issues[0].index, 1);
        // 报给用户的是**他谱子上的那个音**，不是移调后的
        assert_eq!(placed.issues[0].midi, 61);
        assert_eq!(placed.issues[0].reason, Reject::Chromatic);
        assert!(!placed.is_complete());
    }

    #[test]
    fn place_reports_the_transposition_it_used() {
        // 移调量必须是**实际用上的那个**，不是重算一遍给用户看
        let placed = place(&[60, 62, 64], 0);
        assert_eq!(placed.key_offset, 5);
        assert_eq!(placed.offset, placed.key_offset + placed.octave_offset);
        assert!(placed.is_complete());
        // C 大调三音 C D E 移高四度 → F G A = 1 2 3
        let degrees: Vec<u8> = placed.notes.iter().flatten().map(|n| n.number).collect();
        assert_eq!(degrees, vec![1, 2, 3]);
    }

    #[test]
    fn empty_input_is_complete_and_does_not_move() {
        let placed = place(&[], -1);
        assert!(placed.is_complete());
        assert_eq!(placed.offset, 0);
        assert!(placed.notes.is_empty());
    }

    #[test]
    fn json_bridge_round_trips() {
        fn value(s: &str) -> serde_json::Value {
            serde_json::from_str(s).unwrap()
        }
        let out = value(&place_json(r#"{"pitches":[60,61],"fifths":0}"#).unwrap());
        assert_eq!(out["keyOffset"], 5);
        assert_eq!(out["octaveOffset"], 0);
        assert_eq!(out["offset"], 5);
        assert_eq!(out["notes"][0]["number"], 1);
        assert_eq!(out["notes"][1], serde_json::Value::Null);
        assert_eq!(out["issues"][0]["index"], 1);
        assert_eq!(out["issues"][0]["reason"], "chromatic");
    }

    #[test]
    fn json_bridge_defaults_when_fields_are_missing() {
        // 空载荷不该崩：没有音、调号缺省为 0（C）
        let out = serde_json::from_str::<serde_json::Value>(&place_json("{}").unwrap()).unwrap();
        assert_eq!(out["keyOffset"], 5);
        assert_eq!(out["notes"], serde_json::json!([]));
    }
}
