//! 缺字注册表——无编码减字符号先发稳定编号、挂图片兜底、
//! 字体补齐后映射迁移、编号永不复用。
//!
//! 规格：`docs/sdd/missing-glyph-registry/spec.md`。
//! 移植印章缺字库「缺字先有号、按部首编码命名」的形状，
//! 类别换成减字部件类别。与 `glyph_placeholder`（正文占位符）
//! 和 `font_registry`（字体加载）分工，不重复建设。
//!
//! 本模块是纯校验：不渲染、不发网络请求、不新增 WASM 导出。

/// 部件类别词表（借按部首分类的形状）。词表外类别拒绝，
/// 防拼写错误静默建出新类别。
pub const CATEGORIES: [&str; 6] = ["left", "right", "hui", "string", "ornament", "composite"];

/// 临时编号前缀。
pub const ID_PREFIX: &str = "ty-mg-";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RegistryError {
    /// 编号格式不合法（应为 ty-mg-<类别>-<正整数序号>）。
    InvalidId(String),
    /// 类别不在词表内。
    UnknownCategory(String),
    /// 临时状态缺图片兜底引用。
    MissingImageFallback(String),
    /// 登记缺出处说明。
    MissingSource(String),
    /// 临时状态宣称可由字体渲染。
    ProvisionalClaimsFont(String),
    /// 编号重复登记。
    DuplicateId(String),
    /// 同类别序号冲突（编号不同但序号被占，疑抄错）。
    DuplicateSequence(String),
    /// 复用已迁移/已退役的墓碑编号。
    TombstoneReuse(String),
    /// 已迁移但缺目标码，或目标码被另一条记录占用。
    MigrationTarget(String),
    /// 链式迁移：目标是另一个临时编号。
    ChainedMigration(String),
    /// 已退役但缺理由。
    RetiredWithoutReason(String),
    /// 解析未知编号：拒绝，不猜形近字。
    UnknownId(String),
}

impl std::fmt::Display for RegistryError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidId(id) => write!(f, "临时编号格式不合法: {id:?}"),
            Self::UnknownCategory(c) => write!(f, "类别不在词表内: {c:?}"),
            Self::MissingImageFallback(id) => write!(f, "{id} 临时状态缺图片兜底"),
            Self::MissingSource(id) => write!(f, "{id} 登记缺出处说明"),
            Self::ProvisionalClaimsFont(id) => write!(f, "{id} 临时状态不得宣称字体渲染"),
            Self::DuplicateId(id) => write!(f, "编号重复登记: {id}"),
            Self::DuplicateSequence(id) => write!(f, "同类别序号冲突: {id}"),
            Self::TombstoneReuse(id) => write!(f, "墓碑编号不许复用: {id}"),
            Self::MigrationTarget(id) => write!(f, "{id} 迁移目标缺失或被占用"),
            Self::ChainedMigration(id) => write!(f, "{id} 不许链式迁移到临时编号"),
            Self::RetiredWithoutReason(id) => write!(f, "{id} 退役缺理由"),
            Self::UnknownId(id) => write!(f, "未知编号，拒绝解析: {id}"),
        }
    }
}

impl std::error::Error for RegistryError {}

/// 记录状态。编号一经发出永不更改；迁移与退役都进墓碑集。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EntryStatus {
    /// 临时：靠图片兜底显示，字体未覆盖。
    Provisional,
    /// 已迁移到真实减字码/字形编码，旧编号保留别名。
    Migrated { target_code: String },
    /// 已退役（如确认是误登记），编号保留墓碑。
    Retired { reason: String },
}

/// 一条缺字登记。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RegistryEntry {
    /// 临时编号 `ty-mg-<类别>-<序号>`。
    pub id: String,
    /// 图片兜底引用（临时状态必填；迁移后可保留作对照）。
    pub image_ref: Option<String>,
    /// 出处说明（哪部琴书/哪首谱出现），必填。
    pub source: String,
    /// 是否宣称可由字体渲染（临时状态必须为 false）。
    pub font_renderable: bool,
    pub status: EntryStatus,
}

/// 解析编号，返回 (类别, 序号)。格式或类别不合法返回错误。
pub fn parse_id(id: &str) -> Result<(&str, u32), RegistryError> {
    let rest = id
        .strip_prefix(ID_PREFIX)
        .ok_or_else(|| RegistryError::InvalidId(id.to_string()))?;
    let (category, seq) = rest
        .rsplit_once('-')
        .ok_or_else(|| RegistryError::InvalidId(id.to_string()))?;
    if !CATEGORIES.contains(&category) {
        return Err(RegistryError::UnknownCategory(category.to_string()));
    }
    if seq.is_empty() || !seq.bytes().all(|b| b.is_ascii_digit()) {
        return Err(RegistryError::InvalidId(id.to_string()));
    }
    // 前导零会让同一序号有两种写法，引用即漂移，拒绝。
    if seq.len() > 1 && seq.starts_with('0') {
        return Err(RegistryError::InvalidId(id.to_string()));
    }
    let n: u32 = seq
        .parse()
        .map_err(|_| RegistryError::InvalidId(id.to_string()))?;
    if n == 0 {
        return Err(RegistryError::InvalidId(id.to_string()));
    }
    Ok((category, n))
}

fn validate_entry(entry: &RegistryEntry) -> Result<(), RegistryError> {
    parse_id(&entry.id)?;
    if entry.source.trim().is_empty() {
        return Err(RegistryError::MissingSource(entry.id.clone()));
    }
    match &entry.status {
        EntryStatus::Provisional => {
            match &entry.image_ref {
                Some(img) if !img.trim().is_empty() => {}
                _ => return Err(RegistryError::MissingImageFallback(entry.id.clone())),
            }
            if entry.font_renderable {
                return Err(RegistryError::ProvisionalClaimsFont(entry.id.clone()));
            }
        }
        EntryStatus::Migrated { target_code } => {
            if target_code.trim().is_empty() {
                return Err(RegistryError::MigrationTarget(entry.id.clone()));
            }
            if target_code.starts_with(ID_PREFIX) {
                return Err(RegistryError::ChainedMigration(entry.id.clone()));
            }
        }
        EntryStatus::Retired { reason } => {
            if reason.trim().is_empty() {
                return Err(RegistryError::RetiredWithoutReason(entry.id.clone()));
            }
        }
    }
    Ok(())
}

/// 校验整个注册表：逐条合法、编号唯一、类别内序号唯一、
/// 迁移目标不被两条记录占用。
pub fn validate_registry(entries: &[RegistryEntry]) -> Result<(), RegistryError> {
    let mut ids: Vec<&str> = Vec::new();
    let mut sequences: Vec<(&str, u32)> = Vec::new();
    let mut targets: Vec<&str> = Vec::new();
    for entry in entries {
        validate_entry(entry)?;
        if ids.contains(&entry.id.as_str()) {
            return Err(RegistryError::DuplicateId(entry.id.clone()));
        }
        ids.push(entry.id.as_str());
        let (category, seq) = parse_id(&entry.id)?;
        if sequences.contains(&(category, seq)) {
            return Err(RegistryError::DuplicateSequence(entry.id.clone()));
        }
        sequences.push((category, seq));
        if let EntryStatus::Migrated { target_code } = &entry.status {
            if targets.contains(&target_code.as_str()) {
                return Err(RegistryError::MigrationTarget(entry.id.clone()));
            }
            targets.push(target_code.as_str());
        }
    }
    Ok(())
}

/// 校验一批新登记不复用墓碑编号：墓碑集为既有已迁移/已退役编号。
/// 新登记与既有临时编号重复同样拒绝（编号只发一次）。
pub fn validate_new_entries(
    existing: &[RegistryEntry],
    new_entries: &[RegistryEntry],
) -> Result<(), RegistryError> {
    validate_registry(existing)?;
    for entry in new_entries {
        validate_entry(entry)?;
        if let Some(old) = existing.iter().find(|e| e.id == entry.id) {
            return Err(match old.status {
                EntryStatus::Provisional => RegistryError::DuplicateId(entry.id.clone()),
                _ => RegistryError::TombstoneReuse(entry.id.clone()),
            });
        }
    }
    let mut all: Vec<RegistryEntry> = existing.to_vec();
    all.extend(new_entries.iter().cloned());
    validate_registry(&all)
}

/// 按编号解析的四种结局。未知编号拒绝，不猜形近字。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Resolution {
    /// 临时：用图片兜底显示。
    ProvisionalImage(String),
    /// 已迁移：用真实编码，旧编号作别名。
    MigratedCode(String),
    /// 已退役：带理由，不再显示为有效符号。
    Retired(String),
}

pub fn resolve(entries: &[RegistryEntry], id: &str) -> Result<Resolution, RegistryError> {
    parse_id(id)?;
    let entry = entries
        .iter()
        .find(|e| e.id == id)
        .ok_or_else(|| RegistryError::UnknownId(id.to_string()))?;
    validate_entry(entry)?;
    Ok(match &entry.status {
        EntryStatus::Provisional => {
            Resolution::ProvisionalImage(entry.image_ref.clone().unwrap_or_default())
        }
        EntryStatus::Migrated { target_code } => Resolution::MigratedCode(target_code.clone()),
        EntryStatus::Retired { reason } => Resolution::Retired(reason.clone()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn provisional(id: &str) -> RegistryEntry {
        RegistryEntry {
            id: id.to_string(),
            image_ref: Some(format!("assets/missing/{id}.svg")),
            source: "琴书指法表".to_string(),
            font_renderable: false,
            status: EntryStatus::Provisional,
        }
    }

    #[test]
    fn valid_registry_passes() {
        let entries = vec![provisional("ty-mg-left-1"), provisional("ty-mg-right-1")];
        assert!(validate_registry(&entries).is_ok());
    }

    #[test]
    fn bad_id_and_category_rejected() {
        assert!(matches!(
            parse_id("mg-left-1"),
            Err(RegistryError::InvalidId(_))
        ));
        assert!(matches!(
            parse_id("ty-mg-left-0"),
            Err(RegistryError::InvalidId(_))
        ));
        assert!(matches!(
            parse_id("ty-mg-left-01"),
            Err(RegistryError::InvalidId(_))
        ));
        assert!(matches!(
            parse_id("ty-mg-radical-1"),
            Err(RegistryError::UnknownCategory(_))
        ));
    }

    #[test]
    fn provisional_needs_image_source_and_no_font_claim() {
        let mut e = provisional("ty-mg-hui-2");
        e.image_ref = None;
        assert!(matches!(
            validate_registry(&[e]),
            Err(RegistryError::MissingImageFallback(_))
        ));
        let mut e = provisional("ty-mg-hui-2");
        e.source = " ".to_string();
        assert!(matches!(
            validate_registry(&[e]),
            Err(RegistryError::MissingSource(_))
        ));
        let mut e = provisional("ty-mg-hui-2");
        e.font_renderable = true;
        assert!(matches!(
            validate_registry(&[e]),
            Err(RegistryError::ProvisionalClaimsFont(_))
        ));
    }

    #[test]
    fn duplicate_id_rejected() {
        let entries = vec![provisional("ty-mg-left-3"), provisional("ty-mg-left-3")];
        assert!(matches!(
            validate_registry(&entries),
            Err(RegistryError::DuplicateId(_))
        ));
    }

    #[test]
    fn tombstone_reuse_rejected() {
        let mut old = provisional("ty-mg-string-4");
        old.status = EntryStatus::Migrated {
            target_code: "sg4".to_string(),
        };
        let new = provisional("ty-mg-string-4");
        assert!(matches!(
            validate_new_entries(&[old], &[new]),
            Err(RegistryError::TombstoneReuse(_))
        ));
    }

    #[test]
    fn migration_target_conflict_and_chain_rejected() {
        let mut a = provisional("ty-mg-left-5");
        a.status = EntryStatus::Migrated {
            target_code: "dn9".to_string(),
        };
        let mut b = provisional("ty-mg-right-5");
        b.status = EntryStatus::Migrated {
            target_code: "dn9".to_string(),
        };
        assert!(matches!(
            validate_registry(&[a, b]),
            Err(RegistryError::MigrationTarget(_))
        ));
        let mut c = provisional("ty-mg-left-6");
        c.status = EntryStatus::Migrated {
            target_code: "ty-mg-left-7".to_string(),
        };
        assert!(matches!(
            validate_registry(&[c]),
            Err(RegistryError::ChainedMigration(_))
        ));
    }

    #[test]
    fn retired_needs_reason() {
        let mut e = provisional("ty-mg-ornament-1");
        e.status = EntryStatus::Retired {
            reason: String::new(),
        };
        assert!(matches!(
            validate_registry(&[e]),
            Err(RegistryError::RetiredWithoutReason(_))
        ));
    }

    #[test]
    fn resolve_four_outcomes() {
        let mut migrated = provisional("ty-mg-left-8");
        migrated.status = EntryStatus::Migrated {
            target_code: "dn9g4".to_string(),
        };
        let mut retired = provisional("ty-mg-left-9");
        retired.status = EntryStatus::Retired {
            reason: "误登记".to_string(),
        };
        let entries = vec![provisional("ty-mg-left-1"), migrated, retired];
        assert!(matches!(
            resolve(&entries, "ty-mg-left-1"),
            Ok(Resolution::ProvisionalImage(_))
        ));
        assert_eq!(
            resolve(&entries, "ty-mg-left-8"),
            Ok(Resolution::MigratedCode("dn9g4".to_string()))
        );
        assert!(matches!(
            resolve(&entries, "ty-mg-left-9"),
            Ok(Resolution::Retired(_))
        ));
        assert!(matches!(
            resolve(&entries, "ty-mg-left-99"),
            Err(RegistryError::UnknownId(_))
        ));
    }

    #[test]
    fn new_entries_append_cleanly() {
        let existing = vec![provisional("ty-mg-composite-1")];
        let new = vec![provisional("ty-mg-composite-2")];
        assert!(validate_new_entries(&existing, &new).is_ok());
    }
}
