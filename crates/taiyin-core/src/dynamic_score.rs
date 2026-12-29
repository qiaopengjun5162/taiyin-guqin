//! 动态谱结构化数据链、坐标异常报告、预览确认门与光效映射校验。
//!
//! 规格：`docs/sdd/dynamic-score/spec.md`。
//! 核心纪律：谱面/编码/演奏三层缺一不可；坐标对不上逐条报异常
//! 且不可发布，不静默；低清预览须经留记录的人工确认才能高清
//! 成片；高亮强度随时力度单调、光效时长随时值单调且封顶。

#[derive(Debug, Clone, PartialEq)]
pub enum DynamicScoreError {
    /// 三层数据链缺层或层内声明不合法，消息指明哪层。
    IncompleteChain(String),
    /// 预览→确认→成片迭代门被违反。
    InvalidRenderGate(String),
}

impl std::fmt::Display for DynamicScoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::IncompleteChain(msg) => write!(f, "动态谱数据链不完整: {msg}"),
            Self::InvalidRenderGate(msg) => write!(f, "动态谱成片迭代门非法: {msg}"),
        }
    }
}

impl std::error::Error for DynamicScoreError {}

/// 编码层的一个音：谱面归一化坐标 + 时间与力度。
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct EncodedNote {
    pub index: usize,
    /// 谱面归一化坐标，合法范围 [0,1]。
    pub x: f64,
    pub y: f64,
    pub start_beat: f64,
    pub duration_beats: f64,
    /// 力度 0–127，0 为无声（休止）。
    pub velocity: u8,
}

/// 动态谱包：谱面层 + 编码层 + 演奏层。
#[derive(Debug, Clone, PartialEq)]
pub struct DynamicScorePackage {
    /// 谱面层：哪页谱/哪份谱面的引用。
    pub score_ref: String,
    /// 谱面层声明分辨率（宽, 高）像素，须为正。
    pub score_resolution: (u32, u32),
    /// 编码层：带坐标的音符。
    pub notes: Vec<EncodedNote>,
    /// 演奏层：BPM 30–240、速度倍率 0.25–2.0。
    pub bpm: f64,
    pub speed: f64,
}

/// 校验三层数据链完整性（REQ-1）。坐标匹配的逐条审计见
/// [`audit_coordinate_match`]，本校验只管层齐全与参数合法。
pub fn validate_package(pkg: &DynamicScorePackage) -> Result<(), DynamicScoreError> {
    if pkg.score_ref.trim().is_empty() {
        return Err(DynamicScoreError::IncompleteChain(
            "缺谱面层：谱面引用为空".to_string(),
        ));
    }
    if pkg.score_resolution.0 == 0 || pkg.score_resolution.1 == 0 {
        return Err(DynamicScoreError::IncompleteChain(
            "谱面层未声明有效分辨率，「看得清」无从核".to_string(),
        ));
    }
    if pkg.notes.is_empty() {
        return Err(DynamicScoreError::IncompleteChain(
            "缺编码层：没有带坐标的音符".to_string(),
        ));
    }
    if !pkg.bpm.is_finite() || !(30.0..=240.0).contains(&pkg.bpm) {
        return Err(DynamicScoreError::IncompleteChain(format!(
            "演奏层 BPM {} 不在 30–240",
            pkg.bpm
        )));
    }
    if !pkg.speed.is_finite() || !(0.25..=2.0).contains(&pkg.speed) {
        return Err(DynamicScoreError::IncompleteChain(format!(
            "演奏层速度倍率 {} 不在 0.25–2.0",
            pkg.speed
        )));
    }
    let mut prev_start: Option<f64> = None;
    for note in &pkg.notes {
        if !(0.0..=1.0).contains(&note.x) || !(0.0..=1.0).contains(&note.y) {
            return Err(DynamicScoreError::IncompleteChain(format!(
                "编码层音符 {} 坐标 ({}, {}) 出谱面 [0,1]²",
                note.index, note.x, note.y
            )));
        }
        if !note.start_beat.is_finite() || note.start_beat < 0.0 {
            return Err(DynamicScoreError::IncompleteChain(format!(
                "编码层音符 {} 起始拍 {} 非法",
                note.index, note.start_beat
            )));
        }
        if !note.duration_beats.is_finite() || note.duration_beats <= 0.0 {
            return Err(DynamicScoreError::IncompleteChain(format!(
                "编码层音符 {} 时值 {} 非正",
                note.index, note.duration_beats
            )));
        }
        if note.velocity > 127 {
            return Err(DynamicScoreError::IncompleteChain(format!(
                "编码层音符 {} 力度 {} 超出 0–127",
                note.index, note.velocity
            )));
        }
        if let Some(prev) = prev_start
            && note.start_beat < prev
        {
            return Err(DynamicScoreError::IncompleteChain(format!(
                "编码层音符 {} 起始拍 {} 倒退（前一音 {prev}）",
                note.index, note.start_beat
            )));
        }
        prev_start = Some(note.start_beat);
    }
    Ok(())
}

/// 坐标匹配异常，逐条可定位（REQ-2）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CoordinateAnomaly {
    /// 期望存在的下标没有编码音符。
    MissingIndex(usize),
    /// 同一下标出现多次。
    DuplicateIndex(usize),
    /// 下标超出期望音符数。
    IndexOutOfRange(usize),
    /// 坐标出谱面 [0,1]²。
    CoordinateOutOfBounds(usize),
    /// 起始拍相对前一音倒退。
    StartBeatRegressed(usize),
}

/// 坐标匹配审计报告：匹配数 + 逐条异常。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CoordinateAudit {
    pub matched: usize,
    pub anomalies: Vec<CoordinateAnomaly>,
}

impl CoordinateAudit {
    /// 异常非空不可发布，不许带异常先发再说。
    pub fn publishable(&self) -> bool {
        self.anomalies.is_empty()
    }
}

/// 审计编码音符与期望音符数是否对齐（REQ-2）。
/// 异常逐条列出不合并；坐标用整数比较外的浮点范围判断，
/// NaN 坐标视为出界。
pub fn audit_coordinate_match(expected_count: usize, notes: &[EncodedNote]) -> CoordinateAudit {
    let mut anomalies = Vec::new();
    let mut seen = vec![0usize; expected_count];
    let mut prev_start: Option<f64> = None;
    for note in notes {
        if note.index >= expected_count {
            anomalies.push(CoordinateAnomaly::IndexOutOfRange(note.index));
        } else {
            seen[note.index] += 1;
            if seen[note.index] > 1 {
                anomalies.push(CoordinateAnomaly::DuplicateIndex(note.index));
            }
        }
        if !(0.0..=1.0).contains(&note.x) || !(0.0..=1.0).contains(&note.y) {
            anomalies.push(CoordinateAnomaly::CoordinateOutOfBounds(note.index));
        }
        if let Some(prev) = prev_start
            && note.start_beat < prev
        {
            anomalies.push(CoordinateAnomaly::StartBeatRegressed(note.index));
        }
        prev_start = Some(note.start_beat);
    }
    for (index, &count) in seen.iter().enumerate() {
        if count == 0 {
            anomalies.push(CoordinateAnomaly::MissingIndex(index));
        }
    }
    let matched = seen.iter().filter(|&&c| c == 1).count();
    CoordinateAudit { matched, anomalies }
}

/// 成片迭代阶段（REQ-3），顺序固定不可跳、不可倒退。
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum RenderStage {
    LowPreview,
    Confirmed,
    HighFinal,
}

/// 一次成片迭代的声明：当前阶段、分辨率、确认记录。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RenderIteration {
    pub stage: RenderStage,
    pub width_px: u32,
    /// 人工确认记录（谁确认/备注），确认及之后阶段必填。
    pub confirmation: Option<String>,
}

/// 校验预览→确认→高清的迭代链（REQ-3）。
pub fn validate_render_chain(chain: &[RenderIteration]) -> Result<(), DynamicScoreError> {
    if chain.is_empty() {
        return Err(DynamicScoreError::InvalidRenderGate(
            "迭代链为空，没有预览就谈不上成片".to_string(),
        ));
    }
    if chain[0].stage != RenderStage::LowPreview {
        return Err(DynamicScoreError::InvalidRenderGate(
            "迭代必须从低清预览开始".to_string(),
        ));
    }
    let mut preview_width: Option<u32> = None;
    let mut prev_stage: Option<RenderStage> = None;
    for step in chain {
        if step.width_px == 0 {
            return Err(DynamicScoreError::InvalidRenderGate(
                "阶段分辨率未声明".to_string(),
            ));
        }
        if let Some(prev) = prev_stage {
            if step.stage < prev {
                return Err(DynamicScoreError::InvalidRenderGate(
                    "阶段倒退：成片后不许回预览".to_string(),
                ));
            }
            if prev == RenderStage::LowPreview && step.stage == RenderStage::HighFinal {
                return Err(DynamicScoreError::InvalidRenderGate(
                    "跳过人工确认直接高清成片".to_string(),
                ));
            }
        }
        match step.stage {
            RenderStage::LowPreview => preview_width = Some(step.width_px),
            RenderStage::Confirmed | RenderStage::HighFinal => {
                match &step.confirmation {
                    Some(record) if !record.trim().is_empty() => {}
                    _ => {
                        return Err(DynamicScoreError::InvalidRenderGate(
                            "确认无记录：谁确认的必须留痕".to_string(),
                        ));
                    }
                }
                if step.stage == RenderStage::HighFinal
                    && let Some(pw) = preview_width
                    && step.width_px <= pw
                {
                    return Err(DynamicScoreError::InvalidRenderGate(format!(
                        "高清成片宽 {} 不大于预览宽 {pw}，名实不符",
                        step.width_px
                    )));
                }
            }
        }
        prev_stage = Some(step.stage);
    }
    Ok(())
}

/// 力度→高亮强度（REQ-4）：单调映射到 (0,1]，力度 0 不发光。
pub fn highlight_intensity(velocity: u8) -> f64 {
    if velocity == 0 {
        return 0.0;
    }
    // 平方根曲线：弱音也看得见，强音封顶 1。
    (f64::from(velocity.min(127)) / 127.0).sqrt()
}

/// 时值→光效时长秒（REQ-4）：每拍 0.6 秒、封顶 4 秒；
/// 时值非正或非有限返回 None，不猜。
pub fn glow_duration_sec(duration_beats: f64) -> Option<f64> {
    if !duration_beats.is_finite() || duration_beats <= 0.0 {
        return None;
    }
    Some((duration_beats * 0.6).min(4.0))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(index: usize, x: f64, start: f64) -> EncodedNote {
        EncodedNote {
            index,
            x,
            y: 0.5,
            start_beat: start,
            duration_beats: 1.0,
            velocity: 80,
        }
    }

    fn package() -> DynamicScorePackage {
        DynamicScorePackage {
            score_ref: "幽兰 第1页".to_string(),
            score_resolution: (2480, 3508),
            notes: vec![note(0, 0.1, 0.0), note(1, 0.3, 1.0), note(2, 0.5, 1.0)],
            bpm: 60.0,
            speed: 0.75,
        }
    }

    #[test]
    fn complete_chain_passes() {
        assert!(validate_package(&package()).is_ok());
    }

    #[test]
    fn missing_layer_and_bad_params_rejected() {
        let mut pkg = package();
        pkg.score_ref = " ".to_string();
        assert!(validate_package(&pkg).is_err());
        let mut pkg = package();
        pkg.score_resolution = (0, 3508);
        assert!(validate_package(&pkg).is_err());
        let mut pkg = package();
        pkg.notes.clear();
        assert!(validate_package(&pkg).is_err());
        let mut pkg = package();
        pkg.bpm = 300.0;
        assert!(validate_package(&pkg).is_err());
        let mut pkg = package();
        pkg.speed = 3.0;
        assert!(validate_package(&pkg).is_err());
        let mut pkg = package();
        pkg.notes[1].x = 1.2;
        assert!(validate_package(&pkg).is_err());
        let mut pkg = package();
        pkg.notes[2].start_beat = 0.5;
        assert!(validate_package(&pkg).is_err());
    }

    #[test]
    fn audit_reports_each_anomaly_and_blocks_publish() {
        let notes = vec![
            note(0, 0.1, 0.0),
            note(0, 0.2, 0.0),
            note(5, 1.5, 2.0),
            note(2, 0.5, 1.0),
        ];
        let audit = audit_coordinate_match(3, &notes);
        assert!(!audit.publishable());
        assert!(
            audit
                .anomalies
                .contains(&CoordinateAnomaly::DuplicateIndex(0))
        );
        assert!(
            audit
                .anomalies
                .contains(&CoordinateAnomaly::IndexOutOfRange(5))
        );
        assert!(
            audit
                .anomalies
                .contains(&CoordinateAnomaly::CoordinateOutOfBounds(5))
        );
        assert!(
            audit
                .anomalies
                .contains(&CoordinateAnomaly::StartBeatRegressed(2))
        );
        assert!(
            audit
                .anomalies
                .contains(&CoordinateAnomaly::MissingIndex(1))
        );
    }

    #[test]
    fn audit_aligned_is_publishable() {
        let audit = audit_coordinate_match(3, &package().notes);
        assert_eq!(audit.matched, 3);
        assert!(audit.anomalies.is_empty());
        assert!(audit.publishable());
    }

    fn step(stage: RenderStage, width: u32, confirmation: Option<&str>) -> RenderIteration {
        RenderIteration {
            stage,
            width_px: width,
            confirmation: confirmation.map(str::to_string),
        }
    }

    #[test]
    fn render_chain_preview_confirm_final_passes() {
        let chain = vec![
            step(RenderStage::LowPreview, 854, None),
            step(RenderStage::Confirmed, 854, Some("小乔 2026-12-29 确认")),
            step(RenderStage::HighFinal, 3840, Some("小乔 2026-12-29 确认")),
        ];
        assert!(validate_render_chain(&chain).is_ok());
    }

    #[test]
    fn render_gate_rejects_skip_unrecorded_fake_hd_and_regress() {
        let skip = vec![
            step(RenderStage::LowPreview, 854, None),
            step(RenderStage::HighFinal, 3840, Some("确认")),
        ];
        assert!(validate_render_chain(&skip).is_err());
        let unrecorded = vec![
            step(RenderStage::LowPreview, 854, None),
            step(RenderStage::Confirmed, 854, None),
        ];
        assert!(validate_render_chain(&unrecorded).is_err());
        let fake_hd = vec![
            step(RenderStage::LowPreview, 1920, None),
            step(RenderStage::Confirmed, 1920, Some("确认")),
            step(RenderStage::HighFinal, 1920, Some("确认")),
        ];
        assert!(validate_render_chain(&fake_hd).is_err());
        let regress = vec![
            step(RenderStage::LowPreview, 854, None),
            step(RenderStage::Confirmed, 854, Some("确认")),
            step(RenderStage::LowPreview, 854, None),
        ];
        assert!(validate_render_chain(&regress).is_err());
    }

    #[test]
    fn highlight_mapping_monotonic_and_capped() {
        assert_eq!(highlight_intensity(0), 0.0);
        assert!(highlight_intensity(40) < highlight_intensity(80));
        assert!(highlight_intensity(80) < highlight_intensity(127));
        assert_eq!(highlight_intensity(127), 1.0);
        assert_eq!(glow_duration_sec(0.0), None);
        assert_eq!(glow_duration_sec(-1.0), None);
        let short = glow_duration_sec(1.0).unwrap();
        let long = glow_duration_sec(4.0).unwrap();
        assert!(short < long);
        assert_eq!(glow_duration_sec(100.0), Some(4.0));
    }
}
