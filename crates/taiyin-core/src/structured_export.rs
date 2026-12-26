//! 曲谱 → 结构化中间层（JSON）与读回。
//!
//! # 为什么要有这一层
//!
//! 既有出口各偏一边：MIDI 记音高节奏、不记减字指法；文本对照谱给人看，机器读回
//! 要靠减字码；图片 / PDF 不可逆。结构化中间层是**同时**记录每音指法动作、
//! 音高节奏、小节与分段的那一份，供外部工具读取，也供「导出 → 读回」复核。
//!
//! 既有 PNG / SVG / PDF / MIDI / 文本码 / 简谱出口一个字节都不动——它是**并行**出口。
//!
//! # 中间层唯一，出口分叉
//!
//! 中间层只忠于曲谱，不迎合某一个消费者的口味（播放器要弦的音色来源、外部工具
//! 要音高）。不同的需求从这里再派生出口，而不是塞进一个字段里让另一方失真。
//!
//! # 有损项是显式的
//!
//! 读回不能恢复 `id`（界面身份，按下标重建）与 `lianmei`（编辑期联袂成组关系）。
//! 它们不藏在字段里消失，而是写进 `lossy` 数组、逐项带理由——
//! 对齐 L-034 的往返不变量：有损可以，但不能无声。
//!
//! # 未声明字段是拒绝的
//!
//! 读回是外部 JSON 进入曲谱的入口。记谱数据是用户意图的载体，不是日志：
//! 顶层、题跋、分段、小节、音符、指法任一层出现未声明字段都 `Err`，
//! 不静默丢弃——否则一个拼错的 `hui`/一个消失的字段会让谱子「看起来读成功了」，
//! 实际已经少了音或换了音（`docs/architecture/borrowings.md` 的
//! 「余量区不能搬进记谱数据」）。

use serde::{Deserialize, Serialize};

use crate::jianzi_text::{JianziState, duration_to_beats};
use crate::score_text::{
    SectionMark, TextExportOptions, TextNote, duration_is_exportable, parse_request,
    section_heading,
};

/// 中间层格式版本。结构有不兼容变化时必须加一，读回按版本拒绝。
pub const SCHEMA_VERSION: u32 = 1;

/// 有损字段的固定清单（顺序即稳定输出顺序）。
const LOSSY_FIELDS: [(&str, &str); 2] = [
    (
        "id",
        "界面用的稳定身份，读回时按下标重建（structured-0…），不保证与源曲谱相同",
    ),
    (
        "lianmei",
        "联袂成组关系属于编辑期关系，不进入中间层；每音的指法动作已在 fingering 中保留",
    ),
];

/// 分段标记（挂在音上）。`{}` = 有段无题，不能与「不分段」（缺省）混为一谈。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct SectionOut {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
}

/// 谱面题跋与小节参数。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct Meta {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alias: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tuning: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub annotation: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub postscript: Option<String>,
    pub beats_per_bar: f64,
}

impl Default for Meta {
    fn default() -> Self {
        Self {
            title: None,
            alias: None,
            tuning: None,
            annotation: None,
            postscript: None,
            beats_per_bar: 4.0,
        }
    }
}

/// 音高与节奏（简谱口径）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Pitch {
    #[serde(default)]
    pub number: Option<String>,
    #[serde(default)]
    pub octave: String,
    pub duration: String,
    #[serde(default)]
    pub dotted: bool,
}

/// 中间层里的一个音。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StructuredNote {
    /// 与 notes 数组下标一致（读回时校验，跳号即拒）。
    pub index: usize,
    /// 本段内的第几小节（段首从 1 重计，与文本导出的段内小节线同口径）。
    pub bar: usize,
    /// 所属段号：`0` = 第一个显式段头之前，`1..` = 显式段。
    pub section_ordinal: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub section: Option<SectionOut>,
    pub pitch: Pitch,
    pub fingering: JianziState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lyric: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SectionSummary {
    pub ordinal: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    pub heading: String,
    pub start_note: usize,
    pub end_note: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BarSummary {
    pub section_ordinal: usize,
    pub bar: usize,
    pub start_note: usize,
    pub end_note: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LossyField {
    pub field: String,
    pub reason: String,
}

/// 结构化中间层文档。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StructuredDocument {
    pub schema_version: u32,
    pub meta: Meta,
    #[serde(default)]
    pub lossy: Vec<LossyField>,
    #[serde(default)]
    pub sections: Vec<SectionSummary>,
    #[serde(default)]
    pub bars: Vec<BarSummary>,
    pub notes: Vec<StructuredNote>,
}

/// 读回后的一个音（与前端 `NoteColumn` 同形；`lianmei` 不在其中，已列有损）。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct ParsedNote {
    id: String,
    jianpu_number: Option<String>,
    jianpu_octave: String,
    jianpu_dot: bool,
    duration: String,
    jianzi: JianziState,
    #[serde(skip_serializing_if = "Option::is_none")]
    lyric: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    section: Option<SectionOut>,
}

/// 读回的曲谱：题跋 + 音符。音数、指法、音高节奏三组信息与导出源一致。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct ParsedScore {
    meta: Meta,
    notes: Vec<ParsedNote>,
}

fn nonempty(v: Option<&str>) -> Option<String> {
    v.map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn meta_from(opts: &TextExportOptions) -> Meta {
    Meta {
        title: nonempty(opts.title.as_deref()),
        alias: nonempty(opts.alias.as_deref()),
        tuning: nonempty(opts.tuning.as_deref()),
        annotation: nonempty(opts.annotation.as_deref()),
        postscript: nonempty(opts.postscript.as_deref()),
        beats_per_bar: opts.beats_per_bar.unwrap_or(4.0),
    }
}

/// 排版主体：分段 / 小节口径与 `score_text::format_score` 逐条对齐。
fn build_document(
    notes: &[TextNote],
    opts: &TextExportOptions,
) -> Result<StructuredDocument, String> {
    let beats_per_bar = opts.beats_per_bar.unwrap_or(4.0);
    let mut out_notes = Vec::with_capacity(notes.len());
    let mut sections: Vec<SectionSummary> = Vec::new();
    let mut bars: Vec<BarSummary> = Vec::new();

    let mut acc = 0.0_f64;
    let mut bar = 1usize;
    let mut section_ordinal = 0usize;

    for (index, note) in notes.iter().enumerate() {
        if let Some(section) = &note.section {
            section_ordinal += 1;
            acc = 0.0;
            bar = 1;
            let mark = SectionMark {
                title: section.title.clone(),
            };
            sections.push(SectionSummary {
                ordinal: section_ordinal,
                title: nonempty(section.title.as_deref()),
                heading: section_heading(&mark, section_ordinal),
                start_note: index,
                end_note: index,
            });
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

        match bars.last_mut() {
            Some(last) if last.section_ordinal == section_ordinal && last.bar == bar => {
                last.end_note = index;
            }
            _ => bars.push(BarSummary {
                section_ordinal,
                bar,
                start_note: index,
                end_note: index,
            }),
        }
        if let Some(last) = sections.last_mut()
            && last.ordinal == section_ordinal
        {
            last.end_note = index;
        }

        out_notes.push(StructuredNote {
            index,
            bar,
            section_ordinal,
            section: note.section.as_ref().map(|s| SectionOut {
                title: s.title.clone(),
            }),
            pitch: Pitch {
                number: note.jianpu_number.clone(),
                octave: note.jianpu_octave.clone(),
                duration: note.duration.clone(),
                dotted: note.jianpu_dot,
            },
            fingering: note.jianzi.clone(),
            lyric: note.lyric.clone(),
        });

        acc += beats;
        if acc >= beats_per_bar {
            acc = 0.0;
            bar += 1;
        }
    }

    Ok(StructuredDocument {
        schema_version: SCHEMA_VERSION,
        meta: meta_from(opts),
        lossy: LOSSY_FIELDS
            .iter()
            .map(|(field, reason)| LossyField {
                field: (*field).to_string(),
                reason: (*reason).to_string(),
            })
            .collect(),
        sections,
        bars,
        notes: out_notes,
    })
}

/// 顶层入口：JSON 进、结构化 JSON 出（pretty，便于人读与 diff）。
pub fn format_json(input_json: &str) -> Result<String, String> {
    let (notes, opts) = parse_request(input_json)?;
    let doc = build_document(&notes, &opts)?;
    serde_json::to_string_pretty(&doc).map_err(|e| format!("结构化导出序列化失败：{e}"))
}

/// 读回：结构化 JSON 进、`{meta, notes}` 出（notes 与前端 `NoteColumn` 同形）。
///
/// 未声明字段在任一层出现都报错（各结构体 `deny_unknown_fields`），不静默忽略。
pub fn parse_json(input_json: &str) -> Result<String, String> {
    let doc: StructuredDocument =
        serde_json::from_str(input_json).map_err(|e| format!("结构化曲谱解析失败：{e}"))?;
    if doc.schema_version != SCHEMA_VERSION {
        return Err(format!(
            "结构化曲谱版本不受支持：schemaVersion={}，当前只认 {SCHEMA_VERSION}",
            doc.schema_version
        ));
    }

    let mut notes = Vec::with_capacity(doc.notes.len());
    for (position, note) in doc.notes.iter().enumerate() {
        if note.index != position {
            return Err(format!(
                "第 {} 个音的 index 字段是 {}，应为 {}（下标不能跳号或乱序）",
                position + 1,
                note.index,
                position
            ));
        }
        if !duration_is_exportable(&note.pitch.duration) {
            return Err(format!(
                "第 {} 个音：时值名『{}』不在可导出时值的表里（全 / 二分 / 四分 / 八分 / 十六分）",
                position + 1,
                note.pitch.duration
            ));
        }
        notes.push(ParsedNote {
            id: format!("structured-{position}"),
            jianpu_number: note.pitch.number.clone(),
            jianpu_octave: note.pitch.octave.clone(),
            jianpu_dot: note.pitch.dotted,
            duration: note.pitch.duration.clone(),
            jianzi: note.fingering.clone(),
            lyric: note.lyric.clone(),
            section: note.section.clone(),
        });
    }

    let score = ParsedScore {
        meta: doc.meta,
        notes,
    };
    serde_json::to_string(&score).map_err(|e| format!("结构化读回序列化失败：{e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn full_state() -> JianziState {
        JianziState {
            tone_type: Some("按".to_string()),
            rhythm_mode: None,
            left_finger: Some("大指".to_string()),
            hui: Some("九".to_string()),
            fen: Some("六".to_string()),
            slide: Some("绰".to_string()),
            right_action: Some("勾".to_string()),
            string_number: Some("四".to_string()),
            structure_mark: Some("少息".to_string()),
        }
    }

    fn sample_request() -> Value {
        json!({
            "notes": [
                {
                    "jianpuNumber": "5",
                    "jianpuOctave": "",
                    "duration": "四分",
                    "jianpuDot": false,
                    "lyric": "宫",
                    "jianzi": {"toneType": "散", "rightAction": "乚", "stringNumber": "一"},
                },
                {
                    "jianpuNumber": "6",
                    "jianpuOctave": "·",
                    "duration": "八分",
                    "jianpuDot": true,
                    "lyric": null,
                    "jianzi": full_state(),
                    "section": {"title": "引子"},
                },
                {
                    "jianpuNumber": "1",
                    "jianpuOctave": "··",
                    "duration": "二分",
                    "jianpuDot": false,
                    "jianzi": {"toneType": "泛", "rightAction": "挑", "stringNumber": "七"},
                    "section": {},
                }
            ],
            "options": {
                "title": "测试曲",
                "tuning": "正调 · 1=F",
                "beatsPerBar": 4,
                "alias": "别名",
                "annotation": "解题",
                "postscript": "后记"
            }
        })
    }

    #[test]
    fn roundtrip_preserves_notes_fingering_pitch_and_meta() {
        let exported = format_json(&sample_request().to_string()).unwrap();
        let doc: Value = serde_json::from_str(&exported).unwrap();
        assert_eq!(doc["schemaVersion"], 1);
        assert_eq!(doc["notes"].as_array().unwrap().len(), 3);
        assert_eq!(doc["meta"]["title"], "测试曲");
        assert_eq!(doc["meta"]["beatsPerBar"], 4.0);
        assert_eq!(doc["lossy"].as_array().unwrap().len(), 2);

        let parsed = parse_json(&exported).unwrap();
        let score: Value = serde_json::from_str(&parsed).unwrap();
        assert_eq!(score["meta"], doc["meta"]);
        let src = sample_request();
        let src_notes = src["notes"].as_array().unwrap();
        let parsed_notes = score["notes"].as_array().unwrap();
        assert_eq!(parsed_notes.len(), src_notes.len());
        for (i, (want, got)) in src_notes.iter().zip(parsed_notes).enumerate() {
            assert_eq!(got["id"], format!("structured-{i}"));
            assert_eq!(got["jianpuNumber"], want["jianpuNumber"]);
            assert_eq!(got["jianpuOctave"], want["jianpuOctave"]);
            assert_eq!(got["duration"], want["duration"]);
            assert_eq!(got["jianpuDot"], want["jianpuDot"]);
            // 读回与导出逐字段一致；源里没给的指法字段在导出里以 null 补齐，不丢值。
            assert_eq!(got["jianzi"], doc["notes"][i]["fingering"]);
            for (key, value) in want["jianzi"].as_object().unwrap() {
                assert_eq!(
                    &got["jianzi"][key],
                    value,
                    "第 {} 音的指法字段 {key} 不一致",
                    i + 1
                );
            }
            assert_eq!(got["lyric"], want["lyric"]);
            assert_eq!(
                got.get("section").cloned().unwrap_or(Value::Null),
                want.get("section").cloned().unwrap_or(Value::Null)
            );
        }
    }

    #[test]
    fn untitled_section_stays_an_empty_object() {
        let exported = format_json(&sample_request().to_string()).unwrap();
        let doc: Value = serde_json::from_str(&exported).unwrap();
        assert_eq!(doc["notes"][2]["section"], json!({}));
        let parsed: Value = serde_json::from_str(&parse_json(&exported).unwrap()).unwrap();
        assert_eq!(parsed["notes"][2]["section"], json!({}));
        // 没起段的音不带 section 键
        assert!(parsed["notes"][0].get("section").is_none());
    }

    #[test]
    fn bars_follow_beats_and_reset_at_sections() {
        // 4/4，段内五个四分：前四个属第 1 小节，第五个因 4+1>4 进第 2 小节；
        // 段首把小节号重置为 1。
        let req = json!({
            "notes": [
                {"duration": "四分"}, {"duration": "四分"},
                {"duration": "四分"}, {"duration": "四分"},
                {"duration": "四分"},
                {"duration": "四分", "section": {"title": "入慢"}}
            ],
            "options": {"beatsPerBar": 4}
        });
        let doc: StructuredDocument =
            serde_json::from_str(&format_json(&req.to_string()).unwrap()).unwrap();
        let bars: Vec<usize> = doc.notes.iter().map(|n| n.bar).collect();
        assert_eq!(bars, vec![1, 1, 1, 1, 2, 1]);
        let ords: Vec<usize> = doc.notes.iter().map(|n| n.section_ordinal).collect();
        assert_eq!(ords, vec![0, 0, 0, 0, 0, 1]);
        assert_eq!(
            doc.bars,
            vec![
                BarSummary {
                    section_ordinal: 0,
                    bar: 1,
                    start_note: 0,
                    end_note: 3
                },
                BarSummary {
                    section_ordinal: 0,
                    bar: 2,
                    start_note: 4,
                    end_note: 4
                },
                BarSummary {
                    section_ordinal: 1,
                    bar: 1,
                    start_note: 5,
                    end_note: 5
                },
            ]
        );
        assert_eq!(
            doc.sections,
            vec![SectionSummary {
                ordinal: 1,
                title: Some("入慢".to_string()),
                heading: "一、入慢".to_string(),
                start_note: 5,
                end_note: 5,
            }]
        );
    }

    #[test]
    fn dotted_duration_uses_one_and_a_half_beats() {
        // 附点二分 = 3 拍；接一个四分正好 4 拍满小节 → 之后的四分进第 2 小节。
        let req = json!({
            "notes": [
                {"duration": "二分", "jianpuDot": true},
                {"duration": "四分"}, {"duration": "四分"}, {"duration": "四分"}, {"duration": "四分"}
            ],
            "options": {"beatsPerBar": 4}
        });
        let doc: StructuredDocument =
            serde_json::from_str(&format_json(&req.to_string()).unwrap()).unwrap();
        assert_eq!(
            doc.notes.iter().map(|n| n.bar).collect::<Vec<_>>(),
            vec![1, 1, 2, 2, 2]
        );
    }

    #[test]
    fn unknown_duration_is_rejected_with_index() {
        let req = json!({
            "notes": [{"duration": "四分"}, {"duration": "三十二分"}],
            "options": {}
        });
        let err = format_json(&req.to_string()).unwrap_err();
        assert!(err.starts_with("第 2 个音：时值名『三十二分』"), "{err}");
    }

    #[test]
    fn unsupported_schema_version_is_rejected() {
        let mut doc: Value =
            serde_json::from_str(&format_json(&sample_request().to_string()).unwrap()).unwrap();
        doc["schemaVersion"] = json!(2);
        let err = parse_json(&doc.to_string()).unwrap_err();
        assert!(err.contains("schemaVersion=2"), "{err}");
    }

    #[test]
    fn index_mismatch_is_rejected() {
        let mut doc: Value =
            serde_json::from_str(&format_json(&sample_request().to_string()).unwrap()).unwrap();
        doc["notes"][1]["index"] = json!(9);
        let err = parse_json(&doc.to_string()).unwrap_err();
        assert!(err.contains("第 2 个音的 index 字段是 9"), "{err}");
    }

    #[test]
    fn unknown_fields_are_rejected_at_every_level() {
        let cases: [(&str, &[&str], &str); 9] = [
            ("顶层", &[], "mysteryTop"),
            ("meta", &["meta"], "composer"),
            ("lossy", &["lossy", "0"], "mysteryLossy"),
            ("sections", &["sections", "0"], "mysterySection"),
            ("bars", &["bars", "0"], "mysteryBar"),
            ("note", &["notes", "0"], "mysteryNote"),
            (
                "note.section",
                &["notes", "1", "section"],
                "mysterySectionOut",
            ),
            ("note.pitch", &["notes", "0", "pitch"], "spelling"),
            (
                "note.fingering",
                &["notes", "0", "fingering"],
                "mysteryFinger",
            ),
        ];
        let base: Value =
            serde_json::from_str(&format_json(&sample_request().to_string()).unwrap()).unwrap();
        for (label, path, key) in cases {
            let mut doc = base.clone();
            let mut target = &mut doc;
            for segment in path {
                target = match segment.parse::<usize>() {
                    Ok(index) => &mut target[index],
                    Err(_) => &mut target[*segment],
                };
            }
            target
                .as_object_mut()
                .unwrap()
                .insert(key.to_string(), json!("未声明"));
            let err = match parse_json(&doc.to_string()) {
                Ok(_) => panic!("{label} 带未声明字段 {key} 应当被拒绝，实际读回成功"),
                Err(err) => err,
            };
            assert!(
                err.starts_with("结构化曲谱解析失败：")
                    && err.contains("unknown field")
                    && err.contains(key),
                "{label} 带未声明字段 {key} 应当被拒绝，实际：{err}"
            );
        }
    }

    #[test]
    fn lossy_list_is_explicit_and_nonempty() {
        let doc: StructuredDocument =
            serde_json::from_str(&format_json(&sample_request().to_string()).unwrap()).unwrap();
        let fields: Vec<&str> = doc.lossy.iter().map(|l| l.field.as_str()).collect();
        assert_eq!(fields, vec!["id", "lianmei"]);
        assert!(doc.lossy.iter().all(|l| !l.reason.trim().is_empty()));
    }

    #[test]
    fn empty_score_roundtrips() {
        let exported = format_json(&json!({"notes": []}).to_string()).unwrap();
        let doc: StructuredDocument = serde_json::from_str(&exported).unwrap();
        assert!(doc.notes.is_empty());
        assert!(doc.bars.is_empty());
        assert!(doc.sections.is_empty());
        assert_eq!(doc.meta.beats_per_bar, 4.0);
        let parsed: Value = serde_json::from_str(&parse_json(&exported).unwrap()).unwrap();
        assert_eq!(parsed["notes"], json!([]));
    }
}
