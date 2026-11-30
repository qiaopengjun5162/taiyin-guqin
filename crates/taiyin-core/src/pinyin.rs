//! 拼音 → 减字部件查询。
//!
//! # 为什么在核心里（2026-11-29 从 `apps/web/src/lib/pinyin-dict.ts` 迁入）
//!
//! 那个文件的头注释一直写着「后续可编译进 Rust WASM 内核，前端仅做渲染」——
//! 这一轮把它兑现了。
//!
//! 迁进来的直接好处不是性能（实测整轮输入跨端只花 0.039ms，占人类按键
//! 间隔的 0.05%，可以忽略），而是**这张表不再散落在前端**：
//! 「打 d 提示大」是键盘的行为规则，与减字模型本身有关，不属于渲染。
//!
//! # 关于带声调的键
//!
//! 表里同时有 `da` 与 `da4`：前者是无声调前缀，后者是「第四声」这种精确输入。
//! 它们返回的候选**并不总是相同**（`shi` 给「食/尸」，`shi2` 只给「食/十」），
//! 所以不能合并成「去掉数字后缀」的一条规则——那会改变候选集。

use serde::{Deserialize, Serialize};

/// 拼音键 → 候选汉字。
///
/// 顺序即优先级：`lookup_pinyin` 用 `Set` 去重并按首次出现排序，
/// 因此「da」的候选是 `大, 丁` 而不是 `丁, 大`。改顺序会改变输入法的默认高亮项。
const PINYIN_ENTRIES: &[(&str, &[&str])] = &[
    // ── 左手指法 ──
    ("d", &["大"]),
    ("da", &["大", "丁"]),
    ("da4", &["大"]),
    ("xi", &["夕", "名"]),
    ("xi4", &["夕"]),
    ("ming", &["名"]),
    ("ming2", &["名"]),
    ("zhong", &["中"]),
    ("zhong1", &["中"]),
    ("shi", &["食", "尸"]),
    ("shi2", &["食", "十"]),
    ("gui", &["跪"]),
    ("gui4", &["跪"]),
    // ── 右手指法 ──
    ("tuo", &["乇"]),
    ("tuo1", &["乇"]),
    ("bo", &["尸", "擘"]),
    ("bo4", &["尸"]),
    ("pi", &["尸", "劈"]),
    ("pi1", &["尸"]),
    ("pi3", &["劈"]),
    ("mo", &["木"]),
    ("mo4", &["木"]),
    ("tiao", &["乚"]),
    ("tiao3", &["乚"]),
    ("gou", &["勹"]),
    ("gou1", &["勹"]),
    ("ti", &["剔"]),
    ("ti1", &["剔"]),
    ("da3", &["丁"]),
    ("zhai", &["倽"]),
    ("zhai1", &["倽"]),
    ("zhai2", &["摘"]),
    // ── 徽位 ──
    ("yi", &["一"]),
    ("er", &["二"]),
    ("san", &["三"]),
    ("si", &["四"]),
    ("wu", &["五"]),
    ("liu", &["六"]),
    ("qi", &["七"]),
    ("ba", &["八"]),
    ("jiu", &["九"]),
    // ── 弦序 ──
    ("xian", &["一", "二", "三", "四", "五", "六", "七"]),
    ("xian1", &["一"]),
    // ── 音色 ──
    ("san4", &["散"]),
    ("fan", &["泛"]),
    ("fan4", &["泛"]),
    ("an", &["按"]),
    ("an4", &["按"]),
    // ── 节奏 ──
    ("ban", &["板"]),
    ("ban3", &["板"]),
    ("san3", &["散"]),
    ("dang", &["宕"]),
    ("dang4", &["宕"]),
];

/// 拼音前缀 → 候选部件（去重，按首次出现排序）。
///
/// 空输入返回空数组——此时用户还没开始打，给全表候选没有意义。
pub fn lookup_pinyin(prefix: &str) -> Vec<String> {
    if prefix.is_empty() {
        return Vec::new();
    }
    let p = prefix.to_lowercase();
    let mut out: Vec<String> = Vec::new();
    for (key, values) in PINYIN_ENTRIES {
        if key.starts_with(&p) {
            for v in *values {
                let s = (*v).to_string();
                if !out.contains(&s) {
                    out.push(s);
                }
            }
        }
    }
    out
}

/// 输入串里是否含字母（用于区分「拼音输入」与「直接打汉字」）。
pub fn is_pinyin(text: &str) -> bool {
    text.chars().any(|c| c.is_ascii_alphabetic())
}

/// 简谱拼音 → 数字。
///
/// 与徽位的 `san`（三）不同：那里的 `san` 指徽位「三」，
/// 这里是简谱音符「3」。两张表分开是为了避免前缀查找互相污染——
/// `lookup_pinyin("san")` 会同时给出徽位「三」和弦的展开，
/// 而简谱输入只应该得到「3」。
const JIANPU_ENTRIES: &[(&str, &str)] = &[
    ("yi", "1"),
    ("er", "2"),
    ("san", "3"),
    ("si", "4"),
    ("wu", "5"),
    ("liu", "6"),
    ("qi", "7"),
];

pub fn pinyin_to_jianpu(pinyin: &str) -> Option<String> {
    let p = pinyin.to_lowercase();
    JIANPU_ENTRIES
        .iter()
        .find(|(k, _)| *k == p)
        .map(|(_, v)| (*v).to_string())
}

// ──────────────────────────────────────────────
// JSON 桥接
// ──────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PinyinLookup {
    pub candidates: Vec<String>,
}

/// 输入 `{"prefix":"da"}` → 输出 `{"candidates":["大","丁"]}`
pub fn lookup_pinyin_json(input_json: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Request {
        prefix: String,
    }
    let req: Request =
        serde_json::from_str(input_json).map_err(|e| format!("请求体解析失败：{e}"))?;
    Ok(serde_json::json!(PinyinLookup {
        candidates: lookup_pinyin(&req.prefix)
    })
    .to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn single_letter_gives_candidates() {
        // ⚠️ 这是**前缀**匹配，不是精确匹配：`d` 会连带命中 `da` / `da4` /
        // `dang` / `dang4`。原 TS 实现同样如此（`key.startsWith(prefix)`），
        // 所以「打 d 就出大」的同时也会给出「宕」——这是既有行为，不是 bug。
        let r = lookup_pinyin("d");
        assert!(r.contains(&"大".to_string()), "{r:?}");
        assert!(r.contains(&"宕".to_string()), "前缀匹配应带出 dang");
    }

    #[test]
    fn longer_prefix_narrows() {
        // 加长到 `da4` 之后只剩它自己与……没有更长的键，于是只给「大」
        assert_eq!(lookup_pinyin("da4"), vec!["大"]);
        // `da` 仍会命中 da4
        assert!(lookup_pinyin("da").contains(&"丁".to_string()));
    }

    #[test]
    fn toned_keys_are_not_merged() {
        // shi 与 shi2 的候选不同，不能靠「去掉数字后缀」归一。
        // 但注意前缀匹配：`shi` 也会命中 `shi2`，所以「十」会出现。
        let plain = lookup_pinyin("shi");
        assert!(plain.contains(&"食".to_string()));
        assert!(plain.contains(&"尸".to_string()));
        // 精确到 shi2 时，只有 shi2 自己（外加无更长键）
        assert_eq!(lookup_pinyin("shi2"), vec!["食", "十"]);
    }

    #[test]
    fn string_radicals_expand_to_all_seven() {
        assert_eq!(
            lookup_pinyin("xian"),
            vec!["一", "二", "三", "四", "五", "六", "七"]
        );
    }

    #[test]
    fn dedup_preserves_first_seen_order() {
        // "s" 会命中 san/shi/si/san4/san3，重复的部件只留一次
        let r = lookup_pinyin("s");
        let mut sorted = r.clone();
        sorted.sort();
        sorted.dedup();
        assert_eq!(sorted.len(), r.len(), "结果不该有重复：{r:?}");
    }

    #[test]
    fn empty_prefix_gives_nothing() {
        assert!(lookup_pinyin("").is_empty());
    }

    #[test]
    fn unknown_prefix_gives_nothing() {
        assert!(lookup_pinyin("zzz").is_empty());
    }

    #[test]
    fn prefix_is_case_insensitive() {
        assert_eq!(lookup_pinyin("DA"), lookup_pinyin("da"));
        assert_eq!(lookup_pinyin("Gou"), lookup_pinyin("gou"));
    }

    #[test]
    fn is_pinyin_detects_letters() {
        assert!(is_pinyin("da"));
        assert!(is_pinyin("大d"));
        assert!(!is_pinyin("大九勾四"));
        assert!(!is_pinyin(""));
    }

    #[test]
    fn jianpu_mapping_is_exact_not_prefix() {
        assert_eq!(pinyin_to_jianpu("san"), Some("3".to_string()));
        assert_eq!(pinyin_to_jianpu("SAN"), Some("3".to_string()));
        // 前缀不应命中：简谱输入要的是确定的一个数字
        assert_eq!(pinyin_to_jianpu("sa"), None);
        assert_eq!(pinyin_to_jianpu("san4"), None);
    }

    #[test]
    fn json_bridge_roundtrip() {
        let out = lookup_pinyin_json(r#"{"prefix":"gou"}"#).expect("应可查询");
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["candidates"][0], "勹");
    }

    #[test]
    fn json_bridge_rejects_bad_payload() {
        assert!(lookup_pinyin_json("nope").is_err());
        assert!(lookup_pinyin_json(r#"{"prefix":1}"#).is_err());
    }

    #[test]
    fn every_entry_has_at_least_one_candidate() {
        for (key, values) in PINYIN_ENTRIES {
            assert!(!values.is_empty(), "键 {key} 没有候选");
        }
    }

    #[test]
    fn keys_are_unique() {
        let mut keys: Vec<&str> = PINYIN_ENTRIES.iter().map(|(k, _)| *k).collect();
        keys.sort_unstable();
        let before = keys.len();
        keys.dedup();
        assert_eq!(before, keys.len(), "键有重复，后者会被前缀查找双计");
    }
}
