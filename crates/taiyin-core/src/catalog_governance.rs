//! 古琴目录数据治理校验：口径分离、别名互挂、存目无谱
//! 单列、不确定性保留、快照日期标注。
//!
//! 规格：`docs/sdd/catalog-governance/spec.md`。
//! 核心纪律：文献/曲名/版本明细三种口径不混用；别名必须
//! 双向；存疑修饰不确证化；对外计数必带快照日期与来源。

use std::collections::HashSet;

#[derive(Debug, Clone, PartialEq)]
pub enum CatalogError {
    /// 计数口径不合法。
    InvalidCounts(String),
    /// 别名挂接不合法。
    InvalidAlias(String),
    /// 不确定性标注不合法。
    InvalidUncertainty(String),
}

impl std::fmt::Display for CatalogError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidCounts(msg) => write!(f, "计数口径非法: {msg}"),
            Self::InvalidAlias(msg) => write!(f, "别名挂接非法: {msg}"),
            Self::InvalidUncertainty(msg) => write!(f, "不确定性标注非法: {msg}"),
        }
    }
}

impl std::error::Error for CatalogError {}

/// 计数口径种类（REQ-1.1），三种互不混用。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CountKind {
    /// 文献：版本单元，同书不同版本各计一部。
    Literature,
    /// 曲名：去重后的琴曲。
    Tune,
    /// 版本明细：逐行版本记录。
    VersionRow,
}

/// 一次对外计数声明（REQ-1.3、REQ-5.1）。
#[derive(Debug, Clone, PartialEq)]
pub struct CountClaim {
    pub kind: CountKind,
    pub value: usize,
    /// 声明时用的口径标签，必须与 kind 一致。
    pub labeled_as: CountKind,
    /// 快照日期 YYYY-MM-DD，必填。
    pub snapshot_date: String,
    /// 数据来源，必填。
    pub source: String,
}

/// 目录计数总览（REQ-1.2、REQ-3.1）。
#[derive(Debug, Clone, PartialEq)]
pub struct CatalogCounts {
    pub literature: usize,
    /// 有曲目表的文献数。
    pub literature_with_catalog: usize,
    pub tunes: usize,
    pub version_rows: usize,
    /// 存目无谱条数，单列不计入 version_rows。
    pub catalogued_no_score: usize,
    pub snapshot_date: String,
    pub source: String,
}

fn valid_date(s: &str) -> bool {
    let parts: Vec<&str> = s.split('-').collect();
    if parts.len() != 3 {
        return false;
    }
    let (y, m, d) = (parts[0], parts[1], parts[2]);
    y.len() == 4
        && m.len() == 2
        && d.len() == 2
        && y.bytes().all(|b| b.is_ascii_digit())
        && m.parse::<u32>().is_ok_and(|v| (1..=12).contains(&v))
        && d.parse::<u32>().is_ok_and(|v| (1..=31).contains(&v))
}

fn check_snapshot(date: &str, source: &str, today: &str) -> Result<(), CatalogError> {
    if !valid_date(date) {
        return Err(CatalogError::InvalidCounts(format!(
            "快照日期缺失或格式非法: {date:?}，对外计数必带快照日期"
        )));
    }
    if source.trim().is_empty() {
        return Err(CatalogError::InvalidCounts(
            "数据来源为空，对外计数必带来源".into(),
        ));
    }
    if valid_date(today) && date > today {
        return Err(CatalogError::InvalidCounts(format!(
            "快照日期 {date} 晚于今天 {today}"
        )));
    }
    Ok(())
}

/// 校验一次对外计数声明（REQ-1.3、REQ-5）。
pub fn validate_count_claim(claim: &CountClaim, today: &str) -> Result<(), CatalogError> {
    if claim.kind != claim.labeled_as {
        return Err(CatalogError::InvalidCounts(
            "口径混用：数字种类与声明标签不一致".into(),
        ));
    }
    check_snapshot(&claim.snapshot_date, &claim.source, today)
}

/// 校验目录计数总览（REQ-1.2、REQ-3.1、REQ-5）。
pub fn validate_counts(counts: &CatalogCounts, today: &str) -> Result<(), CatalogError> {
    check_snapshot(&counts.snapshot_date, &counts.source, today)?;
    if counts.literature_with_catalog > counts.literature {
        return Err(CatalogError::InvalidCounts(format!(
            "有曲目表文献 {} 超过文献总数 {}",
            counts.literature_with_catalog, counts.literature
        )));
    }
    // 每首有谱琴曲至少一行版本明细；存目无谱不占行（REQ-3.1）。
    if counts.version_rows < counts.tunes {
        return Err(CatalogError::InvalidCounts(format!(
            "版本明细 {} 行少于去重曲名 {} 首，口径疑混用",
            counts.version_rows, counts.tunes
        )));
    }
    Ok(())
}

/// 一条别名挂接（REQ-2）。
#[derive(Debug, Clone, PartialEq)]
pub struct AliasLink {
    pub from: String,
    pub to: String,
}

/// 校验别名双向互挂（REQ-2）。
pub fn validate_alias_links(tune_ids: &[String], links: &[AliasLink]) -> Result<(), CatalogError> {
    let known: HashSet<&str> = tune_ids.iter().map(String::as_str).collect();
    let pairs: HashSet<(&str, &str)> = links
        .iter()
        .map(|l| (l.from.as_str(), l.to.as_str()))
        .collect();
    if pairs.len() != links.len() {
        return Err(CatalogError::InvalidAlias("别名挂接重复".into()));
    }
    for link in links {
        if link.from == link.to {
            return Err(CatalogError::InvalidAlias(format!(
                "曲名 {} 自挂别名",
                link.from
            )));
        }
        for end in [&link.from, &link.to] {
            if !known.contains(end.as_str()) {
                return Err(CatalogError::InvalidAlias(format!("别名端点 {end} 未登记")));
            }
        }
        if !pairs.contains(&(link.to.as_str(), link.from.as_str())) {
            return Err(CatalogError::InvalidAlias(format!(
                "别名 {} -> {} 单向挂接，必须双向互挂",
                link.from, link.to
            )));
        }
    }
    Ok(())
}

/// 存目无谱条目（REQ-3）。
#[derive(Debug, Clone, PartialEq)]
pub struct CataloguedNoScore {
    pub title: String,
    /// 著录出处，必填。
    pub provenance: String,
    /// 是否被计入版本明细，必须为 false。
    pub counted_in_version_rows: bool,
}

/// 校验存目无谱单列（REQ-3）。
pub fn validate_catalogued_no_score(entries: &[CataloguedNoScore]) -> Result<(), CatalogError> {
    for entry in entries {
        if entry.title.trim().is_empty() || entry.provenance.trim().is_empty() {
            return Err(CatalogError::InvalidCounts(
                "存目无谱条目缺标题或著录出处".into(),
            ));
        }
        if entry.counted_in_version_rows {
            return Err(CatalogError::InvalidCounts(format!(
                "存目无谱《{}》计入版本明细，必须单列",
                entry.title
            )));
        }
    }
    Ok(())
}

/// 字段确定性状态（REQ-4）。
#[derive(Debug, Clone, PartialEq)]
pub enum FieldState {
    /// 已知且有出处。
    Known { value: String, provenance: String },
    /// 空值/不详，保留未知。
    Unknown,
    /// 带存疑修饰（相传/旧题/传为等），照原文保留。
    Qualified { text: String },
}

/// 一个目录字段及其确认声明（REQ-4）。
#[derive(Debug, Clone, PartialEq)]
pub struct CatalogField {
    pub name: String,
    pub state: FieldState,
    /// 是否对外标为已确认。
    pub claimed_confirmed: bool,
    /// 未知字段后填值时的新证据出处。
    pub new_evidence: Option<String>,
}

/// 校验不确定性保留（REQ-4）。
pub fn validate_field(field: &CatalogField) -> Result<(), CatalogError> {
    match &field.state {
        FieldState::Known { value, provenance } => {
            if value.trim().is_empty() || provenance.trim().is_empty() {
                return Err(CatalogError::InvalidUncertainty(format!(
                    "字段 {} 标已知但缺值或出处",
                    field.name
                )));
            }
        }
        FieldState::Unknown => {
            if field.claimed_confirmed {
                return Err(CatalogError::InvalidUncertainty(format!(
                    "字段 {} 为未知却标已确认，推测补全拒绝",
                    field.name
                )));
            }
        }
        FieldState::Qualified { text } => {
            if text.trim().is_empty() {
                return Err(CatalogError::InvalidUncertainty(format!(
                    "字段 {} 存疑修饰文本为空",
                    field.name
                )));
            }
            if field.claimed_confirmed {
                return Err(CatalogError::InvalidUncertainty(format!(
                    "字段 {} 带存疑修饰却标已确认，确证化拒绝",
                    field.name
                )));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn counts() -> CatalogCounts {
        CatalogCounts {
            literature: 283,
            literature_with_catalog: 215,
            tunes: 1017,
            version_rows: 5758,
            catalogued_no_score: 69,
            snapshot_date: "2026-10-10".into(),
            source: "示例数据库快照".into(),
        }
    }

    #[test]
    fn valid_counts_pass() {
        assert!(validate_counts(&counts(), "2026-12-29").is_ok());
    }

    #[test]
    fn caliber_mix_rejected() {
        let claim = CountClaim {
            kind: CountKind::VersionRow,
            value: 5758,
            labeled_as: CountKind::Tune,
            snapshot_date: "2026-10-10".into(),
            source: "示例".into(),
        };
        assert!(validate_count_claim(&claim, "2026-12-29").is_err());
    }

    #[test]
    fn missing_snapshot_or_source_rejected() {
        let mut c = counts();
        c.snapshot_date = String::new();
        assert!(validate_counts(&c, "2026-12-29").is_err());
        let mut c = counts();
        c.source = " ".into();
        assert!(validate_counts(&c, "2026-12-29").is_err());
        let mut c = counts();
        c.snapshot_date = "2027-01-01".into();
        assert!(validate_counts(&c, "2026-12-29").is_err());
    }

    #[test]
    fn inconsistent_counts_rejected() {
        let mut c = counts();
        c.literature_with_catalog = 999;
        assert!(validate_counts(&c, "2026-12-29").is_err());
        let mut c = counts();
        c.version_rows = 100;
        assert!(validate_counts(&c, "2026-12-29").is_err());
    }

    #[test]
    fn alias_must_be_bidirectional() {
        let ids = vec!["a".to_string(), "b".to_string()];
        let one_way = vec![AliasLink {
            from: "a".into(),
            to: "b".into(),
        }];
        assert!(validate_alias_links(&ids, &one_way).is_err());
        let both = vec![
            AliasLink {
                from: "a".into(),
                to: "b".into(),
            },
            AliasLink {
                from: "b".into(),
                to: "a".into(),
            },
        ];
        assert!(validate_alias_links(&ids, &both).is_ok());
    }

    #[test]
    fn alias_self_unknown_duplicate_rejected() {
        let ids = vec!["a".to_string()];
        let self_link = vec![AliasLink {
            from: "a".into(),
            to: "a".into(),
        }];
        assert!(validate_alias_links(&ids, &self_link).is_err());
        let unknown = vec![
            AliasLink {
                from: "a".into(),
                to: "x".into(),
            },
            AliasLink {
                from: "x".into(),
                to: "a".into(),
            },
        ];
        assert!(validate_alias_links(&ids, &unknown).is_err());
    }

    #[test]
    fn catalogued_no_score_listed_separately() {
        let ok = vec![CataloguedNoScore {
            title: "某曲".into(),
            provenance: "某谱目著录".into(),
            counted_in_version_rows: false,
        }];
        assert!(validate_catalogued_no_score(&ok).is_ok());
        let bad = vec![CataloguedNoScore {
            counted_in_version_rows: true,
            ..ok[0].clone()
        }];
        assert!(validate_catalogued_no_score(&bad).is_err());
    }

    #[test]
    fn qualified_not_confirmed() {
        let field = CatalogField {
            name: "作者".into(),
            state: FieldState::Qualified {
                text: "传为某人作".into(),
            },
            claimed_confirmed: true,
            new_evidence: None,
        };
        assert!(validate_field(&field).is_err());
        let field = CatalogField {
            claimed_confirmed: false,
            ..field
        };
        assert!(validate_field(&field).is_ok());
    }

    #[test]
    fn unknown_not_confirmed_known_needs_provenance() {
        let field = CatalogField {
            name: "朝代".into(),
            state: FieldState::Unknown,
            claimed_confirmed: true,
            new_evidence: None,
        };
        assert!(validate_field(&field).is_err());
        let field = CatalogField {
            name: "朝代".into(),
            state: FieldState::Known {
                value: "清".into(),
                provenance: String::new(),
            },
            claimed_confirmed: true,
            new_evidence: None,
        };
        assert!(validate_field(&field).is_err());
    }
}
