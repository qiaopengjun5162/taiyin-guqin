//! 槽位链与允许值集合 —— 按键配置的单一来源。
//!
//! 槽位顺序**不另写一份**，直接引用 [`crate::jianzi_rapid::slots_for_tone`]；
//! 本模块只负责把 `Slot` 转成 [`SlotKey`]，并给出每个音色下每个槽的允许值。

use std::collections::BTreeMap;

use crate::jianzi_rapid::slots_for_tone as rapid_slots_for_tone;
use crate::jianzi_text::JianziState;

use super::command::{SlotKey, get_slot};

pub const TONE_TYPES: [&str; 3] = ["散", "泛", "按"];
pub const RHYTHM_MODES: [&str; 3] = ["板", "散", "宕"];

pub const LEFT_FINGERS: [&str; 5] = ["大", "夕", "中", "亻", "跪"];
pub const HUI_POSITIONS: [&str; 13] = [
    "一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二", "十三",
];
pub const FEN_OPTIONS: [&str; 10] = [
    "一分", "二分", "三分", "四分", "五分", "六分", "七分", "八分", "九分", "半",
];
pub const SLIDE_MARKS: [&str; 21] = [
    "绰", "注", "急", "吟", "猱", "绰吟", "绰猱", "注吟", "注猱", "细吟", "细猱", "游吟", "游猱",
    "荡吟", "荡猱", "飞吟", "飞猱", "圆吟", "圆猱", "定吟", "定猱",
];
pub const STRUCTURE_MARKS: [&str; 5] = ["少息", "大息", "再作", "从头再作", "入拍"];
pub const RIGHT_ACTIONS: [&str; 26] = [
    "乇", "尸", "木", "乚", "勹", "剔", "丁", "倽", "抹挑", "勾剔", "抹勾", "打摘", "轮", "锁",
    "涓", "历", "拂", "半扶", "长锁", "短锁", "背锁", "圆锁", "半涓", "反涓", "叠涓", "连涓",
];
pub const STRING_NUMBERS: [&str; 7] = ["一", "二", "三", "四", "五", "六", "七"];

/// 某音色的槽位链（顺序来自连打文法）。
pub fn slots_for_tone(tone: &str) -> Vec<SlotKey> {
    rapid_slots_for_tone(tone)
        .iter()
        .copied()
        .map(SlotKey::from_rapid)
        .collect()
}

/// 某音色下某槽的允许值（散音没有左手 / 徽 / 分 / 装饰；装饰只对按音）。
pub fn options_for(tone: &str, slot: SlotKey) -> Vec<String> {
    let opts: &[&str] = match slot {
        SlotKey::ToneType => &TONE_TYPES,
        SlotKey::LeftFinger => {
            if tone == "散" {
                &[]
            } else {
                &LEFT_FINGERS
            }
        }
        SlotKey::Hui => {
            if tone == "散" {
                &[]
            } else {
                &HUI_POSITIONS
            }
        }
        SlotKey::Fen => {
            if tone == "散" {
                &[]
            } else {
                &FEN_OPTIONS
            }
        }
        SlotKey::Slide => {
            if tone == "按" {
                &SLIDE_MARKS
            } else {
                &[]
            }
        }
        SlotKey::RightAction => &RIGHT_ACTIONS,
        SlotKey::StringNumber => &STRING_NUMBERS,
        SlotKey::StructureMark => &STRUCTURE_MARKS,
    };
    opts.iter().map(|s| (*s).to_string()).collect()
}

/// 值是否在该音色该槽的允许集内。
pub fn value_allowed(tone: &str, slot: SlotKey, value: &str) -> bool {
    options_for(tone, slot).iter().any(|v| v == value)
}

/// 链上第一个未填的必填槽。
pub fn next_required(state: &JianziState, tone: &str) -> Option<SlotKey> {
    slots_for_tone(tone)
        .into_iter()
        .find(|slot| !slot.is_optional() && get_slot(state, *slot).is_none())
}

/// 除音色 / 节奏外是否没有任何部件（用于区分 Idle）。
pub fn is_empty_parts(state: &JianziState) -> bool {
    state.left_finger.is_none()
        && state.hui.is_none()
        && state.fen.is_none()
        && state.slide.is_none()
        && state.right_action.is_none()
        && state.string_number.is_none()
        && state.structure_mark.is_none()
}

/// 文本里是否含汉字（汉字走文本解析，字母数字走缩写 / 拼音）。
pub fn has_hanzi(text: &str) -> bool {
    text.chars()
        .any(|c| ('\u{3400}'..='\u{9FFF}').contains(&c) || ('\u{F900}'..='\u{FAFF}').contains(&c))
}

/// 槽位显示标签（前端渲染分区标题用，不含业务规则）。
pub fn slot_labels() -> BTreeMap<String, String> {
    let pairs = [
        (SlotKey::ToneType, "音色"),
        (SlotKey::LeftFinger, "左手"),
        (SlotKey::Hui, "徽位"),
        (SlotKey::Fen, "分位"),
        (SlotKey::Slide, "装饰"),
        (SlotKey::RightAction, "右手"),
        (SlotKey::StringNumber, "弦序"),
        (SlotKey::StructureMark, "结构记号"),
    ];
    pairs
        .into_iter()
        .map(|(slot, label)| (slot.name().to_string(), label.to_string()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slot_chains_match_rapid_counts() {
        assert_eq!(slots_for_tone("散").len(), 3);
        assert_eq!(slots_for_tone("泛").len(), 6);
        assert_eq!(slots_for_tone("按").len(), 7);
        assert!(!slots_for_tone("散").contains(&SlotKey::Slide));
        assert!(slots_for_tone("按").contains(&SlotKey::Slide));
    }

    #[test]
    fn san_has_no_left_hui_fen_or_slide() {
        for slot in [
            SlotKey::LeftFinger,
            SlotKey::Hui,
            SlotKey::Fen,
            SlotKey::Slide,
        ] {
            assert!(options_for("散", slot).is_empty(), "{}", slot.name());
        }
        assert!(value_allowed("散", SlotKey::RightAction, "勹"));
        assert!(!value_allowed("散", SlotKey::LeftFinger, "大"));
    }

    #[test]
    fn fan_and_an_have_hui_but_only_an_has_slide() {
        assert!(value_allowed("泛", SlotKey::Hui, "十三"));
        assert!(!value_allowed("泛", SlotKey::Slide, "绰"));
        assert!(value_allowed("按", SlotKey::Slide, "绰"));
    }

    #[test]
    fn option_sizes_match_default_keyboard() {
        assert_eq!(options_for("按", SlotKey::LeftFinger).len(), 5);
        assert_eq!(options_for("按", SlotKey::Hui).len(), 13);
        assert_eq!(options_for("按", SlotKey::Fen).len(), 10);
        assert_eq!(options_for("按", SlotKey::Slide).len(), 21);
        assert_eq!(options_for("按", SlotKey::RightAction).len(), 26);
        assert_eq!(options_for("按", SlotKey::StringNumber).len(), 7);
        assert_eq!(options_for("按", SlotKey::StructureMark).len(), 5);
    }

    #[test]
    fn next_required_walks_chain() {
        let mut state = JianziState {
            tone_type: Some("按".into()),
            ..Default::default()
        };
        assert_eq!(next_required(&state, "按"), Some(SlotKey::LeftFinger));
        state.left_finger = Some("大".into());
        assert_eq!(next_required(&state, "按"), Some(SlotKey::Hui));
        state.hui = Some("九".into());
        assert_eq!(next_required(&state, "按"), Some(SlotKey::RightAction));
        state.right_action = Some("勹".into());
        assert_eq!(next_required(&state, "按"), Some(SlotKey::StringNumber));
        state.string_number = Some("四".into());
        assert_eq!(next_required(&state, "按"), None);
    }

    #[test]
    fn empty_parts_ignores_tone_and_rhythm() {
        let state = JianziState {
            tone_type: Some("散".into()),
            rhythm_mode: Some("板".into()),
            ..Default::default()
        };
        assert!(is_empty_parts(&state));
        assert!(!is_empty_parts(&JianziState {
            right_action: Some("勹".into()),
            ..state
        }));
    }

    #[test]
    fn hanzi_detection() {
        assert!(has_hanzi("大九勾四"));
        assert!(has_hanzi("泛 大五三勾四"));
        assert!(!has_hanzi("djg4"));
        assert!(!has_hanzi("san"));
    }
}
