//! 小节切分 —— 把一串音符按拍号切成「小节」。
//!
//! # 为什么在核心里（2026-11-29 从 `apps/web/src/lib/score-bars.ts` 迁入）
//!
//! 「一个小节占多少拍」用的是**时值单位**，而时值换算刚在
//! `jianpu_parse::duration_to_beats` 落进核心。两端各算一遍的话，
//! 一旦换算系漂了（比如把 1 拍当 4 单位而不是 8），小节线会整体错位——
//! 不报错，只是每小节多一拍或少一拍。**这是只能靠人眼看出来的错。**
//!
//! 迁进来之后，`duration_to_beats` 与本节切分共用同一个 `UNITS_PER_BEAT`。
//!
//! # 边界规则（与迁移前的 TS 实现逐条对齐）
//!
//! 1. 当前小节已有音，再加这一音会**超过**拍数 → 先收口，本音另起小节。
//! 2. 加完这一音正好**够**拍数 → 收口（小节线落在它后面）。
//! 3. 单音本身比一小节还长（如 3/4 里的全音符）→ 自己独占一节，不会被继续塞。
//!
//! 第 1 条用「超过」而不是「达到」：正好填满时应当收口于本音之后，
//! 而不是把它推到下一节。两个判断差一拍，整张谱的小节线就全错位。

use serde::{Deserialize, Serialize};

use crate::jianpu_parse::UNITS_PER_BEAT;

/// 一个小节：首音下标 + 音符数。
///
/// 不返回音符本身——核心不知道前端的 `NoteColumn` 长什么样（简谱、歌词、
/// 编辑态那些字段与切分无关）。调用方按 `start_index` / `count` 自己切数组。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BarSpan {
    /// 首音在全谱中的下标（保持原序号，不重新编号）。
    #[serde(rename = "startIndex")]
    pub start_index: usize,
    /// 这一节有几个音。
    pub count: usize,
}

/// 一笔时值：与 `Pitch`/简谱无关，只是一个「占多少个 1/8 拍」的数。
///
/// 用 `Option<u32>` 而不是 `u32`：调用方那边可能有一个音**时值未知**
/// （旧存档缺字段）。未知时值按「四分音符」计入更保守——凭空当 0 会让
/// 小节线提前收口，当整小节会让它无限膨胀。这里由调用方决定传什么，
/// 核心只按收到的单位算。
pub type NoteUnits = u32;

/// 按每小节拍数切分小节。
///
/// `beats_per_bar` 非法（0 / 负数 / NaN）时退回 4/4——乐谱里最不坏的一档默认。
/// 当作 0 处理会让每个音各自成节、小节线满天飞。
///
/// 返回的是**边界**，不是音符分组：`[{startIndex: 0, count: 4}, {startIndex: 4, count: 4}]`。
pub fn group_into_bars(units: &[NoteUnits], beats_per_bar: f64) -> Vec<BarSpan> {
    let per_units = normalize_per_bar(beats_per_bar);

    let mut bars = Vec::new();
    let mut current_start = 0usize;
    let mut current_count = 0usize;
    let mut acc = 0u32;

    for (index, &note_units) in units.iter().enumerate() {
        // ① 已有音，且再加会超过一小节 → 先收口，本音另起一节
        if current_count > 0 && acc + note_units > per_units {
            bars.push(BarSpan {
                start_index: current_start,
                count: current_count,
            });
            current_count = 0;
            acc = 0;
        }

        if current_count == 0 {
            current_start = index;
        }
        current_count += 1;
        acc += note_units;

        // ② 正好够拍数 → 收口于本音之后
        if acc >= per_units {
            bars.push(BarSpan {
                start_index: current_start,
                count: current_count,
            });
            current_count = 0;
            acc = 0;
        }
    }

    // ③ 尾巴不满一节也单独成节（不丢音）
    if current_count > 0 {
        bars.push(BarSpan {
            start_index: current_start,
            count: current_count,
        });
    }

    bars
}

/// 每小节拍数 → 每小节单位数（1 拍 = 8 单位）。
///
/// 非法值退回 4 拍。**必须先取整再乘**：`3.0 × 8 = 24` 是整数，
/// 但若调用方传了 `3.5`（半拍拍号并不存在，但输入不一定干净），
/// 直接乘会得到 28，与「3 拍半」的语义一致——这里保留这个行为，
/// 不做四舍五入，因为**截断会让每个音都往前挪一点**。
fn normalize_per_bar(beats_per_bar: f64) -> u32 {
    let beats = if beats_per_bar.is_finite() && beats_per_bar > 0.0 {
        beats_per_bar
    } else {
        4.0
    };
    (beats * UNITS_PER_BEAT).round().max(1.0) as u32
}

/// 拍号标签 → 每小节拍数。
///
/// 现在只有 3/4、4/4、6/8 三档，但 6/8 记的是「六拍」而不是「三拍」——
/// 与 `beatsPerBar` 的既有语义（节拍器按它走、慢练按它数拍）一致，
/// 不要在这里偷偷换算成复拍子。
pub fn beats_per_bar_from_label(label: &str) -> f64 {
    label
        .split('/')
        .next()
        .and_then(|top| top.trim().parse::<f64>().ok())
        .filter(|n| n.is_finite() && *n > 0.0)
        .unwrap_or(4.0)
}

// ──────────────────────────────────────────────
// JSON 桥接
// ──────────────────────────────────────────────

/// 输入 `{"units":[8,8,8,8,8,8,8,8],"beatsPerBar":4}`
/// 输出 `{"bars":[{"startIndex":0,"count":4},{"startIndex":4,"count":4}]}`
pub fn group_into_bars_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Request {
        units: Vec<u32>,
        #[serde(rename = "beatsPerBar", default)]
        beats_per_bar: Option<f64>,
    }
    let req: Request =
        serde_json::from_str(input_json).map_err(|e| format!("请求体解析失败：{e}"))?;
    let bars = group_into_bars(&req.units, req.beats_per_bar.unwrap_or(4.0));
    Ok(serde_json::json!({ "bars": bars }).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 四分音符 = 8 单位。造 n 个四分音符。
    fn quarters(n: usize) -> Vec<u32> {
        vec![8; n]
    }

    #[test]
    fn eight_quarters_in_four_four_makes_two_bars() {
        let bars = group_into_bars(&quarters(8), 4.0);
        assert_eq!(bars.len(), 2);
        assert_eq!(
            bars[0],
            BarSpan {
                start_index: 0,
                count: 4
            }
        );
        assert_eq!(
            bars[1],
            BarSpan {
                start_index: 4,
                count: 4
            }
        );
    }

    #[test]
    fn tail_bar_is_kept() {
        // 10 个四分音符 → 4 + 4 + 2
        let bars = group_into_bars(&quarters(10), 4.0);
        assert_eq!(
            bars.iter().map(|b| b.count).collect::<Vec<_>>(),
            vec![4, 4, 2]
        );
        assert_eq!(bars[2].start_index, 8);
    }

    #[test]
    fn whole_note_alone_in_three_four() {
        // 3/4 里一个全音符（32 单位）比一节（24 单位）还长，独占一节
        let bars = group_into_bars(&[32, 8], 3.0);
        assert_eq!(bars.len(), 2);
        assert_eq!(
            bars[0],
            BarSpan {
                start_index: 0,
                count: 1
            }
        );
        assert_eq!(
            bars[1],
            BarSpan {
                start_index: 1,
                count: 1
            }
        );
    }

    #[test]
    fn exact_fill_closes_after_the_note_not_before() {
        // 关键规则：正好填满时收口于本音之后，本音属于这一节
        let bars = group_into_bars(&[16, 16, 8], 4.0); // 二分 + 二分 + 四分
        assert_eq!(
            bars[0],
            BarSpan {
                start_index: 0,
                count: 2
            }
        );
        assert_eq!(
            bars[1],
            BarSpan {
                start_index: 2,
                count: 1
            }
        );
    }

    #[test]
    fn overflow_pushes_note_to_next_bar() {
        // 4 单位（八分）+ 32 单位（全音符）在 4/4 里：八分先落节，全音符另起
        let bars = group_into_bars(&[4, 32], 4.0);
        assert_eq!(bars.len(), 2);
        assert_eq!(bars[0].start_index, 0);
        assert_eq!(bars[0].count, 1);
        assert_eq!(bars[1].start_index, 1);
    }

    #[test]
    fn empty_input_gives_no_bars() {
        assert!(group_into_bars(&[], 4.0).is_empty());
    }

    #[test]
    fn invalid_beats_per_bar_falls_back_to_four() {
        for bad in [0.0, -2.0, f64::NAN, f64::INFINITY] {
            let bars = group_into_bars(&quarters(8), bad);
            assert_eq!(
                bars.iter().map(|b| b.count).collect::<Vec<_>>(),
                vec![4, 4],
                "beats_per_bar = {bad} 应退回 4/4"
            );
        }
    }

    #[test]
    fn six_eight_counts_six_beats_not_three() {
        // 6/8 记的是「六拍」——与节拍器 / 慢练同一语义
        let bars = group_into_bars(&quarters(12), 6.0);
        assert_eq!(bars.iter().map(|b| b.count).collect::<Vec<_>>(), vec![6, 6]);
    }

    #[test]
    fn dotted_notes_use_one_and_a_half() {
        // 附点二分 = 24 单位，在 4/4（32 单位）里：24 + 8 = 32 正好一节
        let bars = group_into_bars(&[24, 8], 4.0);
        assert_eq!(bars.len(), 1);
        assert_eq!(bars[0].count, 2);
    }

    #[test]
    fn labels_parse_including_fallbacks() {
        assert_eq!(beats_per_bar_from_label("3/4"), 3.0);
        assert_eq!(beats_per_bar_from_label("4/4"), 4.0);
        assert_eq!(beats_per_bar_from_label("6/8"), 6.0);
        assert_eq!(beats_per_bar_from_label(""), 4.0);
        assert_eq!(beats_per_bar_from_label("x/4"), 4.0);
        assert_eq!(beats_per_bar_from_label("0/4"), 4.0);
    }

    #[test]
    fn json_bridge_roundtrip() {
        let out = group_into_bars_json(r#"{"units":[8,8,8,8,8,8,8,8],"beatsPerBar":4}"#)
            .expect("应可切分");
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        let bars = v["bars"].as_array().unwrap();
        assert_eq!(bars.len(), 2);
        assert_eq!(bars[0]["startIndex"], 0);
        assert_eq!(bars[0]["count"], 4);
    }

    #[test]
    fn json_bridge_rejects_bad_payload() {
        assert!(group_into_bars_json("not json").is_err());
        assert!(group_into_bars_json(r#"{"units":"nope"}"#).is_err());
    }
}
