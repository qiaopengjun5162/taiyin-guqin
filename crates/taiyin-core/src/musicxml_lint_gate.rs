//! MusicXML 导出乐理门禁：schema 过了不等于乐理对。
//!
//! 借 musicxml-lint 的两层形状：官方 schema 先过，再查 schema
//! 表达不了的乐理自洽（逐小节逐声部拍数、有始无终、声部错位）。
//! 合法例外显式登记，且只免它该免的方向。纯校验，未接导出管线。

/// 合法例外：这些小节拍数不等于拍号是合法的，但须显式登记。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BarException {
    /// 弱起小节（只免不足）。
    Pickup,
    /// 末小节（只免不足）。
    LastBar,
    /// 标了 implicit 的小节（只免不足）。
    Implicit,
    /// 反复/双纵线旁的短小节（只免不足）。
    RepeatAdjacentShort,
    /// 一小节写成两小节（只免不足）。
    SplitBar,
    /// 自由拍 senza-misura（超满不足都免，容量可为零）。
    FreeTime,
    /// non-controlling：声部故意不同小节划分（都免）。
    NonControlling,
    /// forward 静默占时（只免不足）。
    ForwardSilence,
    /// cue 音符占时不属声部（只免超满）。
    CueNotes,
    /// 连音组 divisions 太粗装不下精确值（只免不足）。
    TupletCoarseDivisions,
    /// 音符跨小节线后回退到小节末（只免超满）。
    HeldOverBarline,
}

impl BarException {
    fn exempts_overfull(self) -> bool {
        matches!(
            self,
            Self::FreeTime | Self::NonControlling | Self::CueNotes | Self::HeldOverBarline
        )
    }
    fn exempts_underfull(self) -> bool {
        matches!(
            self,
            Self::Pickup
                | Self::LastBar
                | Self::Implicit
                | Self::RepeatAdjacentShort
                | Self::SplitBar
                | Self::FreeTime
                | Self::NonControlling
                | Self::ForwardSilence
                | Self::TupletCoarseDivisions
        )
    }
}

/// 一个声部在一个小节里的拍数账（毫拍，整数避免浮点）。
#[derive(Debug, Clone)]
pub struct BarVoice {
    pub part: String,
    pub bar: u32,
    pub voice: u32,
    /// 拍号容量（毫拍，如 4/4 = 4000）。
    pub capacity_milli: u32,
    /// 声部实际拍数（毫拍）。
    pub actual_milli: u32,
    pub exception: Option<BarException>,
}

/// 导出门禁输入。
#[derive(Debug, Clone)]
pub struct ExportGate {
    pub schema_version: String,
    pub schema_passed: bool,
    pub bars: Vec<BarVoice>,
    /// 有始无终项，如 "tie:P1/bar3"、"slur:..."、"beam:..."、"lyric:..."。
    pub unpaired: Vec<String>,
    /// 各声部在同一小节结束时间不一致（parts-apart）。
    pub parts_apart: bool,
    /// 声部错位是否标了 non-controlling（故意不同划分）。
    pub parts_apart_non_controlling: bool,
    pub bypass: bool,
}

/// 校验导出门禁；任一问题逐条点名返回 Err 列表。
pub fn validate_export_gate(gate: &ExportGate) -> Result<(), Vec<String>> {
    let mut errors = Vec::new();
    if gate.bypass {
        errors.push("绕过乐理门禁恒拒绝".to_string());
    }
    if gate.schema_version != "4.0" {
        errors.push(format!("schema 版本须为 4.0，实际 {}", gate.schema_version));
    }
    if !gate.schema_passed {
        errors.push("schema 未通过，不得导出".to_string());
    }
    if gate.bars.is_empty() {
        errors.push("空谱不得导出".to_string());
    }
    let mut seen = std::collections::HashSet::new();
    for b in &gate.bars {
        let id = format!("part {}, bar {}, voice {}", b.part, b.bar, b.voice);
        if b.part.trim().is_empty() {
            errors.push(format!("{id}: part 为空"));
        }
        if !seen.insert((b.part.clone(), b.bar, b.voice)) {
            errors.push(format!("{id}: 重复登记"));
        }
        if b.capacity_milli == 0 && b.exception != Some(BarException::FreeTime) {
            errors.push(format!("{id}: 容量为零只许自由拍"));
        }
        if b.actual_milli == 0 && b.exception != Some(BarException::ForwardSilence) {
            errors.push(format!("{id}: 实际拍数为零须登记 forward 静默例外"));
        }
        if b.actual_milli > b.capacity_milli && b.capacity_milli > 0 {
            match b.exception {
                Some(e) if e.exempts_overfull() => {}
                Some(_) => errors.push(format!(
                    "{id}: 声部 {} 毫拍超容量 {} 毫拍，所登记例外不免超满",
                    b.actual_milli, b.capacity_milli
                )),
                None => errors.push(format!(
                    "{id}: 声部 {} 毫拍超容量 {} 毫拍 [bar-overfull]",
                    b.actual_milli, b.capacity_milli
                )),
            }
        }
        if b.actual_milli < b.capacity_milli {
            match b.exception {
                Some(e) if e.exempts_underfull() => {}
                Some(_) => errors.push(format!(
                    "{id}: 声部 {} 毫拍不足容量 {} 毫拍，所登记例外不免不足",
                    b.actual_milli, b.capacity_milli
                )),
                None => errors.push(format!(
                    "{id}: 声部 {} 毫拍不足容量 {} 毫拍 [bar-underfull]",
                    b.actual_milli, b.capacity_milli
                )),
            }
        }
    }
    for u in &gate.unpaired {
        if u.trim().is_empty() {
            errors.push("有始无终项为空".to_string());
        } else {
            errors.push(format!("有始无终: {u}"));
        }
    }
    if gate.parts_apart && !gate.parts_apart_non_controlling {
        errors.push("声部错位 parts-apart，未标 non-controlling".to_string());
    }
    if errors.is_empty() {
        Ok(())
    } else {
        Err(errors)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bar(actual: u32, exception: Option<BarException>) -> BarVoice {
        BarVoice {
            part: "P1".into(),
            bar: 8,
            voice: 1,
            capacity_milli: 4000,
            actual_milli: actual,
            exception,
        }
    }
    fn gate(bars: Vec<BarVoice>) -> ExportGate {
        ExportGate {
            schema_version: "4.0".into(),
            schema_passed: true,
            bars,
            unpaired: vec![],
            parts_apart: false,
            parts_apart_non_controlling: false,
            bypass: false,
        }
    }

    #[test]
    fn five_beats_in_four_bar_blocked() {
        // 五拍样本：4/4 小节塞五拍必须拦下并点名。
        let err = validate_export_gate(&gate(vec![bar(5000, None)])).unwrap_err();
        assert!(err[0].contains("bar 8") && err[0].contains("bar-overfull"));
    }

    #[test]
    fn exact_bar_passes() {
        assert!(validate_export_gate(&gate(vec![bar(4000, None)])).is_ok());
    }

    #[test]
    fn schema_layer_first() {
        let mut g = gate(vec![bar(4000, None)]);
        g.schema_passed = false;
        assert!(validate_export_gate(&g).is_err());
        g.schema_passed = true;
        g.schema_version = "3.1".into();
        assert!(validate_export_gate(&g).is_err());
    }

    #[test]
    fn pickup_exempts_underfull_not_overfull() {
        assert!(validate_export_gate(&gate(vec![bar(1000, Some(BarException::Pickup))])).is_ok());
        assert!(
            validate_export_gate(&gate(vec![bar(5000, Some(BarException::Pickup))])).is_err()
        );
    }

    #[test]
    fn free_time_and_non_controlling_exempt_both() {
        assert!(
            validate_export_gate(&gate(vec![bar(7000, Some(BarException::FreeTime))])).is_ok()
        );
        assert!(validate_export_gate(&gate(vec![bar(
            1000,
            Some(BarException::NonControlling)
        )]))
        .is_ok());
    }

    #[test]
    fn underfull_without_exception_blocked() {
        let err = validate_export_gate(&gate(vec![bar(3000, None)])).unwrap_err();
        assert!(err[0].contains("bar-underfull"));
    }

    #[test]
    fn unpaired_named() {
        let mut g = gate(vec![bar(4000, None)]);
        g.unpaired = vec!["tie:P1/bar3".into()];
        let err = validate_export_gate(&g).unwrap_err();
        assert!(err.iter().any(|e| e.contains("tie:P1/bar3")));
    }

    #[test]
    fn parts_apart_needs_non_controlling() {
        let mut g = gate(vec![bar(4000, None)]);
        g.parts_apart = true;
        assert!(validate_export_gate(&g).is_err());
        g.parts_apart_non_controlling = true;
        assert!(validate_export_gate(&g).is_ok());
    }

    #[test]
    fn empty_duplicate_zero_capacity_rejected() {
        assert!(validate_export_gate(&gate(vec![])).is_err());
        assert!(validate_export_gate(&gate(vec![bar(4000, None), bar(4000, None)])).is_err());
        let mut b = bar(0, None);
        b.capacity_milli = 0;
        assert!(validate_export_gate(&gate(vec![b])).is_err());
    }

    #[test]
    fn bypass_always_rejected() {
        let mut g = gate(vec![bar(4000, None)]);
        g.bypass = true;
        assert!(validate_export_gate(&g).is_err());
    }
}
