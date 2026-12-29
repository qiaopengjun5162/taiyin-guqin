//! 乐谱排版布局核心契约校验：中间表示、命令式测量、非线性
//! 间距、统一度量、分层测试与多输入源共用核心。
//!
//! 规格：`docs/sdd/score-layout/spec.md`。
//! 核心纪律：布局输出与渲染器无关的盒子 IR，渲染器不替布局
//! 猜；先测量后放置，顺序可复现；时值间距单调且次线性；
//! 度量统一 staff space 不混绝对单位；布局逻辑靠 ASCII 夹具
//! 验、像素靠带容差的黄金截图验；多输入源共用同一核心，
//! 差异在适配层消化不在核心开分支。

use std::collections::HashSet;

#[derive(Debug, Clone, PartialEq)]
pub enum ScoreLayoutError {
    /// 中间表示或测量顺序不合法。
    InvalidIr(String),
    /// 间距/度量口径不合法。
    InvalidMetrics(String),
    /// 分层测试记录或输入源声明不合法。
    InvalidContract(String),
}

impl std::fmt::Display for ScoreLayoutError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidIr(msg) => write!(f, "布局中间表示非法: {msg}"),
            Self::InvalidMetrics(msg) => write!(f, "布局间距/度量非法: {msg}"),
            Self::InvalidContract(msg) => write!(f, "布局契约声明非法: {msg}"),
        }
    }
}

impl std::error::Error for ScoreLayoutError {}

/// 布局 IR 的一个盒子：位置尺寸以 staff space 为单位（REQ-4）。
#[derive(Debug, Clone, PartialEq)]
pub struct LayoutBox {
    pub id: String,
    /// 盒子种类，如 `jianzi` / `jianpu` / `staff-note` / `tab`。
    pub kind: String,
    /// 源元素引用（哪一音/哪一列），不能为空。
    pub source_ref: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// 布局中间表示：盒子清单 + 是否绑定了渲染器专属坐标系。
#[derive(Debug, Clone, PartialEq)]
pub struct LayoutIr {
    pub boxes: Vec<LayoutBox>,
    /// 非空表示 IR 携带了某渲染器的专属声明，违反解耦（REQ-1）。
    pub renderer_binding: Option<String>,
}

/// 校验布局 IR 合法性（REQ-1）。
pub fn validate_ir(ir: &LayoutIr) -> Result<(), ScoreLayoutError> {
    if let Some(binding) = &ir.renderer_binding {
        return Err(ScoreLayoutError::InvalidIr(format!(
            "IR 绑定渲染器专属声明「{binding}」，布局与渲染未解耦"
        )));
    }
    if ir.boxes.is_empty() {
        return Err(ScoreLayoutError::InvalidIr("IR 无盒子".to_string()));
    }
    let mut seen = HashSet::new();
    for b in &ir.boxes {
        if b.id.trim().is_empty() || !seen.insert(b.id.as_str()) {
            return Err(ScoreLayoutError::InvalidIr(format!(
                "盒子 id「{}」为空或重复",
                b.id
            )));
        }
        if b.kind.trim().is_empty() {
            return Err(ScoreLayoutError::InvalidIr(format!(
                "盒子 {} 种类为空",
                b.id
            )));
        }
        if b.source_ref.trim().is_empty() {
            return Err(ScoreLayoutError::InvalidIr(format!(
                "盒子 {} 源元素引用为空，渲染器无从溯源",
                b.id
            )));
        }
        if !b.x.is_finite() || !b.y.is_finite() {
            return Err(ScoreLayoutError::InvalidIr(format!(
                "盒子 {} 坐标 ({}, {}) 非有限",
                b.id, b.x, b.y
            )));
        }
        if !b.width.is_finite() || b.width <= 0.0 || !b.height.is_finite() || b.height <= 0.0 {
            return Err(ScoreLayoutError::InvalidIr(format!(
                "盒子 {} 尺寸 {}×{} 非正",
                b.id, b.width, b.height
            )));
        }
    }
    Ok(())
}

/// 一盒的命令式布局步骤序：先测量，后放置（REQ-2）。
#[derive(Debug, Clone, PartialEq)]
pub struct MeasurePlaceStep {
    pub box_id: String,
    pub measure_order: usize,
    pub place_order: usize,
}

/// 校验命令式测量顺序（REQ-2）：每盒放置序大于自身测量序，
/// 全部序数互不重复，步骤引用的盒子必须在 IR 中。
pub fn validate_measure_place(
    ir: &LayoutIr,
    steps: &[MeasurePlaceStep],
) -> Result<(), ScoreLayoutError> {
    let ids: HashSet<&str> = ir.boxes.iter().map(|b| b.id.as_str()).collect();
    let mut orders = HashSet::new();
    let mut stepped = HashSet::new();
    for s in steps {
        if !ids.contains(s.box_id.as_str()) {
            return Err(ScoreLayoutError::InvalidIr(format!(
                "步骤引用 IR 中不存在的盒子 {}",
                s.box_id
            )));
        }
        if !stepped.insert(s.box_id.as_str()) {
            return Err(ScoreLayoutError::InvalidIr(format!(
                "盒子 {} 测量/放置步骤重复声明",
                s.box_id
            )));
        }
        if s.place_order <= s.measure_order {
            return Err(ScoreLayoutError::InvalidIr(format!(
                "盒子 {} 未测先放：测量序 {} 放置序 {}",
                s.box_id, s.measure_order, s.place_order
            )));
        }
        for order in [s.measure_order, s.place_order] {
            if !orders.insert(order) {
                return Err(ScoreLayoutError::InvalidIr(format!(
                    "布局步骤序 {order} 重复，顺序含糊不可复现"
                )));
            }
        }
    }
    if stepped.len() != ids.len() {
        return Err(ScoreLayoutError::InvalidIr(format!(
            "IR 共 {} 盒，测量/放置步骤只覆盖 {} 盒",
            ids.len(),
            stepped.len()
        )));
    }
    Ok(())
}

/// 校验时值→间距采样表的非线性口径（REQ-3）：时值严格递增、
/// 间距为正且单调递增、时值翻倍间距增幅小于翻倍（次线性）。
pub fn validate_spacing_samples(samples: &[(f64, f64)]) -> Result<(), ScoreLayoutError> {
    if samples.len() < 2 {
        return Err(ScoreLayoutError::InvalidMetrics(
            "间距采样至少两点才能验单调与次线性".to_string(),
        ));
    }
    for (i, &(duration, spacing)) in samples.iter().enumerate() {
        if !duration.is_finite() || duration <= 0.0 || !spacing.is_finite() || spacing <= 0.0 {
            return Err(ScoreLayoutError::InvalidMetrics(format!(
                "间距采样第 {i} 点 (时值 {duration}, 间距 {spacing}) 非正"
            )));
        }
        if i > 0 {
            let (prev_d, prev_s) = samples[i - 1];
            if duration <= prev_d {
                return Err(ScoreLayoutError::InvalidMetrics(format!(
                    "间距采样时值未严格递增：{prev_d} 后是 {duration}"
                )));
            }
            if spacing <= prev_s {
                return Err(ScoreLayoutError::InvalidMetrics(format!(
                    "间距非单调：时值 {prev_d}→{duration} 间距 {prev_s}→{spacing}"
                )));
            }
            // 次线性：间距比须小于时值比（长音不按比例撑爆行宽）。
            if spacing / prev_s >= duration / prev_d {
                return Err(ScoreLayoutError::InvalidMetrics(format!(
                    "间距非次线性：时值 {prev_d}→{duration} 间距 {prev_s}→{spacing} 按比例撑宽"
                )));
            }
        }
    }
    Ok(())
}

/// 度量单位声明：只许 staff space（REQ-4，SMuFL 口径）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MetricUnit {
    StaffSpace,
    Pixel,
    Point,
}

/// 一条字形度量（五线符号与减字部件共用一张表）。
#[derive(Debug, Clone, PartialEq)]
pub struct GlyphMetric {
    pub name: String,
    pub advance_width: f64,
    pub bbox_width: f64,
    pub bbox_height: f64,
}

/// 校验统一度量表（REQ-4）。
pub fn validate_glyph_metrics(
    unit: MetricUnit,
    metrics: &[GlyphMetric],
) -> Result<(), ScoreLayoutError> {
    if unit != MetricUnit::StaffSpace {
        return Err(ScoreLayoutError::InvalidMetrics(
            "度量单位不是 staff space，混绝对单位会让同一 IR 在不同渲染尺寸下错位".to_string(),
        ));
    }
    if metrics.is_empty() {
        return Err(ScoreLayoutError::InvalidMetrics("度量表为空".to_string()));
    }
    let mut seen = HashSet::new();
    for m in metrics {
        if m.name.trim().is_empty() || !seen.insert(m.name.as_str()) {
            return Err(ScoreLayoutError::InvalidMetrics(format!(
                "字形度量名「{}」为空或重复",
                m.name
            )));
        }
        for (label, value) in [
            ("推进宽", m.advance_width),
            ("包围盒宽", m.bbox_width),
            ("包围盒高", m.bbox_height),
        ] {
            if !value.is_finite() || value <= 0.0 {
                return Err(ScoreLayoutError::InvalidMetrics(format!(
                    "字形 {} {label} {value} 非正",
                    m.name
                )));
            }
        }
    }
    Ok(())
}

/// 分层测试记录（REQ-5）：ASCII 夹具层 + 黄金截图层。
#[derive(Debug, Clone, PartialEq)]
pub struct LayeredTestRecord {
    /// ASCII 夹具数量（布局逻辑层），必须为正。
    pub ascii_fixtures: usize,
    /// 黄金截图数量（渲染像素层），可为零。
    pub golden_screenshots: usize,
    /// 黄金截图像素容差声明；有截图时必须声明且为正。
    pub golden_tolerance: Option<f64>,
    /// 黄金截图平台声明；有截图时必须非空。
    pub golden_platform: Option<String>,
}

/// 校验分层测试记录（REQ-5）。
pub fn validate_layered_tests(record: &LayeredTestRecord) -> Result<(), ScoreLayoutError> {
    if record.ascii_fixtures == 0 {
        return Err(ScoreLayoutError::InvalidContract(
            "缺 ASCII 夹具层：布局错位不能只靠黄金截图发现".to_string(),
        ));
    }
    if record.golden_screenshots > 0 {
        match record.golden_tolerance {
            Some(t) if t.is_finite() && t > 0.0 => {}
            _ => {
                return Err(ScoreLayoutError::InvalidContract(
                    "黄金截图未声明正容差，跨平台像素逐位相等必然假红".to_string(),
                ));
            }
        }
        match &record.golden_platform {
            Some(p) if !p.trim().is_empty() => {}
            _ => {
                return Err(ScoreLayoutError::InvalidContract(
                    "黄金截图未声明平台，截图基线无从复现".to_string(),
                ));
            }
        }
    }
    Ok(())
}

/// 一个输入源的布局核心声明（REQ-6）。
#[derive(Debug, Clone, PartialEq)]
pub struct InputSourceDecl {
    /// 输入源名，如 `jianzi` / `jianpu-text` / `musicxml`。
    pub name: String,
    /// 适配到的布局核心标识，全部输入源必须一致。
    pub layout_core_id: String,
    /// 是否在布局核心里开了来源专属排版分支（必须为假）。
    pub has_source_specific_layout_branch: bool,
}

/// 校验多输入源共用布局核心（REQ-6）。
pub fn validate_input_sources(sources: &[InputSourceDecl]) -> Result<(), ScoreLayoutError> {
    if sources.is_empty() {
        return Err(ScoreLayoutError::InvalidContract(
            "输入源清单为空".to_string(),
        ));
    }
    let mut seen = HashSet::new();
    let mut core: Option<&str> = None;
    for s in sources {
        if s.name.trim().is_empty() || !seen.insert(s.name.as_str()) {
            return Err(ScoreLayoutError::InvalidContract(format!(
                "输入源名「{}」为空或重复声明",
                s.name
            )));
        }
        if s.layout_core_id.trim().is_empty() {
            return Err(ScoreLayoutError::InvalidContract(format!(
                "输入源 {} 未声明布局核心标识",
                s.name
            )));
        }
        match core {
            None => core = Some(s.layout_core_id.as_str()),
            Some(c) if c != s.layout_core_id => {
                return Err(ScoreLayoutError::InvalidContract(format!(
                    "输入源 {} 布局核心 {} 与共用核心 {c} 不一致",
                    s.name, s.layout_core_id
                )));
            }
            _ => {}
        }
        if s.has_source_specific_layout_branch {
            return Err(ScoreLayoutError::InvalidContract(format!(
                "输入源 {} 在布局核心里开了专属分支，差异应在适配层转成同一 IR",
                s.name
            )));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ir() -> LayoutIr {
        LayoutIr {
            boxes: vec![
                LayoutBox {
                    id: "col0-jianzi".into(),
                    kind: "jianzi".into(),
                    source_ref: "note0".into(),
                    x: 0.0,
                    y: 0.0,
                    width: 2.0,
                    height: 2.0,
                },
                LayoutBox {
                    id: "col0-jianpu".into(),
                    kind: "jianpu".into(),
                    source_ref: "note0".into(),
                    x: 0.0,
                    y: 2.5,
                    width: 1.0,
                    height: 1.0,
                },
            ],
            renderer_binding: None,
        }
    }

    #[test]
    fn valid_ir_and_measure_place_pass() {
        let ir = ir();
        assert!(validate_ir(&ir).is_ok());
        let steps = vec![
            MeasurePlaceStep {
                box_id: "col0-jianzi".into(),
                measure_order: 0,
                place_order: 2,
            },
            MeasurePlaceStep {
                box_id: "col0-jianpu".into(),
                measure_order: 1,
                place_order: 3,
            },
        ];
        assert!(validate_measure_place(&ir, &steps).is_ok());
    }

    #[test]
    fn ir_rejects_duplicates_empty_ref_and_renderer_binding() {
        let mut dup = ir();
        dup.boxes[1].id = "col0-jianzi".into();
        assert!(validate_ir(&dup).is_err());
        let mut no_ref = ir();
        no_ref.boxes[0].source_ref = " ".into();
        assert!(validate_ir(&no_ref).is_err());
        let mut bound = ir();
        bound.renderer_binding = Some("canvas-px".into());
        assert!(validate_ir(&bound).is_err());
        let mut flat = ir();
        flat.boxes[0].width = 0.0;
        assert!(validate_ir(&flat).is_err());
    }

    #[test]
    fn measure_place_rejects_unmeasured_and_duplicate_order() {
        let ir = ir();
        let unmeasured = vec![
            MeasurePlaceStep {
                box_id: "col0-jianzi".into(),
                measure_order: 2,
                place_order: 2,
            },
            MeasurePlaceStep {
                box_id: "col0-jianpu".into(),
                measure_order: 1,
                place_order: 3,
            },
        ];
        assert!(validate_measure_place(&ir, &unmeasured).is_err());
        let partial = vec![MeasurePlaceStep {
            box_id: "col0-jianzi".into(),
            measure_order: 0,
            place_order: 1,
        }];
        assert!(validate_measure_place(&ir, &partial).is_err());
    }

    #[test]
    fn spacing_must_be_monotonic_and_sublinear() {
        // 时值翻倍间距只增约四成：典型乐谱间距口径。
        assert!(
            validate_spacing_samples(&[(0.5, 1.0), (1.0, 1.4), (2.0, 2.0), (4.0, 2.8)]).is_ok()
        );
        assert!(validate_spacing_samples(&[(1.0, 2.0), (2.0, 1.5)]).is_err());
        // 线性撑宽（时值翻倍间距翻倍）拒绝。
        assert!(validate_spacing_samples(&[(1.0, 1.0), (2.0, 2.0)]).is_err());
    }

    #[test]
    fn metrics_require_staff_space_and_unique_names() {
        let metrics = vec![
            GlyphMetric {
                name: "noteheadBlack".into(),
                advance_width: 1.18,
                bbox_width: 1.18,
                bbox_height: 1.0,
            },
            GlyphMetric {
                name: "jianzi-da".into(),
                advance_width: 2.0,
                bbox_width: 1.9,
                bbox_height: 2.0,
            },
        ];
        assert!(validate_glyph_metrics(MetricUnit::StaffSpace, &metrics).is_ok());
        assert!(validate_glyph_metrics(MetricUnit::Pixel, &metrics).is_err());
        let mut dup = metrics.clone();
        dup[1].name = "noteheadBlack".into();
        assert!(validate_glyph_metrics(MetricUnit::StaffSpace, &dup).is_err());
    }

    #[test]
    fn layered_tests_require_ascii_and_golden_tolerance() {
        let ok = LayeredTestRecord {
            ascii_fixtures: 12,
            golden_screenshots: 3,
            golden_tolerance: Some(0.01),
            golden_platform: Some("linux-chromium".into()),
        };
        assert!(validate_layered_tests(&ok).is_ok());
        let no_ascii = LayeredTestRecord {
            ascii_fixtures: 0,
            ..ok.clone()
        };
        assert!(validate_layered_tests(&no_ascii).is_err());
        let no_tolerance = LayeredTestRecord {
            golden_tolerance: None,
            ..ok
        };
        assert!(validate_layered_tests(&no_tolerance).is_err());
    }

    #[test]
    fn input_sources_must_share_one_core_without_branches() {
        let sources = vec![
            InputSourceDecl {
                name: "jianzi".into(),
                layout_core_id: "score-layout/v1".into(),
                has_source_specific_layout_branch: false,
            },
            InputSourceDecl {
                name: "musicxml".into(),
                layout_core_id: "score-layout/v1".into(),
                has_source_specific_layout_branch: false,
            },
        ];
        assert!(validate_input_sources(&sources).is_ok());
        let mut split = sources.clone();
        split[1].layout_core_id = "musicxml-layout/v1".into();
        assert!(validate_input_sources(&split).is_err());
        let mut branched = sources;
        branched[0].has_source_specific_layout_branch = true;
        assert!(validate_input_sources(&branched).is_err());
    }
}
