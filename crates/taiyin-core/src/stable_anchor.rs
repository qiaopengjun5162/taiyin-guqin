//! 减字与行稳定锚点契约——每减字、每行留稳定编号，
//! 识别错了按编号打补丁修正，不整页重跑（规格
//! `docs/sdd/stable-anchor/spec.md`）。
//!
//! 借 sheet2midi 给每个音符与小节留稳定 `xml:id` 的
//! 形状：先留号、按号修正。编号不随位置与重排漂移，
//! 删除进墓碑永不复用，旧补丁与批注引用的编号永远
//! 可解析或明确已删。
//!
//! 本模块是纯校验：不生成编号、不改谱面数据结构、
//! 不接识别引擎与编辑器、不新增 WASM 导出。入库与
//! 编辑器接线时消费这里的判定，保证「改一处推倒
//! 整页」「编号悄悄换人」在契约阶段就被拒绝。

/// 锚点类别：减字，或一行谱。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AnchorKind {
    /// 单个减字。
    Note,
    /// 一行谱，补丁与校对的作用域边界。
    Line,
}

impl AnchorKind {
    /// 该类别的编号前缀。
    pub fn id_prefix(self) -> &'static str {
        match self {
            AnchorKind::Note => "ty-note-",
            AnchorKind::Line => "ty-line-",
        }
    }
}

/// 一个锚点登记。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Anchor {
    /// 稳定编号，唯一，带类别前缀。
    pub id: String,
    /// 类别。
    pub kind: AnchorKind,
    /// 减字归属的行编号；行本身恒为 `None`。
    pub line_id: Option<String>,
}

/// 谱面锚点登记表：全部锚点 + 墓碑 + 当前版本。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AnchorRegistry {
    /// 当前全部锚点。
    pub anchors: Vec<Anchor>,
    /// 已删除锚点的墓碑编号，永不复用。
    pub tombstones: Vec<String>,
    /// 当前谱面版本，补丁基线与之对照。
    pub version: u64,
}

impl AnchorRegistry {
    fn find(&self, id: &str) -> Option<&Anchor> {
        self.anchors.iter().find(|anchor| anchor.id == id)
    }
}

fn valid_id(id: &str, kind: AnchorKind) -> bool {
    match id.strip_prefix(kind.id_prefix()) {
        Some(suffix) => !suffix.is_empty() && !suffix.chars().any(char::is_whitespace),
        None => false,
    }
}

/// 校验登记表本身，返回全部问题（空表示合法）。
pub fn validate_registry(registry: &AnchorRegistry) -> Vec<String> {
    let mut problems = Vec::new();
    if registry.anchors.is_empty() {
        problems.push("锚点登记表为空".to_string());
        return problems;
    }
    if !registry
        .anchors
        .iter()
        .any(|anchor| anchor.kind == AnchorKind::Line)
    {
        problems.push("登记表没有行锚点".to_string());
    }

    let mut seen: Vec<&str> = Vec::new();
    for anchor in &registry.anchors {
        if !valid_id(&anchor.id, anchor.kind) {
            problems.push(format!("锚点编号非法：{}", anchor.id));
        } else if seen.contains(&anchor.id.as_str()) {
            problems.push(format!("锚点编号重复：{}", anchor.id));
        } else {
            seen.push(anchor.id.as_str());
        }
        if registry.tombstones.iter().any(|dead| dead == &anchor.id) {
            problems.push(format!("锚点 {} 已在墓碑中，不得复活", anchor.id));
        }
        match anchor.kind {
            AnchorKind::Note => match &anchor.line_id {
                None => problems.push(format!("减字 {} 未归属任何行", anchor.id)),
                Some(line_id) => {
                    let belongs = registry
                        .find(line_id)
                        .is_some_and(|line| line.kind == AnchorKind::Line);
                    if !belongs {
                        problems.push(format!("减字 {} 归属的行 {} 不存在", anchor.id, line_id));
                    }
                }
            },
            AnchorKind::Line => {
                if anchor.line_id.is_some() {
                    problems.push(format!("行 {} 不得再归属其他锚点", anchor.id));
                }
            }
        }
    }
    problems
}

/// 校验跨版本编号稳定性：存活不改号、消失须墓碑、
/// 墓碑不复用。纯重排合法。
pub fn validate_stability(old: &AnchorRegistry, new: &AnchorRegistry) -> Vec<String> {
    let mut problems = Vec::new();
    for anchor in &old.anchors {
        match new.find(&anchor.id) {
            Some(current) => {
                if current.kind != anchor.kind {
                    problems.push(format!("锚点 {} 跨版本改了类别", anchor.id));
                }
            }
            None => {
                if !new.tombstones.iter().any(|dead| dead == &anchor.id) {
                    problems.push(format!("锚点 {} 消失但未登记墓碑", anchor.id));
                }
            }
        }
    }
    for dead in &old.tombstones {
        if new.find(dead).is_some() {
            problems.push(format!("墓碑编号 {dead} 被新锚点复用"));
        }
        if !new.tombstones.iter().any(|kept| kept == dead) {
            problems.push(format!("墓碑编号 {dead} 在新版被遗忘"));
        }
    }
    problems
}

/// 补丁操作。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PatchOp {
    /// 替换目标内容，保留原编号。
    Replace,
    /// 在目标之后插入新锚点，新编号不得撞现存或墓碑。
    InsertAfter {
        /// 新锚点编号。
        new_id: String,
    },
    /// 删除目标，必须登记墓碑；删行须声明是否级联。
    Delete {
        /// 是否级联删除行内减字（逐个登记墓碑）。
        cascade: bool,
    },
}

/// 补丁作用域。单处修正不得整页重跑。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PatchScope {
    /// 只动目标锚点。
    AnchorOnly,
    /// 动目标所在行。
    LineOnly,
    /// 整页重新识别：单处修正恒拒绝。
    WholePageRerun,
}

/// 一条按编号提交的修正补丁。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AnchorPatch {
    /// 目标锚点编号。
    pub anchor_id: String,
    /// 补丁所基于的谱面版本。
    pub base_version: u64,
    /// 操作。
    pub op: PatchOp,
    /// 作用域。
    pub scope: PatchScope,
    /// 本补丁登记的墓碑编号（删除时必填）。
    pub tombstones: Vec<String>,
}

/// 校验一批补丁对当前登记表是否合法。
pub fn validate_patches(registry: &AnchorRegistry, patches: &[AnchorPatch]) -> Vec<String> {
    let mut problems = Vec::new();
    if patches.is_empty() {
        problems.push("补丁批次为空".to_string());
        return problems;
    }

    let mut targeted: Vec<&str> = Vec::new();
    for patch in patches {
        if targeted.contains(&patch.anchor_id.as_str()) {
            problems.push(format!(
                "锚点 {} 在同一批次被多条补丁无序改写",
                patch.anchor_id
            ));
        } else {
            targeted.push(patch.anchor_id.as_str());
        }
        if patch.scope == PatchScope::WholePageRerun {
            problems.push(format!(
                "补丁 {} 声明整页重跑，单处修正只许动目标或所在行",
                patch.anchor_id
            ));
        }
        if patch.base_version != registry.version {
            problems.push(format!(
                "补丁 {} 基线版本 {} 与当前版本 {} 不一致",
                patch.anchor_id, patch.base_version, registry.version
            ));
        }
        let Some(target) = registry.find(&patch.anchor_id) else {
            problems.push(format!("补丁目标 {} 不存在", patch.anchor_id));
            continue;
        };
        match &patch.op {
            PatchOp::Replace => {}
            PatchOp::InsertAfter { new_id } => {
                if registry.find(new_id).is_some()
                    || registry.tombstones.iter().any(|dead| dead == new_id)
                {
                    problems.push(format!("插入的新编号 {new_id} 与现存或墓碑冲突"));
                }
            }
            PatchOp::Delete { cascade } => {
                if !patch.tombstones.iter().any(|dead| dead == &patch.anchor_id) {
                    problems.push(format!("删除 {} 未登记墓碑", patch.anchor_id));
                }
                if target.kind == AnchorKind::Line {
                    let children: Vec<&Anchor> = registry
                        .anchors
                        .iter()
                        .filter(|anchor| anchor.line_id.as_deref() == Some(target.id.as_str()))
                        .collect();
                    if !children.is_empty() && !cascade {
                        problems.push(format!(
                            "删行 {} 时行内仍有 {} 个减字且未声明级联",
                            target.id,
                            children.len()
                        ));
                    }
                    if *cascade {
                        for child in children {
                            if !patch.tombstones.iter().any(|dead| dead == &child.id) {
                                problems.push(format!(
                                    "级联删行 {} 未登记减字 {} 的墓碑",
                                    target.id, child.id
                                ));
                            }
                        }
                    }
                }
            }
        }
    }
    problems
}

/// 一条导出映射：锚点编号到对外 `xml:id`。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExportMapping {
    /// 锚点编号。
    pub anchor_id: String,
    /// 对外导出编号。
    pub xml_id: String,
}

/// 校验导出映射：每个锚点都有登记映射、导出编号
/// 全局唯一、不临时编新号。
pub fn validate_export_mappings(
    registry: &AnchorRegistry,
    mappings: &[ExportMapping],
) -> Vec<String> {
    let mut problems = Vec::new();
    let mut seen_xml: Vec<&str> = Vec::new();
    for mapping in mappings {
        if registry.find(&mapping.anchor_id).is_none() {
            problems.push(format!("导出映射引用未登记锚点 {}", mapping.anchor_id));
        }
        if mapping.xml_id.trim().is_empty() {
            problems.push(format!("锚点 {} 的导出编号为空", mapping.anchor_id));
        } else if seen_xml.contains(&mapping.xml_id.as_str()) {
            problems.push(format!("导出编号撞号：{}", mapping.xml_id));
        } else {
            seen_xml.push(mapping.xml_id.as_str());
        }
    }
    for anchor in &registry.anchors {
        if !mappings
            .iter()
            .any(|mapping| mapping.anchor_id == anchor.id)
        {
            problems.push(format!("锚点 {} 没有登记导出映射", anchor.id));
        }
    }
    problems
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(id: &str) -> Anchor {
        Anchor {
            id: id.to_string(),
            kind: AnchorKind::Line,
            line_id: None,
        }
    }

    fn note(id: &str, line_id: &str) -> Anchor {
        Anchor {
            id: id.to_string(),
            kind: AnchorKind::Note,
            line_id: Some(line_id.to_string()),
        }
    }

    fn registry() -> AnchorRegistry {
        AnchorRegistry {
            anchors: vec![
                line("ty-line-a"),
                note("ty-note-1", "ty-line-a"),
                note("ty-note-2", "ty-line-a"),
                line("ty-line-b"),
                note("ty-note-3", "ty-line-b"),
            ],
            tombstones: vec!["ty-note-old".to_string()],
            version: 7,
        }
    }

    fn patch(anchor_id: &str, op: PatchOp) -> AnchorPatch {
        AnchorPatch {
            anchor_id: anchor_id.to_string(),
            base_version: 7,
            op,
            scope: PatchScope::AnchorOnly,
            tombstones: Vec::new(),
        }
    }

    #[test]
    fn valid_registry_passes() {
        assert!(validate_registry(&registry()).is_empty());
    }

    #[test]
    fn bad_prefix_duplicate_and_orphan_rejected() {
        let mut reg = registry();
        reg.anchors.push(note("note-9", "ty-line-a"));
        reg.anchors.push(note("ty-note-1", "ty-line-a"));
        reg.anchors.push(note("ty-note-9", "ty-line-missing"));
        let problems = validate_registry(&reg);
        assert_eq!(problems.len(), 3, "{problems:?}");
    }

    #[test]
    fn tombstoned_anchor_cannot_revive() {
        let mut reg = registry();
        reg.anchors.push(note("ty-note-old", "ty-line-a"));
        assert!(!validate_registry(&reg).is_empty());
    }

    #[test]
    fn pure_reorder_is_stable() {
        let old = registry();
        let mut new = registry();
        new.anchors.reverse();
        new.version = 8;
        assert!(validate_stability(&old, &new).is_empty());
    }

    #[test]
    fn disappearance_without_tombstone_rejected() {
        let old = registry();
        let mut new = registry();
        new.anchors.retain(|anchor| anchor.id != "ty-note-2");
        assert!(!validate_stability(&old, &new).is_empty());
        new.tombstones.push("ty-note-2".to_string());
        assert!(validate_stability(&old, &new).is_empty());
    }

    #[test]
    fn replace_patch_keeps_anchor_and_passes() {
        let patches = vec![patch("ty-note-1", PatchOp::Replace)];
        assert!(validate_patches(&registry(), &patches).is_empty());
    }

    #[test]
    fn whole_page_rerun_rejected() {
        let mut single = patch("ty-note-1", PatchOp::Replace);
        single.scope = PatchScope::WholePageRerun;
        assert!(!validate_patches(&registry(), &[single]).is_empty());
    }

    #[test]
    fn stale_base_and_missing_target_rejected() {
        let mut stale = patch("ty-note-1", PatchOp::Replace);
        stale.base_version = 6;
        let missing = patch("ty-note-404", PatchOp::Replace);
        let problems = validate_patches(&registry(), &[stale, missing]);
        assert_eq!(problems.len(), 2, "{problems:?}");
    }

    #[test]
    fn insert_collision_with_tombstone_rejected() {
        let insert = patch(
            "ty-note-1",
            PatchOp::InsertAfter {
                new_id: "ty-note-old".to_string(),
            },
        );
        assert!(!validate_patches(&registry(), &[insert]).is_empty());
    }

    #[test]
    fn delete_line_requires_cascade_tombstones() {
        let mut bare = patch("ty-line-a", PatchOp::Delete { cascade: false });
        bare.tombstones = vec!["ty-line-a".to_string()];
        assert!(!validate_patches(&registry(), &[bare]).is_empty());

        let mut cascaded = patch("ty-line-a", PatchOp::Delete { cascade: true });
        cascaded.tombstones = vec![
            "ty-line-a".to_string(),
            "ty-note-1".to_string(),
            "ty-note-2".to_string(),
        ];
        assert!(validate_patches(&registry(), &[cascaded]).is_empty());
    }

    #[test]
    fn duplicate_target_in_batch_rejected() {
        let patches = vec![
            patch("ty-note-1", PatchOp::Replace),
            patch("ty-note-1", PatchOp::Replace),
        ];
        assert!(!validate_patches(&registry(), &patches).is_empty());
    }

    #[test]
    fn export_mappings_must_cover_and_not_collide() {
        let reg = registry();
        let full: Vec<ExportMapping> = reg
            .anchors
            .iter()
            .map(|anchor| ExportMapping {
                anchor_id: anchor.id.clone(),
                xml_id: anchor.id.clone(),
            })
            .collect();
        assert!(validate_export_mappings(&reg, &full).is_empty());

        let mut broken = full.clone();
        broken.pop();
        broken[0].xml_id = broken[1].xml_id.clone();
        let problems = validate_export_mappings(&reg, &broken);
        assert_eq!(problems.len(), 2, "{problems:?}");
    }
}
