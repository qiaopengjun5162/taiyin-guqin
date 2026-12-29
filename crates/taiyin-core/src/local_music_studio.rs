//! 本地 AI 音乐工作室契约校验：先谱后唱可编辑、文件即
//! 曲库标签、MCP 本地服务日志回滚、按硬件推荐量化、
//! 结构化风格提示词。
//!
//! 规格：`docs/sdd/local-music-studio/spec.md`。
//! 核心纪律：渲染必须依据当前可编辑谱面修订；曲库身份
//! 是相对文件路径加标签，不锁专有数据库；本地服务只绑
//! 回环、变更有日志有回滚点；量化推荐不超硬件、不宣称
//! 无损；风格提示词分字段且不自相矛盾。硬件门槛与人声
//! 质量原文说法未核验，本模块只验声明自洽，不跑模型。

use std::collections::HashSet;

#[derive(Debug, Clone, PartialEq)]
pub enum LocalMusicStudioError {
    /// 先谱后唱流水线声明不合法。
    InvalidPipeline(String),
    /// 文件曲库条目不合法。
    InvalidLibrary(String),
    /// MCP 本地服务/日志回滚声明不合法。
    InvalidService(String),
    /// 硬件量化推荐不合法。
    InvalidQuant(String),
    /// 结构化风格提示词不合法。
    InvalidPrompt(String),
}

impl std::fmt::Display for LocalMusicStudioError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidPipeline(msg) => write!(f, "先谱后唱流水线非法: {msg}"),
            Self::InvalidLibrary(msg) => write!(f, "文件曲库条目非法: {msg}"),
            Self::InvalidService(msg) => write!(f, "本地服务声明非法: {msg}"),
            Self::InvalidQuant(msg) => write!(f, "硬件量化推荐非法: {msg}"),
            Self::InvalidPrompt(msg) => write!(f, "风格提示词非法: {msg}"),
        }
    }
}

impl std::error::Error for LocalMusicStudioError {}

/// 先谱后唱流水线声明（REQ-1）。
#[derive(Debug, Clone, PartialEq)]
pub struct ScoreFirstPipeline {
    /// 可编辑谱面中间产物格式，如 `structured-score`；
    /// 空表示无谱直达音频。
    pub editable_score_format: String,
    /// 当前谱面修订号。
    pub score_revision: u64,
    /// 渲染所依据的谱面修订号。
    pub render_based_on_revision: u64,
    /// 渲染前人工编辑闸口：`confirmed` 或
    /// `skipped-with-record`；空表示无闸口声明。
    pub edit_gate: String,
}

/// 校验先谱后唱流水线（REQ-1）。
pub fn validate_pipeline(p: &ScoreFirstPipeline) -> Result<(), LocalMusicStudioError> {
    if p.editable_score_format.trim().is_empty() {
        return Err(LocalMusicStudioError::InvalidPipeline(
            "无可编辑谱面中间产物，无谱直达音频拒绝".into(),
        ));
    }
    if p.render_based_on_revision != p.score_revision {
        return Err(LocalMusicStudioError::InvalidPipeline(format!(
            "渲染依据修订 {} 与当前谱面修订 {} 不一致，旧版渲染拒绝",
            p.render_based_on_revision, p.score_revision
        )));
    }
    if !matches!(p.edit_gate.as_str(), "confirmed" | "skipped-with-record") {
        return Err(LocalMusicStudioError::InvalidPipeline(
            "缺人工编辑闸口声明（confirmed / skipped-with-record）".into(),
        ));
    }
    Ok(())
}

/// 文件曲库条目（REQ-2）。
#[derive(Debug, Clone, PartialEq)]
pub struct LibraryEntry {
    /// 相对文件路径，曲库身份。
    pub relative_path: String,
    pub tags: Vec<String>,
    /// 元数据是否只存专有数据库。
    pub db_only_metadata: bool,
}

/// 校验文件曲库条目（REQ-2）。
pub fn validate_library_entry(e: &LibraryEntry) -> Result<(), LocalMusicStudioError> {
    let path = e.relative_path.trim();
    if path.is_empty() || path.starts_with('/') || path.contains("..") {
        return Err(LocalMusicStudioError::InvalidLibrary(format!(
            "曲库路径须为相对且不越界: {}",
            e.relative_path
        )));
    }
    let mut seen = HashSet::new();
    for tag in &e.tags {
        if tag.trim().is_empty() {
            return Err(LocalMusicStudioError::InvalidLibrary("标签不能为空".into()));
        }
        seen.insert(tag.trim().to_lowercase());
    }
    if seen.is_empty() {
        return Err(LocalMusicStudioError::InvalidLibrary(
            "无标签条目拒绝，文件即曲库靠标签找回".into(),
        ));
    }
    if e.db_only_metadata {
        return Err(LocalMusicStudioError::InvalidLibrary(
            "元数据只存专有数据库拒绝，标签须随文件走".into(),
        ));
    }
    Ok(())
}

/// MCP 本地服务与变更日志声明（REQ-3）。
#[derive(Debug, Clone, PartialEq)]
pub struct LocalServiceCall {
    pub bind_host: String,
    pub tools: Vec<String>,
    /// 本次变更的日志条目标识；空表示缺日志。
    pub log_entry_id: String,
    /// 变更前回滚点标识；空表示缺回滚点。
    pub rollback_point_id: String,
    /// 日志条目里记录的回滚点标识，须与上一致。
    pub log_recorded_rollback_id: String,
}

/// 校验 MCP 本地服务调用声明（REQ-3）。
pub fn validate_service_call(c: &LocalServiceCall) -> Result<(), LocalMusicStudioError> {
    if !matches!(c.bind_host.as_str(), "127.0.0.1" | "::1" | "localhost") {
        return Err(LocalMusicStudioError::InvalidService(format!(
            "本地服务只许绑回环地址，{} 拒绝",
            c.bind_host
        )));
    }
    if c.tools.is_empty() {
        return Err(LocalMusicStudioError::InvalidService(
            "工具清单为空拒绝".into(),
        ));
    }
    let mut seen = HashSet::new();
    for tool in &c.tools {
        if tool.trim().is_empty() || !seen.insert(tool.clone()) {
            return Err(LocalMusicStudioError::InvalidService(format!(
                "工具清单含空项或重复: {tool}"
            )));
        }
    }
    if c.log_entry_id.trim().is_empty() {
        return Err(LocalMusicStudioError::InvalidService(
            "变更缺日志记录拒绝".into(),
        ));
    }
    if c.rollback_point_id.trim().is_empty() {
        return Err(LocalMusicStudioError::InvalidService(
            "变更前缺回滚点拒绝".into(),
        ));
    }
    if c.log_recorded_rollback_id != c.rollback_point_id {
        return Err(LocalMusicStudioError::InvalidService(
            "日志记录的回滚点与实际回滚点对不上拒绝".into(),
        ));
    }
    Ok(())
}

/// 按硬件推荐量化声明（REQ-4）。
#[derive(Debug, Clone, PartialEq)]
pub struct QuantRecommendation {
    pub available_vram_gb: f64,
    pub available_ram_gb: f64,
    /// 推荐档位所需显存 GB。
    pub required_vram_gb: f64,
    /// 最低门槛显存 GB；可用低于此须有降级路径。
    pub minimum_vram_gb: f64,
    /// 降级路径声明，如 `lower-quant` / `cpu` /
    /// `not-runnable`；空表示无降级声明。
    pub fallback: String,
    /// 是否宣称量化质量等同未量化。
    pub claims_lossless_quality: bool,
}

/// 校验硬件量化推荐（REQ-4）。
pub fn validate_quant(q: &QuantRecommendation) -> Result<(), LocalMusicStudioError> {
    if !q.available_vram_gb.is_finite()
        || !q.available_ram_gb.is_finite()
        || !q.required_vram_gb.is_finite()
        || !q.minimum_vram_gb.is_finite()
        || q.available_vram_gb < 0.0
        || q.available_ram_gb <= 0.0
        || q.required_vram_gb <= 0.0
        || q.minimum_vram_gb <= 0.0
    {
        return Err(LocalMusicStudioError::InvalidQuant(
            "硬件画像数值非法".into(),
        ));
    }
    if q.required_vram_gb > q.available_vram_gb {
        return Err(LocalMusicStudioError::InvalidQuant(format!(
            "推荐档位需显存 {}GB 超过可用 {}GB，跑不动的推荐拒绝",
            q.required_vram_gb, q.available_vram_gb
        )));
    }
    if q.available_vram_gb < q.minimum_vram_gb && q.fallback.trim().is_empty() {
        return Err(LocalMusicStudioError::InvalidQuant(
            "低于最低门槛且无降级路径声明拒绝".into(),
        ));
    }
    if q.claims_lossless_quality {
        return Err(LocalMusicStudioError::InvalidQuant(
            "宣称量化无损拒绝，质量须试听不靠宣称".into(),
        ));
    }
    Ok(())
}

/// 结构化风格提示词（REQ-5）。
#[derive(Debug, Clone, PartialEq)]
pub struct StylePrompt {
    pub genre: String,
    pub mood: String,
    pub bpm: u32,
    pub instrumentation: Vec<String>,
    /// 人声字段；`instrumental` 表示纯器乐。
    pub vocal: String,
    /// 人声风格细节；纯器乐时必须为空。
    pub vocal_detail: String,
    pub language: String,
    pub negative_constraints: Vec<String>,
}

/// 校验结构化风格提示词（REQ-5）。
pub fn validate_style_prompt(p: &StylePrompt) -> Result<(), LocalMusicStudioError> {
    if p.genre.trim().is_empty() || p.mood.trim().is_empty() {
        return Err(LocalMusicStudioError::InvalidPrompt(
            "曲风与情绪必填非空".into(),
        ));
    }
    if !(30..=240).contains(&p.bpm) {
        return Err(LocalMusicStudioError::InvalidPrompt(format!(
            "BPM {} 越界 30..=240，拒绝不钳制",
            p.bpm
        )));
    }
    if p.vocal.trim() == "instrumental" && !p.vocal_detail.trim().is_empty() {
        return Err(LocalMusicStudioError::InvalidPrompt(
            "纯器乐却带人声风格细节，自相矛盾拒绝".into(),
        ));
    }
    let genre = p.genre.trim().to_lowercase();
    if p.negative_constraints
        .iter()
        .any(|n| n.trim().to_lowercase() == genre)
    {
        return Err(LocalMusicStudioError::InvalidPrompt(
            "负面约束与曲风同词，自相矛盾拒绝".into(),
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pipeline() -> ScoreFirstPipeline {
        ScoreFirstPipeline {
            editable_score_format: "structured-score".into(),
            score_revision: 3,
            render_based_on_revision: 3,
            edit_gate: "confirmed".into(),
        }
    }

    #[test]
    fn valid_declarations_pass() {
        assert!(validate_pipeline(&pipeline()).is_ok());
        assert!(
            validate_library_entry(&LibraryEntry {
                relative_path: "qin/you-lan-take1.wav".into(),
                tags: vec!["古琴".into(), "幽兰".into()],
                db_only_metadata: false,
            })
            .is_ok()
        );
        assert!(
            validate_service_call(&LocalServiceCall {
                bind_host: "127.0.0.1".into(),
                tools: vec!["render".into(), "list_library".into()],
                log_entry_id: "log-1".into(),
                rollback_point_id: "snap-1".into(),
                log_recorded_rollback_id: "snap-1".into(),
            })
            .is_ok()
        );
        assert!(
            validate_quant(&QuantRecommendation {
                available_vram_gb: 16.0,
                available_ram_gb: 32.0,
                required_vram_gb: 12.0,
                minimum_vram_gb: 8.0,
                fallback: "lower-quant".into(),
                claims_lossless_quality: false,
            })
            .is_ok()
        );
        assert!(
            validate_style_prompt(&StylePrompt {
                genre: "guqin-ambient".into(),
                mood: "meditative".into(),
                bpm: 60,
                instrumentation: vec!["guqin".into()],
                vocal: "instrumental".into(),
                vocal_detail: String::new(),
                language: "none".into(),
                negative_constraints: vec!["distortion".into()],
            })
            .is_ok()
        );
    }

    #[test]
    fn pipeline_rejects_no_score_stale_and_no_gate() {
        let mut p = pipeline();
        p.editable_score_format = String::new();
        assert!(validate_pipeline(&p).is_err());
        let mut p = pipeline();
        p.render_based_on_revision = 2;
        assert!(validate_pipeline(&p).is_err());
        let mut p = pipeline();
        p.edit_gate = String::new();
        assert!(validate_pipeline(&p).is_err());
    }

    #[test]
    fn library_rejects_absolute_escape_untagged_db_only() {
        let base = LibraryEntry {
            relative_path: "a/b.wav".into(),
            tags: vec!["x".into()],
            db_only_metadata: false,
        };
        let mut e = base.clone();
        e.relative_path = "/abs/b.wav".into();
        assert!(validate_library_entry(&e).is_err());
        let mut e = base.clone();
        e.relative_path = "../b.wav".into();
        assert!(validate_library_entry(&e).is_err());
        let mut e = base.clone();
        e.tags = vec![];
        assert!(validate_library_entry(&e).is_err());
        let mut e = base;
        e.db_only_metadata = true;
        assert!(validate_library_entry(&e).is_err());
    }

    #[test]
    fn service_rejects_non_loopback_and_missing_log_rollback() {
        let base = LocalServiceCall {
            bind_host: "127.0.0.1".into(),
            tools: vec!["render".into()],
            log_entry_id: "log-1".into(),
            rollback_point_id: "snap-1".into(),
            log_recorded_rollback_id: "snap-1".into(),
        };
        let mut c = base.clone();
        c.bind_host = "0.0.0.0".into();
        assert!(validate_service_call(&c).is_err());
        let mut c = base.clone();
        c.tools = vec![];
        assert!(validate_service_call(&c).is_err());
        let mut c = base.clone();
        c.log_entry_id = String::new();
        assert!(validate_service_call(&c).is_err());
        let mut c = base.clone();
        c.rollback_point_id = String::new();
        assert!(validate_service_call(&c).is_err());
        let mut c = base;
        c.log_recorded_rollback_id = "snap-9".into();
        assert!(validate_service_call(&c).is_err());
    }

    #[test]
    fn quant_rejects_over_vram_no_fallback_lossless_claim() {
        let base = QuantRecommendation {
            available_vram_gb: 8.0,
            available_ram_gb: 16.0,
            required_vram_gb: 6.0,
            minimum_vram_gb: 12.0,
            fallback: "cpu".into(),
            claims_lossless_quality: false,
        };
        assert!(validate_quant(&base).is_ok());
        let mut q = base.clone();
        q.required_vram_gb = 10.0;
        assert!(validate_quant(&q).is_err());
        let mut q = base.clone();
        q.fallback = String::new();
        assert!(validate_quant(&q).is_err());
        let mut q = base;
        q.claims_lossless_quality = true;
        assert!(validate_quant(&q).is_err());
    }

    #[test]
    fn prompt_rejects_missing_bpm_and_contradictions() {
        let base = StylePrompt {
            genre: "folk".into(),
            mood: "warm".into(),
            bpm: 90,
            instrumentation: vec!["guitar".into()],
            vocal: "female".into(),
            vocal_detail: "soft".into(),
            language: "zh".into(),
            negative_constraints: vec!["noise".into()],
        };
        assert!(validate_style_prompt(&base).is_ok());
        let mut p = base.clone();
        p.genre = String::new();
        assert!(validate_style_prompt(&p).is_err());
        let mut p = base.clone();
        p.bpm = 300;
        assert!(validate_style_prompt(&p).is_err());
        let mut p = base.clone();
        p.vocal = "instrumental".into();
        assert!(validate_style_prompt(&p).is_err());
        let mut p = base;
        p.negative_constraints = vec!["Folk".into()];
        assert!(validate_style_prompt(&p).is_err());
    }
}
