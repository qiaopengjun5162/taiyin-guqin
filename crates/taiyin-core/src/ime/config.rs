//! 按键配置与槽位表的单一来源。
//!
//! 前端既有 `DEFAULT_KEYBOARD` 降级为「引擎未就绪时的回退值」；本模块是权威表。
//! 结果与 [`crate::jianzi_rapid::slots_for_tone`] 及各 `DEFAULT_KEYBOARD` 取值一致，
//! 由契约测试比对。

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::command::SlotKey;
use super::grammar;

/// 输入法配置：每个音色的槽位链、每个槽的允许值、显示标签、可省略槽。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export_to = "ImeConfig.ts")]
pub struct ImeConfig {
    #[serde(rename = "slotsByTone")]
    pub slots_by_tone: BTreeMap<String, Vec<SlotKey>>,
    /// 内层键用槽位名字符串而非 `SlotKey`：ts-rs 会把枚举键生成为
    /// `{ [key: SlotKey]: … }`，那不是合法 TS 索引签名；`string` 键可正常生成。
    #[serde(rename = "optionsByTone")]
    pub options_by_tone: BTreeMap<String, BTreeMap<String, Vec<String>>>,
    pub labels: BTreeMap<String, String>,
    #[serde(rename = "optionalSlots")]
    pub optional_slots: Vec<SlotKey>,
    #[serde(rename = "toneTypes")]
    pub tone_types: Vec<String>,
    #[serde(rename = "rhythmModes")]
    pub rhythm_modes: Vec<String>,
}

/// 生成配置（纯数据，不依赖全局状态）。
pub fn config() -> ImeConfig {
    let mut slots_by_tone = BTreeMap::new();
    let mut options_by_tone = BTreeMap::new();
    for tone in grammar::TONE_TYPES {
        slots_by_tone.insert(tone.to_string(), grammar::slots_for_tone(tone));
        let mut options = BTreeMap::new();
        for slot in SlotKey::ALL {
            options.insert(slot.name().to_string(), grammar::options_for(tone, slot));
        }
        options_by_tone.insert(tone.to_string(), options);
    }
    ImeConfig {
        slots_by_tone,
        options_by_tone,
        labels: grammar::slot_labels(),
        optional_slots: SlotKey::ALL
            .iter()
            .copied()
            .filter(|s| s.is_optional())
            .collect(),
        tone_types: grammar::TONE_TYPES
            .iter()
            .map(|s| (*s).to_string())
            .collect(),
        rhythm_modes: grammar::RHYTHM_MODES
            .iter()
            .map(|s| (*s).to_string())
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn config_matches_grammar_tables() {
        let cfg = config();
        for tone in grammar::TONE_TYPES {
            assert_eq!(
                cfg.slots_by_tone[tone],
                grammar::slots_for_tone(tone),
                "{tone} 槽位链"
            );
            for slot in SlotKey::ALL {
                assert_eq!(
                    cfg.options_by_tone[tone][slot.name()],
                    grammar::options_for(tone, slot),
                    "{tone}/{} 允许值",
                    slot.name()
                );
            }
        }
        assert_eq!(cfg.optional_slots.len(), 4);
        assert_eq!(cfg.tone_types, ["散", "泛", "按"]);
        assert_eq!(cfg.rhythm_modes, ["板", "散", "宕"]);
    }

    #[test]
    fn config_serializes_camel_case() {
        let value = serde_json::to_value(config()).expect("序列化");
        assert!(value.get("slotsByTone").is_some());
        assert!(value.get("optionsByTone").is_some());
        assert!(value.get("optionalSlots").is_some());
    }
}
