//! 缺陷趋势 Gate 纯校验（规格 `docs/sdd/defect-trend-gate/spec.md`）。
//!
//! 发版/里程碑出口三态判定：通过 / 有条件通过 / 不通过。
//! 只借二手拆解的判定形状，阈值全部由调用方在计划阶段显式声明，
//! 不写死任何外部数字。数据缺失 fail-closed，不用感觉补数。
//!
//! 本模块是纯函数：不采集缺陷数据、不读 issue/CI、不落盘、
//! 不新增 WASM 导出。来源接线与结论落盘见规格「缺口」。

/// 缺陷严重度。序：Low < Medium < High。
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Severity {
    Low,
    Medium,
    High,
}

/// Gate 阈值，计划阶段显式声明、按项目体量校准。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct GateConfig {
    /// 观察窗口天数，须 ≥ 收敛连续天数。
    pub window_days: usize,
    /// 收敛线：窗口末尾连续多少天每日新增 ≤ 阈值才算收敛。
    pub converge_consecutive_days: usize,
    /// 每日新增缺陷阈值。
    pub daily_new_threshold: u32,
    /// 有条件通过的遗留条数上限。
    pub max_conditional_items: usize,
    /// 有条件通过的遗留严重度上限（含）。
    pub max_conditional_severity: Severity,
}

/// 一天的缺陷新增样本。`day` 为连续日序（任意纪元，须逐日 +1）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DaySample {
    pub day: i64,
    pub new_defects: u32,
    /// 统计口径标识。窗口内口径变更后只取变更后连续段重新起算。
    pub caliber: String,
}

/// 存量缺陷，按严重度分档。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct StockDefects {
    pub high: u32,
    pub medium: u32,
    pub low: u32,
}

impl StockDefects {
    pub fn total(&self) -> u32 {
        // 饱和相加：溢出回绕会把巨额存量算成 0 而 fail-open。
        self.high
            .saturating_add(self.medium)
            .saturating_add(self.low)
    }
}

/// 一条遗留问题。负责人与截止日期必填；关闭须有证据。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LegacyItem {
    pub id: String,
    pub severity: Severity,
    pub owner: String,
    /// 截止日期，非空字符串（格式由落盘层约定，本层只查非空）。
    pub due: String,
    /// 关闭证据；上次遗留无证据即未关。
    pub closure_evidence: Option<String>,
}

/// Gate 输入。评审人不得是执行者本人。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GateInput {
    pub config: GateConfig,
    /// 每日新增序列，按 day 升序、逐日连续。
    pub samples: Vec<DaySample>,
    /// 序列来源是否可核（issue+CI 记录等）。不可核 fail-closed。
    pub source_verified: bool,
    pub stock: StockDefects,
    /// 本次带病发布的已知风险，逐条列明。
    pub legacy: Vec<LegacyItem>,
    /// 上次 Gate 的遗留表，先过它再进本次正题。
    pub previous_legacy: Vec<LegacyItem>,
    pub executor: String,
    /// 评审人标识；单人项目由审查角色充当并在此注明。
    pub reviewer: String,
}

/// 三态结论。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GateVerdict {
    Pass,
    ConditionalPass,
    Fail,
}

/// 判定结果，含 AC-5 留痕：输入序列、阈值、遗留表、评审人。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GateOutcome {
    pub verdict: GateVerdict,
    /// 趋势是否收敛（数据不可判时为 false）。
    pub converged: bool,
    /// 不通过/有条件通过的逐条理由；通过时为空。
    pub reasons: Vec<String>,
    pub config: GateConfig,
    pub samples: Vec<DaySample>,
    pub stock: StockDefects,
    pub legacy: Vec<LegacyItem>,
    pub reviewer: String,
}

/// 纯判定。任一硬条件不满足即 Fail 并点名，不补数、不放宽。
pub fn evaluate_gate(input: &GateInput) -> GateOutcome {
    let mut reasons: Vec<String> = Vec::new();
    let cfg = input.config;

    // 配置合法性：阈值未声明清楚不判。
    if cfg.window_days == 0 {
        reasons.push("窗口天数须 ≥ 1".into());
    }
    if cfg.converge_consecutive_days == 0 {
        reasons.push("收敛连续天数须 ≥ 1".into());
    }
    if cfg.converge_consecutive_days > cfg.window_days {
        reasons.push("收敛连续天数不得大于窗口天数".into());
    }

    // AC-5：评审人非执行者本人。
    if input.reviewer.trim().is_empty() {
        reasons.push("评审人为空，无留痕不得宣称可发布".into());
    } else if input.reviewer.trim() == input.executor.trim() {
        reasons.push("评审人不得是执行者本人".into());
    }

    // AC-3：上次遗留先过，未关不进正题。
    for item in &input.previous_legacy {
        let closed = item
            .closure_evidence
            .as_deref()
            .is_some_and(|e| !e.trim().is_empty());
        if !closed {
            reasons.push(format!("上次遗留 {} 未关（无关闭证据）", item.id));
        }
    }

    // AC-4：来源不可核 fail-closed。
    if !input.source_verified {
        reasons.push("缺陷序列来源不可核".into());
    }

    // AC-4：序列逐日连续（缺天/重复/乱序点名）。
    for pair in input.samples.windows(2) {
        if pair[1].day.checked_sub(pair[0].day) != Some(1) {
            reasons.push(format!(
                "缺陷序列不连续：day {} 之后是 day {}",
                pair[0].day, pair[1].day
            ));
            break;
        }
    }

    // AC-4：口径变更后窗口重新起算，只取最后一段同口径连续样本。
    let segment: &[DaySample] = match input.samples.last() {
        None => &[],
        Some(last) => {
            let start = input
                .samples
                .iter()
                .rposition(|s| s.caliber != last.caliber)
                .map_or(0, |i| i + 1);
            &input.samples[start..]
        }
    };
    if segment.len() < cfg.window_days {
        reasons.push(format!(
            "同口径连续样本 {} 天不足窗口 {} 天（口径变更后须重新起算）",
            segment.len(),
            cfg.window_days
        ));
    }

    // AC-1：收敛 = 窗口末尾连续 N 天每日新增 ≤ 阈值。
    let converged = cfg.converge_consecutive_days >= 1
        && cfg.converge_consecutive_days <= segment.len()
        && segment.len() >= cfg.window_days
        && segment[segment.len() - cfg.converge_consecutive_days..]
            .iter()
            .all(|s| s.new_defects <= cfg.daily_new_threshold);
    if segment.len() >= cfg.window_days && !converged {
        reasons.push(format!(
            "趋势未收敛：末尾连续 {} 天未全部 ≤ 每日新增阈值 {}",
            cfg.converge_consecutive_days, cfg.daily_new_threshold
        ));
    }

    // AC-2：高严重存量恒拦。
    if input.stock.high > 0 {
        reasons.push(format!("高严重度存量 {} > 0，恒不通过", input.stock.high));
    }

    // AC-2/3：已知风险逐条列明，遗留有上限。
    if input.stock.total() > 0 && input.legacy.is_empty() {
        reasons.push("存量缺陷 > 0 但遗留表为空，已知风险未逐条列明".into());
    }
    if input.legacy.len() > cfg.max_conditional_items {
        reasons.push(format!(
            "遗留 {} 条超有条件通过上限 {} 条",
            input.legacy.len(),
            cfg.max_conditional_items
        ));
    }
    for item in &input.legacy {
        if item.severity > cfg.max_conditional_severity {
            reasons.push(format!("遗留 {} 严重度超有条件通过上限", item.id));
        }
        if item.owner.trim().is_empty() {
            reasons.push(format!("遗留 {} 缺负责人", item.id));
        }
        if item.due.trim().is_empty() {
            reasons.push(format!("遗留 {} 缺截止日期", item.id));
        }
    }

    let verdict = if !reasons.is_empty() {
        GateVerdict::Fail
    } else if input.stock.total() == 0 && input.legacy.is_empty() {
        GateVerdict::Pass
    } else {
        GateVerdict::ConditionalPass
    };
    if verdict == GateVerdict::ConditionalPass {
        reasons.push("趋势已收敛、无高严重存量，带已知风险有条件通过".into());
    }

    GateOutcome {
        verdict,
        converged,
        reasons,
        config: cfg,
        samples: input.samples.clone(),
        stock: input.stock,
        legacy: input.legacy.clone(),
        reviewer: input.reviewer.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config() -> GateConfig {
        GateConfig {
            window_days: 7,
            converge_consecutive_days: 3,
            daily_new_threshold: 1,
            max_conditional_items: 2,
            max_conditional_severity: Severity::Medium,
        }
    }

    fn samples(counts: &[u32]) -> Vec<DaySample> {
        counts
            .iter()
            .enumerate()
            .map(|(i, &n)| DaySample {
                day: i as i64,
                new_defects: n,
                caliber: "issue+ci-v1".into(),
            })
            .collect()
    }

    fn legacy(id: &str, severity: Severity) -> LegacyItem {
        LegacyItem {
            id: id.into(),
            severity,
            owner: "小乔".into(),
            due: "2027-01-15".into(),
            closure_evidence: None,
        }
    }

    fn input(counts: &[u32], stock: StockDefects, legacy: Vec<LegacyItem>) -> GateInput {
        GateInput {
            config: config(),
            samples: samples(counts),
            source_verified: true,
            stock,
            legacy,
            previous_legacy: vec![],
            executor: "executor".into(),
            reviewer: "claude-review".into(),
        }
    }

    // AC-6 组 1：高位波动 → 不通过。
    #[test]
    fn fluctuating_high_fails() {
        let out = evaluate_gate(&input(
            &[5, 3, 6, 2, 5, 4, 3],
            StockDefects::default(),
            vec![],
        ));
        assert_eq!(out.verdict, GateVerdict::Fail);
        assert!(!out.converged);
    }

    // AC-6 组 2：连续低位 + 低严重存量 → 有条件通过。
    #[test]
    fn converged_with_low_stock_conditional_pass() {
        let out = evaluate_gate(&input(
            &[4, 3, 2, 2, 1, 0, 1],
            StockDefects {
                high: 0,
                medium: 0,
                low: 2,
            },
            vec![legacy("L-1", Severity::Low)],
        ));
        assert_eq!(out.verdict, GateVerdict::ConditionalPass);
        assert!(out.converged);
        // AC-5 留痕齐全。
        assert_eq!(out.samples.len(), 7);
        assert_eq!(out.reviewer, "claude-review");
        assert_eq!(out.legacy.len(), 1);
    }

    // AC-6 组 3：连续低位 + 高严重存量 → 不通过。
    #[test]
    fn converged_with_high_stock_fails() {
        let out = evaluate_gate(&input(
            &[4, 3, 2, 2, 1, 0, 1],
            StockDefects {
                high: 1,
                medium: 0,
                low: 0,
            },
            vec![legacy("L-1", Severity::Low)],
        ));
        assert_eq!(out.verdict, GateVerdict::Fail);
        assert!(out.converged);
    }

    // AC-6 组 4：遗留超上限 → 不通过。
    #[test]
    fn legacy_over_limit_fails() {
        let out = evaluate_gate(&input(
            &[4, 3, 2, 2, 1, 0, 1],
            StockDefects {
                high: 0,
                medium: 1,
                low: 2,
            },
            vec![
                legacy("L-1", Severity::Low),
                legacy("L-2", Severity::Low),
                legacy("L-3", Severity::Medium),
            ],
        ));
        assert_eq!(out.verdict, GateVerdict::Fail);
    }

    #[test]
    fn clean_converged_passes() {
        let out = evaluate_gate(&input(
            &[3, 2, 2, 1, 1, 0, 0],
            StockDefects::default(),
            vec![],
        ));
        assert_eq!(out.verdict, GateVerdict::Pass);
        assert!(out.reasons.is_empty());
    }

    // 植入负例：缺天 fail-closed。
    #[test]
    fn missing_day_fails() {
        let mut inp = input(&[1, 1, 1, 1, 1, 1, 1], StockDefects::default(), vec![]);
        inp.samples[3].day = 99;
        let out = evaluate_gate(&inp);
        assert_eq!(out.verdict, GateVerdict::Fail);
        assert!(out.reasons.iter().any(|r| r.contains("不连续")));
    }

    // 植入负例：来源不可核 fail-closed。
    #[test]
    fn unverified_source_fails() {
        let mut inp = input(&[0, 0, 0, 0, 0, 0, 0], StockDefects::default(), vec![]);
        inp.source_verified = false;
        assert_eq!(evaluate_gate(&inp).verdict, GateVerdict::Fail);
    }

    // 植入负例：口径变更后窗口不足；补足新口径天数后按新窗口判。
    #[test]
    fn caliber_change_restarts_window() {
        let mut inp = input(&[0, 0, 0, 0, 0, 0, 0], StockDefects::default(), vec![]);
        for s in &mut inp.samples[5..] {
            s.caliber = "issue+ci-v2".into();
        }
        let out = evaluate_gate(&inp);
        assert_eq!(out.verdict, GateVerdict::Fail);
        assert!(out.reasons.iter().any(|r| r.contains("重新起算")));

        // 新口径连续 7 天低位 → 通过，不跨口径拼窗口。
        let mut inp2 = input(
            &[9, 9, 0, 0, 0, 0, 0, 0, 0],
            StockDefects::default(),
            vec![],
        );
        for s in &mut inp2.samples[2..] {
            s.caliber = "issue+ci-v2".into();
        }
        assert_eq!(evaluate_gate(&inp2).verdict, GateVerdict::Pass);
    }

    // 植入负例：存量 >0 而遗留表为空、遗留缺负责人/截止、严重度超上限。
    #[test]
    fn unlisted_or_incomplete_legacy_fails() {
        let stock = StockDefects {
            high: 0,
            medium: 0,
            low: 1,
        };
        let out = evaluate_gate(&input(&[0, 0, 0, 0, 0, 0, 0], stock, vec![]));
        assert_eq!(out.verdict, GateVerdict::Fail);

        let mut no_owner = legacy("L-1", Severity::Low);
        no_owner.owner = " ".into();
        let out = evaluate_gate(&input(&[0, 0, 0, 0, 0, 0, 0], stock, vec![no_owner]));
        assert_eq!(out.verdict, GateVerdict::Fail);

        let out = evaluate_gate(&input(
            &[0, 0, 0, 0, 0, 0, 0],
            stock,
            vec![legacy("L-1", Severity::High)],
        ));
        assert_eq!(out.verdict, GateVerdict::Fail);
    }

    // 植入负例：上次遗留未关不进正题；有证据关闭后放行。
    #[test]
    fn previous_legacy_must_close_first() {
        let mut inp = input(&[0, 0, 0, 0, 0, 0, 0], StockDefects::default(), vec![]);
        inp.previous_legacy = vec![legacy("P-1", Severity::Low)];
        assert_eq!(evaluate_gate(&inp).verdict, GateVerdict::Fail);
        inp.previous_legacy[0].closure_evidence = Some("PR #999 已合并".into());
        assert_eq!(evaluate_gate(&inp).verdict, GateVerdict::Pass);
    }

    // 植入负例：评审人为空/等于执行者、非法配置。
    #[test]
    fn reviewer_and_config_guards() {
        let mut inp = input(&[0, 0, 0, 0, 0, 0, 0], StockDefects::default(), vec![]);
        inp.reviewer = inp.executor.clone();
        assert_eq!(evaluate_gate(&inp).verdict, GateVerdict::Fail);
        inp.reviewer = " ".into();
        assert_eq!(evaluate_gate(&inp).verdict, GateVerdict::Fail);

        let mut inp = input(&[0, 0, 0, 0, 0, 0, 0], StockDefects::default(), vec![]);
        inp.config.converge_consecutive_days = 99;
        assert_eq!(evaluate_gate(&inp).verdict, GateVerdict::Fail);
        inp.config = config();
        inp.config.window_days = 0;
        assert_eq!(evaluate_gate(&inp).verdict, GateVerdict::Fail);
    }

    // 植入负例（独立审查）：存量计数溢出不得回绕成 0 放行；
    // day 取 i64::MAX 时连续性判定不得溢出 panic。
    #[test]
    fn stock_overflow_and_day_edge_do_not_fail_open() {
        let out = evaluate_gate(&input(
            &[0, 0, 0, 0, 0, 0, 0],
            StockDefects {
                high: 0,
                medium: u32::MAX,
                low: 1,
            },
            vec![],
        ));
        assert_eq!(out.verdict, GateVerdict::Fail);
        assert_eq!(out.stock.total(), u32::MAX);

        let mut inp = input(&[0, 0, 0, 0, 0, 0, 0], StockDefects::default(), vec![]);
        inp.samples[0].day = i64::MAX;
        let out = evaluate_gate(&inp);
        assert_eq!(out.verdict, GateVerdict::Fail);
        assert!(out.reasons.iter().any(|r| r.contains("不连续")));
    }
}
