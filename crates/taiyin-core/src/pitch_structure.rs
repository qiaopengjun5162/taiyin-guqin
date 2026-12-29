//! PitchRoPE 方法吸收：对称性入结构、绝对/关系双通道、封捷径、
//! 受限残差、同数据同算力消融。纯校验契约，不训练模型。
//! 规格见 docs/sdd/pitch-structure-ablation/spec.md。
//! 边界：来源为未录用预印本的公众号转述，数字为作者报告，
//! 本模块只落方法与证据口径，不引用其效果。

/// 双通道音符：绝对量（多高）与关系量（与前音差多少）独立对账。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DualChannelNote {
    pub absolute_midi: i32,
    /// 首音必须为 None，其余必须等于与前音绝对量之差。
    pub interval_from_prev: Option<i32>,
}

pub fn validate_dual_channel(notes: &[DualChannelNote]) -> Result<(), String> {
    for (i, n) in notes.iter().enumerate() {
        if !(0..=127).contains(&n.absolute_midi) {
            return Err(format!(
                "note {i}: absolute_midi {} out of 0..=127",
                n.absolute_midi
            ));
        }
        match (i, n.interval_from_prev) {
            (0, Some(_)) => return Err("first note interval_from_prev must be None".into()),
            (0, None) => {}
            (_, None) => return Err(format!("note {i}: missing relational channel")),
            (_, Some(iv)) => {
                let expect = n.absolute_midi - notes[i - 1].absolute_midi;
                if iv != expect {
                    return Err(format!(
                        "note {i}: relational channel {iv} != absolute diff {expect}"
                    ));
                }
            }
        }
    }
    Ok(())
}

/// 移调对称性：整段同移后关系量逐项不变、绝对量逐项同移。
/// 越界拒绝而非钳制——钳制会悄悄破坏对称性。
pub fn check_transposition_symmetry(
    notes: &[DualChannelNote],
    shift: i32,
) -> Result<Vec<DualChannelNote>, String> {
    validate_dual_channel(notes)?;
    let mut out = Vec::with_capacity(notes.len());
    for (i, n) in notes.iter().enumerate() {
        let moved = n.absolute_midi + shift;
        if !(0..=127).contains(&moved) {
            return Err(format!(
                "note {i}: transposed {moved} out of 0..=127, refuse to clamp"
            ));
        }
        out.push(DualChannelNote {
            absolute_midi: moved,
            interval_from_prev: n.interval_from_prev,
        });
    }
    validate_dual_channel(&out)?;
    Ok(out)
}

/// 捷径审计：清单为空拒绝；每条须写封堵方式。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShortcutAudit {
    /// (捷径名, 封堵方式)
    pub blocked: Vec<(String, String)>,
}

pub fn validate_shortcut_audit(a: &ShortcutAudit) -> Result<(), String> {
    if a.blocked.is_empty() {
        return Err("shortcut list empty: unconsidered != absent".into());
    }
    for (name, how) in &a.blocked {
        if name.trim().is_empty() || how.trim().is_empty() {
            return Err("each shortcut needs a name and a blocking method".into());
        }
    }
    Ok(())
}

/// 受限残差注入：gate ∈ [0,1]，|residual| ≤ 上限，上限正且有限。
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ResidualInjection {
    pub gate: f64,
    pub residual: f64,
    pub bound: f64,
}

pub fn validate_residual(r: &ResidualInjection) -> Result<f64, String> {
    if !r.gate.is_finite() || !(0.0..=1.0).contains(&r.gate) {
        return Err(format!("gate {} out of [0,1]", r.gate));
    }
    if !r.bound.is_finite() || r.bound <= 0.0 {
        return Err(
            "residual bound must be positive and finite (unbounded = uncontrolled channel)".into(),
        );
    }
    if !r.residual.is_finite() || r.residual.abs() > r.bound {
        return Err(format!(
            "|residual| {} exceeds bound {}",
            r.residual.abs(),
            r.bound
        ));
    }
    Ok(r.gate * r.residual)
}

/// 同数据同算力消融对：只差一个声明变量，种子 ≥3，
/// 报告须含效应量与不确定性。
#[derive(Debug, Clone, PartialEq)]
pub struct AblationPair {
    pub data_fingerprint_a: String,
    pub data_fingerprint_b: String,
    pub compute_budget_a: f64,
    pub compute_budget_b: f64,
    /// 两组之间变化的变量名；必须恰好一个。
    pub changed_variables: Vec<String>,
    pub seeds: usize,
    pub effect_size: Option<f64>,
    pub uncertainty: Option<f64>,
}

pub fn validate_ablation(p: &AblationPair) -> Result<(), String> {
    if p.data_fingerprint_a.is_empty() || p.data_fingerprint_a != p.data_fingerprint_b {
        return Err("ablation must use identical data fingerprint".into());
    }
    let (a, b) = (p.compute_budget_a, p.compute_budget_b);
    if !a.is_finite() || !b.is_finite() || a <= 0.0 || (a - b).abs() / a > 0.01 {
        return Err("ablation must use same compute budget (within 1%)".into());
    }
    if p.changed_variables.len() != 1 || p.changed_variables[0].trim().is_empty() {
        return Err("ablation must change exactly one declared variable".into());
    }
    if p.seeds < 3 {
        return Err("single/few-seed difference is not evidence; need >=3 seeds".into());
    }
    match (p.effect_size, p.uncertainty) {
        (Some(e), Some(u)) if e.is_finite() && u.is_finite() && u >= 0.0 => Ok(()),
        _ => Err("report must include effect size and uncertainty".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seq() -> Vec<DualChannelNote> {
        vec![
            DualChannelNote {
                absolute_midi: 60,
                interval_from_prev: None,
            },
            DualChannelNote {
                absolute_midi: 64,
                interval_from_prev: Some(4),
            },
            DualChannelNote {
                absolute_midi: 62,
                interval_from_prev: Some(-2),
            },
        ]
    }

    #[test]
    fn dual_channel_reconciles() {
        assert!(validate_dual_channel(&seq()).is_ok());
        let mut bad = seq();
        bad[1].interval_from_prev = Some(5);
        assert!(validate_dual_channel(&bad).is_err());
        let mut bad_first = seq();
        bad_first[0].interval_from_prev = Some(0);
        assert!(validate_dual_channel(&bad_first).is_err());
        let mut missing = seq();
        missing[2].interval_from_prev = None;
        assert!(validate_dual_channel(&missing).is_err());
    }

    #[test]
    fn transposition_symmetry_holds_and_refuses_clamp() {
        let moved = check_transposition_symmetry(&seq(), 7).unwrap();
        assert_eq!(moved[0].absolute_midi, 67);
        assert_eq!(moved[1].interval_from_prev, Some(4));
        assert_eq!(moved[2].interval_from_prev, Some(-2));
        assert!(check_transposition_symmetry(&seq(), 100).is_err());
    }

    #[test]
    fn shortcut_audit_requires_blocking_method() {
        assert!(validate_shortcut_audit(&ShortcutAudit { blocked: vec![] }).is_err());
        assert!(
            validate_shortcut_audit(&ShortcutAudit {
                blocked: vec![("absolute pitch leak".into(), "".into())]
            })
            .is_err()
        );
        assert!(
            validate_shortcut_audit(&ShortcutAudit {
                blocked: vec![(
                    "absolute pitch leak".into(),
                    "relational task drops absolute channel".into()
                )]
            })
            .is_ok()
        );
    }

    #[test]
    fn residual_must_be_bounded_and_gated() {
        let ok = ResidualInjection {
            gate: 0.5,
            residual: 0.4,
            bound: 1.0,
        };
        assert_eq!(validate_residual(&ok).unwrap(), 0.2);
        assert!(validate_residual(&ResidualInjection { gate: 1.5, ..ok }).is_err());
        assert!(
            validate_residual(&ResidualInjection {
                residual: 2.0,
                ..ok
            })
            .is_err()
        );
        assert!(
            validate_residual(&ResidualInjection {
                bound: f64::INFINITY,
                ..ok
            })
            .is_err()
        );
    }

    fn ablation() -> AblationPair {
        AblationPair {
            data_fingerprint_a: "sha256:abc".into(),
            data_fingerprint_b: "sha256:abc".into(),
            compute_budget_a: 100.0,
            compute_budget_b: 100.5,
            changed_variables: vec!["pitch_encoding".into()],
            seeds: 5,
            effect_size: Some(0.03),
            uncertainty: Some(0.01),
        }
    }

    #[test]
    fn ablation_same_data_same_compute_single_variable() {
        assert!(validate_ablation(&ablation()).is_ok());
        let mut p = ablation();
        p.data_fingerprint_b = "sha256:xyz".into();
        assert!(validate_ablation(&p).is_err());
        let mut p = ablation();
        p.compute_budget_b = 200.0;
        assert!(validate_ablation(&p).is_err());
        let mut p = ablation();
        p.changed_variables.push("data_aug".into());
        assert!(validate_ablation(&p).is_err());
        let mut p = ablation();
        p.seeds = 1;
        assert!(validate_ablation(&p).is_err());
        let mut p = ablation();
        p.uncertainty = None;
        assert!(validate_ablation(&p).is_err());
    }
}
