//! 旋律法检查 —— 音区比例 / 腔音密度 / 指法可弹性。
//!
//! # 吸收自哪里
//!
//! 李宇波《古琴音乐语法——旋律法》（玄默草堂）：旋律以指法为骨架、
//! 走手为血脉、吟猱为气息。本模块把其中三条可量化经验变成打谱时的
//! **建议性检查**（只警告、不拦截、不改谱）：
//!
//! - **音区比例**：一二弦低音区约 15%、三四弦中音区约 50%、
//!   五弦中高音区约 20%、六七弦高音区约 15%，旋律重心稳在中音区。
//! - **腔音密度（声韵比例）**：声六至七成、韵三至四成。腔音
//!   （绰注吟猱等走手）太密则旋律黏滞，太稀则干直。
//! - **指法可弹性**：回避极快远距离跨弦、同弦大跨度滑移、
//!   长时间跪指、频繁大跨度指法交替——旋律必须在琴上可弹。
//!
//! # 诚实边界
//!
//! 比例与阈值是**一位琴家的教学经验值**，不是律学定律；不同曲风
//! （泛音段、滚拂段）天然偏离。警告只排审查顺序，决定权在打谱者。
//! 样本太少（<8 音）时比例无意义，只报原始计数不下结论。

use serde::{Deserialize, Serialize};

use crate::jianzi_text::{JianziState, duration_to_beats};

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct MelodyNote {
    duration: String,
    jianpu_dot: bool,
    jianzi: JianziState,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct MelodyRequest {
    notes: Vec<MelodyNote>,
}

/// 一个音区的实际占比与经验目标。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisterShare {
    /// low（一二弦）/ mid（三四弦）/ midHigh（五弦）/ high（六七弦）。
    pub register: &'static str,
    pub count: usize,
    /// 实际占比 0..=100（一位小数）。
    pub percent: f64,
    /// 旋律法经验目标占比。
    pub target_percent: f64,
}

/// 一条建议性警告。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MelodyWarning {
    /// register / cavity / playability。
    pub kind: &'static str,
    /// 相关音的下标（全谱级警告为空）。
    pub note_index: Option<usize>,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MelodyReport {
    pub note_count: usize,
    pub registers: Vec<RegisterShare>,
    /// 带腔音（slide 非空）的按音数。
    pub cavity_count: usize,
    /// 按音总数（腔音密度分母；散音/泛音不计）。
    pub pressed_count: usize,
    /// 腔音密度 0..=100；无按音时为 0。
    pub cavity_percent: f64,
    pub warnings: Vec<MelodyWarning>,
    /// 口径声明，随数据一起走。
    pub caveat: &'static str,
}

const CAVEAT: &str = "音区比例与腔音密度是旋律法教学经验值（声六七成韵三四成），非律学定律；警告只供打谱审查参考，不拦截、不改谱";

fn string_of(note: &MelodyNote) -> Option<u8> {
    let raw = note.jianzi.string_number.as_deref()?.trim();
    // 前端 JianziState 的弦序是汉字（一..七），与徽位同口径；
    // 只认阿拉伯数字会让整谱音区恒为 0%（2026-12-28 接前端时发现）。
    const CN: [&str; 7] = ["一", "二", "三", "四", "五", "六", "七"];
    if let Some(i) = CN.iter().position(|c| *c == raw) {
        return Some((i + 1) as u8);
    }
    raw.parse().ok()
}

fn hui_of(note: &MelodyNote) -> Option<f64> {
    let raw = note.jianzi.hui.as_deref()?.trim();
    // 徽位可能是汉字数字（一..十三）或阿拉伯数字。
    const CN: [&str; 13] = [
        "一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二", "十三",
    ];
    if let Some(i) = CN.iter().position(|c| *c == raw) {
        return Some((i + 1) as f64);
    }
    raw.parse().ok()
}

fn is_pressed(note: &MelodyNote) -> bool {
    // toneType 缺省为按音（与核心数据契约一致）；散/泛不计腔音分母。
    !matches!(note.jianzi.tone_type.as_deref(), Some("散") | Some("泛"))
}

fn has_cavity(note: &MelodyNote) -> bool {
    note.jianzi
        .slide
        .as_deref()
        .is_some_and(|s| !s.trim().is_empty())
}

fn round1(x: f64) -> f64 {
    (x * 10.0).round() / 10.0
}

/// 分析一份谱的旋律法三项指标。纯函数，不改输入。
pub fn analyze_melody_json(input_json: &str) -> Result<String, String> {
    let req: MelodyRequest =
        serde_json::from_str(input_json).map_err(|e| format!("旋律分析参数解析失败：{e}"))?;
    let notes = &req.notes;
    let mut warnings = Vec::new();

    // ── 音区比例 ──
    let mut counts = [0usize; 4]; // low, mid, midHigh, high
    let mut stringed = 0usize;
    for note in notes {
        if let Some(s) = string_of(note) {
            stringed += 1;
            match s {
                1 | 2 => counts[0] += 1,
                3 | 4 => counts[1] += 1,
                5 => counts[2] += 1,
                6 | 7 => counts[3] += 1,
                _ => stringed -= 1,
            }
        }
    }
    let names = ["low", "mid", "midHigh", "high"];
    let targets = [15.0, 50.0, 20.0, 15.0];
    let registers: Vec<RegisterShare> = (0..4)
        .map(|i| RegisterShare {
            register: names[i],
            count: counts[i],
            percent: if stringed > 0 {
                round1(counts[i] as f64 * 100.0 / stringed as f64)
            } else {
                0.0
            },
            target_percent: targets[i],
        })
        .collect();
    if stringed >= 8 {
        if registers[1].percent < 35.0 {
            warnings.push(MelodyWarning {
                kind: "register",
                note_index: None,
                message: format!(
                    "中音区（三四弦）仅 {:.1}%，旋律法建议重心稳在中音区（约 50%）",
                    registers[1].percent
                ),
            });
        }
        for (i, label) in [(0, "低音区（一二弦）"), (3, "高音区（六七弦）")] {
            if registers[i].percent > 35.0 {
                warnings.push(MelodyWarning {
                    kind: "register",
                    note_index: None,
                    message: format!(
                        "{label}占 {:.1}%，明显高于经验值约 15%，确认是否为段落需要",
                        registers[i].percent
                    ),
                });
            }
        }
    }

    // ── 腔音密度 ──
    let pressed_count = notes.iter().filter(|n| is_pressed(n)).count();
    let cavity_count = notes
        .iter()
        .filter(|n| is_pressed(n) && has_cavity(n))
        .count();
    let cavity_percent = if pressed_count > 0 {
        round1(cavity_count as f64 * 100.0 / pressed_count as f64)
    } else {
        0.0
    };
    if pressed_count >= 8 {
        if cavity_percent > 60.0 {
            warnings.push(MelodyWarning {
                kind: "cavity",
                note_index: None,
                message: format!(
                    "腔音密度 {cavity_percent:.1}%，高于声韵比经验（韵三至四成），旋律可能黏滞"
                ),
            });
        } else if cavity_percent < 10.0 && pressed_count >= 16 {
            warnings.push(MelodyWarning {
                kind: "cavity",
                note_index: None,
                message: format!(
                    "腔音密度仅 {cavity_percent:.1}%，走手吟猱偏少，旋律可能干直（韵宜三至四成）"
                ),
            });
        }
    }

    // ── 指法可弹性 ──
    let mut gui_streak = 0usize;
    for i in 1..notes.len() {
        let (prev, cur) = (&notes[i - 1], &notes[i]);
        let beats = duration_to_beats(&cur.duration, cur.jianpu_dot);
        if let (Some(ps), Some(cs)) = (string_of(prev), string_of(cur)) {
            let span = ps.abs_diff(cs);
            if span >= 4 && beats <= 0.5 {
                warnings.push(MelodyWarning {
                    kind: "playability",
                    note_index: Some(i),
                    message: format!(
                        "第 {} 音极快跨弦（{ps} 弦→{cs} 弦，时值 {beats} 拍），旋律法建议回避极快远距离跨弦",
                        i + 1
                    ),
                });
            }
            if ps == cs {
                if let (Some(ph), Some(ch)) = (hui_of(prev), hui_of(cur)) {
                    if (ph - ch).abs() >= 4.0 && beats <= 0.5 {
                        warnings.push(MelodyWarning {
                            kind: "playability",
                            note_index: Some(i),
                            message: format!(
                                "第 {} 音同弦大跨度滑移（{ph} 徽→{ch} 徽，时值 {beats} 拍），确认左手来得及",
                                i + 1
                            ),
                        });
                    }
                }
            }
        }
        if cur.jianzi.left_finger.as_deref() == Some("跪")
            || cur.jianzi.left_finger.as_deref() == Some("Gui")
        {
            gui_streak += 1;
            if gui_streak == 4 {
                warnings.push(MelodyWarning {
                    kind: "playability",
                    note_index: Some(i),
                    message: format!(
                        "第 {} 音起连续跪指已达 4 音，旋律法建议回避长时间跪指",
                        i + 1
                    ),
                });
            }
        } else {
            gui_streak = 0;
        }
    }

    let report = MelodyReport {
        note_count: notes.len(),
        registers,
        cavity_count,
        pressed_count,
        cavity_percent,
        warnings,
        caveat: CAVEAT,
    };
    serde_json::to_string(&report).map_err(|e| format!("旋律报告序列化失败：{e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(string: u8, slide: Option<&str>) -> String {
        let slide = slide.map_or("null".into(), |s| format!("\"{s}\""));
        format!(
            r#"{{"duration":"四分","jianzi":{{"toneType":"按","leftFinger":"大","hui":"九","slide":{slide},"rightAction":"挑","stringNumber":"{string}"}}}}"#
        )
    }

    fn report(notes: &[String]) -> serde_json::Value {
        let input = format!(r#"{{"notes":[{}]}}"#, notes.join(","));
        serde_json::from_str(&analyze_melody_json(&input).unwrap()).unwrap()
    }

    #[test]
    fn register_shares_and_mid_warning() {
        // 全在六七弦：高音区 100%，中音区 0% → 两条音区警告。
        let notes: Vec<String> = (0..8).map(|_| note(7, None)).collect();
        let r = report(&notes);
        assert_eq!(r["registers"][3]["percent"], 100.0);
        assert_eq!(r["registers"][1]["percent"], 0.0);
        let kinds: Vec<&str> = r["warnings"]
            .as_array()
            .unwrap()
            .iter()
            .map(|w| w["kind"].as_str().unwrap())
            .collect();
        assert_eq!(kinds.iter().filter(|k| **k == "register").count(), 2);
    }

    #[test]
    fn balanced_registers_no_warning() {
        // 15/50/20/15 近似：20 音 = 低3 中10 中高4 高3。
        let mut notes = Vec::new();
        for (s, n) in [(1, 3), (3, 10), (5, 4), (6, 3)] {
            for _ in 0..n {
                notes.push(note(s, Some("吟")));
            }
        }
        // 腔音全带会触发密度警告；这里只断言无音区警告。
        let r = report(&notes);
        assert!(
            r["warnings"]
                .as_array()
                .unwrap()
                .iter()
                .all(|w| w["kind"] != "register")
        );
    }

    #[test]
    fn cavity_density_both_directions() {
        let dense: Vec<String> = (0..10).map(|_| note(3, Some("绰吟"))).collect();
        let r = report(&dense);
        assert_eq!(r["cavityPercent"], 100.0);
        assert!(
            r["warnings"]
                .as_array()
                .unwrap()
                .iter()
                .any(|w| w["kind"] == "cavity")
        );

        let dry: Vec<String> = (0..16).map(|_| note(3, None)).collect();
        let r = report(&dry);
        assert_eq!(r["cavityPercent"], 0.0);
        assert!(
            r["warnings"]
                .as_array()
                .unwrap()
                .iter()
                .any(|w| w["kind"] == "cavity")
        );
    }

    #[test]
    fn playability_fast_cross_string_and_gui_streak() {
        let fast = format!(
            r#"{{"duration":"八分","jianzi":{{"toneType":"按","leftFinger":"大","hui":"九","rightAction":"挑","stringNumber":"7"}}}}"#
        );
        let r = report(&[note(1, None), fast]);
        assert!(
            r["warnings"]
                .as_array()
                .unwrap()
                .iter()
                .any(|w| w["kind"] == "playability" && w["noteIndex"] == 1)
        );

        let gui = |s: u8| {
            format!(
                r#"{{"duration":"四分","jianzi":{{"toneType":"按","leftFinger":"跪","hui":"九","rightAction":"挑","stringNumber":"{s}"}}}}"#
            )
        };
        let r = report(&[gui(3), gui(3), gui(3), gui(3), gui(3)]);
        assert_eq!(
            r["warnings"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|w| w["kind"] == "playability")
                .count(),
            1,
            "连续跪指只警告一次"
        );
    }

    #[test]
    fn chinese_string_numbers_count_toward_registers() {
        // 前端真实载荷：弦序是汉字。只认数字时这里 percent 全为 0。
        let notes: Vec<String> = (0..8)
            .map(|_| {
                r#"{"duration":"四分","jianzi":{"toneType":"按","leftFinger":"大","hui":"九","rightAction":"挑","stringNumber":"三"}}"#
                    .to_string()
            })
            .collect();
        let r = report(&notes);
        assert_eq!(r["registers"][1]["count"], 8);
        assert_eq!(r["registers"][1]["percent"], 100.0);
    }

    #[test]
    fn small_sample_no_register_conclusion() {
        let r = report(&[note(7, None), note(7, None)]);
        assert!(r["warnings"].as_array().unwrap().is_empty());
        assert_eq!(r["noteCount"], 2);
    }
}
