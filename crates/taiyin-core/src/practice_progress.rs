//! 逐句慢练的档位口径 —— 档梯、过关判定、只升不降、卡点排序。
//!
//! # 为什么在核心里（2026-12-03 从 `apps/web/src/lib/practice-progress.ts` 迁入）
//!
//! 这个模块里没有一个函数会报错，它们只会**算错**：
//!
//! - 「再快一档」到底该 +0.1 还是跳到下一个**严格大于**当前的档位——
//!   旧数据里存过 0.75×，按下标 +1 会退回 0.7×，按两次等于原地踏步；
//! - 「只升不降」写反一次，今天手冷走不下来就会把昨天的成绩抹掉，
//!   用户看到的是「退步」，实际上是「今天没到」；
//! - 卡点排序按档位升序、同档按谱面顺序——反过来就变成「最熟练的那句先练」。
//!
//! 这三种错在界面上都完全成立：数字都在、进度条都对，只是不对。
//! 而只要慢练面板之外还有第二个入口（合练、跟弹判定、将来的 App），
//! 两端各写一遍就必然在某个档位上分叉，所以判定搬进核心。
//!
//! # 边界：存储留在前端，档位判定在核心
//!
//! `readProgress` / `writeProgress` 直接摸 `localStorage`，那是浏览器事实不是口径，
//! 也和 `practice_log.rs` 把时区留在前端同一个道理。这里只收「档位表」本身，
//! 完全不关心它从哪儿读来、要写回哪儿去。
//!
//! # 一个刻意的取舍：不记账也算数
//!
//! `progress` 里查不到的句子按 `0` 处理（= 从来没走到过），而不是「按手选档位算」。
//! 手选档位只在**合练**这一处参与计算（`join_tempo` 的 `fallback`），因为
//! 「生地方不该比手选的更快」只对合练成立；对卡点列表来说，0 与 0.5× 是两件事。

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

/// 慢练档位，等距 0.1。`1×` 是谱面当前标注的速度，不是「这首曲子的标准速度」。
///
/// 前端那份 `TEMPO_LADDER` 只用来铺按钮，值由 `practice_tempo_ladder` 对照，
/// 判定一律走这里——档梯本身抄错的话，`再快一档` 就会指到别处。
pub const TEMPO_LADDER: [f64; 6] = [0.5, 0.6, 0.7, 0.8, 0.9, 1.0];

/// 达到这一档就算「到原速」。浮点比较留一点余量。
const CLEARED_AT: f64 = 1.0;
const EPSILON: f64 = 1e-6;

/// 这一档是否已到原速。
pub fn is_cleared(tempo: f64) -> bool {
    tempo >= CLEARED_AT - EPSILON
}

/// 下一档。已在顶档（或高于顶档）返回 `None`。
///
/// 用「第一个严格更大的档位」而不是「下标 + 1」：旧版本存过 0.75×，
/// 按下标算会跳回 0.7×，等于原地踏步。
pub fn next_tempo(tempo: f64) -> Option<f64> {
    TEMPO_LADDER
        .iter()
        .copied()
        .find(|step| *step > tempo + EPSILON)
}

/// 把任意倍率吸附到最近的档位（用于旧数据 / 手滑传入）。
///
/// 用严格 `<` 比较，等距时保留先遇到的**更慢**那档：
/// 慢一点只是多练一遍，快一点就是把人推到还弹不了的档上。
/// 但这一条在浮点上很少真被触发：`0.7 - 0.65` 比 `0.65 - 0.6` 略小，
/// 所以 0.65 实际吸附到 0.7——与原 TS 逐位一致，不是这里新换的规矩。
pub fn nearest_tempo(tempo: f64) -> f64 {
    let mut best = TEMPO_LADDER[0];
    for step in TEMPO_LADDER {
        if (step - tempo).abs() < (best - tempo).abs() {
            best = step;
        }
    }
    best
}

/// 一份谱的身份：社区 id（没有就 `local`）+ 曲名 + 音数。
///
/// 音数是廉价的内容指纹：改了谱面音数一变，旧进度就不再被读出。
/// 改音不改数的情况拦不住，但那点成绩本来也只是备忘，
/// 不值得为了它算一遍全谱哈希。
pub fn score_progress_key(score_id: Option<&str>, title: &str, note_count: usize) -> String {
    format!(
        "{}|{}|{}",
        score_id.unwrap_or("local"),
        title.trim(),
        note_count
    )
}

/// 记一条成绩，**只升不降**：返回 `Some(新档位)` 表示真的记上了，`None` 表示没变。
///
/// 慢练时不升反降是常事（今天手冷，0.8× 走不下来），但那不该把昨天的记录抹掉——
/// 抹掉之后用户看到「退步」，实际上是「今天没到」。最好成绩只用来回答
/// 「我最多练到多快」，不回答「我今天怎么样」。
///
/// 返回 `Option` 而不是「原样返回输入」：调用方要据此保住同一个对象引用，
/// 否则 React 的 `setState` 每次都会拿到新对象、白白重渲染一遍。
pub fn record_tempo(prev_best: f64, tempo: f64) -> Option<f64> {
    if tempo <= prev_best {
        None
    } else {
        Some(tempo)
    }
}

/// 合练用哪一档：**取两句里更慢的那一句**。
///
/// 合练不是考试，是让手在气口处别停。只要有一句还没到这个速度，
/// 跨气口时就必然赶或者拖——那时练的已经不是连接，而是补救。
/// 快的那句等一等，慢的那句不追，这是唯一能让两句话都成立的速度。
///
/// 没练过的那句（记 0）按当前手选的档位算：生地方不该比手选的更快。
pub fn join_tempo(best_a: f64, best_b: f64, fallback: f64) -> f64 {
    fn pick(best: f64, fallback: f64) -> f64 {
        if best == 0.0 { fallback } else { best }
    }
    pick(best_a, fallback).min(pick(best_b, fallback))
}

/// 查一句的最好档位，没记过按 0。
fn best_of(progress: &HashMap<String, f64>, key: &str) -> f64 {
    progress.get(key).copied().unwrap_or(0.0)
}

/// 有几句到了原速。
pub fn cleared_count(keys: &[String], progress: &HashMap<String, f64>) -> usize {
    keys.iter()
        .filter(|key| is_cleared(best_of(progress, key)))
        .count()
}

/// 下一个还没到原速的句（按谱面顺序），全过了返回 `None`。
pub fn next_uncleared_index(keys: &[String], progress: &HashMap<String, f64>) -> Option<usize> {
    keys.iter()
        .position(|key| !is_cleared(best_of(progress, key)))
}

/// 一句「卡着」的记录：练过、还没到原速。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StickingPoint {
    pub index: usize,
    /// 这一句的最好档位。
    pub best: f64,
}

/// 卡住的句子——练过、但还没到原速，最慢的排前面。
///
/// 三个过滤条件各有理由：
/// - **练过才叫卡住**（`best > 0`）。没碰过的句子放进来，列表会变成
///   「全谱待办」，每天看都一样，等于没信息。
/// - **到原速就不算**。已经过了的句子不需要再提醒。
/// - **零档位不算**：0 是「从来没走到过」，与 0.5×「走下来但抖」是两回事。
///
/// 排序按档位升序、同档按谱面顺序：最慢的那句就是最该先练的那句，
/// 而同一档里按先后练，比按随机顺序练更容易连成气口。
pub fn sticking_points(
    keys: &[String],
    progress: &HashMap<String, f64>,
    limit: i64,
) -> Vec<StickingPoint> {
    let mut out: Vec<StickingPoint> = keys
        .iter()
        .enumerate()
        .filter_map(|(index, key)| {
            let best = best_of(progress, key);
            (best > 0.0 && !is_cleared(best)).then_some(StickingPoint { index, best })
        })
        .collect();

    out.sort_by(|a, b| {
        a.best
            .partial_cmp(&b.best)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then(a.index.cmp(&b.index))
    });

    // `limit <= 0` 视为不限制（前端的「展开全部」就是传 0）
    if limit > 0 {
        out.truncate(usize::try_from(limit).unwrap_or(usize::MAX));
    }
    out
}

// ──────────────────────────────────────────────
// JSON 桥接：与 `wasm.rs` 的 `json_error` 约定一致，出错返回 `Err(String)`
// ──────────────────────────────────────────────

fn parse_request<T: serde::de::DeserializeOwned>(input_json: &str) -> Result<T, String> {
    serde_json::from_str(input_json).map_err(|e| format!("请求体解析失败：{e}"))
}

/// 档梯。输出 `{"ladder":[0.5,0.6,0.7,0.8,0.9,1.0]}`。
pub fn tempo_ladder_json() -> Result<String, String> {
    Ok(serde_json::json!({ "ladder": TEMPO_LADDER }).to_string())
}

/// 输入 `{"tempo":0.99}` → `{"cleared":false}`
pub fn is_cleared_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Request {
        tempo: f64,
    }
    let req: Request = parse_request(input_json)?;
    Ok(serde_json::json!({ "cleared": is_cleared(req.tempo) }).to_string())
}

/// 输入 `{"tempo":0.75}` → `{"tempo":0.8}`；顶档以上 → `{"tempo":null}`
pub fn next_tempo_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Request {
        tempo: f64,
    }
    let req: Request = parse_request(input_json)?;
    Ok(serde_json::json!({ "tempo": next_tempo(req.tempo) }).to_string())
}

/// 输入 `{"tempo":0.74}` → `{"tempo":0.7}`
pub fn nearest_tempo_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Request {
        tempo: f64,
    }
    let req: Request = parse_request(input_json)?;
    Ok(serde_json::json!({ "tempo": nearest_tempo(req.tempo) }).to_string())
}

/// 输入 `{"scoreId":null,"title":" 花非花 ","noteCount":12}`
/// → `{"key":"local|花非花|12"}`
pub fn score_progress_key_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Request {
        #[serde(default)]
        score_id: Option<String>,
        title: String,
        note_count: usize,
    }
    let req: Request = parse_request(input_json)?;
    let key = score_progress_key(req.score_id.as_deref(), &req.title, req.note_count);
    Ok(serde_json::json!({ "key": key }).to_string())
}

/// 输入 `{"prevBest":0.8,"tempo":0.9}` → `{"changed":true,"best":0.9}`。
///
/// 不变时 `best` 就是原值，调用方据此保住原对象引用。
pub fn record_tempo_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Request {
        #[serde(default)]
        prev_best: f64,
        tempo: f64,
    }
    let req: Request = parse_request(input_json)?;
    match record_tempo(req.prev_best, req.tempo) {
        Some(best) => Ok(serde_json::json!({ "changed": true, "best": best }).to_string()),
        None => Ok(serde_json::json!({ "changed": false, "best": req.prev_best }).to_string()),
    }
}

/// 输入 `{"bestA":1,"bestB":0.7,"fallback":0.6}` → `{"tempo":0.7}`
pub fn join_tempo_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Request {
        #[serde(default)]
        best_a: f64,
        #[serde(default)]
        best_b: f64,
        fallback: f64,
    }
    let req: Request = parse_request(input_json)?;
    Ok(serde_json::json!({
        "tempo": join_tempo(req.best_a, req.best_b, req.fallback)
    })
    .to_string())
}

/// 输入 `{"keys":["a","b"],"progress":{"a":1}}` → `{"count":1}`
pub fn cleared_count_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Request {
        keys: Vec<String>,
        #[serde(default)]
        progress: HashMap<String, f64>,
    }
    let req: Request = parse_request(input_json)?;
    Ok(serde_json::json!({ "count": cleared_count(&req.keys, &req.progress) }).to_string())
}

/// 输入 `{"keys":["a","b"],"progress":{"a":1}}` → `{"index":1}` / `{"index":null}`
pub fn next_uncleared_index_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Request {
        keys: Vec<String>,
        #[serde(default)]
        progress: HashMap<String, f64>,
    }
    let req: Request = parse_request(input_json)?;
    let index = next_uncleared_index(&req.keys, &req.progress);
    Ok(serde_json::json!({ "index": index }).to_string())
}

fn default_limit() -> i64 {
    3
}

/// 输入 `{"keys":[…],"progress":{…},"limit":3}`
/// → `{"points":[{"index":1,"best":0.6},…]}`
pub fn sticking_points_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Request {
        keys: Vec<String>,
        #[serde(default)]
        progress: HashMap<String, f64>,
        #[serde(default = "default_limit")]
        limit: i64,
    }
    let req: Request = parse_request(input_json)?;
    let points = sticking_points(&req.keys, &req.progress, req.limit);
    Ok(serde_json::json!({ "points": points }).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn book(pairs: &[(&str, f64)]) -> HashMap<String, f64> {
        pairs.iter().map(|(k, v)| ((*k).to_string(), *v)).collect()
    }

    fn keys(list: &[&str]) -> Vec<String> {
        list.iter().map(|k| (*k).to_string()).collect()
    }

    #[test]
    fn ladder_is_evenly_spaced_by_a_tenth() {
        assert_eq!(TEMPO_LADDER.len(), 6);
        for pair in TEMPO_LADDER.windows(2) {
            assert!((pair[1] - pair[0] - 0.1).abs() < 1e-9);
        }
        assert_eq!(TEMPO_LADDER[0], 0.5);
        assert_eq!(TEMPO_LADDER[5], 1.0);
    }

    #[test]
    fn next_tempo_starts_from_the_first_strictly_greater_step() {
        assert_eq!(next_tempo(0.6), Some(0.7));
        // 旧数据 0.75 → 0.8，不能退回 0.7（否则「再快一档」原地踏步）
        assert_eq!(next_tempo(0.75), Some(0.8));
        assert_eq!(next_tempo(1.0), None);
        assert_eq!(next_tempo(1.2), None);
    }

    #[test]
    fn next_tempo_from_below_the_ladder_climbs_to_the_first_step() {
        assert_eq!(next_tempo(0.0), Some(0.5));
        assert_eq!(next_tempo(0.45), Some(0.5));
    }

    #[test]
    fn only_full_tempo_counts_as_cleared() {
        assert!(is_cleared(1.0));
        assert!(!is_cleared(0.99));
        assert!(!is_cleared(0.0));
        // NaN 不满足 `>=`，与 JS 的 `NaN >= x === false` 一致
        assert!(!is_cleared(f64::NAN));
    }

    #[test]
    fn nearest_tempo_snaps_and_prefers_the_slower_step_when_it_is_truly_a_tie() {
        assert_eq!(nearest_tempo(0.74), 0.7);
        assert_eq!(nearest_tempo(0.76), 0.8);
        assert_eq!(nearest_tempo(3.0), 1.0);
        assert_eq!(nearest_tempo(-1.0), 0.5);
        // 0.65 看着是「正中间」，但 `0.7 - 0.65 < 0.65 - 0.6`（浮点表示所限），
        // 实际吸附到 0.7。这条断言的用处就是钉住「与原 TS 一致」。
        assert_eq!(nearest_tempo(0.65), 0.7);
    }

    #[test]
    fn score_key_prefers_community_id_and_trims_title() {
        assert_eq!(
            score_progress_key(Some("abc"), "花非花", 12),
            "abc|花非花|12"
        );
        assert_eq!(score_progress_key(None, " 花非花 ", 12), "local|花非花|12");
    }

    #[test]
    fn score_key_changes_when_the_note_count_changes() {
        // 谱改了音数 → 另一份进度，旧成绩不许挂到新的句上
        assert_ne!(
            score_progress_key(None, "花非花", 12),
            score_progress_key(None, "花非花", 13)
        );
    }

    #[test]
    fn record_tempo_never_goes_down() {
        assert_eq!(record_tempo(0.0, 0.8), Some(0.8));
        assert_eq!(record_tempo(0.8, 0.6), None);
        assert_eq!(record_tempo(0.8, 0.9), Some(0.9));
        // 相同档位也算「没变」：不写回、不重渲染
        assert_eq!(record_tempo(0.8, 0.8), None);
    }

    #[test]
    fn join_tempo_takes_the_slower_phrase() {
        assert_eq!(join_tempo(1.0, 0.7, 0.6), 0.7);
        assert_eq!(join_tempo(0.7, 1.0, 0.6), 0.7);
        assert_eq!(join_tempo(0.8, 0.8, 0.6), 0.8);
    }

    #[test]
    fn join_tempo_falls_back_for_unpracticed_phrases() {
        assert_eq!(join_tempo(1.0, 0.0, 0.6), 0.6);
        assert_eq!(join_tempo(0.0, 1.0, 0.6), 0.6);
        assert_eq!(join_tempo(0.0, 0.0, 0.9), 0.9);
        // 手选档位高于慢的那句时，以慢的为准（合练不低于手选）
        assert_eq!(join_tempo(0.5, 1.0, 0.9), 0.5);
    }

    #[test]
    fn cleared_count_only_counts_full_tempo() {
        let progress = book(&[("a", 1.0), ("b", 0.9), ("c", 1.0)]);
        assert_eq!(cleared_count(&keys(&["a", "b", "c"]), &progress), 2);
        assert_eq!(cleared_count(&keys(&["a", "b", "c", "d"]), &progress), 2);
        assert_eq!(cleared_count(&[], &progress), 0);
    }

    #[test]
    fn next_uncleared_index_follows_score_order() {
        let progress = book(&[("a", 1.0), ("b", 0.7), ("c", 1.0)]);
        assert_eq!(
            next_uncleared_index(&keys(&["a", "b", "c"]), &progress),
            Some(1)
        );
        let all = book(&[("a", 1.0), ("b", 1.0)]);
        assert_eq!(next_uncleared_index(&keys(&["a", "b"]), &all), None);
        assert_eq!(next_uncleared_index(&[], &all), None);
    }

    #[test]
    fn sticking_points_skip_unpracticed_and_cleared() {
        let progress = book(&[("b", 0.6), ("c", 1.0), ("d", 0.8)]);
        let got = sticking_points(&keys(&["a", "b", "c", "d"]), &progress, 3);
        // a 没练过（0）不进；c 到原速不进
        assert_eq!(
            got,
            vec![
                StickingPoint {
                    index: 1,
                    best: 0.6
                },
                StickingPoint {
                    index: 3,
                    best: 0.8
                },
            ]
        );
    }

    #[test]
    fn sticking_points_sort_by_tempo_then_score_order() {
        let progress = book(&[("a", 0.8), ("b", 0.5), ("c", 0.8), ("d", 0.6)]);
        let got = sticking_points(&keys(&["a", "b", "c", "d"]), &progress, 0);
        assert_eq!(
            got.iter().map(|p| p.index).collect::<Vec<_>>(),
            vec![1, 3, 0, 2]
        );
        assert_eq!(
            got.iter().map(|p| p.best).collect::<Vec<_>>(),
            vec![0.5, 0.6, 0.8, 0.8]
        );
    }

    #[test]
    fn sticking_points_respect_the_limit_and_zero_means_all() {
        let progress = book(&[("a", 0.5), ("b", 0.5), ("c", 0.5), ("d", 0.5), ("e", 0.5)]);
        let all = keys(&["a", "b", "c", "d", "e"]);
        assert_eq!(sticking_points(&all, &progress, 3).len(), 3);
        assert_eq!(sticking_points(&all, &progress, 2).len(), 2);
        assert_eq!(sticking_points(&all, &progress, 0).len(), 5);
        assert_eq!(sticking_points(&all, &progress, -1).len(), 5);
    }

    #[test]
    fn a_zero_tempo_is_not_a_sticking_point() {
        // 0 是「从来没走到过」，与 0.5×「走到了但抖」是两回事
        assert!(sticking_points(&keys(&["a"]), &book(&[("a", 0.0)]), 3).is_empty());
        assert!(sticking_points(&[], &book(&[]), 3).is_empty());
    }

    #[test]
    fn json_bridges_round_trip() {
        // 用 `Value` 比较而不是比字符串：`json!` 的键序是字典序不是书写序，
        // 调用方一律 `JSON.parse`，键序本来就不是契约。
        fn value(s: &str) -> serde_json::Value {
            serde_json::from_str(s).unwrap()
        }
        assert_eq!(
            value(&tempo_ladder_json().unwrap()),
            serde_json::json!({ "ladder": [0.5, 0.6, 0.7, 0.8, 0.9, 1.0] })
        );
        assert_eq!(
            value(&next_tempo_json(r#"{"tempo":0.75}"#).unwrap()),
            serde_json::json!({ "tempo": 0.8 })
        );
        assert_eq!(
            value(&next_tempo_json(r#"{"tempo":1}"#).unwrap()),
            serde_json::json!({ "tempo": null })
        );
        assert_eq!(
            value(
                &score_progress_key_json(r#"{"scoreId":null,"title":" 花非花 ","noteCount":12}"#)
                    .unwrap()
            ),
            serde_json::json!({ "key": "local|花非花|12" })
        );
        // 没升档时返回原值，调用方据此保住对象引用
        assert_eq!(
            value(&record_tempo_json(r#"{"prevBest":0.8,"tempo":0.6}"#).unwrap()),
            serde_json::json!({ "changed": false, "best": 0.8 })
        );
        assert_eq!(
            value(&join_tempo_json(r#"{"bestA":1,"bestB":0,"fallback":0.6}"#).unwrap()),
            serde_json::json!({ "tempo": 0.6 })
        );
        assert_eq!(
            value(&next_uncleared_index_json(r#"{"keys":["a","b"],"progress":{"a":1}}"#).unwrap()),
            serde_json::json!({ "index": 1 })
        );
        assert_eq!(
            value(&next_uncleared_index_json(r#"{"keys":["a"],"progress":{"a":1}}"#).unwrap()),
            serde_json::json!({ "index": null })
        );
        // limit 省略时默认 3（与前端 `stickingPoints` 的默认参数一致）
        let points = sticking_points_json(
            r#"{"keys":["a","b","c","d"],"progress":{"a":0.5,"b":0.5,"c":0.5,"d":0.5}}"#,
        )
        .unwrap();
        assert_eq!(points.matches("\"index\"").count(), 3);
    }

    #[test]
    fn bad_json_is_an_error_not_a_panic() {
        assert!(next_tempo_json("not json").is_err());
        assert!(score_progress_key_json(r#"{"title":"x"}"#).is_err());
    }
}
