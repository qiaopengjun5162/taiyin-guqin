//! 四行对齐视图 —— 五线音名 / 简谱 / 减字 / TAB（弦·徽）同列派生。
//!
//! # 吸收自哪里
//!
//! - **GuqinTabs**：五线谱、简谱、减字谱、TAB 四行对齐，点一列四行一起看。
//!   太音原有文本对照谱是「简谱 / 减字 / 歌词 / 减字码」，缺的是**音名行**
//!   与**弦徽行**——会读五线谱的人和只认弦徽位置的人都得自己在脑子里换算。
//! - **探元「古谱今译」**：以字编字（减字拆部件、拼装规则成文）、中间层唯一
//!   出口分叉、错音沿「部件 → 指法 → 弦序/徽位 → 定弦 → 音高」逐环回溯，
//!   归因表带「下一步做什么」。这里不做完整 MEI（项目边界），但每列都带
//!   部件清单与五环回溯，推不出音高时指出断在哪一环、该补什么，不静默猜。
//! - **Astigmo**：把「好不好读」变成可打分的确定性函数，人的口味放在外层
//!   批量送审。这里的可读性分是**内部代理指标**（完整性、音分偏差、字宽），
//!   阈值与样本同源——分数只能用来排「先看哪一列」，不能当客观结论对外报。
//!
//! # 形状
//!
//! 输入与文本/结构化导出同形（notes），外加 `tuningId`（定弦标识，未知定弦
//! 直接报错，不回落正调——回落会让整首差半音且谱面看不出异常）。
//! 输出每音一列：四行格子、部件清单、回溯链、可读性分；另给四行数组
//! （与列等长，缺失为 `null` 占位，保证上下不错位）与全谱汇总。

use serde::{Deserialize, Serialize};

use crate::jianzi_text::{
    JianziState, duration_to_beats, is_complete, is_known_right_action, jianzi_to_text,
};
use crate::pitch::{
    PitchContext, PitchQuery, PitchTuning, ToneType, frequency_of, query_to_jianpu,
};
use crate::score_text::{TextNote, duration_is_exportable};

/// 一个部件槽（以字编字的拆解结果）。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Component {
    /// 槽名：tone / leftFinger / hui / fen / slide / rightAction / stringNumber。
    pub slot: &'static str,
    pub value: Option<String>,
    /// 该槽对当前音色是否必需（散音不需要左手与徽位）。
    pub required: bool,
}

/// 回溯链的一环。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceStep {
    /// 环名：components / fingering / stringHui / tuning / pitch。
    pub stage: &'static str,
    /// ok / missing / invalid / notApplicable。
    pub status: &'static str,
    pub detail: String,
    /// 这一环断了时下一步做什么；没断为 `None`。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_action: Option<String>,
}

/// 四行对齐的一列（一个音）。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlignedColumn {
    pub index: usize,
    pub bar: usize,
    pub section_ordinal: usize,
    /// 五线音名行，如 `G2`、`F#3`；休止为 `rest`，推不出为 `None`。
    pub staff: Option<String>,
    /// 简谱行，如 `5`、`6·`；谱面没标时由音高反推并在 `jianpu_source` 注明。
    pub jianpu: Option<String>,
    /// score（谱面标注）/ derived（音高反推）/ rest / missing。
    pub jianpu_source: &'static str,
    /// 减字行（字体可渲染文本）。
    pub jianzi: Option<String>,
    /// TAB 行：弦·徽，如 `4弦·9徽六分`、`散·1弦`。
    pub tab: Option<String>,
    pub components: Vec<Component>,
    pub trace: Vec<TraceStep>,
    /// 实际频率（Hz），推不出为 `None`。
    pub frequency_hz: Option<f64>,
    /// 与最近平均律音名的偏差（音分），推不出为 `None`。
    pub cents_deviation: Option<f64>,
    /// 可读性代理分 0..=100（内部指标，见模块头诚实声明）。
    pub readability: u8,
    /// clear（≥85）/ review（≥60）/ hard（<60）。
    pub readability_band: &'static str,
}

/// 四行数组（与列等长，缺失占位 `null`，保证对齐）。
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AlignedRows {
    pub staff: Vec<Option<String>>,
    pub jianpu: Vec<Option<String>>,
    pub jianzi: Vec<Option<String>>,
    pub tab: Vec<Option<String>>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlignedSummary {
    pub note_count: usize,
    /// 全谱平均可读性代理分（空谱为 100）。
    pub readability: u8,
    pub clear: usize,
    pub review: usize,
    pub hard: usize,
    /// 代理分口径声明，随数据一起走，防止被当客观结论引用。
    pub caveat: &'static str,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlignedDocument {
    pub tuning_id: String,
    pub rows: AlignedRows,
    pub columns: Vec<AlignedColumn>,
    pub summary: AlignedSummary,
}

const CAVEAT: &str = "可读性分是内部代理指标（完整性/音分偏差/字宽），阈值与样本同源，只用于排审查顺序，不代表客观可读性结论";

/// 汉字或阿拉伯数字 → 数（一..十三 / 1..13）。
pub(crate) fn cn_num(s: &str) -> Option<u8> {
    let t = s.trim();
    if let Ok(n) = t.parse::<u8>() {
        return Some(n);
    }
    Some(match t {
        "一" => 1,
        "二" => 2,
        "三" => 3,
        "四" => 4,
        "五" => 5,
        "六" => 6,
        "七" => 7,
        "八" => 8,
        "九" => 9,
        "十" => 10,
        "十一" => 11,
        "十二" => 12,
        "十三" => 13,
        _ => return None,
    })
}

/// 分位 → 占相邻两徽间隔的比例。收「六分」「六」「半」三种写法。
pub(crate) fn fen_fraction(fen: &str) -> Option<f64> {
    let t = fen.trim();
    if t == "半" {
        return Some(0.5);
    }
    if let Ok(v) = t.parse::<f64>() {
        // 裸数字按「几分」读（6 → 0.6）；已是小数（0.6）原样收。
        return Some(if v > 1.0 { v / 10.0 } else { v });
    }
    cn_num(t.trim_end_matches('分')).map(|n| f64::from(n) / 10.0)
}

fn nonempty(v: &Option<String>) -> Option<&str> {
    v.as_deref().map(str::trim).filter(|s| !s.is_empty())
}

fn components(state: &JianziState) -> Vec<Component> {
    let open = state.tone_type.as_deref() == Some("散");
    let slot = |name: &'static str, value: &Option<String>, required: bool| Component {
        slot: name,
        value: nonempty(value).map(str::to_string),
        required,
    };
    vec![
        slot("tone", &state.tone_type, true),
        slot("leftFinger", &state.left_finger, !open),
        slot("hui", &state.hui, !open),
        slot("fen", &state.fen, false),
        slot("slide", &state.slide, false),
        slot("rightAction", &state.right_action, true),
        slot("stringNumber", &state.string_number, true),
    ]
}

fn tab_cell(state: &JianziState) -> Option<String> {
    let string = cn_num(nonempty(&state.string_number)?)?;
    if !(1..=7).contains(&string) {
        return None;
    }
    if state.tone_type.as_deref() == Some("散") {
        return Some(format!("散·{string}弦"));
    }
    let mut out = format!("{string}弦");
    if let Some(hui) = nonempty(&state.hui).and_then(cn_num) {
        out.push_str(&format!("·{hui}徽"));
        if let Some(fen) = nonempty(&state.fen) {
            if fen == "半" || fen.ends_with('分') {
                out.push_str(fen);
            } else {
                out.push_str(&format!("{fen}分"));
            }
        }
    }
    Some(out)
}

/// 频率 → 五线音名 + 音分偏差（A4 = concert_pitch）。
fn staff_name(freq: f64, concert_pitch: f64) -> (String, f64) {
    const NAMES: [&str; 12] = [
        "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B",
    ];
    let midi = 69.0 + 12.0 * (freq / concert_pitch).log2();
    let nearest = midi.round();
    let cents = (midi - nearest) * 100.0;
    let n = nearest as i64;
    let name = NAMES[n.rem_euclid(12) as usize];
    let octave = n.div_euclid(12) - 1;
    (format!("{name}{octave}"), cents)
}

fn band(score: u8) -> &'static str {
    if score >= 85 {
        "clear"
    } else if score >= 60 {
        "review"
    } else {
        "hard"
    }
}

struct Derived {
    staff: Option<String>,
    jianpu: Option<String>,
    jianpu_source: &'static str,
    jianzi: Option<String>,
    tab: Option<String>,
    frequency_hz: Option<f64>,
    cents_deviation: Option<f64>,
    trace: Vec<TraceStep>,
    readability: u8,
}

fn derive(note: &TextNote, ctx: PitchContext, tuning_id: &str) -> Derived {
    let state = &note.jianzi;
    let is_rest = note.jianpu_number.as_deref() == Some("0");
    let comps = components(state);
    let missing_required: Vec<&str> = comps
        .iter()
        .filter(|c| c.required && c.value.is_none())
        .map(|c| c.slot)
        .collect();

    let tone = nonempty(&state.tone_type).and_then(ToneType::parse);
    let string = nonempty(&state.string_number).and_then(cn_num);
    let hui = nonempty(&state.hui).and_then(cn_num);
    let fen = nonempty(&state.fen).and_then(fen_fraction);

    let query = match (string, tone) {
        (Some(s), Some(t)) if (1..=7).contains(&s) => Some(PitchQuery {
            string_number: s,
            tone_type: t,
            hui,
            fen_fraction: fen,
        }),
        _ => None,
    };
    let frequency_hz = if is_rest {
        None
    } else {
        query.as_ref().and_then(|q| frequency_of(q, ctx))
    };
    let (staff, cents_deviation) = if is_rest {
        (Some("rest".to_string()), None)
    } else if let Some(f) = frequency_hz {
        let (name, cents) = staff_name(f, ctx.concert_pitch);
        (Some(name), Some((cents * 10.0).round() / 10.0))
    } else {
        (None, None)
    };

    let (jianpu, jianpu_source) = if is_rest {
        (Some("0".to_string()), "rest")
    } else if let Some(n) = note
        .jianpu_number
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        (Some(format!("{n}{}", note.jianpu_octave)), "score")
    } else if let Some(name) = query.as_ref().and_then(|q| query_to_jianpu(q, ctx)) {
        (Some(format!("{}{}", name.number, name.octave)), "derived")
    } else {
        (None, "missing")
    };

    let jianzi_text = jianzi_to_text(state);
    let jianzi = if is_rest || jianzi_text.trim().is_empty() {
        None
    } else {
        Some(jianzi_text)
    };
    let tab = if is_rest { None } else { tab_cell(state) };

    // ── 五环回溯：部件 → 指法 → 弦序/徽位 → 定弦 → 音高 ──
    let mut trace = Vec::with_capacity(5);
    if is_rest {
        trace.push(TraceStep {
            stage: "components",
            status: "notApplicable",
            detail: "休止符不占减字部件".to_string(),
            next_action: None,
        });
    } else if missing_required.is_empty() {
        trace.push(TraceStep {
            stage: "components",
            status: "ok",
            detail: "必需部件齐全".to_string(),
            next_action: None,
        });
    } else {
        trace.push(TraceStep {
            stage: "components",
            status: "missing",
            detail: format!("缺必需部件：{}", missing_required.join("、")),
            next_action: Some(format!(
                "在编辑器补齐 {}，再看音高行",
                missing_required.join("、")
            )),
        });
    }

    let right = nonempty(&state.right_action);
    let fingering_ok = is_rest
        || (right.is_some_and(is_known_right_action)
            && (state.tone_type.as_deref() == Some("散") || state.left_finger.is_some()));
    trace.push(if is_rest {
        TraceStep {
            stage: "fingering",
            status: "notApplicable",
            detail: "休止符无指法".to_string(),
            next_action: None,
        }
    } else if fingering_ok {
        TraceStep {
            stage: "fingering",
            status: "ok",
            detail: "左右手指法可识别".to_string(),
            next_action: None,
        }
    } else {
        TraceStep {
            stage: "fingering",
            status: if right.is_none() {
                "missing"
            } else {
                "invalid"
            },
            detail: match right {
                None => "缺右手指法".to_string(),
                Some(r) if !is_known_right_action(r) => format!("右手指法『{r}』不在已知指法表里"),
                Some(_) => "按/泛音缺左手指法".to_string(),
            },
            next_action: Some("在键盘上重选指法，或改源谱后重新导入".to_string()),
        }
    });

    let string_hui_ok = is_rest
        || (string.is_some_and(|s| (1..=7).contains(&s))
            && (state.tone_type.as_deref() == Some("散")
                || hui.is_some_and(|h| (1..=13).contains(&h))));
    trace.push(if is_rest {
        TraceStep {
            stage: "stringHui",
            status: "notApplicable",
            detail: "休止符无弦徽".to_string(),
            next_action: None,
        }
    } else if string_hui_ok {
        TraceStep {
            stage: "stringHui",
            status: "ok",
            detail: tab.clone().unwrap_or_else(|| "弦徽可解析".to_string()),
            next_action: None,
        }
    } else {
        TraceStep {
            stage: "stringHui",
            status: if string.is_none() || hui.is_none() {
                "missing"
            } else {
                "invalid"
            },
            detail: "弦序（1..7）或徽位（1..13）缺失/越界".to_string(),
            next_action: Some("补齐弦序与徽位；散音只需弦序".to_string()),
        }
    });

    trace.push(TraceStep {
        stage: "tuning",
        status: "ok",
        detail: format!("定弦 {tuning_id}"),
        next_action: None,
    });

    trace.push(if is_rest {
        TraceStep {
            stage: "pitch",
            status: "notApplicable",
            detail: "休止符无音高".to_string(),
            next_action: None,
        }
    } else if let (Some(f), Some(name)) = (frequency_hz, &staff) {
        TraceStep {
            stage: "pitch",
            status: "ok",
            detail: format!("{name} · {f:.1} Hz"),
            next_action: None,
        }
    } else {
        let broken = trace
            .iter()
            .find(|s| s.status == "missing" || s.status == "invalid")
            .map(|s| s.stage)
            .unwrap_or("pitch");
        TraceStep {
            stage: "pitch",
            status: "missing",
            detail: format!("音高推不出，断在 {broken} 环"),
            next_action: Some(format!("先修 {broken} 环，不要手工填音名掩盖")),
        }
    });

    // ── 可读性代理分（Astigmo 式确定性罚项，不上模型）──
    let mut score: i32 = 100;
    if !is_rest {
        if staff.is_none() {
            score -= 35;
        }
        if jianpu.is_none() {
            score -= 20;
        }
        if jianzi.is_none() {
            score -= 25;
        }
        if tab.is_none() {
            score -= 20;
        }
        if !is_complete(state) {
            score -= 15;
        }
        if let Some(c) = cents_deviation {
            if c.abs() > 35.0 {
                score -= 10;
            } else if c.abs() > 20.0 {
                score -= 5;
            }
        }
        if jianzi.as_deref().is_some_and(|t| t.chars().count() > 6) {
            score -= 5;
        }
    }
    let readability = score.clamp(0, 100) as u8;

    Derived {
        staff,
        jianpu,
        jianpu_source,
        jianzi,
        tab,
        frequency_hz,
        cents_deviation,
        trace,
        readability,
    }
}

/// 派生四行对齐文档。时值名不在可导出表、定弦未知时整份报错，不静默降级。
pub fn aligned_document(
    notes: &[TextNote],
    tuning_id: &str,
    concert_pitch: f64,
    beats_per_bar: f64,
) -> Result<AlignedDocument, String> {
    let tuning = PitchTuning::parse(tuning_id)
        .ok_or_else(|| format!("未知定弦『{tuning_id}』，不回落正调"))?;
    if !concert_pitch.is_finite() || concert_pitch <= 0.0 {
        return Err(format!("基准音 {concert_pitch} 不是正数"));
    }
    let ctx = PitchContext {
        tuning,
        concert_pitch,
    };

    let mut columns = Vec::with_capacity(notes.len());
    let mut acc = 0.0_f64;
    let mut bar = 1usize;
    let mut section_ordinal = 0usize;
    for (index, note) in notes.iter().enumerate() {
        if note.section.is_some() {
            section_ordinal += 1;
            acc = 0.0;
            bar = 1;
        }
        if !duration_is_exportable(&note.duration) {
            return Err(format!(
                "第 {} 个音：时值名『{}』不在可导出时值的表里（全 / 二分 / 四分 / 八分 / 十六分）",
                index + 1,
                note.duration
            ));
        }
        let beats = duration_to_beats(&note.duration, note.jianpu_dot);
        if acc > 0.0 && acc + beats > beats_per_bar {
            bar += 1;
            acc = 0.0;
        }
        acc += beats;

        let d = derive(note, ctx, tuning_id);
        columns.push(AlignedColumn {
            index,
            bar,
            section_ordinal,
            staff: d.staff,
            jianpu: d.jianpu,
            jianpu_source: d.jianpu_source,
            jianzi: d.jianzi,
            tab: d.tab,
            components: components(&note.jianzi),
            trace: d.trace,
            frequency_hz: d.frequency_hz,
            cents_deviation: d.cents_deviation,
            readability: d.readability,
            readability_band: band(d.readability),
        });
    }

    let rows = AlignedRows {
        staff: columns.iter().map(|c| c.staff.clone()).collect(),
        jianpu: columns.iter().map(|c| c.jianpu.clone()).collect(),
        jianzi: columns.iter().map(|c| c.jianzi.clone()).collect(),
        tab: columns.iter().map(|c| c.tab.clone()).collect(),
    };
    let count = |b: &str| columns.iter().filter(|c| c.readability_band == b).count();
    let summary = AlignedSummary {
        note_count: columns.len(),
        readability: if columns.is_empty() {
            100
        } else {
            (columns
                .iter()
                .map(|c| u32::from(c.readability))
                .sum::<u32>()
                / columns.len() as u32) as u8
        },
        clear: count("clear"),
        review: count("review"),
        hard: count("hard"),
        caveat: CAVEAT,
    };

    Ok(AlignedDocument {
        tuning_id: tuning_id.to_string(),
        rows,
        columns,
        summary,
    })
}

/// JSON 桥接：输入 `{"notes":[...],"tuningId":"zhengdiao","beatsPerBar":4}`，
/// 输出四行对齐文档 JSON。notes 与文本导出同形。
pub fn format_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Request {
        notes: Vec<TextNote>,
        #[serde(rename = "tuningId", default)]
        tuning_id: Option<String>,
        #[serde(rename = "concertPitch", default)]
        concert_pitch: Option<f64>,
        #[serde(rename = "beatsPerBar", default)]
        beats_per_bar: Option<f64>,
    }
    let req: Request =
        serde_json::from_str(input_json).map_err(|e| format!("四行对齐参数解析失败：{e}"))?;
    let doc = aligned_document(
        &req.notes,
        req.tuning_id.as_deref().unwrap_or("zhengdiao"),
        req.concert_pitch
            .unwrap_or(crate::pitch::CONCERT_PITCH_DEFAULT),
        req.beats_per_bar.unwrap_or(4.0),
    )?;
    serde_json::to_string_pretty(&doc).map_err(|e| format!("四行对齐序列化失败：{e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(json: serde_json::Value) -> TextNote {
        serde_json::from_value(json).expect("测试音符应可解析")
    }

    fn pressed() -> TextNote {
        note(serde_json::json!({
            "jianpuNumber": null, "jianpuOctave": "", "duration": "四分",
            "jianpuDot": false, "lyric": null,
            "jianzi": {"toneType":"按","leftFinger":"大","hui":"九","fen":"六",
                       "slide":"绰","rightAction":"勾","stringNumber":"四"}
        }))
    }

    #[test]
    fn four_rows_align_and_components_decompose() {
        let notes = vec![
            note(serde_json::json!({
                "jianpuNumber": "5", "duration": "四分",
                "jianzi": {"toneType":"散","rightAction":"乚","stringNumber":"一"}
            })),
            pressed(),
            note(serde_json::json!({
                "jianpuNumber": "0", "duration": "四分", "jianzi": {}
            })),
        ];
        let doc = aligned_document(&notes, "zhengdiao", 440.0, 4.0).unwrap();
        // 四行等长、缺失占位不错位
        assert_eq!(doc.rows.staff.len(), 3);
        assert_eq!(doc.rows.jianpu.len(), 3);
        assert_eq!(doc.rows.jianzi.len(), 3);
        assert_eq!(doc.rows.tab.len(), 3);
        assert_eq!(doc.rows.tab[0].as_deref(), Some("散·1弦"));
        assert_eq!(doc.rows.tab[1].as_deref(), Some("4弦·9徽六分"));
        assert_eq!(doc.rows.staff[2].as_deref(), Some("rest"));
        assert_eq!(doc.rows.jianzi[2], None);
        // 以字编字：部件槽齐全且必需标记正确
        let comps = &doc.columns[1].components;
        assert_eq!(comps.len(), 7);
        assert!(comps.iter().all(|c| !c.required || c.value.is_some()));
        // 简谱没标时由音高反推并注明来源，不冒充谱面标注
        assert_eq!(doc.columns[1].jianpu_source, "derived");
        assert!(doc.columns[1].staff.is_some());
        assert!(doc.columns[1].readability >= 85);
        assert_eq!(doc.summary.note_count, 3);
    }

    #[test]
    fn missing_hui_traces_to_broken_stage_with_next_action() {
        let notes = vec![note(serde_json::json!({
            "duration": "四分",
            "jianzi": {"toneType":"按","leftFinger":"大","rightAction":"勾","stringNumber":"四"}
        }))];
        let doc = aligned_document(&notes, "zhengdiao", 440.0, 4.0).unwrap();
        let col = &doc.columns[0];
        assert_eq!(col.staff, None, "缺徽位推不出音高，不许猜");
        let pitch = col.trace.iter().find(|s| s.stage == "pitch").unwrap();
        assert_eq!(pitch.status, "missing");
        assert!(
            pitch.detail.contains("components"),
            "应指出断环：{}",
            pitch.detail
        );
        assert!(pitch.next_action.is_some());
        assert!(col.readability < 85);
    }

    #[test]
    fn unknown_tuning_and_bad_duration_are_rejected() {
        assert!(aligned_document(&[pressed()], "nope", 440.0, 4.0).is_err());
        let bad = note(serde_json::json!({"duration":"三十二分","jianzi":{}}));
        assert!(aligned_document(&[bad], "zhengdiao", 440.0, 4.0).is_err());
    }

    #[test]
    fn json_bridge_roundtrip() {
        let out = format_json(
            r#"{"notes":[{"jianpuNumber":"5","duration":"四分",
               "jianzi":{"toneType":"散","rightAction":"乚","stringNumber":"一"}}],
               "tuningId":"zhengdiao"}"#,
        )
        .unwrap();
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["rows"]["tab"][0], "散·1弦");
        assert_eq!(v["columns"][0]["jianpuSource"], "score");
        assert!(v["summary"]["caveat"].as_str().unwrap().contains("代理"));
    }
}
