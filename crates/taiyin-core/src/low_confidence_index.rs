//! 低置信候选索引与实例级回查原处契约（规格
//! `docs/sdd/low-confidence-index/spec.md`）。
//!
//! 吸收 AGyS（arXiv:2612.40914）的形状：索引谱图时保留
//! 低置信检测框，避免源字形在检索开始前被阈值丢掉；
//! 回查按实例定位，同一符号的不同出现位置分开。
//! 太音口径：拒识（handwriting_input）是「不采信」，
//! 本模块是「不丢弃、留索引可回查」，两者互补。
//! 找不到原处就不作出处，不得进来源三层的古谱原有层
//! （source_layers）；坐标绑定沿 score_image_import。
//!
//! 本模块是纯校验/索引结构：不做检测、不加载模型、
//! 不引 Transformer/Python、不新增 WASM 导出。
//! 减字识别 Spike No-Go 不重启。

use std::collections::HashSet;

/// 谱图权利状态。未核不进索引（与语料门禁对齐），
/// 所以没有「先索引后补核」的路径。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RightsStatus {
    /// 已核：用户有权使用该谱图。
    Verified,
    /// 未核：拒绝入索引。
    Unverified,
}

/// 候选层级。低于采信阈值进低置信层保留，不删除。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CandidateTier {
    /// 达到采信阈值。
    Accepted,
    /// 低于采信阈值，保留待回查。
    LowConfidence,
}

/// 归一化坐标框，各分量在 0–1 内，宽高为正。
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BBox {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// 一条检测输出。实例是最小单位：同一符号在不同谱/
/// 不同位置是不同实例，instance_id 全局唯一。
#[derive(Debug, Clone, PartialEq)]
pub struct Detection {
    /// 实例 id，非空且唯一；按符号合并即撞此 id。
    pub instance_id: String,
    /// 谱图 id，非空。
    pub score_id: String,
    /// 减字符号标识，非空；同符号多实例靠 instance_id 区分。
    pub symbol: String,
    /// 原谱坐标框。
    pub bbox: BBox,
    /// 检测置信度，0–1。
    pub confidence: f64,
    /// 检测器名，非空。
    pub detector_name: String,
    /// 检测器版本，非空。
    pub detector_version: String,
    /// 裁剪图哈希，非空；回查时对得上是哪张裁剪。
    pub crop_hash: String,
    /// 谱图权利状态，未核拒绝入索引。
    pub rights: RightsStatus,
}

/// 索引配置。阈值与容量显式登记，改阈值须重建留痕。
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct IndexConfig {
    /// 索引版本号，从 1 起；出处绑定钉此版本。
    pub version: u64,
    /// 采信阈值，0–1；低于它进低置信层，不删除。
    pub accept_threshold: f64,
    /// 回查命中阈值，0–1；最高分低于它记未找到原处。
    pub search_threshold: f64,
    /// 容量上限，条目数不得超过；淘汰须留痕。
    pub capacity: usize,
    /// 同一原处坐标容差（归一化），显式登记。
    pub coord_tolerance: f64,
}

/// 一条索引条目：检测原样保留 + 层级判定。
#[derive(Debug, Clone, PartialEq)]
pub struct IndexEntry {
    pub detection: Detection,
    pub tier: CandidateTier,
}

/// 淘汰记录。无理由的淘汰等于静默删除，拒绝。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EvictionRecord {
    pub instance_id: String,
    /// 淘汰理由，非空。
    pub reason: String,
}

/// 阈值变更的重建记录。改阈值无此记录拒绝。
#[derive(Debug, Clone, PartialEq)]
pub struct RebuildRecord {
    pub from_version: u64,
    pub to_version: u64,
    pub old_accept_threshold: f64,
    pub new_accept_threshold: f64,
    /// 重建理由，非空。
    pub reason: String,
}

/// 回查候选：某实例与查询裁剪的相似度分项。
#[derive(Debug, Clone, PartialEq)]
pub struct SearchHit {
    pub instance_id: String,
    /// 相似度，0–1；算法选型未定，先校验形状。
    pub similarity: f64,
}

/// 回查判定。无候选或最高分低于阈值即未找到原处。
#[derive(Debug, Clone, PartialEq)]
pub enum SearchVerdict {
    /// 命中候选，按相似度降序；人工确认后才绑出处。
    Found(Vec<SearchHit>),
    /// 未找到原处：不得标注有出处。
    NotFound,
}

/// 出处宣称。绕过闸门恒拒绝。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OriginClaim {
    /// 是否宣称有出处（古谱原有层）。
    pub claims_origin: bool,
    /// 人工确认绑定的实例 id；未确认不得宣称。
    pub confirmed_instance_id: Option<String>,
    /// 绑定钉住的索引版本；与当前版本不一致拒绝。
    pub pinned_index_version: u64,
    /// 是否试图绕过回查/确认闸门。恒拒绝。
    pub bypass_gate: bool,
}

fn valid_unit(v: f64) -> bool {
    v.is_finite() && (0.0..=1.0).contains(&v)
}

fn check_detection(d: &Detection, errors: &mut Vec<String>) {
    for (name, value) in [
        ("instance_id", &d.instance_id),
        ("score_id", &d.score_id),
        ("symbol", &d.symbol),
        ("detector_name", &d.detector_name),
        ("detector_version", &d.detector_version),
        ("crop_hash", &d.crop_hash),
    ] {
        if value.trim().is_empty() {
            errors.push(format!("实例 {} 的 {name} 为空", d.instance_id));
        }
    }
    if !valid_unit(d.confidence) {
        errors.push(format!(
            "实例 {} 置信度越界: {}",
            d.instance_id, d.confidence
        ));
    }
    let b = d.bbox;
    let bbox_ok = [b.x, b.y, b.width, b.height].iter().all(|v| v.is_finite())
        && b.x >= 0.0
        && b.y >= 0.0
        && b.width > 0.0
        && b.height > 0.0
        && b.x + b.width <= 1.0
        && b.y + b.height <= 1.0;
    if !bbox_ok {
        errors.push(format!("实例 {} 坐标框非法", d.instance_id));
    }
    if d.rights == RightsStatus::Unverified {
        errors.push(format!("实例 {} 谱图权利未核，拒绝入索引", d.instance_id));
    }
}

/// 校验索引与检测原始输出对账（AC-1/2/5/6）：
/// 采信 + 低置信 + 留痕淘汰 = 全部检测，差额逐条点名；
/// 低置信被静默过滤、同符号实例被合并、权利未核入索引、
/// 超容量、无痕淘汰，全部拒绝。返回错误清单，空为通过。
pub fn validate_index(
    config: &IndexConfig,
    detections: &[Detection],
    entries: &[IndexEntry],
    evictions: &[EvictionRecord],
) -> Vec<String> {
    let mut errors = Vec::new();
    if config.version == 0 {
        errors.push("索引版本号须从 1 起".into());
    }
    if !valid_unit(config.accept_threshold) || config.accept_threshold == 0.0 {
        errors.push("采信阈值须在 (0,1] 内显式登记".into());
    }
    if !valid_unit(config.search_threshold) || config.search_threshold == 0.0 {
        errors.push("回查阈值须在 (0,1] 内显式登记".into());
    }
    if config.capacity == 0 {
        errors.push("容量上限须显式登记且为正".into());
    }
    if !config.coord_tolerance.is_finite() || config.coord_tolerance < 0.0 {
        errors.push("坐标容差须显式登记且非负".into());
    }
    if entries.len() > config.capacity {
        errors.push(format!(
            "索引条目 {} 超容量上限 {}，须留痕淘汰",
            entries.len(),
            config.capacity
        ));
    }

    let mut detection_ids = HashSet::new();
    for d in detections {
        check_detection(d, &mut errors);
        if !detection_ids.insert(d.instance_id.as_str()) {
            errors.push(format!("检测实例 id 重复: {}", d.instance_id));
        }
    }

    let mut entry_ids = HashSet::new();
    for e in entries {
        let d = &e.detection;
        check_detection(d, &mut errors);
        if !entry_ids.insert(d.instance_id.as_str()) {
            errors.push(format!(
                "实例 {} 在索引中重复（同符号实例不得合并/重复登记）",
                d.instance_id
            ));
        }
        if !detection_ids.contains(d.instance_id.as_str()) {
            errors.push(format!("索引条目 {} 不在检测输出中", d.instance_id));
        }
        let expected = if d.confidence >= config.accept_threshold {
            CandidateTier::Accepted
        } else {
            CandidateTier::LowConfidence
        };
        if e.tier != expected {
            errors.push(format!(
                "实例 {} 层级与阈值判定不一致（置信度 {}，阈值 {}）",
                d.instance_id, d.confidence, config.accept_threshold
            ));
        }
    }

    let mut evicted_ids = HashSet::new();
    for ev in evictions {
        if ev.reason.trim().is_empty() {
            errors.push(format!("实例 {} 淘汰无留痕理由", ev.instance_id));
        }
        if !evicted_ids.insert(ev.instance_id.as_str()) {
            errors.push(format!("实例 {} 淘汰记录重复", ev.instance_id));
        }
        if entry_ids.contains(ev.instance_id.as_str()) {
            errors.push(format!(
                "实例 {} 既在索引又记淘汰，对账矛盾",
                ev.instance_id
            ));
        }
        if !detection_ids.contains(ev.instance_id.as_str()) {
            errors.push(format!("淘汰实例 {} 不在检测输出中", ev.instance_id));
        }
    }

    // 对账：每条检测要么在索引（采信或低置信保留），
    // 要么有留痕淘汰；两者皆无即被静默过滤，逐条点名。
    for d in detections {
        if !entry_ids.contains(d.instance_id.as_str())
            && !evicted_ids.contains(d.instance_id.as_str())
        {
            errors.push(format!(
                "实例 {} 未进索引且无淘汰记录（低置信不得静默过滤）",
                d.instance_id
            ));
        }
    }
    errors
}

/// 校验阈值变更（AC-1/5）：改采信阈值须有重建记录，
/// 版本递增、旧索引版本保留可查；无记录拒绝。
pub fn validate_threshold_change(
    old: &IndexConfig,
    new: &IndexConfig,
    rebuild: Option<&RebuildRecord>,
) -> Vec<String> {
    let mut errors = Vec::new();
    if (old.accept_threshold - new.accept_threshold).abs() < f64::EPSILON {
        return errors;
    }
    match rebuild {
        None => errors.push("采信阈值变更无重建记录，拒绝（不得静默过滤）".into()),
        Some(r) => {
            if r.reason.trim().is_empty() {
                errors.push("重建记录无理由".into());
            }
            if r.from_version != old.version || r.to_version != new.version {
                errors.push("重建记录版本与新旧索引版本对不上".into());
            }
            if new.version <= old.version {
                errors.push("重建后索引版本须递增，旧版本保留".into());
            }
            if (r.old_accept_threshold - old.accept_threshold).abs() >= f64::EPSILON
                || (r.new_accept_threshold - new.accept_threshold).abs() >= f64::EPSILON
            {
                errors.push("重建记录阈值与新旧配置对不上".into());
            }
        }
    }
    errors
}

/// 回查判定（AC-3/4）：候选须是索引中实例，相似度合法；
/// 无候选或最高分低于登记阈值记未找到原处。
pub fn judge_search(
    config: &IndexConfig,
    entries: &[IndexEntry],
    hits: &[SearchHit],
) -> Result<SearchVerdict, Vec<String>> {
    let mut errors = Vec::new();
    let entry_ids: HashSet<&str> = entries
        .iter()
        .map(|e| e.detection.instance_id.as_str())
        .collect();
    let mut seen = HashSet::new();
    for h in hits {
        if !valid_unit(h.similarity) {
            errors.push(format!("候选 {} 相似度越界", h.instance_id));
        }
        if !entry_ids.contains(h.instance_id.as_str()) {
            errors.push(format!("候选 {} 不在索引中", h.instance_id));
        }
        if !seen.insert(h.instance_id.as_str()) {
            errors.push(format!("候选 {} 重复", h.instance_id));
        }
    }
    if !errors.is_empty() {
        return Err(errors);
    }
    let mut sorted: Vec<SearchHit> = hits
        .iter()
        .filter(|h| h.similarity >= config.search_threshold)
        .cloned()
        .collect();
    if sorted.is_empty() {
        return Ok(SearchVerdict::NotFound);
    }
    sorted.sort_by(|a, b| b.similarity.total_cmp(&a.similarity));
    Ok(SearchVerdict::Found(sorted))
}

/// 两坐标框是否同一原处（容差显式登记，AC-3）：
/// 同一符号两种裁剪回查须落到同一实例同一坐标。
pub fn same_place(a: &BBox, b: &BBox, tolerance: f64) -> bool {
    (a.x - b.x).abs() <= tolerance
        && (a.y - b.y).abs() <= tolerance
        && (a.width - b.width).abs() <= tolerance
        && (a.height - b.height).abs() <= tolerance
}

/// 校验出处宣称（AC-4/5）：未找到原处、无人工确认、
/// 确认实例不在命中列表、版本未钉住、绕过闸门，
/// 任一成立即拒绝宣称有出处。
pub fn validate_origin_claim(
    config: &IndexConfig,
    verdict: &SearchVerdict,
    claim: &OriginClaim,
) -> Vec<String> {
    let mut errors = Vec::new();
    if claim.bypass_gate {
        errors.push("绕过回查/确认闸门，恒拒绝".into());
    }
    if !claim.claims_origin {
        return errors;
    }
    if claim.pinned_index_version != config.version {
        errors.push(format!(
            "出处绑定版本 {} 与当前索引版本 {} 不一致",
            claim.pinned_index_version, config.version
        ));
    }
    match verdict {
        SearchVerdict::NotFound => {
            errors.push("回查未找到原处，不得宣称有出处".into());
        }
        SearchVerdict::Found(hits) => match &claim.confirmed_instance_id {
            None => errors.push("无人工确认，不得绑定出处".into()),
            Some(id) if !hits.iter().any(|h| &h.instance_id == id) => {
                errors.push(format!("确认实例 {id} 不在回查命中列表中"));
            }
            Some(_) => {}
        },
    }
    errors
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config() -> IndexConfig {
        IndexConfig {
            version: 1,
            accept_threshold: 0.6,
            search_threshold: 0.7,
            capacity: 10,
            coord_tolerance: 0.01,
        }
    }

    fn detection(id: &str, symbol: &str, x: f64, confidence: f64) -> Detection {
        Detection {
            instance_id: id.into(),
            score_id: "score-a".into(),
            symbol: symbol.into(),
            bbox: BBox {
                x,
                y: 0.2,
                width: 0.05,
                height: 0.05,
            },
            confidence,
            detector_name: "detector-x".into(),
            detector_version: "1.0".into(),
            crop_hash: format!("hash-{id}"),
            rights: RightsStatus::Verified,
        }
    }

    fn entry(d: Detection, tier: CandidateTier) -> IndexEntry {
        IndexEntry { detection: d, tier }
    }

    #[test]
    fn low_confidence_kept_in_index() {
        let dets = vec![
            detection("i1", "散", 0.1, 0.9),
            detection("i2", "挑", 0.3, 0.3),
        ];
        let entries = vec![
            entry(dets[0].clone(), CandidateTier::Accepted),
            entry(dets[1].clone(), CandidateTier::LowConfidence),
        ];
        assert!(validate_index(&config(), &dets, &entries, &[]).is_empty());
    }

    #[test]
    fn planted_silent_filter_of_low_confidence_rejected() {
        // 植入负例：低置信候选被静默过滤，必须被对账点名拦下。
        let dets = vec![
            detection("i1", "散", 0.1, 0.9),
            detection("i2", "挑", 0.3, 0.3),
        ];
        let entries = vec![entry(dets[0].clone(), CandidateTier::Accepted)];
        let errors = validate_index(&config(), &dets, &entries, &[]);
        assert!(errors.iter().any(|e| e.contains("i2")), "{errors:?}");
    }

    #[test]
    fn same_symbol_two_instances_not_merged() {
        let dets = vec![
            detection("i1", "散", 0.1, 0.9),
            detection("i2", "散", 0.5, 0.4),
        ];
        let entries = vec![
            entry(dets[0].clone(), CandidateTier::Accepted),
            entry(dets[1].clone(), CandidateTier::LowConfidence),
        ];
        assert!(validate_index(&config(), &dets, &entries, &[]).is_empty());
    }

    #[test]
    fn planted_merged_same_symbol_instances_rejected() {
        // 植入负例：同符号两实例合并成一条，必须被拦下。
        let dets = vec![
            detection("i1", "散", 0.1, 0.9),
            detection("i2", "散", 0.5, 0.4),
        ];
        let entries = vec![entry(dets[0].clone(), CandidateTier::Accepted)];
        let errors = validate_index(&config(), &dets, &entries, &[]);
        assert!(errors.iter().any(|e| e.contains("i2")), "{errors:?}");
    }

    #[test]
    fn two_crops_lookup_same_place() {
        let a = BBox {
            x: 0.10,
            y: 0.20,
            width: 0.05,
            height: 0.05,
        };
        let b = BBox {
            x: 0.105,
            y: 0.198,
            width: 0.052,
            height: 0.049,
        };
        assert!(same_place(&a, &b, config().coord_tolerance));
        let other = BBox { x: 0.5, ..a };
        assert!(!same_place(&a, &other, config().coord_tolerance));
    }

    #[test]
    fn planted_origin_claim_without_candidate_rejected() {
        // 植入负例：无候选却宣称有出处，必须被拦下。
        let verdict = judge_search(&config(), &[], &[]).unwrap();
        assert_eq!(verdict, SearchVerdict::NotFound);
        let claim = OriginClaim {
            claims_origin: true,
            confirmed_instance_id: Some("i1".into()),
            pinned_index_version: 1,
            bypass_gate: false,
        };
        assert!(!validate_origin_claim(&config(), &verdict, &claim).is_empty());
    }

    #[test]
    fn below_search_threshold_is_not_found() {
        let dets = vec![detection("i1", "散", 0.1, 0.3)];
        let entries = vec![entry(dets[0].clone(), CandidateTier::LowConfidence)];
        let hits = vec![SearchHit {
            instance_id: "i1".into(),
            similarity: 0.5,
        }];
        assert_eq!(
            judge_search(&config(), &entries, &hits).unwrap(),
            SearchVerdict::NotFound
        );
    }

    #[test]
    fn found_then_confirmed_claim_ok_unconfirmed_rejected() {
        let dets = vec![detection("i1", "散", 0.1, 0.3)];
        let entries = vec![entry(dets[0].clone(), CandidateTier::LowConfidence)];
        let hits = vec![SearchHit {
            instance_id: "i1".into(),
            similarity: 0.9,
        }];
        let verdict = judge_search(&config(), &entries, &hits).unwrap();
        let ok = OriginClaim {
            claims_origin: true,
            confirmed_instance_id: Some("i1".into()),
            pinned_index_version: 1,
            bypass_gate: false,
        };
        assert!(validate_origin_claim(&config(), &verdict, &ok).is_empty());
        let unconfirmed = OriginClaim {
            confirmed_instance_id: None,
            ..ok.clone()
        };
        assert!(!validate_origin_claim(&config(), &verdict, &unconfirmed).is_empty());
        let bypass = OriginClaim {
            bypass_gate: true,
            ..ok
        };
        assert!(!validate_origin_claim(&config(), &verdict, &bypass).is_empty());
    }

    #[test]
    fn reconciliation_names_extra_and_missing() {
        let dets = vec![detection("i1", "散", 0.1, 0.9)];
        let ghost = entry(detection("ghost", "挑", 0.3, 0.9), CandidateTier::Accepted);
        let errors = validate_index(&config(), &dets, &[ghost], &[]);
        assert!(errors.iter().any(|e| e.contains("ghost")), "{errors:?}");
        assert!(errors.iter().any(|e| e.contains("i1")), "{errors:?}");
    }

    #[test]
    fn threshold_change_needs_rebuild_record() {
        let old = config();
        let new = IndexConfig {
            version: 2,
            accept_threshold: 0.5,
            ..old
        };
        assert!(!validate_threshold_change(&old, &new, None).is_empty());
        let record = RebuildRecord {
            from_version: 1,
            to_version: 2,
            old_accept_threshold: 0.6,
            new_accept_threshold: 0.5,
            reason: "留出集复核后下调".into(),
        };
        assert!(validate_threshold_change(&old, &new, Some(&record)).is_empty());
    }

    #[test]
    fn eviction_needs_record_and_capacity_enforced() {
        let dets = vec![
            detection("i1", "散", 0.1, 0.9),
            detection("i2", "挑", 0.3, 0.3),
        ];
        let entries = vec![entry(dets[0].clone(), CandidateTier::Accepted)];
        let silent = vec![EvictionRecord {
            instance_id: "i2".into(),
            reason: String::new(),
        }];
        assert!(!validate_index(&config(), &dets, &entries, &silent).is_empty());
        let traced = vec![EvictionRecord {
            instance_id: "i2".into(),
            reason: "容量淘汰，低置信最旧".into(),
        }];
        assert!(validate_index(&config(), &dets, &entries, &traced).is_empty());
        let tiny = IndexConfig {
            capacity: 1,
            ..config()
        };
        let both = vec![
            entry(dets[0].clone(), CandidateTier::Accepted),
            entry(dets[1].clone(), CandidateTier::LowConfidence),
        ];
        assert!(!validate_index(&tiny, &dets, &both, &[]).is_empty());
    }

    #[test]
    fn unverified_rights_rejected() {
        let mut d = detection("i1", "散", 0.1, 0.9);
        d.rights = RightsStatus::Unverified;
        let entries = vec![entry(d.clone(), CandidateTier::Accepted)];
        let errors = validate_index(&config(), &[d], &entries, &[]);
        assert!(errors.iter().any(|e| e.contains("权利未核")), "{errors:?}");
    }

    #[test]
    fn wrong_tier_and_invalid_fields_rejected() {
        let dets = vec![detection("i1", "散", 0.1, 0.3)];
        let entries = vec![entry(dets[0].clone(), CandidateTier::Accepted)];
        assert!(!validate_index(&config(), &dets, &entries, &[]).is_empty());
        let mut bad = detection("i2", "挑", 0.3, 1.5);
        bad.crop_hash = String::new();
        let entries = vec![entry(bad.clone(), CandidateTier::Accepted)];
        assert!(!validate_index(&config(), &[bad], &entries, &[]).is_empty());
    }
}
