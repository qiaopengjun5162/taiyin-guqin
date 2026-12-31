//! 分层形式化闸门声明校验
//! （见 docs/sdd/layered-formal-gate/spec.md）。
//!
//! 形状借自 blueshift-gg/quasar：分层形式化——
//! 可选层、CI 钉版本、按 crate 分套件，落太音
//! Lean 闸门。不引依赖、不复制上游代码，上游未
//! 逐行核验。与 `kani_harness` 分工：那边管单个
//! proof harness 声明，这边管验证的组织方式。
//! 本模块只校验声明与结果，不运行 Lean；真 Lean
//! 工程与 CI 接线是规格明示的缺口。

/// 验证层类别（REQ-1）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LayerKind {
    /// 核心层：必跑，是合并闸门。
    Core,
    /// 可选形式化层：可跳过但须留痕，启用即闸门。
    OptionalFormal,
    /// 实验层：不作合并闸门，失败只警告。
    Experimental,
}

/// 一层的运行结果。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LayerOutcome {
    Passed,
    Failed,
    Skipped,
}

/// 套件中的一层。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FormalLayer {
    pub name: String,
    pub kind: LayerKind,
    /// 是否声明为合并闸门（实验层必须为 false，REQ-1.2）。
    pub merge_gate: bool,
    pub outcome: LayerOutcome,
    /// 跳过理由，可选层跳过时必填（REQ-4.2）。
    pub skip_reason: Option<String>,
    /// 依赖的同套件前置层名（REQ-2.3）。
    pub depends_on: Option<String>,
}

/// 一个 crate 的验证套件（REQ-2.1）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CrateSuite {
    pub crate_name: String,
    /// 钉死的 Lean 版本（REQ-3.1）。
    pub lean_version: String,
    /// 钉死的 Rust 工具链版本（REQ-3.1）。
    pub toolchain_version: String,
    pub layers: Vec<FormalLayer>,
}

/// 一次闸门计划：声明计数 + 全部套件。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FormalGatePlan {
    pub declared_suite_count: usize,
    pub suites: Vec<CrateSuite>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FormalGateVerdict {
    Accept {
        suite_count: usize,
        warnings: Vec<String>,
    },
    Reject {
        reasons: Vec<String>,
    },
}

/// 版本是否钉死：含数字的具体版本，非浮动别名（REQ-3.1）。
fn pinned(version: &str) -> bool {
    let v = version.trim();
    !v.is_empty()
        && !matches!(
            v,
            "latest" | "stable" | "main" | "master" | "nightly" | "*"
        )
        && !v.contains('*')
        && v.chars().any(|c| c.is_ascii_digit())
}

pub fn validate_formal_gate(
    plan: &FormalGatePlan,
) -> FormalGateVerdict {
    let mut reasons = Vec::new();
    let mut warnings = Vec::new();
    if plan.suites.is_empty() {
        reasons.push("空闸门计划拒绝，不许空集真空通过".into());
    }
    if plan.declared_suite_count != plan.suites.len() {
        reasons.push(format!(
            "套件计数不自洽：声明 {} 套，实际 {} 套",
            plan.declared_suite_count,
            plan.suites.len()
        ));
    }
    // REQ-3.2 全仓版本一致：以第一套为基准逐套比对。
    let baseline = plan.suites.first();
    let mut crate_names: Vec<&str> = Vec::new();
    for suite in &plan.suites {
        if suite.crate_name.trim().is_empty() {
            reasons.push("套件 crate 名为空".into());
        } else if crate_names.contains(&suite.crate_name.as_str()) {
            reasons.push(format!(
                "crate {} 有两套套件，失败归属含糊，拒绝",
                suite.crate_name
            ));
        }
        crate_names.push(suite.crate_name.as_str());
        if !pinned(&suite.lean_version) {
            reasons.push(format!(
                "crate {} Lean 版本未钉死: {}",
                suite.crate_name, suite.lean_version
            ));
        }
        if !pinned(&suite.toolchain_version) {
            reasons.push(format!(
                "crate {} 工具链版本未钉死: {}",
                suite.crate_name, suite.toolchain_version
            ));
        }
        if let Some(base) = baseline {
            if suite.lean_version != base.lean_version {
                reasons.push(format!(
                    "crate {} Lean 版本 {} 与全仓基准 {} 不一致",
                    suite.crate_name,
                    suite.lean_version,
                    base.lean_version
                ));
            }
            if suite.toolchain_version != base.toolchain_version {
                reasons.push(format!(
                    "crate {} 工具链版本 {} 与全仓基准 {} 不一致",
                    suite.crate_name,
                    suite.toolchain_version,
                    base.toolchain_version
                ));
            }
        }
        if suite.layers.is_empty() {
            reasons.push(format!(
                "crate {} 套件为空，无层可跑",
                suite.crate_name
            ));
        }
        let has_core = suite
            .layers
            .iter()
            .any(|l| l.kind == LayerKind::Core);
        if !suite.layers.is_empty() && !has_core {
            reasons.push(format!(
                "crate {} 套件无核心层，形式化不能替代基本校验",
                suite.crate_name
            ));
        }
        let mut layer_names: Vec<&str> = Vec::new();
        for layer in &suite.layers {
            if layer.name.trim().is_empty() {
                reasons.push(format!(
                    "crate {} 有层名为空的层",
                    suite.crate_name
                ));
            } else if layer_names.contains(&layer.name.as_str()) {
                reasons.push(format!(
                    "crate {} 层名重复: {}",
                    suite.crate_name, layer.name
                ));
            }
            layer_names.push(layer.name.as_str());
            if let Some(dep) = &layer.depends_on {
                if dep == &layer.name {
                    reasons.push(format!(
                        "crate {} 层 {} 自依赖，拒绝",
                        suite.crate_name, layer.name
                    ));
                } else if !suite.layers.iter().any(|l| &l.name == dep) {
                    reasons.push(format!(
                        "crate {} 层 {} 依赖不存在的层 {}",
                        suite.crate_name, layer.name, dep
                    ));
                }
            }
            match layer.kind {
                LayerKind::Core => {
                    if layer.outcome == LayerOutcome::Skipped {
                        reasons.push(format!(
                            "crate {} 核心层 {} 被跳过，必跑层不许跳",
                            suite.crate_name, layer.name
                        ));
                    }
                    if layer.outcome == LayerOutcome::Failed {
                        reasons.push(format!(
                            "crate {} 核心层 {} 失败，闸门拒绝",
                            suite.crate_name, layer.name
                        ));
                    }
                }
                LayerKind::OptionalFormal => {
                    if layer.outcome == LayerOutcome::Failed {
                        reasons.push(format!(
                            "crate {} 可选形式化层 {} 已启用且失败，闸门拒绝",
                            suite.crate_name, layer.name
                        ));
                    }
                    if layer.outcome == LayerOutcome::Skipped {
                        let has_reason = layer
                            .skip_reason
                            .as_deref()
                            .map_or(false, |r| !r.trim().is_empty());
                        if !has_reason {
                            reasons.push(format!(
                                "crate {} 可选层 {} 静默跳过，无理由留痕，拒绝",
                                suite.crate_name, layer.name
                            ));
                        }
                    }
                }
                LayerKind::Experimental => {
                    if layer.merge_gate {
                        reasons.push(format!(
                            "crate {} 实验层 {} 声明为合并闸门，拒绝",
                            suite.crate_name, layer.name
                        ));
                    }
                    if layer.outcome == LayerOutcome::Failed {
                        warnings.push(format!(
                            "crate {} 实验层 {} 失败，仅警告不阻塞合并",
                            suite.crate_name, layer.name
                        ));
                    }
                }
            }
        }
    }
    if reasons.is_empty() {
        FormalGateVerdict::Accept {
            suite_count: plan.suites.len(),
            warnings,
        }
    } else {
        FormalGateVerdict::Reject { reasons }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn layer(name: &str, kind: LayerKind) -> FormalLayer {
        FormalLayer {
            name: name.into(),
            kind,
            merge_gate: kind != LayerKind::Experimental,
            outcome: LayerOutcome::Passed,
            skip_reason: None,
            depends_on: None,
        }
    }

    fn suite(crate_name: &str) -> CrateSuite {
        let mut formal = layer("lean", LayerKind::OptionalFormal);
        formal.depends_on = Some("core".into());
        CrateSuite {
            crate_name: crate_name.into(),
            lean_version: "4.14.0".into(),
            toolchain_version: "1.88.0".into(),
            layers: vec![layer("core", LayerKind::Core), formal],
        }
    }

    fn plan(suites: Vec<CrateSuite>) -> FormalGatePlan {
        FormalGatePlan {
            declared_suite_count: suites.len(),
            suites,
        }
    }

    #[test]
    fn valid_plan_accepts_with_suite_count() {
        let verdict = validate_formal_gate(&plan(vec![
            suite("taiyin-core"),
            suite("taiyin-wasm"),
        ]));
        assert_eq!(
            verdict,
            FormalGateVerdict::Accept {
                suite_count: 2,
                warnings: vec![]
            }
        );
    }

    #[test]
    fn empty_count_mismatch_and_duplicate_crate_rejected() {
        assert!(matches!(
            validate_formal_gate(&plan(vec![])),
            FormalGateVerdict::Reject { .. }
        ));
        let mut p = plan(vec![suite("taiyin-core")]);
        p.declared_suite_count = 2;
        assert!(matches!(
            validate_formal_gate(&p),
            FormalGateVerdict::Reject { .. }
        ));
        assert!(matches!(
            validate_formal_gate(&plan(vec![
                suite("taiyin-core"),
                suite("taiyin-core"),
            ])),
            FormalGateVerdict::Reject { .. }
        ));
    }

    #[test]
    fn suite_without_core_layer_rejected() {
        let mut s = suite("taiyin-core");
        s.layers = vec![layer("lean", LayerKind::OptionalFormal)];
        assert!(matches!(
            validate_formal_gate(&plan(vec![s])),
            FormalGateVerdict::Reject { .. }
        ));
    }

    #[test]
    fn experimental_gate_rejected_failure_only_warns() {
        let mut s = suite("taiyin-core");
        let mut exp = layer("exp", LayerKind::Experimental);
        exp.merge_gate = true;
        s.layers.push(exp);
        assert!(matches!(
            validate_formal_gate(&plan(vec![s.clone()])),
            FormalGateVerdict::Reject { .. }
        ));
        let mut exp = layer("exp", LayerKind::Experimental);
        exp.outcome = LayerOutcome::Failed;
        s.layers = vec![layer("core", LayerKind::Core), exp];
        match validate_formal_gate(&plan(vec![s])) {
            FormalGateVerdict::Accept { warnings, .. } => {
                assert_eq!(warnings.len(), 1);
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn optional_formal_failure_rejected() {
        let mut s = suite("taiyin-core");
        s.layers[1].outcome = LayerOutcome::Failed;
        assert!(matches!(
            validate_formal_gate(&plan(vec![s])),
            FormalGateVerdict::Reject { .. }
        ));
    }

    #[test]
    fn optional_skip_needs_reason() {
        let mut s = suite("taiyin-core");
        s.layers[1].outcome = LayerOutcome::Skipped;
        assert!(matches!(
            validate_formal_gate(&plan(vec![s.clone()])),
            FormalGateVerdict::Reject { .. }
        ));
        s.layers[1].skip_reason = Some("Lean 工程未接线，跟踪中".into());
        assert!(matches!(
            validate_formal_gate(&plan(vec![s])),
            FormalGateVerdict::Accept { .. }
        ));
    }

    #[test]
    fn core_skip_or_failure_rejected() {
        let mut s = suite("taiyin-core");
        s.layers[0].outcome = LayerOutcome::Skipped;
        assert!(matches!(
            validate_formal_gate(&plan(vec![s.clone()])),
            FormalGateVerdict::Reject { .. }
        ));
        s.layers[0].outcome = LayerOutcome::Failed;
        assert!(matches!(
            validate_formal_gate(&plan(vec![s])),
            FormalGateVerdict::Reject { .. }
        ));
    }

    #[test]
    fn floating_versions_rejected() {
        for version in ["latest", "stable", "nightly", "*", ""] {
            let mut s = suite("taiyin-core");
            s.lean_version = version.into();
            assert!(
                matches!(
                    validate_formal_gate(&plan(vec![s])),
                    FormalGateVerdict::Reject { .. }
                ),
                "version {version:?} 应被拒绝"
            );
        }
    }

    #[test]
    fn version_mismatch_across_suites_rejected() {
        let mut other = suite("taiyin-wasm");
        other.lean_version = "4.15.0".into();
        match validate_formal_gate(&plan(vec![
            suite("taiyin-core"),
            other,
        ])) {
            FormalGateVerdict::Reject { reasons } => {
                assert!(
                    reasons.iter().any(|r| r.contains("taiyin-wasm"))
                );
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn unknown_or_self_dependency_rejected() {
        let mut s = suite("taiyin-core");
        s.layers[1].depends_on = Some("不存在".into());
        assert!(matches!(
            validate_formal_gate(&plan(vec![s.clone()])),
            FormalGateVerdict::Reject { .. }
        ));
        s.layers[1].depends_on = Some("lean".into());
        assert!(matches!(
            validate_formal_gate(&plan(vec![s])),
            FormalGateVerdict::Reject { .. }
        ));
    }
}
