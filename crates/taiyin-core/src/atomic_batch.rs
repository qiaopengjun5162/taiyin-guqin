//! 批量改谱原子批次校验（见 docs/sdd/atomic-batch/spec.md）。
//! 整批先校验、任一失败谱面不变、undo 恢复旧版成新版本留痕。

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BatchCommand {
    pub id: String,
    pub target: String,
    pub valid: bool,
    pub ordered_after: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BatchPlan {
    pub batch_id: String,
    pub base_version: u64,
    pub current_version: u64,
    pub commands: Vec<BatchCommand>,
    pub skip_validation: bool,
    pub partial_apply_on_failure: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BatchVerdict {
    Apply { new_version: u64 },
    Reject { reasons: Vec<String> },
}

pub fn validate_batch(plan: &BatchPlan) -> BatchVerdict {
    let mut reasons = Vec::new();
    if plan.skip_validation {
        reasons.push("不得跳过整批校验直接落盘".into());
    }
    if plan.partial_apply_on_failure {
        reasons.push("失败后不得部分落盘".into());
    }
    if plan.commands.is_empty() {
        reasons.push("空批次拒绝".into());
    }
    if plan.base_version != plan.current_version {
        reasons.push(format!(
            "基线版本 {} 与当前版本 {} 不一致，须重新校验",
            plan.base_version, plan.current_version
        ));
    }
    let mut ids = Vec::new();
    for c in &plan.commands {
        if c.id.is_empty() || c.target.is_empty() {
            reasons.push("命令 id 与目标不得为空".into());
        }
        if ids.contains(&c.id) {
            reasons.push(format!("重复命令 id: {}", c.id));
        }
        ids.push(c.id.clone());
        if !c.valid {
            reasons.push(format!("命令 {} 校验失败，整批不落盘", c.id));
        }
    }
    for c in &plan.commands {
        let same_target: Vec<&BatchCommand> = plan
            .commands
            .iter()
            .filter(|o| o.target == c.target && o.id != c.id)
            .collect();
        if !same_target.is_empty() && c.ordered_after.is_none() {
            reasons.push(format!(
                "命令 {} 与同批命令改写同一目标 {} 且未声明顺序",
                c.id, c.target
            ));
        }
        if let Some(dep) = &c.ordered_after {
            if !ids.contains(dep) {
                reasons.push(format!("命令 {} 声明的顺序依赖 {} 不在本批", c.id, dep));
            }
        }
    }
    if reasons.is_empty() {
        BatchVerdict::Apply {
            new_version: plan.current_version + 1,
        }
    } else {
        BatchVerdict::Reject { reasons }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UndoPlan {
    pub current_version: u64,
    pub restore_from_version: u64,
    pub undone_batch_id: String,
    pub known_versions: Vec<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UndoVerdict {
    RestoreAsNewVersion {
        new_version: u64,
        source_version: u64,
        undone_batch_id: String,
    },
    Reject {
        reasons: Vec<String>,
    },
}

pub fn validate_undo(plan: &UndoPlan) -> UndoVerdict {
    let mut reasons = Vec::new();
    if plan.undone_batch_id.is_empty() {
        reasons.push("undo 须记录被撤销批次 id".into());
    }
    if !plan.known_versions.contains(&plan.restore_from_version) {
        reasons.push(format!("undo 目标版本 {} 不存在", plan.restore_from_version));
    }
    if plan.restore_from_version == plan.current_version {
        reasons.push("undo 目标已是当前版本".into());
    }
    if reasons.is_empty() {
        UndoVerdict::RestoreAsNewVersion {
            new_version: plan.current_version + 1,
            source_version: plan.restore_from_version,
            undone_batch_id: plan.undone_batch_id.clone(),
        }
    } else {
        UndoVerdict::Reject { reasons }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cmd(id: &str, target: &str) -> BatchCommand {
        BatchCommand {
            id: id.into(),
            target: target.into(),
            valid: true,
            ordered_after: None,
        }
    }
    fn plan(commands: Vec<BatchCommand>) -> BatchPlan {
        BatchPlan {
            batch_id: "b1".into(),
            base_version: 3,
            current_version: 3,
            commands,
            skip_validation: false,
            partial_apply_on_failure: false,
        }
    }

    #[test]
    fn valid_batch_applies_as_new_version() {
        assert_eq!(
            validate_batch(&plan(vec![cmd("c1", "n1"), cmd("c2", "n2")])),
            BatchVerdict::Apply { new_version: 4 }
        );
    }
    #[test]
    fn one_failure_rejects_whole_batch() {
        let mut bad = cmd("c2", "n2");
        bad.valid = false;
        match validate_batch(&plan(vec![cmd("c1", "n1"), bad])) {
            BatchVerdict::Reject { reasons } => assert!(reasons.iter().any(|r| r.contains("c2"))),
            other => panic!("{other:?}"),
        }
    }
    #[test]
    fn empty_and_duplicate_rejected() {
        assert!(matches!(validate_batch(&plan(vec![])), BatchVerdict::Reject { .. }));
        assert!(matches!(
            validate_batch(&plan(vec![cmd("c1", "n1"), cmd("c1", "n2")])),
            BatchVerdict::Reject { .. }
        ));
    }
    #[test]
    fn stale_base_version_rejected() {
        let mut p = plan(vec![cmd("c1", "n1")]);
        p.current_version = 5;
        assert!(matches!(validate_batch(&p), BatchVerdict::Reject { .. }));
    }
    #[test]
    fn same_target_without_order_rejected() {
        assert!(matches!(
            validate_batch(&plan(vec![cmd("c1", "n1"), cmd("c2", "n1")])),
            BatchVerdict::Reject { .. }
        ));
    }
    #[test]
    fn same_target_with_order_ok() {
        let mut c2 = cmd("c2", "n1");
        c2.ordered_after = Some("c1".into());
        let mut c1 = cmd("c1", "n1");
        c1.ordered_after = Some("c2".into());
        // 双向声明仅验顺序字段存在；真实拓扑由执行层判环
        assert!(matches!(
            validate_batch(&plan(vec![c1, c2])),
            BatchVerdict::Apply { .. }
        ));
    }
    #[test]
    fn bypass_claims_rejected() {
        let mut p = plan(vec![cmd("c1", "n1")]);
        p.skip_validation = true;
        assert!(matches!(validate_batch(&p), BatchVerdict::Reject { .. }));
        let mut p = plan(vec![cmd("c1", "n1")]);
        p.partial_apply_on_failure = true;
        assert!(matches!(validate_batch(&p), BatchVerdict::Reject { .. }));
    }
    #[test]
    fn undo_restores_as_new_version_with_trace() {
        let u = UndoPlan {
            current_version: 5,
            restore_from_version: 3,
            undone_batch_id: "b1".into(),
            known_versions: vec![3, 4, 5],
        };
        assert_eq!(
            validate_undo(&u),
            UndoVerdict::RestoreAsNewVersion {
                new_version: 6,
                source_version: 3,
                undone_batch_id: "b1".into()
            }
        );
    }
    #[test]
    fn undo_unknown_or_current_rejected() {
        let base = UndoPlan {
            current_version: 5,
            restore_from_version: 9,
            undone_batch_id: "b1".into(),
            known_versions: vec![3, 4, 5],
        };
        assert!(matches!(validate_undo(&base), UndoVerdict::Reject { .. }));
        let cur = UndoPlan {
            restore_from_version: 5,
            ..base
        };
        assert!(matches!(validate_undo(&cur), UndoVerdict::Reject { .. }));
    }
}
