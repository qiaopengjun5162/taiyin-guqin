//! MusicXML 适配器（输入层「外来谱」入口之一）。
//!
//! ## 为什么只产绝对音高
//!
//! 减字谱记的是**动作**（哪根弦、第几徽、哪个手指、怎么弹），五线谱记的是**音高**。
//! 把五线谱转成减字谱分三段：
//!
//! 1. **适配器**（本模块）：MusicXML → 绝对音高序列 + 时值 + 对齐下标 + `issues`；
//! 2. **归位**（`notation.rs`）：绝对音高 → 1=F 简谱网格，表示不了的音进 `issues`；
//! 3. **编排**（`jianpu.rs`）：简谱 → 候选减字与整句指法路径。
//!
//! 本模块只做第 1 段，**不做移调、不做落地、不做 IO/DOM/网络**。
//!
//! ## 两类失败必须分开
//!
//! - **结构性不支持**（多声部 / 连音 / 反复 / `<backup>` / 和弦 / 装饰音 / 移调乐器 /
//!   移调谱号八度移位 / 时值缺失、未声明 `<divisions>` 或时值不可表达）：整份拒绝，返回 `fatal`，
//!   **不产半截谱**——半截谱比没有更危险。
//! - **单个音表示不了**（半音 / 超八度）：由归位段逐条进 `issues`，不阻塞其余音。
//!
//! 首期只接受单 `<part>`、单 voice / staff 的最小子集；遇到不支持结构一律显式拒绝。

use std::collections::BTreeSet;

use quick_xml::Reader;
use quick_xml::events::Event;
use serde::{Deserialize, Serialize};

/// 解析失败（XML 结构本身读不了）。
pub const E_MUSICXML_PARSE: &str = "E_MUSICXML_PARSE";
/// 语义不支持（结构读得了，但这份谱超出首期能力）。
pub const E_MUSICXML_UNSUPPORTED: &str = "E_MUSICXML_UNSUPPORTED";

/// 事件类型：音符或休止。休止也占一个位置，用来守住与原谱的下标对齐。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ImportEventKind {
    Note,
    Rest,
}

/// 一个按原谱顺序排列的事件。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportEvent {
    pub kind: ImportEventKind,
    /// MIDI 音高；休止为 `None`。
    pub midi: Option<i32>,
    /// 时值，单位 1/8 拍。
    pub duration_units: u32,
    /// 在 `events` 里的下标。
    pub source_index: usize,
    /// 第几小节（从 1 起）。
    pub measure: usize,
    /// 小节内第几个音（从 0 起）。
    pub measure_index: usize,
    /// 原谱升降号，原样保留给 UI 展示。
    pub alter: i8,
}

/// 语义拒绝：整份不产谱。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReject {
    pub code: String,
    pub reason: String,
    pub message: String,
    pub location: Option<String>,
}

/// 非致命提示（如三连音舍入）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportWarning {
    pub source_index: usize,
    pub original: String,
    pub rounded: String,
    pub kind: String,
}

/// 适配器输出（成功时）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub fifths: i8,
    pub time_signature: Option<String>,
    pub divisions: u32,
    pub events: Vec<ImportEvent>,
    pub fatal: Option<ImportReject>,
    pub warnings: Vec<ImportWarning>,
}

/// 解析成功后的完整结果（含给归位段的 pitches）。
#[derive(Debug, Clone, PartialEq)]
pub struct ParsedMusicXml {
    pub result: ImportResult,
    pub pitches: Vec<i32>,
    pub pitches_to_source: Vec<usize>,
}

#[derive(Debug, Default, Clone)]
struct NoteBuf {
    is_rest: bool,
    step: Option<char>,
    alter: i8,
    octave: Option<i32>,
    duration: Option<u32>,
    voice: Option<String>,
    staff: Option<String>,
    chord: bool,
    grace: bool,
    tie: bool,
}

#[derive(Default)]
struct Ctx {
    fifths: i8,
    key_seen: Option<i8>,
    beats: Option<u32>,
    beat_type: Option<u32>,
    time_signature: Option<String>,
    time_seen: Option<String>,
    in_time: bool,
    divisions: u32,
    events: Vec<ImportEvent>,
    warnings: Vec<ImportWarning>,
    fatal: Option<ImportReject>,
    part_count: usize,
    measure: usize,
    measure_index: usize,
    stack: Vec<String>,
    text: String,
    note: NoteBuf,
    in_note: bool,
    in_pitch: bool,
    in_key: bool,
    key_has_fifths: bool,
    voices: BTreeSet<String>,
    staves: BTreeSet<String>,
    started: bool,
}

fn local_name(name: &str) -> String {
    name.rsplit(':').next().unwrap_or("").to_string()
}

fn parse_alter(text: &str) -> Result<i8, (&'static str, String)> {
    let value: f64 = text.parse().map_err(|_| {
        (
            "invalid_alter",
            format!("升降号 <alter>「{text}」不是数字，无法确定音高 —— 不按自然音（0）猜"),
        )
    })?;
    if !value.is_finite() {
        return Err((
            "invalid_alter",
            format!("升降号 <alter>「{text}」不是有限数，无法确定音高 —— 不按自然音（0）猜"),
        ));
    }
    if value.fract() != 0.0 {
        return Err((
            "unsupported_alter",
            format!(
                "升降号 <alter>{text} 不是整数半音（微分音），无法用十二平均律 MIDI 表达 —— 不按自然音（0）还原"
            ),
        ));
    }
    if value < f64::from(i8::MIN) || value > f64::from(i8::MAX) {
        return Err((
            "invalid_alter",
            format!("升降号 <alter>「{text}」超出可表示范围，无法确定音高"),
        ));
    }
    Ok(value as i8)
}

fn parse_time_part(label: &str, text: &str) -> Result<u32, (&'static str, String)> {
    match text.parse::<u32>() {
        Ok(value) if value > 0 => Ok(value),
        _ => Err((
            "invalid_time_signature",
            format!(
                "拍号 <{label}>「{text}」不是正整数，无法确定拍号 —— 不按 4/4 猜、不取最后一个拍号，请改写后重导"
            ),
        )),
    }
}

fn semitone(step: char) -> Option<i32> {
    match step {
        'C' => Some(0),
        'D' => Some(2),
        'E' => Some(4),
        'F' => Some(5),
        'G' => Some(7),
        'A' => Some(9),
        'B' => Some(11),
        _ => None,
    }
}

impl Ctx {
    fn reject(&mut self, reason: &str, message: impl Into<String>) {
        if self.fatal.is_none() {
            let location = if self.measure > 0 {
                Some(format!("measure {}", self.measure))
            } else {
                None
            };
            self.fatal = Some(ImportReject {
                code: E_MUSICXML_UNSUPPORTED.to_string(),
                reason: reason.to_string(),
                message: message.into(),
                location,
            });
        }
    }

    fn start(&mut self, name: &str) {
        self.text.clear();
        match name {
            "score-partwise" => {
                self.started = true;
            }
            "part" => {
                self.part_count += 1;
                if self.part_count > 1 {
                    self.reject("multiple_parts", "首期只支持单声部（一个 <part>）的谱");
                }
            }
            "key" => {
                self.in_key = true;
                self.key_has_fifths = false;
            }
            "key-step" | "key-alter" => self.reject(
                "non_traditional_key",
                "非传统调号（<key-step>/<key-alter>）首期不支持 —— 不按无升降号猜调",
            ),
            "time" => {
                if self.in_time {
                    self.reject(
                        "unsupported_time_signature",
                        "交替拍号（嵌套 <time> / <interchangeable>）首期不支持 —— 不取最后一个拍号读入，请改写后重导",
                    );
                }
                self.in_time = true;
                self.beats = None;
                self.beat_type = None;
            }
            "senza-misura" => self.reject(
                "unsupported_time_signature",
                "散拍/无固定拍（<senza-misura/>）首期不支持 —— 不按 4/4 猜拍号，请改写后重导",
            ),
            "measure" => {
                self.measure += 1;
                self.measure_index = 0;
            }
            "note" => {
                self.in_note = true;
                self.note = NoteBuf::default();
            }
            "pitch" => self.in_pitch = true,
            "rest" => self.note.is_rest = true,
            "chord" => self.note.chord = true,
            "grace" => self.note.grace = true,
            "tie" | "tied" => self.note.tie = true,
            "backup" | "forward" => self.reject(
                "backup_forward",
                "<backup>/<forward> 表示多声部时间轴，首期不支持",
            ),
            "repeat" => self.reject("repeat_or_jump", "反复记号（<repeat>）首期不支持"),
            "ending" => self.reject("repeat_or_jump", "反复结尾记号（<ending>）首期不支持"),
            "segno" => self.reject("repeat_or_jump", "跳转记号（<segno>）首期不支持"),
            "coda" => self.reject("repeat_or_jump", "跳转记号（<coda>）首期不支持"),
            "octave-shift" => self.reject(
                "octave_shift",
                "八度移位记号（<octave-shift>）首期不支持 —— 不按未移位音高静默读入，请改写后重导",
            ),
            "cue" => self.reject(
                "cue_note",
                "提示音符（<cue>）首期不支持 —— 不当作正常发声音符读入",
            ),
            "multiple-rest" => self.reject(
                "multiple_rest",
                "多小节休止（<multiple-rest>）首期不支持 —— 不把多小节休止压成一小节读入，请展开后重导",
            ),
            "measure-repeat" => self.reject(
                "measure_repeat",
                "小节重复（<measure-repeat>）首期不支持 —— 不按单小节读入，请展开重复小节后重导",
            ),
            "beat-repeat" => self.reject(
                "beat_repeat",
                "拍重复（<beat-repeat>）首期不支持 —— 不按单拍读入，请展开重复拍后重导",
            ),
            "slash" => self.reject(
                "slash_notation",
                "斜线节奏记谱（<slash>）首期不支持 —— 没有具体音高，不猜测读入，请改写后重导",
            ),
            "transpose" => self.reject(
                "transposing_instrument",
                "移调乐器（<transpose>）首期不支持",
            ),
            _ => {}
        }
        self.stack.push(name.to_string());
    }

    fn sound_is_navigation(attrs: &[(String, String)]) -> bool {
        attrs.iter().any(|(k, v)| {
            matches!(
                k.as_str(),
                "dacapo" | "dalsegno" | "forward-repeat" | "tocoda" | "fine" | "segno" | "coda"
            ) && v != "no"
        })
    }

    fn end(&mut self, name: &str) {
        let text = self.text.trim().to_string();
        match name {
            "divisions" => match text.parse::<u32>() {
                Ok(value) if value > 0 => self.divisions = value,
                Ok(_) => self.reject(
                    "invalid_divisions",
                    "<divisions> 必须为正整数（实际为 0），无法折算时值 —— 不沿用旧值、不按默认 1 猜，请补全后重导",
                ),
                Err(_) => self.reject(
                    "invalid_divisions",
                    format!(
                        "<divisions>「{text}」不是正整数，无法折算时值 —— 不沿用旧值、不按默认 1 猜，请补全后重导"
                    ),
                ),
            },
            "fifths" => match text.parse::<i8>() {
                Ok(value) => {
                    self.key_has_fifths = true;
                    if let Some(prev) = self.key_seen {
                        if prev != value {
                            self.reject("key_change", "调号中途变化首期不支持");
                        }
                    } else {
                        self.key_seen = Some(value);
                        self.fifths = value;
                    }
                }
                Err(_) => self.reject(
                    "invalid_key_signature",
                    format!(
                        "调号 <fifths>「{text}」不是整数，无法确定调号 —— 不按 C 大调（0）猜，请补全后重导"
                    ),
                ),
            },
            "key" => {
                if self.in_key && !self.key_has_fifths {
                    self.reject(
                        "missing_fifths",
                        "调号 <key> 缺少 <fifths>，无法确定调号 —— 不按 C 大调（0）猜，请补全后重导",
                    );
                }
                self.in_key = false;
            }
            "beats" => match parse_time_part("beats", &text) {
                Ok(_) if self.beats.is_some() => self.reject(
                    "unsupported_time_signature",
                    "拍号 <time> 含多个 <beats>（交替拍号）首期不支持 —— 不取最后一个拍号读入，请改写后重导",
                ),
                Ok(value) => self.beats = Some(value),
                Err((reason, message)) => self.reject(reason, message),
            },
            "beat-type" => match parse_time_part("beat-type", &text) {
                Ok(_) if self.beat_type.is_some() => self.reject(
                    "unsupported_time_signature",
                    "拍号 <time> 含多个 <beat-type>（交替拍号）首期不支持 —— 不取最后一个拍号读入，请改写后重导",
                ),
                Ok(value) => self.beat_type = Some(value),
                Err((reason, message)) => self.reject(reason, message),
            },
            "time" => {
                match (self.beats.take(), self.beat_type.take()) {
                    (Some(beats), Some(beat_type)) => {
                        let signature = format!("{beats}/{beat_type}");
                        if let Some(seen) = &self.time_seen {
                            if seen != &signature {
                                self.reject("time_change", "拍号中途变化首期不支持");
                            }
                        } else {
                            self.time_seen = Some(signature.clone());
                            self.time_signature = Some(signature);
                        }
                    }
                    _ => self.reject(
                        "missing_time_signature",
                        "拍号 <time> 缺少 <beats> 或 <beat-type>，无法确定拍号 —— 不按 4/4 猜，请补全后重导",
                    ),
                }
                self.in_time = false;
            }
            "staves" => match text.parse::<u32>() {
                Ok(1) => {}
                Ok(value) if value > 1 => self.reject(
                    "multiple_staves",
                    format!("谱面声明 <staves>{value}</staves>（多谱表），首期只支持单谱表"),
                ),
                _ => self.reject(
                    "invalid_staves",
                    format!(
                        "<staves>「{text}」不是正整数，无法确定谱表数 —— 不按 1 猜，请改写后重导"
                    ),
                ),
            },
            "step" => match text.as_str() {
                "C" | "D" | "E" | "F" | "G" | "A" | "B" => {
                    self.note.step = text.chars().next();
                }
                _ => self.reject(
                    "invalid_step",
                    format!(
                        "音名 <step>「{text}」不是单个大写音名 C/D/E/F/G/A/B 之一，无法确定音高 —— 不按首字母猜，请改写后重导"
                    ),
                ),
            },
            "alter" => match parse_alter(&text) {
                Ok(value) => self.note.alter = value,
                Err((reason, message)) => self.reject(reason, message),
            },
            "octave" => match text.parse::<i32>() {
                Ok(value) => self.note.octave = Some(value),
                Err(_) => self.reject(
                    "invalid_octave",
                    format!(
                        "八度 <octave>「{text}」不是整数，无法确定音高 —— 不按 4 猜，请改写后重导"
                    ),
                ),
            },
            "clef-octave-change" => match text.parse::<i32>() {
                Ok(0) => {}
                Ok(_) => self.reject(
                    "clef_octave_change",
                    format!(
                        "移调谱号八度移位（<clef-octave-change>{text}</clef-octave-change>）首期不支持 —— 不按未移位音高静默读入，请改写后重导"
                    ),
                ),
                Err(_) => self.reject(
                    "invalid_clef_octave_change",
                    format!(
                        "移调谱号八度移位 <clef-octave-change>「{text}」不是整数，无法确定发声音高 —— 不按 0（不移位）猜，请改写后重导"
                    ),
                ),
            },
            "duration" => match text.parse::<u32>() {
                Ok(value) => self.note.duration = Some(value),
                Err(_) => self.reject(
                    "invalid_duration",
                    format!(
                        "时值 <duration>「{text}」不是非负整数，无法折算时值 —— 不按缺失处理、不按四分默认补，请改写后重导"
                    ),
                ),
            },
            "voice" => {
                if !text.is_empty() {
                    self.voices.insert(text.clone());
                    self.note.voice = Some(text.clone());
                }
            }
            "staff" => {
                if !text.is_empty() {
                    self.staves.insert(text.clone());
                    self.note.staff = Some(text.clone());
                }
            }
            "note" => self.finish_note(),
            _ => {}
        }
        self.stack.pop();
        self.text.clear();
    }

    fn duration_units(&mut self, duration: u32, source_index: usize) -> u32 {
        let divisions = self.divisions.max(1);
        let raw = duration as f64 * 8.0 / divisions as f64;
        let rounded = raw.round().max(0.0) as u32;
        if (raw - rounded as f64).abs() > 1e-9 {
            self.warnings.push(ImportWarning {
                source_index,
                original: format!("{duration}/{divisions}"),
                rounded: rounded.to_string(),
                kind: "RoundingWarning".to_string(),
            });
        }
        rounded
    }

    fn finish_note(&mut self) {
        if !self.in_note {
            return;
        }
        let note = std::mem::take(&mut self.note);
        self.in_note = false;
        self.in_pitch = false;
        if note.chord {
            self.reject("chord", "和弦（<chord>）首期不支持");
        }
        if note.grace {
            self.reject("grace_note", "装饰音（<grace>）首期不支持");
        }
        if note.tie {
            self.reject("tie", "连音线（<tie>/<tied>）首期整份拒绝，不合并时值");
        }
        let midi = if note.is_rest {
            None
        } else {
            match (note.step.and_then(semitone), note.octave) {
                (Some(step), Some(octave)) => {
                    let midi = octave
                        .checked_add(1)
                        .and_then(|value| value.checked_mul(12))
                        .and_then(|value| value.checked_add(step))
                        .and_then(|value| value.checked_add(i32::from(note.alter)));
                    match midi {
                        Some(value) if (0..=127).contains(&value) => Some(value),
                        Some(value) => {
                            self.reject(
                                "pitch_out_of_range",
                                format!(
                                    "音高 octave={octave} 折算为 MIDI {value}，超出 0–127 —— 不截断到边界音，请改写后重导"
                                ),
                            );
                            None
                        }
                        None => {
                            self.reject(
                                "pitch_out_of_range",
                                format!(
                                    "音高 octave={octave} 超出可表示范围，无法落在 MIDI 0–127 —— 不截断到边界音，请改写后重导"
                                ),
                            );
                            None
                        }
                    }
                }
                _ => {
                    self.reject("missing_pitch", "音符缺少 step/octave，无法确定音高");
                    None
                }
            }
        };
        let source_index = self.events.len();
        let duration_units = match note.duration {
            Some(_) if self.divisions == 0 => {
                self.reject(
                    "missing_divisions",
                    "音符有 <duration> 但谱面未声明 <divisions>，无法折算时值 —— 不按默认 1 猜，请补全后重导",
                );
                0
            }
            Some(duration) => {
                let units = self.duration_units(duration, source_index);
                if crate::jianpu_parse::duration_for_units(units).is_none() {
                    let divisions = self.divisions.max(1);
                    self.reject(
                        "unsupported_duration",
                        format!(
                            "时值 {duration}/{divisions} 折算为 {units} 个 1/8 拍，无法用单一传统时值（全/二分/四分/八分/十六分，含附点）表达 —— 不吸附成邻值时值，请改写后重导"
                        ),
                    );
                }
                units
            }
            None => {
                self.reject(
                    "missing_duration",
                    "音符/休止缺少 <duration>，无法确定时值 —— 不按四分音符默认补，请补全后重导",
                );
                0
            }
        };
        self.events.push(ImportEvent {
            kind: if note.is_rest {
                ImportEventKind::Rest
            } else {
                ImportEventKind::Note
            },
            midi,
            duration_units,
            source_index,
            measure: self.measure.max(1),
            measure_index: self.measure_index,
            alter: note.alter,
        });
        self.measure_index += 1;
    }

    fn finish(mut self) -> Result<ParsedMusicXml, ImportReject> {
        if self.part_count == 0 {
            self.reject("missing_part", "没有找到 <part>");
        }
        if self.voices.len() > 1 {
            self.reject("multiple_voices", "同一 part 有多个 <voice>，首期不支持");
        }
        if self.staves.len() > 1 {
            self.reject("multiple_staves", "同一 part 有多个 <staff>，首期不支持");
        }
        if let Some(fatal) = self.fatal {
            return Err(fatal);
        }
        let pitches: Vec<i32> = self.events.iter().filter_map(|event| event.midi).collect();
        let pitches_to_source: Vec<usize> = self
            .events
            .iter()
            .filter(|event| event.kind == ImportEventKind::Note)
            .map(|event| event.source_index)
            .collect();
        Ok(ParsedMusicXml {
            result: ImportResult {
                fifths: self.fifths,
                time_signature: self.time_signature,
                divisions: self.divisions,
                events: self.events,
                fatal: None,
                warnings: self.warnings,
            },
            pitches,
            pitches_to_source,
        })
    }
}

fn attr_pairs(e: &quick_xml::events::BytesStart<'_>) -> Vec<(String, String)> {
    e.attributes()
        .flatten()
        .map(|attr| {
            (
                attr.key.as_ref().to_string(),
                attr.value.as_ref().to_string(),
            )
        })
        .collect()
}

#[derive(Deserialize)]
struct ImportRequest {
    source: String,
}

/// WASM/HTTP 统一入口：`{"source":"<MusicXML 文本>"}`。
pub fn import_request_json(input_json: &str) -> String {
    match serde_json::from_str::<ImportRequest>(input_json) {
        Ok(request) => import_json(&request.source),
        Err(error) => {
            let payload = serde_json::json!({
                "ok": false,
                "error": {
                    "code": E_MUSICXML_PARSE,
                    "message": format!("请求体解析失败：{error}")
                }
            });
            serde_json::to_string(&payload).unwrap_or_else(|_| "{\"ok\":false}".to_string())
        }
    }
}

/// 解析 MusicXML 文本。错误一律转成结构化 JSON，不 panic。
pub fn import_json(source: &str) -> String {
    let mut reader = Reader::from_str(source);
    reader.config_mut().trim_text(true);
    let mut ctx = Ctx::default();
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let name = local_name(e.name().as_ref());
                if name == "sound" && Ctx::sound_is_navigation(&attr_pairs(&e)) {
                    ctx.reject("repeat_or_jump", "D.C./D.S. 等导航记号首期不支持");
                }
                ctx.start(&name);
            }
            Ok(Event::Empty(e)) => {
                let name = local_name(e.name().as_ref());
                match name.as_str() {
                    "sound" => {
                        if Ctx::sound_is_navigation(&attr_pairs(&e)) {
                            ctx.reject("repeat_or_jump", "D.C./D.S. 等导航记号首期不支持");
                        }
                    }
                    "key" | "fifths" | "key-step" | "key-alter" | "alter" | "divisions"
                    | "step" | "octave" | "duration" | "time" | "beats" | "beat-type"
                    | "staves" | "clef-octave-change" => {
                        ctx.start(&name);
                        ctx.end(&name);
                    }
                    _ => {
                        ctx.text.clear();
                        ctx.start(&name);
                        // Empty 没有 End，这里立刻收尾：只处理自身语义，不建栈。
                        ctx.stack.pop();
                        if name == "note" {
                            ctx.finish_note();
                        }
                    }
                }
            }
            Ok(Event::Text(e)) => ctx.text.push_str(e.as_ref()),
            Ok(Event::CData(e)) => ctx.text.push_str(e.as_ref()),
            Ok(Event::End(e)) => {
                let name = local_name(e.name().as_ref());
                ctx.end(&name);
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(error) => {
                let payload = serde_json::json!({
                    "ok": false,
                    "error": {
                        "code": E_MUSICXML_PARSE,
                        "message": format!("MusicXML 解析失败：{error}")
                    }
                });
                return serde_json::to_string(&payload)
                    .unwrap_or_else(|_| "{\"ok\":false}".to_string());
            }
        }
    }
    if !ctx.stack.is_empty() {
        let payload = serde_json::json!({
            "ok": false,
            "error": { "code": E_MUSICXML_PARSE, "message": "XML 提前结束：仍有未闭合元素" }
        });
        return serde_json::to_string(&payload).unwrap_or_else(|_| "{\"ok\":false}".to_string());
    }
    if !ctx.started {
        let payload = serde_json::json!({
            "ok": false,
            "error": { "code": E_MUSICXML_PARSE, "message": "根元素不是 <score-partwise>" }
        });
        return serde_json::to_string(&payload).unwrap_or_else(|_| "{\"ok\":false}".to_string());
    }
    match ctx.finish() {
        Ok(parsed) => {
            let payload = serde_json::json!({
                "ok": true,
                "fifths": parsed.result.fifths,
                "timeSignature": parsed.result.time_signature,
                "divisions": parsed.result.divisions,
                "events": parsed.result.events,
                "pitches": parsed.pitches,
                "pitchesToSource": parsed.pitches_to_source,
                "fatal": null,
                "warnings": parsed.result.warnings,
            });
            serde_json::to_string(&payload).unwrap_or_else(|_| "{\"ok\":false}".to_string())
        }
        Err(fatal) => {
            let payload = serde_json::json!({
                "ok": false,
                "fatal": {
                    "code": fatal.code,
                    "reason": fatal.reason,
                    "message": fatal.message,
                    "location": fatal.location,
                }
            });
            serde_json::to_string(&payload).unwrap_or_else(|_| "{\"ok\":false}".to_string())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn score(body: &str) -> String {
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <part-list><score-part id="P1"><part-name>qin</part-name></score-part></part-list>
  <part id="P1">{body}</part>
</score-partwise>"#
        )
    }

    fn measure(body: &str) -> String {
        let body = if body.contains("<divisions>") {
            body.to_string()
        } else if body.contains("<attributes>") {
            body.replacen("<attributes>", "<attributes><divisions>8</divisions>", 1)
        } else {
            format!("<attributes><divisions>8</divisions></attributes>{body}")
        };
        format!(r#"<measure number="1">{body}</measure>"#)
    }

    fn note(step: &str, octave: i32, duration: u32, extra: &str) -> String {
        format!(
            concat!(
                r#"<note><pitch><step>{step}</step>{extra}"#,
                r#"<octave>{octave}</octave></pitch>"#,
                r#"<duration>{duration}</duration><type>quarter</type></note>"#
            ),
            step = step,
            extra = extra,
            octave = octave,
            duration = duration
        )
    }

    fn parse(body: &str) -> serde_json::Value {
        serde_json::from_str(&import_json(&score(body))).expect("输出应为 JSON")
    }

    fn reason_of(body: &str) -> String {
        let value = parse(body);
        assert_eq!(value["ok"], false, "应整份拒绝：{}", value);
        value["fatal"]["reason"].as_str().unwrap_or("").to_string()
    }

    #[test]
    fn parses_notes_rests_and_pitches_to_source() {
        let body = measure(&format!(
            concat!(
                "<attributes><divisions>8</divisions><key><fifths>-1</fifths></key>",
                "<time><beats>4</beats><beat-type>4</beat-type></time></attributes>",
                "{}{}{}"
            ),
            note("C", 4, 8, ""),
            "<note><rest/><duration>4</duration></note>",
            note("D", 4, 2, "<alter>1</alter>"),
        ));
        let value = parse(&body);
        assert_eq!(value["ok"], true);
        assert_eq!(value["fifths"], -1);
        assert_eq!(value["timeSignature"], "4/4");
        assert_eq!(value["divisions"], 8);
        assert_eq!(value["events"].as_array().unwrap().len(), 3);
        assert_eq!(value["events"][0]["midi"], 60);
        assert_eq!(value["events"][0]["durationUnits"], 8);
        assert_eq!(value["events"][1]["kind"], "Rest");
        assert_eq!(value["events"][1]["midi"], serde_json::Value::Null);
        assert_eq!(value["events"][2]["midi"], 63);
        assert_eq!(value["pitches"], serde_json::json!([60, 63]));
        assert_eq!(value["pitchesToSource"], serde_json::json!([0, 2]));
        assert_eq!(value["warnings"].as_array().unwrap().len(), 0);
    }

    #[test]
    fn rounds_non_integer_durations_with_warning() {
        let body = measure(&format!(
            "<attributes><divisions>3</divisions></attributes>{}",
            note("C", 4, 1, "")
        ));
        let value = parse(&body);
        assert_eq!(value["ok"], true);
        assert_eq!(value["events"][0]["durationUnits"], 3);
        let warnings = value["warnings"].as_array().unwrap();
        assert_eq!(warnings.len(), 1);
        assert_eq!(warnings[0]["kind"], "RoundingWarning");
        assert_eq!(warnings[0]["sourceIndex"], 0);
    }

    #[test]
    fn missing_duration_is_rejected_not_defaulted_to_quarter() {
        let value = parse(&measure(concat!(
            "<attributes><divisions>8</divisions></attributes>",
            "<note><pitch><step>C</step><octave>4</octave></pitch><type>quarter</type></note>"
        )));
        assert_eq!(value["ok"], false, "缺 duration 该整份拒绝：{value}");
        assert_eq!(value["fatal"]["reason"], "missing_duration");
        assert_eq!(value["fatal"]["location"], "measure 1");
        let message = value["fatal"]["message"].as_str().unwrap_or("");
        assert!(
            message.contains("<duration>"),
            "拒绝要说清缺什么：{message}"
        );
        assert!(
            message.contains("不按四分"),
            "要说明不会默认补四分：{message}"
        );

        let rest = parse(&measure(
            "<attributes><divisions>8</divisions></attributes><note><rest/><type>quarter</type></note>",
        ));
        assert_eq!(rest["ok"], false, "没有时值的休止不能凭空占一拍：{rest}");
        assert_eq!(rest["fatal"]["reason"], "missing_duration");
    }

    #[test]
    fn unsupported_duration_units_are_rejected_not_defaulted_to_quarter() {
        for (duration, units) in [(0, 0), (1, 1), (5, 5), (48, 48)] {
            let value = parse(&measure(&format!(
                "<attributes><divisions>8</divisions></attributes>{}",
                note("C", 4, duration, "")
            )));
            assert_eq!(value["ok"], false, "duration={duration} 该被拒：{value}");
            assert_eq!(value["fatal"]["reason"], "unsupported_duration");
            assert_eq!(value["fatal"]["location"], "measure 1");
            let message = value["fatal"]["message"].as_str().unwrap_or("");
            assert!(
                message.contains(&format!("{units} 个 1/8 拍")),
                "拒绝要把折算后的单位数说给人看：{message}"
            );
        }

        let rounded = parse(&measure(&format!(
            "<attributes><divisions>3</divisions></attributes>{}",
            note("C", 4, 2, "")
        )));
        assert_eq!(
            rounded["ok"], false,
            "5.333 舍入成 5 仍落不进时值表，不能吸附成 4 或 6：{rounded}"
        );
        assert_eq!(rounded["fatal"]["reason"], "unsupported_duration");
        assert!(
            rounded["fatal"]["message"]
                .as_str()
                .unwrap_or("")
                .contains("5 个 1/8 拍")
        );
    }

    #[test]
    fn missing_divisions_is_rejected_not_guessed_as_one() {
        let value: serde_json::Value = serde_json::from_str(&import_json(&score(
            r#"<measure number="1"><note><pitch><step>C</step><octave>4</octave></pitch><duration>8</duration></note></measure>"#,
        )))
        .unwrap();
        assert_eq!(
            value["ok"], false,
            "未声明 divisions 不该按 1 折算：{value}"
        );
        assert_eq!(value["fatal"]["reason"], "missing_divisions");
        assert!(
            value["fatal"]["message"]
                .as_str()
                .unwrap_or("")
                .contains("<divisions>")
        );
    }

    #[test]
    fn every_supported_single_note_duration_is_accepted() {
        let mut body = String::from("<attributes><divisions>8</divisions></attributes>");
        for units in [2, 3, 4, 6, 8, 12, 16, 24, 32] {
            body.push_str(&note("C", 4, units, ""));
        }
        let value = parse(&measure(&body));
        assert_eq!(value["ok"], true, "九个可表达时值都该读进来：{value}");
        let got: Vec<u64> = value["events"]
            .as_array()
            .unwrap()
            .iter()
            .map(|event| event["durationUnits"].as_u64().unwrap())
            .collect();
        assert_eq!(got, vec![2, 3, 4, 6, 8, 12, 16, 24, 32]);
    }

    #[test]
    fn alter_accepts_integral_decimals_and_rejects_fractional_or_malformed() {
        let integral = parse(&measure(&format!(
            "<attributes><divisions>8</divisions></attributes>{}",
            note("C", 4, 8, "<alter>-1.0</alter>")
        )));
        assert_eq!(
            integral["ok"], true,
            "整数小数 -1.0 应读成 -1，而不是静默回落成自然音：{integral}"
        );
        assert_eq!(integral["events"][0]["alter"], -1);
        assert_eq!(integral["events"][0]["midi"], 59);

        let fractional = parse(&measure(&format!(
            "<attributes><divisions>8</divisions></attributes>{}",
            note("C", 4, 8, "<alter>0.5</alter>")
        )));
        assert_eq!(
            fractional["ok"], false,
            "微分音 0.5 不能当自然音读进来：{fractional}"
        );
        assert_eq!(fractional["fatal"]["reason"], "unsupported_alter");
        assert_eq!(fractional["fatal"]["location"], "measure 1");
        let message = fractional["fatal"]["message"].as_str().unwrap_or("");
        assert!(message.contains("0.5"), "拒绝要点名原值：{message}");
        assert!(
            message.contains("不按自然音"),
            "要说明不会当 0 还原：{message}"
        );

        for bad in ["abc", ""] {
            let value = parse(&measure(&format!(
                "<attributes><divisions>8</divisions></attributes>{}",
                note("C", 4, 8, &format!("<alter>{bad}</alter>"))
            )));
            assert_eq!(value["ok"], false, "alter「{bad}」该拒绝：{value}");
            assert_eq!(value["fatal"]["reason"], "invalid_alter");
        }
    }

    #[test]
    fn key_signature_requires_explicit_integer_fifths() {
        let malformed = parse(&measure(&format!(
            "<attributes><divisions>8</divisions><key><fifths>abc</fifths></key></attributes>{}",
            note("B", 4, 8, "<alter>-1</alter>")
        )));
        assert_eq!(
            malformed["ok"], false,
            "坏 fifths 不能静默按 C 大调读：{malformed}"
        );
        assert_eq!(malformed["fatal"]["reason"], "invalid_key_signature");
        assert_eq!(malformed["fatal"]["location"], "measure 1");
        let message = malformed["fatal"]["message"].as_str().unwrap_or("");
        assert!(message.contains("abc"), "拒绝要点名原值：{message}");
        assert!(
            message.contains("不按 C 大调"),
            "要说明不会按 0 猜调：{message}"
        );

        for (key, reason) in [
            ("<key></key>", "missing_fifths"),
            ("<key/>", "missing_fifths"),
            (
                "<key><key-step>B</key-step><key-alter>-1</key-alter></key>",
                "non_traditional_key",
            ),
        ] {
            let value = parse(&measure(&format!(
                "<attributes><divisions>8</divisions>{key}</attributes>{}",
                note("B", 4, 8, "<alter>-1</alter>")
            )));
            assert_eq!(value["ok"], false, "调号 {key} 该拒绝：{value}");
            assert_eq!(value["fatal"]["reason"], reason);
        }
    }

    #[test]
    fn malformed_divisions_is_rejected_not_reused() {
        for bad in ["oops", "0"] {
            let body = format!(
                concat!(
                    r#"<measure number="1"><attributes><divisions>8</divisions></attributes>{}</measure>"#,
                    r#"<measure number="2"><attributes><divisions>{}</divisions></attributes>{}</measure>"#
                ),
                note("C", 4, 8, ""),
                bad,
                note("D", 4, 8, "")
            );
            let value: serde_json::Value =
                serde_json::from_str(&import_json(&score(&body))).unwrap();
            assert_eq!(
                value["ok"], false,
                "第二小节 divisions={bad} 该拒绝而不是沿用旧值：{value}"
            );
            assert_eq!(value["fatal"]["reason"], "invalid_divisions");
            assert_eq!(value["fatal"]["location"], "measure 2");
            let message = value["fatal"]["message"].as_str().unwrap_or("");
            assert!(message.contains("<divisions>"), "拒绝要说清字段：{message}");
            assert!(
                message.contains("不沿用旧值"),
                "要说明不会沿用旧值：{message}"
            );
            assert!(
                message.contains("不按默认 1"),
                "要说明不会按默认 1 猜：{message}"
            );
        }
    }

    #[test]
    fn rejects_multiple_parts() {
        let xml = concat!(
            r#"<score-partwise>"#,
            r#"<part id="P1"><measure number="1"></measure></part>"#,
            r#"<part id="P2"><measure number="1"></measure></part>"#,
            r#"</score-partwise>"#
        );
        let value: serde_json::Value = serde_json::from_str(&import_json(xml)).unwrap();
        assert_eq!(value["fatal"]["reason"], "multiple_parts");
    }

    #[test]
    fn rejects_multiple_voices_and_staves() {
        let voices = measure(&format!(
            "{}{}",
            note("C", 4, 8, "").replace("</note>", "<voice>1</voice></note>"),
            note("D", 4, 8, "").replace("</note>", "<voice>2</voice></note>"),
        ));
        assert_eq!(reason_of(&voices), "multiple_voices");
        let staves = measure(&format!(
            "{}{}",
            note("C", 4, 8, "").replace("</note>", "<staff>1</staff></note>"),
            note("D", 4, 8, "").replace("</note>", "<staff>2</staff></note>"),
        ));
        assert_eq!(reason_of(&staves), "multiple_staves");
    }

    #[test]
    fn rejects_backup_forward_tie_chord_grace_repeat_transpose() {
        assert_eq!(
            reason_of(&measure("<backup><duration>8</duration></backup>")),
            "backup_forward"
        );
        assert_eq!(
            reason_of(&measure("<forward><duration>8</duration></forward>")),
            "backup_forward"
        );
        assert_eq!(
            reason_of(&measure(concat!(
                "<note><pitch><step>C</step><octave>4</octave>",
                "<tie type=\"start\"/></pitch><duration>8</duration></note>"
            ))),
            "tie"
        );
        assert_eq!(
            reason_of(&measure(
                &note("C", 4, 8, "").replace("<pitch>", "<chord/><pitch>")
            )),
            "chord"
        );
        assert_eq!(
            reason_of(&measure(
                &note("C", 4, 8, "").replace("<pitch>", "<grace/><pitch>")
            )),
            "grace_note"
        );
        assert_eq!(
            reason_of(&measure(
                "<barline><repeat direction=\"forward\"/></barline>"
            )),
            "repeat_or_jump"
        );
        assert_eq!(
            reason_of(&measure(
                "<attributes><transpose><chromatic>2</chromatic></transpose></attributes>"
            )),
            "transposing_instrument"
        );
    }

    #[test]
    fn rejects_key_change() {
        let body = measure(&format!(
            concat!(
                "<attributes><key><fifths>-1</fifths></key></attributes>{}",
                "<attributes><key><fifths>0</fifths></key></attributes>{}"
            ),
            note("C", 4, 8, ""),
            note("D", 4, 8, ""),
        ));
        assert_eq!(reason_of(&body), "key_change");
    }

    #[test]
    fn request_wrapper_reads_source_and_rejects_bad_json() {
        let body = measure(&note("C", 4, 8, ""));
        let request = serde_json::json!({ "source": score(&body) }).to_string();
        let value: serde_json::Value =
            serde_json::from_str(&import_request_json(&request)).unwrap();
        assert_eq!(value["ok"], true);
        assert_eq!(value["pitches"], serde_json::json!([60]));

        let bad: serde_json::Value =
            serde_json::from_str(&import_request_json("not json")).unwrap();
        assert_eq!(bad["error"]["code"], E_MUSICXML_PARSE);
    }

    #[test]
    fn malformed_xml_is_parse_error_not_panic() {
        let value: serde_json::Value =
            serde_json::from_str(&import_json("<score-partwise><part>")).unwrap();
        assert_eq!(value["ok"], false);
        assert_eq!(value["error"]["code"], E_MUSICXML_PARSE);
    }

    /// 音名字 → 半音这张表，此前只在「夹具恰好用了哪几个字母」的范围内被测过。
    /// 某一个字母偏移写错时，其余六个照样全绿——所以七个字母一起钉。
    #[test]
    fn every_step_letter_maps_to_its_semitone() {
        let body: String = ["C", "D", "E", "F", "G", "A", "B"]
            .iter()
            .map(|s| note(s, 4, 8, ""))
            .collect();
        let value = parse(&measure(&body));
        assert_eq!(value["ok"], true, "七个音名应读进来：{}", value);
        assert_eq!(
            value["pitches"],
            serde_json::json!([60, 62, 64, 65, 67, 69, 71])
        );
    }

    #[test]
    fn missing_pitch_is_rejected_not_guessed() {
        for body in [
            "<note><duration>8</duration></note>",
            "<note><pitch><step>C</step></pitch><duration>8</duration></note>",
            "<note><pitch><octave>4</octave></pitch><duration>8</duration></note>",
        ] {
            assert_eq!(reason_of(&measure(body)), "missing_pitch", "{body}");
        }
    }

    #[test]
    fn malformed_pitch_text_is_rejected_not_truncated_or_guessed() {
        for step in ["H", "c", "CD", ""] {
            let value = parse(&measure(&format!(
                "<attributes><divisions>8</divisions></attributes>{}",
                note(step, 4, 8, "")
            )));
            assert_eq!(value["ok"], false, "step「{step}」该拒绝：{value}");
            assert_eq!(value["fatal"]["reason"], "invalid_step");
            assert_eq!(value["fatal"]["location"], "measure 1");
            let message = value["fatal"]["message"].as_str().unwrap_or("");
            assert!(
                message.contains("不按首字母猜"),
                "要说明不会截取首字母：{message}"
            );
            if !step.is_empty() {
                assert!(message.contains(step), "拒绝要点名原值：{message}");
            }
        }

        for octave in ["abc", "4.0", ""] {
            let value = parse(&measure(&format!(
                r#"<note><pitch><step>C</step><octave>{octave}</octave></pitch><duration>8</duration></note>"#
            )));
            assert_eq!(value["ok"], false, "octave「{octave}」该拒绝：{value}");
            assert_eq!(value["fatal"]["reason"], "invalid_octave");
            let message = value["fatal"]["message"].as_str().unwrap_or("");
            assert!(message.contains("不按 4 猜"), "要说明不按 4 猜：{message}");
        }

        for octave in ["20", "-5", "2147483647"] {
            let value = parse(&measure(&format!(
                r#"<note><pitch><step>C</step><octave>{octave}</octave></pitch><duration>8</duration></note>"#
            )));
            assert_eq!(value["ok"], false, "octave={octave} 越界该拒绝：{value}");
            assert_eq!(value["fatal"]["reason"], "pitch_out_of_range");
            let message = value["fatal"]["message"].as_str().unwrap_or("");
            assert!(message.contains("不截断"), "要说明不会截断：{message}");
            assert!(message.contains("0–127"), "要给出 MIDI 范围：{message}");
        }

        let empty_step = parse(&measure(
            "<attributes><divisions>8</divisions></attributes><note><pitch><step/><octave>4</octave></pitch><duration>8</duration></note>",
        ));
        assert_eq!(empty_step["fatal"]["reason"], "invalid_step");
        let empty_octave = parse(&measure(
            "<attributes><divisions>8</divisions></attributes><note><pitch><step>C</step><octave/></pitch><duration>8</duration></note>",
        ));
        assert_eq!(empty_octave["fatal"]["reason"], "invalid_octave");

        let boundaries = parse(&measure(&format!(
            "<attributes><divisions>8</divisions></attributes>{}{}",
            note("C", -1, 8, ""),
            note("G", 9, 8, "")
        )));
        assert_eq!(
            boundaries["ok"], true,
            "MIDI 0 与 127 边界应可用：{boundaries}"
        );
        assert_eq!(boundaries["pitches"], serde_json::json!([0, 127]));
    }

    #[test]
    fn malformed_duration_text_is_rejected_as_invalid_not_missing() {
        for bad in ["abc", "8.0", "-4", ""] {
            let value = parse(&measure(&format!(
                "<attributes><divisions>8</divisions></attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration>{bad}</duration><type>quarter</type></note>"
            )));
            assert_eq!(value["ok"], false, "duration「{bad}」该拒绝：{value}");
            assert_eq!(value["fatal"]["reason"], "invalid_duration");
            assert_eq!(value["fatal"]["location"], "measure 1");
            let message = value["fatal"]["message"].as_str().unwrap_or("");
            assert!(message.contains("<duration>"), "拒绝要说清字段：{message}");
            assert!(
                message.contains("不按缺失处理"),
                "要说明不会误当缺失：{message}"
            );
            assert!(
                message.contains("不按四分默认补"),
                "要说明不会默认补四分：{message}"
            );
            if !bad.is_empty() {
                assert!(message.contains(bad), "拒绝要点名原值：{message}");
            }
        }

        let empty = parse(&measure(
            "<attributes><divisions>8</divisions></attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration/></note>",
        ));
        assert_eq!(empty["fatal"]["reason"], "invalid_duration");
    }

    /// 反复除了 `<barline><repeat>` 还有 `<sound>` 这一族写法，此前只测了前者。
    #[test]
    fn sound_navigation_is_rejected_like_a_repeat_barline() {
        assert_eq!(
            reason_of(&measure("<sound dacapo=\"yes\"/>")),
            "repeat_or_jump"
        );
        assert_eq!(
            reason_of(&measure("<sound dalsegno=\"yes\"/>")),
            "repeat_or_jump"
        );
        assert_eq!(
            reason_of(&measure("<sound dacapo=\"yes\"></sound>")),
            "repeat_or_jump"
        );
        let value = parse(&measure(&format!(
            "<sound dacapo=\"no\"/>{}",
            note("C", 4, 8, "")
        )));
        assert_eq!(
            value["ok"], true,
            "dacapo=\"no\" 只是声明不反复，不该当跳转拒掉：{}",
            value
        );
        let value = parse(&measure(&format!(
            "<sound dacapo=\"no\"></sound>{}",
            note("C", 4, 8, "")
        )));
        assert_eq!(
            value["ok"], true,
            "非自闭合的 dacapo=\"no\" 也不该当跳转拒掉：{}",
            value
        );
    }

    #[test]
    fn time_signature_requires_positive_integers_and_rejects_mid_score_change() {
        let repeated = format!(
            concat!(
                r#"<measure number="1"><attributes><divisions>8</divisions>"#,
                r#"<time><beats>4</beats><beat-type>4</beat-type></time></attributes>{}</measure>"#,
                r#"<measure number="2"><attributes>"#,
                r#"<time><beats>4</beats><beat-type>4</beat-type></time></attributes>{}</measure>"#
            ),
            note("C", 4, 8, ""),
            note("D", 4, 8, "")
        );
        let value = parse(&repeated);
        assert_eq!(value["ok"], true, "重复同一拍号不该被当变化拒掉：{value}");
        assert_eq!(value["timeSignature"], "4/4");

        for beats in ["abc", "3+2", "4.0", "0"] {
            let body = measure(&format!(
                "<attributes><time><beats>{beats}</beats><beat-type>4</beat-type></time></attributes>{}",
                note("C", 4, 8, "")
            ));
            assert_eq!(reason_of(&body), "invalid_time_signature", "beats={beats}");
        }
        let bad = parse(&measure(&format!(
            "<attributes><time><beats>3+2</beats><beat-type>8</beat-type></time></attributes>{}",
            note("C", 4, 8, "")
        )));
        let message = bad["fatal"]["message"].as_str().unwrap_or("");
        assert!(
            message.contains("3+2") && message.contains("不按 4/4"),
            "复合拍要被点名并说明不猜 4/4：{message}"
        );
        let bad_beat_type = measure(&format!(
            "<attributes><time><beats>4</beats><beat-type>8.0</beat-type></time></attributes>{}",
            note("C", 4, 8, "")
        ));
        assert_eq!(reason_of(&bad_beat_type), "invalid_time_signature");

        for time in [
            "<time><beat-type>4</beat-type></time>",
            "<time><beats>4</beats></time>",
            "<time></time>",
            "<time/>",
        ] {
            let body = measure(&format!(
                "<attributes>{time}</attributes>{}",
                note("C", 4, 8, "")
            ));
            assert_eq!(reason_of(&body), "missing_time_signature", "time={time}");
        }
        let empty_beats = measure(&format!(
            "<attributes><time><beats/><beat-type>4</beat-type></time></attributes>{}",
            note("C", 4, 8, "")
        ));
        assert_eq!(reason_of(&empty_beats), "invalid_time_signature");

        assert_eq!(
            reason_of(&measure(&format!(
                "<attributes><time><senza-misura/></time></attributes>{}",
                note("C", 4, 8, "")
            ))),
            "unsupported_time_signature"
        );
        assert_eq!(
            reason_of(&measure(&format!(
                "<attributes><time><beats>3</beats><beats>2</beats><beat-type>4</beat-type></time></attributes>{}",
                note("C", 4, 8, "")
            ))),
            "unsupported_time_signature"
        );
        assert_eq!(
            reason_of(&measure(&format!(
                concat!(
                    "<attributes><time><beats>3</beats><beat-type>4</beat-type>",
                    "<interchangeable><time><beats>2</beats><beat-type>4</beat-type></time>",
                    "</interchangeable></time></attributes>{}"
                ),
                note("C", 4, 8, "")
            ))),
            "unsupported_time_signature"
        );

        let two_measures = |first: &str, second: &str| {
            format!(
                concat!(
                    r#"<measure number="1"><attributes><divisions>8</divisions>{}</attributes>{}</measure>"#,
                    r#"<measure number="2"><attributes>{}</attributes>{}</measure>"#
                ),
                first,
                note("C", 4, 8, ""),
                second,
                note("D", 4, 8, "")
            )
        };
        assert_eq!(
            reason_of(&two_measures(
                "<time><beats>3</beats><beat-type>4</beat-type></time>",
                "<time><beats>4</beats><beat-type>4</beat-type></time>"
            )),
            "time_change"
        );
        assert_eq!(
            reason_of(&two_measures(
                "<time><beats>3</beats><beat-type>4</beat-type></time>",
                "<time><beat-type>8</beat-type></time>"
            )),
            "missing_time_signature",
            "上一小节的 beats=3 不得串到下一拍号变成 3/8"
        );
    }

    #[test]
    fn navigation_marks_in_elements_and_sound_attributes_are_rejected() {
        for element in [
            "<barline><ending number=\"1\" type=\"start\"/></barline>",
            "<direction><direction-type><segno/></direction-type></direction>",
            "<direction><direction-type><coda/></direction-type></direction>",
        ] {
            let body = measure(&format!("{element}{}", note("C", 4, 8, "")));
            assert_eq!(reason_of(&body), "repeat_or_jump", "element={element}");
        }
        for attr in ["fine=\"yes\"", "segno=\"A\"", "coda=\"B\""] {
            let body = measure(&format!("<sound {attr}/>{}", note("C", 4, 8, "")));
            assert_eq!(reason_of(&body), "repeat_or_jump", "attr={attr}");
        }
        let ok = parse(&measure(&format!(
            "<sound tempo=\"120\" fine=\"no\" segno=\"no\" coda=\"no\"/>{}",
            note("C", 4, 8, "")
        )));
        assert_eq!(ok["ok"], true, "非导航属性与 =\"no\" 不该误拒：{ok}");
    }

    #[test]
    fn declared_staves_and_malformed_staves_are_rejected() {
        let body = measure(&format!(
            "<attributes><staves>2</staves></attributes>{}",
            note("C", 4, 8, "")
        ));
        assert_eq!(reason_of(&body), "multiple_staves");
        for staves in ["abc", "0", ""] {
            let body = measure(&format!(
                "<attributes><staves>{staves}</staves></attributes>{}",
                note("C", 4, 8, "")
            ));
            assert_eq!(reason_of(&body), "invalid_staves", "staves={staves}");
        }
        let self_closing = measure(&format!(
            "<attributes><staves/></attributes>{}",
            note("C", 4, 8, "")
        ));
        assert_eq!(reason_of(&self_closing), "invalid_staves");
        let one = parse(&measure(&format!(
            "<attributes><staves>1</staves></attributes>{}",
            note("C", 4, 8, "")
        )));
        assert_eq!(one["ok"], true, "<staves>1</staves> 应放行：{one}");
    }

    #[test]
    fn octave_shift_and_cue_notes_are_rejected_not_read_unchanged() {
        let shift = measure(&format!(
            "<direction><direction-type><octave-shift type=\"up\" size=\"8\"/></direction-type></direction>{}",
            note("C", 4, 8, "")
        ));
        assert_eq!(reason_of(&shift), "octave_shift");
        let shift_stop = measure(&format!(
            "<direction><direction-type><octave-shift type=\"stop\"/></direction-type></direction>{}",
            note("C", 4, 8, "")
        ));
        assert_eq!(reason_of(&shift_stop), "octave_shift");
        let cue = measure(concat!(
            "<note><pitch><step>C</step><octave>4</octave></pitch>",
            "<duration>8</duration><type>quarter</type><cue/></note>"
        ));
        assert_eq!(reason_of(&cue), "cue_note");
        let ok = parse(&measure(&note("C", 4, 8, "")));
        assert_eq!(ok["ok"], true);
    }

    #[test]
    fn clef_octave_change_is_rejected_not_read_at_written_octave() {
        let body = |clef: &str| {
            measure(&format!(
                concat!(
                    "<attributes><divisions>8</divisions><key><fifths>-1</fifths></key>",
                    "<time><beats>4</beats><beat-type>4</beat-type></time>{}</attributes>{}"
                ),
                clef,
                note("F", 4, 8, "")
            ))
        };
        for value in ["-1", "1", "-2", "2"] {
            let clef = format!(
                "<clef><sign>G</sign><line>2</line><clef-octave-change>{value}</clef-octave-change></clef>"
            );
            let parsed = parse(&body(&clef));
            assert_eq!(
                parsed["ok"], false,
                "clef-octave-change={value} 应整份拒绝：{parsed}"
            );
            assert_eq!(parsed["fatal"]["reason"], "clef_octave_change");
            assert_eq!(parsed["fatal"]["location"], "measure 1");
            let message = parsed["fatal"]["message"].as_str().unwrap_or("");
            assert!(
                message.contains(&format!("<clef-octave-change>{value}</clef-octave-change>")),
                "文案要点名原始移位值：{message}"
            );
            assert!(
                message.contains("不按未移位音高"),
                "文案要说明不按未移位音高读入：{message}"
            );
        }
        for zero in ["0", "+0", "-0"] {
            let clef = format!(
                "<clef><sign>G</sign><line>2</line><clef-octave-change>{zero}</clef-octave-change></clef>"
            );
            let parsed = parse(&body(&clef));
            assert_eq!(
                parsed["ok"], true,
                "clef-octave-change={zero} 只是不移位，应放行：{parsed}"
            );
            assert_eq!(parsed["pitches"], serde_json::json!([65]));
        }
        let plain = parse(&body("<clef><sign>G</sign><line>2</line></clef>"));
        assert_eq!(plain["ok"], true, "普通谱号不该被误拒：{plain}");
        assert_eq!(plain["pitches"], serde_json::json!([65]));

        for malformed in [
            "<clef-octave-change>abc</clef-octave-change>",
            "<clef-octave-change>1.5</clef-octave-change>",
            "<clef-octave-change>2147483648</clef-octave-change>",
            "<clef-octave-change></clef-octave-change>",
            "<clef-octave-change/>",
        ] {
            let clef = format!("<clef><sign>G</sign><line>2</line>{malformed}</clef>");
            let parsed = parse(&body(&clef));
            assert_eq!(parsed["ok"], false, "{malformed} 应整份拒绝：{parsed}");
            assert_eq!(parsed["fatal"]["reason"], "invalid_clef_octave_change");
            let message = parsed["fatal"]["message"].as_str().unwrap_or("");
            assert!(message.contains("不按 0"), "坏值不按 0 猜：{message}");
        }
    }

    #[test]
    fn compressed_measure_notation_is_rejected_not_read_as_one_measure() {
        let cases = [
            (
                "<multiple-rest>8</multiple-rest>",
                "multiple_rest",
                "不把多小节休止压成一小节",
            ),
            (
                "<measure-repeat type=\"start\">1</measure-repeat>",
                "measure_repeat",
                "不按单小节读入",
            ),
            (
                "<beat-repeat type=\"start\">1</beat-repeat>",
                "beat_repeat",
                "不按单拍读入",
            ),
            ("<slash type=\"start\"/>", "slash_notation", "没有具体音高"),
            (
                "<slash type=\"stop\"></slash>",
                "slash_notation",
                "没有具体音高",
            ),
        ];
        for (element, reason, message_part) in cases {
            let body = measure(&format!(
                concat!(
                    "<attributes><divisions>8</divisions><key><fifths>-1</fifths></key>",
                    "<time><beats>4</beats><beat-type>4</beat-type></time>",
                    "<measure-style>{}</measure-style></attributes>{}"
                ),
                element,
                note("F", 4, 8, "")
            ));
            let value = parse(&body);
            assert_eq!(value["ok"], false, "{element} 应整份拒绝：{value}");
            assert_eq!(value["fatal"]["reason"], reason, "{element}");
            let message = value["fatal"]["message"].as_str().unwrap_or("");
            assert!(
                message.contains(message_part),
                "{element} 文案缺少「{message_part}」：{message}"
            );
        }
        let ok = parse(&measure(&format!(
            concat!(
                "<attributes><divisions>8</divisions><key><fifths>-1</fifths></key>",
                "<time><beats>4</beats><beat-type>4</beat-type></time></attributes>{}"
            ),
            note("F", 4, 8, "")
        )));
        assert_eq!(ok["ok"], true, "普通小节应放行：{ok}");
    }

    #[test]
    fn foreign_root_is_parse_error() {
        let value: serde_json::Value = serde_json::from_str(&import_json(
            "<part-list><score-part id=\"P1\"/></part-list>",
        ))
        .unwrap();
        assert_eq!(value["ok"], false, "根元素不是 score-partwise：{}", value);
        assert_eq!(value["error"]["code"], E_MUSICXML_PARSE);
    }

    #[test]
    fn score_without_part_is_rejected_without_fabricated_location() {
        // 注意不能用 `score()` 助手——它总带一个 `<part>`，那样测的是「空 part」。
        let value: serde_json::Value = serde_json::from_str(&import_json(
            "<score-partwise><part-list><score-part id=\"P1\"/></part-list></score-partwise>",
        ))
        .unwrap();
        assert_eq!(value["ok"], false, "没有 <part> 该拒绝：{}", value);
        assert_eq!(value["fatal"]["reason"], "missing_part");
        // 一个小节都没有时，「第几小节」不存在——给 null，不编一个 measure 1。
        assert_eq!(value["fatal"]["location"], serde_json::Value::Null);
    }
}
