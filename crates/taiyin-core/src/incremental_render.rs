//! 试听增量渲染契约——只重做改动音符，增量与全量 hash
//! 一致才交付（规格 `docs/sdd/incremental-render/spec.md`）。
//!
//! 借 Oscilla v0.1.6 的增量缓存形状：音符渲染结果缓存，
//! 小改后只重做变了的音符，结果与整首直渲逐比特一致。
//! 太音试听照此：未改音复用缓存，改动音重渲；交付前
//! 比对增量与全量 hash，不一致不交付。
//!
//! 本模块是纯校验：不渲染音频、不存缓存、不算 hash、
//! 不新增 WASM 导出。渲染管线接线时消费这里的判定。

use std::collections::HashSet;

/// 一个音符的渲染声明。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NoteRender {
    /// 音符稳定编号，唯一非空。
    pub note_id: String,
    /// 音符内容 hash（指法/弦位/时值等），非空。
    pub content_hash: String,
}

/// 一条缓存条目：某音符在某组参数下的渲染结果。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CacheEntry {
    /// 音符编号。
    pub note_id: String,
    /// 渲染时的内容 hash。
    pub content_hash: String,
    /// 渲染时的全局参数 hash（速度/音色/采样率）。
    pub params_hash: String,
}

/// 一次增量渲染计划。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RenderPlan {
    /// 谱面全部音符（谱面顺序）。
    pub notes: Vec<NoteRender>,
    /// 本次重渲的音符编号（改动或无缓存）。
    pub rerender_ids: Vec<String>,
    /// 本次复用缓存的音符编号。
    pub cached_ids: Vec<String>,
    /// 现有缓存条目。
    pub cache: Vec<CacheEntry>,
    /// 当前全局渲染参数 hash，非空。
    pub params_hash: String,
    /// 缓存容量上限（字节），必须声明且大于零。
    pub cache_capacity_bytes: u64,
    /// 并行渲染 worker 数，至少为一。
    pub workers: u32,
    /// 拼装顺序是否为谱面顺序。并行完成顺序不许决定拼装顺序。
    pub assemble_in_score_order: bool,
}

/// 校验增量渲染计划。返回全部违规点名，空表示通过。
pub fn validate_plan(plan: &RenderPlan) -> Vec<String> {
    let mut errors = Vec::new();
    if plan.notes.is_empty() {
        errors.push("空谱不渲染".to_string());
    }
    if plan.params_hash.trim().is_empty() {
        errors.push("渲染参数 hash 未声明".to_string());
    }
    if plan.cache_capacity_bytes == 0 {
        errors.push("缓存容量上限未声明".to_string());
    }
    if plan.workers == 0 {
        errors.push("并行 worker 数至少为一".to_string());
    }
    if !plan.assemble_in_score_order {
        errors.push("拼装必须按谱面顺序，不许按并行完成顺序".to_string());
    }

    let mut note_ids = HashSet::new();
    for note in &plan.notes {
        if note.note_id.trim().is_empty() || note.content_hash.trim().is_empty() {
            errors.push(format!("音符 {} 编号或内容 hash 为空", note.note_id));
        }
        if !note_ids.insert(note.note_id.clone()) {
            errors.push(format!("音符编号重复: {}", note.note_id));
        }
    }

    let rerender: HashSet<&str> = plan.rerender_ids.iter().map(String::as_str).collect();
    let cached: HashSet<&str> = plan.cached_ids.iter().map(String::as_str).collect();
    if rerender.len() != plan.rerender_ids.len() {
        errors.push("重渲名单有重复编号".to_string());
    }
    if cached.len() != plan.cached_ids.len() {
        errors.push("缓存名单有重复编号".to_string());
    }
    for id in rerender.intersection(&cached) {
        errors.push(format!("音符 {id} 同时在重渲与缓存名单"));
    }
    for id in rerender.union(&cached) {
        if !note_ids.contains(*id) {
            errors.push(format!("名单含未知音符: {id}"));
        }
    }
    for note in &plan.notes {
        if !rerender.contains(note.note_id.as_str()) && !cached.contains(note.note_id.as_str()) {
            errors.push(format!("音符 {} 既未重渲也未复用缓存", note.note_id));
        }
    }

    // 复用缓存的音：条目必须在场，内容与参数 hash 都对得上。
    // 参数一变（速度/音色/采样率），旧缓存全部失效。
    for note in &plan.notes {
        if !cached.contains(note.note_id.as_str()) {
            continue;
        }
        match plan.cache.iter().find(|e| e.note_id == note.note_id) {
            None => errors.push(format!("音符 {} 声称复用缓存但无缓存条目", note.note_id)),
            Some(entry) => {
                if entry.content_hash != note.content_hash {
                    errors.push(format!(
                        "音符 {} 内容已变却复用旧缓存，必须重渲",
                        note.note_id
                    ));
                }
                if entry.params_hash != plan.params_hash {
                    errors.push(format!(
                        "音符 {} 渲染参数已变却复用旧缓存，必须重渲",
                        note.note_id
                    ));
                }
            }
        }
    }
    errors
}

/// 交付判定。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Delivery {
    /// 增量与全量 hash 一致，交付试听文件。
    Deliver,
    /// 不交付，附原因。
    Reject(String),
}

/// 交付闸门：增量 hash 与全量 hash 都在场且相等才交付。
/// 缺全量 hash 不许宣称逐比特一致；绕过检查恒拒绝。
pub fn delivery_gate(
    incremental_hash: Option<&str>,
    full_hash: Option<&str>,
    claim_bit_identical: bool,
    skip_check: bool,
) -> Delivery {
    if skip_check {
        return Delivery::Reject("绕过一致性检查恒拒绝".to_string());
    }
    let Some(incremental) = incremental_hash.filter(|h| !h.trim().is_empty()) else {
        return Delivery::Reject("增量渲染 hash 缺失，不交付".to_string());
    };
    let Some(full) = full_hash.filter(|h| !h.trim().is_empty()) else {
        return if claim_bit_identical {
            Delivery::Reject("缺全量 hash 不许宣称逐比特一致".to_string())
        } else {
            Delivery::Reject("全量对照 hash 缺失，不交付".to_string())
        };
    };
    if incremental != full {
        return Delivery::Reject(format!(
            "增量与全量 hash 不一致（{incremental} != {full}），不交付试听文件"
        ));
    }
    Delivery::Deliver
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plan() -> RenderPlan {
        RenderPlan {
            notes: vec![
                NoteRender {
                    note_id: "n1".into(),
                    content_hash: "a".into(),
                },
                NoteRender {
                    note_id: "n2".into(),
                    content_hash: "b2".into(),
                },
            ],
            rerender_ids: vec!["n2".into()],
            cached_ids: vec!["n1".into()],
            cache: vec![CacheEntry {
                note_id: "n1".into(),
                content_hash: "a".into(),
                params_hash: "p1".into(),
            }],
            params_hash: "p1".into(),
            cache_capacity_bytes: 64 * 1024 * 1024,
            workers: 4,
            assemble_in_score_order: true,
        }
    }

    #[test]
    fn valid_plan_passes() {
        assert!(validate_plan(&plan()).is_empty());
    }

    #[test]
    fn empty_score_rejected() {
        let mut p = plan();
        p.notes.clear();
        assert!(validate_plan(&p).iter().any(|e| e.contains("空谱")));
    }

    #[test]
    fn duplicate_note_rejected() {
        let mut p = plan();
        p.notes[1].note_id = "n1".into();
        assert!(validate_plan(&p).iter().any(|e| e.contains("重复")));
    }

    #[test]
    fn overlap_and_missing_named() {
        let mut p = plan();
        p.cached_ids = vec!["n1".into(), "n2".into()];
        let errors = validate_plan(&p);
        assert!(errors.iter().any(|e| e.contains("同时在")));
        let mut p = plan();
        p.rerender_ids.clear();
        assert!(validate_plan(&p).iter().any(|e| e.contains("既未重渲")));
    }

    #[test]
    fn unknown_id_named() {
        let mut p = plan();
        p.rerender_ids = vec!["n9".into()];
        assert!(validate_plan(&p).iter().any(|e| e.contains("未知音符")));
    }

    #[test]
    fn changed_content_cannot_reuse_cache() {
        let mut p = plan();
        p.notes[0].content_hash = "a2".into();
        assert!(validate_plan(&p).iter().any(|e| e.contains("内容已变")));
    }

    #[test]
    fn params_change_invalidates_cache() {
        let mut p = plan();
        p.params_hash = "p2".into();
        assert!(validate_plan(&p).iter().any(|e| e.contains("参数已变")));
    }

    #[test]
    fn missing_cache_entry_rejected() {
        let mut p = plan();
        p.cache.clear();
        assert!(validate_plan(&p).iter().any(|e| e.contains("无缓存条目")));
    }

    #[test]
    fn capacity_workers_and_order_required() {
        let mut p = plan();
        p.cache_capacity_bytes = 0;
        p.workers = 0;
        p.assemble_in_score_order = false;
        let errors = validate_plan(&p);
        assert_eq!(errors.len(), 3);
    }

    #[test]
    fn delivery_requires_matching_hashes() {
        assert_eq!(
            delivery_gate(Some("h"), Some("h"), true, false),
            Delivery::Deliver
        );
        assert!(matches!(
            delivery_gate(Some("h1"), Some("h2"), true, false),
            Delivery::Reject(_)
        ));
        assert!(matches!(
            delivery_gate(Some("h"), None, true, false),
            Delivery::Reject(_)
        ));
        assert!(matches!(
            delivery_gate(Some("h"), Some("h"), true, true),
            Delivery::Reject(_)
        ));
    }
}
