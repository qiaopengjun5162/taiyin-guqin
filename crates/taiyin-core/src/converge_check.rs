//! Converge 对账校验：拿 spec 验收项与任务表对账，
//! 结论三态 Converged / NotConverged / Inconclusive，
//! 未完成项逐条产出待补回任务表的条目。
//!
//! 规格：`docs/sdd/converge-check/spec.md`。
//! 形状借自 Spec Kit converge（对账—补表—再对账），
//! 不引入其代码。本模块不扫描代码、不验证证据路径
//! 真实存在，只校验声明的自洽性；自动扫描是规格
//! 明示的缺口。

use std::collections::HashSet;

#[derive(Debug, Clone, PartialEq)]
pub enum ConvergeError {
    /// 声明本身不合法（id 重复/为空、证据不可定位、
    /// 任务行缺字段、未知 id、计数不自洽等）。
    InvalidLedger(String),
    /// 对账未收敛，放行门拒绝（区分 NotConverged 与
    /// Inconclusive，REQ-4.4）。
    NotConverged(String),
}

impl std::fmt::Display for ConvergeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidLedger(msg) => write!(f, "converge 对账声明非法: {msg}"),
            Self::NotConverged(msg) => write!(f, "converge 未收敛: {msg}"),
        }
    }
}

impl std::error::Error for ConvergeError {}

/// 验收项状态（REQ-1.1）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AcceptanceStatus {
    /// 已完成，必须带可定位证据（REQ-1.3）。
    Done,
    /// 未完成，必须在任务表有未关闭行或被补回（REQ-2）。
    Pending,
    /// 状态未知，无法判定是否落地（REQ-4.3）。
    Unknown,
}

/// 一条 spec 验收项声明。
#[derive(Debug, Clone, PartialEq)]
pub struct AcceptanceItem {
    pub id: String,
    pub status: AcceptanceStatus,
    /// 证据引用：代码路径（含 `/`）或测试名（含 `::`）。
    pub evidence: Option<String>,
}

/// 任务表中的一行。
#[derive(Debug, Clone, PartialEq)]
pub struct TaskRow {
    /// 所指验收项 id。
    pub acceptance_id: String,
    /// 缺口说明，非空（REQ-2.2）。
    pub gap: String,
    /// 下一步动作，非空（REQ-2.2）。
    pub next_step: String,
    /// 是否未关闭。
    pub open: bool,
}

/// 一次对账输入：spec 验收项 + 任务表 + 声明计数。
#[derive(Debug, Clone, PartialEq)]
pub struct ConvergeLedger {
    /// 声明的 spec 验收项总数（REQ-3.1）。
    pub declared_acceptance_count: usize,
    /// 声明的任务表未关闭任务数（REQ-3.1）。
    pub declared_open_task_count: usize,
    pub acceptance: Vec<AcceptanceItem>,
    pub tasks: Vec<TaskRow>,
}

/// 待补回任务表的条目（REQ-2.1）：逐条含 id/缺口/下一步。
#[derive(Debug, Clone, PartialEq)]
pub struct BackfillTask {
    pub acceptance_id: String,
    pub gap: String,
    pub next_step: String,
}

/// 对账三态结论（REQ-4）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ConvergeVerdict {
    Converged,
    NotConverged,
    Inconclusive,
}

/// 对账报告：结论 + 计数 + 待补回条目（REQ-3.2）。
#[derive(Debug, Clone, PartialEq)]
pub struct ConvergeReport {
    pub verdict: ConvergeVerdict,
    pub total: usize,
    pub done: usize,
    pub pending: usize,
    pub unknown: usize,
    pub open_tasks: usize,
    /// 须逐条追加回任务表的条目；Converged 时必为空。
    pub backfill_tasks: Vec<BackfillTask>,
}

impl ConvergeReport {
    /// 只有 Converged 算收敛；Inconclusive 严格不算（REQ-4.4）。
    pub fn is_converged(&self) -> bool {
        self.verdict == ConvergeVerdict::Converged
    }
}

/// 证据是否可定位（REQ-1.2）：代码路径或测试名。
fn evidence_locatable(evidence: &str) -> bool {
    let e = evidence.trim();
    !e.is_empty() && (e.contains('/') || e.contains("::"))
}

/// 对账（REQ-1~REQ-4）：声明非法整批拒绝并点名；
/// 合法则产出三态结论，未完成/未知项缺任务行时
/// 逐条产出待补回条目。
pub fn converge(ledger: &ConvergeLedger) -> Result<ConvergeReport, ConvergeError> {
    // REQ-3.1 计数自洽：声明与实际行数必须一致。
    if ledger.declared_acceptance_count != ledger.acceptance.len() {
        return Err(ConvergeError::InvalidLedger(format!(
            "spec 验收项计数不自洽：声明 {} 条，实际 {} 条",
            ledger.declared_acceptance_count,
            ledger.acceptance.len()
        )));
    }
    let open_tasks = ledger.tasks.iter().filter(|t| t.open).count();
    if ledger.declared_open_task_count != open_tasks {
        return Err(ConvergeError::InvalidLedger(format!(
            "任务表未关闭计数不自洽：声明 {} 条，实际 {} 条",
            ledger.declared_open_task_count, open_tasks
        )));
    }

    // REQ-1.1 id 非空且唯一；REQ-1.3 已完成必须有可定位证据。
    let mut ids: HashSet<&str> = HashSet::new();
    for item in &ledger.acceptance {
        if item.id.trim().is_empty() {
            return Err(ConvergeError::InvalidLedger("验收项 id 为空".into()));
        }
        if !ids.insert(item.id.as_str()) {
            return Err(ConvergeError::InvalidLedger(format!(
                "验收项 id 重复: {}",
                item.id
            )));
        }
        if item.status == AcceptanceStatus::Done {
            match &item.evidence {
                Some(e) if evidence_locatable(e) => {}
                _ => {
                    return Err(ConvergeError::InvalidLedger(format!(
                        "验收项 {} 声称已完成但无可定位证据（须为代码路径或测试名），拒绝该宣称",
                        item.id
                    )));
                }
            }
        }
    }

    // REQ-2.2 任务行字段齐全且指向已知 id，未知 id 点名。
    for task in &ledger.tasks {
        if !ids.contains(task.acceptance_id.as_str()) {
            return Err(ConvergeError::InvalidLedger(format!(
                "任务行指向未知验收 id: {}",
                task.acceptance_id
            )));
        }
        if task.gap.trim().is_empty() || task.next_step.trim().is_empty() {
            return Err(ConvergeError::InvalidLedger(format!(
                "任务行 {} 缺缺口或下一步，不许口头补齐",
                task.acceptance_id
            )));
        }
    }

    let done = ledger
        .acceptance
        .iter()
        .filter(|i| i.status == AcceptanceStatus::Done)
        .count();
    let pending = ledger
        .acceptance
        .iter()
        .filter(|i| i.status == AcceptanceStatus::Pending)
        .count();
    let unknown = ledger
        .acceptance
        .iter()
        .filter(|i| i.status == AcceptanceStatus::Unknown)
        .count();

    // REQ-2.1/2.3 未完成或未知项须有未关闭任务行，
    // 否则逐条产出待补回条目（含任务行先行关闭的情形）。
    let mut backfill_tasks = Vec::new();
    for item in &ledger.acceptance {
        if item.status == AcceptanceStatus::Done {
            continue;
        }
        let has_open_row = ledger
            .tasks
            .iter()
            .any(|t| t.open && t.acceptance_id == item.id);
        if !has_open_row {
            let (gap, next_step) = match item.status {
                AcceptanceStatus::Pending => (
                    format!("验收项 {} 未完成，任务表无未关闭行", item.id),
                    format!("实现 {} 并补可定位证据后重新对账", item.id),
                ),
                _ => (
                    format!("验收项 {} 状态未知，无法判定是否落地", item.id),
                    format!("核查 {} 实际状态并补证据或转未完成", item.id),
                ),
            };
            backfill_tasks.push(BackfillTask {
                acceptance_id: item.id.clone(),
                gap,
                next_step,
            });
        }
    }

    // REQ-4 三态判定：未完成是确定事实优先于未知；
    // Converged 须全部有证据完成且任务表无未关闭项。
    let verdict = if pending > 0 {
        ConvergeVerdict::NotConverged
    } else if unknown > 0 || ledger.acceptance.is_empty() {
        ConvergeVerdict::Inconclusive
    } else if open_tasks > 0 {
        ConvergeVerdict::NotConverged
    } else {
        ConvergeVerdict::Converged
    };

    Ok(ConvergeReport {
        verdict,
        total: ledger.acceptance.len(),
        done,
        pending,
        unknown,
        open_tasks,
        backfill_tasks,
    })
}

/// 放行门（REQ-4.4）：只认 Converged；
/// NotConverged 与 Inconclusive 一律拒绝并区分说明。
pub fn require_converged(report: &ConvergeReport) -> Result<(), ConvergeError> {
    match report.verdict {
        ConvergeVerdict::Converged => Ok(()),
        ConvergeVerdict::NotConverged => Err(ConvergeError::NotConverged(format!(
            "NotConverged：未完成 {} 项、未关闭任务 {} 条、待补回任务表 {} 条",
            report.pending,
            report.open_tasks,
            report.backfill_tasks.len()
        ))),
        ConvergeVerdict::Inconclusive => Err(ConvergeError::NotConverged(format!(
            "Inconclusive：未知状态 {} 项，查不清不得当 Converged 放行",
            report.unknown
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn done(id: &str) -> AcceptanceItem {
        AcceptanceItem {
            id: id.into(),
            status: AcceptanceStatus::Done,
            evidence: Some(format!("crates/taiyin-core/src/{id}.rs")),
        }
    }

    fn item(id: &str, status: AcceptanceStatus) -> AcceptanceItem {
        AcceptanceItem {
            id: id.into(),
            status,
            evidence: None,
        }
    }

    fn open_task(id: &str) -> TaskRow {
        TaskRow {
            acceptance_id: id.into(),
            gap: format!("{id} 尚未落地"),
            next_step: format!("实现 {id} 并补测试"),
            open: true,
        }
    }

    fn ledger(acceptance: Vec<AcceptanceItem>, tasks: Vec<TaskRow>) -> ConvergeLedger {
        ConvergeLedger {
            declared_acceptance_count: acceptance.len(),
            declared_open_task_count: tasks.iter().filter(|t| t.open).count(),
            acceptance,
            tasks,
        }
    }

    #[test]
    fn all_done_with_evidence_and_no_open_tasks_converges() {
        let mut by_test = done("REQ-2");
        by_test.evidence = Some("converge_check::tests::all_done".into());
        let report = converge(&ledger(vec![done("REQ-1"), by_test], vec![])).unwrap();
        assert_eq!(report.verdict, ConvergeVerdict::Converged);
        assert!(report.is_converged());
        assert_eq!(report.done, 2);
        assert!(report.backfill_tasks.is_empty());
        assert!(require_converged(&report).is_ok());
    }

    #[test]
    fn pending_without_task_row_backfills_item_by_item() {
        let report = converge(&ledger(
            vec![done("REQ-1"), item("REQ-2", AcceptanceStatus::Pending)],
            vec![],
        ))
        .unwrap();
        assert_eq!(report.verdict, ConvergeVerdict::NotConverged);
        assert_eq!(report.backfill_tasks.len(), 1);
        let backfill = &report.backfill_tasks[0];
        assert_eq!(backfill.acceptance_id, "REQ-2");
        assert!(backfill.gap.contains("REQ-2"));
        assert!(!backfill.next_step.trim().is_empty());
        assert!(require_converged(&report).is_err());
    }

    #[test]
    fn pending_with_open_task_row_needs_no_backfill_but_not_converged() {
        let report = converge(&ledger(
            vec![item("REQ-1", AcceptanceStatus::Pending)],
            vec![open_task("REQ-1")],
        ))
        .unwrap();
        assert_eq!(report.verdict, ConvergeVerdict::NotConverged);
        assert!(report.backfill_tasks.is_empty());
        assert_eq!(report.open_tasks, 1);
    }

    #[test]
    fn done_without_locatable_evidence_is_rejected_by_name() {
        for evidence in [None, Some("  ".into()), Some("已完成，相信我".into())] {
            let claim = AcceptanceItem {
                id: "REQ-9".into(),
                status: AcceptanceStatus::Done,
                evidence,
            };
            let err = converge(&ledger(vec![claim], vec![])).unwrap_err();
            assert!(err.to_string().contains("REQ-9"), "{err}");
        }
    }

    #[test]
    fn declared_counts_must_match_actual_rows() {
        let mut bad_spec = ledger(vec![done("REQ-1")], vec![]);
        bad_spec.declared_acceptance_count = 2;
        let err = converge(&bad_spec).unwrap_err();
        assert!(err.to_string().contains("声明 2"), "{err}");

        let mut bad_tasks = ledger(
            vec![item("REQ-1", AcceptanceStatus::Pending)],
            vec![open_task("REQ-1")],
        );
        bad_tasks.declared_open_task_count = 0;
        let err = converge(&bad_tasks).unwrap_err();
        assert!(err.to_string().contains("实际 1"), "{err}");
    }

    #[test]
    fn task_row_with_unknown_id_is_named() {
        let err = converge(&ledger(vec![done("REQ-1")], vec![open_task("REQ-404")])).unwrap_err();
        assert!(err.to_string().contains("REQ-404"), "{err}");
    }

    #[test]
    fn duplicate_or_empty_acceptance_id_rejected() {
        assert!(converge(&ledger(vec![done("REQ-1"), done("REQ-1")], vec![])).is_err());
        assert!(converge(&ledger(vec![done(" ")], vec![])).is_err());
    }

    #[test]
    fn task_row_missing_gap_or_next_step_rejected() {
        let mut row = open_task("REQ-1");
        row.next_step = " ".into();
        let err = converge(&ledger(
            vec![item("REQ-1", AcceptanceStatus::Pending)],
            vec![row],
        ))
        .unwrap_err();
        assert!(err.to_string().contains("REQ-1"), "{err}");
    }

    #[test]
    fn unknown_status_is_inconclusive_never_converged() {
        let report = converge(&ledger(
            vec![done("REQ-1"), item("REQ-2", AcceptanceStatus::Unknown)],
            vec![open_task("REQ-2")],
        ))
        .unwrap();
        // 未知项即使已有未关闭任务行，结论仍是
        // Inconclusive（查不清），绝不升级为 Converged。
        assert_eq!(report.verdict, ConvergeVerdict::Inconclusive);
        assert!(report.backfill_tasks.is_empty());
        assert!(require_converged(&report).is_err());

        let report = converge(&ledger(
            vec![done("REQ-1"), item("REQ-2", AcceptanceStatus::Unknown)],
            vec![],
        ))
        .unwrap();
        assert_eq!(report.verdict, ConvergeVerdict::Inconclusive);
        assert!(!report.is_converged());
        assert_eq!(report.backfill_tasks.len(), 1);
        let err = require_converged(&report).unwrap_err();
        assert!(err.to_string().contains("Inconclusive"), "{err}");
    }

    #[test]
    fn empty_acceptance_set_is_inconclusive_not_vacuous_convergence() {
        let report = converge(&ledger(vec![], vec![])).unwrap();
        assert_eq!(report.verdict, ConvergeVerdict::Inconclusive);
        assert!(require_converged(&report).is_err());
    }

    #[test]
    fn closed_task_row_for_pending_item_backfills_reopen() {
        let mut closed = open_task("REQ-1");
        closed.open = false;
        let report = converge(&ledger(
            vec![item("REQ-1", AcceptanceStatus::Pending)],
            vec![closed],
        ))
        .unwrap();
        assert_eq!(report.verdict, ConvergeVerdict::NotConverged);
        assert_eq!(report.backfill_tasks.len(), 1);
        assert_eq!(report.backfill_tasks[0].acceptance_id, "REQ-1");
    }

    #[test]
    fn open_task_blocks_convergence_even_when_all_done() {
        let report = converge(&ledger(vec![done("REQ-1")], vec![open_task("REQ-1")])).unwrap();
        assert_eq!(report.verdict, ConvergeVerdict::NotConverged);
        assert!(require_converged(&report).is_err());
    }
}
