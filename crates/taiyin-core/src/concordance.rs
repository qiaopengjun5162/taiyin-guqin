//! 谱例溯源 —— 「这个字在哪些曲子里出现过」。
//!
//! # 为什么在核心里（2026-11-29 从 `apps/web/src/lib/score-concordance.ts` 迁入）
//!
//! 「一个谱字算不算同一个字」这个判断，迁移前在项目里有**两份实现**：
//!   - `apps/web/src/lib/score-concordance.ts` 的 `jianziSignature`
//!   - `apps/web/scripts/glyph-inventory.ts` 的 `signature`
//!
//! 两份都是「音色 | 左手 | 徽 | 分 | 走手音 | 右手 | 弦」七个槽拼字符串，
//! 连归一化的写法都一样（`leftFingerInfo(x)?.name ?? x`）。这种重复最危险的地方
//! 在于**它不会报错**：两份漂开后，检索会漏掉本该命中的谱例，而 `glyph-inventory`
//! 统计的「不同减字数」也会与检索口径不一致——但没有一处会红。
//!
//! 迁进核心之后，键只有一处定义。前端那两份都改成调这里。
//!
//! # 键里放什么（沿用原实现的取舍，勿轻易改）
//!
//! - `toneType` 必须算 —— 按音与泛音同形不同声，混起来会给出错的谱例
//! - `rhythmMode` 不算 —— 板/散/宕解释的是时值，不改这个字怎么写
//! - `slide` 要算 —— 「大九六绰勾四」与「大九六勾四」弹出的音高并不相同
//! - `stringNumber` 可忽略 —— 宽匹配（`ignore_string`）用的就是这一档，
//!   「大九勾四」与「大九勾二」是同一个动作格局

use serde::{Deserialize, Serialize};

use crate::explain::{left_finger, right_action};
use crate::jianzi_text::JianziState;

/// 谱字的检索键。
///
/// 音色或右手指法还没选时返回 `None`：这时用户还在拼字，查出来的是半截键，
/// 只能匹配到别的半截键，不如不查。
pub fn jianzi_signature(state: &JianziState, ignore_string: bool) -> Option<String> {
    let tone = state.tone_type.as_deref().filter(|s| !s.is_empty())?;
    let action_raw = state.right_action.as_deref().filter(|s| !s.is_empty())?;

    // 左手与右手指法都存在两套写法：键盘给偏旁（勹 = 勾），粘贴传统谱本给全字。
    // 不归一化就会「同一个字两个键」——拼出来的勹查不到导进来的勾。
    let finger = state
        .left_finger
        .as_deref()
        .filter(|s| !s.is_empty())
        .map(|f| left_finger(f).map_or_else(|| f.to_string(), |(name, _)| name.to_string()));
    let action =
        right_action(action_raw).map_or_else(|| action_raw.to_string(), |a| a.name.to_string());

    let slot = |v: &Option<String>| v.clone().unwrap_or_else(|| "-".to_string());

    let mut parts = vec![
        tone.to_string(),
        slot(&finger),
        slot(&state.hui),
        slot(&state.fen),
        slot(&state.slide),
        action,
    ];
    if !ignore_string {
        parts.push(slot(&state.string_number));
    }
    Some(parts.join("|"))
}

/// 「这个字在哪些曲子里出现过」的一处命中。
///
/// 只回下标，不回音符——核心不知道前端的 `NoteColumn` 里还有简谱、歌词、
/// 编辑态那些字段。调用方按 `score_index` / `note_index` 自己取。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConcordanceHit {
    /// 第几首曲谱（在调用方传入的数组里的下标）。
    pub score_index: usize,
    /// 这个音在曲谱里的下标（0 起）。
    pub note_index: usize,
    /// 第几句（0 起）；没切句时为 `None`。
    pub phrase_index: Option<usize>,
    /// `exact` = 同一个字（连弦号都一样）；`loose` = 同指法但换了弦。
    pub kind: HitKind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum HitKind {
    Exact,
    Loose,
}

/// 一首可参与检索的曲谱（只带检索需要的字段）。
#[derive(Debug, Clone, Deserialize)]
pub struct SearchableScore {
    pub notes: Vec<JianziState>,
    /// 句界（下标闭区间）。调用方用 `splitScorePhrases` 算好。
    #[serde(default)]
    pub phrases: Vec<PhraseSpan>,
}

#[derive(Debug, Clone, Copy, Deserialize)]
pub struct PhraseSpan {
    pub start: usize,
    pub end: usize,
}

/// 这个音落在第几句；没切句或下标越界时返回 `None`。
fn phrase_index_of(phrases: &[PhraseSpan], index: usize) -> Option<usize> {
    phrases
        .iter()
        .position(|span| index >= span.start && index <= span.end)
}

/// 默认返回上限。
pub const DEFAULT_LIMIT: usize = 24;

/// 在曲库里找这个字。
///
/// 规则只有一条，但要说清：**先按严匹配找，一处都没有才退到宽匹配。**
/// 不把两种结果混在一起列，是因为「同一字」和「同指法换了弦」对学琴的人
/// 是两件事——前者是「这句里也有它」，后者是「这个动作还能落在别处」。
/// 混着排会让前者被后者稀释，而前者才是他想找的。
pub fn find_concordance(
    target: &JianziState,
    scores: &[SearchableScore],
    limit: usize,
) -> Vec<ConcordanceHit> {
    let Some(strict_key) = jianzi_signature(target, false) else {
        return Vec::new();
    };
    let Some(loose_key) = jianzi_signature(target, true) else {
        return Vec::new();
    };

    // 弦号没选时严匹配不可能命中（真实谱字的弦号不会是 "-"），直接走宽匹配
    let strict_usable = target
        .string_number
        .as_deref()
        .is_some_and(|s| !s.is_empty());

    let mut strict = Vec::new();
    let mut loose = Vec::new();

    for (score_index, score) in scores.iter().enumerate() {
        for (note_index, state) in score.notes.iter().enumerate() {
            let Some(key) = jianzi_signature(state, true) else {
                continue;
            };
            if key != loose_key {
                continue;
            }
            let is_exact =
                strict_usable && jianzi_signature(state, false).as_deref() == Some(&strict_key);
            let hit = ConcordanceHit {
                score_index,
                note_index,
                phrase_index: phrase_index_of(&score.phrases, note_index),
                kind: if is_exact {
                    HitKind::Exact
                } else {
                    HitKind::Loose
                },
            };
            if is_exact {
                strict.push(hit);
            } else {
                loose.push(hit);
            }
        }
    }

    let hits = if strict.is_empty() { loose } else { strict };
    hits.into_iter().take(limit).collect()
}

// ──────────────────────────────────────────────
// JSON 桥接
// ──────────────────────────────────────────────

/// 输入 `{"target":{...},"scores":[...],"limit":24}`
/// 输出 `{"hits":[{"score_index":0,"note_index":3,"phrase_index":1,"kind":"exact"}]}`
///
/// 注意：核心回的是**下划线字段名**，前端要自己映射成 `scoreIndex` 之类。
/// 这里不改成 camelCase，是因为 `ConcordanceHit` 同时被 Rust 侧测试与
/// 未来可能的 CLI 使用，保持 Rust 习惯更一致。
pub fn find_concordance_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Request {
        target: JianziState,
        scores: Vec<SearchableScore>,
        #[serde(default)]
        limit: Option<usize>,
    }
    let req: Request =
        serde_json::from_str(input_json).map_err(|e| format!("请求体解析失败：{e}"))?;
    let hits = find_concordance(&req.target, &req.scores, req.limit.unwrap_or(DEFAULT_LIMIT));
    Ok(serde_json::json!({ "hits": hits }).to_string())
}

/// 输入 `{"state":{...},"ignoreString":false}` → 输出 `{"key":"按|大指|九|六分|-|勾|四"}`
pub fn jianzi_signature_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Request {
        state: JianziState,
        #[serde(rename = "ignoreString", default)]
        ignore_string: bool,
    }
    let req: Request =
        serde_json::from_str(input_json).map_err(|e| format!("请求体解析失败：{e}"))?;
    Ok(serde_json::json!({ "key": jianzi_signature(&req.state, req.ignore_string) }).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state(
        tone: &str,
        left: Option<&str>,
        hui: &str,
        fen: &str,
        action: &str,
        string: &str,
    ) -> JianziState {
        JianziState {
            tone_type: Some(tone.to_string()),
            left_finger: left.map(str::to_string),
            hui: Some(hui.to_string()),
            fen: Some(fen.to_string()),
            right_action: Some(action.to_string()),
            string_number: Some(string.to_string()),
            ..Default::default()
        }
    }

    #[test]
    fn signature_uses_normalized_names() {
        let s = state("按", Some("大"), "九", "六分", "勾", "四");
        assert_eq!(
            jianzi_signature(&s, false).unwrap(),
            "按|大指|九|六分|-|勾|四"
        );
    }

    #[test]
    fn signature_normalizes_radicals_and_full_glyphs() {
        // 键盘存偏旁 勹 / 夕，谱本存全字 勾 / 名 —— 必须归一到同一个键
        let radical = state("按", Some("夕"), "九", "六分", "勹", "四");
        let full = state("按", Some("名"), "九", "六分", "勾", "四");
        assert_eq!(
            jianzi_signature(&radical, false),
            jianzi_signature(&full, false)
        );
    }

    #[test]
    fn ignore_string_drops_trailing_slot() {
        let s = state("按", Some("大"), "九", "六分", "勾", "四");
        assert_eq!(jianzi_signature(&s, true).unwrap(), "按|大指|九|六分|-|勾");
        assert_ne!(jianzi_signature(&s, true), jianzi_signature(&s, false));
    }

    #[test]
    fn incomplete_state_has_no_key() {
        let mut s = state("按", Some("大"), "九", "六分", "勾", "四");
        s.right_action = None;
        assert!(jianzi_signature(&s, false).is_none());

        let mut s = state("按", Some("大"), "九", "六分", "勾", "四");
        s.tone_type = None;
        assert!(jianzi_signature(&s, false).is_none());
    }

    #[test]
    fn empty_string_slots_become_dash() {
        let s = JianziState {
            tone_type: Some("散".to_string()),
            right_action: Some("挑".to_string()),
            ..Default::default()
        };
        assert_eq!(jianzi_signature(&s, false).unwrap(), "散|-|-|-|-|挑|-");
    }

    fn score(notes: Vec<JianziState>, phrases: Vec<PhraseSpan>) -> SearchableScore {
        SearchableScore { notes, phrases }
    }

    #[test]
    fn exact_hits_win_over_loose_ones() {
        let target = state("按", Some("大"), "九", "六分", "勾", "四");
        let scores = vec![
            score(
                vec![state("按", Some("大"), "九", "六分", "勾", "四")],
                vec![],
            ),
            score(
                vec![state("按", Some("大"), "九", "六分", "勾", "二")],
                vec![],
            ),
        ];
        let hits = find_concordance(&target, &scores, 24);
        assert_eq!(hits.len(), 1, "有严匹配时不该出现宽匹配");
        assert_eq!(hits[0].score_index, 0);
        assert_eq!(hits[0].kind, HitKind::Exact);
    }

    #[test]
    fn loose_hits_used_when_no_exact_match() {
        let target = state("按", Some("大"), "九", "六分", "勾", "四");
        let scores = vec![score(
            vec![
                state("按", Some("大"), "九", "六分", "勾", "二"),
                state("按", Some("大"), "九", "六分", "勾", "六"),
            ],
            vec![],
        )];
        let hits = find_concordance(&target, &scores, 24);
        assert_eq!(hits.len(), 2);
        assert!(hits.iter().all(|h| h.kind == HitKind::Loose));
    }

    #[test]
    fn missing_string_goes_straight_to_loose() {
        let mut target = state("按", Some("大"), "九", "六分", "勾", "四");
        target.string_number = None;
        let scores = vec![score(
            vec![state("按", Some("大"), "九", "六分", "勾", "四")],
            vec![],
        )];
        let hits = find_concordance(&target, &scores, 24);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].kind, HitKind::Loose, "没选弦号时不该报严匹配");
    }

    #[test]
    fn limit_is_respected() {
        let target = state("按", Some("大"), "九", "六分", "勾", "四");
        let notes = vec![state("按", Some("大"), "九", "六分", "勾", "四"); 10];
        let scores = vec![score(notes, vec![])];
        assert_eq!(find_concordance(&target, &scores, 3).len(), 3);
    }

    #[test]
    fn phrase_index_is_reported() {
        let target = state("按", Some("大"), "九", "六分", "勾", "四");
        let scores = vec![score(
            vec![
                state("散", None, "", "", "挑", "一"),
                state("按", Some("大"), "九", "六分", "勾", "四"),
            ],
            vec![
                PhraseSpan { start: 0, end: 0 },
                PhraseSpan { start: 1, end: 1 },
            ],
        )];
        let hits = find_concordance(&target, &scores, 24);
        assert_eq!(hits[0].note_index, 1);
        assert_eq!(hits[0].phrase_index, Some(1));
    }

    #[test]
    fn no_phrases_gives_null_phrase_index() {
        let target = state("按", Some("大"), "九", "六分", "勾", "四");
        let scores = vec![score(
            vec![state("按", Some("大"), "九", "六分", "勾", "四")],
            vec![],
        )];
        let hits = find_concordance(&target, &scores, 24);
        assert_eq!(hits[0].phrase_index, None);
    }

    #[test]
    fn incomplete_target_finds_nothing() {
        let mut target = state("按", Some("大"), "九", "六分", "勾", "四");
        target.right_action = None;
        let scores = vec![score(
            vec![state("按", Some("大"), "九", "六分", "勾", "四")],
            vec![],
        )];
        assert!(find_concordance(&target, &scores, 24).is_empty());
    }

    #[test]
    fn json_bridge_roundtrip() {
        let out = jianzi_signature_json(
            r#"{"state":{"toneType":"按","leftFinger":"大","hui":"九","fen":"六分","rightAction":"勾","stringNumber":"四"}}"#,
        )
        .expect("应可生成键");
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["key"], "按|大指|九|六分|-|勾|四");

        let out = find_concordance_json(
            r#"{"target":{"toneType":"按","leftFinger":"大","hui":"九","fen":"六分","rightAction":"勾","stringNumber":"四"},
                "scores":[{"notes":[{"toneType":"按","leftFinger":"大","hui":"九","fen":"六分","rightAction":"勾","stringNumber":"四"}]}]}"#,
        )
        .expect("应可检索");
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["hits"].as_array().unwrap().len(), 1);
        assert_eq!(v["hits"][0]["kind"], "exact");
    }
}
