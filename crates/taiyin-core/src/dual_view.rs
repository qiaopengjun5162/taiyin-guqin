//! 双视图工作区契约校验 —— 吸收「简谱工作区双视图」（备课小铺
//! 2026-11-26，台账已登记）后钉死的口径，规格见
//! `docs/sdd/dual-view-workspace/spec.md`。
//!
//! 只做纯校验，不渲染、不解析、不识别：
//!
//! - 单一数据源双视图：两个视图必须派生自同一数据源同一修订，
//!   视图种类不同；任一视图修订落后即「过期视图」，拒绝当作
//!   当前谱面呈现（对照四行对齐 `aligned_rows.rs` 的派生口径）。
//! - 文本转谱极简语法：解析报告必须自洽——错误逐条带定位、
//!   计数与条数一致；有错不许报成功，空输入不许报成功
//!   （解析本体已有 `jianpu_parse.rs`，这里只钉报告契约）。
//! - 离线模板识别：候选必须带置信度；低于阈值未经人工修正/
//!   确认不得入谱。置信度缺失不是「默认高」，是拒绝。
//! - 纯前端零安装不上传：宣称口径与事实口径必须一致——
//!   只要有上传，就不许标「不上传/纯本地」。
//! - 交付双轨与内置自检：人读轨与机读轨缺一不可；自检
//!   清单非空且全过才可交付，有损项必须显式声明
//!   （对照 `structured_export.rs` 的 lossy 口径）。
//!
//! 边界：原文功能为作者自述、未实测，本模块不引用其效果
//! 说法为事实，只吸收工作区组织方式。

use serde::{Deserialize, Serialize};

/// 视图种类。双视图的价值在「同一份谱、两种看法」，
/// 两个同种类视图不构成双视图。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ViewKind {
    /// 减字谱面（打谱主视图）。
    Jianzi,
    /// 简谱行。
    Jianpu,
    /// 五线对照行。
    Staff,
    /// 纯文本对照（四行文本）。
    Text,
    /// 编辑视图。
    Edit,
    /// 预览/分享视图。
    Preview,
}

/// 一个派生视图的来源声明。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DerivedView {
    pub kind: ViewKind,
    /// 派生自的数据源标识（曲谱 id）。
    pub source_id: String,
    /// 派生时的数据源修订号。数据源修订前进后，
    /// 旧修订的视图即过期，必须重派生，不许继续呈现。
    pub source_revision: u64,
}

/// 校验双视图：同源、同修订、种类不同。
///
/// 返回 `Err` 的情形：数据源标识为空、两视图不同源、
/// 修订不一致（有一视图过期）、种类相同。
pub fn validate_dual_views(a: &DerivedView, b: &DerivedView) -> Result<(), String> {
    if a.source_id.trim().is_empty() || b.source_id.trim().is_empty() {
        return Err("视图必须声明数据源标识，空标识无法证明同源".to_string());
    }
    if a.source_id != b.source_id {
        return Err(format!(
            "双视图不同源：{} 与 {}，不是同一份谱的两种看法",
            a.source_id, b.source_id
        ));
    }
    if a.source_revision != b.source_revision {
        return Err(format!(
            "双视图修订不一致：{} 与 {}，落后的一侧是过期视图，必须重派生",
            a.source_revision, b.source_revision
        ));
    }
    if a.kind == b.kind {
        return Err("双视图种类相同，不构成双视图".to_string());
    }
    Ok(())
}

/// 文本转谱的一条解析错误，必须带定位。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LocatedParseError {
    /// 1 起的行号。
    pub line: u32,
    /// 1 起的列号。
    pub column: u32,
    pub message: String,
}

/// 文本转谱解析报告契约（解析本体见 `jianpu_parse.rs`）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TextParseReport {
    /// 成功解析出的记号数。
    pub token_count: u32,
    /// 报告自报的错误数，必须与 `errors` 条数一致。
    pub error_count: u32,
    pub errors: Vec<LocatedParseError>,
}

/// 校验解析报告自洽且可入谱：无错、非空、计数一致、定位有效。
///
/// 未知记号必须进 `errors` 逐条定位，不许静默跳过后报成功——
/// 跳过一个音，谱子就少一个音且无人知晓。
pub fn validate_text_parse_report(report: &TextParseReport) -> Result<(), String> {
    if report.error_count as usize != report.errors.len() {
        return Err(format!(
            "解析报告计数不一致：自报 {} 条错误，实际列出 {} 条",
            report.error_count,
            report.errors.len()
        ));
    }
    for e in &report.errors {
        if e.line == 0 || e.column == 0 || e.message.trim().is_empty() {
            return Err("解析错误必须带有效定位（行/列从 1 起）与说明".to_string());
        }
    }
    if !report.errors.is_empty() {
        return Err(format!(
            "文本转谱有 {} 条未解决错误，不得入谱",
            report.errors.len()
        ));
    }
    if report.token_count == 0 {
        return Err("文本转谱解析出 0 个记号，空输入不得报成功".to_string());
    }
    Ok(())
}

/// 离线模板识别的一个候选。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RecognitionCandidate {
    /// 候选内容标识（如减字码）。
    pub value: String,
    /// 置信度千分比 0..=1000。`None` 表示识别器没给置信度。
    pub confidence_milli: Option<u16>,
    /// 是否经人工修正或确认。
    pub human_reviewed: bool,
}

/// 低于此置信度（千分比）必须人工修正/确认后才可入谱。
pub const REVIEW_THRESHOLD_MILLI: u16 = 800;

/// 校验识别候选可否入谱。
///
/// 置信度缺失拒绝（不默认高）；置信度越界拒绝；
/// 低于阈值且未经人工处理拒绝——识别草稿不是谱，
/// 低置信项静默入谱等于把猜测写成定本。
pub fn validate_recognition_candidate(c: &RecognitionCandidate) -> Result<(), String> {
    if c.value.trim().is_empty() {
        return Err("识别候选内容为空".to_string());
    }
    let conf = c
        .confidence_milli
        .ok_or_else(|| "识别候选缺置信度，不得入谱（缺失不等于高置信）".to_string())?;
    if conf > 1000 {
        return Err(format!("置信度千分比越界：{conf} > 1000"));
    }
    if conf < REVIEW_THRESHOLD_MILLI && !c.human_reviewed {
        return Err(format!(
            "置信度 {conf}/1000 低于阈值 {REVIEW_THRESHOLD_MILLI}，须人工修正或确认后入谱"
        ));
    }
    Ok(())
}

/// 处理与宣称口径（纯前端/不上传）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LocalityClaim {
    /// 事实：处理过程中是否有数据上传到服务端。
    pub uploads_data: bool,
    /// 宣称：界面/文案是否标「不上传/纯本地」。
    pub claims_no_upload: bool,
    /// 宣称：是否标「零安装」（浏览器直接用）。
    pub claims_zero_install: bool,
    /// 事实：是否需要安装本地程序才能用。
    pub requires_install: bool,
}

/// 校验宣称与事实一致。宣称可以保守（做了本地却不标），
/// 不可以夸大（上传了却标不上传）。
pub fn validate_locality_claim(c: &LocalityClaim) -> Result<(), String> {
    if c.claims_no_upload && c.uploads_data {
        return Err("实际有数据上传，不得宣称不上传/纯本地".to_string());
    }
    if c.claims_zero_install && c.requires_install {
        return Err("实际需要安装，不得宣称零安装".to_string());
    }
    Ok(())
}

/// 交付包的一条轨道。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DeliveryTrack {
    /// 人读轨：文本对照谱 / PDF / 图片。
    HumanReadable,
    /// 机读轨：结构化 JSON / 减字码，可读回。
    MachineReadable,
}

/// 内置自检的一项结果。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SelfCheckItem {
    pub name: String,
    pub passed: bool,
}

/// 交付包声明：双轨 + 自检 + 有损声明。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeliveryBundle {
    pub tracks: Vec<DeliveryTrack>,
    pub self_checks: Vec<SelfCheckItem>,
    /// 导出有损项，逐项声明；无损时为空数组，
    /// 但字段必须存在——有损可以，无声不行。
    pub lossy: Vec<String>,
}

/// 校验交付包可交付：双轨齐全、自检非空且全过。
pub fn validate_delivery_bundle(b: &DeliveryBundle) -> Result<(), String> {
    if !b.tracks.contains(&DeliveryTrack::HumanReadable) {
        return Err("交付缺人读轨（文本对照/PDF/图片）".to_string());
    }
    if !b.tracks.contains(&DeliveryTrack::MachineReadable) {
        return Err("交付缺机读轨（结构化 JSON/减字码），读回无据".to_string());
    }
    if b.self_checks.is_empty() {
        return Err("交付自检清单为空，没查过不等于查过没问题".to_string());
    }
    let failed: Vec<&str> = b
        .self_checks
        .iter()
        .filter(|i| !i.passed)
        .map(|i| i.name.as_str())
        .collect();
    if !failed.is_empty() {
        return Err(format!("交付自检未过：{}", failed.join("、")));
    }
    if b.lossy.iter().any(|s| s.trim().is_empty()) {
        return Err("有损声明含空项，声明必须写清丢了什么".to_string());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn view(kind: ViewKind, rev: u64) -> DerivedView {
        DerivedView {
            kind,
            source_id: "score-1".to_string(),
            source_revision: rev,
        }
    }

    #[test]
    fn dual_views_same_source_same_revision_pass() {
        assert!(
            validate_dual_views(&view(ViewKind::Jianzi, 3), &view(ViewKind::Jianpu, 3)).is_ok()
        );
    }

    #[test]
    fn stale_or_foreign_view_rejected() {
        // 修订落后 = 过期视图
        assert!(validate_dual_views(&view(ViewKind::Jianzi, 3), &view(ViewKind::Text, 2)).is_err());
        // 不同源
        let mut other = view(ViewKind::Text, 3);
        other.source_id = "score-2".to_string();
        assert!(validate_dual_views(&view(ViewKind::Jianzi, 3), &other).is_err());
        // 同种类
        assert!(validate_dual_views(&view(ViewKind::Edit, 3), &view(ViewKind::Edit, 3)).is_err());
    }

    #[test]
    fn parse_report_must_be_consistent_and_clean() {
        let ok = TextParseReport {
            token_count: 12,
            error_count: 0,
            errors: vec![],
        };
        assert!(validate_text_parse_report(&ok).is_ok());
        // 有错报成功：计数对不上
        let lying = TextParseReport {
            token_count: 12,
            error_count: 0,
            errors: vec![LocatedParseError {
                line: 1,
                column: 5,
                message: "未知记号".into(),
            }],
        };
        assert!(validate_text_parse_report(&lying).is_err());
        // 有错如实报：仍不得入谱
        let honest = TextParseReport {
            error_count: 1,
            ..lying.clone()
        };
        assert!(validate_text_parse_report(&honest).is_err());
        // 空输入
        let empty = TextParseReport {
            token_count: 0,
            error_count: 0,
            errors: vec![],
        };
        assert!(validate_text_parse_report(&empty).is_err());
    }

    #[test]
    fn low_confidence_needs_human_review() {
        let low = RecognitionCandidate {
            value: "散挑七".into(),
            confidence_milli: Some(620),
            human_reviewed: false,
        };
        assert!(validate_recognition_candidate(&low).is_err());
        let reviewed = RecognitionCandidate {
            human_reviewed: true,
            ..low.clone()
        };
        assert!(validate_recognition_candidate(&reviewed).is_ok());
        let high = RecognitionCandidate {
            confidence_milli: Some(950),
            ..low.clone()
        };
        assert!(validate_recognition_candidate(&high).is_ok());
        // 缺置信度不默认高
        let missing = RecognitionCandidate {
            confidence_milli: None,
            human_reviewed: true,
            ..low
        };
        assert!(validate_recognition_candidate(&missing).is_err());
    }

    #[test]
    fn locality_claim_must_not_overstate() {
        let honest_local = LocalityClaim {
            uploads_data: false,
            claims_no_upload: true,
            claims_zero_install: true,
            requires_install: false,
        };
        assert!(validate_locality_claim(&honest_local).is_ok());
        let overstated = LocalityClaim {
            uploads_data: true,
            ..honest_local.clone()
        };
        assert!(validate_locality_claim(&overstated).is_err());
        // 保守不标可以
        let conservative = LocalityClaim {
            claims_no_upload: false,
            ..overstated
        };
        assert!(validate_locality_claim(&conservative).is_ok());
    }

    #[test]
    fn delivery_needs_both_tracks_and_passing_self_check() {
        let ok = DeliveryBundle {
            tracks: vec![DeliveryTrack::HumanReadable, DeliveryTrack::MachineReadable],
            self_checks: vec![SelfCheckItem {
                name: "往返读回".into(),
                passed: true,
            }],
            lossy: vec!["联袂成组关系不随导出".into()],
        };
        assert!(validate_delivery_bundle(&ok).is_ok());
        let human_only = DeliveryBundle {
            tracks: vec![DeliveryTrack::HumanReadable],
            ..ok.clone()
        };
        assert!(validate_delivery_bundle(&human_only).is_err());
        let no_check = DeliveryBundle {
            self_checks: vec![],
            ..ok.clone()
        };
        assert!(validate_delivery_bundle(&no_check).is_err());
        let failed = DeliveryBundle {
            self_checks: vec![SelfCheckItem {
                name: "往返读回".into(),
                passed: false,
            }],
            ..ok
        };
        assert!(validate_delivery_bundle(&failed).is_err());
    }
}
