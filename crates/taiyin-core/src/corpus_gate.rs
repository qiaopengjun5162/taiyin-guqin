//! 语料往返门禁校验：真实谱解析→格式化→再解析的幂等无损
//! 往返，残差逐条裁定，不留无解释的失败。
//!
//! 规格：`docs/sdd/corpus-roundtrip-gate/spec.md`。
//! 核心纪律：纯合成语料不能冒充真实谱结论；格式化不幂等
//! 不得豁免；有残差不许宣称无损；缺陷残差写理由也不放行。

use std::collections::HashSet;

#[derive(Debug, Clone, PartialEq)]
pub enum CorpusGateError {
    /// 语料登记不合法。
    InvalidCorpus(String),
    /// 往返记录或残差裁定不合法。
    InvalidRoundtrip(String),
    /// 门禁报告口径不合法。
    InvalidReport(String),
}

impl std::fmt::Display for CorpusGateError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidCorpus(msg) => write!(f, "语料非法: {msg}"),
            Self::InvalidRoundtrip(msg) => write!(f, "往返记录非法: {msg}"),
            Self::InvalidReport(msg) => write!(f, "门禁报告非法: {msg}"),
        }
    }
}

impl std::error::Error for CorpusGateError {}

/// 语料条目类别（REQ-1.2）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EntryKind {
    /// 真实减字谱。
    RealScore,
    /// 合成样本，只补充覆盖。
    Synthetic,
}

/// 一条语料登记（只登记引用与指纹，不复制谱本，REQ-1.3）。
#[derive(Debug, Clone, PartialEq)]
pub struct CorpusEntry {
    pub id: String,
    pub title: String,
    /// 出处（谱本/来源说明），必填（REQ-1.1）。
    pub provenance: String,
    pub kind: EntryKind,
}

/// 校验语料可否支撑门禁结论（REQ-1）。
pub fn validate_corpus(entries: &[CorpusEntry]) -> Result<(), CorpusGateError> {
    if entries.is_empty() {
        return Err(CorpusGateError::InvalidCorpus("语料为空".into()));
    }
    let mut ids = HashSet::new();
    let mut has_real = false;
    for entry in entries {
        if entry.title.trim().is_empty() {
            return Err(CorpusGateError::InvalidCorpus(format!(
                "条目 {} 标题为空",
                entry.id
            )));
        }
        if entry.provenance.trim().is_empty() {
            return Err(CorpusGateError::InvalidCorpus(format!(
                "条目 {} 缺出处",
                entry.id
            )));
        }
        if !ids.insert(entry.id.as_str()) {
            return Err(CorpusGateError::InvalidCorpus(format!(
                "条目 id 重复: {}",
                entry.id
            )));
        }
        if entry.kind == EntryKind::RealScore {
            has_real = true;
        }
    }
    if !has_real {
        return Err(CorpusGateError::InvalidCorpus(
            "纯合成语料不能冒充真实谱门禁结论".into(),
        ));
    }
    Ok(())
}

/// 残差裁定（REQ-3.2）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ResidualVerdict {
    /// 可接受损失，须写理由，结论降级为有损通过。
    AcceptedLoss,
    /// 缺陷，未修复前门禁不通过。
    Bug,
    /// 规格缺口，未补齐前门禁不通过。
    SpecGap,
}

/// 一条往返残差（REQ-3.1）。
#[derive(Debug, Clone, PartialEq)]
pub struct Residual {
    /// 谱内定位（小节/谱字序号等）。
    pub location: String,
    pub kind: String,
    pub verdict: ResidualVerdict,
    /// 裁定理由，必填；为空即无解释失败。
    pub reason: String,
}

/// 一条谱的往返记录（REQ-2.1），指纹由接线方计算。
#[derive(Debug, Clone, PartialEq)]
pub struct RoundtripCase {
    pub entry_id: String,
    pub original_fingerprint: String,
    pub formatted_first: String,
    pub formatted_second: String,
    pub semantic_first: String,
    pub semantic_second: String,
    pub residuals: Vec<Residual>,
    /// 是否宣称无损（REQ-2.3）。
    pub claims_lossless: bool,
}

/// 往返判定结果。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RoundtripOutcome {
    /// 幂等、语义一致、零残差。
    Lossless,
    /// 幂等且残差均为可接受损失，结论降级标注（REQ-3.3）。
    LossyAccepted,
}

/// 判定一条往返记录（REQ-2、REQ-3）。失败即 Err 并点名原因。
pub fn evaluate_roundtrip(case: &RoundtripCase) -> Result<RoundtripOutcome, CorpusGateError> {
    let fingerprints = [
        ("原文", &case.original_fingerprint),
        ("首次格式化", &case.formatted_first),
        ("二次格式化", &case.formatted_second),
        ("首次语义", &case.semantic_first),
        ("二次语义", &case.semantic_second),
    ];
    for (name, fp) in fingerprints {
        if fp.trim().is_empty() {
            return Err(CorpusGateError::InvalidRoundtrip(format!(
                "条目 {} {name}指纹为空，缺证据不通过",
                case.entry_id
            )));
        }
    }
    if case.formatted_first != case.formatted_second {
        return Err(CorpusGateError::InvalidRoundtrip(format!(
            "条目 {} 格式化不幂等，不得以残差裁定豁免",
            case.entry_id
        )));
    }
    for residual in &case.residuals {
        if residual.location.trim().is_empty() || residual.kind.trim().is_empty() {
            return Err(CorpusGateError::InvalidRoundtrip(format!(
                "条目 {} 残差缺定位或种类",
                case.entry_id
            )));
        }
        if residual.reason.trim().is_empty() {
            return Err(CorpusGateError::InvalidRoundtrip(format!(
                "条目 {} 残差 {} 无裁定理由，无解释失败",
                case.entry_id, residual.location
            )));
        }
        if residual.verdict != ResidualVerdict::AcceptedLoss {
            return Err(CorpusGateError::InvalidRoundtrip(format!(
                "条目 {} 残差 {} 为缺陷/规格缺口，未修复前不放行",
                case.entry_id, residual.location
            )));
        }
    }
    let semantic_equal = case.semantic_first == case.semantic_second;
    if case.claims_lossless && (!semantic_equal || !case.residuals.is_empty()) {
        return Err(CorpusGateError::InvalidRoundtrip(format!(
            "条目 {} 语义不等或有残差，不许宣称无损",
            case.entry_id
        )));
    }
    if semantic_equal && case.residuals.is_empty() {
        Ok(RoundtripOutcome::Lossless)
    } else {
        Ok(RoundtripOutcome::LossyAccepted)
    }
}

/// 门禁报告（REQ-4）。
#[derive(Debug, Clone, PartialEq)]
pub struct GateReport {
    pub total: usize,
    pub passed: usize,
    pub failed: usize,
    /// 失败条目 id 逐条清单（REQ-4.2）。
    pub failed_ids: Vec<String>,
    pub residual_total: usize,
    /// 逐条残差清单，长度须与 residual_total 一致（REQ-4.1）。
    pub residuals: Vec<Residual>,
    pub real_scores: usize,
    pub synthetic: usize,
    /// 是否宣称门禁通过。
    pub claims_pass: bool,
}

/// 校验报告口径（REQ-4）。
pub fn validate_gate_report(report: &GateReport) -> Result<(), CorpusGateError> {
    if report.total != report.passed + report.failed {
        return Err(CorpusGateError::InvalidReport(format!(
            "计数不自洽: 总数 {} != 通过 {} + 失败 {}",
            report.total, report.passed, report.failed
        )));
    }
    if report.total != report.real_scores + report.synthetic {
        return Err(CorpusGateError::InvalidReport(
            "语料构成与总数不一致".into(),
        ));
    }
    if report.residual_total != report.residuals.len() {
        return Err(CorpusGateError::InvalidReport(format!(
            "残差总数 {} 与清单 {} 条不一致",
            report.residual_total,
            report.residuals.len()
        )));
    }
    if report.failed_ids.len() != report.failed {
        return Err(CorpusGateError::InvalidReport(
            "失败条目未逐条列 id，不许藏失败".into(),
        ));
    }
    let mut seen = HashSet::new();
    for id in &report.failed_ids {
        if !seen.insert(id.as_str()) {
            return Err(CorpusGateError::InvalidReport(format!(
                "失败清单 id 重复: {id}"
            )));
        }
    }
    if report.claims_pass && report.real_scores == 0 {
        return Err(CorpusGateError::InvalidReport(
            "真实谱数为零，不许宣称门禁通过".into(),
        ));
    }
    if report.claims_pass && report.failed > 0 {
        return Err(CorpusGateError::InvalidReport(
            "有失败条目，不许宣称门禁通过".into(),
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(id: &str, kind: EntryKind) -> CorpusEntry {
        CorpusEntry {
            id: id.into(),
            title: "仙翁操".into(),
            provenance: "测试谱本".into(),
            kind,
        }
    }

    fn case() -> RoundtripCase {
        RoundtripCase {
            entry_id: "a".into(),
            original_fingerprint: "orig".into(),
            formatted_first: "fmt".into(),
            formatted_second: "fmt".into(),
            semantic_first: "sem".into(),
            semantic_second: "sem".into(),
            residuals: vec![],
            claims_lossless: true,
        }
    }

    fn residual(verdict: ResidualVerdict, reason: &str) -> Residual {
        Residual {
            location: "第3谱字".into(),
            kind: "装饰音丢失".into(),
            verdict,
            reason: reason.into(),
        }
    }

    #[test]
    fn corpus_needs_real_and_provenance() {
        let ok = vec![
            entry("a", EntryKind::RealScore),
            entry("b", EntryKind::Synthetic),
        ];
        assert!(validate_corpus(&ok).is_ok());
        let synthetic_only = vec![entry("a", EntryKind::Synthetic)];
        assert!(validate_corpus(&synthetic_only).is_err());
        let mut no_prov = entry("a", EntryKind::RealScore);
        no_prov.provenance.clear();
        assert!(validate_corpus(&[no_prov]).is_err());
        let dup = vec![
            entry("a", EntryKind::RealScore),
            entry("a", EntryKind::RealScore),
        ];
        assert!(validate_corpus(&dup).is_err());
        assert!(validate_corpus(&[]).is_err());
    }

    #[test]
    fn roundtrip_lossless_ok() {
        assert_eq!(evaluate_roundtrip(&case()), Ok(RoundtripOutcome::Lossless));
    }

    #[test]
    fn roundtrip_non_idempotent_fails() {
        let mut bad = case();
        bad.formatted_second = "fmt2".into();
        bad.claims_lossless = false;
        bad.residuals = vec![residual(ResidualVerdict::AcceptedLoss, "已裁定")];
        assert!(evaluate_roundtrip(&bad).is_err());
    }

    #[test]
    fn roundtrip_lossless_claim_gate() {
        let mut bad = case();
        bad.semantic_second = "sem2".into();
        assert!(evaluate_roundtrip(&bad).is_err());
        let mut bad = case();
        bad.residuals = vec![residual(ResidualVerdict::AcceptedLoss, "旧谱异体字")];
        assert!(evaluate_roundtrip(&bad).is_err());
    }

    #[test]
    fn residual_needs_reason_and_bug_not_waived() {
        let mut bad = case();
        bad.claims_lossless = false;
        bad.residuals = vec![residual(ResidualVerdict::AcceptedLoss, "  ")];
        assert!(evaluate_roundtrip(&bad).is_err());
        let mut bad = case();
        bad.claims_lossless = false;
        bad.residuals = vec![residual(ResidualVerdict::Bug, "已知缺陷先放行")];
        assert!(evaluate_roundtrip(&bad).is_err());
        let mut bad = case();
        bad.claims_lossless = false;
        bad.residuals = vec![residual(ResidualVerdict::SpecGap, "规格未覆盖")];
        assert!(evaluate_roundtrip(&bad).is_err());
    }

    #[test]
    fn accepted_loss_is_lossy_pass() {
        let mut ok = case();
        ok.claims_lossless = false;
        ok.semantic_second = "sem2".into();
        ok.residuals = vec![residual(ResidualVerdict::AcceptedLoss, "旧谱异体字归一")];
        assert_eq!(evaluate_roundtrip(&ok), Ok(RoundtripOutcome::LossyAccepted));
    }

    #[test]
    fn missing_fingerprint_fails() {
        let mut bad = case();
        bad.semantic_first.clear();
        assert!(evaluate_roundtrip(&bad).is_err());
    }

    fn report() -> GateReport {
        GateReport {
            total: 3,
            passed: 3,
            failed: 0,
            failed_ids: vec![],
            residual_total: 0,
            residuals: vec![],
            real_scores: 2,
            synthetic: 1,
            claims_pass: true,
        }
    }

    #[test]
    fn report_ok_and_count_gate() {
        assert!(validate_gate_report(&report()).is_ok());
        let mut bad = report();
        bad.passed = 2;
        assert!(validate_gate_report(&bad).is_err());
        let mut bad = report();
        bad.residual_total = 1;
        assert!(validate_gate_report(&bad).is_err());
    }

    #[test]
    fn report_cannot_hide_failures_or_pass_without_real() {
        let mut bad = report();
        bad.passed = 2;
        bad.failed = 1;
        assert!(validate_gate_report(&bad).is_err());
        let mut bad = report();
        bad.real_scores = 0;
        bad.synthetic = 3;
        assert!(validate_gate_report(&bad).is_err());
        let mut bad = report();
        bad.passed = 2;
        bad.failed = 1;
        bad.failed_ids = vec!["a".into()];
        assert!(validate_gate_report(&bad).is_err());
    }
}
