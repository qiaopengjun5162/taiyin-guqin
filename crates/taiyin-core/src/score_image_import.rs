//! 谱图导入坐标绑定契约——可选外挂、结果绑原图坐标、
//! 逐处校对处置（规格 `docs/sdd/score-image-import/spec.md`）。
//!
//! 吸收 GlossTrace-OCR v2.0.0 的形状：坐标与正文在同一次
//! 前向中同步输出、原生绑定，而不是事后外挂检测再对齐。
//! 太音口径：谱图导入只是可选外挂，关掉不碰核心减字
//! 输入；每条识别结果必须带原图行框坐标，校对时能定位
//! 回原图逐处核，未处置的结果不得当成品导出。
//!
//! 本模块是纯校验：不做 OCR、不加载模型、不新增 WASM
//! 导出。减字识别 Spike No-Go 不重启；将来外挂接线时
//! 消费这里的判定，保证无坐标的孤儿结果进不了谱面。

/// 坐标往返容差（归一化坐标）。
pub const COORD_EPSILON: f64 = 1e-9;

/// 谱图导入外挂声明。隔离是硬条件：外挂不得要求改
/// 核心输入路径，核心输入不得依赖外挂存在。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportPlugin {
    /// 外挂 id，非空。
    pub id: String,
    /// 是否启用。关闭时提交导入会话拒绝。
    pub enabled: bool,
    /// 是否要求改核心输入路径。为 true 拒绝注册。
    pub requires_core_change: bool,
    /// 核心输入是否依赖此外挂。为 true 拒绝注册。
    pub core_depends_on_plugin: bool,
    /// 外挂关闭时手动输入兜底是否存在。必须为 true，
    /// 否则关掉外挂等于关掉输入，拒绝注册。
    pub manual_input_fallback: bool,
}

/// 坐标系。未声明坐标系的结果不猜、一律拒绝，
/// 所以这里没有 Unknown 变体可填。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CoordinateSpace {
    /// 归一化坐标，各分量在 0–1 内。
    Normalized,
    /// 原图像素坐标，各分量在原图宽高范围内。
    SourcePixels,
}

/// 原图行框。坐标与识别结果同源绑定，缺框即拒绝。
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SourceBox {
    /// 左边界。
    pub x_min: f64,
    /// 上边界。
    pub y_min: f64,
    /// 右边界，必须大于左边界。
    pub x_max: f64,
    /// 下边界，必须大于上边界。
    pub y_max: f64,
}

/// 一条识别结果的校对处置状态。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReviewStatus {
    /// 待校对。存在此状态时拒绝导出。
    Pending,
    /// 已接受识别文本。
    Accepted,
    /// 已修正，必须给出与原文不同的修正文本。
    Corrected,
    /// 已拒绝。不进导出，但保留记录可查。
    Rejected,
}

/// 一条绑了原图坐标的识别结果。
#[derive(Debug, Clone, PartialEq)]
pub struct ImportedItem {
    /// 结果 id，会话内唯一非空。
    pub id: String,
    /// 所属原图标识，必须与会话一致。
    pub source_image_id: String,
    /// 阅读序，会话内从 0 连续唯一；缺号即有静默丢弃。
    pub reading_order: usize,
    /// 原图行框坐标。无坐标不构造此类型之外的入库路径。
    pub source_box: SourceBox,
    /// 识别文本，非空。
    pub text: String,
    /// 置信度，0–1 内。
    pub confidence: f64,
    /// 校对处置状态。
    pub status: ReviewStatus,
    /// 修正文本。仅已修正状态可带，且须与原文不同。
    pub corrected_text: Option<String>,
}

/// 一次谱图导入会话。
#[derive(Debug, Clone, PartialEq)]
pub struct ImportSession {
    /// 所属外挂 id，必须与注册外挂一致。
    pub plugin_id: String,
    /// 原图标识，非空。
    pub source_image_id: String,
    /// 原图宽度（像素），大于零。
    pub source_width: u32,
    /// 原图高度（像素），大于零。
    pub source_height: u32,
    /// 坐标系声明。
    pub coordinate_space: CoordinateSpace,
    /// 识别结果，逐条绑坐标。
    pub items: Vec<ImportedItem>,
}

/// 校验失败原因，逐条点名，不静默吞。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ImportError {
    /// 外挂声明不合法（附说明）。
    InvalidPlugin(String),
    /// 外挂关闭时提交了导入会话。
    PluginDisabled,
    /// 会话声明不合法（附说明）。
    InvalidSession(String),
    /// 某条结果不合法（id + 说明）。
    InvalidItem(String, String),
    /// 导出被拒：仍有待校对结果，逐条点名 id。
    PendingReview(Vec<String>),
    /// 导出申报条数与实际不符。
    ExportCountMismatch {
        /// 申报条数。
        declared: usize,
        /// 实际可导出条数。
        actual: usize,
    },
}

/// 校验外挂隔离声明：不改核心、核心不依赖它、
/// 关闭后手动输入兜底存在。
pub fn validate_plugin(plugin: &ImportPlugin) -> Result<(), ImportError> {
    if plugin.id.trim().is_empty() {
        return Err(ImportError::InvalidPlugin("外挂 id 为空".into()));
    }
    if plugin.requires_core_change {
        return Err(ImportError::InvalidPlugin(
            "外挂要求改核心输入路径，拒绝注册".into(),
        ));
    }
    if plugin.core_depends_on_plugin {
        return Err(ImportError::InvalidPlugin(
            "核心输入依赖外挂，关掉即断输入，拒绝注册".into(),
        ));
    }
    if !plugin.manual_input_fallback {
        return Err(ImportError::InvalidPlugin(
            "无手动输入兜底，拒绝注册".into(),
        ));
    }
    Ok(())
}

fn validate_box(
    item_id: &str,
    b: &SourceBox,
    space: CoordinateSpace,
    width: u32,
    height: u32,
) -> Result<(), ImportError> {
    let bad = |msg: &str| ImportError::InvalidItem(item_id.into(), msg.into());
    let coords = [b.x_min, b.y_min, b.x_max, b.y_max];
    if coords.iter().any(|c| !c.is_finite()) {
        return Err(bad("行框坐标非有限值"));
    }
    if b.x_max - b.x_min <= COORD_EPSILON || b.y_max - b.y_min <= COORD_EPSILON {
        return Err(bad("行框退化，宽高必须大于零"));
    }
    let (max_x, max_y) = match space {
        CoordinateSpace::Normalized => (1.0, 1.0),
        CoordinateSpace::SourcePixels => (f64::from(width), f64::from(height)),
    };
    if b.x_min < -COORD_EPSILON
        || b.y_min < -COORD_EPSILON
        || b.x_max > max_x + COORD_EPSILON
        || b.y_max > max_y + COORD_EPSILON
    {
        return Err(bad("行框越出原图范围，不裁剪了事"));
    }
    Ok(())
}

/// 校验一次导入会话：外挂隔离与启用状态、原图声明、
/// 每条结果的坐标绑定与处置规则、阅读序连续无缺号。
pub fn validate_session(plugin: &ImportPlugin, session: &ImportSession) -> Result<(), ImportError> {
    validate_plugin(plugin)?;
    if !plugin.enabled {
        return Err(ImportError::PluginDisabled);
    }
    if session.plugin_id != plugin.id {
        return Err(ImportError::InvalidSession(
            "会话所属外挂与注册不一致".into(),
        ));
    }
    if session.source_image_id.trim().is_empty()
        || session.source_width == 0
        || session.source_height == 0
    {
        return Err(ImportError::InvalidSession("原图标识为空或宽高为零".into()));
    }
    let mut ids: Vec<&str> = Vec::new();
    let mut orders: Vec<usize> = Vec::new();
    for item in &session.items {
        let bad = |msg: &str| ImportError::InvalidItem(item.id.clone(), msg.into());
        if item.id.trim().is_empty() || ids.contains(&item.id.as_str()) {
            return Err(bad("结果 id 为空或重复"));
        }
        ids.push(&item.id);
        if orders.contains(&item.reading_order) {
            return Err(bad("阅读序重复"));
        }
        orders.push(item.reading_order);
        if item.source_image_id != session.source_image_id {
            return Err(bad("绑错原图，坐标不可信"));
        }
        if item.text.trim().is_empty() {
            return Err(bad("识别文本为空"));
        }
        if !item.confidence.is_finite() || !(0.0..=1.0).contains(&item.confidence) {
            return Err(bad("置信度不在 0–1 内"));
        }
        validate_box(
            &item.id,
            &item.source_box,
            session.coordinate_space,
            session.source_width,
            session.source_height,
        )?;
        match item.status {
            ReviewStatus::Corrected => match &item.corrected_text {
                Some(t) if !t.trim().is_empty() && t != &item.text => {}
                _ => return Err(bad("已修正必须给出与原文不同的修正文本")),
            },
            _ if item.corrected_text.is_some() => {
                return Err(bad("非已修正状态不得带修正文本"));
            }
            _ => {}
        }
    }
    orders.sort_unstable();
    if orders.iter().enumerate().any(|(i, o)| i != *o) {
        return Err(ImportError::InvalidSession(
            "阅读序缺号，有结果被静默丢弃".into(),
        ));
    }
    Ok(())
}

/// 归一化行框换算为原图像素行框。
pub fn to_source_pixels(b: &SourceBox, width: u32, height: u32) -> SourceBox {
    SourceBox {
        x_min: b.x_min * f64::from(width),
        y_min: b.y_min * f64::from(height),
        x_max: b.x_max * f64::from(width),
        y_max: b.y_max * f64::from(height),
    }
}

/// 原图像素行框换算回归一化行框。与 `to_source_pixels`
/// 往返误差应在 `COORD_EPSILON` 量级内。
pub fn to_normalized(b: &SourceBox, width: u32, height: u32) -> SourceBox {
    SourceBox {
        x_min: b.x_min / f64::from(width),
        y_min: b.y_min / f64::from(height),
        x_max: b.x_max / f64::from(width),
        y_max: b.y_max / f64::from(height),
    }
}

/// 导出门：先过会话校验，再查待校对与申报条数。
/// 返回可导出条数（已接受 + 已修正）；已拒绝不进
/// 导出但保留在会话记录中。
pub fn validate_export(
    plugin: &ImportPlugin,
    session: &ImportSession,
    declared_count: usize,
) -> Result<usize, ImportError> {
    validate_session(plugin, session)?;
    let pending: Vec<String> = session
        .items
        .iter()
        .filter(|i| i.status == ReviewStatus::Pending)
        .map(|i| i.id.clone())
        .collect();
    if !pending.is_empty() {
        return Err(ImportError::PendingReview(pending));
    }
    let actual = session
        .items
        .iter()
        .filter(|i| matches!(i.status, ReviewStatus::Accepted | ReviewStatus::Corrected))
        .count();
    if declared_count != actual {
        return Err(ImportError::ExportCountMismatch {
            declared: declared_count,
            actual,
        });
    }
    Ok(actual)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plugin() -> ImportPlugin {
        ImportPlugin {
            id: "score-ocr".into(),
            enabled: true,
            requires_core_change: false,
            core_depends_on_plugin: false,
            manual_input_fallback: true,
        }
    }

    fn item(id: &str, order: usize, status: ReviewStatus) -> ImportedItem {
        ImportedItem {
            id: id.into(),
            source_image_id: "img-1".into(),
            reading_order: order,
            source_box: SourceBox {
                x_min: 0.1,
                y_min: 0.1 + 0.2 * order as f64,
                x_max: 0.9,
                y_max: 0.25 + 0.2 * order as f64,
            },
            text: "散勾四".into(),
            confidence: 0.8,
            status,
            corrected_text: None,
        }
    }

    fn session(items: Vec<ImportedItem>) -> ImportSession {
        ImportSession {
            plugin_id: "score-ocr".into(),
            source_image_id: "img-1".into(),
            source_width: 1000,
            source_height: 1400,
            coordinate_space: CoordinateSpace::Normalized,
            items,
        }
    }

    #[test]
    fn plugin_touching_core_is_rejected() {
        let mut p = plugin();
        p.requires_core_change = true;
        assert!(validate_plugin(&p).is_err());
        let mut p = plugin();
        p.core_depends_on_plugin = true;
        assert!(validate_plugin(&p).is_err());
        let mut p = plugin();
        p.manual_input_fallback = false;
        assert!(validate_plugin(&p).is_err());
    }

    #[test]
    fn disabled_plugin_rejects_session() {
        let mut p = plugin();
        p.enabled = false;
        let s = session(vec![item("a", 0, ReviewStatus::Accepted)]);
        assert_eq!(validate_session(&p, &s), Err(ImportError::PluginDisabled));
    }

    #[test]
    fn out_of_bounds_and_degenerate_boxes_rejected() {
        let mut it = item("a", 0, ReviewStatus::Accepted);
        it.source_box.x_max = 1.2;
        assert!(validate_session(&plugin(), &session(vec![it])).is_err());
        let mut it = item("a", 0, ReviewStatus::Accepted);
        it.source_box.x_max = it.source_box.x_min;
        assert!(validate_session(&plugin(), &session(vec![it])).is_err());
        let mut it = item("a", 0, ReviewStatus::Accepted);
        it.source_box.y_min = f64::NAN;
        assert!(validate_session(&plugin(), &session(vec![it])).is_err());
    }

    #[test]
    fn reading_order_gap_rejected() {
        let s = session(vec![
            item("a", 0, ReviewStatus::Accepted),
            item("b", 2, ReviewStatus::Accepted),
        ]);
        assert!(validate_session(&plugin(), &s).is_err());
    }

    #[test]
    fn wrong_source_image_rejected() {
        let mut it = item("a", 0, ReviewStatus::Accepted);
        it.source_image_id = "img-2".into();
        assert!(validate_session(&plugin(), &session(vec![it])).is_err());
    }

    #[test]
    fn coordinate_roundtrip_is_consistent() {
        let b = SourceBox {
            x_min: 0.123,
            y_min: 0.456,
            x_max: 0.789,
            y_max: 0.654,
        };
        let px = to_source_pixels(&b, 1000, 1400);
        assert!(px.x_max <= 1000.0 && px.y_max <= 1400.0);
        let back = to_normalized(&px, 1000, 1400);
        assert!((back.x_min - b.x_min).abs() < 1e-9);
        assert!((back.y_max - b.y_max).abs() < 1e-9);
    }

    #[test]
    fn pending_review_blocks_export_with_names() {
        let s = session(vec![
            item("a", 0, ReviewStatus::Accepted),
            item("b", 1, ReviewStatus::Pending),
        ]);
        assert_eq!(
            validate_export(&plugin(), &s, 1),
            Err(ImportError::PendingReview(vec!["b".into()]))
        );
    }

    #[test]
    fn corrected_text_rules_enforced() {
        let mut it = item("a", 0, ReviewStatus::Corrected);
        assert!(validate_session(&plugin(), &session(vec![it.clone()])).is_err());
        it.corrected_text = Some("散勾四".into());
        assert!(validate_session(&plugin(), &session(vec![it.clone()])).is_err());
        it.corrected_text = Some("散勾五".into());
        assert!(validate_session(&plugin(), &session(vec![it])).is_ok());
        let mut it = item("a", 0, ReviewStatus::Accepted);
        it.corrected_text = Some("散勾五".into());
        assert!(validate_session(&plugin(), &session(vec![it])).is_err());
    }

    #[test]
    fn normal_session_exports_accepted_and_corrected() {
        let mut corrected = item("b", 1, ReviewStatus::Corrected);
        corrected.corrected_text = Some("散勾五".into());
        let s = session(vec![
            item("a", 0, ReviewStatus::Accepted),
            corrected,
            item("c", 2, ReviewStatus::Rejected),
        ]);
        assert_eq!(validate_export(&plugin(), &s, 2), Ok(2));
        assert!(matches!(
            validate_export(&plugin(), &s, 3),
            Err(ImportError::ExportCountMismatch { .. })
        ));
    }
}
