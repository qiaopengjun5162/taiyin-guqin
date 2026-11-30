//! 旋律播放的时间轴与音高 —— 音符序列 → 调度表。
//!
//! # 为什么在核心里（2026-11-30 从 `apps/web/src/lib/player.ts` 迁入）
//!
//! 这一块有两条**会让谱与声对不上**的规则，原来都写在前端：
//!
//! 1. **减字优先、简谱兜底**。以前只按简谱发声，减字只是个画在旁边的字：
//!    「散挑三」弹出来是 C4，而琴上三弦明明是 F2——差一个四度加两个八度。
//!    跟着谱练的人永远对不上；纯减字谱（没填简谱）更是整首无声。
//!
//! 2. **1=F 记谱**。`PITCH_BASE_MIDI = 41` 这个数原来在 Rust `jianpu.rs`
//!    和 TS `player.ts` 各有一份，注释互相指着说「与对面一致」。
//!    两份漂开后，查音位（Rust）给的音与播放（TS）的音差一个八度，
//!    而两边测试都会绿——各自测各自。
//!
//! 现在 `jianpu_to_midi` 与候选引擎的 `midi_note` 共用同一个 `PITCH_BASE_MIDI`。
//!
//! # 这里不管 Web Audio
//!
//! 本模块只产出「什么时候、响多久、什么频率」的**描述**。
//! `AudioContext` / `setTimeout` / 振荡器接线全部留在前端——
//! 那些是浏览器设施，不是领域知识。

use serde::{Deserialize, Serialize};

use crate::pitch::{
    CONCERT_PITCH_DEFAULT, PitchContext, PitchQuery, PitchTuning, ToneType, frequency_of,
};

/// 级数 1、八度 0 的绝对 MIDI 号。
///
/// **与 `jianpu::PITCH_BASE_MIDI` 必须相同**（都是 41 = F2 = 正调三弦）。
/// `pitch_base_matches_candidate_engine` 这条测试守着两边一致——
/// 迁移前这个数在 Rust `jianpu.rs` 与 TS `player.ts` 各有一份，
/// 靠注释互相指着说「与对面一致」，而没有任何机制保证。
///
/// 这里直接引用 `jianpu::PITCH_BASE_MIDI`，**不再抄一份数**。
pub const PITCH_BASE_MIDI: i32 = crate::jianpu::PITCH_BASE_MIDI;

/// 简谱数字 → 相对宫音（1=F）的半音数。
///
/// 直接引用 `jianpu::DEGREE_SEMITONES`，**不再抄第二份数**：
/// 减字反推音高与简谱播放必须落在同一张表上，抄一份就会各自漂
/// （漂了不报错，只表现为「谱面看着对、听着差半音」）。
const SEMITONES: [i32; 7] = crate::jianpu::DEGREE_SEMITONES;

/// 八度记号 → 半音偏移（`·` +1 八度，`,` -1 八度，最多两重）。
pub fn octave_to_semitones(octave: &str) -> i32 {
    match octave {
        "·" => 12,
        "··" => 24,
        "," => -12,
        ",," => -24,
        _ => 0,
    }
}

/// 简谱数字 + 八度偏移 → MIDI 音高号（1=F，未标记八度的「1」= F2 = MIDI 41）。
///
/// 不可播放（休止 / 未知数字）返回 `None`。
///
/// **与调式无关**：三种调式共用这套记谱，调式只决定每根空弦落在第几级，
/// 不改变简谱数字本身的音级。
pub fn jianpu_to_midi(number: Option<&str>, octave: &str) -> Option<i32> {
    let n = number?;
    if n == "0" || n.is_empty() {
        return None;
    }
    let degree: i32 = n.parse().ok()?;
    if !(1..=7).contains(&degree) {
        return None;
    }
    Some(PITCH_BASE_MIDI + SEMITONES[(degree - 1) as usize] + octave_to_semitones(octave))
}

/// MIDI → 频率（十二平均律，A4 = `concert_pitch`）。
pub fn midi_to_frequency(midi: f64, concert_pitch: f64) -> f64 {
    concert_pitch * 2f64.powf((midi - 69.0) / 12.0)
}

/// 频率 → MIDI（含小数）。
pub fn frequency_to_midi(freq: f64, concert_pitch: f64) -> f64 {
    69.0 + 12.0 * (freq / concert_pitch).log2()
}

/// 简谱数字 + 八度偏移 → 播放频率（Hz）。
pub fn jianpu_to_frequency(number: Option<&str>, octave: &str, concert_pitch: f64) -> Option<f64> {
    jianpu_to_midi(number, octave).map(|m| midi_to_frequency(f64::from(m), concert_pitch))
}

/// 一个音符的输入（播放排程需要的字段）。
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct PlayableNote {
    #[serde(rename = "jianpuNumber", default)]
    pub jianpu_number: Option<String>,
    #[serde(rename = "jianpuOctave", default)]
    pub jianpu_octave: String,
    /// 时值（四分/八分/…）。
    pub duration: String,
    /// 附点。
    #[serde(rename = "jianpuDot", default)]
    pub jianpu_dot: bool,
    /// 减字（可能缺字段：旧存档、只录了一半）。
    #[serde(default)]
    pub jianzi: JianziStateWire,
    /// 连美（同声/带合）。只有 `kind == "同声"` 且 `head_id != id` 才并轨。
    #[serde(default)]
    pub lianmei: Option<LianmeiMark>,
    /// 本音 id（用于判断是否是同声的「成员」）。
    #[serde(default)]
    pub id: Option<String>,
    /// 歌词字（可选，按字对齐到音符下方；器乐段留空）。
    ///
    /// 播放排程不用它，MIDI 导出用它写 lyric 文本事件。放在这里而不是另建
    /// 一个「导出用的音符」结构：那会变成第二份 NoteColumn，字段一多就漂。
    #[serde(default)]
    pub lyric: Option<String>,
}

/// 减字的 wire 形态 —— **已解析的数值**，不是中文。
///
/// 中文 → 数值（「三」→ 3、「九徽六分」→ 9 + 0.6）由前端 `toWireQuery`
/// 用 `chineseNumToHui` / `fenToFraction` 做，理由与 `jianzi_pitch` 相同：
/// 那套转换前端已经有一份，核心再抄一份只会多一处会漂的地方。
///
/// `slide` 仍是中文（绰 / 注 / 急），因为它不是数值，就是记号本身。
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
pub struct JianziStateWire {
    #[serde(rename = "toneType", default)]
    pub tone_type: Option<String>,
    /// 弦序 1..=7；0 或缺失表示没填。
    #[serde(rename = "stringNumber", default)]
    pub string_number: Option<u8>,
    /// 徽位 1..=13；散音可缺。
    #[serde(default)]
    pub hui: Option<u8>,
    /// 分位比例（三分 = 0.3）。
    #[serde(rename = "fenFraction", default)]
    pub fen_fraction: Option<f64>,
    #[serde(default)]
    pub slide: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct LianmeiMark {
    pub kind: String,
    #[serde(rename = "headId", default)]
    pub head_id: Option<String>,
}

/// 调度表里的一项。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ScheduledNote {
    /// 相对播放起点的时间（秒）。
    pub start: f64,
    /// 时值（秒）。
    pub duration: f64,
    /// 频率；`null` 表示静默（休止 / 无简谱）。
    pub freq: Option<f64>,
    /// 音技法（散 / 泛 / 按）；`null` 表示未指定，播放时退回默认按音音色。
    #[serde(rename = "toneType")]
    pub tone_type: Option<String>,
    /// 会滑音高的记号（绰 / 注）。「急」不在此列——急弹不改音高。
    pub slide: Option<String>,
}

/// 谱字 → 频率。散音只需弦序，按/泛音还要徽位。
///
/// 谱字没填全时返回 `None`，交给简谱兜底。
fn jianzi_frequency(j: &JianziStateWire, ctx: PitchContext) -> Option<f64> {
    let tone = ToneType::parse(j.tone_type.as_deref()?)?;
    let string_number = j.string_number.filter(|n| (1..=7).contains(n))?;
    let query = PitchQuery {
        string_number,
        tone_type: tone,
        hui: j.hui,
        fen_fraction: j.fen_fraction,
    };
    frequency_of(&query, ctx)
}

/// 一个音符列真正的发音频率：**减字优先，简谱兜底**。
pub fn column_frequency(
    note: &PlayableNote,
    concert_pitch: f64,
    tuning: PitchTuning,
) -> Option<f64> {
    let ctx = PitchContext {
        tuning,
        concert_pitch,
    };
    if let Some(f) = jianzi_frequency(&note.jianzi, ctx) {
        return Some(f);
    }
    jianpu_to_frequency(
        note.jianpu_number.as_deref(),
        &note.jianpu_octave,
        concert_pitch,
    )
}

/// 一个音符列的 MIDI 号（等分律取整，恒按 A4=440）。
///
/// MIDI 文件里存的是绝对音高号，本机基准音（415Hz 之类）不该改它，
/// 所以这里固定用 440 算频率再转 MIDI。
pub fn column_midi(note: &PlayableNote, tuning: PitchTuning) -> Option<i32> {
    let freq = column_frequency(note, 440.0, tuning)?;
    let midi = frequency_to_midi(freq, 440.0).round();
    Some((midi as i32).clamp(0, 127))
}

/// 走手音筛选：只有绰 / 注会改音高，「急」按直音弹。
fn playable_slide(slide: Option<&str>) -> Option<String> {
    match slide {
        Some("绰") => Some("绰".to_string()),
        Some("注") => Some("注".to_string()),
        _ => None,
    }
}

/// 将乐谱流排为调度表。`beat_ms` 为一拍（四分音符）的毫秒数。
///
/// **同声（带合）两声是同时响的**：成员音不能把时间轴往后推，
/// 否则听感变成「弹一下、再弹一下」，而实际指法是带起与空弦同时发声。
pub fn build_schedule(
    notes: &[PlayableNote],
    beat_ms: f64,
    concert_pitch: f64,
    tuning: PitchTuning,
) -> Vec<ScheduledNote> {
    let mut out = Vec::with_capacity(notes.len());
    let mut cursor = 0.0f64;
    let mut prev_start = 0.0f64;
    let mut prev_duration = 0.0f64;

    for note in notes {
        let beats = crate::jianzi_text::duration_to_beats(&note.duration, note.jianpu_dot);
        let own_duration = (beats * beat_ms) / 1000.0;

        let simultaneous = note
            .lianmei
            .as_ref()
            .is_some_and(|l| l.kind == "同声" && l.head_id.as_deref() != note.id.as_deref());

        let start = if simultaneous { prev_start } else { cursor };
        let duration = if simultaneous {
            prev_duration
        } else {
            own_duration
        };

        out.push(ScheduledNote {
            start,
            duration,
            freq: column_frequency(note, concert_pitch, tuning),
            tone_type: note.jianzi.tone_type.clone(),
            slide: playable_slide(note.jianzi.slide.as_deref()),
        });

        if !simultaneous {
            prev_start = start;
            prev_duration = duration;
            cursor += duration;
        }
    }
    out
}

// ──────────────────────────────────────────────
// JSON 桥接
// ──────────────────────────────────────────────

/// 输入 `{"notes":[...],"beatMs":600,"concertPitch":440,"tuning":"zhengdiao"}`
/// 输出 `{"schedule":[{"start":0,"duration":0.6,"freq":130.8,...}]}`
pub fn build_schedule_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Request {
        notes: Vec<PlayableNote>,
        #[serde(rename = "beatMs")]
        beat_ms: f64,
        #[serde(rename = "concertPitch", default)]
        concert_pitch: Option<f64>,
        #[serde(default)]
        tuning: Option<String>,
    }
    let req: Request =
        serde_json::from_str(input_json).map_err(|e| format!("请求体解析失败：{e}"))?;
    let tuning = match req.tuning.as_deref() {
        Some(s) => crate::pitch::parse_tuning(s).ok_or_else(|| format!("未知定弦：{s}"))?,
        None => PitchTuning::ZhengDiao,
    };
    let schedule = build_schedule(
        &req.notes,
        req.beat_ms,
        req.concert_pitch.unwrap_or(CONCERT_PITCH_DEFAULT),
        tuning,
    );
    Ok(serde_json::json!({ "schedule": schedule }).to_string())
}

/// 输入 `{"number":"5","octave":""}` → 输出 `{"midi":46}`
pub fn jianpu_to_midi_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Request {
        #[serde(default)]
        number: Option<String>,
        #[serde(default)]
        octave: String,
    }
    let req: Request =
        serde_json::from_str(input_json).map_err(|e| format!("请求体解析失败：{e}"))?;
    Ok(
        serde_json::json!({ "midi": jianpu_to_midi(req.number.as_deref(), &req.octave) })
            .to_string(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(number: &str, octave: &str) -> PlayableNote {
        PlayableNote {
            jianpu_number: Some(number.to_string()),
            jianpu_octave: octave.to_string(),
            duration: "四分".to_string(),
            jianpu_dot: false,
            jianzi: JianziStateWire::default(),
            lianmei: None,
            id: None,
            lyric: None,
        }
    }

    #[test]
    fn pitch_base_matches_candidate_engine() {
        // 迁移前这个数在 Rust、TS 各一份，靠注释互指。
        // 现在两边同源，这条测试是「不许再分家」的闸门。
        assert_eq!(
            PITCH_BASE_MIDI,
            crate::jianpu::PITCH_BASE_MIDI_FOR_TEST,
            "播放侧与候选引擎的 1=F 基准必须相同"
        );
    }

    #[test]
    fn jianpu_uses_1_equals_f() {
        // 1=F，八度 0 的「1」= F2 = MIDI 41（正调三弦）
        assert_eq!(jianpu_to_midi(Some("1"), ""), Some(41));
        // 5（C）比 1（F）高五度 → 41 + 7 = 48
        assert_eq!(jianpu_to_midi(Some("5"), ""), Some(48));
        assert_eq!(jianpu_to_midi(Some("3"), ""), Some(45));
    }

    #[test]
    fn octave_marks_shift_by_twelve() {
        assert_eq!(jianpu_to_midi(Some("1"), "·"), Some(53));
        assert_eq!(jianpu_to_midi(Some("1"), "··"), Some(65));
        assert_eq!(jianpu_to_midi(Some("1"), ","), Some(29));
        assert_eq!(jianpu_to_midi(Some("1"), ",,"), Some(17));
        // 未知记号不偏移
        assert_eq!(jianpu_to_midi(Some("1"), "?"), Some(41));
    }

    #[test]
    fn rest_and_unknown_give_none() {
        assert_eq!(jianpu_to_midi(Some("0"), ""), None);
        assert_eq!(jianpu_to_midi(None, ""), None);
        assert_eq!(jianpu_to_midi(Some("8"), ""), None);
        assert_eq!(jianpu_to_midi(Some(""), ""), None);
        assert_eq!(jianpu_to_midi(Some("x"), ""), None);
    }

    #[test]
    fn frequency_follows_concert_pitch() {
        let a440 = jianpu_to_frequency(Some("1"), "", 440.0).unwrap();
        let a415 = jianpu_to_frequency(Some("1"), "", 415.0).unwrap();
        // 整床平移，相对音程不变
        assert!((a440 / a415 - 440.0 / 415.0).abs() < 1e-9);
        // MIDI 41 = F2 ≈ 87.31Hz
        assert!((a440 - 87.307).abs() < 0.01, "F2 应约 87.31Hz，实际 {a440}");
    }

    #[test]
    fn schedule_advances_by_duration() {
        // 三个四分音符，一拍 600ms
        let notes = vec![note("1", ""), note("2", ""), note("3", "")];
        let s = build_schedule(&notes, 600.0, 440.0, PitchTuning::ZhengDiao);
        assert_eq!(s.len(), 3);
        assert!((s[0].start - 0.0).abs() < 1e-9);
        assert!((s[1].start - 0.6).abs() < 1e-9);
        assert!((s[2].start - 1.2).abs() < 1e-9);
        assert!((s[0].duration - 0.6).abs() < 1e-9);
    }

    #[test]
    fn dotted_note_lasts_longer() {
        let mut dotted = note("1", "");
        dotted.jianpu_dot = true;
        let s = build_schedule(
            &[note("1", ""), dotted],
            600.0,
            440.0,
            PitchTuning::ZhengDiao,
        );
        // 四分 = 1 拍，附点 = 1.5 拍
        assert!((s[0].duration - 0.6).abs() < 1e-9);
        assert!((s[1].duration - 0.9).abs() < 1e-9);
        assert!((s[1].start - 0.6).abs() < 1e-9);
    }

    #[test]
    fn simultaneous_notes_share_the_same_start() {
        // 同声（带合）：第二个音与第一个同时响，不推进时间轴
        let first = note("1", "");
        let first_id = "a".to_string();
        let mut first = first;
        first.id = Some(first_id.clone());

        let mut second = note("5", "");
        second.id = Some("b".to_string());
        second.lianmei = Some(LianmeiMark {
            kind: "同声".to_string(),
            head_id: Some(first_id),
        });

        // ⚠️ 成员音用**不同时值**（八分），否则「沿用首音时值」与
        // 「用自己的时值」在四分音符的例子里数值相同，变异测试抓不到。
        // 2026-11-30 实测：用等时值写这个用例，把 `simultaneous` 整个删掉，
        // 16 条测试全绿——两个错互相抵消。
        second.duration = "八分".to_string();

        let third = note("3", "");
        let s = build_schedule(
            &[first, second, third],
            600.0,
            440.0,
            PitchTuning::ZhengDiao,
        );
        assert_eq!(s.len(), 3);
        assert!((s[1].start - s[0].start).abs() < 1e-9, "同声应与首音同时");
        assert!(
            (s[1].duration - 0.6).abs() < 1e-9,
            "同声成员应沿用首音时值 0.6s，实际 {}",
            s[1].duration
        );
        assert!(
            (s[1].duration - s[0].duration).abs() < 1e-9,
            "同声时值应跟首音"
        );
        // 第三个音从「首音」之后开始，不是从同声成员之后
        assert!((s[2].start - 0.6).abs() < 1e-9);
    }

    #[test]
    fn rest_is_silent_but_takes_time() {
        let notes = vec![note("0", ""), note("1", "")];
        let s = build_schedule(&notes, 600.0, 440.0, PitchTuning::ZhengDiao);
        assert!(s[0].freq.is_none(), "休止应无频率");
        assert!((s[0].duration - 0.6).abs() < 1e-9, "休止仍占时值");
        assert!((s[1].start - 0.6).abs() < 1e-9, "下一音应从休止之后开始");
    }

    #[test]
    fn jianzi_takes_priority_over_jianpu() {
        // 散音三弦（F2 = 87.31Hz）；简谱写 1（也是 F2）但高八度 ·
        // 若减字优先，应听到 87.31 而不是 174.6
        let mut n = note("1", "·");
        n.jianzi = JianziStateWire {
            tone_type: Some("散".to_string()),
            string_number: Some(3),
            ..Default::default()
        };
        let f = column_frequency(&n, 440.0, PitchTuning::ZhengDiao).unwrap();
        assert!((f - 87.307).abs() < 0.02, "减字优先应给 F2，实际 {f}");
    }

    #[test]
    fn falls_back_to_jianpu_without_jianzi() {
        // 没有减字 → 用简谱：1 的八度 0 = MIDI 41 = F2
        let n = note("1", "");
        let f = column_frequency(&n, 440.0, PitchTuning::ZhengDiao).unwrap();
        assert!((f - 87.307).abs() < 0.02);
    }

    #[test]
    fn slide_keeps_only_chuo_and_zhu() {
        let mut n = note("1", "");
        n.jianzi.slide = Some("绰".to_string());
        let s = build_schedule(&[n], 600.0, 440.0, PitchTuning::ZhengDiao);
        assert_eq!(s[0].slide.as_deref(), Some("绰"));

        let mut n = note("1", "");
        n.jianzi.slide = Some("急".to_string());
        let s = build_schedule(&[n], 600.0, 440.0, PitchTuning::ZhengDiao);
        assert_eq!(s[0].slide, None, "急不改变音高，应被筛掉");
    }

    #[test]
    fn column_midi_clamps_to_valid_range() {
        let n = note("1", "");
        let midi = column_midi(&n, PitchTuning::ZhengDiao).unwrap();
        assert_eq!(midi, 41);
        assert!((0..=127).contains(&midi));
    }

    #[test]
    fn json_bridge_roundtrip() {
        let out = build_schedule_json(
            r#"{"notes":[{"jianpuNumber":"1","jianpuOctave":"","duration":"四分"}],"beatMs":600}"#,
        )
        .expect("应可排程");
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["schedule"].as_array().unwrap().len(), 1);
        assert!((v["schedule"][0]["duration"].as_f64().unwrap() - 0.6).abs() < 1e-9);
    }

    #[test]
    fn json_bridge_rejects_bad_tuning() {
        assert!(build_schedule_json(r#"{"notes":[],"beatMs":600,"tuning":"不存在的调"}"#).is_err());
        assert!(build_schedule_json("nope").is_err());
    }

    #[test]
    fn midi_json_bridge() {
        let out = jianpu_to_midi_json(r#"{"number":"5","octave":""}"#).expect("应可转换");
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["midi"], 48);

        let out = jianpu_to_midi_json(r#"{"number":"0"}"#).expect("休止应可处理");
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert!(v["midi"].is_null());
    }
}
