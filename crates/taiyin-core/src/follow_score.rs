//! 跟弹动态谱 —— 播放时「现在弹哪根弦、哪个徽、什么指法」的同步提示表。
//!
//! # 与既有两块的分工（台账核查，2026-12-28）
//!
//! - `play_along.rs` 是跟弹**判定**：听用户弹得准不准（麦克风评分）。
//! - `playback.rs` 是发声排程：什么时候响、什么频率。
//! - 本模块是跟弹**动态谱**：竞品卖 ¥899 的那张「琴面上方显示当前
//!   弦/徽位/指法，下方简谱与减字谱高亮跟节拍」，太音免费做。
//!   此前播放高亮只到谱面列（`playingIndex`），琴面只跟选中谱字、
//!   四行对齐无高亮、没有「当前弦/徽/指法」的一行提示——缺口在这里补。
//!
//! # 为什么派生在核心
//!
//! 「第几小节第几拍、当前提示写什么、休止/同声/缺部件时怎么说」都是
//! 领域判断：同声成员与首音同时亮、休止不许拿旧弦徽糊弄、缺弦序就
//! 明说缺而不猜——这些规则前端抄一份就会和播放排程漂开（声到一处、
//! 高亮到另一处）。前端只渲染本模块给的 cue 表与当前下标。
//!
//! 速度：`bpm × speed`（倍率 0.25–2.0）在这里校验并算出每 cue 的
//! 秒数；越界指名报错，不静默钳制——用户拖到 3 倍速以为在跟，实际
//! 被钳到 2 倍，节拍对不上还找不到原因。

use serde::{Deserialize, Serialize};

use crate::aligned_rows::{cn_num, fen_fraction};
use crate::jianzi_text::{JianziState, duration_to_beats, jianzi_to_text, right_action_name};

/// 速度倍率下限：再慢就不是跟弹，是逐音找位置（那是选中高亮的活）。
pub const SPEED_MIN: f64 = 0.25;
/// 速度倍率上限。
pub const SPEED_MAX: f64 = 2.0;
/// BPM 合法区间（与前端滑杆 40–200 同宽，核心留一点余量给导入谱）。
pub const BPM_MIN: f64 = 20.0;
pub const BPM_MAX: f64 = 240.0;

const CN_DIGITS: [&str; 13] = [
    "一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二", "十三",
];

fn cn_label(n: u8) -> Option<&'static str> {
    CN_DIGITS.get(usize::from(n.checked_sub(1)?)).copied()
}

/// 左手指法读法：键盘偏旁（夕/亻）与全字都认，输出人话。
fn left_finger_label(finger: &str) -> Option<String> {
    let name = match finger.trim() {
        "大" => "大指",
        "夕" | "名" => "名指",
        "中" => "中指",
        "亻" | "食" => "食指",
        "跪" => "跪指",
        _ => return None,
    };
    Some(name.to_string())
}

fn nonempty(v: &Option<String>) -> Option<&str> {
    v.as_deref().map(str::trim).filter(|s| !s.is_empty())
}

/// 输入里的一个音（与文本导出同形，外加同声归组用的 id/lianmei）。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FollowNote {
    pub id: Option<String>,
    pub jianpu_number: Option<String>,
    pub jianpu_octave: String,
    pub duration: String,
    pub jianpu_dot: bool,
    pub jianzi: JianziState,
    pub lianmei: Option<FollowLianmei>,
}

impl Default for FollowNote {
    fn default() -> Self {
        Self {
            id: None,
            jianpu_number: None,
            jianpu_octave: String::new(),
            duration: "四分".to_string(),
            jianpu_dot: false,
            jianzi: JianziState::default(),
            lianmei: None,
        }
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FollowLianmei {
    pub kind: String,
    pub head_id: Option<String>,
}

/// 跟弹提示表里的一项：一个音在动态谱上要亮什么、写什么。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FollowCue {
    pub index: usize,
    /// 相对播放起点的秒数（已含速度倍率）。
    pub start_sec: f64,
    pub duration_sec: f64,
    pub start_beat: f64,
    pub duration_beats: f64,
    /// 小节号（1 起）与小节内拍位（0 起，含小数）。
    pub bar: usize,
    pub beat_in_bar: f64,
    pub is_downbeat: bool,
    pub is_rest: bool,
    /// 同声成员：与首音同时响、同时亮，不推进时间轴。
    pub simultaneous: bool,
    /// 散/泛/按；休止或未填为 `None`。
    pub tone_type: Option<String>,
    pub string_number: Option<u8>,
    /// 「三弦」；缺/越界为 `None`（不猜）。
    pub string_label: Option<String>,
    pub hui: Option<u8>,
    /// 分位比例（六分 = 0.6，半 = 0.5）。
    pub fen_fraction: Option<f64>,
    /// 「九徽六分」/「散音」/「泛音七徽」；推不出为 `None`。
    pub hui_label: Option<String>,
    /// 「大指」；散音/休止为 `None`。
    pub left_finger_label: Option<String>,
    /// 「勾」（偏旁已换人话）。
    pub right_action_label: Option<String>,
    /// 「大指按 · 右手勾」一类指法行；部件不全时只写已知的。
    pub fingering_label: Option<String>,
    /// 减字文本（字体可渲染）；休止为 `None`。
    pub jianzi_text: Option<String>,
    /// 简谱格子，如 `5`、`6·`、`0`（休止）；没标为 `None`。
    pub jianpu_label: Option<String>,
    /// 琴面上方那一行：「三弦 · 九徽六分 · 大指按 · 右手勾 · 简谱 5」。
    /// 缺部件时明说缺什么（如「缺弦序」），不拿上一音的位置糊弄。
    pub cue_label: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FollowScore {
    pub cues: Vec<FollowCue>,
    pub note_count: usize,
    pub bpm: f64,
    pub speed: f64,
    pub effective_bpm: f64,
    pub beats_per_bar: f64,
    pub total_beats: f64,
    pub total_sec: f64,
}

fn validate(bpm: f64, speed: f64, beats_per_bar: f64) -> Result<(), String> {
    if !bpm.is_finite() || !(BPM_MIN..=BPM_MAX).contains(&bpm) {
        return Err(format!(
            "速度 BPM {bpm} 不在 {BPM_MIN}–{BPM_MAX} 之间，跟弹提示表算不了"
        ));
    }
    if !speed.is_finite() || !(SPEED_MIN..=SPEED_MAX).contains(&speed) {
        return Err(format!(
            "速度倍率 {speed} 不在 {SPEED_MIN}–{SPEED_MAX} 之间（0.5 = 半速跟弹）"
        ));
    }
    if !beats_per_bar.is_finite() || !(1.0..=12.0).contains(&beats_per_bar) {
        return Err(format!("每小节拍数 {beats_per_bar} 不在 1–12 之间"));
    }
    Ok(())
}

/// 乐谱流 → 跟弹提示表。时间轴与 `playback::build_schedule` 同口径：
/// 同声成员不推进游标、与首音同起同时长；休止占位不发声但照样亮。
pub fn build_follow_score(
    notes: &[FollowNote],
    bpm: f64,
    speed: f64,
    beats_per_bar: f64,
) -> Result<FollowScore, String> {
    validate(bpm, speed, beats_per_bar)?;
    let effective_bpm = bpm * speed;
    let sec_per_beat = 60.0 / effective_bpm;

    let mut cues = Vec::with_capacity(notes.len());
    let mut cursor_beats = 0.0f64;
    let mut prev_start_beats = 0.0f64;
    let mut prev_duration_beats = 0.0f64;

    for (index, note) in notes.iter().enumerate() {
        let own_beats = duration_to_beats(&note.duration, note.jianpu_dot);
        let simultaneous = note
            .lianmei
            .as_ref()
            .is_some_and(|l| l.kind == "同声" && l.head_id.as_deref() != note.id.as_deref());
        let (start_beat, duration_beats) = if simultaneous {
            (prev_start_beats, prev_duration_beats)
        } else {
            (cursor_beats, own_beats)
        };

        cues.push(derive_cue(
            index,
            note,
            start_beat,
            duration_beats,
            sec_per_beat,
            beats_per_bar,
            simultaneous,
        ));

        if !simultaneous {
            prev_start_beats = start_beat;
            prev_duration_beats = duration_beats;
            cursor_beats += duration_beats;
        }
    }

    Ok(FollowScore {
        note_count: notes.len(),
        cues,
        bpm,
        speed,
        effective_bpm,
        beats_per_bar,
        total_beats: cursor_beats,
        total_sec: cursor_beats * sec_per_beat,
    })
}

#[allow(clippy::too_many_arguments)]
fn derive_cue(
    index: usize,
    note: &FollowNote,
    start_beat: f64,
    duration_beats: f64,
    sec_per_beat: f64,
    beats_per_bar: f64,
    simultaneous: bool,
) -> FollowCue {
    let state = &note.jianzi;
    let is_rest = note.jianpu_number.as_deref() == Some("0");
    let tone_type = if is_rest {
        None
    } else {
        nonempty(&state.tone_type).map(str::to_string)
    };
    let open = tone_type.as_deref() == Some("散");

    let string_number = if is_rest {
        None
    } else {
        nonempty(&state.string_number)
            .and_then(cn_num)
            .filter(|n| (1..=7).contains(n))
    };
    let string_label = string_number.and_then(|n| cn_label(n).map(|c| format!("{c}弦")));

    let hui = if is_rest || open {
        None
    } else {
        nonempty(&state.hui)
            .and_then(cn_num)
            .filter(|n| (1..=13).contains(n))
    };
    let fen = if is_rest || open {
        None
    } else {
        nonempty(&state.fen).and_then(fen_fraction)
    };
    let hui_label = if is_rest {
        None
    } else if open {
        Some("散音".to_string())
    } else {
        hui.and_then(|h| {
            let base = format!("{}徽", cn_label(h)?);
            let with_fen = match nonempty(&state.fen) {
                Some(f) if f == "半" || f.ends_with('分') => format!("{base}{f}"),
                Some(f) => format!("{base}{f}分"),
                None => base,
            };
            Some(if tone_type.as_deref() == Some("泛") {
                format!("泛音{with_fen}")
            } else {
                with_fen
            })
        })
    };

    let left_finger_label = if is_rest || open {
        None
    } else {
        nonempty(&state.left_finger).and_then(left_finger_label)
    };
    let right_action_label = if is_rest {
        None
    } else {
        nonempty(&state.right_action).map(right_action_name)
    };
    let fingering_label = if is_rest {
        None
    } else {
        let mut parts: Vec<String> = Vec::new();
        if let Some(left) = &left_finger_label {
            let verb = match tone_type.as_deref() {
                Some("泛") => "轻触",
                _ => "按",
            };
            parts.push(format!("{left}{verb}"));
        }
        if let Some(right) = &right_action_label {
            parts.push(format!("右手{right}"));
        }
        if let Some(slide) = nonempty(&state.slide) {
            parts.push(slide.to_string());
        }
        (!parts.is_empty()).then(|| parts.join(" · "))
    };

    let jianzi_text = if is_rest {
        None
    } else {
        let text = jianzi_to_text(state);
        (!text.trim().is_empty()).then_some(text)
    };
    let jianpu_label = nonempty(&note.jianpu_number).map(|n| format!("{n}{}", note.jianpu_octave));

    let cue_label = if is_rest {
        "休止 · 空一拍再进".to_string()
    } else {
        let mut parts: Vec<String> = Vec::new();
        match &string_label {
            Some(s) => parts.push(s.clone()),
            None => parts.push("缺弦序".to_string()),
        }
        match &hui_label {
            Some(h) => parts.push(h.clone()),
            None => parts.push("缺徽位".to_string()),
        }
        if let Some(f) = &fingering_label {
            parts.push(f.clone());
        }
        if let Some(j) = &jianpu_label {
            parts.push(format!("简谱 {j}"));
        }
        if simultaneous {
            parts.push("同声".to_string());
        }
        parts.join(" · ")
    };

    let bar = (start_beat / beats_per_bar).floor() as usize + 1;
    let beat_in_bar = start_beat - (bar - 1) as f64 * beats_per_bar;

    FollowCue {
        index,
        start_sec: start_beat * sec_per_beat,
        duration_sec: duration_beats * sec_per_beat,
        start_beat,
        duration_beats,
        bar,
        beat_in_bar,
        is_downbeat: beat_in_bar.abs() < 1e-9,
        is_rest,
        simultaneous,
        tone_type,
        string_number,
        string_label,
        hui,
        fen_fraction: fen,
        hui_label,
        left_finger_label,
        right_action_label,
        fingering_label,
        jianzi_text,
        jianpu_label,
        cue_label,
    }
}

/// 播放走到 `elapsed_sec` 时该亮哪几项（同声两项同时亮）。
/// 未开始（<0）或已走完返回空；正好落在起音点上算新音（左闭右开，
/// 与播放排程的起音时刻一致，不会出现两音抢亮）。
pub fn active_cue_indices(score: &FollowScore, elapsed_sec: f64) -> Vec<usize> {
    if !elapsed_sec.is_finite() || elapsed_sec < 0.0 {
        return Vec::new();
    }
    score
        .cues
        .iter()
        .filter(|c| elapsed_sec >= c.start_sec && elapsed_sec < c.start_sec + c.duration_sec)
        .map(|c| c.index)
        .collect()
}

/// JSON 桥：`{"notes":[...],"bpm":120,"speed":0.5,"beatsPerBar":4,"elapsedSec":1.2}`
/// → 提示表 + `activeIndices`（给了 elapsedSec 才算当前亮哪几项）。
pub fn build_follow_score_json(input_json: &str) -> Result<String, String> {
    #[derive(Default, Deserialize)]
    #[serde(rename_all = "camelCase", default)]
    struct Request {
        notes: Vec<FollowNote>,
        bpm: Option<f64>,
        speed: Option<f64>,
        beats_per_bar: Option<f64>,
        elapsed_sec: Option<f64>,
    }
    let req: Request =
        serde_json::from_str(input_json).map_err(|e| format!("跟弹参数解析失败：{e}"))?;
    let score = build_follow_score(
        &req.notes,
        req.bpm.unwrap_or(120.0),
        req.speed.unwrap_or(1.0),
        req.beats_per_bar.unwrap_or(4.0),
    )?;
    let active = req
        .elapsed_sec
        .map(|t| active_cue_indices(&score, t))
        .unwrap_or_default();
    let mut out = serde_json::to_value(&score).map_err(|e| format!("跟弹提示表序列化失败：{e}"))?;
    out["activeIndices"] = serde_json::json!(active);
    Ok(out.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(
        tone: &str,
        left: Option<&str>,
        hui: Option<&str>,
        right: &str,
        string: &str,
        jianpu: Option<&str>,
        duration: &str,
    ) -> FollowNote {
        FollowNote {
            jianpu_number: jianpu.map(str::to_string),
            duration: duration.to_string(),
            jianzi: JianziState {
                tone_type: Some(tone.to_string()),
                left_finger: left.map(str::to_string),
                hui: hui.map(str::to_string),
                right_action: Some(right.to_string()),
                string_number: Some(string.to_string()),
                ..Default::default()
            },
            ..Default::default()
        }
    }

    #[test]
    fn cue_label_names_string_hui_and_fingering() {
        let mut n = note("按", Some("大"), Some("九"), "勹", "四", Some("5"), "四分");
        n.jianzi.fen = Some("六分".to_string());
        let score = build_follow_score(&[n], 120.0, 1.0, 4.0).unwrap();
        let cue = &score.cues[0];
        assert_eq!(cue.string_number, Some(4));
        assert_eq!(cue.string_label.as_deref(), Some("四弦"));
        assert_eq!(cue.hui, Some(9));
        assert_eq!(cue.fen_fraction, Some(0.6));
        assert_eq!(cue.hui_label.as_deref(), Some("九徽六分"));
        assert_eq!(cue.right_action_label.as_deref(), Some("勾"));
        assert_eq!(cue.cue_label, "四弦 · 九徽六分 · 大指按 · 右手勾 · 简谱 5");
        assert!(cue.is_downbeat);
        assert_eq!(cue.bar, 1);
    }

    #[test]
    fn open_string_and_harmonic_labels() {
        let open = note("散", None, None, "乚", "三", Some("1"), "四分");
        let harm = note("泛", Some("夕"), Some("七"), "乚", "五", Some("3"), "四分");
        let score = build_follow_score(&[open, harm], 60.0, 1.0, 4.0).unwrap();
        assert_eq!(score.cues[0].hui_label.as_deref(), Some("散音"));
        assert_eq!(score.cues[0].hui, None);
        assert_eq!(score.cues[0].left_finger_label, None);
        assert_eq!(score.cues[1].hui_label.as_deref(), Some("泛音七徽"));
        assert_eq!(score.cues[1].left_finger_label.as_deref(), Some("名指"));
        assert!(score.cues[1].cue_label.contains("名指轻触"));
    }

    #[test]
    fn speed_scales_seconds_and_validates() {
        let notes = vec![
            note("散", None, None, "乚", "一", Some("5"), "四分"),
            note("散", None, None, "乚", "二", Some("6"), "二分"),
        ];
        let slow = build_follow_score(&notes, 120.0, 0.5, 4.0).unwrap();
        assert_eq!(slow.effective_bpm, 60.0);
        assert_eq!(slow.cues[1].start_sec, 1.0);
        assert_eq!(slow.total_sec, 3.0);
        // 半速总时长恰为原速两倍：速度可调必须真的改时间轴。
        let full = build_follow_score(&notes, 120.0, 1.0, 4.0).unwrap();
        assert_eq!(slow.total_sec, full.total_sec * 2.0);
        assert!(build_follow_score(&notes, 120.0, 3.0, 4.0).is_err());
        assert!(build_follow_score(&notes, 120.0, 0.0, 4.0).is_err());
        assert!(build_follow_score(&notes, f64::NAN, 1.0, 4.0).is_err());
        assert!(build_follow_score(&notes, 120.0, 1.0, 0.0).is_err());
    }

    #[test]
    fn rest_occupies_time_without_borrowing_position() {
        let mut rest = note("按", Some("大"), Some("九"), "勹", "四", Some("0"), "四分");
        rest.jianpu_number = Some("0".to_string());
        let after = note("散", None, None, "乚", "七", Some("6"), "四分");
        let score = build_follow_score(&[rest, after], 120.0, 1.0, 4.0).unwrap();
        assert!(score.cues[0].is_rest);
        assert_eq!(score.cues[0].string_number, None);
        assert_eq!(score.cues[0].jianpu_label.as_deref(), Some("0"));
        assert!(score.cues[0].cue_label.contains("休止"));
        assert_eq!(score.cues[1].start_beat, 1.0);
    }

    #[test]
    fn missing_parts_are_named_not_guessed() {
        let n = note("按", Some("大"), None, "勹", "", None, "四分");
        let score = build_follow_score(&[n], 120.0, 1.0, 4.0).unwrap();
        let cue = &score.cues[0];
        assert_eq!(cue.string_number, None);
        assert_eq!(cue.hui, None);
        assert!(cue.cue_label.contains("缺弦序"));
        assert!(cue.cue_label.contains("缺徽位"));
    }

    #[test]
    fn simultaneous_member_shares_start_and_lights_together() {
        let mut head = note("按", Some("大"), Some("九"), "勹", "四", Some("5"), "二分");
        head.id = Some("a".to_string());
        head.lianmei = Some(FollowLianmei {
            kind: "同声".to_string(),
            head_id: Some("a".to_string()),
        });
        let mut member = note("散", None, None, "乚", "一", Some("5"), "四分");
        member.id = Some("b".to_string());
        member.lianmei = Some(FollowLianmei {
            kind: "同声".to_string(),
            head_id: Some("a".to_string()),
        });
        let next = note("散", None, None, "乚", "七", Some("6"), "四分");
        let score = build_follow_score(&[head, member, next], 60.0, 1.0, 4.0).unwrap();
        assert!(score.cues[1].simultaneous);
        assert_eq!(score.cues[1].start_sec, score.cues[0].start_sec);
        assert_eq!(score.cues[1].duration_sec, score.cues[0].duration_sec);
        assert_eq!(score.cues[2].start_beat, 2.0);
        assert_eq!(active_cue_indices(&score, 0.5), vec![0, 1]);
        assert_eq!(active_cue_indices(&score, 2.0), vec![2]);
    }

    #[test]
    fn bars_and_active_window_edges() {
        let notes: Vec<_> = (0..5)
            .map(|_| note("散", None, None, "乚", "一", Some("5"), "四分"))
            .collect();
        let score = build_follow_score(&notes, 60.0, 1.0, 4.0).unwrap();
        assert_eq!(score.cues[4].bar, 2);
        assert!(score.cues[4].is_downbeat);
        assert_eq!(score.cues[1].beat_in_bar, 1.0);
        assert_eq!(active_cue_indices(&score, -0.1), Vec::<usize>::new());
        assert_eq!(active_cue_indices(&score, 0.0), vec![0]);
        // 左闭右开：正好 1.0 秒是第二音，不与第一音抢亮。
        assert_eq!(active_cue_indices(&score, 1.0), vec![1]);
        assert_eq!(active_cue_indices(&score, 99.0), Vec::<usize>::new());
    }

    #[test]
    fn dotted_duration_and_json_bridge() {
        let mut n = note("散", None, None, "乚", "三", Some("1"), "四分");
        n.jianpu_dot = true;
        let score = build_follow_score(&[n], 120.0, 1.0, 4.0).unwrap();
        assert_eq!(score.cues[0].duration_beats, 1.5);

        let out = build_follow_score_json(
            r#"{"notes":[{"jianpuNumber":"5","duration":"四分","jianzi":{"toneType":"散","rightAction":"乚","stringNumber":"一"}}],"bpm":60,"speed":0.5,"elapsedSec":0.5}"#,
        )
        .unwrap();
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["effectiveBpm"], 30.0);
        assert_eq!(v["activeIndices"], serde_json::json!([0]));
        assert_eq!(v["cues"][0]["cueLabel"], "一弦 · 散音 · 右手挑 · 简谱 5");
        assert!(build_follow_score_json(r#"{"notes":[],"speed":9}"#).is_err());
        assert!(build_follow_score_json("不是JSON").is_err());
    }

    #[test]
    fn empty_score_is_empty_not_error() {
        let score = build_follow_score(&[], 120.0, 1.0, 4.0).unwrap();
        assert_eq!(score.note_count, 0);
        assert_eq!(score.total_sec, 0.0);
        assert!(active_cue_indices(&score, 0.0).is_empty());
    }
}
