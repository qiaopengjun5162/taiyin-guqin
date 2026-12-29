//! 无码位字形占位模型与琴学 OCR 回归口径校验。
//!
//! 规格：`docs/sdd/qin-literature-ocr/spec.md`（REQ-2/3/5）。
//! 核心纪律：无码位字不许静默替换成形近字；占位记录四层分开存
//! （字形 ID / 原图 / 转写 / 回退渲染）；回归报告四层齐全，
//! 不许只报总字错率。

/// 占位符前缀，正文引用占位记录的唯一格式：`⟦glyph:<id>⟧`。
pub const PLACEHOLDER_PREFIX: &str = "⟦glyph:";
/// 占位符后缀。
pub const PLACEHOLDER_SUFFIX: &str = "⟧";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PlaceholderError {
    /// 不是占位符格式（缺前缀/后缀）。
    NotPlaceholder,
    /// glyph_id 不合法（空、过短/过长、字符集外）。
    InvalidGlyphId(String),
    /// 正文里出现疑似占位符（拼写错误的前缀、孤立括号、缺闭合），
    /// 不许当普通文本放行。
    MalformedPlaceholder(String),
    /// 占位记录缺原图引用：没有原图证据的占位是编造。
    MissingImageRef,
    /// 转写内容与转写状态不一致。
    TranscriptionMismatch,
    /// 回归报告缺层或重复层。
    IncompleteStrata,
}

impl std::fmt::Display for PlaceholderError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotPlaceholder => write!(f, "不是占位符格式"),
            Self::InvalidGlyphId(id) => write!(f, "glyph_id 不合法: {id:?}"),
            Self::MalformedPlaceholder(s) => write!(f, "疑似占位符格式错误: {s:?}"),
            Self::MissingImageRef => write!(f, "占位记录缺原图引用"),
            Self::TranscriptionMismatch => write!(f, "转写内容与转写状态不一致"),
            Self::IncompleteStrata => write!(f, "回归报告分层不齐全或重复"),
        }
    }
}

impl std::error::Error for PlaceholderError {}

/// glyph_id 规则：小写字母或数字开头，其后小写字母/数字/`-`/`_`，
/// 长度 3–64。
pub fn is_valid_glyph_id(id: &str) -> bool {
    let len = id.len();
    if !(3..=64).contains(&len) {
        return false;
    }
    let mut chars = id.chars();
    match chars.next() {
        Some(c) if c.is_ascii_lowercase() || c.is_ascii_digit() => {}
        _ => return false,
    }
    chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
}

/// 校验单个占位符，返回其中的 glyph_id。
pub fn validate_placeholder(s: &str) -> Result<&str, PlaceholderError> {
    let inner = s
        .strip_prefix(PLACEHOLDER_PREFIX)
        .and_then(|rest| rest.strip_suffix(PLACEHOLDER_SUFFIX))
        .ok_or(PlaceholderError::NotPlaceholder)?;
    if !is_valid_glyph_id(inner) {
        return Err(PlaceholderError::InvalidGlyphId(inner.to_string()));
    }
    Ok(inner)
}

/// 解析正文中全部占位符的 glyph_id（按出现顺序，可重复）。
///
/// 正文里任何 `⟦`/`⟧` 都必须构成合法占位符：疑似占位符
/// （前缀拼错、缺闭合、孤立括号）一律拒绝，不当普通文本放行，
/// 否则错字会静默混进正文。
pub fn parse_placeholders(text: &str) -> Result<Vec<&str>, PlaceholderError> {
    let mut ids = Vec::new();
    let mut rest = text;
    loop {
        match rest.find(['⟦', '⟧']) {
            None => return Ok(ids),
            Some(idx) => {
                let tail = &rest[idx..];
                if !tail.starts_with(PLACEHOLDER_PREFIX) {
                    return Err(PlaceholderError::MalformedPlaceholder(
                        tail.chars().take(16).collect(),
                    ));
                }
                let after_prefix = &tail[PLACEHOLDER_PREFIX.len()..];
                let end = after_prefix.find(PLACEHOLDER_SUFFIX).ok_or_else(|| {
                    PlaceholderError::MalformedPlaceholder(tail.chars().take(16).collect())
                })?;
                let id = &after_prefix[..end];
                if !is_valid_glyph_id(id) {
                    return Err(PlaceholderError::InvalidGlyphId(id.to_string()));
                }
                ids.push(id);
                rest = &after_prefix[end + PLACEHOLDER_SUFFIX.len()..];
            }
        }
    }
}

/// 转写状态：转写是「拟读」不是原文。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TranscriptionStatus {
    /// 无转写。
    None,
    /// 拟读未定（含形近字拟读），未经人工校勘。
    Uncertain,
    /// 校勘者已确认。
    Confirmed,
}

/// 回退渲染策略：优先原图，其次占位符文本。
/// 不存在「回退成形近汉字」这一档——那是静默冒充原文。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FallbackRender {
    /// 显示原图裁切。
    OriginalImage,
    /// 显示占位符文本 `⟦glyph:<id>⟧`。
    PlaceholderText,
}

/// 无码位字形占位记录：四层分开存，互不冒充。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GlyphPlaceholder {
    /// 身份层：稳定 ID，同一字形跨页复用。
    pub glyph_id: String,
    /// 原图层：原图裁切引用（文件/对象键 + 坐标），必须非空。
    pub image_ref: String,
    /// 转写层：拟读文本，可无。
    pub transcription: Option<String>,
    /// 转写层状态，必须与 `transcription` 一致。
    pub transcription_status: TranscriptionStatus,
    /// 回退渲染层。
    pub fallback: FallbackRender,
}

impl GlyphPlaceholder {
    pub fn validate(&self) -> Result<(), PlaceholderError> {
        if !is_valid_glyph_id(&self.glyph_id) {
            return Err(PlaceholderError::InvalidGlyphId(self.glyph_id.clone()));
        }
        if self.image_ref.trim().is_empty() {
            return Err(PlaceholderError::MissingImageRef);
        }
        let has_text = self
            .transcription
            .as_deref()
            .is_some_and(|t| !t.trim().is_empty());
        let consistent = match self.transcription_status {
            TranscriptionStatus::None => !has_text,
            TranscriptionStatus::Uncertain | TranscriptionStatus::Confirmed => has_text,
        };
        if !consistent {
            return Err(PlaceholderError::TranscriptionMismatch);
        }
        Ok(())
    }

    /// 正文引用文本。
    pub fn to_placeholder_text(&self) -> String {
        format!("{PLACEHOLDER_PREFIX}{}{PLACEHOLDER_SUFFIX}", self.glyph_id)
    }
}

/// 琴学回归集字形分层（REQ-5）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum GlyphStratum {
    /// 现代常用汉字表内。
    Common,
    /// 有码位但非常用（异体、繁体、琴学术语字）。
    Rare,
    /// CJK 扩展区码位（Ext B 及以后）。
    Extension,
    /// Unicode 无码位，只能走占位模型。
    NoCodepoint,
}

impl GlyphStratum {
    pub const ALL: [Self; 4] = [Self::Common, Self::Rare, Self::Extension, Self::NoCodepoint];
}

/// 一层的回归统计。静默误读单列：形近字顶替、无占位无标记，
/// 是最高风险错误，不许只并入总字错率。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StratumStats {
    pub stratum: GlyphStratum,
    /// 样本字数（0 表示该层无样本，报告须显式写明）。
    pub samples: u64,
    /// 字错数（含静默误读）。
    pub errors: u64,
    /// 静默误读数（形近字静默顶替）。
    pub silent_misreads: u64,
    /// 输出占位符数。
    pub placeholders: u64,
}

impl StratumStats {
    fn rate(&self, n: u64) -> Option<f64> {
        if self.samples == 0 {
            None
        } else {
            Some(n as f64 / self.samples as f64)
        }
    }
    pub fn error_rate(&self) -> Option<f64> {
        self.rate(self.errors)
    }
    pub fn silent_misread_rate(&self) -> Option<f64> {
        self.rate(self.silent_misreads)
    }
    pub fn placeholder_rate(&self) -> Option<f64> {
        self.rate(self.placeholders)
    }
}

/// 回归报告校验：四层必须齐全且不重复。缺层直接拒绝——
/// 不许用总平均掩盖少见/扩展区/无码位层的表现。
pub fn validate_regression_report(report: &[StratumStats]) -> Result<(), PlaceholderError> {
    if report.len() != GlyphStratum::ALL.len() {
        return Err(PlaceholderError::IncompleteStrata);
    }
    for stratum in GlyphStratum::ALL {
        if report.iter().filter(|s| s.stratum == stratum).count() != 1 {
            return Err(PlaceholderError::IncompleteStrata);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn valid_placeholder() {
        assert_eq!(validate_placeholder("⟦glyph:qin-001⟧"), Ok("qin-001"));
        assert_eq!(validate_placeholder("⟦glyph:a1_2⟧"), Ok("a1_2"));
    }

    #[test]
    fn invalid_placeholder_ids() {
        for s in [
            "⟦glyph:⟧",       // 空
            "⟦glyph:ab⟧",     // 过短
            "⟦glyph:Qin001⟧", // 大写
            "⟦glyph:琴001⟧",  // 中文
            "⟦glyph:-abc⟧",   // 非字母数字开头
            "⟦glyph:a b⟧",    // 空格
        ] {
            assert!(
                matches!(
                    validate_placeholder(s),
                    Err(PlaceholderError::InvalidGlyphId(_))
                ),
                "{s}"
            );
        }
        assert_eq!(
            validate_placeholder("琴"),
            Err(PlaceholderError::NotPlaceholder)
        );
        assert_eq!(
            validate_placeholder("⟦glyph:qin-001"),
            Err(PlaceholderError::NotPlaceholder)
        );
    }

    #[test]
    fn parse_placeholders_in_text() {
        let text = "序曰⟦glyph:qin-001⟧者，琴之⟦glyph:qin-002⟧也⟦glyph:qin-001⟧。";
        assert_eq!(
            parse_placeholders(text),
            Ok(vec!["qin-001", "qin-002", "qin-001"])
        );
        assert_eq!(parse_placeholders("无占位正文。"), Ok(vec![]));
    }

    #[test]
    fn malformed_placeholders_rejected_not_passed_as_text() {
        for text in [
            "序⟦glyhp:qin-001⟧", // 前缀拼错
            "序⟦glyph:qin-001",  // 缺闭合
            "序⟧",               // 孤立闭括号
            "序⟦琴⟧",            // 非占位括号
        ] {
            assert!(
                matches!(
                    parse_placeholders(text),
                    Err(PlaceholderError::MalformedPlaceholder(_))
                ),
                "{text}"
            );
        }
        assert!(matches!(
            parse_placeholders("序⟦glyph:AB⟧"),
            Err(PlaceholderError::InvalidGlyphId(_))
        ));
    }

    fn record() -> GlyphPlaceholder {
        GlyphPlaceholder {
            glyph_id: "qin-001".into(),
            image_ref: "pages/p12.png#x=10,y=20,w=30,h=30".into(),
            transcription: Some("琴".into()),
            transcription_status: TranscriptionStatus::Uncertain,
            fallback: FallbackRender::OriginalImage,
        }
    }

    #[test]
    fn placeholder_record_layers() {
        let r = record();
        assert_eq!(r.validate(), Ok(()));
        assert_eq!(r.to_placeholder_text(), "⟦glyph:qin-001⟧");

        let mut no_image = record();
        no_image.image_ref = "  ".into();
        assert_eq!(no_image.validate(), Err(PlaceholderError::MissingImageRef));

        let mut mismatch = record();
        mismatch.transcription_status = TranscriptionStatus::None;
        assert_eq!(
            mismatch.validate(),
            Err(PlaceholderError::TranscriptionMismatch)
        );

        let mut confirmed_without_text = record();
        confirmed_without_text.transcription = None;
        confirmed_without_text.transcription_status = TranscriptionStatus::Confirmed;
        assert_eq!(
            confirmed_without_text.validate(),
            Err(PlaceholderError::TranscriptionMismatch)
        );
    }

    fn stats(stratum: GlyphStratum, samples: u64, errors: u64) -> StratumStats {
        StratumStats {
            stratum,
            samples,
            errors,
            silent_misreads: 0,
            placeholders: 0,
        }
    }

    #[test]
    fn regression_report_requires_all_strata() {
        let full = vec![
            stats(GlyphStratum::Common, 1000, 10),
            stats(GlyphStratum::Rare, 200, 20),
            stats(GlyphStratum::Extension, 50, 10),
            stats(GlyphStratum::NoCodepoint, 0, 0), // 无样本层显式存在
        ];
        assert_eq!(validate_regression_report(&full), Ok(()));

        // 缺无码位层：拒绝，不许总平均掩盖
        assert_eq!(
            validate_regression_report(&full[..3]),
            Err(PlaceholderError::IncompleteStrata)
        );
        // 重复层
        let mut dup = full.clone();
        dup[3].stratum = GlyphStratum::Common;
        assert_eq!(
            validate_regression_report(&dup),
            Err(PlaceholderError::IncompleteStrata)
        );
    }

    #[test]
    fn stratum_rates_and_zero_samples() {
        let mut s = stats(GlyphStratum::Rare, 200, 20);
        s.silent_misreads = 5;
        s.placeholders = 8;
        assert_eq!(s.error_rate(), Some(0.1));
        assert_eq!(s.silent_misread_rate(), Some(0.025));
        assert_eq!(s.placeholder_rate(), Some(0.04));

        let empty = stats(GlyphStratum::NoCodepoint, 0, 0);
        assert_eq!(empty.error_rate(), None); // 无样本不是 0 错误率
    }
}
