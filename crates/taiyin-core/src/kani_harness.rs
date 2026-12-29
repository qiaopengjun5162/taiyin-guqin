//! Kani proof harness 声明校验
//! （见 docs/sdd/kani-harness/spec.md）。
//!
//! 形状借自 model-checking/kani：`#[kani::proof]` +
//! 非确定输入查 panic / 溢出 / UB，CI 运行；与 Lean
//! 分工——Kani 找反例、Lean 证定理。不引依赖、不复制
//! 上游代码，上游未逐行核验。本模块只校验 harness
//! 声明是否合格，不运行求解器；真 harness 与 CI
//! action 接线是规格明示的缺口。

/// harness 要查的失败类别（REQ-3）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CheckKind {
    Panic,
    Overflow,
    UndefinedBehavior,
    Assertion,
}

/// harness 的宣称范围（REQ-4.1）：Kani 只能找反例，
/// 证明定理是 Lean 的职责。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProofClaim {
    CounterexampleSearch,
    TheoremProof,
}

/// 发现反例后的处置（REQ-6）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CounterexampleAction {
    AddRegressionTest,
    Ignore,
    Waive,
}

/// 一条 proof harness 声明。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProofHarness {
    pub id: String,
    /// 可定位目标：代码路径（含 `/`）或函数名（含 `::`）。
    pub target: String,
    /// 非确定输入名，至少一个（REQ-2.1）。
    pub nondet_inputs: Vec<String>,
    /// 输入长度上界，须声明且大于零（REQ-2.2）。
    pub max_input_len: Option<usize>,
    /// 循环展开上界，须声明且大于零（REQ-2.2）。
    pub unwind_bound: Option<usize>,
    pub checks: Vec<CheckKind>,
    pub target_uses_unsafe: bool,
    pub claim: ProofClaim,
    /// 对应的 Lean 定理引用，声明则须可定位（REQ-4.2）。
    pub lean_theorem: Option<String>,
    pub ci_job: String,
    /// CI 工具版本，须钉死（REQ-5.1）。
    pub ci_tool_version: String,
    pub on_counterexample: CounterexampleAction,
    /// 豁免理由，`Waive` 时必填（REQ-6.2）。
    pub waiver_reason: Option<String>,
}

/// 一次 harness 计划：声明计数 + 全部 harness。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HarnessPlan {
    pub declared_count: usize,
    pub harnesses: Vec<ProofHarness>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HarnessVerdict {
    Accept { harness_count: usize },
    Reject { reasons: Vec<String> },
}

/// 引用是否可定位：代码路径或带命名空间的名字。
fn locatable(reference: &str) -> bool {
    let r = reference.trim();
    !r.is_empty() && (r.contains('/') || r.contains("::"))
}

/// 版本是否钉死：含数字的具体版本，非浮动别名（REQ-5.1）。
fn pinned(version: &str) -> bool {
    let v = version.trim();
    !v.is_empty()
        && !matches!(v, "latest" | "main" | "master" | "nightly" | "*")
        && !v.contains('*')
        && v.chars().any(|c| c.is_ascii_digit())
}

pub fn validate_harness_plan(plan: &HarnessPlan) -> HarnessVerdict {
    let mut reasons = Vec::new();
    if plan.harnesses.is_empty() {
        reasons.push("空 harness 计划拒绝，不许空集真空通过".into());
    }
    if plan.declared_count != plan.harnesses.len() {
        reasons.push(format!(
            "harness 计数不自洽：声明 {} 条，实际 {} 条",
            plan.declared_count,
            plan.harnesses.len()
        ));
    }
    let mut ids: Vec<&str> = Vec::new();
    for h in &plan.harnesses {
        if h.id.trim().is_empty() {
            reasons.push("harness id 为空".into());
        } else if ids.contains(&h.id.as_str()) {
            reasons.push(format!("harness id 重复: {}", h.id));
        }
        ids.push(h.id.as_str());
        if !locatable(&h.target) {
            reasons.push(format!(
                "harness {} 目标不可定位（须为代码路径或函数名）: {}",
                h.id, h.target
            ));
        }
        if h.nondet_inputs.is_empty() {
            reasons.push(format!(
                "harness {} 无非确定输入，只是普通单测，不算 proof harness",
                h.id
            ));
        }
        let mut inputs: Vec<&str> = Vec::new();
        for input in &h.nondet_inputs {
            if input.trim().is_empty() {
                reasons.push(format!("harness {} 非确定输入名为空", h.id));
            } else if inputs.contains(&input.as_str()) {
                reasons.push(format!(
                    "harness {} 非确定输入重复: {}",
                    h.id, input
                ));
            }
            inputs.push(input.as_str());
        }
        match h.max_input_len {
            Some(n) if n > 0 => {}
            _ => reasons.push(format!(
                "harness {} 输入无界：max_input_len 须声明且大于零",
                h.id
            )),
        }
        match h.unwind_bound {
            Some(n) if n > 0 => {}
            _ => reasons.push(format!(
                "harness {} 展开无界：unwind_bound 须声明且大于零",
                h.id
            )),
        }
        for required in [CheckKind::Panic, CheckKind::Overflow] {
            if !h.checks.contains(&required) {
                reasons.push(format!(
                    "harness {} 缺必查项 {:?}（解析核心须查 panic 与溢出）",
                    h.id, required
                ));
            }
        }
        if h.target_uses_unsafe
            && !h.checks.contains(&CheckKind::UndefinedBehavior)
        {
            reasons.push(format!(
                "harness {} 目标含 unsafe 但未查未定义行为（UB）",
                h.id
            ));
        }
        let mut seen_checks: Vec<CheckKind> = Vec::new();
        for check in &h.checks {
            if seen_checks.contains(check) {
                reasons.push(format!(
                    "harness {} 检查项重复声明: {:?}",
                    h.id, check
                ));
            }
            seen_checks.push(*check);
        }
        if h.claim == ProofClaim::TheoremProof {
            reasons.push(format!(
                "harness {} 宣称证明定理越界：Kani 只找反例，定理归 Lean",
                h.id
            ));
        }
        if let Some(theorem) = &h.lean_theorem {
            if !locatable(theorem) {
                reasons.push(format!(
                    "harness {} 的 Lean 定理引用不可定位: {}",
                    h.id, theorem
                ));
            }
        }
        if h.ci_job.trim().is_empty() {
            reasons.push(format!("harness {} 未声明 CI job", h.id));
        }
        if !pinned(&h.ci_tool_version) {
            reasons.push(format!(
                "harness {} CI 工具版本未钉死: {}",
                h.id, h.ci_tool_version
            ));
        }
        match h.on_counterexample {
            CounterexampleAction::AddRegressionTest => {}
            CounterexampleAction::Ignore => {
                reasons.push(format!(
                    "harness {} 反例处置为忽略，拒绝",
                    h.id
                ));
            }
            CounterexampleAction::Waive => {
                let has_reason = h
                    .waiver_reason
                    .as_deref()
                    .map_or(false, |r| !r.trim().is_empty());
                if !has_reason {
                    reasons.push(format!(
                        "harness {} 豁免反例但无理由留痕，拒绝",
                        h.id
                    ));
                }
            }
        }
    }
    if reasons.is_empty() {
        HarnessVerdict::Accept {
            harness_count: plan.harnesses.len(),
        }
    } else {
        HarnessVerdict::Reject { reasons }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn harness(id: &str) -> ProofHarness {
        ProofHarness {
            id: id.into(),
            target: "taiyin_core::jianzi_text::parse".into(),
            nondet_inputs: vec!["input_bytes".into()],
            max_input_len: Some(64),
            unwind_bound: Some(32),
            checks: vec![CheckKind::Panic, CheckKind::Overflow],
            target_uses_unsafe: false,
            claim: ProofClaim::CounterexampleSearch,
            lean_theorem: None,
            ci_job: "kani".into(),
            ci_tool_version: "0.56.0".into(),
            on_counterexample: CounterexampleAction::AddRegressionTest,
            waiver_reason: None,
        }
    }

    fn plan(harnesses: Vec<ProofHarness>) -> HarnessPlan {
        HarnessPlan {
            declared_count: harnesses.len(),
            harnesses,
        }
    }

    #[test]
    fn valid_plan_accepts_with_count() {
        let verdict = validate_harness_plan(&plan(vec![
            harness("parse-jianzi"),
            harness("parse-jianpu"),
        ]));
        assert_eq!(
            verdict,
            HarnessVerdict::Accept { harness_count: 2 }
        );
    }

    #[test]
    fn empty_and_count_mismatch_rejected() {
        assert!(matches!(
            validate_harness_plan(&plan(vec![])),
            HarnessVerdict::Reject { .. }
        ));
        let mut p = plan(vec![harness("a")]);
        p.declared_count = 3;
        assert!(matches!(
            validate_harness_plan(&p),
            HarnessVerdict::Reject { .. }
        ));
    }

    #[test]
    fn duplicate_id_and_unlocatable_target_rejected() {
        let verdict = validate_harness_plan(&plan(vec![
            harness("a"),
            harness("a"),
        ]));
        assert!(matches!(verdict, HarnessVerdict::Reject { .. }));
        let mut h = harness("b");
        h.target = "解析入口".into();
        assert!(matches!(
            validate_harness_plan(&plan(vec![h])),
            HarnessVerdict::Reject { .. }
        ));
    }

    #[test]
    fn missing_or_duplicate_nondet_input_rejected() {
        let mut h = harness("a");
        h.nondet_inputs = vec![];
        assert!(matches!(
            validate_harness_plan(&plan(vec![h])),
            HarnessVerdict::Reject { .. }
        ));
        let mut h = harness("a");
        h.nondet_inputs = vec!["x".into(), "x".into()];
        assert!(matches!(
            validate_harness_plan(&plan(vec![h])),
            HarnessVerdict::Reject { .. }
        ));
    }

    #[test]
    fn unbounded_input_rejected() {
        let mut h = harness("a");
        h.max_input_len = None;
        assert!(matches!(
            validate_harness_plan(&plan(vec![h])),
            HarnessVerdict::Reject { .. }
        ));
        let mut h = harness("a");
        h.unwind_bound = Some(0);
        assert!(matches!(
            validate_harness_plan(&plan(vec![h])),
            HarnessVerdict::Reject { .. }
        ));
    }

    #[test]
    fn missing_required_checks_rejected() {
        let mut h = harness("a");
        h.checks = vec![CheckKind::Panic];
        assert!(matches!(
            validate_harness_plan(&plan(vec![h])),
            HarnessVerdict::Reject { .. }
        ));
        let mut h = harness("a");
        h.checks = vec![
            CheckKind::Panic,
            CheckKind::Overflow,
            CheckKind::Overflow,
        ];
        assert!(matches!(
            validate_harness_plan(&plan(vec![h])),
            HarnessVerdict::Reject { .. }
        ));
    }

    #[test]
    fn unsafe_target_must_check_ub() {
        let mut h = harness("a");
        h.target_uses_unsafe = true;
        assert!(matches!(
            validate_harness_plan(&plan(vec![h.clone()])),
            HarnessVerdict::Reject { .. }
        ));
        h.checks.push(CheckKind::UndefinedBehavior);
        assert!(matches!(
            validate_harness_plan(&plan(vec![h])),
            HarnessVerdict::Accept { .. }
        ));
    }

    #[test]
    fn theorem_proof_claim_rejected_lean_ref_checked() {
        let mut h = harness("a");
        h.claim = ProofClaim::TheoremProof;
        assert!(matches!(
            validate_harness_plan(&plan(vec![h])),
            HarnessVerdict::Reject { .. }
        ));
        let mut h = harness("a");
        h.lean_theorem = Some("Lean 已证".into());
        assert!(matches!(
            validate_harness_plan(&plan(vec![h.clone()])),
            HarnessVerdict::Reject { .. }
        ));
        h.lean_theorem = Some("formal/Taiyin/Parse.lean::roundtrip".into());
        assert!(matches!(
            validate_harness_plan(&plan(vec![h])),
            HarnessVerdict::Accept { .. }
        ));
    }

    #[test]
    fn floating_ci_version_rejected() {
        for version in ["latest", "main", "nightly", "*", ""] {
            let mut h = harness("a");
            h.ci_tool_version = version.into();
            assert!(
                matches!(
                    validate_harness_plan(&plan(vec![h])),
                    HarnessVerdict::Reject { .. }
                ),
                "version {version:?} 应被拒绝"
            );
        }
    }

    #[test]
    fn counterexample_ignore_or_unreasoned_waive_rejected() {
        let mut h = harness("a");
        h.on_counterexample = CounterexampleAction::Ignore;
        assert!(matches!(
            validate_harness_plan(&plan(vec![h])),
            HarnessVerdict::Reject { .. }
        ));
        let mut h = harness("a");
        h.on_counterexample = CounterexampleAction::Waive;
        assert!(matches!(
            validate_harness_plan(&plan(vec![h.clone()])),
            HarnessVerdict::Reject { .. }
        ));
        h.waiver_reason = Some("已知误报，跟踪 issue 已开".into());
        assert!(matches!(
            validate_harness_plan(&plan(vec![h])),
            HarnessVerdict::Accept { .. }
        ));
    }
}
