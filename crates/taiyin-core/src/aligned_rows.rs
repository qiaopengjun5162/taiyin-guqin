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

/// 分位 → 占相邻两徽间隔的比例。口径见 ADR-0005
/// （`docs/adr/0005-fen-bare-number-semantics.md`）：
/// 规范写法「六分」「半」不变；裸整数按「几分」读（`1` = 一分 = 0.1，
/// 与「一分」「一」等价，`10` = 十分 = 1.0）；带小数点按比例读
/// （`0.6`、`1.0`）。越界（`11`、`1.5`、负数、十一分以上）显式拒绝
/// 返回 `None`，不外推、不静默吸附到下一徽。
pub(crate) fn fen_fraction(fen: &str) -> Option<f64> {
    let t = fen.trim();
    if t == "半" {
        return Some(0.5);
    }
    if let Ok(n) = t.parse::<u8>() {
        // 裸整数是分位计数，不是比例：1 → 0.1（旧口径误读为 1.0，
        // 与 TAB 行显示的「1分」自相矛盾，ADR-0005 订正）。
        return (n <= 10).then(|| f64::from(n) / 10.0);
    }
    if let Ok(v) = t.parse::<f64>() {
        // 带小数点才是比例本身（0.6）；超出 0..=1 不是合法分位。
        return (0.0..=1.0).contains(&v).then_some(v);
    }
    cn_num(t.trim_end_matches('分'))
        .filter(|n| *n <= 10)
        .map(|n| f64::from(n) / 10.0)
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
            // 散音不需徽位：弦序越界是 invalid，不能因 hui 为空误报 missing
            status: if string.is_none()
                || (state.tone_type.as_deref() != Some("散") && hui.is_none())
            {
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
    // ── 薄模块补强：aligned_rows 原只有 4 条手写用例（678 行），
    //    cn_num / fen_fraction / staff_name / tab_cell / 小节与段落推进
    //    全靠那 4 条顺带覆盖。下面按「纯函数全域 + 文档不变量」补齐，
    //    生产代码不动；断言的是现有可观测行为，改行为先改这里并说明。

    #[test]
    fn cn_num_covers_chinese_arabic_and_rejects_garbage() {
        let chinese = [
            "一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二", "十三",
        ];
        for (i, s) in chinese.iter().enumerate() {
            assert_eq!(cn_num(s), Some((i + 1) as u8), "{s}");
            assert_eq!(cn_num(&(i + 1).to_string()), Some((i + 1) as u8));
        }
        // 首尾空白容忍；范围不在这里管（0 / 14 照收，弦徽范围由调用方判）
        assert_eq!(cn_num("  九 "), Some(9));
        assert_eq!(cn_num("0"), Some(0));
        assert_eq!(cn_num("14"), Some(14));
        for bad in [
            "", " ", "零", "十四", "十十", "1.5", "-1", "999", "九徽", "a",
        ] {
            assert_eq!(cn_num(bad), None, "{bad:?} 不该解析出数");
        }
    }

    #[test]
    fn fen_fraction_accepts_all_spellings_of_same_position() {
        // 同一分位三种写法必须同值，否则 TAB 行与音高会各算各的
        for (cn, n) in [("一", 1.0), ("二", 2.0), ("六", 6.0), ("九", 9.0)] {
            let expected = n / 10.0;
            // ADR-0005：裸整数按「几分」读，"1" 与「一分」同值，
            // 不再是旧口径下误读为 1.0（下一徽）的例外。
            let spellings = vec![
                format!("{cn}分"),
                cn.to_string(),
                format!("{expected}"),
                format!("{}", n as u8),
            ];
            for spelling in spellings {
                let got = fen_fraction(&spelling).unwrap_or_else(|| panic!("{spelling}"));
                assert!((got - expected).abs() < 1e-12, "{spelling} -> {got}");
            }
        }
        assert_eq!(fen_fraction("1"), fen_fraction("一分"));
        // 整徽与十分：裸整数 0 / 10 与带小数点的比例 1.0 各归其位
        assert_eq!(fen_fraction("0"), Some(0.0));
        assert_eq!(fen_fraction("10"), Some(1.0));
        assert_eq!(fen_fraction("十分"), Some(1.0));
        assert_eq!(fen_fraction("1.0"), Some(1.0));
        assert_eq!(fen_fraction("半"), Some(0.5));
        assert_eq!(fen_fraction(" 半 "), Some(0.5));
        // 越界显式拒绝：不外推到下一徽之后、不静默当整徽
        for bad in [
            "", " ", "分", "abc", "六徽", "11", "99", "-1", "1.5", "6.0", "十一分", "inf",
            "NaN",
        ] {
            assert_eq!(fen_fraction(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn band_boundaries_are_exact() {
        for (score, expected) in [
            (0, "hard"),
            (59, "hard"),
            (60, "review"),
            (84, "review"),
            (85, "clear"),
            (100, "clear"),
        ] {
            assert_eq!(band(score), expected, "score={score}");
        }
    }

    #[test]
    fn staff_name_anchors_at_concert_pitch() {
        for (freq, name) in [(440.0, "A4"), (880.0, "A5"), (220.0, "A3")] {
            let (got, cents) = staff_name(freq, 440.0);
            assert_eq!(got, name, "freq={freq}");
            assert!(cents.abs() < 1e-9, "freq={freq} cents={cents}");
        }
        // 基准音整体平移：同一相对音高必须同名（老琴 415 与标准 440 口径一致）
        let (name, cents) = staff_name(415.0, 415.0);
        assert_eq!(name, "A4");
        assert!(cents.abs() < 1e-9);
        // 半音上行落到升号名，不许出现 B♭ 这类表外拼写
        let (name, cents) = staff_name(440.0 * 2f64.powf(1.0 / 12.0), 440.0);
        assert_eq!(name, "A#4");
        assert!(cents.abs() < 1e-6, "cents={cents}");
    }

    #[test]
    fn tab_cell_open_pressed_and_out_of_range() {
        let state = |json: serde_json::Value| -> JianziState {
            serde_json::from_value(json).expect("测试减字应可解析")
        };
        // 散音七弦全覆盖，汉字与阿拉伯数字同格
        for s in 1..=7u8 {
            let open = state(serde_json::json!({"toneType":"散","stringNumber":s.to_string()}));
            assert_eq!(tab_cell(&open), Some(format!("散·{s}弦")));
        }
        // 弦序越界 / 不可解析 → 无 TAB 格，不许夹到 1 或 7 冒充
        for bad in ["0", "8", "十四", "", "x"] {
            let st = state(serde_json::json!({"toneType":"散","stringNumber":bad}));
            assert_eq!(tab_cell(&st), None, "stringNumber={bad:?}");
        }
        // 按音分位三种写法进 TAB 行的形态
        let pressed = |fen: &str| {
            state(serde_json::json!({
                "toneType":"按","hui":"九","fen":fen,"stringNumber":"四"
            }))
        };
        assert_eq!(tab_cell(&pressed("六分")).as_deref(), Some("4弦·9徽六分"));
        assert_eq!(tab_cell(&pressed("六")).as_deref(), Some("4弦·9徽六分"));
        // ADR-0005：裸 "1" 显示为「1分」，音高口径必须同为一分（0.1），
        // 不许再出现「看是一分、算作下一徽」的自相矛盾
        assert_eq!(tab_cell(&pressed("1")).as_deref(), Some("4弦·9徽1分"));
        assert_eq!(fen_fraction("1"), Some(0.1));
        assert_eq!(tab_cell(&pressed("半")).as_deref(), Some("4弦·9徽半"));
        // 缺徽位只剩弦；徽位不可解析同样不编造徽格
        let no_hui = state(serde_json::json!({"toneType":"按","stringNumber":"四"}));
        assert_eq!(tab_cell(&no_hui).as_deref(), Some("4弦"));
        let bad_hui =
            state(serde_json::json!({"toneType":"按","hui":"x","fen":"六","stringNumber":"四"}));
        assert_eq!(tab_cell(&bad_hui).as_deref(), Some("4弦"));
    }

    #[test]
    fn components_required_flags_follow_tone_type() {
        let state = |json: serde_json::Value| -> JianziState {
            serde_json::from_value(json).expect("测试减字应可解析")
        };
        let slots: Vec<&str> = components(&JianziState::default())
            .iter()
            .map(|c| c.slot)
            .collect();
        assert_eq!(
            slots,
            [
                "tone",
                "leftFinger",
                "hui",
                "fen",
                "slide",
                "rightAction",
                "stringNumber"
            ]
        );
        // 散音不要求左手与徽位；按音要求
        let open = components(&state(
            serde_json::json!({"toneType":"散","rightAction":"乚","stringNumber":"一"}),
        ));
        assert!(
            open.iter()
                .filter(|c| c.required)
                .all(|c| c.value.is_some())
        );
        let pressed = components(&state(
            serde_json::json!({"toneType":"按","rightAction":"勾","stringNumber":"四"}),
        ));
        let missing: Vec<&str> = pressed
            .iter()
            .filter(|c| c.required && c.value.is_none())
            .map(|c| c.slot)
            .collect();
        assert_eq!(missing, ["leftFinger", "hui"]);
        // 纯空白部件算缺失、带空白的值修剪后入槽（与 nonempty 口径一致）
        let blank = components(&state(serde_json::json!({
            "toneType":" 按 ","leftFinger":"  ","hui":"九","rightAction":"勾","stringNumber":"四"
        })));
        assert_eq!(blank[0].value.as_deref(), Some("按"));
        assert_eq!(blank[1].value, None);
    }

    #[test]
    fn bars_advance_only_when_bar_is_full_and_sections_reset() {
        let quarter = || {
            note(serde_json::json!({
                "jianpuNumber":"5","duration":"四分",
                "jianzi":{"toneType":"散","rightAction":"乚","stringNumber":"一"}
            }))
        };
        // 正好填满一小节不提前换行，第 5 音才进第 2 小节
        let doc = aligned_document(&vec![quarter(); 9], "zhengdiao", 440.0, 4.0).unwrap();
        let bars: Vec<usize> = doc.columns.iter().map(|c| c.bar).collect();
        assert_eq!(bars, [1, 1, 1, 1, 2, 2, 2, 2, 3]);
        assert!(doc.columns.iter().all(|c| c.section_ordinal == 0));
        // 附点四分 = 1.5 拍：3 拍小节里两音一节
        let dotted = note(serde_json::json!({
            "jianpuNumber":"5","duration":"四分","jianpuDot":true,
            "jianzi":{"toneType":"散","rightAction":"乚","stringNumber":"一"}
        }));
        let doc = aligned_document(&vec![dotted; 4], "zhengdiao", 440.0, 3.0).unwrap();
        let bars: Vec<usize> = doc.columns.iter().map(|c| c.bar).collect();
        assert_eq!(bars, [1, 1, 2, 2]);
        // 新段落重置小节并递增段序（段首音属于新段）
        let mut notes = vec![quarter(), quarter(), quarter()];
        notes[2] = note(serde_json::json!({
            "jianpuNumber":"5","duration":"四分","section":{"title":"入慢"},
            "jianzi":{"toneType":"散","rightAction":"乚","stringNumber":"一"}
        }));
        let doc = aligned_document(&notes, "zhengdiao", 440.0, 2.0).unwrap();
        let pos: Vec<(usize, usize)> = doc
            .columns
            .iter()
            .map(|c| (c.section_ordinal, c.bar))
            .collect();
        assert_eq!(pos, [(0, 1), (0, 1), (1, 1)]);
    }

    #[test]
    fn empty_score_and_error_paths_name_the_problem() {
        let doc = aligned_document(&[], "zhengdiao", 440.0, 4.0).unwrap();
        assert_eq!(doc.summary.note_count, 0);
        assert_eq!(doc.summary.readability, 100, "空谱汇总口径钉死为 100");
        assert!(doc.rows.staff.is_empty() && doc.columns.is_empty());
        // 基准音非正 / 非有限整份报错，不许算出 NaN 音名混进谱面
        for cp in [0.0, -440.0, f64::NAN, f64::INFINITY] {
            assert!(
                aligned_document(&[pressed()], "zhengdiao", cp, 4.0).is_err(),
                "concertPitch={cp}"
            );
        }
        // 坏时值指名第几个音（1 起），方便回编辑器定位
        let bad = note(serde_json::json!({"duration":"三十二分","jianzi":{}}));
        let err = aligned_document(&[pressed(), bad], "zhengdiao", 440.0, 4.0).unwrap_err();
        assert!(err.contains("第 2 个音"), "{err}");
        // JSON 桥：缺省定弦走正调、坏 JSON 报错不 panic
        let out = format_json(r#"{"notes":[]}"#).unwrap();
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["tuningId"], "zhengdiao");
        assert!(format_json("not json").is_err());
        assert!(format_json(r#"{"notes":[],"tuningId":"nope"}"#).is_err());
    }

    #[test]
    fn trace_names_each_broken_stage() {
        let trace_of = |json: serde_json::Value| {
            let doc = aligned_document(&[note(json)], "zhengdiao", 440.0, 4.0).unwrap();
            doc.columns.into_iter().next().unwrap()
        };
        // 未知右手指法：fingering 环 invalid 且指名该指法
        let col = trace_of(serde_json::json!({
            "duration":"四分",
            "jianzi":{"toneType":"按","leftFinger":"大","hui":"九","rightAction":"乱弹","stringNumber":"四"}
        }));
        let fingering = col.trace.iter().find(|s| s.stage == "fingering").unwrap();
        assert_eq!(fingering.status, "invalid");
        assert!(fingering.detail.contains("乱弹"), "{}", fingering.detail);
        // 按音缺左手：指法环 invalid（不是 missing，右手在）
        let col = trace_of(serde_json::json!({
            "duration":"四分",
            "jianzi":{"toneType":"按","hui":"九","rightAction":"勾","stringNumber":"四"}
        }));
        let fingering = col.trace.iter().find(|s| s.stage == "fingering").unwrap();
        assert_eq!(fingering.status, "invalid");
        assert!(fingering.detail.contains("左手"), "{}", fingering.detail);
        // 弦序越界：stringHui invalid、TAB 与音名都不编造
        let col = trace_of(serde_json::json!({
            "duration":"四分",
            "jianzi":{"toneType":"散","rightAction":"乚","stringNumber":"八"}
        }));
        let sh = col.trace.iter().find(|s| s.stage == "stringHui").unwrap();
        assert_eq!(sh.status, "invalid");
        assert_eq!(col.tab, None);
        assert_eq!(col.staff, None);
        assert_eq!(col.frequency_hz, None);
        // 谱面简谱带八度记号原样保留且来源标 score；空白简谱不算标注
        let col = trace_of(serde_json::json!({
            "jianpuNumber":"5","jianpuOctave":"·","duration":"四分",
            "jianzi":{"toneType":"散","rightAction":"乚","stringNumber":"一"}
        }));
        assert_eq!(col.jianpu.as_deref(), Some("5·"));
        assert_eq!(col.jianpu_source, "score");
        let col = trace_of(serde_json::json!({
            "jianpuNumber":"  ","duration":"四分",
            "jianzi":{"toneType":"散","rightAction":"乚","stringNumber":"一"}
        }));
        assert_eq!(col.jianpu_source, "derived");
    }

    proptest::proptest! {
        /// 音名偏差恒在半个半音内；频率翻倍只升八度、音级不变；
        /// 频率与基准音同倍缩放音名不变（相对音高口径）。
        #[test]
        fn staff_name_octave_and_scale_invariants(
            freq in 20.0f64..8000.0,
            cp in 400.0f64..450.0,
            k in 0.5f64..2.0,
        ) {
            let (name, cents) = staff_name(freq, cp);
            proptest::prop_assert!((-50.0..=50.0).contains(&cents), "cents={cents}");
            let (up, up_cents) = staff_name(freq * 2.0, cp);
            let split = |n: &str| {
                let i = n.find(|c: char| c.is_ascii_digit() || c == '-').unwrap();
                (n[..i].to_string(), n[i..].parse::<i64>().unwrap())
            };
            let (pc, oct) = split(&name);
            let (pc_up, oct_up) = split(&up);
            proptest::prop_assert_eq!(pc, pc_up);
            proptest::prop_assert_eq!(oct_up, oct + 1);
            proptest::prop_assert!((up_cents - cents).abs() < 1e-9);
            let (scaled, scaled_cents) = staff_name(freq * k, cp * k);
            proptest::prop_assert_eq!(scaled, name);
            proptest::prop_assert!((scaled_cents - cents).abs() < 1e-6);
        }

        /// 任意混合谱面（休止/散/按/缺件/未知指法）下四行对齐不变量：
        /// 行列等长不错位、汇总计数守恒、回溯恒五环且断环必有下一步、
        /// 音名与频率同生同灭、休止列恒满分、整份派生确定性。
        #[test]
        fn aligned_document_invariants_for_any_mixed_score(
            kinds in proptest::collection::vec(0u8..6, 0..24),
        ) {
            let durations = ["全", "二分", "四分", "八分", "十六分"];
            let notes: Vec<TextNote> = kinds
                .iter()
                .enumerate()
                .map(|(i, kind)| {
                    let duration = durations[i % durations.len()];
                    let json = match kind {
                        0 => serde_json::json!({"jianpuNumber":"0","duration":duration,"jianzi":{}}),
                        1 => serde_json::json!({"duration":duration,"jianzi":{
                            "toneType":"散","rightAction":"乚",
                            "stringNumber":((i % 7) + 1).to_string()}}),
                        2 => serde_json::json!({"duration":duration,"jianzi":{
                            "toneType":"按","leftFinger":"大","hui":"九","fen":"六",
                            "rightAction":"勾","stringNumber":"四"}}),
                        3 => serde_json::json!({"duration":duration,"jianzi":{
                            "toneType":"按","leftFinger":"大",
                            "rightAction":"勾","stringNumber":"四"}}),
                        4 => serde_json::json!({"duration":duration,"jianzi":{}}),
                        _ => serde_json::json!({"duration":duration,"jianzi":{
                            "toneType":"按","leftFinger":"大","hui":"九",
                            "rightAction":"乱弹","stringNumber":"四"}}),
                    };
                    note(json)
                })
                .collect();
            let doc = aligned_document(&notes, "zhengdiao", 440.0, 4.0).unwrap();
            let again = aligned_document(&notes, "zhengdiao", 440.0, 4.0).unwrap();
            proptest::prop_assert_eq!(&doc, &again, "同输入必须同输出");
            let n = notes.len();
            proptest::prop_assert_eq!(doc.columns.len(), n);
            for row in [&doc.rows.staff, &doc.rows.jianpu, &doc.rows.jianzi, &doc.rows.tab] {
                proptest::prop_assert_eq!(row.len(), n, "四行必须与列等长");
            }
            proptest::prop_assert_eq!(doc.summary.note_count, n);
            proptest::prop_assert_eq!(
                doc.summary.clear + doc.summary.review + doc.summary.hard, n,
                "分档计数必须守恒"
            );
            let expected_avg = if n == 0 {
                100
            } else {
                (doc.columns.iter().map(|c| u32::from(c.readability)).sum::<u32>()
                    / n as u32) as u8
            };
            proptest::prop_assert_eq!(doc.summary.readability, expected_avg);
            for (i, col) in doc.columns.iter().enumerate() {
                proptest::prop_assert_eq!(col.index, i);
                proptest::prop_assert_eq!(&doc.rows.staff[i], &col.staff);
                proptest::prop_assert_eq!(&doc.rows.tab[i], &col.tab);
                proptest::prop_assert_eq!(col.components.len(), 7);
                let stages: Vec<&str> = col.trace.iter().map(|s| s.stage).collect();
                proptest::prop_assert_eq!(
                    stages,
                    ["components", "fingering", "stringHui", "tuning", "pitch"]
                );
                for step in &col.trace {
                    proptest::prop_assert!(
                        ["ok", "missing", "invalid", "notApplicable"].contains(&step.status)
                    );
                    proptest::prop_assert_eq!(
                        step.next_action.is_some(),
                        step.status == "missing" || step.status == "invalid",
                        "断环必给下一步、通环不许瞎指挥：{:?}", step
                    );
                }
                proptest::prop_assert_eq!(col.readability_band, band(col.readability));
                if kinds[i] == 0 {
                    proptest::prop_assert_eq!(col.staff.as_deref(), Some("rest"));
                    proptest::prop_assert_eq!(col.jianpu_source, "rest");
                    proptest::prop_assert!(col.jianzi.is_none() && col.tab.is_none());
                    proptest::prop_assert!(col.frequency_hz.is_none());
                    proptest::prop_assert_eq!(col.readability, 100);
                } else {
                    proptest::prop_assert_eq!(
                        col.staff.is_some(), col.frequency_hz.is_some(),
                        "音名与频率同生同灭，不许有名字没频率"
                    );
                    proptest::prop_assert_eq!(
                        col.cents_deviation.is_some(), col.frequency_hz.is_some()
                    );
                    if let Some(f) = col.frequency_hz {
                        proptest::prop_assert!(f.is_finite() && f > 0.0, "freq={f}");
                    }
                    if let Some(c) = col.cents_deviation {
                        proptest::prop_assert!(c.abs() <= 50.05, "cents={c}");
                    }
                }
            }
        }

        /// 四分音符流水账：小节号只由拍数决定，填满才进下一节。
        #[test]
        fn quarter_notes_bar_numbering(
            count in 0usize..40,
            beats_per_bar in proptest::sample::select(vec![2.0f64, 3.0, 4.0, 6.0]),
        ) {
            let notes: Vec<TextNote> = (0..count)
                .map(|_| note(serde_json::json!({
                    "jianpuNumber":"5","duration":"四分",
                    "jianzi":{"toneType":"散","rightAction":"乚","stringNumber":"一"}
                })))
                .collect();
            let doc = aligned_document(&notes, "zhengdiao", 440.0, beats_per_bar).unwrap();
            for (i, col) in doc.columns.iter().enumerate() {
                proptest::prop_assert_eq!(col.bar, i / beats_per_bar as usize + 1);
            }
        }
    }
}
